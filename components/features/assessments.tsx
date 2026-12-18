"use client";

import { useState } from "react";
import {
  Badge, Button, Card, Empty, Field, Input, Modal, MultiSelect, Notice, PageHeader, Select, StatusBadge, Tabs, Textarea, attempt, cx, formatDate, toast,
} from "@/components/ui";
import { TemplatePreview } from "@/components/template-preview";
import { callAi } from "@/lib/ai";
import { blockingDependencies, can, categoryAccess, excludedUnits, placementStatus, tabAccess } from "@/lib/gating";
import { act, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { CATEGORIES, CATEGORY_LABEL, type AssessmentInstance, type Category, type CriterionResult, type VisitCriterion } from "@/lib/types";

// Spec 04 tab descriptions.
const TAB_SUB: Record<Category, string> = {
  Theory: "Available · student responses",
  Simulation: "Where permitted · actual observed tasks",
  WorkPlacement: "Placement required · actual workplace evidence",
  TrainerObservation: "Placement visit required · trainer records actual observations",
};

export function Assessments() {
  const s = useAppState();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const [tab, setTab] = useState<Category>("Theory");
  const [openId, setOpenId] = useState<string | null>(null);
  if (!st) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  const ps = placementStatus(s, st.id);
  const excluded = excludedUnits(s, st.id);
  const instances = s.instances.filter((i) => i.studentId === st.id);
  const open = instances.find((i) => i.id === openId);
  const ta = tabAccess(tab, ps);

  return (
    <>
      <PageHeader eyebrow={`${st.code} · ${st.name}`} title="Assessments" description="Separate assessment categories with independent status and permissions." />
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <Tabs value={tab} onChange={(t) => { setTab(t); setOpenId(null); }} tabs={CATEGORIES.map((c) => ({ id: c, label: CATEGORY_LABEL[c], locked: !tabAccess(c, ps).available }))} />
        <span className="text-[13px] text-muted">{TAB_SUB[tab]}</span>
      </div>
      {!ta.available ? (
        <Notice tone="warn" title={`${CATEGORY_LABEL[tab]} is locked`}>{ta.reason}. Add a facility with an active placement first.</Notice>
      ) : (
        <div className={cx("grid items-start gap-4", open && "lg:grid-cols-[320px_1fr]")}>
          <Card padded={false} title="Units">
            <ul className="divide-y divide-line">
              {s.units.map((u) => {
                const docs = instances.filter((i) => i.unit === u.code && i.category === tab);
                const a = categoryAccess(u, tab, ps);
                return (
                  <li key={u.code} className="flex items-center justify-between gap-3 px-4 py-2">
                    <div className="min-w-0"><p className="text-sm font-medium">{u.code}</p><p className="truncate text-xs text-muted" title={u.title}>{u.title}</p></div>
                    {excluded.has(u.code) ? <Badge tone="ok">Credit transfer</Badge>
                      : docs.length === 0 ? <span className="text-xs text-faint">No document</span>
                      : !a.available ? <Badge icon="lock">{a.reason}</Badge>
                      : <span className="flex flex-wrap justify-end gap-1">{docs.map((d) => (
                          <button key={d.id} onClick={() => setOpenId(d.id)} className={cx("rounded-full ring-offset-2", openId === d.id && "ring-2 ring-ink")} aria-label={`Open ${u.code} ${CATEGORY_LABEL[tab]}`}>
                            <StatusBadge status={d.status} />
                          </button>
                        ))}</span>}
                  </li>
                );
              })}
            </ul>
          </Card>
          {open && <DocumentView key={open.id + open.lockVersion} ins={open} onClose={() => setOpenId(null)} />}
        </div>
      )}
      {tab === "TrainerObservation" && ta.available && <Visits studentId={st.id} />}
    </>
  );
}

function DocumentView({ ins, onClose }: { ins: AssessmentInstance; onClose: () => void }) {
  const s = useAppState();
  const { user } = useSession();
  const tpl = s.templates.find((t) => t.id === ins.templateId)!;
  const ver = tpl.versions.find((v) => v.id === ins.templateVersionId)!;
  const fields = ver.fieldMap.filter((f) => f.role === "answer");
  const editable = !!user && can(user.role, "edit-responses") && ["Not started", "Draft", "In review"].includes(ins.status);
  const active = (q: string) => s.revisions.find((r) => r.id === ins.active[q])?.text ?? "";
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(fields.map((f) => [f.id, active(f.id)])));
  const [support, setSupport] = useState<{ q: string; text: string } | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const blocking = blockingDependencies(s, ins.templateId, ins.templateVersionId);

  const learningSupport = async (q: string, question: string, task: "learning-support" | "model-answer") => {
    setBusy(q);
    try {
      const r = await callAi({ task, question });
      setSupport({ q: `${q} · ${task === "model-answer" ? "model answer" : "learning support"}`, text: r.text });
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(null);
    }
  };

  return (
    <Card title={tpl.title} description={`Master v${ver.version} · sha256 ${ver.file.sha256.slice(0, 12)}… · pinned`} actions={<><StatusBadge status={ins.status} /><Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} /></>}>
      {blocking.length > 0 && <div className="mb-3"><Notice tone="bad" title="Blocked until mandatory evidence is available">{blocking.map((d) => `${d.question}: ${d.document}`).join("; ")}</Notice></div>}
      <div className="grid gap-4 xl:grid-cols-2">
        <div className="flex flex-col gap-4">
          {fields.map((f) => {
            const len = (answers[f.id] ?? "").length;
            return (
              <div key={f.id}>
                <p className="mb-1.5 text-sm font-medium"><span className="text-muted">{f.id}.</span> {f.label}</p>
                <Textarea aria-label={`Response ${f.id}`} rows={4} disabled={!editable} value={answers[f.id] ?? ""} onChange={(e) => setAnswers({ ...answers, [f.id]: e.target.value })} className={cx(len > f.maxChars && "border-bad")} />
                <div className="mt-1 flex items-center justify-between text-xs">
                  <span className={len > f.maxChars ? "text-bad" : "text-faint"}>{len}/{f.maxChars}{len > f.maxChars && " · overflow blocks final export"}</span>
                  <span className="flex gap-1">
                    {user && can(user.role, "learning-support") && <Button size="sm" variant="ghost" icon="sparkle" disabled={busy === f.id} onClick={() => learningSupport(f.id, f.label, "learning-support")}>{busy === f.id ? "Thinking…" : "Learning support"}</Button>}
                    {user && can(user.role, "learning-support") && <Button size="sm" variant="ghost" disabled={busy === f.id} onClick={() => learningSupport(f.id, f.label, "model-answer")}>Model answer</Button>}
                    {editable && <Button size="sm" disabled={(answers[f.id] ?? "") === active(f.id)} onClick={() => attempt(() => act("saveResponse", { instanceId: ins.id, q: f.id, text: answers[f.id] ?? "" }), `${f.id} saved`)}>Save</Button>}
                  </span>
                </div>
              </div>
            );
          })}
          {editable && ins.status !== "Not started" && (
            <Button variant="primary" className="self-end" disabled={blocking.length > 0} onClick={() => attempt(() => act("submitInstance", { instanceId: ins.id }), "Submitted for marking")}>Submit for marking</Button>
          )}
        </div>
        <div>
          <p className="mb-1.5 text-xs font-medium text-muted">Template preview (original layout, mapped fields only)</p>
          <TemplatePreview instanceId={ins.id} refreshKey={String(ins.lockVersion)} />
        </div>
      </div>
      <Modal open={!!support} onClose={() => setSupport(null)} title={support?.q ?? ""} description="Shown separately from the student's answer. Never copied into the template.">
        <p className="text-sm leading-relaxed whitespace-pre-wrap">{support?.text}</p>
      </Modal>
    </Card>
  );
}

