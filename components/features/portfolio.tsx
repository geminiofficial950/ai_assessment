"use client";

import { useEffect, useMemo, useState } from "react";
import { Icon } from "@/components/icons";
import { Badge, Button, Card, Checkbox, Empty, Notice, PageHeader, StatusBadge, Table, cx, toast, type Tone } from "@/components/ui";
import { can } from "@/lib/gating";
import { download, postJson, useAppState, useCurrentStudentId, useSession } from "@/lib/store";
import { CATEGORY_LABEL } from "@/lib/types";

type Entry = { path: string; status: "Final" | "Draft" | "History" | "Record"; version: string; sha256: string; note?: string };
type Listing = { root: string; manifest: { files: Entry[]; blocked: { path: string; reason: string }[] } };
const TONE: Record<Entry["status"], Tone> = { Final: "ok", Draft: "warn", History: "info", Record: "neutral" };

function useListing(studentId: string, drafts: boolean, history: boolean, bump: unknown) {
  const [data, setData] = useState<Listing | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    if (!studentId) return;
    let live = true;
    fetch(`/api/export?list=1&studentId=${studentId}&drafts=${drafts ? 1 : 0}&history=${history ? 1 : 0}`)
      .then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error); return d; })
      .then((d) => { if (live) { setData(d); setError(""); } })
      .catch((e) => live && setError((e as Error).message));
    return () => { live = false; };
  }, [studentId, drafts, history, bump]);
  return { data, error };
}

type Node = { name: string; children: Map<string, Node>; file?: Entry };
function toTree(files: Entry[]) {
  const root: Node = { name: "", children: new Map() };
  for (const f of files) {
    let n = root;
    for (const part of f.path.split("/").slice(1)) {
      if (!n.children.has(part)) n.children.set(part, { name: part, children: new Map() });
      n = n.children.get(part)!;
    }
    n.file = f;
  }
  return root;
}

function Tree({ node, depth = 0 }: { node: Node; depth?: number }) {
  const kids = [...node.children.values()].sort((a, b) => Number(!!a.file) - Number(!!b.file) || a.name.localeCompare(b.name));
  return (
    <ul className={cx(depth > 0 ? "ml-4 border-l border-line pl-3" : "grid gap-x-6 gap-y-3 md:grid-cols-2 xl:grid-cols-3")}>
      {kids.map((k) => (
        <li key={k.name} className="py-0.5">
          <div className="flex items-center gap-2 text-[13px]">
            <Icon name={k.file ? "file" : "folder"} size={14} className={k.file ? "text-faint" : "text-ink"} />
            <span className={k.file ? "text-ink-2" : "font-medium"}>{k.name}</span>
            {k.file && k.file.status !== "Record" && <Badge tone={TONE[k.file.status]}>{k.file.status}</Badge>}
          </div>
          {!k.file && <Tree node={k} depth={depth + 1} />}
        </li>
      ))}
    </ul>
  );
}

