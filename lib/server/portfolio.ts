// Spec 09 folder hierarchy built from real stored files. One student only per build.
import { sha256Bytes } from "@/lib/crypto";
import { instanceChecksum } from "@/lib/actions";
import { safePath, safeSegment } from "@/lib/zip";
import { readFile } from "./files";
import { runPipeline } from "./engine";
import type { AppState, AssessmentInstance, FileRef } from "@/lib/types";

export interface PFile { path: string; data: Uint8Array; status: "Final" | "Draft" | "History" | "Record"; version: string; sha256: string; note?: string }

const enc = new TextEncoder();
const CAT = { Theory: "Theory", Simulation: "Simulation", WorkPlacement: "WorkPlacement", TrainerObservation: "TrainerObservation" } as const;
const pascal = (s: string) => s.split(/\s+/).map((w) => w[0].toUpperCase() + w.slice(1)).join("");

export function isFinal(s: AppState, ins: AssessmentInstance) {
  const sum = instanceChecksum(s, ins);
  const sigs = s.signatures.filter((x) => x.instanceId === ins.id && x.boundChecksum === sum);
  return ins.status === "Signed" && sigs.some((x) => x.role === "student") && sigs.some((x) => x.role === "trainer");
}

export async function buildPortfolio(s: AppState, studentId: string, opts: { drafts: boolean; history: boolean }) {
  const st = s.students.find((x) => x.id === studentId);
  if (!st) throw new Error("Student not found");
  const root = safeSegment(`${st.code}_${st.name.replace(/\s+/g, "")}`);
  const files: PFile[] = [];
  const blocked: { path: string; reason: string }[] = [];
  const add = (path: string, data: Uint8Array | string, status: PFile["status"], version = "1", note?: string) => {
    const bytes = typeof data === "string" ? enc.encode(data) : data;
    files.push({ path: safePath(root, path), data: bytes, status, version, sha256: sha256Bytes(bytes), note });
  };
  const addStored = async (path: string, ref: FileRef, status: PFile["status"] = "Record") => {
    const f = await readFile(ref.fileId);
    if (f) add(path, f.bytes, status, ref.sha256.slice(0, 12));
  };

  // 01 Enrolment: form, PTR, credit transfer (original files, unchanged)
  for (const d of st.sources) await addStored(`01_Enrolment/${d.kind}_${d.name}`, d);

  // 02 Placement: facilities, clients, visits, activity evidence
  const facs = s.facilities.filter((f) => f.studentId === st.id);
  for (const [i, f] of facs.entries()) {
    const folder = `02_Placement/Facility_${String(i + 1).padStart(2, "0")}_${pascal(f.type)}`;
    add(`${folder}/facility.json`, JSON.stringify({ ...f, attachments: f.attachments.map((a) => ({ name: a.name, unit: a.unit, sha256: a.sha256 })) }, null, 2), "Record");
    for (const c of s.clients.filter((x) => x.facilityId === f.id)) {
      add(`${folder}/client_${c.ref}.json`, JSON.stringify(c, null, 2), "Record");
      for (const a of c.activities) for (const ev of a.evidenceFiles) await addStored(`${folder}/evidence_${c.ref}_${a.date}_${ev.name}`, ev);
    }
    for (const v of s.visits.filter((x) => x.facilityId === f.id)) add(`${folder}/trainer_visit_${v.date}.json`, JSON.stringify(v, null, 2), "Record");
  }

  // 03 Assessments: filled template copies, credit transfer decisions and supporting attachments in unit folders
  for (const c of st.creditTransfers) {
    add(`03_Assessments/CreditTransfer/${c.unit}/decision.json`, JSON.stringify({ unit: c.unit, status: c.status, evidence: c.evidence, decidedBy: c.decidedBy, decidedAt: c.decidedAt }, null, 2), "Record");
    for (const ev of c.evidenceFiles) await addStored(`03_Assessments/CreditTransfer/${c.unit}/${ev.name}`, ev);
  }
  for (const f of facs) for (const a of f.attachments) await addStored(`03_Assessments/WorkPlacement/${a.unit}/attachments/${a.name}`, a);

  for (const ins of s.instances.filter((i) => i.studentId === st.id)) {
    if (ins.status === "Not started" && !Object.keys(ins.active).length) continue;
    const folder = `03_Assessments/${CAT[ins.category]}/${ins.unit}`;
    const final = isFinal(s, ins);
    const revCount = s.revisions.filter((r) => r.instanceId === ins.id).length;
    if (final || opts.drafts) {
      const r = await runPipeline(s, ins);
      const base = `${ins.unit}_${ins.category}.${r.version.kind}`;
      if (!r.pass || !r.filled) blocked.push({ path: safePath(root, folder, base), reason: r.steps.filter((x) => !x.ok).map((x) => `${x.step}: ${x.detail}`).join(" ") });
      else add(`${folder}/${final ? "FINAL_" : "DRAFT_"}${base}`, r.filled, final ? "Final" : "Draft", `r${revCount}`, final ? undefined : "Incomplete record, not final");
      for (const dep of r.version.dependencies) if (dep.file) await addStored(`${folder}/attachments/${dep.file.name}`, dep.file);
    }
    if (opts.history) {
      const hist = s.revisions.filter((x) => x.instanceId === ins.id);
      add(`${folder}/HISTORY_${ins.unit}_${ins.category}.json`, JSON.stringify(hist, null, 2), "History", `r${revCount}`);
    }
  }

  // 04 Final outcomes and 05 Audit and signing
  add("04_FinalOutcomes/outcomes.json", JSON.stringify(s.outcomes.filter((o) => o.studentId === st.id && o.status !== "Pending"), null, 2), "Record");
  const insIds = new Set(s.instances.filter((i) => i.studentId === st.id).map((i) => i.id));
  const sigs = s.signatures.filter((x) => insIds.has(x.instanceId));
  add("05_AuditAndSigning/signatures.json", JSON.stringify(sigs, null, 2), "Record");
  for (const g of sigs) {
    const ins = s.instances.find((i) => i.id === g.instanceId);
    if (g.drawing && ins) await addStored(`05_AuditAndSigning/drawn_signatures/${ins.unit}_${ins.category}_${g.role}_${g.at.slice(0, 19).replace(/[:T]/g, "-")}.png`, g.drawing);
  }
  add("05_AuditAndSigning/amendments.json", JSON.stringify(s.amendments.filter((x) => insIds.has(x.instanceId)), null, 2), "Record");
  add("05_AuditAndSigning/audit.json", JSON.stringify(s.audit.filter((a) => a.entity === st.id || insIds.has(a.entity)), null, 2), "Record");

  const manifest = {
    student: st.code, generatedAt: new Date().toISOString(), options: opts,
    files: files.map(({ path, status, version, sha256, note }) => ({ path, status, version, sha256, note })),
    blocked,
  };
  return { root, files, blocked, manifest };
}
