"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Button, Card, Field, Input, Notice, PageHeader, Select, Table, cx, formatDate, toast } from "@/components/ui";
import { postJson, useSession } from "@/lib/store";

type ProviderId = "openai" | "anthropic" | "gemini" | "openrouter";
type ProviderView = { id: ProviderId; label: string; keyHint: string; keySource: "saved" | "env" | null; last4: string | null; savedAt: string | null };
type UsageRow = { provider: ProviderId; model: string; requests: number; input: number; output: number; total: number; context: number | null; lastUsed: string };
type UsageTotals = { requests: number; input: number; output: number; total: number };
type SettingsView = {
  provider: ProviderId | null; model: string | null; updatedAt: string | null; updatedBy: string | null; providers: ProviderView[];
  usage?: { rows: UsageRow[]; overall: UsageTotals };
};
type Model = { id: string; label: string; free?: boolean; context?: number };

const num = (n: number) => n.toLocaleString("en-AU");
/** 128000 -> "128K", 1048576 -> "1M" */
const short = (n: number) => (n >= 1_000_000 ? `${+(n / 1_000_000).toFixed(1)}M` : n >= 1000 ? `${Math.round(n / 1000)}K` : String(n));

/** Administrator only: which AI provider and model the whole portal uses, and the provider API keys. */
export function Settings() {
  const { user } = useSession();
  const [view, setView] = useState<SettingsView | null>(null);
  const [loadError, setLoadError] = useState("");
  const [picked, setPicked] = useState<ProviderId | null>(null);
  const [keyInput, setKeyInput] = useState("");
  const [replacing, setReplacing] = useState(false);
  const [models, setModels] = useState<Model[] | null>(null);
  const [modelsError, setModelsError] = useState("");
  const [model, setModel] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    fetch("/api/settings", { cache: "no-store" })
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error ?? "Could not load settings."); return d as SettingsView; })
      .then((d) => { setView(d); if (d.provider) setPicked(d.provider); })
      .catch((e: Error) => setLoadError(e.message));
  }, []);

  const p = view?.providers.find((x) => x.id === picked) ?? null;
  const hasKey = !!p?.keySource;

  // Load the provider's live model list once a key is available (OpenRouter's list is public).
  useEffect(() => {
    if (!picked || !view) return;
    const prov = view.providers.find((x) => x.id === picked);
    if (!prov?.keySource && picked !== "openrouter") return;
    let live = true;
    postJson("/api/settings", { op: "models", provider: picked }, `Loading ${prov?.label ?? ""} models`)
      .then((r: { models: Model[] }) => {
        if (!live) return;
        setModels(r.models);
        setModelsError("");
        // Show the saved model when this is the active provider; otherwise wait for a choice.
        setModel(view.provider === picked && view.model && r.models.some((m) => m.id === view.model) ? view.model : "");
      })
      .catch((e: Error) => live && setModelsError(e.message));
    return () => { live = false; };
  }, [picked, view]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (models ?? []).filter((m) => !q || m.label.toLowerCase().includes(q));
  }, [models, search]);

  if (user?.role !== "admin") return <Notice tone="warn">Settings are managed by the administrator.</Notice>;
  if (loadError) return <Notice tone="bad" title="Settings unavailable">{loadError}</Notice>;
  if (!view) return <p className="text-sm text-muted">Loading settings…</p>;

  const choose = (id: ProviderId) => {
    if (id === picked) return;
    setPicked(id);
    setModels(null);
    setModelsError("");
    setModel("");
    setSearch("");
    setKeyInput("");
    setReplacing(false);
  };

  const saveKey = async () => {
    if (!p) return;
    setBusy(true);
    try {
      const r = await postJson("/api/settings", { op: "saveKey", provider: p.id, key: keyInput.trim() }, `Checking and saving ${p.label} key`);
      setKeyInput("");
      setReplacing(false);
      setView((v) => ({ ...r, usage: v?.usage }));
      toast(`${p.label} key saved. Now choose a model.`);
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const removeKey = async () => {
    if (!p || !confirm(`Remove the saved ${p.label} key?`)) return;
    setBusy(true);
    try {
      const r = await postJson("/api/settings", { op: "removeKey", provider: p.id }, `Removing ${p.label} key`);
      setView((v) => ({ ...r, usage: v?.usage }));
      setModels(null);
      setModel("");
      toast("Key removed.");
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const saveModel = async () => {
    if (!p || !model) return;
    setBusy(true);
    try {
      const r = await postJson("/api/settings", { op: "select", provider: p.id, model }, "Saving AI model");
      setView((v) => ({ ...r, usage: v?.usage }));
      toast(`The portal now uses ${p.label} · ${model}.`);
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  const active = view.providers.find((x) => x.id === view.provider);
  const isActive = view.provider === picked && view.model === model;

  return (
    <>
      <PageHeader eyebrow="Administrator" title="Settings" description="Choose the AI provider and model the whole portal uses for drafting, feedback and learning support." />

      <Card title="AI model in use" className="mb-4">
        <div className="flex flex-wrap items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-accent text-on-accent"><Icon name="sparkle" size={18} /></span>
          {active && view.model ? (
            <div>
              <p className="text-lg font-medium">{active.label} · <span className="font-mono text-[15px]">{view.model}</span></p>
              <p className="text-[13px] text-muted">Chosen by {view.updatedBy} on {formatDate(view.updatedAt ?? undefined, true)}</p>
            </div>
          ) : (
            <div>
              <p className="text-lg font-medium">Default: OpenRouter free models</p>
              <p className="text-[13px] text-muted">Nothing chosen yet. Uses the OpenRouter key from .env{view.providers.find((x) => x.id === "openrouter")?.keySource ? "" : " (none set, so AI is off)"}.</p>
            </div>
          )}
        </div>
      </Card>

      <Card title="1. Choose a provider" className="mb-4">
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4" role="radiogroup" aria-label="AI provider">
          {view.providers.map((x) => (
            <button
              key={x.id}
              type="button"
              role="radio"
              aria-checked={picked === x.id}
              onClick={() => choose(x.id)}
              className={cx("glass flex flex-col items-start gap-3 rounded-[24px] p-5 text-left transition-colors", picked === x.id ? "bg-brand text-on-brand" : "bg-sunken text-ink hover:bg-line")}
            >
              <span className="flex w-full items-center justify-between gap-2">
                <span className="text-[15px] font-medium">{x.label}</span>
                {view.provider === x.id && <Badge tone="ok" icon="check">In use</Badge>}
              </span>
              <span className={cx("text-xs", picked === x.id ? "opacity-80" : "text-muted")}>
                {x.keySource === "saved" ? `Key saved, ending ${x.last4}` : x.keySource === "env" ? "Key from .env" : "No key yet"}
              </span>
            </button>
          ))}
        </div>
      </Card>

      {p && (
        <div className="grid items-start gap-4 lg:grid-cols-2">
          <Card title={`2. ${p.label} API key`} description="Stored encrypted. Only the last 4 characters are ever shown.">
            {hasKey && !replacing ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-sm">
                  <Icon name="lock" size={15} className="text-ok" />
                  {p.keySource === "saved" ? <>Saved key ending <span className="font-mono">{p.last4}</span>{p.savedAt && <span className="text-muted"> · {formatDate(p.savedAt)}</span>}</> : <>Using the key from <span className="font-mono">.env</span></>}
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button size="sm" onClick={() => setReplacing(true)} disabled={busy}>{p.keySource === "env" ? "Save a different key" : "Replace key"}</Button>
                  {p.keySource === "saved" && <Button size="sm" variant="danger" onClick={removeKey} disabled={busy}>Remove key</Button>}
                </div>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <Field label="API key" required hint={`${p.keyHint}. Checked with ${p.label} before it is saved.`}>
                  {(id) => <Input id={id} type="password" autoComplete="off" spellCheck={false} placeholder="Paste the key here" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} />}
                </Field>
                <div className="flex gap-2">
                  <Button variant="primary" icon="check" disabled={busy || keyInput.trim().length < 20} onClick={saveKey}>Save key</Button>
                  {replacing && <Button onClick={() => { setReplacing(false); setKeyInput(""); }}>Cancel</Button>}
                </div>
              </div>
            )}
          </Card>

          <Card title="3. Choose a model" description={p.id === "openrouter" ? "Free OpenRouter models only, live from OpenRouter." : "The live list from the provider for this key."}>
            {!hasKey && p.id !== "openrouter" ? (
              <p className="text-sm text-muted">Save the API key first. The model list loads from {p.label} once the key works.</p>
            ) : modelsError ? (
              <Notice tone="bad">{modelsError}</Notice>
            ) : !models ? (
              <p className="text-sm text-muted">Loading models…</p>
            ) : (
              <div className="flex flex-col gap-3">
                <Input aria-label="Search models" placeholder={`Search ${models.length} ${p.id === "openrouter" ? "free " : ""}models`} value={search} onChange={(e) => setSearch(e.target.value)} />
                <Field label="Model" required>
                  {(id) => (
                    <Select id={id} value={model} onChange={(e) => setModel(e.target.value)}>
                      <option value="">Select a model…</option>
                      {shown.map((m) => <option key={m.id} value={m.id}>{m.label}{m.context ? ` · ${short(m.context)} tokens` : ""}{m.free ? " · free" : ""}</option>)}
                    </Select>
                  )}
                </Field>
                {shown.length === 0 && <p className="text-xs text-muted">No models match.</p>}
                {model && (() => { const m = models.find((x) => x.id === model); return <p className="text-xs text-muted">Token limit per request: {m?.context ? `${num(m.context)} tokens` : "not published by the provider"}</p>; })()}
                {p.id === "openrouter" && !hasKey && <Notice tone="warn">Save an OpenRouter key before using a model.</Notice>}
                <Button variant="primary" disabled={busy || !model || isActive || !hasKey} onClick={saveModel}>
                  {isActive ? "In use" : "Save and use this model"}
                </Button>
              </div>
            )}
          </Card>
        </div>
      )}

      <TokenUsage usage={view.usage} />
    </>
  );
}

function TokenUsage({ usage }: { usage?: { rows: UsageRow[]; overall: UsageTotals } }) {
  const label = (id: ProviderId) => ({ openai: "OpenAI", anthropic: "Anthropic", gemini: "Gemini", openrouter: "OpenRouter" })[id];
  return (
    <Card padded={false} className="mt-4" title="Token usage" description="Tokens counted by each provider for the portal's AI requests. Token limit is the most a model accepts in one request.">
      {!usage || usage.rows.length === 0 ? (
        <p className="px-6 pb-4 text-sm text-muted">No AI requests yet. Usage appears here after the first AI request.</p>
      ) : (
        <>
          <div className="grid gap-3 px-6 pb-4 sm:grid-cols-4">
            {([["Total tokens used", usage.overall.total], ["Input tokens", usage.overall.input], ["Output tokens", usage.overall.output], ["AI requests", usage.overall.requests]] as const).map(([k, v]) => (
              <div key={k} className="rounded-[20px] bg-sunken px-4 py-3">
                <p className="text-[13px] text-muted">{k}</p>
                <p className="tnum mt-1 text-2xl font-medium tracking-tight">{num(v)}</p>
              </div>
            ))}
          </div>
          <Table dense head={["Provider", "Model", "Token limit", "Requests", "Input", "Output", "Total used", "Last used"]}>
            {usage.rows.map((r) => (
              <tr key={`${r.provider}/${r.model}`}>
                <td>{label(r.provider)}</td>
                <td className="font-mono text-xs">{r.model}</td>
                <td className="tnum">{r.context ? num(r.context) : <span className="text-muted">not published</span>}</td>
                <td className="tnum">{num(r.requests)}</td>
                <td className="tnum">{num(r.input)}</td>
                <td className="tnum">{num(r.output)}</td>
                <td className="tnum font-medium">{num(r.total)}</td>
                <td className="text-xs whitespace-nowrap text-muted">{formatDate(r.lastUsed, true)}</td>
              </tr>
            ))}
            <tr className="font-medium">
              <td colSpan={3}>All models</td>
              <td className="tnum">{num(usage.overall.requests)}</td>
              <td className="tnum">{num(usage.overall.input)}</td>
              <td className="tnum">{num(usage.overall.output)}</td>
              <td className="tnum">{num(usage.overall.total)}</td>
              <td />
            </tr>
          </Table>
        </>
      )}
    </Card>
  );
}
