"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import {
  Button, Card, Checkbox, Empty, Field, Input, MultiSelect, PageHeader, Select, StatusBadge, Table, Textarea, attempt, formatDate, toast,
} from "@/components/ui";
import { can } from "@/lib/gating";
import { COUNTRIES, LANGUAGES } from "@/lib/options";
import { act, upload, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import type { CTStatus, FileRef, Student } from "@/lib/types";

export function Enrolment() {
  const s = useAppState();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  if (!st) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  return <EnrolmentFor key={st.id + JSON.stringify(st).length} st={st} />;
}

function EnrolmentFor({ st }: { st: Student }) {
  const s = useAppState();
  const { user } = useSession();
  const admin = !!user && can(user.role, "manage-students");
  const [d, setD] = useState(st);
  const [newCt, setNewCt] = useState("");
  const dirty = JSON.stringify(d) !== JSON.stringify(st);
  const set = <K extends keyof Student>(k: K, v: Student[K]) => setD({ ...d, [k]: v });

  const ctEvidence = async (unit: string, file: File) => {
    try {
      const r = await upload(`/api/files?purpose=evidence&studentId=${st.id}&name=${encodeURIComponent(file.name)}`, file);
      const c = st.creditTransfers.find((x) => x.unit === unit)!;
      await attempt(() => act("setCreditTransfer", { studentId: st.id, unit, status: c.status, evidence: c.evidence, evidenceFiles: [r.file as FileRef] }), "Evidence filed");
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };

  return (
    <>
      <PageHeader
        eyebrow={`${st.code} · Enrolment`}
        title={st.name}
        description={`Trainer: ${s.trainers.find((t) => t.id === st.trainerId)?.name ?? "Unassigned"} · Created ${formatDate(st.createdAt)}`}
        actions={admin && (
          <>
            <Button disabled={!dirty} onClick={() => setD(st)}>Discard</Button>
            <Button variant="primary" disabled={!dirty} onClick={() => attempt(() => act("updateStudent", { id: st.id, patch: {
              nationalities: d.nationalities, nationalityVerified: d.nationalityVerified, languages: d.languages, englishLevel: d.englishLevel, firstLanguage: d.firstLanguage ?? "",
              education: d.education, employment: d.employment, notes: d.notes, trainerId: d.trainerId,
            } }), "Profile saved")}>Save profile</Button>
          </>
        )}
      />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
        <div className="flex flex-col gap-4">
          <Card title="Verified profile">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Date of birth">{(i) => <Input id={i} value={st.dob} disabled />}</Field>
              <Field label="Country of residence">{(i) => <Input id={i} value={st.residence} disabled />}</Field>
              <Field label="Nationality" hint={d.nationalityVerified ? "Verified" : "Not verified"}>
                {(i) => admin ? <MultiSelect id={i} options={COUNTRIES} value={d.nationalities} onChange={(v) => set("nationalities", v)} placeholder="Not disclosed" /> : <Input id={i} value={st.nationalities.join(", ") || "Not disclosed"} disabled />}
              </Field>
              <Field label="Language preferences">
                {(i) => admin ? <MultiSelect id={i} options={LANGUAGES} value={d.languages} onChange={(v) => set("languages", v)} placeholder="Not disclosed" /> : <Input id={i} value={st.languages.join(", ") || "Not disclosed"} disabled />}
              </Field>
              <Field label="English" hint="From PTR or verified LLN.">{(i) => <Input id={i} disabled={!admin} value={d.englishLevel} onChange={(e) => set("englishLevel", e.target.value)} />}</Field>
              <Field label="First language" hint="Optional.">{(i) => <Input id={i} disabled={!admin} value={d.firstLanguage ?? ""} onChange={(e) => set("firstLanguage", e.target.value)} />}</Field>
              <Field label="Education">{(i) => <Input id={i} disabled={!admin} value={d.education} onChange={(e) => set("education", e.target.value)} />}</Field>
              <Field label="Employment">{(i) => <Input id={i} disabled={!admin} value={d.employment} onChange={(e) => set("employment", e.target.value)} />}</Field>
              <Field label="Assigned trainer">
                {(i) => (
                  <Select id={i} disabled={!admin} value={d.trainerId} onChange={(e) => set("trainerId", e.target.value)}>
                    <option value="">Select a trainer…</option>
                    {s.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </Select>
                )}
              </Field>
            </div>
            <div className="mt-3 flex flex-col gap-3">
              <Checkbox label="Nationality verified" disabled={!admin || !d.nationalities.length} checked={d.nationalityVerified} onChange={(v) => set("nationalityVerified", v)} />
              <Field label="Additional information">{(i) => <Textarea id={i} rows={2} disabled={!admin} value={d.notes} onChange={(e) => set("notes", e.target.value)} />}</Field>
            </div>
          </Card>
          <Card title="Extraction provenance" padded={false}>
            <Table head={["Field", "Value", "Source"]}>
              {st.fields.map((f) => (
                <tr key={f.key}>
                  <td className="font-medium">{f.label}</td>
                  <td>{f.value || <span className="text-muted">Not supplied</span>}</td>
                  <td className="text-xs text-muted">
                    {f.source === "manual" ? "Manual entry" : f.source ? `${f.source.docName}, page ${f.source.page}` : "None"}
                    {f.conflict && <> · conflict reviewed ({f.conflict.source.docName}: “{f.conflict.value}”)</>}
                  </td>
                </tr>
              ))}
            </Table>
          </Card>
        </div>
        <div className="flex flex-col gap-4">
          <Card title="Source files" description="Stored unchanged with SHA-256.">
            <ul className="flex flex-col gap-2.5">
              {st.sources.map((f) => (
                <li key={f.fileId} className="text-sm">
                  <a className="font-medium underline" href={`/api/files?id=${f.fileId}`}>{f.name}</a>
                  <p className="font-mono text-[11px] break-all text-muted">{f.sha256}</p>
                  <p className="text-xs text-faint">{f.kind} · {formatDate(f.uploadedAt, true)}</p>
                </li>
              ))}
            </ul>
          </Card>
          <Card title="Credit transfer" description="Only approved units are excluded from assessment.">
            <ul className="flex flex-col gap-2.5">
              {st.creditTransfers.map((c) => (
                <li key={c.unit} className="rounded-2xl border border-line p-3">
                  <div className="flex items-center justify-between"><span className="text-sm font-medium">{c.unit}</span><StatusBadge status={c.status} /></div>
                  <p className="mt-1 text-xs text-muted">{c.evidence || "No evidence description"}</p>
                  {c.evidenceFiles.map((f) => <a key={f.fileId} href={`/api/files?id=${f.fileId}`} className="block text-xs underline">{f.name}</a>)}
                  {c.decidedBy && <p className="text-xs text-faint">Approval: {c.decidedBy} · {formatDate(c.decidedAt)}</p>}
                  {admin && (
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {(["approved", "declined", "requested"] as CTStatus[]).filter((x) => x !== c.status).map((x) => (
                        <Button key={x} size="sm" variant={x === "approved" ? "primary" : "secondary"} onClick={() => attempt(() => act("setCreditTransfer", { studentId: st.id, unit: c.unit, status: x, evidence: c.evidence }), `${c.unit} ${x}`)}>
                          {x === "approved" ? "Approve" : x === "declined" ? "Decline" : "Reopen"}
                        </Button>
                      ))}
                      <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-sunken px-3 text-[13px] font-medium hover:bg-line">
                        <Icon name="upload" size={13} /> Evidence
                        <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void ctEvidence(c.unit, f); e.target.value = ""; }} />
                      </label>
                    </div>
                  )}
                </li>
              ))}
              {st.creditTransfers.length === 0 && <p className="text-sm text-muted">None requested.</p>}
            </ul>
            {admin && (
              <div className="mt-3 flex gap-2">
                <Select aria-label="Request credit transfer" value={newCt} onChange={(e) => setNewCt(e.target.value)}>
                  <option value="">Add request…</option>
                  {s.units.filter((u) => !st.creditTransfers.some((c) => c.unit === u.code)).map((u) => <option key={u.code} value={u.code}>{u.code}</option>)}
                </Select>
                <Button disabled={!newCt} onClick={async () => { if (await attempt(() => act("setCreditTransfer", { studentId: st.id, unit: newCt, status: "requested", evidence: "" }))) setNewCt(""); }}>Add</Button>
              </div>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
