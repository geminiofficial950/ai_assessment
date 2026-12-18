// Write-once file storage in MongoDB. Files are never replaced or edited.
import { createHash, randomBytes } from "node:crypto";
import { Binary } from "mongodb";
import { getDb } from "./db";
import { canSeeStudent } from "@/lib/gating";
import type { AppState, FileRef, SessionUser } from "@/lib/types";

if (typeof window !== "undefined") throw new Error("server only");

export type Purpose = "master" | "source" | "evidence" | "dependency" | "signature";
interface FileDoc { _id: string; bytes: Binary; sha256: string; size: number; name: string; purpose: Purpose; studentId?: string; createdAt: Date; createdBy: string }

export const MAX_FILE = 15 * 1024 * 1024;

export function safeName(name: string) {
  return name.normalize("NFKD").replace(/[^\w.\- ]+/g, "").replace(/^\.+/, "").slice(0, 120) || "file";
}

export async function storeFile(bytes: Uint8Array, name: string, purpose: Purpose, user: SessionUser, studentId?: string): Promise<FileRef> {
  if (bytes.length === 0 || bytes.length > MAX_FILE) throw new Error("Files must be between 1 byte and 15 MB.");
  const sha256 = createHash("sha256").update(bytes).digest("hex");
  const doc: FileDoc = {
    _id: `f_${randomBytes(10).toString("hex")}`, bytes: new Binary(bytes), sha256, size: bytes.length, name: safeName(name),
    purpose, studentId, createdAt: new Date(), createdBy: user.name,
  };
  await (await getDb()).collection<FileDoc>("files").insertOne(doc);
  return { fileId: doc._id, name: doc.name, size: doc.size, sha256, uploadedAt: doc.createdAt.toISOString(), uploadedBy: user.name };
}

export async function readFile(fileId: string) {
  if (!/^f_[0-9a-f]{20}$/.test(fileId)) return null;
  const doc = await (await getDb()).collection<FileDoc>("files").findOne({ _id: fileId });
  if (!doc) return null;
  const bytes = new Uint8Array(doc.bytes.buffer);
  // Integrity: stored bytes must still match their recorded checksum.
  if (createHash("sha256").update(bytes).digest("hex") !== doc.sha256) throw new Error("Stored file failed its checksum.");
  return { bytes, name: doc.name, purpose: doc.purpose, studentId: doc.studentId, sha256: doc.sha256 };
}

/** Masters are readable by staff; student files only by those who can see that student. */
export function canReadFile(state: AppState, user: SessionUser, f: { purpose: Purpose; studentId?: string }) {
  if (f.purpose === "master" || f.purpose === "dependency") return user.role !== "student";
  if (!f.studentId) return user.role === "admin"; // intake source not yet linked to a student
  return !!f.studentId && canSeeStudent(state, user, f.studentId);
}

/** Link intake source files to the student once the record exists (metadata only; bytes are unchanged). */
export async function linkFilesToStudent(fileIds: string[], studentId: string) {
  await (await getDb()).collection<FileDoc>("files").updateMany({ _id: { $in: fileIds }, studentId: { $exists: false } }, { $set: { studentId } });
}
