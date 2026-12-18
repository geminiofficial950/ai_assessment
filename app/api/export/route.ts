// Export a student's portfolio as ZIP, list it, or download one document. Administrator only (spec 07).
import { connection } from "next/server";
import { can, canSeeStudent } from "@/lib/gating";
import { currentUser, toSessionUser } from "@/lib/server/auth";
import { runPipeline } from "@/lib/server/engine";
import { buildPortfolio, isFinal } from "@/lib/server/portfolio";
import { runAction, loadWorkspace } from "@/lib/server/workspace";
import { streamBytes } from "@/lib/server/stream";
import { buildZip, safeSegment } from "@/lib/zip";

export async function GET(req: Request) {
  await connection();
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const user = toSessionUser(u);
  const q = new URL(req.url).searchParams;
  const listOnly = q.get("list") === "1";
  if (!listOnly && !can(user.role, "export")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const { state } = await loadWorkspace();

  // Single document
  const instanceId = q.get("instanceId");
  if (instanceId && !listOnly) {
    const ins = state.instances.find((i) => i.id === instanceId);
    if (!ins || !canSeeStudent(state, user, ins.studentId)) return Response.json({ error: "Not found" }, { status: 404 });
    const r = await runPipeline(state, ins);
    if (!r.pass || !r.filled) return Response.json({ error: "Blocked: " + r.steps.filter((s) => !s.ok).map((s) => s.detail).join(" ") }, { status: 422 });
    const st = state.students.find((s) => s.id === ins.studentId)!;
    const name = safeSegment(`${isFinal(state, ins) ? "FINAL" : "DRAFT"}_${st.code}_${ins.unit}_${ins.category}`) + `.${r.version.kind}`;
    await runAction(user, "recordExport", { studentId: st.id, detail: `Single document ${name}` });
    return streamBytes(new Uint8Array(r.filled), { "Content-Type": "application/octet-stream", "Content-Disposition": `attachment; filename="${name}"` });
  }

  const studentId = q.get("studentId") ?? "";
  if (!canSeeStudent(state, user, studentId)) return Response.json({ error: "Not found" }, { status: 404 });
  const opts = { drafts: q.get("drafts") === "1", history: q.get("history") === "1" };
  const p = await buildPortfolio(state, studentId, opts);
  if (listOnly) return Response.json({ root: p.root, manifest: p.manifest });
  const zip = buildZip([...p.files.map((f) => ({ path: f.path, data: f.data })), { path: `${p.root}/manifest.json`, data: JSON.stringify(p.manifest, null, 2) }]);
  await runAction(user, "recordExport", { studentId, detail: `${p.files.length} files, drafts ${opts.drafts}, history ${opts.history}` });
  return streamBytes(new Uint8Array(zip), { "Content-Type": "application/zip", "Content-Disposition": `attachment; filename="${p.root}_portfolio.zip"` });
}
