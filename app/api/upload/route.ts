// Receives one part of a large upload (see lib/server/uploads.ts). The final request to the real
// upload endpoint (files or templates) joins the parts and applies that endpoint's permission checks.
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { storePart, UploadError } from "@/lib/server/uploads";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const q = new URL(req.url).searchParams;
  try {
    await storePart(toSessionUser(u), q.get("id") ?? "", Number(q.get("index")), new Uint8Array(await req.arrayBuffer()));
    return Response.json({ ok: true });
  } catch (e) {
    if (e instanceof UploadError) return Response.json({ error: e.message }, { status: e.status });
    return Response.json({ error: "Upload failed. Please try again." }, { status: 503 });
  }
}
