// Encryption at rest for provider API keys (AES-256-GCM). The key comes from SETTINGS_SECRET in .env,
// so a copy of the database alone does not reveal any API key.
import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";

if (typeof window !== "undefined") throw new Error("server only");

export type Sealed = { iv: string; tag: string; data: string };

function key(secret = process.env.SETTINGS_SECRET) {
  if (!secret || secret.length < 32) throw new Error("SETTINGS_SECRET is missing or too short in .env (at least 32 characters).");
  return createHash("sha256").update(secret).digest();
}

export function seal(plain: string, secret?: string): Sealed {
  const iv = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key(secret), iv);
  const data = Buffer.concat([c.update(plain, "utf8"), c.final()]);
  return { iv: iv.toString("base64"), tag: c.getAuthTag().toString("base64"), data: data.toString("base64") };
}

/** Throws if the value was altered or the secret changed. */
export function open(s: Sealed, secret?: string): string {
  const d = createDecipheriv("aes-256-gcm", key(secret), Buffer.from(s.iv, "base64"));
  d.setAuthTag(Buffer.from(s.tag, "base64"));
  return Buffer.concat([d.update(Buffer.from(s.data, "base64")), d.final()]).toString("utf8");
}
