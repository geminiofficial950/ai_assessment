// DOCX engine: scan writable fields, fill only mapped fields in a copy, compare structure.
// Everything outside mapped content controls / empty bookmarks is left byte-for-byte as uploaded.
import { readZip, type ZipFile } from "./zipread";
import { buildZip } from "@/lib/zip";
import type { IdentityKey, TemplateField } from "@/lib/types";

const DOC = "word/document.xml";
const dec = new TextDecoder();
const enc = new TextEncoder();

const unesc = (s: string) => s.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");

/** Visible text of a WordprocessingML fragment. */
export function xmlText(xml: string) {
  let out = "";
  const re = /<w:t(?:\s[^>]*)?>([\s\S]*?)<\/w:t>|<w:tab\/>|<w:br\b[^>]*\/>|<\/w:p>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[1] !== undefined) out += unesc(m[1]);
    else if (m[0] === "<w:tab/>") out += "\t";
    else out += "\n";
  }
  return out;
}

interface Sdt { start: number; end: number; pr: string; contentStart: number; contentEnd: number; tag: string; alias: string; id: string }

function findSdts(xml: string): Sdt[] {
  const re = /<w:sdt(?=[\s>])[^>]*>|<\/w:sdt>/g;
  const out: Sdt[] = [];
  let depth = 0;
  let start = -1;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    if (m[0] === "</w:sdt>") {
      depth--;
      if (depth === 0 && start >= 0) {
        const end = m.index + m[0].length;
        const body = xml.slice(start, end);
        const pr = body.match(/<w:sdtPr>[\s\S]*?<\/w:sdtPr>/)?.[0] ?? "";
        const cOpen = body.indexOf("<w:sdtContent>");
        const cClose = body.lastIndexOf("</w:sdtContent>");
        if (cOpen >= 0 && cClose > cOpen) {
          out.push({
            start, end, pr, contentStart: start + cOpen + "<w:sdtContent>".length, contentEnd: start + cClose,
            tag: unesc(pr.match(/<w:tag w:val="([^"]*)"/)?.[1] ?? ""),
            alias: unesc(pr.match(/<w:alias w:val="([^"]*)"/)?.[1] ?? ""),
            id: pr.match(/<w:id w:val="([^"]*)"/)?.[1] ?? "",
          });
        }
        start = -1;
      }
    } else {
      if (depth === 0) start = m.index;
      depth++;
    }
  }
  return out;
}

interface Bm { name: string; id: string; startEnd: number; endStart: number; region: string }
function findBookmarks(xml: string): Bm[] {
  const out: Bm[] = [];
  const re = /<w:bookmarkStart\b[^>]*?w:id="(\d+)"[^>]*?w:name="([^"]+)"[^>]*\/>|<w:bookmarkStart\b[^>]*?w:name="([^"]+)"[^>]*?w:id="(\d+)"[^>]*\/>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const id = m[1] ?? m[4];
    const name = unesc(m[2] ?? m[3]);
    if (name.startsWith("_")) continue; // Word internal bookmarks (_GoBack, _Toc...)
    const endTag = new RegExp(`<w:bookmarkEnd\\b[^>]*w:id="${id}"[^>]*/>`).exec(xml.slice(m.index));
    if (!endTag) continue;
    const startEnd = m.index + m[0].length;
    const endStart = m.index + endTag.index;
    out.push({ name, id, startEnd, endStart, region: xml.slice(startEnd, endStart) });
  }
  return out;
}

/** A bookmark can be filled only if it is empty and sits inside one paragraph. */
const bookmarkFillable = (b: Bm) => !/<w:p[\s>]|<\/w:p>/.test(b.region) && xmlText(b.region).trim() === "";

function guessRole(name: string): { role: TemplateField["role"]; identityKey?: IdentityKey; ambiguous: boolean } {
  const n = name.toLowerCase();
  if (/declar|signature|sign\b/.test(n)) return { role: "declaration", ambiguous: false };
  if (/student.?name|learner.?name|^name$|full.?name/.test(n)) return { role: "identity", identityKey: "name", ambiguous: false };
  if (/student.?(id|no|number)|learner.?id/.test(n)) return { role: "identity", identityKey: "code", ambiguous: false };
  if (/dob|birth/.test(n)) return { role: "identity", identityKey: "dob", ambiguous: false };
  if (/unit.?code|^unit$/.test(n)) return { role: "identity", identityKey: "unit", ambiguous: false };
  if (/trainer|assessor/.test(n)) return { role: "identity", identityKey: "trainer", ambiguous: false };
  if (/^date$|date.?(submitted|completed)/.test(n)) return { role: "identity", identityKey: "date", ambiguous: false };
  if (/^q\s*\d+|question|answer|response/.test(n)) return { role: "answer", ambiguous: false };
  return { role: "answer", ambiguous: true };
}

export interface Paragraph { page: number; text: string; fieldId?: string }

