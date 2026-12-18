"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, Notice, PageHeader, StatusBadge, Table, Textarea, attempt, cx, toast } from "@/components/ui";
import { callAi } from "@/lib/ai";
import { can, excludedUnits, unitEligibility } from "@/lib/gating";
import { act, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { CATEGORY_LABEL, type AssessmentInstance, type Decision } from "@/lib/types";

export function Marking() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const queue = s.instances.filter((i) => ["Submitted", "In review", "Marked"].includes(i.status));
  const [openId, setOpenId] = useState<string | null>(null);
  const open = queue.find((i) => i.id === openId) ?? queue.find((i) => i.status !== "Marked");
  if (!user) return null;
  return (
    <>
      <PageHeader title="Marking" description="Separate AI suggestions from actual assessor decisions." />
      {!can(user.role, "mark") && <div className="mb-3"><Notice tone="neutral">Read only. Assessor decisions are recorded by trainers.</Notice></div>}
      <div className="grid items-start gap-4 lg:grid-cols-[280px_1fr]">
        <Card title="Submitted work" padded={false}>
          {queue.length === 0 ? <div className="p-4"><Empty title="Nothing submitted" /></div> : (
            <ul className="divide-y divide-line">
              {queue.map((i) => (
                <li key={i.id}>
                  <button onClick={() => setOpenId(i.id)} className={cx("flex w-full items-center justify-between gap-2 px-4 py-2.5 text-left hover:bg-sunken/60", open?.id === i.id && "bg-sunken")}>
                    <span><span className="block text-sm font-medium">{i.unit} · {CATEGORY_LABEL[i.category]}</span><span className="block text-xs text-muted">{s.students.find((x) => x.id === i.studentId)?.name}</span></span>
                    <StatusBadge status={i.status} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </Card>
        {open ? <MarkSheet key={open.id} ins={open} /> : <Empty title="Select submitted work" />}
      </div>
      {id && <Outcomes studentId={id} />}
    </>
  );
}

function MarkSheet({ ins }: { ins: AssessmentInstance }) {
  const s = useAppState();
  const { user } = useSession();
  const tpl = s.templates.find((t) => t.id === ins.templateId)!;
  const ver = tpl.versions.find((v) => v.id === ins.templateVersionId)!;
  const fields = ver.fieldMap.filter((f) => f.role === "answer");
  const st = s.students.find((x) => x.id === ins.studentId);
  const mayMark = !!user && can(user.role, "mark");
  const [fb, setFb] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.id, s.marks.find((m) => m.instanceId === ins.id && m.questionId === f.id)?.feedback ?? ""])));
  const [busy, setBusy] = useState<string | null>(null);

  const suggest = async (q: string, question: string, response: string, guide: string) => {
    if (!guide.trim()) return toast("No marking guide is mapped for this field. Add it in the template's field mapping.", "warn");
    setBusy(q);
    try {
      const r = await callAi({ task: "feedback", question, evidence: response, guide });
      await attempt(() => act("setAiSuggestion", { instanceId: ins.id, q, suggestion: r.text }));
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={tpl.title} description={`${st?.code} · ${st?.name} · master v${ver.version}`} actions={<StatusBadge status={ins.status} />}>
      <ol className="flex flex-col gap-5">
        {fields.map((f) => {
          const resp = s.revisions.find((r) => r.id === ins.active[f.id])?.text ?? "";
          const m = s.marks.find((x) => x.instanceId === ins.id && x.questionId === f.id);
          return (
            <li key={f.id} className="border-b border-line pb-5 last:border-0 last:pb-0">
              <p className="text-sm font-medium"><span className="text-muted">{f.id}.</span> {f.label}</p>
              <blockquote className="mt-1.5 rounded-2xl bg-sunken px-3 py-2.5 text-sm leading-relaxed">{resp || <span className="text-muted">No response.</span>}</blockquote>
              <div className="mt-2 grid gap-2 md:grid-cols-2">
                <div className="rounded-2xl border border-dashed border-info/40 p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <p className="text-xs font-medium text-info">AI suggestion (not a decision)</p>
                    {mayMark && <Button size="sm" variant="ghost" icon="sparkle" disabled={!resp || busy === f.id} onClick={() => suggest(f.id, f.label, resp, f.guide ?? "")}>{busy === f.id ? "Thinking…" : m?.aiSuggestion ? "Regenerate" : "Suggest"}</Button>}
                  </div>
                  <p className="text-[13px] leading-relaxed text-ink-2">{m?.aiSuggestion ?? <span className="text-faint">No suggestion.</span>}</p>
                </div>
                <div className="rounded-2xl border border-line p-3">
                  <div className="mb-1 flex items-center justify-between">
                    <p className="text-xs font-medium">Assessor decision</p>
                    {m?.decision && <Badge tone={m.decision === "S" ? "ok" : "bad"}>{m.decision === "S" ? "Satisfactory" : "Not satisfactory"} · {m.assessor}</Badge>}
                  </div>
                  <Textarea aria-label={`Feedback ${f.id}`} rows={2} disabled={!mayMark} value={fb[f.id] ?? ""} onChange={(e) => setFb({ ...fb, [f.id]: e.target.value })} placeholder="Assessor feedback" />
                  {mayMark && (
                    <div className="mt-2 flex gap-2">
                      {(["S", "NS"] as Decision[]).map((d) => (
                        <Button key={d} size="sm" variant={d === "S" ? "primary" : "danger"} disabled={!resp} onClick={() => attempt(() => act("recordDecision", { instanceId: ins.id, q: f.id, decision: d, feedback: fb[f.id] ?? "" }), `${f.id} confirmed`)}>
                          {d === "S" ? "Satisfactory" : "Not satisfactory"}
                        </Button>
                      ))}
                    </div>
                  )}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </Card>
  );
}

function Outcomes({ studentId }: { studentId: string }) {
  const s = useAppState();
  const { user } = useSession();
  const st = s.students.find((x) => x.id === studentId);
  if (!st || !user) return null;
  const excluded = excludedUnits(s, studentId);
  const mayApprove = can(user.role, "approve-outcome");
  return (
    <Card className="mt-4" padded={false} title={`Unit outcomes · ${st.code} ${st.name}`} description="Competent only after applicable evidence and assessor approval; otherwise pending or not yet competent.">
      <Table head={["Unit", "Evidence", "Outcome", ""]}>
        {s.units.map((u) => {
          const e = unitEligibility(s, studentId, u.code);
          const o = s.outcomes.find((x) => x.studentId === studentId && x.unit === u.code);
          return (
            <tr key={u.code}>
              <td><p className="font-medium">{u.code}</p><p className="max-w-xs truncate text-xs text-muted">{u.title}</p></td>
              <td className="text-xs text-muted">{excluded.has(u.code) ? <Badge tone="ok">Credit transfer approved</Badge> : e.eligible ? <Badge tone="ok" icon="check">All applicable evidence satisfactory</Badge> : e.reasons.join(" · ")}</td>
              <td>{excluded.has(u.code) ? <Badge tone="ok">Credit transfer</Badge> : <StatusBadge status={o?.status ?? "Pending"} />}{o?.approvedBy && <p className="text-[11px] text-faint">{o.approvedBy}</p>}</td>
              <td className="text-right whitespace-nowrap">
                {mayApprove && !excluded.has(u.code) && (
                  <>
                    <Button size="sm" variant="ghost" disabled={!e.eligible || o?.status === "Competent"} onClick={() => attempt(() => act("setOutcome", { studentId, unit: u.code, status: "Competent" }), `${u.code} approved`)}>Approve competent</Button>
                    <Button size="sm" variant="ghost" onClick={() => attempt(() => act("setOutcome", { studentId, unit: u.code, status: "Not yet competent" }), `${u.code} not yet competent`)}>Not yet competent</Button>
                  </>
                )}
              </td>
            </tr>
          );
        })}
      </Table>
    </Card>
  );
}
