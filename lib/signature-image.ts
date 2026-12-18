// Validates a hand-drawn signature sent from the signature pad as a PNG data URL.
// Returns the PNG bytes, or null if the value is not a genuine, reasonably sized PNG.

const PREFIX = "data:image/png;base64,";
const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
/** A drawn signature is a few KB to a few tens of KB; anything bigger is not a pad drawing. */
export const MAX_SIGNATURE_BYTES = 300 * 1024;

export function pngFromDataUrl(value: unknown): Uint8Array | null {
  if (typeof value !== "string" || !value.startsWith(PREFIX)) return null;
  const b64 = value.slice(PREFIX.length);
  if (!b64 || b64.length > Math.ceil((MAX_SIGNATURE_BYTES * 4) / 3) + 4 || !/^[A-Za-z0-9+/]+={0,2}$/.test(b64)) return null;
  const bytes = new Uint8Array(Buffer.from(b64, "base64"));
  if (bytes.length < 64 || bytes.length > MAX_SIGNATURE_BYTES) return null;
  return PNG_MAGIC.every((b, i) => bytes[i] === b) ? bytes : null;
}
