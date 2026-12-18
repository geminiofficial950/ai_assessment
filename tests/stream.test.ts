import { describe, expect, it } from "vitest";
import { streamBytes, streamJson } from "@/lib/server/stream";

describe("streamed responses (Vercel only allows responses over 4.5 MB when streamed)", () => {
  it("streams large bytes in pieces and delivers all of them", async () => {
    const big = new Uint8Array(6 * 1024 * 1024 + 7).map((_, i) => i % 256);
    const res = streamBytes(big, { "Content-Type": "application/zip" });
    expect(res.body).toBeInstanceOf(ReadableStream);
    expect(res.headers.get("Content-Length")).toBe(String(big.length));
    const reader = res.body!.getReader();
    let pieces = 0, total = 0;
    for (let r = await reader.read(); !r.done; r = await reader.read()) { pieces++; total += r.value.length; }
    expect(pieces).toBe(7);
    expect(total).toBe(big.length);
  });
  it("streams JSON with the right status and type", async () => {
    const res = streamJson({ ok: true, n: 1 }, { status: 201 });
    expect(res.status).toBe(201);
    expect(res.headers.get("Content-Type")).toMatch(/application\/json/);
    expect(await res.json()).toEqual({ ok: true, n: 1 });
  });
});
