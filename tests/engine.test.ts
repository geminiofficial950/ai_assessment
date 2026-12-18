import { describe, expect, it } from "vitest";
import { compareDocx, docxPages, fillDocx, scanDocx } from "@/lib/server/docx";
import { readZip } from "@/lib/server/zipread";
import { buildZip, safePath } from "@/lib/zip";
import { sha256Bytes } from "@/lib/crypto";
import { extractFromLines, mergeExtractions, textToLines } from "@/lib/extract";
import { richMaster, sampleMaster } from "./docx-fixture";

describe("DOCX master scan (spec 06, 11)", () => {
  const master = sampleMaster();
  const scan = scanDocx(master);

  it("maps content controls to identity, answer and declaration fields", () => {
    expect(scan.unsupported).toBeUndefined();
    expect(scan.fields.map((f) => [f.anchor.name, f.role, f.identityKey ?? ""])).toEqual([
      ["Student name", "identity", "name"], ["Student ID", "identity", "code"],
      ["Q1", "answer", ""], ["Q2", "answer", ""], ["Q3", "answer", ""], ["Declaration", "declaration", ""],
    ]);
  });

  it("labels answer fields with the original question text", () => {
    expect(scan.fields[2].label).toMatch(/^Q1\. Explain how a person-centred approach/);
  });

  it("registers referenced attachments as dependencies", () => {
    expect(scan.dependencies.map((d) => d.document)).toEqual(["individualised support plan"]);
    expect(scan.dependencies[0].question).toBe("F05");
  });

  it("flags a document without fillable fields as unsupported", () => {
    const files = readZip(master).map((f) => (f.name === "word/document.xml" ? { path: f.name, data: new TextEncoder().encode('<w:document xmlns:w="x"><w:body><w:p><w:r><w:t>No fields</w:t></w:r></w:p></w:body></w:document>') } : { path: f.name, data: f.data }));
    expect(scanDocx(buildZip(files)).unsupported).toMatch(/No content controls/);
  });
});

describe("DOCX fill and structural comparison (spec 06)", () => {
  const master = sampleMaster();
  const fields = scanDocx(master).fields.map((f) => ({ ...f, maxChars: 900 }));
  const values = { F01: "Casey Sample", F02: "STU001", F03: "I follow the person's goals.\nI check the plan.", F04: "I ask the person.", F05: "I respect the choice & report it <promptly>.", F06: "" };

  it("never changes the master bytes and keeps every other package part identical", () => {
    const before = sha256Bytes(master);
    const filled = fillDocx(master, fields, values);
    expect(sha256Bytes(master)).toBe(before);
    expect(compareDocx(master, filled, fields)).toEqual({ ok: true, detail: expect.stringContaining("identical") });
  });

  it("writes only mapped fields, keeps field styling and removes placeholder styling", () => {
    const xml = new TextDecoder().decode(readZip(fillDocx(master, fields, values)).find((f) => f.name === "word/document.xml")!.data);
    expect(xml).toContain("I respect the choice &amp; report it &lt;promptly&gt;.");
    expect(xml).toContain('<w:pStyle w:val="Answer"/>');
    expect(xml).toContain("<w:b/>");
    expect(xml).not.toContain("PlaceholderText");
    const pages = docxPages(fillDocx(master, fields, values), fields);
    expect(pages.filter((p) => p.fieldId === "F03").map((p) => p.text)).toEqual(["I follow the person's goals.", "I check the plan."]);
    expect(Math.max(...pages.map((p) => p.page))).toBe(2);
  });

  it("detects any change to protected content", () => {
    const filled = fillDocx(master, fields, values);
    const tampered = buildZip(readZip(filled).map((f) => ({ path: f.name, data: f.name === "word/document.xml" ? new TextEncoder().encode(new TextDecoder().decode(f.data).replace("Q1. Explain", "Q1. Describe")) : f.data })));
    expect(compareDocx(master, tampered, fields).ok).toBe(false);
    const styled = buildZip(readZip(filled).map((f) => ({ path: f.name, data: f.name === "word/styles.xml" ? new TextEncoder().encode("<changed/>") : f.data })));
    expect(compareDocx(master, styled, fields)).toEqual({ ok: false, detail: "Protected part changed: word/styles.xml." });
  });
});

describe("Tables, images and numbering stay intact (spec 06)", () => {
  it("fills an answer inside a table cell without changing the table, image or numbering", () => {
    const master = richMaster();
    const fields = scanDocx(master).fields.map((f) => ({ ...f, maxChars: 500 }));
    expect(fields.map((f) => f.anchor.name)).toEqual(["Q1"]);
    const filled = fillDocx(master, fields, { F01: "I tell my supervisor and record it." });
    expect(compareDocx(master, filled, fields).ok).toBe(true);
    const a = readZip(master), b = readZip(filled);
    for (const part of ["word/media/logo.png", "word/numbering.xml", "word/_rels/document.xml.rels"])
      expect(sha256Bytes(b.find((f) => f.name === part)!.data)).toBe(sha256Bytes(a.find((f) => f.name === part)!.data));
    const xml = new TextDecoder().decode(b.find((f) => f.name === "word/document.xml")!.data);
    expect(xml).toContain('<w:tblBorders><w:top w:val="single" w:sz="8"/>');
    expect(xml).toContain('<a:blip r:embed="rId9"/>');
    expect((xml.match(/<w:numId w:val="1"\/>/g) ?? []).length).toBe(2);
    expect(xml).toMatch(/<w:tc><w:sdt>[\s\S]*I tell my supervisor and record it\.[\s\S]*<\/w:sdt><\/w:tc>/);
  });
});

describe("Source extraction (spec 02)", () => {
  it("keeps page provenance and reports conflicts and missing values", () => {
    const enrol = extractFromLines(textToLines("Full name: Casey Sample\n--- page 2 ---\nDate of birth: 14/03/1998"), "d1", "enrolment.txt");
    const ptr = extractFromLines([{ page: 1, text: "Date of birth" }, { page: 1, text: "14/03/1999" }, { page: 3, text: "Highest education: Year 12" }], "d2", "ptr.docx");
    const merged = mergeExtractions(enrol, ptr);
    const dob = merged.find((f) => f.key === "dob")!;
    expect(dob.source).toEqual({ docId: "d1", docName: "enrolment.txt", page: 2 });
    expect(dob.conflict).toEqual({ value: "14/03/1999", source: { docId: "d2", docName: "ptr.docx", page: 1 } });
    expect(merged.find((f) => f.key === "education")!.source).toMatchObject({ page: 3 });
    expect(merged.find((f) => f.key === "employment")!.missing).toBe(true);
  });
});

describe("Safe export paths (spec 09)", () => {
  it("prevents path traversal", () => {
    expect(safePath("STU001", "../../etc/passwd")).toBe("STU001/etc/passwd");
    expect(safePath("STU001", "..\\..\\x")).not.toContain("..");
  });
});
