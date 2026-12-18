import type { ExtractedField, Provenance } from "./types";

/** Fields extracted from enrolment / PTR forms, with the document they normally come from (spec 02). */
export const PROFILE_FIELDS: { key: string; label: string; from: "enrolment" | "ptr" }[] = [
  { key: "name", label: "Full name", from: "enrolment" },
  { key: "studentId", label: "Student ID", from: "enrolment" },
  { key: "dob", label: "Date of birth", from: "enrolment" },
  { key: "residence", label: "Country of residence", from: "enrolment" },
  { key: "education", label: "Highest education", from: "ptr" },
  { key: "employment", label: "Employment status", from: "ptr" },
  { key: "english", label: "English proficiency", from: "ptr" },
  { key: "firstLanguage", label: "First language", from: "ptr" },
];

const ALIASES: Record<string, string> = {
  "full name": "name", name: "name", "student name": "name", "learner name": "name",
  "student id": "studentId", "student number": "studentId", "usi": "studentId",
  "date of birth": "dob", dob: "dob",
  "country of residence": "residence", residence: "residence",
  "highest education": "education", education: "education", "highest qualification": "education",
  "employment status": "employment", employment: "employment",
  "english proficiency": "english", english: "english", "lln result": "english",
  "first language": "firstLanguage", "language spoken at home": "firstLanguage",
};

export type Extracted = Record<string, { value: string; source: Provenance }>;
export interface Line { page: number; text: string }

const keyOf = (label: string) => ALIASES[label.trim().replace(/[:*]+$/, "").trim().toLowerCase()];

/**
 * Read "Label: value" lines and "Label" / "value" pairs (table cells), keeping the page of each value.
 * The source document is never modified.
 */
export function extractFromLines(lines: Line[], docId: string, docName: string): Extracted {
  const out: Extracted = {};
  const put = (key: string | undefined, value: string, page: number) => {
    const v = value.trim();
    if (key && v && !out[key]) out[key] = { value: v, source: { docId, docName, page } };
  };
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i].text.trim();
    const m = t.match(/^([A-Za-z ]{2,40})\s*:\s*(.+)$/);
    if (m) { put(keyOf(m[1]), m[2], lines[i].page); continue; }
    const k = keyOf(t);
    if (k && i + 1 < lines.length && !keyOf(lines[i + 1].text)) put(k, lines[i + 1].text, lines[i + 1].page);
  }
  return out;
}

/** Plain text: form-feed or a "--- page N ---" line starts a new page. */
export function textToLines(text: string): Line[] {
  const lines: Line[] = [];
  let page = 1;
  for (const raw of text.split(/\r?\n/)) {
    const marker = raw.match(/^-+\s*page\s+(\d+)\s*-+$/i);
    if (marker) { page = Number(marker[1]); continue; }
    if (raw.includes("\f")) page += raw.split("\f").length - 1;
    lines.push({ page, text: raw.replace(/\f/g, "") });
  }
  return lines;
}

/** Merge enrolment and PTR. The preferred document wins; the other value is shown as a conflict; absent values are missing. */
export function mergeExtractions(enrol: Extracted, ptr: Extracted): ExtractedField[] {
  return PROFILE_FIELDS.map(({ key, label, from }) => {
    const primary = from === "enrolment" ? enrol[key] : ptr[key];
    const secondary = from === "enrolment" ? ptr[key] : enrol[key];
    const chosen = primary ?? secondary;
    if (!chosen) return { key, label, value: "", source: null, missing: true };
    const f: ExtractedField = { key, label, value: chosen.value, source: chosen.source };
    if (primary && secondary && normalise(primary.value) !== normalise(secondary.value)) f.conflict = { value: secondary.value, source: secondary.source };
    return f;
  });
}

function normalise(v: string) {
  return v.toLowerCase().replace(/[^a-z0-9]/g, "");
}
