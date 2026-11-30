/**
 * Testhjälp: ritoperationer som jämförs med tolerans (#2315). `pdfDrawingOps`
 * ger en rad per `q … Q`; här blir varje rad en post med en exakt del
 * (sort, teckensnitt, storlek, färg, text) och mått (position, bredd,
 * tjocklek) som får skilja högst `tolerance` punkter. Ordningen på sidan
 * spelar ingen roll: två renderare som ritar samma sak i olika ordning ger
 * samma poster.
 *
 * Texten jämförs utan avslutande blanktecken och med hårt mellanslag som
 * vanligt mellanslag (de ritas lika breda).
 *
 * Posternas läsbara form (golden-filerna), en rad per ritoperation:
 *   text|Times-Bold 12|0 0 0|KOSTNADSRÄKNING|72 630.89
 *   rule|0 0 0|2.2 72 533 415.39          (tjocklek x1 x2 y)
 *   image|250.14 708.89 95 95             (x y bredd höjd)
 */

import { z } from "zod";
import { parseJsonWith } from "@/lib/shared/parse-json";
import { pdfDrawingOps } from "./pdf-text";

/** En ritoperation: det som ska vara exakt lika, och måtten. */
export interface GoldenOp {
  key: string;
  numbers: number[];
}

const NUM = String.raw`(-?[\d.]+)`;
const TEXT_OP = new RegExp(String.raw`^q BT ${NUM} ${NUM} ${NUM} rg /(\S+) ${NUM} Tf .*? 1 0 0 1 ${NUM} ${NUM} Tm (".*") Tj`);
const RULE_OP = new RegExp(String.raw`^q ${NUM} ${NUM} ${NUM} RG ${NUM} w \[\] 0 d ${NUM} ${NUM} m .*? ${NUM} ${NUM} l S Q$`);
const IMAGE_OP = new RegExp(String.raw`^q 1 0 0 1 ${NUM} ${NUM} cm 1 0 0 1 0 0 cm ${NUM} 0 0 ${NUM} 0 0 cm`);

const round = (n: number): number => Math.round(n * 1000) / 1000;
const nums = (parts: ReadonlyArray<string | undefined>): number[] => parts.map((p) => round(Number(p)));

function parseText(m: RegExpMatchArray): string {
  const [, r, g, b, font, size, x, y, raw] = m;
  // Hårt mellanslag som vanligt: samma bredd, och motorn skriver vanligt (som fakturan).
  const text = parseJsonWith(z.string(), raw ?? '""').replace(/\u00A0/g, " ").trimEnd();
  return `text|${font ?? ""} ${Number(size)}|${nums([r, g, b]).join(" ")}|${text}|${nums([x, y]).join(" ")}`;
}

function parseRule(m: RegExpMatchArray): string {
  const [, r, g, b, thickness, x1, y, x2] = m;
  return `rule|${nums([r, g, b]).join(" ")}|${nums([thickness, x1, x2, y]).join(" ")}`;
}

/** En normaliserad ritoperation i läsbar form; okända operationer står kvar som de är. */
function readable(op: string): string {
  const text = TEXT_OP.exec(op);
  if (text) return parseText(text);
  const rule = RULE_OP.exec(op);
  if (rule) return parseRule(rule);
  const image = IMAGE_OP.exec(op);
  return image ? `image|${nums(image.slice(1, 5)).join(" ")}` : op;
}

/** Varje sidas ritoperationer i läsbar form, sorterade. */
export async function goldenPages(bytes: Uint8Array): Promise<string[][]> {
  return (await pdfDrawingOps(bytes)).map((ops) => ops.map(readable).sort());
}

/** Den läsbara raden som post: sista fältet är måtten. */
function parseLine(line: string): GoldenOp {
  const at = line.lastIndexOf("|");
  return { key: line.slice(0, at), numbers: line.slice(at + 1).split(" ").map(Number) };
}

function matches(a: GoldenOp, b: GoldenOp, tolerance: number): boolean {
  return a.key === b.key && a.numbers.length === b.numbers.length && a.numbers.every((n, i) => Math.abs(n - (b.numbers[i] ?? Number.NaN)) <= tolerance);
}

/** Det som skiljer en sida: poster som bara finns i den ena. */
export interface PageDiff {
  missing: string[];
  extra: string[];
}

/** Jämför en sida: varje väntad post ska ha en egen motsvarighet inom toleransen. */
export function diffPage(expected: readonly string[], actual: readonly string[], tolerance: number): PageDiff {
  const left = actual.map((line) => ({ line, op: parseLine(line) }));
  const missing: string[] = [];
  for (const line of expected) {
    const op = parseLine(line);
    const at = left.findIndex((a) => matches(op, a.op, tolerance));
    if (at < 0) missing.push(line);
    else left.splice(at, 1);
  }
  return { missing, extra: left.map((a) => a.line) };
}
