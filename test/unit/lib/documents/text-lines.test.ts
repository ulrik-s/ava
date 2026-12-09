/**
 * Radbrytningen med flera teckensnitt (#2408): orden mäts i sina egna
 * teckensnitt, mellanslaget före ett ord bär sin egen markering, och `\n`
 * bryter raden.
 */
import { describe, it, expect } from "vitest-compat";
import { fontRuns, lineWidth, mergePieces, wrapPieces, type Measure, type TextPiece } from "@/lib/client/documents/text-lines";

/** 1 pt per tecken i vanlig stil, 2 pt i fet. */
const measure: Measure = (text, font) => text.length * (font === "bold" ? 2 : 1);
const piece = (text: string, font: TextPiece["font"] = "regular", underline = false): TextPiece => ({ text, font, underline });
const texts = (lines: TextPiece[][]): string[] => lines.map((l) => l.map((p) => p.text).join(""));

describe("wrapPieces", () => {
  it("bryter på mellanslag när raden blir för bred, mätt per teckensnitt", () => {
    // "aa " = 3, "bb" fet = 4 → 7 ryms i 7; " cc" gör 10.
    const lines = wrapPieces([piece("aa "), piece("bb", "bold"), piece(" cc")], measure, 7);
    expect(texts(lines)).toEqual(["aa bb", "cc"]);
    expect(lines[0]).toEqual([piece("aa "), piece("bb", "bold")]);
  });

  it("ett ord över två delar utan mellanslag hålls ihop", () => {
    expect(texts(wrapPieces([piece("x "), piece("fet", "bold"), piece("text")], measure, 4))).toEqual(["x", "fettext"]);
  });

  it("\\n bryter raden; tom rad och tom text ger en rad", () => {
    expect(texts(wrapPieces([piece("a\n\nb")], measure, 100))).toEqual(["a", "", "b"]);
    expect(wrapPieces([piece("")], measure, 100)).toEqual([[]]);
  });

  it("mellanslaget före ett ord har sin egen understrykning", () => {
    const [line] = wrapPieces([piece("a"), piece(" b", "regular", true)], measure, 100);
    expect(line).toEqual([piece("a"), piece(" b", "regular", true)]);
  });
});

describe("mergePieces, fontRuns och lineWidth", () => {
  it("slår ihop samma teckensnitt och understrykning, hoppar över tomma", () => {
    expect(mergePieces([piece("a"), piece(""), piece("b"), piece("c", "regular", true)])).toEqual([piece("ab"), piece("c", "regular", true)]);
  });

  it("grupperar per teckensnitt oavsett understrykning och summerar bredden", () => {
    const line = [piece("a"), piece("b", "regular", true), piece("cc", "bold")];
    expect(fontRuns(line)).toEqual([piece("ab"), piece("cc", "bold")]);
    expect(lineWidth(line, measure)).toBe(6);
  });
});