export function Portfolio() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const { data, error } = useListing(id, true, false, s.audit.length + s.revisions.length + s.signatures.length);
  const tree = useMemo(() => (data ? toTree(data.manifest.files) : null), [data]);
  if (!st || !user) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  const docs = s.instances.filter((i) => i.studentId === st.id && i.status !== "Not started");
  return (
    <>
      <PageHeader eyebrow={`${st.code} · ${st.name}`} title="Portfolio" description="Folders are created automatically. Supporting attachments are filed in the relevant unit folder. Drafts stay labelled and separate." />
      {error && <Notice tone="bad">{error}</Notice>}
      <div className="grid items-start gap-4 lg:grid-cols-[1fr_340px]">
        <Card title={data ? `${data.root}/` : "Building…"}>
          {tree ? <Tree node={tree} /> : <p className="text-sm text-muted">Building…</p>}
          {data && data.manifest.blocked.length > 0 && <div className="mt-3"><Notice tone="bad" title="Blocked from export">{data.manifest.blocked.map((b) => <span key={b.path} className="block">{b.path.split("/").slice(-1)[0]}: {b.reason}</span>)}</Notice></div>}
        </Card>
        <Card title="Documents" padded={false}>
          {docs.length === 0 ? <p className="p-4 text-sm text-muted">No documents started.</p> : (
            <Table head={["Document", "Status", ""]}>
              {docs.map((d) => (
                <tr key={d.id}>
                  <td><p className="font-medium">{d.unit}</p><p className="text-xs text-muted">{CATEGORY_LABEL[d.category]}</p></td>
                  <td><StatusBadge status={d.status} /></td>
                  <td className="text-right">{can(user.role, "export") && <Button size="sm" onClick={() => void download(`/api/export?instanceId=${d.id}`, "Preparing document").catch((e) => toast((e as Error).message, "bad"))}>Download</Button>}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}

export function Exports() {
  const s = useAppState();
  const { user } = useSession();
  const id = useCurrentStudentId();
  const st = s.students.find((x) => x.id === id);
  const [drafts, setDrafts] = useState(false);
  const [history, setHistory] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const { data, error } = useListing(id, drafts, history, s.audit.length);
  if (!st || !user) return <Empty icon="students" title="Select a student">Choose a student from the menu at the top to see their records. Add students on the Students page first.</Empty>;
  if (!can(user.role, "export")) return <Notice tone="warn">Exports are managed by administrators.</Notice>;
  const sync = async () => {
    setSyncing(true);
    try { const r = await postJson("/api/drive", { studentId: st.id }, "Syncing approved records to Google Drive"); toast(`Drive sync: ${r.uploaded} uploaded, ${r.skipped} already present`); }
    catch (e) { toast((e as Error).message, "bad"); }
    finally { setSyncing(false); }
  };
  return (
    <>
      <PageHeader eyebrow={`${st.code} · ${st.name}`} title="Exports" description="Current approved records by default; drafts or history optionally and clearly labelled. Manifest with status, file hash and version."
        actions={<>
          <Button icon="refresh" disabled={syncing} onClick={sync}>{syncing ? "Syncing…" : "Sync approved to Drive"}</Button>
          <Button variant="primary" icon="exports" onClick={() => void download(`/api/export?studentId=${st.id}&drafts=${drafts ? 1 : 0}&history=${history ? 1 : 0}`, "Building ZIP export", `${st.code}.zip`).catch((e) => toast((e as Error).message, "bad"))}>Export ZIP</Button>
        </>} />
      <div className="grid items-start gap-4 lg:grid-cols-[260px_1fr]">
        <Card title="Options">
          <div className="flex flex-col gap-2.5">
            <Checkbox label="Include drafts (labelled DRAFT)" checked={drafts} onChange={setDrafts} />
            <Checkbox label="Include history" checked={history} onChange={setHistory} />
          </div>
          {data && data.manifest.blocked.length > 0 && <div className="mt-3"><Notice tone="bad" title={`${data.manifest.blocked.length} blocked`}>{data.manifest.blocked.map((b) => <span key={b.path} className="block">{b.path.split("/").slice(-1)[0]}: {b.reason}</span>)}</Notice></div>}
        </Card>
        <Card title="Manifest" description={data ? `${data.manifest.files.length} files + manifest.json` : "Building…"} padded={false}>
          {error && <p className="p-4 text-sm text-bad">{error}</p>}
          {data && (
            <Table head={["Path", "Status", "Version", "SHA-256"]}>
              {data.manifest.files.map((f) => (
                <tr key={f.path}>
                  <td className="max-w-md truncate font-mono text-xs" title={f.path}>{f.path.split("/").slice(1).join("/")}</td>
                  <td><Badge tone={TONE[f.status]}>{f.status}</Badge></td>
                  <td className="tnum text-xs text-muted">{f.version}</td>
                  <td className="font-mono text-[11px] text-muted">{f.sha256.slice(0, 12)}…</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
