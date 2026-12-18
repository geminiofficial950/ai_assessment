import { describe, expect, it } from "vitest";
import { MAX_SIGNATURE_BYTES, pngFromDataUrl } from "@/lib/signature-image";

// A real 1x1 PNG.
const PNG_1PX = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

describe("drawn signature validation", () => {
  it("accepts a genuine PNG data URL", () => {
    const bytes = pngFromDataUrl(`data:image/png;base64,${PNG_1PX}`);
    expect(bytes).not.toBeNull();
    expect(Array.from(bytes!.slice(1, 4))).toEqual([0x50, 0x4e, 0x47]);
  });

  it("rejects missing, non-PNG, disguised and oversized values", () => {
    expect(pngFromDataUrl(undefined)).toBeNull();
    expect(pngFromDataUrl("")).toBeNull();
    expect(pngFromDataUrl(`data:image/jpeg;base64,${PNG_1PX}`)).toBeNull();
    expect(pngFromDataUrl("data:image/png;base64,not base64!")).toBeNull();
    // Correct prefix, but the bytes are not a PNG (e.g. HTML or script).
    const html = Buffer.from("<html><script>alert(1)</script></html>".repeat(4)).toString("base64");
    expect(pngFromDataUrl(`data:image/png;base64,${html}`)).toBeNull();
    const huge = Buffer.alloc(MAX_SIGNATURE_BYTES + 10, 1);
    huge.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    expect(pngFromDataUrl(`data:image/png;base64,${huge.toString("base64")}`)).toBeNull();
  });
});
