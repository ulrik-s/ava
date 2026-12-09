/**
 * Läs en okomprimerad ZIP (som motorns .docx, #2406) post för post — bara det
 * testerna behöver: namn och innehåll ur de lokala filhuvudena, ingen inflate.
 */

/** Posterna i ordning: namn → innehåll. */
export function readZip(bytes: Uint8Array): Map<string, Uint8Array> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const files = new Map<string, Uint8Array>();
  let at = 0;
  while (at + 30 <= bytes.length && view.getUint32(at, true) === 0x04034b50) {
    const size = view.getUint32(at + 18, true);
    const nameLength = view.getUint16(at + 26, true);
    const start = at + 30 + nameLength + view.getUint16(at + 28, true);
    files.set(new TextDecoder().decode(bytes.subarray(at + 30, at + 30 + nameLength)), bytes.subarray(start, start + size));
    at = start + size;
  }
  return files;
}

/** En textpost ur paketet; saknas den kastas ett fel. */
export function zipText(bytes: Uint8Array, name: string): string {
  const file = readZip(bytes).get(name);
  if (!file) throw new Error(`${name} saknas i paketet`);
  return new TextDecoder().decode(file);
}
