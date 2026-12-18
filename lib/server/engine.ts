// Spec 06 validation pipeline on real master files: Clone, Populate, Compare, Release.
import { compareDocx, docxPages, fillDocx, type Paragraph } from "./docx";
import { readFile } from "./files";
import { comparePdf, fillPdf, pdfPages } from "./pdfdoc";
import { renderedCompare } from "./render";
import { instanceChecksum } from "@/lib/actions";
import type { AppState, AssessmentInstance } from "@/lib/types";

export type StepResult = { step: "Clone" | "Populate" | "Compare" | "Release"; ok: boolean; detail: string };

/** Values for every mapped field: answers from active revisions, identity from the verified profile, declarations from valid signatures. */
export function fieldValues(s: AppState, ins: AssessmentInstance, overrides: Record<string, string> = {}) {
  const t = s.templates.find((x) => x.id === ins.templateId)!;
  const v = t.versions.find((x) => x.id === ins.templateVersionId)!;
  const st = s.students.find((x) => x.id === ins.studentId)!;
  const trainer = s.trainers.find((x) => x.id === st.trainerId);
  const sum = instanceChecksum(s, ins);
  const sigs = s.signatures.filter((x) => x.instanceId === ins.id && x.boundChecksum === sum);
  const out: Record<string, string> = {};
  for (const f of v.fieldMap) {
    if (f.role === "answer") out[f.id] = overrides[f.id] ?? s.revisions.find((r) => r.id === ins.active[f.id])?.text ?? "";
    else if (f.role === "identity") {
      out[f.id] = { name: st.name, code: st.code, dob: st.dob, unit: ins.unit, trainer: trainer?.name ?? "", date: sigs.find((x) => x.role === "student")?.at.slice(0, 10) ?? "" }[f.identityKey ?? "name"] ?? "";
    } else {
      out[f.id] = sigs.map((x) => `Signed electronically by ${x.signerName} (${x.role}) on ${x.at.slice(0, 10)}, record ${x.boundChecksum.slice(0, 12)}`).join("\n");
    }
  }
  return { t, v, values: out };
}

export async function runPipeline(s: AppState, ins: AssessmentInstance, overrides: Record<string, string> = {}) {
  const { t, v, values } = fieldValues(s, ins, overrides);
  const steps: StepResult[] = [];
  const master = await readFile(v.file.fileId).catch(() => null);
  const cloneOk = !!master && master.sha256 === v.file.sha256;
  steps.push({ step: "Clone", ok: cloneOk, detail: cloneOk ? `Master hash verified (${v.file.sha256.slice(0, 12)}…). Working copy created; master untouched.` : "Master missing or its hash does not match. Blocked." });

  const allow = new Set(v.fieldMap.map((f) => f.id));
  const rogue = Object.keys(ins.active).filter((k) => !allow.has(k));
  const overflow = v.fieldMap.filter((f) => f.maxChars > 0 && (values[f.id] ?? "").length > f.maxChars).map((f) => `${f.id} (${values[f.id].length}/${f.maxChars})`);
  const unmapped = v.fieldMap.filter((f) => !(f.maxChars > 0)).map((f) => f.id);
  const populateOk = !rogue.length && !overflow.length && !unmapped.length && !v.unsupported;
  steps.push({
    step: "Populate", ok: populateOk,
    detail: v.unsupported ? `Unsupported template: ${v.unsupported}` : rogue.length ? `Rejected fields outside the allowlist: ${rogue.join(", ")}.` : unmapped.length ? `Field limits not mapped: ${unmapped.join(", ")}.` : overflow.length ? `Overflow in ${overflow.join(", ")}. Flagged for review; fonts, margins and pages are never changed to fit.` : `${v.fieldMap.length} allowlisted fields populated.`,
  });

  let filled: Uint8Array | null = null;
  let compare = { ok: false, detail: "Not compared." };
  if (cloneOk && !v.unsupported) {
    try {
      filled = v.kind === "docx" ? fillDocx(master!.bytes, v.fieldMap, values) : await fillPdf(master!.bytes, v.fieldMap, values);
      compare = v.kind === "docx" ? compareDocx(master!.bytes, filled, v.fieldMap) : await comparePdf(master!.bytes, filled);
      if (compare.ok && v.kind === "docx") {
        const rendered = await renderedCompare(master!.bytes, filled);
        compare = { ok: rendered.ok, detail: `${compare.detail} ${rendered.detail}` };
      }
    } catch (e) {
      compare = { ok: false, detail: `Could not populate safely: ${(e as Error).message}` };
    }
  }
  steps.push({ step: "Compare", ok: compare.ok, detail: `Structural diff: ${compare.detail}` });
  const pass = steps.every((x) => x.ok);
  steps.push({ step: "Release", ok: pass, detail: pass ? "Pass. Layout preserved." : "Blocked. See the report above." });
  return { steps, pass, filled, template: t, version: v, values };
}

export async function previewPages(s: AppState, ins: AssessmentInstance, overrides: Record<string, string> = {}): Promise<Paragraph[]> {
  const r = await runPipeline(s, ins, overrides);
  if (!r.filled) return [];
  if (r.version.kind === "docx") return docxPages(r.filled, r.version.fieldMap);
  const pages = await pdfPages(r.filled);
  return pages.flatMap((text, i) => [{ page: i + 1, text }]).concat(
    r.version.fieldMap.map((f) => ({ page: 0, text: r.values[f.id] ?? "", fieldId: f.id })),
  );
}
