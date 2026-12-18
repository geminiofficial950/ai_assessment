// Streamed responses. Vercel limits a function's response to 4.5 MB unless it is streamed, so
// documents, ZIP exports and the workspace JSON are sent in 1 MB pieces.
if (typeof window !== "undefined") throw new Error("server only");

const PIECE = 1024 * 1024;

function piecewise(bytes: Uint8Array) {
  let at = 0;
  return new ReadableStream<Uint8Array>({
    pull(controller) {
      if (at >= bytes.length) return controller.close();
      controller.enqueue(bytes.subarray(at, Math.min(at + PIECE, bytes.length)));
      at += PIECE;
    },
  });
}

export function streamBytes(bytes: Uint8Array, headers: Record<string, string>) {
  return new Response(piecewise(bytes), { headers: { ...headers, "Content-Length": String(bytes.length) } });
}

export function streamJson(body: unknown, init: { status?: number } = {}) {
  const bytes = new TextEncoder().encode(JSON.stringify(body));
  return new Response(piecewise(bytes), { status: init.status ?? 200, headers: { "Content-Type": "application/json; charset=utf-8" } });
}
