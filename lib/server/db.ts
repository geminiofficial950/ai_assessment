// Server-only MongoDB access. The connection string never leaves the server.
import { MongoClient, type Db } from "mongodb";

if (typeof window !== "undefined") throw new Error("lib/server/db must not be imported in the browser");

const g = globalThis as unknown as { __stellaMongo?: Promise<MongoClient> };

export async function getDb(): Promise<Db> {
  const uri = process.env.MONGODB_URI;
  if (!uri) throw new Error("MONGODB_URI is not configured");
  // Reuse one client across hot reloads and requests.
  g.__stellaMongo ??= new MongoClient(uri, { serverSelectionTimeoutMS: 10_000 }).connect().catch((e) => {
    g.__stellaMongo = undefined;
    throw e;
  });
  // MONGODB_DB lets tests use an isolated database; production uses the database named in the URI.
  return (await g.__stellaMongo).db(process.env.MONGODB_DB || undefined);
}

export interface WorkspaceDoc {
  _id: string;
  rev: number;
  state: unknown;
  updatedAt: Date;
}

export const WORKSPACE_ID = "default";
