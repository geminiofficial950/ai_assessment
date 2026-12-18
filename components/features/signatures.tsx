"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Button, Card, Empty, Field, Input, Modal, Notice, PageHeader, StatusBadge, Table, Textarea, attempt, formatDate } from "@/components/ui";
import { instanceChecksum } from "@/lib/actions";
import { can } from "@/lib/gating";
import { act, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { CATEGORY_LABEL, type AssessmentInstance } from "@/lib/types";
import { SignaturePad } from "@/components/signature-pad";

export function Signatures() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const [sign, setSign] = useState<AssessmentInstance | null>(null);
  const [amend, setAmend] = useState<AssessmentInstance | null>(null);
  const [password, setPassword] = useState("");
  const [drawing, setDrawing] = useState("");
  const [reason, setReason] = useState("");
  if (!st || !user) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  const myRole = user.role === "student" ? "student" : user.role === "trainer" ? "trainer" : null;
  const docs = s.instances.filter((i) => i.studentId === st.id && (["Submitted", "In review", "Marked", "Signed"].includes(i.status) || s.amendments.some((a) => a.instanceId === i.id)));
  const events = s.signatures.filter((x) => docs.some((d) => d.id === x.instanceId)).sort((a, b) => b.at.localeCompare(a.at));

  return (
    <>
      <PageHeader eyebrow={`${st.code} · ${st.name}`} title="Signatures" description="Genuine authenticated student and trainer signing events, bound to the exact revision signed. Amendments need a new version, a reason, renewed review and signatures." />
      <Card padded={false} title="Documents" className="mb-4">
        {docs.length === 0 ? <div className="p-4"><Empty icon="signatures" title="Nothing to sign yet" /></div> : (
          <Table head={["Document", "Status", "Revision checksum", "Student", "Trainer", ""]}>
            {docs.map((d) => {
              const sum = instanceChecksum(s, d);
              const sigs = s.signatures.filter((x) => x.instanceId === d.id);
              const cell = (role: "student" | "trainer") => {
                const valid = sigs.find((x) => x.role === role && x.boundChecksum === sum);
                if (valid) return <Badge tone="ok" icon="check">{valid.signerName} · {formatDate(valid.at)}</Badge>;
                if (sigs.some((x) => x.role === role)) return <Badge tone="warn" icon="alert">Re-signing required</Badge>;
                return <span className="text-xs text-faint">Not signed</span>;
              };
              const mineValid = myRole && sigs.some((x) => x.role === myRole && x.boundChecksum === sum);
              return (
                <tr key={d.id}>
                  <td><p className="font-medium">{d.unit}</p><p className="text-xs text-muted">{CATEGORY_LABEL[d.category]}</p></td>
                  <td><StatusBadge status={d.status} /></td>
                  <td className="font-mono text-[11px] text-muted">{sum.slice(0, 14)}…</td>
                  <td>{cell("student")}</td>
                  <td>{cell("trainer")}</td>
                  <td className="text-right whitespace-nowrap">
                    {myRole && !mineValid && <Button size="sm" onClick={() => { setPassword(""); setDrawing(""); setSign(d); }}>Sign</Button>}
                    {can(user.role, "amend") && ["Signed", "Submitted", "Marked"].includes(d.status) && <Button size="sm" variant="ghost" onClick={() => { setReason(""); setAmend(d); }}>Amend</Button>}
                  </td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>
      <div className="grid items-start gap-4 lg:grid-cols-2">
        <Card title="Signing events" description={`${events.length} events`} padded={false}>
          {events.length === 0 ? <p className="p-4 text-sm text-muted">None.</p> : (
            <ol className="divide-y divide-line">
              {events.map((e) => {
                const d = s.instances.find((i) => i.id === e.instanceId)!;
                const valid = e.boundChecksum === instanceChecksum(s, d);
                return (
                  <li key={e.id} className="flex items-start gap-3 px-4 py-2.5">
                    <span className={valid ? "text-ok" : "text-warn"}><Icon name={valid ? "shield" : "alert"} /></span>
                    <div className="min-w-0 text-sm">
                      <p><span className="font-medium">{e.signerName}</span> signed {d.unit} {CATEGORY_LABEL[d.category]} as {e.role}</p>
                      <p className="text-xs text-muted">{formatDate(e.at, true)} · {e.method}</p>
                      <p className="font-mono text-[11px] text-faint">bound to {e.boundChecksum.slice(0, 20)}…{valid ? "" : " · superseded by amendment"}</p>
                      {e.drawing && (
                        // eslint-disable-next-line @next/next/no-img-element -- authenticated, per-user file; not suited to next/image
                        <img src={`/api/files?id=${e.drawing.fileId}`} alt={`Signature of ${e.signerName}`} loading="lazy" className="mt-1.5 h-14 w-auto rounded-lg border border-line bg-white px-2" />
                      )}
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
        <Card title="Amendments" padded={false}>
          {s.amendments.filter((a) => docs.some((d) => d.id === a.instanceId)).length === 0 ? <p className="p-4 text-sm text-muted">None.</p> : (
            <ol className="divide-y divide-line">
              {s.amendments.filter((a) => docs.some((d) => d.id === a.instanceId)).map((a) => {
                const d = s.instances.find((i) => i.id === a.instanceId)!;
                return (
                  <li key={a.id} className="px-4 py-2.5 text-sm">
                    <p className="font-medium">{d.unit} {CATEGORY_LABEL[d.category]}</p>
                    <p>{a.reason}</p>
                    <p className="text-xs text-muted">{a.requestedBy} · {formatDate(a.at, true)}</p>
                  </li>
                );
              })}
            </ol>
          )}
        </Card>
      </div>

      <Modal open={!!sign} onClose={() => setSign(null)} title="Sign" description="Draw your signature, then confirm your identity with your password."
        footer={<><Button onClick={() => setSign(null)}>Cancel</Button><Button variant="primary" disabled={!password || !drawing} onClick={async () => { if (sign && (await attempt(() => act("sign", { instanceId: sign.id }, { password, drawing }), "Signed. Bound to this revision."))) setSign(null); }}>Sign</Button></>}>
        {sign && (
          <div className="flex flex-col gap-3">
            <Notice tone="neutral">{sign.unit} {CATEGORY_LABEL[sign.category]} · revision <span className="font-mono">{instanceChecksum(s, sign).slice(0, 16)}…</span></Notice>
            <p className="text-sm">{myRole === "student" ? "I declare this work is my own and the evidence is genuine." : "I declare I assessed this evidence and the decisions recorded are my own."}</p>
            <SignaturePad onChange={setDrawing} />
            <Field label="Your password">{(i) => <Input id={i} type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />}</Field>
          </div>
        )}
      </Modal>
      <Modal open={!!amend} onClose={() => setAmend(null)} title="Amendment" description="Signed records are never overwritten. The document returns to draft and needs renewed review and signatures."
        footer={<><Button onClick={() => setAmend(null)}>Cancel</Button><Button variant="primary" disabled={!reason.trim()} onClick={async () => { if (amend && (await attempt(() => act("requestAmendment", { instanceId: amend.id, reason }), "Amendment opened"))) setAmend(null); }}>Open amendment</Button></>}>
        <Field label="Reason" required>{(i) => <Textarea id={i} rows={3} value={reason} onChange={(e) => setReason(e.target.value)} />}</Field>
      </Modal>
    </>
  );
}
