// AI providers the administrator can choose in Settings: list models and generate text.
// Keys are passed in by the caller and never logged or returned. Parsing is split out for unit tests.
if (typeof window !== "undefined") throw new Error("server only");

export type ProviderId = "openai" | "anthropic" | "gemini" | "openrouter";
export const PROVIDERS: { id: ProviderId; label: string; keyHint: string }[] = [
  { id: "openai", label: "OpenAI (ChatGPT)", keyHint: "Starts with sk-" },
  { id: "anthropic", label: "Anthropic (Claude)", keyHint: "Starts with sk-ant-" },
  { id: "gemini", label: "Google (Gemini)", keyHint: "From Google AI Studio" },
  { id: "openrouter", label: "OpenRouter", keyHint: "Starts with sk-or-" },
];
export const isProvider = (v: unknown): v is ProviderId => PROVIDERS.some((p) => p.id === v);

/** context: the model's token limit per request (input), only when the provider publishes it. */
export type ModelInfo = { id: string; label: string; free?: boolean; context?: number };
/** Tokens counted by the provider for one request. */
export type Usage = { input: number; output: number };
export type Prompt = { system: string; user: string; temperature: number; maxTokens: number };
export type Reply = ({ ok: true; text: string } | { ok: false; error: string; retry: boolean }) & { usage?: Usage };

export class ProviderError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

const TIMEOUT = 45_000;

async function getJson(url: string, headers: Record<string, string>) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(20_000), cache: "no-store" });
  if (res.status === 401 || res.status === 403) throw new ProviderError("The provider rejected this API key.", 422);
  if (!res.ok) throw new ProviderError(`The provider returned HTTP ${res.status} while listing models.`, 502);
  return res.json();
}

// ---------- model lists ----------

/** OpenAI lists every model type; keep the ones that chat (GPT, o-series, ChatGPT). */
export function parseOpenAIModels(data: unknown): ModelInfo[] {
  const ids = ((data as { data?: { id: string }[] })?.data ?? []).map((m) => m.id);
  const chat = /^(gpt-|o\d|chatgpt-)/;
  const notChat = /(audio|realtime|tts|transcribe|image|embedding|search|moderation|instruct|dall-e|whisper|computer-use)/;
  return ids.filter((id) => chat.test(id) && !notChat.test(id)).sort().map((id) => ({ id, label: id }));
}

export function parseAnthropicModels(data: unknown): ModelInfo[] {
  return ((data as { data?: { id: string; display_name?: string; max_input_tokens?: number }[] })?.data ?? []).map((m) => ({
    id: m.id, label: m.display_name ? `${m.display_name} (${m.id})` : m.id, ...(m.max_input_tokens ? { context: m.max_input_tokens } : {}),
  }));
}

/** Gemini: only models that support generateContent. Ids drop the "models/" prefix. */
export function parseGeminiModels(data: unknown): ModelInfo[] {
  const list = (data as { models?: { name: string; displayName?: string; supportedGenerationMethods?: string[]; inputTokenLimit?: number }[] })?.models ?? [];
  return list
    .filter((m) => m.supportedGenerationMethods?.includes("generateContent"))
    .map((m) => {
      const id = m.name.replace(/^models\//, "");
      return { id, label: m.displayName ? `${m.displayName} (${id})` : id, ...(m.inputTokenLimit ? { context: m.inputTokenLimit } : {}) };
    });
}

/** OpenRouter: free models only (the portal never uses paid OpenRouter models). */
export function parseOpenRouterModels(data: unknown): ModelInfo[] {
  const list = (data as { data?: { id: string; name?: string; context_length?: number; pricing?: { prompt?: string; completion?: string } }[] })?.data ?? [];
  return list
    .filter((m) => m.id.endsWith(":free") || (m.pricing?.prompt !== undefined && Number(m.pricing.prompt) === 0 && Number(m.pricing?.completion) === 0))
    .map((m) => ({ id: m.id, label: m.name ? `${m.name} (${m.id})` : m.id, free: true, ...(m.context_length ? { context: m.context_length } : {}) }))
    .sort((a, b) => a.id.localeCompare(b.id));
}

/** Live list from the provider. Also proves the key works (a rejected key throws ProviderError 422). */
export async function listModels(provider: ProviderId, key: string): Promise<ModelInfo[]> {
  switch (provider) {
    case "openai":
      return parseOpenAIModels(await getJson("https://api.openai.com/v1/models", { Authorization: `Bearer ${key}` }));
    case "anthropic":
      return parseAnthropicModels(await getJson("https://api.anthropic.com/v1/models?limit=1000", { "x-api-key": key, "anthropic-version": "2023-06-01" }));
    case "gemini":
      return parseGeminiModels(await getJson("https://generativelanguage.googleapis.com/v1beta/models?pageSize=1000", { "x-goog-api-key": key }));
    case "openrouter": {
      // The catalogue is public; check the key separately so a wrong key is caught when it is saved.
      if (key) await getJson("https://openrouter.ai/api/v1/key", { Authorization: `Bearer ${key}` });
      return parseOpenRouterModels(await getJson("https://openrouter.ai/api/v1/models", {}));
    }
  }
}

// ---------- replies ----------

const tokens = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? Math.round(n) : 0);
const usageOf = (input: unknown, output: unknown): Usage | undefined => {
  const u = { input: tokens(input), output: tokens(output) };
  return u.input || u.output ? u : undefined;
};

