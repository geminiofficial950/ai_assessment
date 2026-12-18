// Creates the single, fixed administrator account. There is no sign-up page: run this on the server.
//   node scripts/create-admin.ts <username> "<Full name>"            create the administrator
//   node scripts/create-admin.ts <username> --reset-password          set a new password for that administrator
// The password is read from STELLA_ADMIN_PASSWORD if set, otherwise a strong one is generated and printed once.
// Reads MONGODB_URI (and optional MONGODB_DB) from the environment or .env.
import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { hashPassword, validatePassword } from "../lib/server/password.ts";

const [username = "", nameOrFlag = ""] = process.argv.slice(2);
const reset = nameOrFlag === "--reset-password";
const user = username.trim().toLowerCase();
if (!/^[a-z0-9._-]{3,40}$/.test(user) || (!reset && !nameOrFlag.trim())) {
  console.error('Usage: node scripts/create-admin.ts <username> "<Full name>"   |   node scripts/create-admin.ts <username> --reset-password');
  process.exit(1);
}
try { process.loadEnvFile(".env"); } catch { /* use existing environment */ }
if (!process.env.MONGODB_URI) { console.error("MONGODB_URI is not set."); process.exit(1); }

const password = process.env.STELLA_ADMIN_PASSWORD || `${randomBytes(9).toString("base64url")}#${randomBytes(3).toString("hex")}`;
const bad = validatePassword(password);
if (bad) { console.error(bad); process.exit(1); }

const client = await new MongoClient(process.env.MONGODB_URI).connect();
try {
  const users = client.db(process.env.MONGODB_DB || undefined).collection("users");
  await users.createIndex({ username: 1 }, { unique: true });
  const { salt, hash } = hashPassword(password);
  if (reset) {
    const r = await users.updateOne({ username: user, role: "admin" }, { $set: { salt, hash } });
    if (r.matchedCount !== 1) { console.error(`No administrator named "${user}".`); process.exit(1); }
    // Sign the administrator out everywhere after a password change.
    const doc = await users.findOne({ username: user });
    await client.db(process.env.MONGODB_DB || undefined).collection("sessions").deleteMany({ userId: doc!._id });
    console.log(`Password reset for administrator "${user}".`);
  } else {
    const existing = await users.findOne({ role: "admin" });
    if (existing) { console.error(`An administrator already exists ("${existing.username}"). There is only one; use --reset-password to change its password.`); process.exit(1); }
    await users.insertOne({ _id: randomBytes(12).toString("hex") as never, username: user, name: nameOrFlag.trim(), role: "admin", salt, hash, createdAt: new Date() });
    console.log(`Administrator "${user}" created.`);
  }
  if (!process.env.STELLA_ADMIN_PASSWORD) console.log(`Password (shown once, store it safely): ${password}`);
} finally {
  await client.close();
}
