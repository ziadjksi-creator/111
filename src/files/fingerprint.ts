/** Book identity = SHA-256(first 64KB + "|" + file size). Survives rename/move. */
export const HEAD_BYTES = 64 * 1024;

export function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function computeFingerprint(head: Uint8Array, sizeBytes: number): Promise<string> {
  const suffix = new TextEncoder().encode(`|${sizeBytes}`);
  const buf = new Uint8Array(head.length + suffix.length);
  buf.set(head, 0);
  buf.set(suffix, head.length);
  const digest = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}