function Visits({ studentId }: { studentId: string }) {
  const s = useAppState();
  const { user } = useSession();
  const facilities = s.facilities.filter((f) => f.studentId === studentId && f.status !== "Not started");
  const visits = s.visits.filter((v) => v.studentId === studentId);
  const obs = s.instances.filter((i) => i.studentId === studentId && i.category === "TrainerObservation");
  const obsUnits = [...new Set(obs.map((i) => i.unit))];
  const [open, setOpen] = useState(false);
  const [v, setV] = useState({ facilityId: "", date: "", clientRef: "", units: [] as string[], followUp: "" });
  const [crit, setCrit] = useState<Record<string, { result: CriterionResult | ""; notes: string; linkedTo: string[] }>>({});
  const [aiBusy, setAiBusy] = useState(false);

  // Criteria are the observation requirements in the assigned observation templates for the chosen units.
  const requirements = obs.filter((i) => v.units.includes(i.unit)).flatMap((i) => {
    const ver = s.templates.find((t) => t.id === i.templateId)?.versions.find((x) => x.id === i.templateVersionId);
    return (ver?.fieldMap ?? []).filter((f) => f.role === "answer").map((f) => ({ key: `${i.templateId}:${f.id}`, templateId: i.templateId, fieldId: f.id, unit: i.unit, label: f.label }));
  });
  // No result is pre-selected: the assessor chooses each one from what was actually observed.
  const c = (k: string) => crit[k] ?? { result: "" as CriterionResult | "", notes: "", linkedTo: [] as string[] };
  const setC = (k: string, patch: Partial<ReturnType<typeof c>>) => setCrit((p) => ({ ...p, [k]: { ...c(k), ...patch } }));

  const organise = async () => {
    const notes = requirements.filter((r) => c(r.key).notes.trim()).map((r) => `${r.label}: ${c(r.key).notes}`).join("\n");
    if (!notes) return toast("Write your actual notes first. AI only organises what you observed.", "warn");
    setAiBusy(true);
    try { setV({ ...v, followUp: (await callAi({ task: "organise-notes", evidence: notes })).text }); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { setAiBusy(false); }
  };

  const save = async () => {
    const criteria: VisitCriterion[] = requirements.map((r) => ({
      templateId: r.templateId, fieldId: r.fieldId, unit: r.unit, label: r.label, result: c(r.key).result as CriterionResult, notes: c(r.key).notes,
      linkedTo: c(r.key).linkedTo.map((k) => { const [templateId, fieldId] = k.split(":"); return { templateId, fieldId }; }),
    }));
    if (await attempt(() => act("addVisit", { studentId, ...v, criteria }), "Visit recorded")) { setOpen(false); setCrit({}); }
  };

  return (
    <Card className="mt-4" title="Trainer visits" description="Facility, actual visit date, client reference, applicable tasks and units. Multiple visits and trainers supported."
      actions={user && can(user.role, "record-visit") && <Button variant="primary" icon="plus" disabled={!obsUnits.length} onClick={() => { setV({ facilityId: "", date: "", clientRef: "", units: [], followUp: "" }); setOpen(true); }}>Record visit</Button>}>
      {!obsUnits.length && <p className="mb-2 text-sm text-muted">No trainer observation templates are assigned to this student.</p>}
      {visits.length === 0 ? <Empty icon="eye" title="No visits recorded" /> : (
        <ul className="flex flex-col gap-2">
          {visits.map((x) => (
            <li key={x.id} className="rounded-2xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-semibold">{formatDate(x.date)} · {s.facilities.find((f) => f.id === x.facilityId)?.name} · client {x.clientRef || "n/a"}</p>
                <span className="text-xs text-muted">{s.trainers.find((t) => t.id === x.trainerId)?.name}</span>
              </div>
              <ul className="mt-1.5 flex flex-col gap-1">
                {x.criteria.map((cr) => (
                  <li key={cr.templateId + cr.fieldId} className="flex flex-wrap items-center gap-2 text-[13px]">
                    <Badge tone={cr.result === "S" ? "ok" : cr.result === "NS" ? "bad" : "neutral"}>{cr.result === "S" ? "Satisfactory" : cr.result === "NS" ? "Not satisfactory" : "Not observed"}</Badge>
                    <span className="font-medium">{cr.unit}</span> {cr.label}
                    {cr.notes && <span className="text-muted">· {cr.notes}</span>}
                    {cr.linkedTo.length > 0 && <Badge tone="info">also satisfies {cr.linkedTo.length}</Badge>}
                  </li>
                ))}
              </ul>
              {x.followUp && <p className="mt-1.5 text-xs whitespace-pre-wrap text-ink-2"><span className="text-muted">Follow-up evidence:</span> {x.followUp}</p>}
            </li>
          ))}
        </ul>
      )}
      <Modal open={open} onClose={() => setOpen(false)} wide title="Record trainer visit" description="Record only what was actually observed."
        footer={<><Button onClick={() => setOpen(false)}>Cancel</Button><Button variant="primary" disabled={!v.facilityId || !v.date || !v.units.length || requirements.some((r) => !c(r.key).result)} onClick={save}>Save visit</Button></>}>
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Facility" required>{(i) => <Select id={i} value={v.facilityId} onChange={(e) => setV({ ...v, facilityId: e.target.value, clientRef: "" })}><option value="">Select…</option>{facilities.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</Select>}</Field>
          <Field label="Actual visit date" required>{(i) => <Input id={i} type="date" max={new Date().toISOString().slice(0, 10)} value={v.date} onChange={(e) => setV({ ...v, date: e.target.value })} />}</Field>
          <Field label="Client reference">{(i) => <Select id={i} value={v.clientRef} onChange={(e) => setV({ ...v, clientRef: e.target.value })}><option value="">Select… (optional)</option>{s.clients.filter((x) => x.facilityId === v.facilityId).map((x) => <option key={x.id}>{x.ref}</option>)}</Select>}</Field>
        </div>
        <div className="mt-3">
          <Field label="Applicable tasks and units" required>{(i) => <MultiSelect id={i} options={obsUnits} value={v.units} onChange={(units) => setV((p) => ({ ...p, units: units.filter((u) => obsUnits.includes(u)) }))} placeholder="Choose observation units" />}</Field>
        </div>
        <div className="mt-3 flex flex-col gap-2">
          {requirements.map((r) => (
            <div key={r.key} className="grid gap-2 rounded-2xl border border-line p-3 sm:grid-cols-[1fr_170px]">
              <div>
                <p className="text-sm font-medium"><span className="text-muted">{r.unit} {r.fieldId}</span> {r.label}</p>
                <Input className="mt-1.5" aria-label={`Notes ${r.key}`} placeholder="Actual notes" value={c(r.key).notes} onChange={(e) => setC(r.key, { notes: e.target.value })} />
                {requirements.length > 1 && c(r.key).result && c(r.key).result !== "NO" && (
                  <div className="mt-1.5">
                    <MultiSelect
                      options={requirements.filter((o) => o.key !== r.key).map((o) => `${o.unit} ${o.fieldId}`)}
                      value={c(r.key).linkedTo.map((k) => { const o = requirements.find((x) => x.key === k); return o ? `${o.unit} ${o.fieldId}` : k; })}
                      onChange={(labels) => setC(r.key, { linkedTo: labels.map((l) => requirements.find((o) => `${o.unit} ${o.fieldId}` === l && o.key !== r.key)?.key).filter((k): k is string => !!k) })}
                      placeholder="Also satisfies (only where valid)"
                    />
                  </div>
                )}
              </div>
              <Select aria-label={`Result ${r.key}`} value={c(r.key).result} onChange={(e) => setC(r.key, { result: e.target.value as CriterionResult | "", linkedTo: e.target.value === "NO" || !e.target.value ? [] : c(r.key).linkedTo })}>
                <option value="">Select result…</option><option value="S">Satisfactory</option><option value="NS">Not satisfactory</option><option value="NO">Not observed</option>
              </Select>
            </div>
          ))}
        </div>
        <div className="mt-3">
          <Field label="Follow-up evidence">{(i) => <Textarea id={i} rows={3} value={v.followUp} onChange={(e) => setV({ ...v, followUp: e.target.value })} />}</Field>
          <Button size="sm" variant="ghost" icon="sparkle" className="mt-1.5" disabled={aiBusy} onClick={organise}>{aiBusy ? "Organising…" : "Organise my notes"}</Button>
        </div>
      </Modal>
    </Card>
  );
}
