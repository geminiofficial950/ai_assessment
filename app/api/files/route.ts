// Upload (write-once) and download stored files, with role and per-student checks.
import { connection } from "next/server";
import { can, canSeeStudent } from "@/lib/gating";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { docxPages } from "@/lib/server/docx";
import { canReadFile, MAX_FILE, readFile, storeFile, type Purpose } from "@/lib/server/files";
import { pdfPages } from "@/lib/server/pdfdoc";
import { loadWorkspace } from "@/lib/server/workspace";
import { extractFromLines, textToLines, type Line } from "@/lib/extract";

const PURPOSES: Purpose[] = ["source", "evidence", "dependency"];

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const user = toSessionUser(u);
  const q = new URL(req.url).searchParams;
  const purpose = q.get("purpose") as Purpose;
  const name = q.get("name") ?? "file";
  const studentId = q.get("studentId") || undefined;
  if (!PURPOSES.includes(purpose)) return Response.json({ error: "Invalid purpose." }, { status: 400 });
  if (purpose === "source" && !can(user.role, "manage-students")) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (purpose === "dependency" && !can(user.role, "manage-templates")) return Response.json({ error: "Forbidden" }, { status: 403 });
  if (purpose === "evidence") {
    if (!can(user.role, "add-evidence") && !can(user.role, "decide-credit")) return Response.json({ error: "Forbidden" }, { status: 403 });
    const { state } = await loadWorkspace();
    if (!studentId || !canSeeStudent(state, user, studentId)) return Response.json({ error: "Forbidden" }, { status: 403 });
  }
  const len = Number(req.headers.get("content-length") ?? 0);
  if (len > MAX_FILE) return Response.json({ error: "Files must be 15 MB or smaller." }, { status: 413 });
  const bytes = new Uint8Array(await req.arrayBuffer());
  try {
    const ref = await storeFile(bytes, name, purpose, user, studentId);
    if (purpose !== "source") return Response.json({ file: ref });
    // Source documents: extract fields with page provenance (spec 02).
    let lines: Line[] = [];
    let readable = true;
    if (/\.docx$/i.test(name)) lines = docxPages(bytes).map((p) => ({ page: p.page, text: p.text }));
    else if (/\.pdf$/i.test(name)) lines = (await pdfPages(bytes)).flatMap((t, i) => t.split(/\r?\n/).map((text) => ({ page: i + 1, text })));
    else if (/\.(txt|csv)$/i.test(name)) lines = textToLines(new TextDecoder().decode(bytes));
    else readable = false;
    return Response.json({ file: ref, extracted: extractFromLines(lines, ref.fileId, ref.name), readable });
  } catch (e) {
    return Response.json({ error: (e as Error).message || "Upload failed." }, { status: 400 });
  }
}

export async function GET(req: Request) {
  await connection();
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const f = await readFile(id).catch(() => null);
  if (!f) return Response.json({ error: "Not found" }, { status: 404 });
  const { state } = await loadWorkspace();
  if (!canReadFile(state, toSessionUser(u), f)) return Response.json({ error: "Forbidden" }, { status: 403 });
  // Drawn signatures (validated as PNG when stored) display inline; everything else downloads.
  const image = f.purpose === "signature";
  return new Response(new Uint8Array(f.bytes), {
    headers: {
      "Content-Type": image ? "image/png" : "application/octet-stream",
      "Content-Disposition": `${image ? "inline" : "attachment"}; filename="${f.name}"`,
      "X-Content-Type-Options": "nosniff",
      ...(image ? { "Cache-Control": "private, max-age=31536000, immutable" } : {}),
    },
  });
}
