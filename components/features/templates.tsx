"use client";

import { useState } from "react";
import { Icon } from "@/components/icons";
import {
  Badge, Button, Card, Checkbox, Empty, Field, Input, Modal, Notice, PageHeader, Select, Table, Tabs, Textarea, attempt, cx, formatDate, toast,
} from "@/components/ui";
import { PipelineReport, type Step } from "@/components/template-preview";
import { can } from "@/lib/gating";
import { act, postJson, upload, useAppState, useSession } from "@/lib/store";
import { CATEGORIES, CATEGORY_LABEL, type Category, type FileRef, type IdentityKey, type Template, type TemplateField, type TemplateVersion } from "@/lib/types";

const IDENTITY: IdentityKey[] = ["name", "code", "dob", "unit", "date", "trainer"];

export function TemplateLibrary() {
  const { user } = useSession();
  const [tab, setTab] = useState<"templates" | "units">("templates");
  if (!user || !can(user.role, "manage-templates")) return <Notice tone="warn">Administrator access required.</Notice>;
  return (
    <>
      <PageHeader title="Template library" description="Existing templates are authoritative. Masters are immutable; updates are a new uploaded version and portfolios stay pinned." />
      <div className="mb-4"><Tabs value={tab} onChange={setTab} tabs={[{ id: "templates", label: "Assessment templates" }, { id: "units", label: "Qualification library" }]} /></div>
      {tab === "templates" ? <Templates /> : <Units />}
    </>
  );
}

