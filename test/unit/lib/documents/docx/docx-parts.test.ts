/**
 * Byggstenarna i Word-skrivaren (#2406): bildernas mått ur PNG- och
 * JPEG-huvudet, enheterna, XML-texten, binära ZIP-poster och hur långt under
 * ramens överkant första baslinjen hamnar.
 */
import { describe, it, expect } from "vitest-compat";
import { firstAscent } from "@/lib/shared/documents/docx/flow";
import { imagePixelSize } from "@/lib/shared/documents/docx/image-size";
import { borderSize, emu, halfPoints, hexColor, twips } from "@/lib/shared/documents/docx/units";
import { xmlText } from "@/lib/shared/documents/docx/xml";
import { crc32, zipStore } from "@/lib/shared/documents/docx/zip";
import { buildLayout } from "@/lib/shared/documents/layout-build";
import { decodeOrgImage } from "@/lib/shared/org-image";
import { readZip } from "../../../../helpers/docx-zip";
import { TINY_JPEG, TINY_PNG_BYTES } from "../../../../helpers/tiny-images";

/** Ett PNG-huvud (signatur + IHDR) med måtten `w` × `h`. */
function pngHeader(w: number, h: number): Uint8Array {
  const out = new Uint8Array(24);
  out.set([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 0x49, 0x48, 0x44, 0x52]);
  new DataView(out.buffer).setUint32(16, w);
  new DataView(out.buffer).setUint32(20, h);
  return out;
}

/** En JPEG med segmenten `segments` (markör + innehåll) efter SOI. */
function jpeg(...segments: number[][]): Uint8Array {
  return Uint8Array.from([0xff, 0xd8, ...segments.flat()]);
}

/** SOF-segmentet (markör `marker`) med höjd och bredd. */
const sof = (marker: number, h: number, w: number): number[] => [0xff, marker, 0, 11, 8, h >> 8, h & 255, w >> 8, w & 255, 1, 1, 0x11, 0];

describe("imagePixelSize", () => {
  it("PNG: bredd och höjd ur IHDR", () => {
    expect(imagePixelSize("image/png", TINY_PNG_BYTES)).toEqual({ width: 1, height: 1 });
    expect(imagePixelSize("image/png", pngHeader(300, 120))).toEqual({ width: 300, height: 120 });
  });

  it("PNG utan signatur, eller med en sida 0, ger inget mått", () => {
    expect(imagePixelSize("image/png", new Uint8Array(24))).toBeUndefined();
    expect(imagePixelSize("image/png", pngHeader(0, 10))).toBeUndefined();
  });

  it("JPEG: måtten ur SOF, efter APP- och DHT-segment och fristående markörer", () => {
    expect(imagePixelSize("image/jpeg", decodeOrgImage(TINY_JPEG).bytes)).toEqual({ width: 1, height: 1 });
    const app0 = [0xff, 0xe0, 0, 4, 0, 0];
    const dht = [0xff, 0xc4, 0, 2];
    const rst = [0xff, 0xd0];
    expect(imagePixelSize("image/jpeg", jpeg(app0, dht, rst, sof(0xc2, 480, 640)))).toEqual({ width: 640, height: 480 });
  });

  it("JPEG utan SOI, med trasiga segment eller utan SOF ger inget mått", () => {
    expect(imagePixelSize("image/jpeg", Uint8Array.from([0, 0, 0xff, 0xc0]))).toBeUndefined();
    expect(imagePixelSize("image/jpeg", jpeg([0x00, 0xc0, 0, 0, 0, 0, 0, 0, 0, 0]))).toBeUndefined();
    expect(imagePixelSize("image/jpeg", jpeg([0xff, 0xe0, 0, 2]))).toBeUndefined();
    expect(imagePixelSize("image/jpeg", jpeg([0xff, 0xc8, 0, 2], [0xff, 0xcc, 0, 2], sof(0xc0, 2, 3)))).toEqual({ width: 3, height: 2 });
  });
});

describe("enheterna", () => {
  it("twips, halva punkter, EMU och linjetjocklek", () => {
    expect([twips(12.34), halfPoints(10.5), emu(2), borderSize(0.75)]).toEqual([247, 21, 25_400, 6]);
  });

  it("färg som hex, andelar utanför 0–1 kläms", () => {
    expect(hexColor([1, 0.5, 0])).toBe("FF8000");
    expect(hexColor([2, -1, 0.2])).toBe("FF0033");
  });
});

describe("xmlText", () => {
  it("escapar och tar bort styrtecken men behåller tab, radbrytning och Unicode", () => {
    expect(xmlText("a\u0000\u0008\u000B\u001Fb\t\n\r<–✓>")).toBe("ab\t\n\r&lt;–✓&gt;");
  });
});

describe("zipStore — binära poster", () => {
  it("bytes lagras som de är, med rätt CRC i huvudet", () => {
    const bytes = Uint8Array.from([0, 255, 1, 254]);
    const zip = zipStore([{ name: "word/media/image1.png", content: bytes }, { name: "a.xml", content: "<a/>" }]);
    expect(Array.from(readZip(zip).get("word/media/image1.png") ?? [])).toEqual([0, 255, 1, 254]);
    expect(new DataView(zip.buffer).getUint32(14, true)).toBe(crc32(bytes));
    expect(new TextDecoder().decode(readZip(zip).get("a.xml"))).toBe("<a/>");
  });
});

describe("firstAscent", () => {
  const body = (markup: string) => buildLayout(`<document width="600" height="800" margin="50">${markup}</document>`).body;

  it("första texten efter spacer och block: leading − 0,2 × storleken", () => {
    expect(firstAscent(body(`<spacer height="5"/><block x="0" top="0" width="10"><text>X</text></block><text size="10" leading="14">A</text>`))).toBe(12);
  });

  it("en tabell först: dess första rad", () => {
    expect(firstAscent(body(`<table size="10"><col width="*"/><thead><row leading="20"><cell>R</cell></row></thead><row><cell>a</cell></row></table>`))).toBe(18);
    expect(firstAscent(body(`<table size="10"><col width="*"/><row leading="15"><cell>a</cell></row></table>`))).toBe(13);
  });

  it("annat först (linje, bild), en tom tabell eller inget alls: 0", () => {
    expect(firstAscent(body(`<rule/><text>A</text>`))).toBe(0);
    expect(firstAscent(body(`<table><col width="*"/></table>`))).toBe(0);
    expect(firstAscent([])).toBe(0);
  });
});
