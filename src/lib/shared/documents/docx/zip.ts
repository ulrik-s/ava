/**
 * Okomprimerad ZIP (metod 0) med CRC-32 — behållaren för en .docx (#970,
 * flyttad ur seedens skrivare i #2406). Word bryr sig inte om att posterna är
 * okomprimerade, och skrivaren blir beroendefri: ingen zlib, bara CRC-32 och
 * rätt headers. Posternas tid är fast, så samma innehåll ger samma bytes.
 */

/** Fast tidsstämpel i ZIP-posterna → byte-stabil utdata mellan körningar. */
const DOS_TIME = 0; // 00:00:00
const DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1; // 2026-01-01

const enc = new TextEncoder();

// ── CRC-32 ────────────────────────────────────────────────────────────────
const CRC_TABLE = ((): Uint32Array => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[i] = c >>> 0;
  }
  return table;
})();

/** CRC-32 (ZIP/PNG-varianten) av `bytes`. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (const b of bytes) crc = (CRC_TABLE[(crc ^ b) & 0xff] ?? 0) ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

// ── ZIP (store-only) ──────────────────────────────────────────────────────

/** En post i paketet: text (skrivs som UTF-8) eller binärt innehåll (t.ex. en bild). */
export interface ZipFile {
  name: string;
  content: string | Uint8Array;
}

interface ZipEntry { name: string; bytes: Uint8Array; crc: number; offset: number }

/** Little-endian-skrivare — ZIP-formatet är LE genomgående. */
function le(values: ReadonlyArray<[bytes: 2 | 4, value: number]>): Uint8Array {
  const size = values.reduce((s, [n]) => s + n, 0);
  const out = new Uint8Array(size);
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [n, v] of values) {
    if (n === 2) view.setUint16(at, v, true);
    else view.setUint32(at, v >>> 0, true);
    at += n;
  }
  return out;
}

function localHeader(name: Uint8Array, crc: number, size: number): Uint8Array {
  return concat([
    le([[4, 0x04034b50], [2, 20], [2, 0x0800], [2, 0], [2, DOS_TIME], [2, DOS_DATE],
      [4, crc], [4, size], [4, size], [2, name.length], [2, 0]]),
    name,
  ]);
}

function centralHeader(e: ZipEntry, name: Uint8Array): Uint8Array {
  return concat([
    le([[4, 0x02014b50], [2, 20], [2, 20], [2, 0x0800], [2, 0], [2, DOS_TIME], [2, DOS_DATE],
      [4, e.crc], [4, e.bytes.length], [4, e.bytes.length],
      [2, name.length], [2, 0], [2, 0], [2, 0], [2, 0], [4, 0], [4, e.offset]]),
    name,
  ]);
}

function concat(parts: ReadonlyArray<Uint8Array>): Uint8Array {
  const out = new Uint8Array(parts.reduce((s, p) => s + p.length, 0));
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
}

/**
 * Bygg en okomprimerad ZIP. Flaggan `0x0800` markerar UTF-8-namn — våra namn är
 * rena ASCII, men flaggan är gratis och gör formatet entydigt.
 */
export function zipStore(files: readonly ZipFile[]): Uint8Array {
  const local: Uint8Array[] = [];
  const entries: ZipEntry[] = [];
  let offset = 0;
  for (const f of files) {
    const bytes = typeof f.content === "string" ? enc.encode(f.content) : f.content;
    const name = enc.encode(f.name);
    const crc = crc32(bytes);
    const header = localHeader(name, crc, bytes.length);
    local.push(header, bytes);
    entries.push({ name: f.name, bytes, crc, offset });
    offset += header.length + bytes.length;
  }
  const central = entries.map((e) => centralHeader(e, enc.encode(e.name)));
  const centralSize = central.reduce((s, c) => s + c.length, 0);
  const eocd = le([[4, 0x06054b50], [2, 0], [2, 0], [2, entries.length], [2, entries.length],
    [4, centralSize], [4, offset], [2, 0]]);
  return concat([...local, ...central, eocd]);
}
