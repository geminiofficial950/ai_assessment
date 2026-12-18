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
