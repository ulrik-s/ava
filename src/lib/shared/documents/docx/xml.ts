/**
 * XML-hjälpen för OOXML-skrivaren (#970, #2406): escapning, filhuvudet och
 * WordprocessingML:s namnrymder.
 */

/** XML-deklarationen överst i varje del. */
export const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';

/** Escapa text för XML. `&` först — annars dubbelescapas de andra. */
export function escapeXml(s: string): string {
  return s
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

/** Styrtecken som XML 1.0 inte tillåter (allt under 0x20 utom tab, LF och CR). */
const XML_FORBIDDEN = /[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g;

/** Text ur ett dokument som XML: tecken XML inte tillåter tas bort, resten escapas (full Unicode). */
export function xmlText(s: string): string {
  return escapeXml(s.replace(XML_FORBIDDEN, ""));
}

/** Namnrymderna dokumentet, sidhuvudet och sidfoten deklarerar (text, relationer, bilder). */
export const WORD_NAMESPACES = [
  'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"',
  'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"',
  'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"',
  'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"',
  'xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"',
].join(" ");
