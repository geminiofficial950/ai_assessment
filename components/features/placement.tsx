"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import {
  Badge, Button, Card, Empty, Field, Input, Modal, MultiSelect, Notice, PageHeader, Select, StatusBadge, Table, Textarea, attempt, formatDate, toast,
} from "@/components/ui";
import { can, placementStatus, verifiedHours } from "@/lib/gating";
import { CONDITIONS } from "@/lib/options";
import { act, upload, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import type { ClientRecord, Facility, FileRef } from "@/lib/types";

const blankFacility = (studentId: string): Facility => ({
  id: "", studentId, name: "", type: "" as Facility["type"], address: "", supervisor: "", start: "", end: "", status: "" as Facility["status"],
  verifiedHours: 0, duties: "", records: "", attachments: [],
});
const blankClient = (facilityId: string): ClientRecord => ({
  id: "", facilityId, ref: "", age: "", conditions: [], culture: "", communication: "", support: [], activities: [], authority: "",
});

async function uploadEvidence(studentId: string, file: File): Promise<FileRef> {
  const r = await upload(`/api/files?purpose=evidence&studentId=${studentId}&name=${encodeURIComponent(file.name)}`, file);
  return r.file as FileRef;
}

export function Placement() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const [fac, setFac] = useState<Facility | null>(null);
  const [cl, setCl] = useState<ClientRecord | null>(null);
  const [att, setAtt] = useState<Facility | null>(null);
  const [actFor, setActFor] = useState<ClientRecord | null>(null);
  if (!st || !user) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  const admin = can(user.role, "manage-placement");
  const evidence = can(user.role, "add-evidence");
  const facilities = s.facilities.filter((f) => f.studentId === st.id);
  const ps = placementStatus(s, st.id);
  const clients = s.clients.filter((c) => facilities.some((f) => f.id === c.facilityId));
  const q = s.qualification;
  const hours = verifiedHours(s, st.id);

  return (
    <>
      <PageHeader
        eyebrow={`${st.code} · ${st.name}`}
        title="Placement and clients"
        description="Any number of facilities and de-identified client records. Completed hours are never inferred from scheduled dates."
        actions={admin && <Button variant="primary" icon="plus" onClick={() => setFac(blankFacility(st.id))}>Add facility</Button>}
      />
      <div className="mb-4 flex flex-col gap-2">
        {ps === "none"
          ? <Notice tone="warn" title="No placement">Workplace and trainer observation tabs are locked.</Notice>
          : <Notice tone="ok" title={ps === "completed" ? "Placement completed" : "Placement in progress"}>{ps === "in-progress" ? "Evidence-based work only." : "Workplace tasks and trainer visits are available."}</Notice>}
        <Notice tone={q.hoursVerified ? "neutral" : "warn"} title={`Verified hours: ${hours}${q.placementHours !== null ? ` of ${q.placementHours} required` : ""}`}>
          {q.hoursVerified ? `Requirement verified from ${q.hoursSource}.` : "Placement hour requirement verification pending. No compliance claim is made."} Hours alone do not establish competency.
        </Notice>
      </div>

      <Card title="Facilities" padded={false} className="mb-4">
        {facilities.length === 0 ? <div className="p-4"><Empty icon="placement" title="No facilities" /></div> : (
          <Table head={["Facility", "Type", "Supervisor", "Dates", "Status", "Verified hours", "Supporting records", ""]}>
            {facilities.map((f) => (
              <tr key={f.id}>
                <td><p className="font-medium">{f.name}</p><p className="text-xs text-muted">{f.address}</p></td>
                <td>{f.type}</td>
                <td>{f.supervisor}</td>
                <td className="text-[13px] whitespace-nowrap text-muted">{formatDate(f.start)} to {formatDate(f.end)}</td>
                <td><StatusBadge status={f.status} /></td>
                <td className="tnum">{f.verifiedHours}</td>
                <td className="text-xs">
                  {f.attachments.map((a) => <a key={a.fileId} href={`/api/files?id=${a.fileId}`} className="block underline">{a.name} → {a.unit}</a>)}
                  {f.records && <p className="text-muted">{f.records}</p>}
                </td>
                <td className="text-right whitespace-nowrap">
                  {evidence && <Button size="sm" variant="ghost" onClick={() => setAtt(f)}>File record</Button>}
                  {admin && <Button size="sm" variant="ghost" onClick={() => setFac(f)}>Edit</Button>}
                  {admin && <Button size="sm" variant="ghost" onClick={() => setCl(blankClient(f.id))}>Add client</Button>}
                </td>
              </tr>
            ))}
          </Table>
        )}
      </Card>

      <Card title="Client profiles" description="Codes only, never names. Care needs are not inferred from ethnicity or diagnosis.">
        {clients.length === 0 ? <Empty icon="students" title="No client profiles" /> : (
          <div className="grid gap-3 md:grid-cols-2">
            {clients.map((c) => (
              <article key={c.id} className="rounded-2xl border border-line p-3">
                <header className="mb-2 flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{c.ref}</p>
                    <p className="text-xs text-muted">{facilities.find((x) => x.id === c.facilityId)?.name} · Age {c.age || "not recorded"} · Authority: {c.authority}</p>
                  </div>
                  <span className="flex gap-1">
                    {evidence && <Button size="sm" variant="ghost" onClick={() => setActFor(c)}>Add activity</Button>}
                    {admin && <Button size="sm" variant="ghost" onClick={() => setCl(c)}>Edit</Button>}
                  </span>
                </header>
                <div className="mb-2 flex flex-wrap gap-1">
                  {c.conditions.map((x) => <Badge key={x} tone="info">{x}</Badge>)}
                  {c.support.map((x) => <Badge key={x}>{x}</Badge>)}
                </div>
                {c.culture && <p className="text-[13px]"><span className="text-muted">Cultural background:</span> {c.culture}</p>}
                {c.communication && <p className="text-[13px]"><span className="text-muted">Communication:</span> {c.communication}</p>}
                <div className="mt-2 border-t border-line pt-2">
                  <p className="mb-1 text-xs font-medium text-muted">Actual activities</p>
                  {c.activities.length === 0 ? <p className="text-[13px] text-faint">None recorded</p> : (
                    <ul className="flex flex-col gap-1">
                      {c.activities.map((a) => (
                        <li key={a.id} className="text-[13px]">
                          <span className="tnum text-muted">{formatDate(a.date)}</span> {a.description}{" "}
                          {a.verifiedBy ? <Badge tone="ok" icon="check">Verified by {a.verifiedBy}</Badge> : <Badge tone="warn">Awaiting supervisor verification</Badge>}
                          {a.evidenceFiles.map((f) => <a key={f.fileId} href={`/api/files?id=${f.fileId}`} className="ml-1 text-xs underline">{f.name}</a>)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </article>
            ))}
          </div>
        )}
      </Card>

      {fac && <FacilityModal value={fac} onClose={() => setFac(null)} />}
      {cl && <ClientModal value={cl} onClose={() => setCl(null)} />}
      {att && <AttachmentModal facility={att} onClose={() => setAtt(null)} />}
      {actFor && <ActivityModal client={actFor} studentId={st.id} onClose={() => setActFor(null)} />}
    </>
  );
}

function FacilityModal({ value, onClose }: { value: Facility; onClose: () => void }) {
  const [f, setF] = useState(value);
  const set = <K extends keyof Facility>(k: K, v: Facility[K]) => setF({ ...f, [k]: v });
  return (
    <Modal open onClose={onClose} wide title={value.id ? "Edit facility" : "Add facility"}
      footer={<>
        {value.id && <Button variant="danger" className="mr-auto" onClick={async () => { if (confirm("Remove this facility and its client profiles?") && (await attempt(() => act("deleteFacility", { id: value.id }), "Facility removed"))) onClose(); }}>Remove</Button>}
        <Button onClick={onClose}>Cancel</Button>
        <Button variant="primary" disabled={!f.name.trim() || !f.type || !f.status} onClick={async () => { if (await attempt(() => act("saveFacility", { facility: f }), "Facility saved")) onClose(); }}>Save facility</Button>
      </>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Name" required>{(i) => <Input id={i} value={f.name} onChange={(e) => set("name", e.target.value)} />}</Field>
        <Field label="Type">{(i) => <Select id={i} value={f.type} onChange={(e) => set("type", e.target.value as Facility["type"])}><option value="">Select…</option><option>Aged care</option><option>Disability</option><option>Other</option></Select>}</Field>
        <Field label="Address">{(i) => <Input id={i} value={f.address} onChange={(e) => set("address", e.target.value)} />}</Field>
        <Field label="Supervisor">{(i) => <Input id={i} value={f.supervisor} onChange={(e) => set("supervisor", e.target.value)} />}</Field>
        <Field label="Start date">{(i) => <Input id={i} type="date" value={f.start} onChange={(e) => set("start", e.target.value)} />}</Field>
        <Field label="End date">{(i) => <Input id={i} type="date" value={f.end} onChange={(e) => set("end", e.target.value)} />}</Field>
        <Field label="Status">{(i) => <Select id={i} value={f.status} onChange={(e) => set("status", e.target.value as Facility["status"])}><option value="">Select…</option><option>Not started</option><option>In progress</option><option>Completed</option></Select>}</Field>
        <Field label="Verified hours" hint="From supervisor-verified records, not from dates.">{(i) => <Input id={i} type="number" min={0} value={f.verifiedHours} onChange={(e) => set("verifiedHours", Number(e.target.value))} />}</Field>
        <Field label="Duties">{(i) => <Textarea id={i} rows={2} value={f.duties} onChange={(e) => set("duties", e.target.value)} />}</Field>
        <Field label="Supporting records">{(i) => <Textarea id={i} rows={2} value={f.records} onChange={(e) => set("records", e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

function AttachmentModal({ facility, onClose }: { facility: Facility; onClose: () => void }) {
  const s = useAppState();
  const [file, setFile] = useState<File | null>(null);
  const [unit, setUnit] = useState("");
  const [description, setDescription] = useState("");
  const save = async () => {
    if (!file) return;
    try {
      const ref = await uploadEvidence(facility.studentId, file);
      if (await attempt(() => act("addFacilityAttachment", { facilityId: facility.id, file: ref, unit, description }), "Record filed in the unit folder")) onClose();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };
  return (
    <Modal open onClose={onClose} title="File supporting record" description="Actual facility policies and verified reports only. Filed in the unit folder."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!file || !unit} onClick={save}>File record</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="File" required>{(i) => <input id={i} type="file" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />}</Field>
        <Field label="Unit" required>{(i) => <Select id={i} value={unit} onChange={(e) => setUnit(e.target.value)}><option value="">Choose…</option>{s.units.map((u) => <option key={u.code} value={u.code}>{u.code} {u.title}</option>)}</Select>}</Field>
        <Field label="Description">{(i) => <Input id={i} value={description} onChange={(e) => setDescription(e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

function ClientModal({ value, onClose }: { value: ClientRecord; onClose: () => void }) {
  const [c, setC] = useState(value);
  const set = <K extends keyof ClientRecord>(k: K, v: ClientRecord[K]) => setC({ ...c, [k]: v });
  return (
    <Modal open onClose={onClose} wide title={value.id ? `Edit client ${value.ref}` : "Add client profile"} description="De-identified. Restricted access. Minimise identifiers."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" onClick={async () => { if (await attempt(() => act("saveClient", { client: c }), "Client profile saved")) onClose(); }}>Save client</Button></>}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Client reference" required hint="AC01 / DS01; no real name.">{(i) => <Input id={i} value={c.ref} onChange={(e) => set("ref", e.target.value.toUpperCase())} />}</Field>
        <Field label="Age">{(i) => <Input id={i} value={c.age} onChange={(e) => set("age", e.target.value)} placeholder="Age or age band" />}</Field>
        <Field label="Disability / condition" hint="Multi-select + custom entry.">{(i) => <MultiSelect id={i} options={CONDITIONS} value={c.conditions} onChange={(v) => set("conditions", v)} />}</Field>
        <Field label="Support / mobility / equipment" hint="Multi-select + custom entry.">{(i) => <MultiSelect id={i} options={[]} value={c.support} onChange={(v) => set("support", v)} />}</Field>
        <Field label="Cultural background" hint="Optional self-described value.">{(i) => <Input id={i} value={c.culture} onChange={(e) => set("culture", e.target.value)} />}</Field>
        <Field label="Communication / preferences" hint="Documented needs.">{(i) => <Textarea id={i} rows={2} value={c.communication} onChange={(e) => set("communication", e.target.value)} />}</Field>
        <Field label="Consent or other authority" required hint="Record the authority for holding this information.">{(i) => <Input id={i} value={c.authority} onChange={(e) => set("authority", e.target.value)} />}</Field>
      </div>
    </Modal>
  );
}

function ActivityModal({ client, studentId, onClose }: { client: ClientRecord; studentId: string; onClose: () => void }) {
  const [a, setA] = useState({ date: "", description: "", verifiedBy: "" });
  const [files, setFiles] = useState<File[]>([]);
  const save = async () => {
    try {
      const refs = await Promise.all(files.map((f) => uploadEvidence(studentId, f)));
      if (await attempt(() => act("addActivity", { clientId: client.id, ...a, evidenceFiles: refs }), "Activity recorded")) onClose();
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };
  return (
    <Modal open onClose={onClose} title={`Actual activity · ${client.ref}`} description="Student evidence, date and supervisor verification."
      footer={<><Button onClick={onClose}>Cancel</Button><Button variant="primary" disabled={!a.date || !a.description.trim()} onClick={save}>Save activity</Button></>}>
      <div className="flex flex-col gap-3">
        <Field label="Date" required>{(i) => <Input id={i} type="date" max={new Date().toISOString().slice(0, 10)} value={a.date} onChange={(e) => setA({ ...a, date: e.target.value })} />}</Field>
        <Field label="What was actually done" required>{(i) => <Textarea id={i} rows={3} value={a.description} onChange={(e) => setA({ ...a, description: e.target.value })} />}</Field>
        <Field label="Supervisor verification">{(i) => <Input id={i} value={a.verifiedBy} onChange={(e) => setA({ ...a, verifiedBy: e.target.value })} placeholder="Supervisor name" />}</Field>
        <Field label="Evidence files">{(i) => <input id={i} type="file" multiple onChange={(e) => setFiles([...(e.target.files ?? [])])} className="text-sm" />}</Field>
        {files.length > 0 && <p className="flex items-center gap-1 text-xs text-muted"><Icon name="file" size={12} />{files.map((f) => f.name).join(", ")}</p>}
      </div>
    </Modal>
  );
}
