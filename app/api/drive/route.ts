// Spec 17: sync approved (final) records to Google Drive. Idempotent: each file carries its
// portfolio path and SHA-256 in appProperties and is skipped if already present.
// Needs GOOGLE_SERVICE_ACCOUNT_JSON and GOOGLE_DRIVE_FOLDER_ID in the server environment.
import { createSign } from "node:crypto";
import { can, canSeeStudent } from "@/lib/gating";
import { currentUser, sameOrigin, toSessionUser } from "@/lib/server/auth";
import { buildPortfolio } from "@/lib/server/portfolio";
import { loadWorkspace, runAction } from "@/lib/server/workspace";

const b64url = (s: string | Buffer) => Buffer.from(s).toString("base64url");

async function accessToken(sa: { client_email: string; private_key: string }) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }));
  const claim = b64url(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/drive.file", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }));
  const sig = createSign("RSA-SHA256").update(`${head}.${claim}`).sign(sa.private_key);
  const res = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${claim}.${b64url(sig)}` }),
  });
  if (!res.ok) throw new Error("Google authentication failed.");
  return (await res.json()).access_token as string;
}

async function drive(token: string, url: string, init: RequestInit = {}) {
  const res = await fetch(url, { ...init, headers: { Authorization: `Bearer ${token}`, ...(init.headers ?? {}) } });
  if (!res.ok) throw new Error(`Google Drive error ${res.status}`);
  return res.json();
}

const q = (s: string) => s.replace(/\\/g, "\\\\").replace(/'/g, "\\'");

async function folder(token: string, parent: string, name: string) {
  const found = await drive(token, `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${q(parent)}' in parents and name='${q(name)}' and mimeType='application/vnd.google-apps.folder' and trashed=false`)}&fields=files(id)`);
  if (found.files?.[0]) return found.files[0].id as string;
  const made = await drive(token, "https://www.googleapis.com/drive/v3/files?fields=id", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ name, parents: [parent], mimeType: "application/vnd.google-apps.folder" }),
  });
  return made.id as string;
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const u = await currentUser().catch(() => null);
  if (!u) return Response.json({ error: "Please sign in." }, { status: 401 });
  const user = toSessionUser(u);
  if (!can(user.role, "export")) return Response.json({ error: "Forbidden" }, { status: 403 });
  const rawSa = process.env.GOOGLE_SERVICE_ACCOUNT_JSON;
  const rootId = process.env.GOOGLE_DRIVE_FOLDER_ID;
  if (!rawSa || !rootId) return Response.json({ error: "Google Drive sync is not configured. Add GOOGLE_SERVICE_ACCOUNT_JSON and GOOGLE_DRIVE_FOLDER_ID to the server environment." }, { status: 501 });

  const { studentId } = (await req.json().catch(() => ({}))) as { studentId?: string };
  const { state } = await loadWorkspace();
  if (!studentId || !canSeeStudent(state, user, studentId)) return Response.json({ error: "Not found" }, { status: 404 });

  try {
    const token = await accessToken(JSON.parse(rawSa));
    const p = await buildPortfolio(state, studentId, { drafts: false, history: false });
    let uploaded = 0, skipped = 0;
    for (const f of p.files.filter((x) => x.status === "Final" || x.status === "Record")) {
      const parts = f.path.split("/");
      let parent = rootId;
      for (const dir of parts.slice(0, -1)) parent = await folder(token, parent, dir);
      const name = parts[parts.length - 1];
      const existing = await drive(token, `https://www.googleapis.com/drive/v3/files?q=${encodeURIComponent(`'${q(parent)}' in parents and appProperties has { key='sha256' and value='${f.sha256}' } and trashed=false`)}&fields=files(id)`);
      if (existing.files?.length) { skipped++; continue; }
      const boundary = `stella${Date.now()}`;
      const meta = JSON.stringify({ name, parents: [parent], appProperties: { sha256: f.sha256, path: f.path.slice(0, 120), version: f.version, status: f.status } });
      const body = Buffer.concat([
        Buffer.from(`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`),
        Buffer.from(f.data),
        Buffer.from(`\r\n--${boundary}--`),
      ]);
      await drive(token, "https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&fields=id", { method: "POST", headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body });
      uploaded++;
    }
    await runAction(user, "recordExport", { studentId, detail: `Drive sync: ${uploaded} uploaded, ${skipped} already present` });
    return Response.json({ uploaded, skipped });
  } catch (e) {
    return Response.json({ error: (e as Error).message }, { status: 502 });
  }
}
