// PDF engine: AcroForm fields only. Non-fillable PDFs are flagged unsupported (spec 06).
import { PDFDocument, PDFTextField } from "pdf-lib";
import { extractText } from "unpdf";
import type { TemplateField } from "@/lib/types";

export async function pdfPages(bytes: Uint8Array): Promise<string[]> {
  const { text } = await extractText(new Uint8Array(bytes), { mergePages: false });
  return text as string[];
}

export async function scanPdf(bytes: Uint8Array) {
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(bytes);
  } catch {
    return { fields: [] as TemplateField[], unsupported: "File is not a readable, unencrypted PDF.", pages: [] as string[] };
  }
  const fields: TemplateField[] = [];
  let n = 0;
  for (const f of doc.getForm().getFields()) {
    if (!(f instanceof PDFTextField)) continue;
    const name = f.getName();
    const lower = name.toLowerCase();
    const identity = /name/.test(lower) ? "name" : /student.?(id|no)/.test(lower) ? "code" : /dob|birth/.test(lower) ? "dob" : /^date/.test(lower) ? "date" : /unit/.test(lower) ? "unit" : /trainer|assessor/.test(lower) ? "trainer" : undefined;
    const declaration = /declar|signature/.test(lower);
    fields.push({
      id: `F${String(++n).padStart(2, "0")}`, label: name, anchor: { type: "acroform", name },
      role: declaration ? "declaration" : identity ? "identity" : "answer", identityKey: identity as TemplateField["identityKey"],
      maxChars: f.getMaxLength() ?? 0, ambiguous: !declaration && !identity && !/^q\s*\d|question|answer|response/.test(lower),
    });
  }
  const pages = await pdfPages(bytes).catch(() => []);
  return { fields, pages, unsupported: fields.length ? undefined : "Non-fillable PDF: no form fields. Add form fields to the master or treat it as unsupported." };
}

export async function fillPdf(master: Uint8Array, fields: TemplateField[], values: Record<string, string>) {
  const doc = await PDFDocument.load(master);
  const form = doc.getForm();
  for (const f of fields) {
    const tf = form.getTextField(f.anchor.name);
    tf.setText(values[f.id] ?? "");
  }
  return new Uint8Array(await doc.save({ updateFieldAppearances: true }));
}

/** Same page count, page sizes and page text (form values are not page text) as the master. */
export async function comparePdf(master: Uint8Array, filled: Uint8Array) {
  const [a, b] = await Promise.all([PDFDocument.load(master), PDFDocument.load(filled)]);
  if (a.getPageCount() !== b.getPageCount()) return { ok: false, detail: "Page count changed." };
  for (let i = 0; i < a.getPageCount(); i++) {
    const sa = a.getPage(i).getSize(), sb = b.getPage(i).getSize();
    if (sa.width !== sb.width || sa.height !== sb.height) return { ok: false, detail: `Page ${i + 1} size changed.` };
  }
  const [ta, tb] = await Promise.all([pdfPages(master), pdfPages(filled)]);
  for (let i = 0; i < ta.length; i++) if (ta[i] !== tb[i]) return { ok: false, detail: `Protected text on page ${i + 1} differs.` };
  return { ok: true, detail: "Page count, page sizes and all page text are identical to the master." };
}
