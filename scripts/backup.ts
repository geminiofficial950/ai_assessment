// Backup and recovery for the workspace, users and stored files.
//   node scripts/backup.ts backup  <file.json>
//   node scripts/backup.ts restore <file.json> [--force]
// Reads MONGODB_URI (and optional MONGODB_DB) from the environment or .env. Sessions are not backed up.
import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { Binary, MongoClient, type Db } from "mongodb";

const COLLECTIONS = ["workspaces", "users", "files"] as const;

type Dump = { createdAt: string; collections: Record<string, unknown[]>; checksum: string };

function encode(v: unknown): unknown {
  if (v instanceof Binary) return { $binary: Buffer.from(v.buffer).toString("base64") };
  if (v instanceof Date) return { $date: v.toISOString() };
  if (Array.isArray(v)) return v.map(encode);
  if (v && typeof v === "object") return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, encode(x)]));
  return v;
}
function decode(v: unknown): unknown {
  if (v && typeof v === "object" && !Array.isArray(v)) {
    const o = v as Record<string, unknown>;
    if (typeof o.$binary === "string") return new Binary(Buffer.from(o.$binary, "base64"));
    if (typeof o.$date === "string") return new Date(o.$date);
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, decode(x)]));
  }
  return Array.isArray(v) ? v.map(decode) : v;
}
const sum = (c: Record<string, unknown[]>) => createHash("sha256").update(JSON.stringify(c)).digest("hex");

export async function backupDb(db: Db): Promise<Dump> {
  const collections: Record<string, unknown[]> = {};
  for (const name of COLLECTIONS) collections[name] = (await db.collection(name).find({}).toArray()).map(encode);
  return { createdAt: new Date().toISOString(), collections, checksum: sum(collections) };
}

export async function restoreDb(db: Db, dump: Dump, force = false) {
  if (sum(dump.collections) !== dump.checksum) throw new Error("Backup file failed its checksum.");
  for (const name of COLLECTIONS) {
    const n = await db.collection(name).estimatedDocumentCount();
    if (n > 0 && !force) throw new Error(`Target collection ${name} is not empty. Use --force to replace it.`);
  }
  for (const name of COLLECTIONS) {
    const docs = (dump.collections[name] ?? []).map(decode) as Record<string, unknown>[];
    await db.collection(name).deleteMany({});
    if (docs.length) await db.collection(name).insertMany(docs as never[]);
  }
}

async function main() {
  const [cmd, file, flag] = process.argv.slice(2);
  if (!["backup", "restore"].includes(cmd) || !file) {
    console.log("Usage: node scripts/backup.ts backup|restore <file.json> [--force]");
    process.exit(1);
  }
  try { process.loadEnvFile(".env"); } catch { /* environment already set */ }
  const client = await new MongoClient(process.env.MONGODB_URI!).connect();
  const db = client.db(process.env.MONGODB_DB || undefined);
  try {
    if (cmd === "backup") {
      const dump = await backupDb(db);
      writeFileSync(file, JSON.stringify(dump));
      console.log(`Backed up ${Object.entries(dump.collections).map(([k, v]) => `${v.length} ${k}`).join(", ")} to ${file}`);
    } else {
      await restoreDb(db, JSON.parse(readFileSync(file, "utf8")), flag === "--force");
      console.log(`Restored from ${file}`);
    }
  } finally {
    await client.close();
  }
}

if (process.argv[1]?.endsWith("backup.ts")) void main();
