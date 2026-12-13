/** Byte helpers shared by the protocol code. */

export function hex(data: Uint8Array, sep = ""): string {
  return Array.from(data, (b) => b.toString(16).padStart(2, "0")).join(sep);
}

export function fromHex(s: string): Uint8Array {
  const t = s.replace(/\s+/g, "");
  if (t.length % 2) throw new Error("odd hex length");
  const out = new Uint8Array(t.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(t.slice(2 * i, 2 * i + 2), 16);
  return out;
}

export function concat(...parts: Uint8Array[]): Uint8Array {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function equal(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((v, i) => v === b[i]);
}

export function startsWith(data: Uint8Array, prefix: Uint8Array): boolean {
  return data.length >= prefix.length && prefix.every((v, i) => data[i] === v);
}

/** Big-endian 16-bit word [index] of a register payload. */
export function word(data: Uint8Array, index: number): number {
  return (data[2 * index] << 8) | data[2 * index + 1];
}