export function parseChatCompletion(data: unknown): Reply {
  const d = data as { choices?: { message?: { content?: unknown }; finish_reason?: string }[]; usage?: { prompt_tokens?: number; completion_tokens?: number } };
  const usage = usageOf(d?.usage?.prompt_tokens, d?.usage?.completion_tokens);
  const choice = d?.choices?.[0];
  if (choice?.finish_reason === "length") return { ok: false, error: "answer truncated", retry: false, usage };
  const text = choice?.message?.content;
  return typeof text === "string" && text.trim() ? { ok: true, text, usage } : { ok: false, error: "empty response", retry: false, usage };
}

export function parseAnthropic(data: unknown): Reply {
  const d = data as { content?: { type: string; text?: string }[]; stop_reason?: string; usage?: { input_tokens?: number; output_tokens?: number } };
  const usage = usageOf(d?.usage?.input_tokens, d?.usage?.output_tokens);
  if (d?.stop_reason === "max_tokens") return { ok: false, error: "answer truncated", retry: false, usage };
  const text = (d?.content ?? []).filter((c) => c.type === "text").map((c) => c.text ?? "").join("");
  return text.trim() ? { ok: true, text, usage } : { ok: false, error: "empty response", retry: false, usage };
}

export function parseGemini(data: unknown): Reply {
  const d = data as {
    candidates?: { content?: { parts?: { text?: string; thought?: boolean }[] }; finishReason?: string }[];
    usageMetadata?: { promptTokenCount?: number; candidatesTokenCount?: number; thoughtsTokenCount?: number };
  };
  // Gemini bills thinking tokens as output, so they count as used.
  const usage = usageOf(d?.usageMetadata?.promptTokenCount, tokens(d?.usageMetadata?.candidatesTokenCount) + tokens(d?.usageMetadata?.thoughtsTokenCount));
  const c = d?.candidates?.[0];
  if (c?.finishReason === "MAX_TOKENS") return { ok: false, error: "answer truncated", retry: false, usage };
  if (c?.finishReason === "SAFETY") return { ok: false, error: "blocked by the provider's safety filter", retry: false, usage };
  const text = (c?.content?.parts ?? []).filter((p) => !p.thought).map((p) => p.text ?? "").join("");
  return text.trim() ? { ok: true, text, usage } : { ok: false, error: "empty response", retry: false, usage };
}

async function post(url: string, headers: Record<string, string>, body: unknown): Promise<{ status: number; data: unknown }> {
  const res = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body), signal: AbortSignal.timeout(TIMEOUT) });
  return { status: res.status, data: await res.json().catch(() => ({})) };
}

const httpFail = (status: number): Reply => ({
  ok: false,
  error: status === 401 || status === 403 ? "API key rejected" : status === 404 ? "model not found" : `HTTP ${status}`,
  retry: status === 429 || status >= 500,
});

/** One generation request. Callers handle retries and fallbacks. */
export async function generate(provider: ProviderId, key: string, model: string, p: Prompt): Promise<Reply> {
  if (provider === "openai") {
    const base = { model, messages: [{ role: "system", content: p.system }, { role: "user", content: p.user }], max_completion_tokens: p.maxTokens };
    let r = await post("https://api.openai.com/v1/chat/completions", { Authorization: `Bearer ${key}` }, { ...base, temperature: p.temperature });
    // Reasoning models (o-series, GPT-5) only accept the default temperature: retry without it.
    if (r.status === 400 && /temperature/i.test(JSON.stringify(r.data))) r = await post("https://api.openai.com/v1/chat/completions", { Authorization: `Bearer ${key}` }, base);
    return r.status === 200 ? parseChatCompletion(r.data) : httpFail(r.status);
  }
  if (provider === "anthropic") {
    const r = await post("https://api.anthropic.com/v1/messages", { "x-api-key": key, "anthropic-version": "2023-06-01" }, {
      model, max_tokens: p.maxTokens, temperature: p.temperature, system: p.system, messages: [{ role: "user", content: p.user }],
    });
    return r.status === 200 ? parseAnthropic(r.data) : httpFail(r.status);
  }
  if (provider === "gemini") {
    const r = await post(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, { "x-goog-api-key": key }, {
      systemInstruction: { parts: [{ text: p.system }] },
      contents: [{ role: "user", parts: [{ text: p.user }] }],
      generationConfig: { temperature: p.temperature, maxOutputTokens: p.maxTokens },
    });
    return r.status === 200 ? parseGemini(r.data) : httpFail(r.status);
  }
  const r = await post("https://openrouter.ai/api/v1/chat/completions", { Authorization: `Bearer ${key}`, "X-Title": "Assessment Manager" }, {
    model, temperature: p.temperature, max_tokens: p.maxTokens,
    // Reasoning models spend tokens thinking; keep it short and out of the reply.
    reasoning: { effort: "low", exclude: true },
    messages: [{ role: "system", content: p.system }, { role: "user", content: p.user }],
  });
  return r.status === 200 ? parseChatCompletion(r.data) : httpFail(r.status);
}
