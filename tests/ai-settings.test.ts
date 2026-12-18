import { describe, expect, it } from "vitest";
import { applyAction, ActionError, SERVER_ONLY_ACTIONS } from "@/lib/actions";
import { buildSeed } from "@/lib/seed";
import {
  isProvider, parseAnthropic, parseAnthropicModels, parseChatCompletion, parseGemini, parseGeminiModels,
  parseOpenAIModels, parseOpenRouterModels,
} from "@/lib/server/ai-providers";
import { open, seal } from "@/lib/server/secrets";

const SECRET = "x".repeat(40);

describe("API key encryption at rest", () => {
  it("round-trips and never stores the key in plain text", () => {
    const s = seal("sk-test-1234567890abcdefghij", SECRET);
    expect(JSON.stringify(s)).not.toContain("sk-test");
    expect(open(s, SECRET)).toBe("sk-test-1234567890abcdefghij");
  });
  it("refuses tampered data or a different secret", () => {
    const s = seal("sk-test-1234567890abcdefghij", SECRET);
    const flipped = Buffer.from(s.data, "base64"); flipped[0] ^= 1;
    expect(() => open({ ...s, data: flipped.toString("base64") }, SECRET)).toThrow();
    expect(() => open(s, "y".repeat(40))).toThrow();
  });
  it("requires a long enough secret", () => {
    expect(() => seal("k", "short")).toThrow(/SETTINGS_SECRET/);
  });
});

describe("provider model lists", () => {
  it("keeps only OpenAI chat models", () => {
    const ids = parseOpenAIModels({ data: ["gpt-4o", "o3-mini", "text-embedding-3-small", "whisper-1", "gpt-4o-audio-preview", "dall-e-3", "chatgpt-4o-latest"].map((id) => ({ id })) }).map((m) => m.id);
    expect(ids).toEqual(["chatgpt-4o-latest", "gpt-4o", "o3-mini"]);
  });
  it("reads Anthropic, Gemini and OpenRouter lists", () => {
    expect(parseAnthropicModels({ data: [{ id: "model-x", display_name: "Model X" }] })).toEqual([{ id: "model-x", label: "Model X (model-x)" }]);
    expect(parseGeminiModels({ models: [
      { name: "models/gemini-x", displayName: "Gemini X", supportedGenerationMethods: ["generateContent"] },
      { name: "models/embedding-x", supportedGenerationMethods: ["embedContent"] },
    ] }).map((m) => m.id)).toEqual(["gemini-x"]);
    const or = parseOpenRouterModels({ data: [
      { id: "b/paid", context_length: 200000, pricing: { prompt: "0.000001", completion: "0.000002" } },
      { id: "a/free:free", context_length: 131072, pricing: { prompt: "0", completion: "0" } },
      { id: "c/zero-priced", pricing: { prompt: "0", completion: "0" } },
      { id: "d/no-pricing" },
    ] });
    // Paid models and models without published pricing are never offered.
    expect(or.map((m) => [m.id, m.context])).toEqual([["a/free:free", 131072], ["c/zero-priced", undefined]]);
  });
  it("reads token limits where the provider publishes them", () => {
    expect(parseGeminiModels({ models: [{ name: "models/g", supportedGenerationMethods: ["generateContent"], inputTokenLimit: 1048576 }] })[0].context).toBe(1048576);
    expect(parseAnthropicModels({ data: [{ id: "m", max_input_tokens: 200000 }] })[0].context).toBe(200000);
    expect(parseOpenAIModels({ data: [{ id: "gpt-4o" }] })[0].context).toBeUndefined();
  });
  it("recognises only the four providers", () => {
    expect(["openai", "anthropic", "gemini", "openrouter"].every(isProvider)).toBe(true);
    expect(isProvider("other")).toBe(false);
  });
});

describe("provider replies", () => {
  it("reads text and flags truncated or empty answers", () => {
    expect(parseChatCompletion({ choices: [{ message: { content: "Hi" }, finish_reason: "stop" }] })).toEqual({ ok: true, text: "Hi" });
    expect(parseChatCompletion({ choices: [{ message: { content: "Hi" }, finish_reason: "length" }] }).ok).toBe(false);
    expect(parseAnthropic({ content: [{ type: "text", text: "Hello" }], stop_reason: "end_turn" })).toEqual({ ok: true, text: "Hello" });
    expect(parseAnthropic({ content: [], stop_reason: "max_tokens" }).ok).toBe(false);
    expect(parseGemini({ candidates: [{ content: { parts: [{ text: "thinking", thought: true }, { text: "Answer" }] }, finishReason: "STOP" }] })).toEqual({ ok: true, text: "Answer" });
    expect(parseGemini({ candidates: [{ finishReason: "SAFETY" }] }).ok).toBe(false);
  });
  it("reads each provider's token counts, including for unusable answers", () => {
    expect(parseChatCompletion({ choices: [{ message: { content: "Hi" } }], usage: { prompt_tokens: 120, completion_tokens: 30 } }).usage).toEqual({ input: 120, output: 30 });
    expect(parseChatCompletion({ choices: [{ message: { content: "x" }, finish_reason: "length" }], usage: { prompt_tokens: 50, completion_tokens: 1800 } }).usage).toEqual({ input: 50, output: 1800 });
    expect(parseAnthropic({ content: [{ type: "text", text: "Hello" }], usage: { input_tokens: 80, output_tokens: 12 } }).usage).toEqual({ input: 80, output: 12 });
    // Gemini thinking tokens are billed as output.
    expect(parseGemini({ candidates: [{ content: { parts: [{ text: "A" }] } }], usageMetadata: { promptTokenCount: 40, candidatesTokenCount: 10, thoughtsTokenCount: 25 } }).usage).toEqual({ input: 40, output: 35 });
    expect(parseChatCompletion({ choices: [{ message: { content: "Hi" } }] }).usage).toBeUndefined();
    expect(parseChatCompletion({ choices: [{ message: { content: "Hi" } }], usage: { prompt_tokens: -5, completion_tokens: "x" } }).usage).toBeUndefined();
  });
});

describe("settings audit", () => {
  const admin = { id: "u1", username: "a", name: "Admin", role: "admin" as const };
  const trainer = { id: "u2", username: "t", name: "T", role: "trainer" as const, trainerId: "tr" };
  it("records AI setting changes for the administrator only, and never from the browser", () => {
    const s = buildSeed();
    applyAction(s, { user: admin, now: "2026-12-18T00:00:00Z" }, "recordAiSetting", { action: "Changed AI model", before: "default", after: "OpenAI · gpt-4o" });
    expect(s.audit[0]).toMatchObject({ actor: "Admin", action: "Changed AI model", entity: "settings:ai", after: "OpenAI · gpt-4o" });
    expect(() => applyAction(s, { user: trainer, now: "2026-12-18T00:00:00Z" }, "recordAiSetting", { action: "x" })).toThrow(ActionError);
    expect(SERVER_ONLY_ACTIONS.has("recordAiSetting")).toBe(true);
  });
});
