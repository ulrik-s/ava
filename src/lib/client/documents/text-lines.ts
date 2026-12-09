/**
 * Radbrytningen för `<text>` med delar i olika teckensnitt (ADR 0042, #2408):
 * fet och kursiv text på samma rad som vanlig. Orden fogas ihop med ett
 * mellanslag och mäts i sina egna teckensnitt; `\n` (`<br/>`) bryter raden.
 * En text i ett enda teckensnitt bryts exakt som `PdfWriter.wrap`.
 */

import type { FontKey } from "@/lib/client/kostnadsrakning/pdf-writer";

/** En bit text i ett teckensnitt, understruken eller inte. */
export interface TextPiece {
  text: string;
  font: FontKey;
  underline: boolean;
}

/** Textens bredd i ett teckensnitt (pt). */
export type Measure = (text: string, font: FontKey) => number;

/** Slå ihop intilliggande bitar med samma teckensnitt och understrykning. */
export function mergePieces(pieces: readonly TextPiece[]): TextPiece[] {
  const out: TextPiece[] = [];
  for (const piece of pieces) {
    const last = out.at(-1);
    if (last?.font === piece.font && last.underline === piece.underline) last.text += piece.text;
    else if (piece.text !== "") out.push({ ...piece });
  }
  return out;
}

/** Bitarna grupperade per teckensnitt — en ritad textsträng per grupp. */
export function fontRuns(pieces: readonly TextPiece[]): TextPiece[] {
  return mergePieces(pieces.map((p) => ({ ...p, underline: false })));
}

/** Radens bredd: varje teckensnittsgrupp mätt för sig. */
export function lineWidth(line: readonly TextPiece[], measure: Measure): number {
  return fontRuns(line).reduce((sum, run) => sum + measure(run.text, run.font), 0);
}

/** Ett ord (bitar utan mellanslag mellan sig) och mellanslaget före det. */
interface Word {
  space: TextPiece | undefined;
  pieces: TextPiece[];
}

/** Ett stycke (text utan `\n`) som ord; mellanslaget före ett ord bär sin egen markering. */
function wordsOf(pieces: readonly TextPiece[]): Word[] {
  const words: Word[] = [];
  let space: TextPiece | undefined;
  let current: Word | undefined;
  for (const piece of pieces) {
    for (const part of piece.text.split(/( +)/)) {
      if (part === "") continue;
      if (part.startsWith(" ")) {
        space = { ...piece, text: " " };
        current = undefined;
      } else if (current) current.pieces.push({ ...piece, text: part });
      else {
        current = { space, pieces: [{ ...piece, text: part }] };
        words.push(current);
      }
    }
  }
  return words;
}

/** Bryt ett stycke inom `maxWidth`. Minst en rad, också för tom text. */
function wrapParagraph(pieces: readonly TextPiece[], measure: Measure, maxWidth: number): TextPiece[][] {
  const lines: TextPiece[][] = [];
  let line: TextPiece[] = [];
  for (const word of wordsOf(pieces)) {
    const next = line.length > 0 && word.space ? [...line, word.space, ...word.pieces] : [...line, ...word.pieces];
    if (line.length > 0 && lineWidth(next, measure) > maxWidth) {
      lines.push(line);
      line = word.pieces;
    } else line = next;
  }
  return [...lines, line].map(mergePieces);
}

/** Dela bitarna vid `\n` i stycken. */
function paragraphsOf(pieces: readonly TextPiece[]): TextPiece[][] {
  const paragraphs: TextPiece[][] = [[]];
  for (const piece of pieces) {
    piece.text.split("\n").forEach((text, i) => {
      if (i > 0) paragraphs.push([]);
      paragraphs.at(-1)?.push({ ...piece, text });
    });
  }
  return paragraphs;
}

/** Radbryt texten inom `maxWidth`: varje rad som bitar (sammanslagna). */
export function wrapPieces(pieces: readonly TextPiece[], measure: Measure, maxWidth: number): TextPiece[][] {
  return paragraphsOf(pieces).flatMap((p) => wrapParagraph(p, measure, maxWidth));
}
