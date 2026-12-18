// Administrator-only AI settings: provider keys (encrypted, never returned) and the model the portal uses.
import { connection } from "next/server";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { isProvider, listModels, PROVIDERS, ProviderError } from "@/lib/server/ai-providers";
import { activeAi, keyFor, publicSettings, removeKey, saveKey, selectModel, usageSummary } from "@/lib/server/ai-settings";
import { runAction } from "@/lib/server/workspace";

async function admin() {
  const u = await currentUser().catch(() => null);
  return u && u.role === "admin" ? toSessionUser(u) : null;
}
const label = (id: string) => PROVIDERS.find((p) => p.id === id)?.label ?? id;

export async function GET() {
  await connection();
  if (!(await admin())) return Response.json({ error: "Forbidden" }, { status: 403 });
  try {
    const usage = await usageSummary();
    // OpenRouter publishes token limits without a key: fill them in for models used by default.
    if (usage.rows.some((r) => r.provider === "openrouter" && !r.context)) {
      const list = await listModels("openrouter", "").catch(() => []);
      for (const r of usage.rows) if (r.provider === "openrouter" && !r.context) r.context = list.find((m) => m.id === r.model)?.context ?? null;
    }
    return Response.json({ ...(await publicSettings()), usage });
  } catch (e) {
    console.error("settings GET failed:", (e as Error).message);
    return Response.json({ error: "Could not load settings." }, { status: 500 });
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const user = await admin();
  if (!user) return Response.json({ error: "Forbidden" }, { status: 403 });
  const b = (await req.json().catch(() => ({}))) as { op?: string; provider?: string; key?: string; model?: string };
  if (!isProvider(b.provider)) return Response.json({ error: "Choose a provider." }, { status: 400 });
  const provider = b.provider;

  try {
    if (b.op === "models") {
      const key = await keyFor(provider);
      if (!key && provider !== "openrouter") return Response.json({ error: `Add an API key for ${label(provider)} first.` }, { status: 422 });
      return Response.json({ models: await listModels(provider, key ?? "") });
    }

    if (b.op === "saveKey") {
      const key = String(b.key ?? "").trim();
      if (key.length < 20 || key.length > 400 || /\s/.test(key)) return Response.json({ error: "That does not look like an API key. Paste the whole key." }, { status: 422 });
      await listModels(provider, key); // proves the key works before it is stored
      await saveKey(provider, key, user.name);
      await runAction(user, "recordAiSetting", { action: `Saved API key for ${label(provider)}`, after: `ending ${key.slice(-4)}` });
      return Response.json({ ...(await publicSettings()), models: await listModels(provider, key) });
    }

    if (b.op === "removeKey") {
      await removeKey(provider);
      await runAction(user, "recordAiSetting", { action: `Removed API key for ${label(provider)}` });
      return Response.json(await publicSettings());
    }

    if (b.op === "select") {
      const model = String(b.model ?? "").trim();
      if (!model) return Response.json({ error: "Choose a model." }, { status: 400 });
      const key = await keyFor(provider);
      if (!key) return Response.json({ error: `Add an API key for ${label(provider)} first.` }, { status: 422 });
      // For OpenRouter the list holds free models only, so a paid model can never be chosen.
      const info = (await listModels(provider, key)).find((m) => m.id === model);
      if (!info) return Response.json({ error: provider === "openrouter" ? "Only free OpenRouter models can be used." : "That model is not available for this key." }, { status: 422 });
      const before = await activeAi();
      await selectModel(provider, model, info.context, user.name);
      await runAction(user, "recordAiSetting", {
        action: "Changed AI model",
        before: before.provider ? `${label(before.provider)} · ${before.model}` : "OpenRouter free models (default)",
        after: `${label(provider)} · ${model}`,
      });
      return Response.json(await publicSettings());
    }
    return Response.json({ error: "Unknown operation." }, { status: 400 });
  } catch (e) {
    if (e instanceof ProviderError) return Response.json({ error: e.message }, { status: e.status });
    const msg = (e as Error).message ?? "";
    if (/SETTINGS_SECRET/.test(msg)) return Response.json({ error: msg }, { status: 500 });
    console.error("settings POST failed:", b.op, provider, msg); // provider errors never contain the key
    return Response.json({ error: e instanceof Error && e.name === "TimeoutError" ? "The provider did not respond in time. Try again." : "Could not reach the provider or the database." }, { status: 502 });
  }
}
