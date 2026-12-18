import { connection } from "next/server";
import { getDb } from "@/lib/server/db";
import {
  createSession, createUser, currentUser, destroySession, sameOrigin, toSessionUser, verifyPassword, type UserDoc,
} from "@/lib/server/auth";

// Simple per-IP throttle for login attempts.
const attempts = new Map<string, { n: number; t: number }>();
function throttled(ip: string) {
  const now = Date.now();
  const a = attempts.get(ip);
  if (!a || now - a.t > 15 * 60_000) { attempts.set(ip, { n: 1, t: now }); return false; }
  a.n++;
  return a.n > 10;
}

export async function GET() {
  await connection();
  try {
    const user = await currentUser();
    return Response.json({ user: user ? toSessionUser(user) : null });
  } catch {
    return Response.json({ error: "Database unavailable" }, { status: 503 });
  }
}

export async function POST(req: Request) {
  if (!sameOrigin(req)) return Response.json({ error: "Forbidden" }, { status: 403 });
  const body = (await req.json().catch(() => ({}))) as Record<string, string>;
  try {
    if (body.op === "logout") {
      await destroySession();
      return Response.json({ ok: true });
    }
    // There is no sign-up. The single administrator is created on the server with scripts/create-admin.ts.
    if (body.op === "createReviewer") {
      // Administrators create quality reviewer accounts (spec 07 roles).
      const me = await currentUser();
      if (!me || me.role !== "admin") return Response.json({ error: "Forbidden" }, { status: 403 });
      await createUser({ username: body.username ?? "", name: body.name ?? "", role: "reviewer", password: body.password ?? "" });
      return Response.json({ ok: true });
    }
    if (body.op === "login") {
      const ip = req.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "local";
      if (throttled(ip)) return Response.json({ error: "Too many attempts. Try again in 15 minutes." }, { status: 429 });
      const u = await (await getDb()).collection<UserDoc>("users").findOne({ username: String(body.username ?? "").trim().toLowerCase() });
      if (!u || !verifyPassword(u, String(body.password ?? ""))) return Response.json({ error: "Incorrect username or password." }, { status: 401 });
      await createSession(u._id);
      return Response.json({ user: toSessionUser(u) });
    }
    return Response.json({ error: "Unknown operation" }, { status: 400 });
  } catch (e) {
    const msg = e instanceof Error && !/mongo/i.test(e.name) ? e.message : "Database unavailable";
    return Response.json({ error: msg }, { status: 400 });
  }
}
