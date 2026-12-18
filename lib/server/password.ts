// Password hashing (scrypt). No other imports, so the admin script can use it outside Next.js.
import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

export function hashPassword(password: string, salt = randomBytes(16).toString("hex")) {
  return { salt, hash: scryptSync(password, salt, 64).toString("hex") };
}

export function verifyPassword(user: { salt: string; hash: string }, password: string) {
  const a = Buffer.from(scryptSync(password, user.salt, 64).toString("hex"));
  const b = Buffer.from(user.hash);
  return a.length === b.length && timingSafeEqual(a, b);
}

export function validatePassword(p: string) {
  if (typeof p !== "string" || p.length < 10) return "Password must be at least 10 characters.";
  return null;
}