function Templates() {
  const s = useAppState();
  const [openId, setOpenId] = useState<string | null>(null);
  const [popup, setPopup] = useState<Template | null>(null);
  const [up, setUp] = useState({ unit: "", category: "" as Category | "" });
  const [file, setFile] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const open = s.templates.find((t) => t.id === openId);

  const openTemplate = (t: Template) => {
    setOpenId(t.id);
    if (t.versions[t.versions.length - 1].dependencies.some((d) => d.mandatory && d.status === "missing")) setPopup(t);
  };
  const uploadMaster = async () => {
    if (!file) return;
    setBusy(true);
    try {
      const r = await upload(`/api/templates?unit=${up.unit}&category=${up.category}&name=${encodeURIComponent(file.name)}`, file);
      toast(`Scanned: ${r.scan.fields} fields, ${r.scan.dependencies} attachments${r.scan.unsupported ? `. ${r.scan.unsupported}` : ""}`, r.scan.unsupported ? "warn" : "ok");
      setFile(null);
    } catch (e) {
      toast((e as Error).message, "bad");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Card title="Upload master template" description="Word (.docx) with content controls or bookmarks, or fillable PDF. The scan builds the field map and dependency register.">
        <div className="grid items-end gap-3 md:grid-cols-[160px_190px_1fr_auto]">
          <Field label="Unit">{(i) => <Select id={i} value={up.unit} onChange={(e) => setUp({ ...up, unit: e.target.value })}><option value="">Choose…</option>{s.units.map((u) => <option key={u.code}>{u.code}</option>)}</Select>}</Field>
          <Field label="Category">{(i) => <Select id={i} value={up.category} onChange={(e) => setUp({ ...up, category: e.target.value as Category | "" })}><option value="">Choose…</option>{CATEGORIES.map((c) => <option key={c} value={c}>{CATEGORY_LABEL[c]}</option>)}</Select>}</Field>
          <Field label="Master file">{(i) => <input id={i} type="file" accept=".docx,.pdf" onChange={(e) => setFile(e.target.files?.[0] ?? null)} className="text-sm" />}</Field>
          <Button variant="primary" icon="upload" disabled={!file || !up.unit || !up.category || busy} onClick={uploadMaster}>{busy ? "Scanning…" : "Upload"}</Button>
        </div>
      </Card>

      <Card padded={false} title={`${s.templates.length} templates`} className={open ? "[&>div]:max-h-72 [&>div]:overflow-auto" : undefined}>
        {s.templates.length === 0 ? <div className="p-4"><Empty icon="library" title="No templates uploaded" /></div> : (
          <Table head={["Template", "Unit", "Category", "Version", "Master SHA-256", "Status"]}>
            {s.templates.map((t) => {
              const v = t.versions[t.versions.length - 1];
              const missing = v.dependencies.filter((d) => d.mandatory && d.status === "missing").length;
              return (
                <tr key={t.id} onClick={() => openTemplate(t)} className={cx("cursor-pointer hover:bg-sunken/50", openId === t.id && "bg-sunken")}>
                  <td><button className="text-left font-medium" onClick={(e) => { e.stopPropagation(); openTemplate(t); }}>{t.title}</button><p className="text-xs text-muted">{v.fieldMap.length} fields · {v.kind.toUpperCase()}</p></td>
                  <td>{t.unit}</td>
                  <td className="whitespace-nowrap">{CATEGORY_LABEL[t.category]}</td>
                  <td className="tnum">v{v.version}</td>
                  <td className="font-mono text-xs text-muted">{v.file.sha256.slice(0, 12)}…</td>
                  <td>{v.unsupported ? <Badge tone="bad">Unsupported</Badge> : missing ? <Badge tone="bad">{missing} missing</Badge> : v.approved ? <Badge tone="ok">Approved</Badge> : !v.mappingReviewed ? <Badge tone="warn">Mapping review</Badge> : <Badge tone="warn">Awaiting approval</Badge>}</td>
                </tr>
              );
            })}
          </Table>
        )}
      </Card>

      {open && <TemplateDetail key={open.id + open.versions.length} t={open} onClose={() => setOpenId(null)} />}

      <Modal open={!!popup} onClose={() => setPopup(null)} wide title="Missing dependencies" description="Affected tasks stay blocked until mandatory evidence is available."
        footer={<Button variant="primary" onClick={() => setPopup(null)}>Review in master setup</Button>}>
        {popup && (
          <Table head={["Source unit", "Question", "Required document", "Status", "Resolution"]}>
            {popup.versions[popup.versions.length - 1].dependencies.map((d) => (
              <tr key={d.id}>
                <td>{popup.unit}</td><td>{d.question}</td><td>{d.document}{d.mandatory && <span className="text-bad"> *</span>}</td>
                <td><Badge tone={d.status === "missing" ? "bad" : "ok"}>{d.status}</Badge></td>
                <td className="text-[13px] text-muted">{d.resolution ?? "Link an existing document, upload the authentic source, or create a labelled generic blank form"}</td>
              </tr>
            ))}
          </Table>
        )}
      </Modal>
    </div>
  );
}

function TemplateDetail({ t, onClose }: { t: Template; onClose: () => void }) {
  const s = useAppState();
  const [vid, setVid] = useState(t.versions[t.versions.length - 1].id);
  const v = t.versions.find((x) => x.id === vid) ?? t.versions[t.versions.length - 1];
  const pinned = s.instances.filter((i) => i.templateId === t.id);
  const [newFile, setNewFile] = useState<File | null>(null);

  const uploadVersion = async () => {
    if (!newFile) return;
    try {
      const r = await upload(`/api/templates?templateId=${t.id}&unit=${t.unit}&category=${t.category}&name=${encodeURIComponent(newFile.name)}`, newFile);
      toast(`New skeleton version uploaded. Existing portfolios stay pinned. ${r.scan.fields} fields scanned.`);
      setNewFile(null);
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };

  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <div className="flex flex-col gap-4">
        <Card title={t.title} description={`${t.unit} · ${CATEGORY_LABEL[t.category]} · ${pinned.length} portfolios use this template`} actions={<Button size="sm" variant="ghost" icon="x" aria-label="Close" onClick={onClose} />}>
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {t.versions.map((x) => (
              <button key={x.id} onClick={() => setVid(x.id)} className={cx("rounded-full border px-2.5 py-1 text-xs", x.id === v.id ? "border-ink bg-brand text-on-brand" : "border-line text-muted hover:bg-sunken")}>v{x.version} · {x.approved ? "approved" : "draft"}</button>
            ))}
            <span className="ml-auto flex items-center gap-2">
              <input type="file" accept=".docx,.pdf" aria-label="New master version" onChange={(e) => setNewFile(e.target.files?.[0] ?? null)} className="w-44 text-xs" />
              <Button size="sm" icon="upload" disabled={!newFile} onClick={uploadVersion}>Upload new version</Button>
            </span>
          </div>
          <dl className="grid grid-cols-[110px_1fr] gap-y-1.5 text-[13px]">
            <dt className="text-muted">File</dt><dd><a className="underline" href={`/api/files?id=${v.file.fileId}`}>{v.file.name}</a></dd>
            <dt className="text-muted">Uploaded</dt><dd>{v.file.uploadedBy} · {formatDate(v.file.uploadedAt)}</dd>
            <dt className="text-muted">SHA-256</dt><dd className="font-mono text-[11px] break-all">{v.file.sha256}</dd>
            <dt className="text-muted">Storage</dt><dd>Immutable, write-once</dd>
          </dl>
          {v.unsupported && <div className="mt-3"><Notice tone="bad" title="Unsupported template">{v.unsupported}</Notice></div>}
        </Card>
        <FieldMapping key={v.id} t={t} v={v} />
      </div>
      <div className="flex flex-col gap-4">
        <MasterSetup t={t} v={v} />
        <Validation t={t} />
      </div>
    </div>
  );
}

function FieldMapping({ t, v }: { t: Template; v: TemplateVersion }) {
  const [map, setMap] = useState<TemplateField[]>(v.fieldMap);
  const upd = (id: string, p: Partial<TemplateField>) => setMap((m) => m.map((f) => (f.id === id ? { ...f, ...p } : f)));
  return (
    <Card title="Field mapping" description={v.mappingReviewed ? "Reviewed." : "Review every field. Ambiguous fields need manual mapping before approval."} padded={false}
      actions={!v.approved && <Button size="sm" variant="primary" onClick={() => attempt(() => act("saveFieldMap", { templateId: t.id, versionId: v.id, fieldMap: map }), "Field mapping saved")}>Save mapping</Button>}>
      {map.length === 0 ? <p className="p-4 text-sm text-muted">No writable fields found.</p> : (
        <ul className="divide-y divide-line">
          {map.map((f) => (
            <li key={f.id} className="grid gap-2 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-muted">
                <span className="font-semibold text-ink">{f.id}</span><Badge>{f.anchor.type}: {f.anchor.name}</Badge>{f.ambiguous && <Badge tone="warn">Needs manual mapping</Badge>}
              </div>
              <div className="grid gap-2 sm:grid-cols-[1fr_130px_110px_90px]">
                <Input aria-label={`${f.id} label`} disabled={v.approved} value={f.label} onChange={(e) => upd(f.id, { label: e.target.value })} />
                <Select aria-label={`${f.id} role`} disabled={v.approved} value={f.role} onChange={(e) => upd(f.id, { role: e.target.value as TemplateField["role"] })}>
                  <option value="answer">Answer</option><option value="identity">Identity</option><option value="declaration">Declaration</option>
                </Select>
                <Select aria-label={`${f.id} identity`} disabled={v.approved || f.role !== "identity"} value={f.identityKey ?? ""} onChange={(e) => upd(f.id, { identityKey: (e.target.value || undefined) as IdentityKey })}>
                  <option value="">—</option>{IDENTITY.map((k) => <option key={k} value={k}>{k}</option>)}
                </Select>
                <Input aria-label={`${f.id} limit`} type="number" min={1} disabled={v.approved} value={f.maxChars || ""} placeholder="Limit" onChange={(e) => upd(f.id, { maxChars: Number(e.target.value) })} />
              </div>
              {f.role === "answer" && <Textarea aria-label={`${f.id} marking guide`} rows={2} disabled={v.approved} value={f.guide ?? ""} onChange={(e) => upd(f.id, { guide: e.target.value })} placeholder="Marking guide (from the assessor guide)" />}
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}

function MasterSetup({ t, v }: { t: Template; v: TemplateVersion }) {
  const [link, setLink] = useState<Record<string, string>>({});
  const uploadSource = async (depId: string, file: File) => {
    try {
      const r = await upload(`/api/files?purpose=dependency&name=${encodeURIComponent(file.name)}`, file);
      await attempt(() => act("resolveDependency", { templateId: t.id, versionId: v.id, depId, status: "uploaded", resolution: `${file.name} · sha256 ${(r.file as FileRef).sha256.slice(0, 12)}…`, file: r.file as FileRef }), "Source uploaded");
    } catch (e) {
      toast((e as Error).message, "bad");
    }
  };
  return (
    <Card title="Master setup" description="Dependency register from the initial scan.">
      {v.dependencies.length === 0 ? <p className="text-sm text-muted">No attachments referenced.</p> : (
        <ul className="flex flex-col gap-2.5">
          {v.dependencies.map((d) => (
            <li key={d.id} className="rounded-2xl border border-line p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm"><span className="font-medium">{d.question}</span> needs <span className="font-medium">{d.document}</span>{d.mandatory && " (mandatory)"}</p>
                <Badge tone={d.status === "missing" ? "bad" : "ok"}>{d.status === "generic" ? "generic blank" : d.status}</Badge>
              </div>
              {d.resolution && <p className="mt-1 text-xs text-muted">{d.resolution}</p>}
              {d.status === "missing" && !v.approved && (
                <div className="mt-2 flex flex-wrap gap-2">
                  <Input aria-label="Existing document reference" placeholder="Existing document reference" className="h-8 w-52" value={link[d.id] ?? ""} onChange={(e) => setLink({ ...link, [d.id]: e.target.value })} />
                  <Button size="sm" disabled={!link[d.id]?.trim()} onClick={() => attempt(() => act("resolveDependency", { templateId: t.id, versionId: v.id, depId: d.id, status: "linked", resolution: `Linked to ${link[d.id]}` }), "Linked")}>Link existing</Button>
                  <label className="inline-flex h-8 cursor-pointer items-center gap-1 rounded-full bg-sunken px-3 text-[13px] font-medium hover:bg-line">
                    <Icon name="upload" size={13} /> Upload authentic source
                    <input type="file" className="sr-only" onChange={(e) => { const f = e.target.files?.[0]; if (f) void uploadSource(d.id, f); e.target.value = ""; }} />
                  </label>
                  <Button size="sm" variant="ghost" onClick={() => attempt(() => act("resolveDependency", { templateId: t.id, versionId: v.id, depId: d.id, status: "generic", resolution: "" }), "Generic blank recorded")}>Create labelled generic blank</Button>
                </div>
              )}
            </li>
          ))}
        </ul>
      )}
      {!v.approved && <Button variant="primary" className="mt-3" onClick={() => attempt(() => act("approveTemplateVersion", { templateId: t.id, versionId: v.id }), "Skeleton approved and assigned")}>Approve version</Button>}
    </Card>
  );
}

function Validation({ t }: { t: Template }) {
  const s = useAppState();
  const pinned = s.instances.filter((i) => i.templateId === t.id);
  const [insId, setInsId] = useState("");
  const [steps, setSteps] = useState<Step[] | null>(null);
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try { setSteps((await postJson("/api/render", { instanceId: insId }, "Running validation pipeline")).steps); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { setBusy(false); }
  };
  return (
    <Card title="Validation pipeline" description="Clone, populate, compare and release a student copy. The master is never written.">
      {pinned.length === 0 ? <p className="text-sm text-muted">Approve the template to assign it; validation runs on student copies.</p> : (
        <>
          <div className="mb-3 flex gap-2">
            <Select aria-label="Student copy" value={insId} onChange={(e) => { setInsId(e.target.value); setSteps(null); }}>
              <option value="">Choose a student copy…</option>
              {pinned.map((i) => <option key={i.id} value={i.id}>{s.students.find((x) => x.id === i.studentId)?.code} · {i.status}</option>)}
            </Select>
            <Button variant="primary" disabled={!insId || busy} onClick={run}>{busy ? "Running…" : "Run validation"}</Button>
          </div>
          {steps && <PipelineReport steps={steps} />}
        </>
      )}
    </Card>
  );
}

function Units() {
  const s = useAppState();
  const [edit, setEdit] = useState<string | null>(null);
  const u = s.units.find((x) => x.code === edit);
  const [d, setD] = useState({ simulationAllowed: false, workplaceRequired: false, conditionsVerified: false, verificationSource: "" });
  const [q, setQ] = useState(s.qualification);
  return (
    <div className="flex flex-col gap-4">
      <Notice tone="warn" title="Verify before production">Confirm current codes, packaging and assessment conditions against the course page and training.gov.au. Unverified conditions block competency claims.</Notice>
      <Card title="Placement hour requirement" description="From verified official sources and approved delivery arrangements. Hours alone do not establish competency.">
        <div className="grid items-end gap-3 md:grid-cols-[140px_1fr_auto_auto]">
          <Field label="Hours">{(i) => <Input id={i} type="number" min={0} value={q.placementHours ?? ""} onChange={(e) => setQ({ ...q, placementHours: e.target.value === "" ? null : Number(e.target.value) })} />}</Field>
          <Field label="Official source">{(i) => <Input id={i} value={q.hoursSource} onChange={(e) => setQ({ ...q, hoursSource: e.target.value })} placeholder="e.g. training.gov.au assessment requirements" />}</Field>
          <Checkbox label="Verified" checked={q.hoursVerified} onChange={(v) => setQ({ ...q, hoursVerified: v })} />
          <Button variant="primary" onClick={() => attempt(() => act("saveQualification", q), "Saved")}>Save</Button>
        </div>
        {!s.qualification.hoursVerified && <p className="mt-2 text-xs text-warn">Verification pending.</p>}
      </Card>
      <Card padded={false} title="CHC33021 units">
        <Table head={["Code", "Unit title", "Group", "Simulation", "Workplace evidence", "Conditions", ""]}>
          {s.units.map((x) => (
            <tr key={x.code}>
              <td className="font-medium">{x.code}</td>
              <td>{x.title}</td>
              <td>{x.group}</td>
              <td>{x.simulationAllowed ? "Permitted" : "No"}</td>
              <td>{x.workplaceRequired ? "Mandatory" : "No"}</td>
              <td>{x.conditionsVerified ? <Badge tone="ok">Verified</Badge> : <Badge tone="warn">Verification pending</Badge>}</td>
              <td className="text-right"><Button size="sm" variant="ghost" onClick={() => { setD({ simulationAllowed: x.simulationAllowed, workplaceRequired: x.workplaceRequired, conditionsVerified: x.conditionsVerified, verificationSource: x.verificationSource }); setEdit(x.code); }}>Edit</Button></td>
            </tr>
          ))}
        </Table>
      </Card>
      <Modal open={!!u} onClose={() => setEdit(null)} title={`Assessment conditions · ${u?.code}`}
        footer={<><Button onClick={() => setEdit(null)}>Cancel</Button><Button variant="primary" onClick={async () => { if (u && (await attempt(() => act("saveUnit", { code: u.code, ...d }), "Unit conditions saved"))) setEdit(null); }}>Save</Button></>}>
        <div className="flex flex-col gap-3">
          <Checkbox label="Simulation permitted by unit conditions" checked={d.simulationAllowed} onChange={(v) => setD({ ...d, simulationAllowed: v })} />
          <Checkbox label="Mandatory workplace evidence (simulation cannot replace it)" checked={d.workplaceRequired} onChange={(v) => setD({ ...d, workplaceRequired: v })} />
          <Checkbox label="Verified against official sources" checked={d.conditionsVerified} onChange={(v) => setD({ ...d, conditionsVerified: v })} />
          <Field label="Verification source">{(i) => <Input id={i} value={d.verificationSource} onChange={(e) => setD({ ...d, verificationSource: e.target.value })} placeholder="training.gov.au release / assessment requirements" />}</Field>
        </div>
      </Modal>
    </div>
  );
}
