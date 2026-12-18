// Server-only authentication: scrypt password hashes and opaque session tokens in MongoDB.
import { randomBytes, createHash } from "node:crypto";
import { cookies } from "next/headers";
import { getDb } from "./db";
import { hashPassword, validatePassword, verifyPassword } from "./password";

export { hashPassword, validatePassword, verifyPassword };
import type { Role, SessionUser } from "@/lib/types";

if (typeof window !== "undefined") throw new Error("server only");

export const SESSION_COOKIE = "stella_session";
const SESSION_HOURS = 12;

export interface UserDoc {
  _id: string;
  username: string;
  name: string;
  role: Role;
  studentId?: string;
  trainerId?: string;
  salt: string;
  hash: string;
  createdAt: Date;
}
interface SessionDoc { _id: string; userId: string; expiresAt: Date }


export function toSessionUser(u: UserDoc): SessionUser {
  return { id: u._id, username: u.username, name: u.name, role: u.role, studentId: u.studentId, trainerId: u.trainerId };
}

const tokenId = (token: string) => createHash("sha256").update(token).digest("hex");

export async function createSession(userId: string) {
  const token = randomBytes(32).toString("base64url");
  const db = await getDb();
  await db.collection<SessionDoc>("sessions").insertOne({ _id: tokenId(token), userId, expiresAt: new Date(Date.now() + SESSION_HOURS * 3600_000) });
  (await cookies()).set(SESSION_COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: SESSION_HOURS * 3600,
  });
}

export async function destroySession() {
  const jar = await cookies();
  const token = jar.get(SESSION_COOKIE)?.value;
  if (token) await (await getDb()).collection<SessionDoc>("sessions").deleteOne({ _id: tokenId(token) });
  jar.delete(SESSION_COOKIE);
}

/** The signed-in user for this request, or null. */
export async function currentUser(): Promise<UserDoc | null> {
  const token = (await cookies()).get(SESSION_COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const s = await db.collection<SessionDoc>("sessions").findOne({ _id: tokenId(token) });
  if (!s || s.expiresAt < new Date()) return null;
  return db.collection<UserDoc>("users").findOne({ _id: s.userId });
}

/** Reject cross-site writes: same-origin check on top of SameSite cookies. */
export function sameOrigin(req: Request) {
  const origin = req.headers.get("origin");
  if (!origin) return true;
  try {
    return new URL(origin).host === req.headers.get("host");
  } catch {
    return false;
  }
}

export async function createUser(input: { username: string; name: string; role: Role; password: string; studentId?: string; trainerId?: string }) {
  const username = input.username.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,40}$/.test(username)) throw new Error("Username must be 3 to 40 letters, numbers, dots, dashes or underscores.");
  const bad = validatePassword(input.password);
  if (bad) throw new Error(bad);
  const db = await getDb();
  const users = db.collection<UserDoc>("users");
  await users.createIndex({ username: 1 }, { unique: true });
  const { salt, hash } = hashPassword(input.password);
  const doc: UserDoc = {
    _id: randomBytes(12).toString("hex"), username, name: input.name.trim(), role: input.role,
    studentId: input.studentId, trainerId: input.trainerId, salt, hash, createdAt: new Date(),
  };
  try {
    await users.insertOne(doc);
  } catch (e) {
    if ((e as { code?: number }).code === 11000) throw new Error("That username is already taken.");
    throw e;
  }
  return doc;
}
