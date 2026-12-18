"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import {
  Badge, Button, Card, Checkbox, Field, Input, MultiSelect, Notice, PageHeader, Select, Table, Textarea, attempt, cx, toast,
} from "@/components/ui";
import { mergeExtractions, type Extracted } from "@/lib/extract";
import { can } from "@/lib/gating";
import { COUNTRIES, LANGUAGES } from "@/lib/options";
import { act, setCurrentStudent, upload, useAppState, useSession } from "@/lib/store";
import type { CreditTransfer, CTStatus, ExtractedField, FileRef, SourceDoc } from "@/lib/types";

type Kind = SourceDoc["kind"];
type Loaded = { doc: SourceDoc; extracted: Extracted; readable: boolean };

const DOCS: { kind: Kind; label: string; required: boolean }[] = [
  { kind: "enrolment", label: "Enrolment form", required: true },
  { kind: "ptr", label: "Pre-training review", required: true },
  { kind: "credit", label: "Credit transfer form", required: false },
];

export function Intake() {
  const s = useAppState();
  const { user } = useSession();
  const router = useRouter();
  const [files, setFiles] = useState<Partial<Record<Kind, Loaded>>>({});
  const [edits, setEdits] = useState<{ key: string; map: Record<string, Partial<ExtractedField>> }>({ key: "", map: {} });
  const [nationalities, setNationalities] = useState<string[]>([]);
  const [natVerified, setNatVerified] = useState(false);
  const [languages, setLanguages] = useState<string[]>([]);
  const [notes, setNotes] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [cts, setCts] = useState<CreditTransfer[]>([]);
  const [ctUnit, setCtUnit] = useState("");
  const [account, setAccount] = useState({ username: "", password: "" });
  const [busy, setBusy] = useState<Kind | "create" | null>(null);

  // Extracted fields derive from the two sources; only manual corrections are state, reset when a source changes.
  const enrolId = files.enrolment?.doc.fileId;
  const ptrId = files.ptr?.doc.fileId;
  const srcKey = `${enrolId}|${ptrId}`;
  const base = useMemo(
    () => (files.enrolment && files.ptr ? mergeExtractions(files.enrolment.extracted, files.ptr.extracted) : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [enrolId, ptrId],
  );
  const editMap = edits.key === srcKey ? edits.map : {};
  const fields = base ? base.map((f) => ({ ...f, ...editMap[f.key] })) : null;

  if (!user || !can(user.role, "manage-students")) return <Notice tone="warn">Administrator access required.</Notice>;

  const onFile = async (kind: Kind, file: File) => {
    setBusy(kind);
    try {
      const r = await upload(`/api/files?purpose=source&name=${encodeURIComponent(file.name)}`, file);
      const ref = r.file as FileRef;
      const loaded: Loaded = { doc: { ...ref, kind }, extracted: r.extracted as Extracted, readable: r.readable };
      setFiles((prev) => ({ ...prev, [kind]: loaded }));
      if (!r.readable) toast("Text could not be read from this file type. Enter the values manually.", "warn");
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(null);
    }
  };

  const update = (key: string, patch: Partial<ExtractedField>) => setEdits({ key: srcKey, map: { ...editMap, [key]: { ...editMap[key], ...patch } } });
  const value = (k: string) => fields?.find((f) => f.key === k)?.value ?? "";
  const unresolved = (fields ?? []).filter((f) => (f.conflict && !f.resolved) || (["name", "dob"].includes(f.key) && !f.value.trim()));
  const ctChosen = cts.every((c) => c.status);
  const ready = !!files.enrolment && !!files.ptr && !!fields && unresolved.length === 0 && ctChosen && !!account.username && account.password.length >= 10;

  const create = async () => {
    setBusy("create");
    let newId = "";
    const ok = await attempt(async () => {
      const r = await act("createStudent", {
        studentId: "", studentCode: value("studentId"), name: value("name"), dob: value("dob"), residence: "Australia", nationalities, nationalityVerified: natVerified,
        languages, englishLevel: value("english"), firstLanguage: value("firstLanguage"), education: value("education"), employment: value("employment"), notes, trainerId,
        sources: Object.values(files).map((l) => l!.doc), fields: fields!, creditTransfers: cts,
      }, { account });
      newId = [...r.view.students].sort((a, b) => a.createdAt.localeCompare(b.createdAt)).pop()?.id ?? "";
      return r;
    }, "Student created and templates assigned");
    setBusy(null);
    if (ok) {
      if (newId) setCurrentStudent(newId);
      router.push("/enrolment");
    }
  };

  return (
    <>
      <PageHeader eyebrow="02 Student intake" title="Create student" description="Extract data once, verify it, then reuse it in every applicable document." />
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_320px]">
        <div className="flex flex-col gap-4">
          <Card title="Source documents" description="Word, PDF or text. Files are stored unchanged.">
            <ul className="flex flex-col divide-y divide-line">
              {DOCS.map((d) => {
                const l = files[d.kind];
                return (
                  <li key={d.kind} className="flex flex-wrap items-center justify-between gap-3 py-2.5 first:pt-0 last:pb-0">
                    <div className="flex items-center gap-3">
                      <span className={cx("grid size-9 place-items-center rounded-full", l ? "bg-ok-soft text-ok" : "bg-sunken text-muted")}><Icon name={l ? "check" : "file"} /></span>
                      <div>
                        <p className="text-sm font-medium">{d.label} <Badge>{d.required ? "Required" : "Optional"}</Badge></p>
                        <p className="text-xs text-muted">{l ? <>{l.doc.name} · <span className="font-mono">sha256 {l.doc.sha256.slice(0, 12)}…</span></> : d.required ? "Not uploaded" : "Not supplied"}</p>
                      </div>
                    </div>
                    <label className="inline-flex h-8 cursor-pointer items-center gap-1.5 rounded-full bg-sunken px-3 text-[13px] font-medium hover:bg-line">
                      <Icon name="upload" size={14} /> {busy === d.kind ? "Uploading…" : "Upload"}
                      <input type="file" className="sr-only" accept=".docx,.pdf,.txt" aria-label={`Upload ${d.label}`} onChange={(e) => { const f = e.target.files?.[0]; if (f) void onFile(d.kind, f); e.target.value = ""; }} />
                    </label>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title="Extracted profile" description="Each value shows its document and page. Conflicts and missing values need manual review." padded={false}>
            {!fields ? <p className="px-4 py-6 text-center text-sm text-muted">Upload the enrolment form and pre-training review.</p> : (
              <Table head={["Field", "Value", "Source", "Status"]}>
                {fields.map((f) => (
                  <tr key={f.key} className={cx(f.conflict && !f.resolved && "bg-warn-soft/40", f.missing && !f.value && "bg-bad-soft/30")}>
                    <td className="font-medium whitespace-nowrap">{f.label}</td>
                    <td className="min-w-64">
                      <Input aria-label={f.label} value={f.value} onChange={(e) => update(f.key, { value: e.target.value, source: "manual", resolved: true })} />
                      {f.conflict && !f.resolved && (
                        <div className="mt-1.5 flex flex-col gap-0.5 text-xs">
                          <span className="text-warn">Documents disagree. Choose the verified value:</span>
                          <button className="text-left underline" onClick={() => update(f.key, { resolved: true })}>Keep “{f.value}”</button>
                          <button className="text-left underline" onClick={() => update(f.key, { value: f.conflict!.value, source: f.conflict!.source, resolved: true })}>
                            Use “{f.conflict.value}” ({f.conflict.source.docName} p.{f.conflict.source.page})
                          </button>
                        </div>
                      )}
                    </td>
                    <td className="text-xs whitespace-nowrap text-muted">{f.source === "manual" ? "Manual entry" : f.source ? `${f.source.docName}, p.${f.source.page}` : "None"}</td>
                    <td>{f.conflict && !f.resolved ? <Badge tone="warn">Conflict</Badge> : f.missing && !f.value ? <Badge tone="bad">Missing</Badge> : f.source === "manual" ? <Badge tone="info">Manual</Badge> : <Badge tone="ok">Extracted</Badge>}</td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>

          <Card title="Residence, nationality and language" description="Optional, self-described and verified. Never inferred from a name or age.">
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Country of residence">{(id) => <Input id={id} value="Australia" disabled />}</Field>
              <Field label="Nationality" hint="Searchable; multiple allowed; type to add Other.">
                {(id) => <MultiSelect id={id} options={COUNTRIES} value={nationalities} onChange={setNationalities} placeholder="Not disclosed" />}
              </Field>
              <Field label="Language preferences" hint="Self-described; optional.">
                {(id) => <MultiSelect id={id} options={LANGUAGES} value={languages} onChange={setLanguages} placeholder="Not disclosed" />}
              </Field>
              <Field label="Additional information" hint="Student-provided notes.">{(id) => <Textarea id={id} rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />}</Field>
            </div>
            <div className="mt-3"><Checkbox label="Nationality verified" checked={natVerified} disabled={!nationalities.length} onChange={setNatVerified} /></div>
          </Card>

          <Card title="Credit transfer" description="Requested, approved or declined per unit. Only approved units are excluded from assessment.">
            <div className="mb-3 flex gap-2">
              <Select aria-label="Unit for credit transfer" value={ctUnit} onChange={(e) => setCtUnit(e.target.value)}>
                <option value="">Select a unit</option>
                {s.units.filter((u) => !cts.some((c) => c.unit === u.code)).map((u) => <option key={u.code} value={u.code}>{u.code} {u.title}</option>)}
              </Select>
              <Button disabled={!ctUnit} icon="plus" onClick={() => { setCts([...cts, { unit: ctUnit, status: "" as CTStatus, evidence: "", evidenceFiles: [] }]); setCtUnit(""); }}>Add</Button>
            </div>
            {cts.length === 0 ? <p className="text-sm text-muted">None requested.</p> : (
              <ul className="flex flex-col gap-2">
                {cts.map((c, i) => (
                  <li key={c.unit} className="grid gap-2 rounded-2xl border border-line p-3 sm:grid-cols-[120px_150px_1fr_auto] sm:items-center">
                    <span className="text-sm font-medium">{c.unit}</span>
                    <Select aria-label={`${c.unit} status`} value={c.status} onChange={(e) => setCts(cts.map((x, j) => (j === i ? { ...x, status: e.target.value as CTStatus } : x)))}>
                      <option value="">Select…</option><option value="requested">Requested</option><option value="approved">Approved</option><option value="declined">Declined</option>
                    </Select>
                    <Input aria-label={`${c.unit} evidence`} placeholder="Supporting evidence" value={c.evidence} onChange={(e) => setCts(cts.map((x, j) => (j === i ? { ...x, evidence: e.target.value } : x)))} />
                    <Button size="sm" variant="ghost" icon="trash" aria-label={`Remove ${c.unit}`} onClick={() => setCts(cts.filter((_, j) => j !== i))} />
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>

        <aside className="flex flex-col gap-4 lg:sticky lg:top-20">
          <Card title="Create">
            <div className="flex flex-col gap-3">
              <Field label="Assigned trainer" hint="Optional; can be assigned later.">
                {(id) => (
                  <Select id={id} value={trainerId} onChange={(e) => setTrainerId(e.target.value)}>
                    <option value="">Select a trainer…</option>
                    {s.trainers.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Student username" required>{(id) => <Input id={id} autoComplete="off" value={account.username} onChange={(e) => setAccount({ ...account, username: e.target.value })} />}</Field>
              <Field label="Initial password" required hint="At least 10 characters.">{(id) => <Input id={id} type="password" autoComplete="new-password" value={account.password} onChange={(e) => setAccount({ ...account, password: e.target.value })} />}</Field>
              <Button variant="primary" disabled={!ready || busy === "create"} onClick={create}>{busy === "create" ? "Creating…" : "Create student"}</Button>
              {!ready && <p className="text-xs text-muted">{!files.enrolment || !files.ptr ? "Upload both required documents." : unresolved.length ? "Resolve conflicts and missing name or date of birth." : !ctChosen ? "Choose a status for each credit transfer." : "Set the student's sign-in."}</p>}
            </div>
          </Card>
        </aside>
      </div>
    </>
  );
}