/** Paragraph text with page numbers (explicit page breaks and Word's last rendered page breaks). */
export function paragraphs(xml: string, fieldAt?: (start: number, end: number) => string | undefined): Paragraph[] {
  const out: Paragraph[] = [];
  let page = 1;
  const re = /<w:p[\s>][\s\S]*?<\/w:p>|<w:p\/>/g;
  for (let m = re.exec(xml); m; m = re.exec(xml)) {
    const p = m[0];
    const breaks = (p.match(/<w:br\b[^>]*w:type="page"[^>]*\/>|<w:lastRenderedPageBreak\/>/g) ?? []).length;
    page += breaks;
    const text = xmlText(p).replace(/\n+$/g, "");
    out.push({ page, text, fieldId: fieldAt?.(m.index, m.index + p.length) });
  }
  return out;
}

const ATTACH = /\b(?:attach(?:ed)?|appendix|refer(?:ring)? to the|see the|using the|provide (?:a|the|your))\b([^.\n]{0,60}?\b(?:policy|procedure|plan|form|report|checklist|log ?book|record))\b/gi;

export interface ScanResult {
  fields: TemplateField[];
  dependencies: { question: string; document: string }[];
  unsupported?: string;
  pages: Paragraph[];
}

export function scanDocx(bytes: Uint8Array): ScanResult {
  let files: ZipFile[];
  try {
    files = readZip(bytes);
  } catch {
    return { fields: [], dependencies: [], pages: [], unsupported: "File is not a valid Word document." };
  }
  const docPart = files.find((f) => f.name === DOC);
  if (!docPart) return { fields: [], dependencies: [], pages: [], unsupported: "Word document body not found." };
  const xml = dec.decode(docPart.data);
  const fields: TemplateField[] = [];
  const spans: { start: number; end: number; id: string }[] = [];
  let n = 0;
  for (const s of findSdts(xml)) {
    const name = s.tag || s.alias || (s.id ? `sdt-${s.id}` : "");
    if (!name) continue;
    const g = guessRole(s.tag || s.alias);
    const id = `F${String(++n).padStart(2, "0")}`;
    fields.push({ id, label: s.alias || s.tag || name, anchor: { type: "sdt", name }, role: g.role, identityKey: g.identityKey, maxChars: 0, ambiguous: g.ambiguous || (!s.tag && !s.alias) });
    spans.push({ start: s.start, end: s.end, id });
  }
  for (const b of findBookmarks(xml)) {
    if (!bookmarkFillable(b)) continue;
    const g = guessRole(b.name);
    const id = `F${String(++n).padStart(2, "0")}`;
    fields.push({ id, label: b.name, anchor: { type: "bookmark", name: b.name }, role: g.role, identityKey: g.identityKey, maxChars: 0, ambiguous: true });
    spans.push({ start: b.startEnd - 1, end: b.endStart + 1, id });
  }
  const fieldAt = (a: number, b: number) => spans.find((s) => s.start < b && s.end > a)?.id;
  const pages = paragraphs(xml, fieldAt);

  // Answer fields take the preceding non-field paragraph as their question label.
  for (const f of fields) {
    if (f.role !== "answer") continue;
    const idx = pages.findIndex((p) => p.fieldId === f.id);
    for (let i = idx - 1; i >= 0; i--) {
      if (!pages[i].fieldId && pages[i].text.trim()) { f.label = pages[i].text.trim().slice(0, 400); break; }
    }
  }

  // Dependency register: references to documents the task needs.
  const deps: { question: string; document: string }[] = [];
  let lastField = "General";
  for (const p of pages) {
    if (p.fieldId) { lastField = p.fieldId; continue; }
    for (const m of p.text.matchAll(ATTACH)) {
      const docName = m[1].replace(/^\s*(?:the|a|an|attached)\s+/i, "").trim();
      if (!deps.some((d) => d.document.toLowerCase() === docName.toLowerCase())) deps.push({ question: nextField(pages, p, lastField), document: docName });
    }
  }
  const unsupported = fields.length === 0 ? "No content controls or empty bookmarks found. Add fillable fields to the master or treat as unsupported." : undefined;
  return { fields, dependencies: deps, pages, unsupported };
}

function nextField(pages: Paragraph[], p: Paragraph, fallback: string) {
  const i = pages.indexOf(p);
  return pages.slice(i + 1).find((x) => x.fieldId)?.fieldId ?? fallback;
}

function runProps(fragment: string) {
  const rPr = fragment.match(/<w:r(?:\s[^>]*)?>\s*(<w:rPr>[\s\S]*?<\/w:rPr>)/)?.[1] ?? "";
  return rPr.replace(/<w:rStyle w:val="PlaceholderText"\/>/g, "");
}

function runs(text: string, rPr: string) {
  return text.split("\n").map((line, i) => `${i ? `<w:r>${rPr}<w:br/></w:r>` : ""}<w:r>${rPr}<w:t xml:space="preserve">${esc(line)}</w:t></w:r>`).join("");
}

