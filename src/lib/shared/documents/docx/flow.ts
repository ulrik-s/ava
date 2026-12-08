/**
 * Ett flöde av layoutelement som WordprocessingML (ADR 0042, tillägget för
 * #2406). `<spacer>` läggs till nästa styckes avstånd före; `<block>` blir
 * stycken i en ram förankrad i sidan, så att löptexten inte flyttas.
 */

import type { BlockNode, FlowNode, TableNode } from "@/lib/shared/documents/layout-ast";
import type { DocxCtx, DocxFrame } from "./context";
import { imageXml, pageBreakXml, ruleXml, textXml } from "./paragraphs";
import { tableXml } from "./table";

/** Andel av teckenstorleken under baslinjen i Words rad (uppskattning). */
const DESCENT = 0.2;

/**
 * Hur långt under radens överkant första baslinjen hamnar — layoutens mått gäller
 * baslinjen, Words gäller radens överkant. Uppskattat ur flödets första text
 * eller tabellrad; `<spacer>` och `<block>` (står utanför flödet) hoppas över.
 */
export function firstAscent(nodes: readonly FlowNode[]): number {
  const first = nodes.find((n) => n.kind !== "spacer" && n.kind !== "block");
  if (first?.kind === "text") return ascent(first.style.leading, first.style.size);
  return first?.kind === "table" ? tableAscent(first) : 0;
}

/** Radens överkant till baslinjen: radavståndet minus delen under baslinjen. */
function ascent(leading: number, size: number): number {
  return Math.max(0, leading - DESCENT * size);
}

/** En tabell först: dess första rad (rubrikens, annars kroppens). */
function tableAscent(table: TableNode): number {
  const row = [...(table.head?.items ?? []), ...table.body].find((i) => i.kind === "row");
  return row?.kind === "row" ? ascent(row.leading, row.cells[0]?.style.size ?? 0) : 0;
}

/** En ram för flödet `nodes` med första baslinjen på `top`. */
export function frameAt(at: { x: number; top: number; width: number; where: string }, nodes: readonly FlowNode[]): DocxFrame {
  const top = Math.max(0, at.top - firstAscent(nodes));
  return { x: at.x, width: at.width, where: at.where, top, y: top };
}

function blockXml(ctx: DocxCtx, n: BlockNode): string {
  const frame = frameAt({ x: n.x, top: n.top, width: n.width, where: "<block>" }, n.children);
  return flowXml({ ...ctx, width: n.width, frame, spacing: { pending: 0 } }, n.children);
}

function nodeXml(ctx: DocxCtx, n: FlowNode): string {
  switch (n.kind) {
    case "text": return textXml(ctx, n);
    case "spacer": ctx.spacing.pending += n.height; return "";
    case "page-break": return pageBreakXml(ctx);
    case "rule": return ruleXml(ctx, n);
    case "image": return imageXml(ctx, n);
    case "block": return blockXml(ctx, n);
    case "table": return tableXml(ctx, n);
  }
}

/** Flödeselementen i ordning som stycken och tabeller. */
export function flowXml(ctx: DocxCtx, nodes: readonly FlowNode[]): string {
  return nodes.map((n) => nodeXml(ctx, n)).join("");
}
