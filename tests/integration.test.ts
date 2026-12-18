// Integration tests against MongoDB in a temporary, uniquely named database that is dropped afterwards.
import { randomBytes } from "node:crypto";
import { MongoClient } from "mongodb";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { withRetry } from "@/lib/jobs";
import type { FileRef, SessionUser } from "@/lib/types";

try { process.loadEnvFile(".env"); } catch { /* use existing environment */ }
const HAS_DB = !!process.env.MONGODB_URI;
const dbA = `stella_test_${randomBytes(4).toString("hex")}`;
const dbB = `${dbA}_restore`;
const admin: SessionUser = { id: "u1", username: "admin", name: "Admin", role: "admin" };

describe.skipIf(!HAS_DB)("MongoDB integration (spec 10)", () => {
  let client: MongoClient;
  beforeAll(async () => {
    process.env.MONGODB_DB = dbA;
    client = await new MongoClient(process.env.MONGODB_URI!).connect();
  });
  afterAll(async () => {
    await client.db(dbA).dropDatabase();
    await client.db(dbB).dropDatabase();
    await client.close();
    const g = globalThis as unknown as { __stellaMongo?: Promise<MongoClient> };
    await (await g.__stellaMongo)?.close();
  });

  it("stores files write-once and verifies their checksum on read", async () => {
    const { storeFile, readFile } = await import("@/lib/server/files");
    const ref = await storeFile(new TextEncoder().encode("de-identified evidence"), "evidence.txt", "evidence", admin, "stu_x");
    const back = await readFile(ref.fileId);
    expect(back?.sha256).toBe(ref.sha256);
    await client.db(dbA).collection("files").updateOne({ _id: ref.fileId as never }, { $set: { sha256: "0".repeat(64) } });
    await expect(readFile(ref.fileId)).rejects.toThrow(/checksum/);
  });

  it("applies concurrent edits without losing any of them", async () => {
    const { runAction, loadWorkspace } = await import("@/lib/server/workspace");
    const file: FileRef = { fileId: "f_00000000000000000000", name: "x", size: 1, sha256: "a".repeat(64), uploadedAt: "", uploadedBy: "" };
    await runAction(admin, "createStudent", {
      studentId: "stu_c", name: "Concurrent Student", dob: "", residence: "Australia", nationalities: [], nationalityVerified: false, languages: [],
      englishLevel: "", education: "", employment: "", notes: "", trainerId: "", fields: [], creditTransfers: [],
      sources: [{ ...file, kind: "enrolment" }, { ...file, kind: "ptr" }],
    });
    const before = (await loadWorkspace()).rev;
    const units = ["CHCCCS031", "CHCCCS040", "CHCCOM005", "CHCDIV001", "CHCLEG001", "CHCCCS041"];
    await Promise.all(units.map((unit) => runAction(admin, "setCreditTransfer", { studentId: "stu_c", unit, status: "requested", evidence: unit })));
    const after = await loadWorkspace();
    expect(after.rev).toBe(before + units.length);
    expect(after.state.students[0].creditTransfers.map((c) => c.unit).sort()).toEqual([...units].sort());
  });

  it("backs up and recovers the workspace, users and files", async () => {
    const { backupDb, restoreDb } = await import("../scripts/backup");
    const dump = await backupDb(client.db(dbA));
    await restoreDb(client.db(dbB), JSON.parse(JSON.stringify(dump)));
    const a = await client.db(dbA).collection("workspaces").findOne({});
    const b = await client.db(dbB).collection("workspaces").findOne({});
    expect(b?.state).toEqual(a?.state);
    expect(await client.db(dbB).collection("files").countDocuments()).toBe(await client.db(dbA).collection("files").countDocuments());
    await expect(restoreDb(client.db(dbB), dump)).rejects.toThrow(/not empty/);
    const tampered = { ...dump, collections: { ...dump.collections, users: [{ _id: "x" }] } };
    await expect(restoreDb(client.db(dbB), tampered, true)).rejects.toThrow(/checksum/);
  });
  it("totals token usage per model and overall, without losing concurrent requests", async () => {
    const { recordUsage, usageSummary } = await import("@/lib/server/ai-settings");
    await Promise.all(Array.from({ length: 10 }, () => recordUsage("openai", "gpt-test", { input: 100, output: 20 }, 128000)));
    await recordUsage("openrouter", "free/model:free", { input: 7, output: 3 });
    const { rows, overall } = await usageSummary();
    expect(rows.find((r) => r.model === "gpt-test")).toMatchObject({ requests: 10, input: 1000, output: 200, total: 1200, context: 128000 });
    expect(rows.find((r) => r.model === "free/model:free")).toMatchObject({ requests: 1, total: 10, context: null });
    expect(overall).toEqual({ requests: 11, input: 1007, output: 203, total: 1210 });
  });
  it("joins a large upload sent in parts, only for the user who sent it, and cleans up", async () => {
    const { storePart, readUpload } = await import("@/lib/server/uploads");
    const other: SessionUser = { id: "u9", username: "o", name: "Other", role: "trainer" };
    const size = 5 * 1024 * 1024 + 123; // over Vercel's 4.5 MB request limit, so it needs two parts
    const file = new Uint8Array(size).map((_, i) => (i * 31) % 251);
    const PART = 3.5 * 1024 * 1024;
    const id = "testupload0123456789abcdef";
    const n = Math.ceil(size / PART);
    for (let i = 0; i < n; i++) await storePart(admin, id, i, file.subarray(i * PART, Math.min(size, (i + 1) * PART)));
    const req = (who: string, parts: number) => new Request("http://x/api/files", { method: "POST", headers: { "x-upload-id": who, "x-upload-parts": String(parts) } });
    // Another user cannot claim these parts.
    await expect(readUpload(req(id, n), other)).rejects.toThrow(/incomplete/);
    const joined = await readUpload(req(id, n), admin);
    expect(joined.length).toBe(size);
    expect(Buffer.from(joined).equals(Buffer.from(file))).toBe(true);
    // Parts are removed once joined, so the same upload cannot be replayed.
    await expect(readUpload(req(id, n), admin)).rejects.toThrow(/incomplete/);
    // A missing part is refused.
    await storePart(admin, "testupload_missing_part_01", 0, file.subarray(0, 10));
    await expect(readUpload(req("testupload_missing_part_01", 2), admin)).rejects.toThrow(/incomplete/);
    // Oversized parts are refused before they are stored.
    await expect(storePart(admin, id, 0, new Uint8Array(4 * 1024 * 1024 + 1))).rejects.toThrow(/too large/);
  }, 120_000); // moves several MB to and from the database over the network
});

describe("Job retries (spec 05, 10)", () => {
  it("retries a failed job and reports each attempt", async () => {
    const seen: number[] = [];
    let calls = 0;
    const result = await withRetry(async () => { if (++calls < 2) throw new Error("temporary"); return "ok"; }, 2, (n) => seen.push(n));
    expect(result).toBe("ok");
    expect(seen).toEqual([1, 2]);
    await expect(withRetry(async () => { throw new Error("down"); }, 2)).rejects.toThrow("down");
  });
});
