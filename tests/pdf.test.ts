import { PDFDocument, StandardFonts } from "pdf-lib";
import { describe, expect, it } from "vitest";
import { sha256Bytes } from "@/lib/crypto";
import { comparePdf, fillPdf, scanPdf } from "@/lib/server/pdfdoc";

async function fillableMaster() {
  const doc = await PDFDocument.create();
  const page = doc.addPage([595, 842]);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  page.drawText("Fictional test master | Q1. Describe how you report a change.", { x: 50, y: 780, size: 11, font });
  const form = doc.getForm();
  form.createTextField("Student name").addToPage(page, { x: 50, y: 720, width: 300, height: 20 });
  const q = form.createTextField("Q1 answer");
  q.setMaxLength(200);
  q.addToPage(page, { x: 50, y: 600, width: 495, height: 100 });
  return new Uint8Array(await doc.save());
}

describe("PDF masters (spec 06)", () => {
  it("scans form fields, fills only them and keeps page structure and text", async () => {
    const master = await fillableMaster();
    const scan = await scanPdf(master);
    expect(scan.unsupported).toBeUndefined();
    expect(scan.fields.map((f) => [f.anchor.name, f.role, f.maxChars])).toEqual([["Student name", "identity", 0], ["Q1 answer", "answer", 200]]);
    const before = sha256Bytes(master);
    const filled = await fillPdf(master, scan.fields, { F01: "Casey Sample", F02: "I tell my supervisor straight away." });
    expect(sha256Bytes(master)).toBe(before);
    expect((await comparePdf(master, filled)).ok).toBe(true);
    const reread = await PDFDocument.load(filled);
    expect(reread.getForm().getTextField("Q1 answer").getText()).toBe("I tell my supervisor straight away.");
  });

  it("flags non-fillable PDFs as unsupported", async () => {
    const doc = await PDFDocument.create();
    doc.addPage().drawText("No form fields");
    expect((await scanPdf(new Uint8Array(await doc.save()))).unsupported).toMatch(/Non-fillable PDF/);
  });
});
