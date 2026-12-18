// Rendered comparison (spec 06): render master and filled copy to PDF and compare the layout.
// Uses a Gotenberg (LibreOffice) service at RENDER_SERVICE_URL.
import { PDFDocument } from "pdf-lib";

async function toPdf(base: string, bytes: Uint8Array, name: string) {
  const form = new FormData();
  form.append("files", new Blob([bytes.slice().buffer]), name);
  const res = await fetch(`${base.replace(/\/$/, "")}/forms/libreoffice/convert`, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
  if (!res.ok) throw new Error(`Render service error ${res.status}`);
  return PDFDocument.load(new Uint8Array(await res.arrayBuffer()));
}

export async function renderedCompare(master: Uint8Array, filled: Uint8Array): Promise<{ ok: boolean; detail: string }> {
  const base = process.env.RENDER_SERVICE_URL;
  if (!base) return { ok: true, detail: "Rendered comparison not run: RENDER_SERVICE_URL is not set." };
  try {
    const [a, b] = await Promise.all([toPdf(base, master, "master.docx"), toPdf(base, filled, "copy.docx")]);
    if (a.getPageCount() !== b.getPageCount()) return { ok: false, detail: `Rendered page count changed (${a.getPageCount()} to ${b.getPageCount()}). Layout cannot be preserved.` };
    for (let i = 0; i < a.getPageCount(); i++) {
      const sa = a.getPage(i).getSize(), sb = b.getPage(i).getSize();
      if (Math.round(sa.width) !== Math.round(sb.width) || Math.round(sa.height) !== Math.round(sb.height)) return { ok: false, detail: `Rendered page ${i + 1} size changed.` };
    }
    return { ok: true, detail: `Rendered comparison: ${a.getPageCount()} pages, same pagination and page sizes as the master.` };
  } catch (e) {
    return { ok: false, detail: `Rendered comparison failed: ${(e as Error).message}` };
  }
}
