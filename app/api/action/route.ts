import { randomBytes } from "node:crypto";
import { ActionError, ACTIONS, SERVER_ONLY_ACTIONS } from "@/lib/actions";
import { createUser, currentUser, sameOrigin, toSessionUser, verifyPassword } from "@/lib/server/auth";
import { getDb } from "@/lib/server/db";
import { linkFilesToStudent, storeFile } from "@/lib/server/files";
import { loadWorkspace, runAction } from "@/lib/server/workspace";
import { pngFromDataUrl } from "@/lib/signature-image";
import { streamJson } from "@/lib/server/stream";

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const userDoc = await currentUser().catch(() => null);
  if (!userDoc) return Response.json({ error: "Please sign in again." }, { status: 401 });
  const user = toSessionUser(userDoc);
  const body = (await req.json().catch(() => null)) as { name?: string; args?: Record<string, unknown>; password?: string; drawing?: string; account?: { username: string; password: string } } | null;
  if (!body || typeof body.name !== "string" || !(body.name in ACTIONS) || SERVER_ONLY_ACTIONS.has(body.name)) return Response.json({ error: "Unknown action." }, { status: 400 });
  const args = { ...(body.args ?? {}) };

  try {
    // Genuine authenticated signing: the signer re-enters their own password for each event.
    if (body.name === "sign" && !verifyPassword(userDoc, String(body.password ?? ""))) {
      return Response.json({ error: "Password incorrect. Signature not recorded." }, { status: 422 }); // not 401: the session itself is still valid
    }
    // The hand-drawn signature: validated as a real PNG, stored write-once, and referenced by the event.
    // Any drawing reference a client put in args is discarded; only the server-stored file counts.
    if (body.name === "sign") {
      delete args.drawing;
      const png = pngFromDataUrl(body.drawing);
      if (!png) return Response.json({ error: "Draw your signature in the box to sign." }, { status: 422 });
      const ins = (await loadWorkspace()).state.instances.find((i) => i.id === args.instanceId);
      if (!ins) return Response.json({ error: "Assessment not found." }, { status: 422 });
      args.drawing = await storeFile(png, `signature_${user.role}_${ins.unit}.png`, "signature", user, ins.studentId);
    }
    // Server-generated ids for records that also get a login account.
    if (body.name === "createStudent") args.studentId = `stu_${randomBytes(6).toString("hex")}`;
    if (body.name === "saveTrainer" && !(args.trainer as { id?: string })?.id) args.trainer = { ...(args.trainer as object), id: `tr_${randomBytes(6).toString("hex")}` };

    const result = await runAction(user, body.name, args);
    if (body.name === "createStudent") {
      const ids = ((args.sources as { fileId: string }[]) ?? []).map((x) => x.fileId);
      await linkFilesToStudent(ids, String(args.studentId));
    }

    // Login accounts for new students and trainers (spec 07 roles). Created after the record exists.
    if (body.account && (body.name === "createStudent" || body.name === "saveTrainer")) {
      try {
        await createUser({
          username: body.account.username, password: body.account.password,
          name: body.name === "createStudent" ? String(args.name ?? "") : String((args.trainer as { name: string }).name),
          role: body.name === "createStudent" ? "student" : "trainer",
          studentId: body.name === "createStudent" ? String(args.studentId) : undefined,
          trainerId: body.name === "saveTrainer" ? String((args.trainer as { id: string }).id) : undefined,
        });
      } catch (e) {
        return streamJson({ ...result, warning: `Record saved, but the login was not created: ${(e as Error).message}` });
      }
    }
    return streamJson(result);
  } catch (e) {
    if (e instanceof ActionError) return Response.json({ error: e.message }, { status: 422 });
    return Response.json({ error: "Database unavailable." }, { status: 503 });
  }
}

/** Admin-only: list login accounts (no hashes) so staff can see who has access. */
export async function GET() {
  const u = await currentUser().catch(() => null);
  if (!u || u.role !== "admin") return Response.json({ error: "Forbidden" }, { status: 403 });
  const users = await (await getDb()).collection("users").find({}, { projection: { salt: 0, hash: 0 } }).toArray();
  return Response.json({ users });
}
