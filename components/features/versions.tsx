"use client";

import { useMemo, useState } from "react";
import { Badge, Button, Card, Empty, Field, Notice, PageHeader, Select, Textarea, attempt, cx, formatDate, toast } from "@/components/ui";
import { PipelineReport, TemplatePreview, type Step } from "@/components/template-preview";
import { callAi } from "@/lib/ai";
import { wordDiff } from "@/lib/diff";
import { withRetry } from "@/lib/jobs";
import { can } from "@/lib/gating";
import { act, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { CATEGORY_LABEL, type AppState, type AssessmentInstance } from "@/lib/types";

type Scope = "field" | "question" | "document" | "unit" | "batch";
/** Unique per click; makes each job's idempotency key distinct across runs. */
const newBatchId = () => Date.now().toString(36);
type Job = {
  key: string; instanceId: string; q: string; status: "queued" | "running" | "done" | "failed"; attempts: number;
  text?: string; model?: string; promptConfig?: string; error?: string; baseActiveId?: string; instruction: string;
};
const EDITABLE = ["Not started", "Draft", "In review"];
const INSTRUCTIONS = ["Clarity", "Length", "Terminology", "Missing source"];

function answerFields(s: AppState, ins: AssessmentInstance) {
  return s.templates.find((t) => t.id === ins.templateId)?.versions.find((v) => v.id === ins.templateVersionId)?.fieldMap.filter((f) => f.role === "answer") ?? [];
}

/** Warnings shown with each candidate. */
function warnings(candidate: string, evidence: string, maxChars: number) {
  const w: string[] = [];
  const ev = new Set(evidence.toLowerCase().match(/[a-z']+/g) ?? []);
  const words = candidate.toLowerCase().match(/[a-z']{5,}/g) ?? [];
  const novel = [...new Set(words.filter((x) => !ev.has(x)))];
  if (words.length && novel.length / words.length > 0.45) w.push(`Many words are not in the student's response or the question (${novel.slice(0, 5).join(", ")}). Check nothing was invented.`);
  if (/\d/.test(candidate) && !/\d/.test(evidence)) w.push("Contains numbers that are not in the evidence.");
  if (candidate.length > maxChars) w.push(`Exceeds the template field limit (${candidate.length}/${maxChars}). Final export would be blocked.`);
  if (/[\u2014\u2013]/.test(candidate)) w.push("Contains a dash the style guide does not allow.");
  return w;
}

export function Versions() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const eligible = s.instances.filter((i) => i.studentId === id && EDITABLE.includes(i.status) && Object.keys(i.active).length > 0);
  const withWork = s.instances.filter((i) => i.studentId === id && Object.keys(i.active).length > 0);
  const [scope, setScope] = useState<Scope | "">("");
  const [insId, setInsId] = useState("");
  const [unit, setUnit] = useState("");
  const [q, setQ] = useState("");
  const [instruction, setInstruction] = useState("Clarity");
  const [jobs, setJobs] = useState<Job[]>([]);
  const [selected, setSelected] = useState<string | null>(null);
  const [running, setRunning] = useState(false);
  if (!st || !user) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  const mayRevise = can(user.role, "revise-drafts");
  // The regenerate form uses only what the person selected; the history panel shows the first document until then.
  const picked = withWork.find((i) => i.id === insId);
  const ins = picked ?? withWork[0];
  const fields = ins ? answerFields(s, ins).filter((f) => ins.active[f.id]) : [];
  const pickedFields = picked ? answerFields(s, picked).filter((f) => picked.active[f.id]) : [];
  const qid = pickedFields.some((f) => f.id === q) ? q : "";
  const ready = scope === "batch" || (scope === "unit" && !!unit) || (scope === "document" && !!picked) || ((scope === "field" || scope === "question") && !!qid);

  const targets = (): { instanceId: string; q: string }[] => {
    const all = (list: AssessmentInstance[]) => list.flatMap((i) => answerFields(s, i).filter((f) => i.active[f.id]).map((f) => ({ instanceId: i.id, q: f.id })));
    if (scope === "field" || scope === "question") return picked && qid ? [{ instanceId: picked.id, q: qid }] : [];
    if (scope === "document") return picked && EDITABLE.includes(picked.status) ? all([picked]) : [];
    if (scope === "unit") return unit ? all(eligible.filter((i) => i.unit === unit)) : [];
    if (scope === "batch") return all(eligible);
    return [];
  };

  const run = async () => {
    const list = targets();
    if (!list.length) return toast("Nothing eligible in this scope. Submitted or signed records are excluded.", "warn");
    const batch = newBatchId();
    const queue: Job[] = list.map((t) => ({ ...t, key: `${batch}:${t.instanceId}:${t.q}`, status: "queued", attempts: 0, instruction, baseActiveId: s.instances.find((i) => i.id === t.instanceId)?.active[t.q] }));
    setJobs(queue);
    setRunning(true);
    for (const job of queue) {
      const i = s.instances.find((x) => x.id === job.instanceId)!;
      const f = answerFields(s, i).find((x) => x.id === job.q)!;
      const ev = i.evidence[job.q];
      let result: Partial<Job> = { status: "failed", error: "No student evidence. Nothing to revise." };
      if (ev?.text.trim()) {
        try {
          // The idempotency key makes a retried job return the same candidate instead of a new one.
          const r = await withRetry(
            () => callAi({ task: "revise", question: f.label, evidence: ev.text, instruction, idempotencyKey: job.key }),
            2,
            (n) => setJobs((js) => js.map((j) => (j.key === job.key ? { ...j, status: "running", attempts: n } : j))),
          );
          result = { status: "done", text: r.text, model: r.model, promptConfig: r.promptConfig, error: undefined };
        } catch (e) {
          result = { status: "failed", error: (e as Error).message };
        }
      }
      setJobs((js) => js.map((j) => (j.key === job.key ? { ...j, ...result } : j)));
    }
    setRunning(false);
    setSelected(queue[0].key);
  };

  const job = jobs.find((j) => j.key === selected);
  const drop = (key: string) => { setJobs((js) => js.filter((j) => j.key !== key)); setSelected(null); };

  return (
    <>
      <PageHeader eyebrow={`${st.code} · ${st.name}`} title="AI review and versions" description="Rerun unsatisfactory AI-assisted drafts without losing prior work. A candidate never alters the active copy until a person chooses." />
      {withWork.length === 0 ? <Empty icon="versions" title="No drafts yet" /> : (
        <div className="grid items-start gap-4 lg:grid-cols-[320px_1fr]">
          <div className="flex flex-col gap-4">
            {mayRevise && (
              <Card title="Regenerate">
                <div className="flex flex-col gap-3">
                  <Field label="Scope">
                    {(i) => (
                      <Select id={i} value={scope} onChange={(e) => setScope(e.target.value as Scope | "")}>
                        <option value="">Select…</option>
                        <option value="field">One field</option>
                        <option value="question">One question</option>
                        <option value="document">One document</option>
                        <option value="unit">One unit</option>
                        <option value="batch">Eligible batch of drafts ({eligible.length} documents)</option>
                      </Select>
                    )}
                  </Field>
                  {(scope === "field" || scope === "question" || scope === "document") && (
                    <Field label="Document">{(i) => <Select id={i} value={picked?.id ?? ""} onChange={(e) => { setInsId(e.target.value); setQ(""); }}><option value="">Select…</option>{withWork.map((x) => <option key={x.id} value={x.id}>{x.unit} · {CATEGORY_LABEL[x.category]} · {x.status}</option>)}</Select>}</Field>
                  )}
                  {(scope === "field" || scope === "question") && (
                    <Field label={scope === "field" ? "Field" : "Question"}>{(i) => <Select id={i} value={qid} onChange={(e) => setQ(e.target.value)} disabled={!picked}><option value="">Select…</option>{pickedFields.map((f) => <option key={f.id} value={f.id}>{f.id} · {f.label.slice(0, 40)}</option>)}</Select>}</Field>
                  )}
                  {scope === "unit" && (
                    <Field label="Unit">{(i) => <Select id={i} value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">Choose…</option>{[...new Set(eligible.map((x) => x.unit))].map((u) => <option key={u}>{u}</option>)}</Select>}</Field>
                  )}
                  <Field label="Revision instructions" hint="Clarity, length, terminology or missing source.">{(i) => <Textarea id={i} rows={2} value={instruction} onChange={(e) => setInstruction(e.target.value)} />}</Field>
                  <div className="-mt-1.5 flex flex-wrap gap-1">
                    {INSTRUCTIONS.map((p) => <button key={p} type="button" onClick={() => setInstruction(p)} className={cx("rounded-full border px-2 py-0.5 text-xs", instruction === p ? "border-ink bg-brand text-on-brand" : "border-line text-muted hover:bg-sunken")}>{p}</button>)}
                  </div>
                  <Button variant="primary" icon="sparkle" disabled={running || !instruction.trim() || !ready} onClick={run}>{running ? "Generating…" : "Generate candidate"}</Button>
                  {picked && !EDITABLE.includes(picked.status) && (scope === "field" || scope === "question" || scope === "document") && <Notice tone="warn">This record is {picked.status.toLowerCase()} and cannot be overwritten. An amendment is required.</Notice>}
                </div>
              </Card>
            )}
            {jobs.length > 0 && (
              <Card title="Jobs" padded={false}>
                <ul className="divide-y divide-line">
                  {jobs.map((j) => {
                    const i = s.instances.find((x) => x.id === j.instanceId);
                    return (
                      <li key={j.key}>
                        <button onClick={() => setSelected(j.key)} disabled={j.status !== "done"} className={cx("flex w-full items-center justify-between gap-2 px-4 py-2 text-left text-sm", selected === j.key && "bg-sunken")}>
                          <span>{i?.unit} {i && CATEGORY_LABEL[i.category]} · {j.q}</span>
                          <Badge tone={j.status === "done" ? "ok" : j.status === "failed" ? "bad" : "neutral"}>{j.status}{j.attempts > 1 ? ` (try ${j.attempts})` : ""}</Badge>
                        </button>
                        {j.error && <p className="px-4 pb-2 text-xs text-bad">{j.error}</p>}
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
          </div>
          <div className="flex flex-col gap-4">
            {job?.text && <Comparison key={job.key} job={job} onDone={() => drop(job.key)} />}
            {ins && <History ins={ins} q={job?.q ?? qid} questions={fields.map((f) => f.id)} />}
          </div>
        </div>
      )}
    </>
  );
}

function Comparison({ job, onDone }: { job: Job; onDone: () => void }) {
  const s = useAppState();
  const ins = s.instances.find((i) => i.id === job.instanceId)!;
  const f = answerFields(s, ins).find((x) => x.id === job.q)!;
  const current = s.revisions.find((r) => r.id === job.baseActiveId);
  const vnum = s.revisions.filter((r) => r.instanceId === ins.id && r.questionId === job.q).length;
  const [reason, setReason] = useState("");
  const [steps, setSteps] = useState<Step[]>([]);
  const meta = { text: job.text!, instruction: job.instruction, modelId: job.model!, promptConfig: job.promptConfig!, evidenceIds: current?.evidenceIds ?? [] };
  return (
    <Card title={`Draft comparison · ${ins.unit} ${job.q}`} description={f.label} actions={<Badge tone="info">{job.model}</Badge>}>
      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-2xl border border-line p-3">
          <p className="mb-1 text-xs font-medium text-muted">Current draft · v{vnum}</p>
          <p className="text-sm leading-relaxed">{current?.text}</p>
          <p className="mt-2 text-xs text-faint">Source: student response {job.q.replace(/^F/, "R")}</p>
        </div>
        <div className="rounded-2xl border border-ink/30 p-3">
          <p className="mb-1 text-xs font-medium">Candidate draft · v{vnum + 1}</p>
          <p className="text-sm leading-relaxed">
            {wordDiff(current?.text ?? "", job.text!).map((p, i) => p.kind === "same" ? <span key={i}>{p.text}</span> : p.kind === "add" ? <ins key={i} className="bg-ok-soft text-ok no-underline">{p.text}</ins> : <del key={i} className="bg-bad-soft text-bad">{p.text}</del>)}
          </p>
          <p className="mt-2 text-xs text-faint">Source: {job.q.replace(/^F/, "R")}; instruction: {job.instruction.toLowerCase()}</p>
        </div>
      </div>
      <div className="mt-3 flex flex-col gap-2">
        {warnings(job.text!, `${ins.evidence[job.q]?.text ?? ""} ${f.label}`, f.maxChars).map((w) => <Notice key={w} tone="warn">{w}</Notice>)}
      </div>
      <div className="mt-3 grid gap-3 xl:grid-cols-2">
        <div><p className="mb-1.5 text-xs font-medium text-muted">Template preview with candidate</p><TemplatePreview instanceId={ins.id} overrides={{ [job.q]: job.text! }} onSteps={setSteps} /></div>
        <div><p className="mb-1.5 text-xs font-medium text-muted">Validation with candidate</p>{steps.length ? <PipelineReport steps={steps} /> : <p className="text-sm text-muted">Checking…</p>}</div>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <input aria-label="Change reason" placeholder="Change reason (kept in history)" value={reason} onChange={(e) => setReason(e.target.value)} className="h-10 min-w-56 flex-1 rounded-xl bg-sunken px-3 text-sm outline-none focus:ring-2 focus:ring-ink" />
        <Button onClick={async () => { if (await attempt(() => act("discardCandidate", { instanceId: ins.id, q: job.q }), "Candidate discarded")) onDone(); }}>Discard candidate</Button>
        <Button onClick={async () => { if (await attempt(() => act("saveAlternative", { instanceId: ins.id, q: job.q, c: meta, reason }), "Saved as new copy. Active draft unchanged.")) onDone(); }}>Save as new copy</Button>
        <Button variant="primary" onClick={async () => { if (await attempt(() => act("replaceActiveDraft", { instanceId: ins.id, q: job.q, c: meta, expectedActiveId: job.baseActiveId, reason }), "Active draft replaced. Previous version retained.")) onDone(); }}>Replace active draft</Button>
      </div>
    </Card>
  );
}

function History({ ins, q, questions }: { ins: AssessmentInstance; q: string; questions: string[] }) {
  const s = useAppState();
  const { user } = useSession();
  const [pick, setPick] = useState("");
  // Shows the field in focus (a chosen job or question); otherwise waits for the person to choose.
  const qq = questions.includes(pick) ? pick : questions.includes(q) ? q : "";
  const revs = useMemo(() => s.revisions.filter((r) => r.instanceId === ins.id && r.questionId === qq).sort((a, b) => b.createdAt.localeCompare(a.createdAt)), [s.revisions, ins.id, qq]);
  const locked = !EDITABLE.includes(ins.status);
  return (
    <Card padded={false} title={`Revision history · ${ins.unit} ${CATEGORY_LABEL[ins.category]}`} description="Parent, evidence links, author, timestamps, reason, template version, model and checksum."
      actions={<Select aria-label="Field" value={qq} onChange={(e) => setPick(e.target.value)} className="w-32"><option value="">Select…</option>{questions.map((x) => <option key={x}>{x}</option>)}</Select>}>
      {!qq && <p className="px-6 pb-4 text-sm text-muted">Select a field to see its revision history.</p>}
      <ol className="divide-y divide-line">
        {revs.map((r, i) => (
          <li key={r.id} className="grid gap-2 px-4 py-3 sm:grid-cols-[64px_1fr_auto]">
            <div><p className="tnum text-sm font-semibold">v{revs.length - i}</p><Badge tone={r.status === "active" ? "ok" : r.status === "alternative" ? "info" : "neutral"}>{r.status}</Badge></div>
            <div className="min-w-0">
              <p className="line-clamp-2 text-sm">{r.text}</p>
              <p className="mt-0.5 text-xs text-muted">{r.origin === "ai-edit" ? `AI edit · ${r.modelId} · ${r.promptConfig}` : r.origin === "restore" ? "Restored" : "Student response"} · {r.author} · {formatDate(r.createdAt, true)} · {r.reason}</p>
              <p className="font-mono text-[11px] text-faint">#{r.checksum.slice(0, 16)} · parent {r.parentId?.slice(-8) ?? "none"} · evidence {r.evidenceIds.map((e) => e.slice(-6)).join(", ")} · template {r.templateVersionId.slice(-6)}</p>
            </div>
            <div className="self-center">
              {r.status !== "active" && user && can(user.role, "revise-drafts") && <Button size="sm" disabled={locked} onClick={() => attempt(() => act("restoreRevision", { revisionId: r.id, reason: `Restored v${revs.length - i}` }), "Restored as a new revision")}>Restore</Button>}
            </div>
          </li>
        ))}
      </ol>
    </Card>
  );
}
