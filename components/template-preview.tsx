"use client";

import { useEffect, useState } from "react";
import { Icon } from "./icons";
import { cx } from "./ui";
import { postJson } from "@/lib/store";

type Para = { page: number; text: string; fieldId?: string };
export type Step = { step: string; ok: boolean; detail: string };

/** The real master document populated with current (or candidate) answers, plus the validation report. */
export function TemplatePreview({ instanceId, overrides, refreshKey, onSteps }: { instanceId: string; overrides?: Record<string, string>; refreshKey?: string; onSteps?: (s: Step[]) => void }) {
  const [paras, setParas] = useState<Para[] | null>(null);
  const [error, setError] = useState("");
  const key = JSON.stringify(overrides ?? {});
  useEffect(() => {
    let live = true;
    postJson("/api/render", { instanceId, overrides, preview: true }, "Rendering template preview")
      .then((r) => { if (live) { setParas(r.pages ?? []); onSteps?.(r.steps); setError(""); } })
      .catch((e) => live && setError((e as Error).message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [instanceId, key, refreshKey]);

  if (error) return <p className="text-sm text-bad">{error}</p>;
  if (!paras) return <p className="text-sm text-muted">Rendering template…</p>;
  if (!paras.length) return <p className="text-sm text-muted">Preview unavailable: the template could not be populated safely.</p>;
  return (
    <div className="max-h-[560px] overflow-auto rounded-xl border border-line bg-surface p-5 font-serif text-[13px] leading-6 shadow-inner">
      {paras.map((p, i) => {
        const pageBreak = i > 0 && p.page > 0 && p.page !== paras[i - 1].page;
        return (
          <div key={i}>
            {pageBreak && <div className="my-3 border-t border-dashed border-line-strong text-center font-sans text-[10px] text-faint">page {p.page}</div>}
            <p className={cx("min-h-5 whitespace-pre-wrap", p.fieldId ? "rounded bg-info-soft/60 px-1 text-ink" : "text-ink-2")}>
              {p.fieldId && <span className="mr-1 inline-flex items-center gap-0.5 font-sans text-[10px] text-info"><Icon name="marking" size={10} />{p.fieldId}</span>}
              {p.text}
            </p>
          </div>
        );
      })}
    </div>
  );
}

export function PipelineReport({ steps }: { steps: Step[] }) {
  return (
    <ol className="grid gap-2 sm:grid-cols-2">
      {steps.map((r, i) => (
        <li key={r.step} className={cx("rounded-xl border p-3", r.ok ? "border-ok/30 bg-ok-soft/50" : "border-bad/30 bg-bad-soft/50")}>
          <p className={cx("flex items-center gap-1.5 text-sm font-bold", r.ok ? "text-ok" : "text-bad")}><Icon name={r.ok ? "check" : "x"} size={14} /> {i + 1}. {r.step}</p>
          <p className="mt-1 text-xs leading-snug text-ink-2">{r.detail}</p>
        </li>
      ))}
    </ol>
  );
}
