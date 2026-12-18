"use client";

import { useState } from "react";
import { Badge, Button, Card, Empty, Field, Input, Modal, Notice, PageHeader, Select, Table, Textarea, attempt, formatDate } from "@/components/ui";
import { can, ROLE_LABEL } from "@/lib/gating";
import { act, postJson, useAppState, useSession } from "@/lib/store";

export function Trainers() {
  const s = useAppState();
  const { user } = useSession();
  const [open, setOpen] = useState<"trainer" | "reviewer" | null>(null);
  const [f, setF] = useState({ name: "", username: "", password: "" });
  if (!user || !can(user.role, "manage-trainers")) return <Notice tone="warn">Administrator access required.</Notice>;
  const save = async () => {
    const ok = open === "reviewer"
      ? await attempt(() => postJson("/api/auth", { op: "createReviewer", name: f.name, username: f.username, password: f.password }), "Quality reviewer account created")
      : await attempt(() => act("saveTrainer", { trainer: { id: "", name: f.name } }, { account: { username: f.username, password: f.password } }), "Trainer added with login");
    if (ok) { setOpen(null); setF({ name: "", username: "", password: "" }); }
  };
  return (
    <>
      <PageHeader title="Trainers" actions={<>
        <Button onClick={() => setOpen("reviewer")}>Add quality reviewer</Button>
        <Button variant="primary" icon="plus" onClick={() => setOpen("trainer")}>Add trainer</Button>
      </>} />
      <Card padded={false}>
        {s.trainers.length === 0 ? <div className="p-4"><Empty icon="trainers" title="No trainers" /></div> : (
          <Table head={["Name", "Assigned students", "Visits recorded"]}>
            {s.trainers.map((t) => (
              <tr key={t.id}>
                <td className="font-medium">{t.name}</td>
                <td>{s.students.filter((x) => x.trainerId === t.id).map((x) => x.code).join(", ") || "None"}</td>
                <td className="tnum">{s.visits.filter((v) => v.trainerId === t.id).length}</td>
              </tr>
            ))}
          </Table>
        )}
      </Card>
      <Modal open={!!open} onClose={() => setOpen(null)} title={open === "reviewer" ? "Add quality reviewer" : "Add trainer"} description={open === "reviewer" ? "Read audit records, review evidence and flag issues." : "Creates the trainer record and their sign-in."}
        footer={<><Button onClick={() => setOpen(null)}>Cancel</Button><Button variant="primary" onClick={save}>{open === "reviewer" ? "Add reviewer" : "Add trainer"}</Button></>}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Full name" required>{(id) => <Input id={id} value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />}</Field>
          <Field label="Username" required>{(id) => <Input id={id} autoComplete="off" value={f.username} onChange={(e) => setF({ ...f, username: e.target.value })} />}</Field>
          <Field label="Initial password" required hint="At least 10 characters.">{(id) => <Input id={id} type="password" autoComplete="new-password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />}</Field>
        </div>
      </Modal>
    </>
  );
}

export function Audit() {
  const s = useAppState();
  const { user } = useSession();
  const [flag, setFlag] = useState({ studentId: "", instanceId: "", note: "" });
  if (!user || !can(user.role, "read-audit")) return <Notice tone="warn">Audit records are available to quality reviewers.</Notice>;
  const open = s.flags.filter((f) => !f.resolvedAt);
  return (
    <>
      <PageHeader title="Audit" description="Actor, time, source, action, before/after version and approval for every change." />
      {/* The 8-column table needs the full width; the flag panels sit above it and move beside it only on very wide screens. */}
      <div className="grid items-start gap-4 min-[1800px]:grid-cols-[minmax(0,1fr)_320px]">
        <Card padded={false} title={`${s.audit.length} entries`} className="order-2 min-w-0 min-[1800px]:order-1">
          <Table dense head={["Time", "Actor", "Role", "Action", "Entity", "Before", "After", "Source"]}>
            {s.audit.slice(0, 300).map((a) => (
              <tr key={a.id}>
                <td className="tnum text-xs whitespace-nowrap text-muted">{formatDate(a.at)}<br />{new Date(a.at).toLocaleTimeString("en-AU", { hour: "2-digit", minute: "2-digit" })}</td>
                <td className="whitespace-nowrap">{a.actor}</td>
                <td><Badge>{ROLE_LABEL[a.role]}</Badge></td>
                <td className="min-w-44 font-medium">{a.action}</td>
                <td className="max-w-32 truncate font-mono text-[11px] text-muted" title={a.entity}>{a.entity}</td>
                <td className="max-w-28 truncate font-mono text-[11px] text-muted" title={a.before}>{a.before}</td>
                <td className="max-w-28 truncate font-mono text-[11px] text-muted" title={a.after}>{a.after}</td>
                <td className="max-w-44 truncate text-xs text-muted" title={a.source}>{a.source}</td>
              </tr>
            ))}
          </Table>
        </Card>
        <div className="order-1 grid items-start gap-4 md:grid-cols-2 min-[1800px]:order-2 min-[1800px]:grid-cols-1">
          <Card title="Flag an issue">
            <div className="flex flex-col gap-3">
              <Field label="Student">
                {(id) => (
                  <Select id={id} value={flag.studentId} onChange={(e) => setFlag({ ...flag, studentId: e.target.value, instanceId: "" })}>
                    <option value="">Choose…</option>
                    {s.students.map((x) => <option key={x.id} value={x.id}>{x.code} · {x.name}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Assessment (optional)">
                {(id) => (
                  <Select id={id} value={flag.instanceId} onChange={(e) => setFlag({ ...flag, instanceId: e.target.value })}>
                    <option value="">Select… (whole record if none)</option>
                    {s.instances.filter((i) => i.studentId === flag.studentId).map((i) => <option key={i.id} value={i.id}>{i.unit} {i.category}</option>)}
                  </Select>
                )}
              </Field>
              <Field label="Issue">{(id) => <Textarea id={id} rows={3} value={flag.note} onChange={(e) => setFlag({ ...flag, note: e.target.value })} />}</Field>
              <Button variant="primary" disabled={!flag.studentId || !flag.note.trim()} onClick={async () => {
                if (await attempt(() => act("raiseFlag", { studentId: flag.studentId, instanceId: flag.instanceId || undefined, note: flag.note }), "Issue flagged")) setFlag({ studentId: "", instanceId: "", note: "" });
              }}>Flag issue</Button>
            </div>
          </Card>
          <Card title={`Open flags (${open.length})`} padded={false}>
            {open.length === 0 ? <p className="p-4 text-sm text-muted">None.</p> : (
              <ul className="divide-y divide-line">
                {open.map((f) => (
                  <li key={f.id} className="px-4 py-3 text-sm">
                    <p className="font-medium">{s.students.find((x) => x.id === f.studentId)?.code} {s.instances.find((i) => i.id === f.instanceId)?.unit ?? ""}</p>
                    <p className="text-ink-2">{f.note}</p>
                    <div className="mt-1 flex items-center justify-between">
                      <span className="text-xs text-muted">{f.raisedBy} · {formatDate(f.at, true)}</span>
                      <Button size="sm" onClick={() => attempt(() => act("resolveFlag", { flagId: f.id }), "Resolved")}>Resolve</Button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </div>
      </div>
    </>
  );
}
