// Upload a master template: store write-once, scan fields and attachments, register a new version.
import { randomBytes } from "node:crypto";
import { ActionError } from "@/lib/actions";
import { can } from "@/lib/gating";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { scanDocx } from "@/lib/server/docx";
import { storeFile } from "@/lib/server/files";
import { streamJson } from "@/lib/server/stream";
import { readUpload, UploadError } from "@/lib/server/uploads";
import { scanPdf } from "@/lib/server/pdfdoc";
import { runAction } from "@/lib/server/workspace";
import { CATEGORIES, type Category } from "@/lib/types";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const user = toSessionUser(u);
  if (!can(user.role, "manage-templates")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const q = new URL(req.url).searchParams;
  const name = q.get("name") ?? "master";
  const category = q.get("category") as Category;
  if (!CATEGORIES.includes(category)) return Response.json({ error: "Choose a category." }, { status: 400 });
  const kind = /\.docx$/i.test(name) ? "docx" : /\.pdf$/i.test(name) ? "pdf" : null;
  if (!kind) return Response.json({ error: "Upload the master as .docx or .pdf." }, { status: 400 });

  try {
    const bytes = await readUpload(req, user);
    const scan = kind === "docx" ? scanDocx(bytes) : { ...(await scanPdf(bytes)), dependencies: [] as { question: string; document: string }[] };
    const file = await storeFile(bytes, name, "master", user);
    const result = await runAction(user, "addTemplateVersion", {
      templateId: q.get("templateId") || undefined,
      unit: q.get("unit") ?? "",
      category,
      version: {
        id: `tv_${randomBytes(8).toString("hex")}`,
        kind, file, fieldMap: scan.fields, unsupported: scan.unsupported,
        dependencies: scan.dependencies.map((d, i) => ({ id: `dep_${i + 1}_${randomBytes(3).toString("hex")}`, question: d.question, document: d.document, mandatory: true, status: "missing" as const })),
        mappingReviewed: false, approved: false,
      },
    });
    return streamJson({ ...result, scan: { fields: scan.fields.length, dependencies: scan.dependencies.length, unsupported: scan.unsupported } });
  } catch (e) {
    if (e instanceof UploadError) return Response.json({ error: e.message }, { status: e.status });
    if (e instanceof ActionError) return Response.json({ error: e.message }, { status: 422 });
    return Response.json({ error: (e as Error).message || "Upload failed." }, { status: 400 });
  }
}
