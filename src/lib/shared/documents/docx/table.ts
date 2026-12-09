/**
 * `<table>` i Word (ADR 0042, tillägget för #2406): fast layout med
 * kolumnbredderna, utan ramar och cellmarginaler. `fill` blir cellskuggning,
 * en `<rule>` i tabellen blir en linje under raden före (eller över raden
 * efter, när den står först), och `thead` med `repeat-header` blir en
 * rubrikrad som upprepas på varje sida. Ingen rad delas över en sidbrytning;
 * `thead` och `tfoot` hålls ihop med det som följer. I en ram flyter tabellen
 * fritt (`w:tblpPr`) på ramens uppskattade läge.
 */

import type { RuleNode, TableCell, TableItem, TableNode, TableRow } from "@/lib/shared/documents/layout-ast";
import { advance, takeSpaceBefore, type DocxCtx } from "./context";
import { borderXml } from "./paragraphs";
import { NO_MARKS, paragraphProps, runProps, runsXml } from "./runs";
import { hexColor, twips } from "./units";

/** En rad med det den ärver av tabellen: rubrikrad, håll ihop och linjerna. */
interface RowEntry {
  row: TableRow;
  header: boolean;
  keepNext: boolean;
  top: RuleNode | undefined;
  bottom: RuleNode | undefined;
}

type Section = "head" | "body" | "foot";

/** Tabellens delar i ordning: thead, kropp, tfoot. */
function sections(table: TableNode): Array<[Section, readonly TableItem[]]> {
  return [["head", table.head?.items ?? []], ["body", table.body], ["foot", table.foot?.items ?? []]];
}

/** Raderna i ordning (thead, kropp, tfoot), med linjerna fästa vid raden före eller efter. */
function rowEntries(table: TableNode): RowEntry[] {
  const entries: RowEntry[] = [];
  let pendingTop: RuleNode | undefined;
  for (const [section, items] of sections(table)) {
    for (const item of items) {
      pendingTop = addItem(entries, item, { header: section === "head" && table.repeatHeader, keepNext: section !== "body", top: pendingTop });
    }
  }
  // Sista raden har inget att hållas ihop med.
  const last = entries.at(-1);
  if (last) last.keepNext = false;
  return entries;
}

/**
 * Lägg till en rad, eller fäst en linje under raden före (över nästa rad när
 * ingen rad står före). Returnerar linjen som väntar på nästa rad.
 */
function addItem(entries: RowEntry[], item: TableItem, row: Pick<RowEntry, "header" | "keepNext" | "top">): RuleNode | undefined {
  const last = entries.at(-1);
  if (item.kind === "row") entries.push({ row: item, ...row, bottom: undefined });
  else if (last) last.bottom = item;
  else return item;
  return undefined;
}

function cellBorders(entry: RowEntry): string {
  const edges = [entry.top && borderXml("top", entry.top), entry.bottom && borderXml("bottom", entry.bottom)].filter(Boolean);
  return edges.length === 0 ? "" : `<w:tcBorders>${edges.join("")}</w:tcBorders>`;
}

function cellXml(ctx: DocxCtx, entry: RowEntry, cell: TableCell, before: number): string {
  const { row } = entry;
  const shading = row.fill ? `<w:shd w:val="clear" w:color="auto" w:fill="${hexColor(row.fill)}"/>` : "";
  const tcPr = `<w:tcPr><w:tcW w:w="${twips(cell.column.width)}" w:type="dxa"/>${cellBorders(entry)}${shading}</w:tcPr>`;
  const pPr = paragraphProps({ keepNext: entry.keepNext, before, after: row.spaceAfter, line: { pt: row.leading, rule: "atLeast" }, align: cell.align });
  return `<w:tc>${tcPr}<w:p>${pPr}${runsXml(cell.content, runProps(ctx.family, cell.style, NO_MARKS), ctx.place)}</w:p></w:tc>`;
}

function rowXml(ctx: DocxCtx, entry: RowEntry, before: number): string {
  const trPr = `<w:trPr><w:cantSplit/>${entry.header ? "<w:tblHeader/>" : ""}</w:trPr>`;
  return `<w:tr>${trPr}${entry.row.cells.map((cell) => cellXml(ctx, entry, cell, before)).join("")}</w:tr>`;
}

const NO_BORDERS = ["top", "left", "bottom", "right", "insideH", "insideV"].map((edge) => `<w:${edge} w:val="nil"/>`).join("");
const NO_CELL_MARGINS = '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>';

/** I en ram: tabellen flyter fritt på ramens vänsterkant och uppskattade läge. */
function floating(ctx: DocxCtx): string {
  const { frame } = ctx;
  if (!frame) return "";
  return `<w:tblpPr w:leftFromText="0" w:rightFromText="0" w:vertAnchor="page" w:horzAnchor="page" w:tblpX="${twips(frame.x)}" w:tblpY="${twips(frame.y)}"/>`;
}

/** `w:tblPr` i schemats ordning: tblpPr, tblW, tblInd, tblBorders, tblLayout, tblCellMar, tblLook. */
function tableProps(ctx: DocxCtx, table: TableNode, width: number): string {
  const indent = ctx.frame ? "" : `<w:tblInd w:w="${twips(table.columns[0]?.offset ?? 0)}" w:type="dxa"/>`;
  return [
    "<w:tblPr>", floating(ctx), `<w:tblW w:w="${twips(width)}" w:type="dxa"/>`, indent,
    `<w:tblBorders>${NO_BORDERS}</w:tblBorders>`, '<w:tblLayout w:type="fixed"/>', NO_CELL_MARGINS,
    '<w:tblLook w:val="0000"/>', "</w:tblPr>",
  ].join("");
}

/** `<table>`: väntande `<spacer>` blir avstånd före i första radens celler. */
export function tableXml(ctx: DocxCtx, table: TableNode): string {
  const entries = rowEntries(table);
  if (entries.length === 0) return "";
  const before = takeSpaceBefore(ctx, 0);
  const width = table.columns.reduce((sum, c) => sum + c.width, 0);
  const grid = `<w:tblGrid>${table.columns.map((c) => `<w:gridCol w:w="${twips(c.width)}"/>`).join("")}</w:tblGrid>`;
  const rows = entries.map((entry, i) => rowXml(ctx, entry, i === 0 ? before : 0)).join("");
  const xml = `<w:tbl>${tableProps(ctx, table, width)}${grid}${rows}</w:tbl>`;
  advance(ctx, before + entries.reduce((sum, e) => sum + e.row.leading + e.row.spaceAfter, 0));
  // Det som följer i ramen börjar en ny ram under tabellen.
  if (ctx.frame) ctx.frame.top = ctx.frame.y;
  return xml;
}
