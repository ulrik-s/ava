"use client";

/**
 * Ritar flödeselementen (ADR 0042). Varje element: `keep` kontrolleras (sidan
 * bryts om utrymmet saknas), markören flyttas `spaceBefore`, elementet ritas
 * och markören flyttas förbi det plus `spaceAfter`. En text kräver dessutom
 * plats för varje rad, så långa stycken fortsätter på nästa sida.
 */

import type { BlockNode, FlowNode, ImageNode } from "@/lib/shared/documents/layout-ast";
import { layoutImage } from "@/lib/shared/documents/layout-rules";
import { alignedX, drawRule, FixedCursor, type DrawCtx } from "./draw-context";
import { drawTable } from "./draw-table";
import { drawText } from "./draw-text";

/** Rita en namngiven bild i sin ruta. Bilden finns inte (null) → rutan står tom och tar ingen plats. */
async function drawImage(ctx: DrawCtx, n: ImageNode): Promise<void> {
  const image = layoutImage(ctx.images, n.src);
  if (!image) return;
  const { cursor, frame } = ctx;
  cursor.ensure(Math.max(n.keep, n.height));
  cursor.y += n.spaceBefore;
  const box = { x: alignedX(n.align, frame.left, frame.width), top: cursor.y, maxWidth: Math.min(n.width, frame.width), maxHeight: n.height };
  // `align` "left" ger x = vänsterkant, "right" = högerkant och "center" = mitt — som PdfWriter.image.
  if (await ctx.writer.image(image, { ...box, align: n.align })) cursor.y += n.height + n.spaceAfter;
}

async function drawBlock(ctx: DrawCtx, n: BlockNode): Promise<void> {
  await drawFlow({ ...ctx, frame: { left: n.x, width: n.width }, cursor: new FixedCursor(n.top, "<block>") }, n.children);
}

async function drawNode(ctx: DrawCtx, n: FlowNode): Promise<void> {
  switch (n.kind) {
    case "text": return drawText(ctx, n);
    case "spacer": ctx.cursor.y += n.height; return;
    case "page-break": return ctx.cursor.pageBreak();
    case "rule": ctx.cursor.ensure(n.keep); return drawRule(ctx, n);
    case "image": return drawImage(ctx, n);
    case "block": return drawBlock(ctx, n);
    case "table": return drawTable(ctx, n);
  }
}

/** Rita flödeselementen i ordning, från markören. */
export async function drawFlow(ctx: DrawCtx, nodes: readonly FlowNode[]): Promise<void> {
  for (const n of nodes) await drawNode(ctx, n);
}