/** Replace each mapped field's content. Values keyed by anchor name. */
function fillXml(xml: string, fields: TemplateField[], values: Record<string, string>) {
  const edits: { start: number; end: number; text: string }[] = [];
  const byName = new Map(fields.map((f) => [`${f.anchor.type}:${f.anchor.name}`, f]));
  for (const s of findSdts(xml)) {
    const name = s.tag || s.alias || (s.id ? `sdt-${s.id}` : "");
    const f = byName.get(`sdt:${name}`);
    if (!f) continue;
    const inner = xml.slice(s.contentStart, s.contentEnd);
    const value = values[f.id] ?? "";
    const block = /<w:p[\s>]/.test(inner);
    const rPr = runProps(inner);
    let replacement: string;
    if (block) {
      const pPr = inner.match(/<w:pPr>[\s\S]*?<\/w:pPr>/)?.[0] ?? "";
      replacement = (value === "" ? [""] : value.split("\n")).map((line) => `<w:p>${pPr}${line ? runs(line, rPr) : ""}</w:p>`).join("");
    } else {
      replacement = value === "" ? "" : runs(value, rPr);
    }
    edits.push({ start: s.contentStart, end: s.contentEnd, text: replacement });
    // Clear the placeholder flag so Word shows the filled text as content.
    const prStart = xml.indexOf(s.pr, s.start);
    if (prStart >= 0 && s.pr.includes("<w:showingPlcHdr/>")) edits.push({ start: prStart, end: prStart + s.pr.length, text: s.pr.replace("<w:showingPlcHdr/>", "") });
  }
  for (const b of findBookmarks(xml)) {
    const f = byName.get(`bookmark:${b.name}`);
    if (!f) continue;
    if (/<w:p[\s>]|<\/w:p>/.test(b.region)) throw new Error(`Bookmark ${b.name} spans paragraphs and cannot be filled safely.`);
    const before = xml.slice(0, b.startEnd);
    const rPr = runProps(before.slice(before.lastIndexOf("<w:p")));
    edits.push({ start: b.startEnd, end: b.endStart, text: (values[f.id] ?? "") === "" ? "" : runs(values[f.id], rPr) });
  }
  edits.sort((a, b) => b.start - a.start);
  let out = xml;
  for (const e of edits) out = out.slice(0, e.start) + e.text + out.slice(e.end);
  return out;
}

export function fillDocx(master: Uint8Array, fields: TemplateField[], values: Record<string, string>): Uint8Array {
  const files = readZip(master);
  return buildZip(files.map((f) => (f.name === DOC ? { path: f.name, data: enc.encode(fillXml(dec.decode(f.data), fields, values)) } : { path: f.name, data: f.data })));
}

/**
 * Structural diff: every package part except the body must be identical, and the body must equal
 * the master once all mapped field contents are emptied (so only mapped fields changed).
 */
export function compareDocx(master: Uint8Array, filled: Uint8Array, fields: TemplateField[]): { ok: boolean; detail: string } {
  const a = readZip(master);
  const b = readZip(filled);
  if (a.length !== b.length) return { ok: false, detail: "Package parts were added or removed." };
  for (const pa of a) {
    const pb = b.find((x) => x.name === pa.name);
    if (!pb) return { ok: false, detail: `Missing part ${pa.name}.` };
    if (pa.name === DOC) continue;
    if (pa.data.length !== pb.data.length || pa.data.some((v, i) => v !== pb.data[i])) return { ok: false, detail: `Protected part changed: ${pa.name}.` };
  }
  const empty: Record<string, string> = {};
  const skA = fillXml(dec.decode(a.find((x) => x.name === DOC)!.data), fields, empty);
  const skB = fillXml(dec.decode(b.find((x) => x.name === DOC)!.data), fields, empty);
  if (skA !== skB) return { ok: false, detail: "Protected content in the document body differs from the master." };
  return { ok: true, detail: "Headers, footers, styles, numbering, tables, images and all text outside mapped fields are identical to the master." };
}

export function docxPages(bytes: Uint8Array, fields: TemplateField[] = []): Paragraph[] {
  const xml = dec.decode(readZip(bytes).find((f) => f.name === DOC)?.data ?? new Uint8Array());
  const spans: { start: number; end: number; id: string }[] = [];
  const byName = new Map(fields.map((f) => [`${f.anchor.type}:${f.anchor.name}`, f.id]));
  for (const s of findSdts(xml)) {
    const id = byName.get(`sdt:${s.tag || s.alias || (s.id ? `sdt-${s.id}` : "")}`);
    if (id) spans.push({ start: s.start, end: s.end, id });
  }
  for (const b of findBookmarks(xml)) {
    const id = byName.get(`bookmark:${b.name}`);
    if (id) spans.push({ start: b.startEnd - 1, end: b.endStart + 1, id });
  }
  return paragraphs(xml, (a, b) => spans.find((s) => s.start < b && s.end > a)?.id);
}
