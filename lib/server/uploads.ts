// Uploads that work on serverless hosts. Vercel accepts at most 4.5 MB per request, so the browser
// sends larger files in parts; parts wait in MongoDB (never on disk, which is read-only there) and
// are joined into the original bytes when the final request arrives. Abandoned parts expire.
import { Binary } from "mongodb";
import { getDb } from "./db";
import { MAX_FILE } from "./files";
import type { SessionUser } from "@/lib/types";

if (typeof window !== "undefined") throw new Error("server only");

/** Each part stays well under Vercel's 4.5 MB request limit. Must match the client's PART_SIZE. */
export const MAX_PART = 4 * 1024 * 1024;
const MAX_PARTS = Math.ceil(MAX_FILE / (3.5 * 1024 * 1024)) + 1;
const ID = /^[A-Za-z0-9_-]{16,64}$/;

interface PartDoc { _id: string; uploadId: string; userId: string; index: number; bytes: Binary; createdAt: Date }

let indexed: Promise<unknown> | null = null;
async function parts() {
  const col = (await getDb()).collection<PartDoc>("upload_parts");
  // Parts of an upload that never finished are removed automatically after an hour.
  indexed ??= Promise.all([
    col.createIndex({ createdAt: 1 }, { expireAfterSeconds: 3600 }),
    col.createIndex({ uploadId: 1, index: 1 }),
  ]).catch((e) => { indexed = null; throw e; });
  await indexed;
  return col;
}

export class UploadError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}

/** Store one part of a large upload. */
export async function storePart(user: SessionUser, uploadId: string, index: number, bytes: Uint8Array) {
  if (!ID.test(uploadId)) throw new UploadError("Invalid upload id.");
  if (!Number.isInteger(index) || index < 0 || index >= MAX_PARTS) throw new UploadError("Invalid upload part.");
  if (bytes.length === 0 || bytes.length > MAX_PART) throw new UploadError("Upload part is too large.", 413);
  await (await parts()).replaceOne(
    { _id: `${uploadId}:${index}`, userId: user.id }, // another user's part with this id is never replaced
    { uploadId, userId: user.id, index, bytes: new Binary(bytes), createdAt: new Date() },
    { upsert: true },
  );
}

/**
 * The uploaded file's bytes: the request body itself, or, when X-Upload-Id is sent, the parts this
 * same user uploaded under that id (X-Upload-Parts says how many), joined in order.
 */
export async function readUpload(req: Request, user: SessionUser): Promise<Uint8Array> {
  const uploadId = req.headers.get("x-upload-id");
  if (!uploadId) {
    if (Number(req.headers.get("content-length") ?? 0) > MAX_FILE) throw new UploadError("Files must be 15 MB or smaller.", 413);
    const bytes = new Uint8Array(await req.arrayBuffer());
    if (bytes.length > MAX_FILE) throw new UploadError("Files must be 15 MB or smaller.", 413);
    return bytes;
  }
  const count = Number(req.headers.get("x-upload-parts"));
  if (!ID.test(uploadId) || !Number.isInteger(count) || count < 1 || count > MAX_PARTS) throw new UploadError("Invalid upload.");
  const col = await parts();
  const found = await col.find({ uploadId, userId: user.id }).sort({ index: 1 }).toArray();
  try {
    if (found.length !== count || found.some((p, i) => p.index !== i)) throw new UploadError("The upload is incomplete. Please try again.");
    const total = found.reduce((n, p) => n + p.bytes.length(), 0);
    if (total > MAX_FILE) throw new UploadError("Files must be 15 MB or smaller.", 413);
    const out = new Uint8Array(total);
    let at = 0;
    for (const p of found) { const b = p.bytes.buffer; out.set(b, at); at += b.length; }
    return out;
  } finally {
    await col.deleteMany({ uploadId, userId: user.id });
  }
}
