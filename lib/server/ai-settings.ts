// The administrator's AI choice (provider + model) and the provider keys, stored in MongoDB.
// Keys are encrypted; only the last 4 characters ever leave the server.
import { getDb } from "./db";
import { isProvider, PROVIDERS, type ProviderId, type Usage } from "./ai-providers";
import { open, seal, type Sealed } from "./secrets";

if (typeof window !== "undefined") throw new Error("server only");

type StoredKey = Sealed & { last4: string; savedAt: string; savedBy: string };
interface AiSettingsDoc {
  _id: "ai";
  provider?: ProviderId;
  model?: string;
  /** Token limit of the chosen model, when the provider publishes it. */
  context?: number;
  updatedAt?: string;
  updatedBy?: string;
  keys: Partial<Record<ProviderId, StoredKey>>;
}

const col = async () => (await getDb()).collection<AiSettingsDoc>("settings");

async function load(): Promise<AiSettingsDoc> {
  const doc = await (await col()).findOne({ _id: "ai" });
  // The record can exist without keys (a model chosen with a .env key), so default the map.
  return { _id: "ai", ...doc, keys: doc?.keys ?? {} };
}

/** .env keys still work as a fallback (OPENROUTER_API_KEY was the original setup). */
const ENV_KEY: Partial<Record<ProviderId, string>> = { openai: "OPENAI_API_KEY", anthropic: "ANTHROPIC_API_KEY", gemini: "GEMINI_API_KEY", openrouter: "OPENROUTER_API_KEY" };

/** The usable key for a provider: the saved one first, then .env. Server-side only. */
export async function keyFor(provider: ProviderId, doc?: AiSettingsDoc): Promise<string | null> {
  const d = doc ?? (await load());
  const stored = d.keys[provider];
  if (stored) return open(stored);
  const env = ENV_KEY[provider];
  return (env && process.env[env]) || null;
}

/** What the Settings page may see: never a key, only whether one exists and its last 4 characters. */
export async function publicSettings() {
  const d = await load();
  return {
    provider: d.provider ?? null,
    model: d.model ?? null,
    updatedAt: d.updatedAt ?? null,
    updatedBy: d.updatedBy ?? null,
    providers: PROVIDERS.map((p) => {
      const stored = d.keys[p.id];
      const env = ENV_KEY[p.id];
      return {
        ...p,
        keySource: stored ? "saved" : env && process.env[env] ? "env" : null,
        last4: stored?.last4 ?? null,
        savedAt: stored?.savedAt ?? null,
      };
    }),
  };
}

export async function saveKey(provider: ProviderId, key: string, by: string) {
  const entry: StoredKey = { ...seal(key), last4: key.slice(-4), savedAt: new Date().toISOString(), savedBy: by };
  await (await col()).updateOne({ _id: "ai" }, { $set: { [`keys.${provider}`]: entry } }, { upsert: true });
}

export async function removeKey(provider: ProviderId) {
  const c = await col();
  await c.updateOne({ _id: "ai" }, { $unset: { [`keys.${provider}`]: "" } }, { upsert: true });
  // Without a key the provider cannot be the active choice any more (unless .env still has one).
  const d = await load();
  if (d.provider === provider && !(await keyFor(provider, d))) await c.updateOne({ _id: "ai" }, { $unset: { provider: "", model: "" } });
}

export async function selectModel(provider: ProviderId, model: string, context: number | undefined, by: string) {
  const c = await col();
  await c.updateOne({ _id: "ai" }, { $set: { provider, model, updatedAt: new Date().toISOString(), updatedBy: by } }, { upsert: true });
  await c.updateOne({ _id: "ai" }, context ? { $set: { context } } : { $unset: { context: "" } });
}

/** What the AI endpoint uses. null provider = nothing chosen yet: original OpenRouter free models. */
export async function activeAi(): Promise<{ provider: ProviderId | null; model: string | null; context: number | null; key: string | null }> {
  const d = await load();
  if (d.provider && isProvider(d.provider) && d.model) return { provider: d.provider, model: d.model, context: d.context ?? null, key: await keyFor(d.provider, d) };
  return { provider: null, model: null, context: null, key: await keyFor("openrouter", d) };
}

// ---------- token usage ----------

interface UsageDoc { _id: string; provider: ProviderId; model: string; requests: number; input: number; output: number; context?: number; firstUsed: string; lastUsed: string }
const usageCol = async () => (await getDb()).collection<UsageDoc>("ai_usage");

/** Add one request's tokens to that model's running totals (atomic, safe under concurrent requests). */
export async function recordUsage(provider: ProviderId, model: string, usage: Usage, context?: number | null) {
  const now = new Date().toISOString();
  await (await usageCol()).updateOne(
    { _id: `${provider}/${model}` },
    {
      $inc: { requests: 1, input: usage.input, output: usage.output },
      $set: { provider, model, lastUsed: now, ...(context ? { context } : {}) },
      $setOnInsert: { firstUsed: now },
    },
    { upsert: true },
  );
}

/** Per-model totals plus the overall total, for the Settings page. */
export async function usageSummary() {
  const rows = (await (await usageCol()).find({}).sort({ lastUsed: -1 }).toArray()).map((u) => ({
    provider: u.provider, model: u.model, requests: u.requests, input: u.input, output: u.output, total: u.input + u.output,
    context: u.context ?? null, firstUsed: u.firstUsed, lastUsed: u.lastUsed,
  }));
  const sum = (k: "requests" | "input" | "output" | "total") => rows.reduce((n, r) => n + r[k], 0);
  return { rows, overall: { requests: sum("requests"), input: sum("input"), output: sum("output"), total: sum("total") } };
}
