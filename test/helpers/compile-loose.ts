/**
 * Testhjälp: en mall kompilerad som när ett ärendedokument skapas (#2409) —
 * motorns kompilering, inte strikt, så en saknad uppgift blir tom text.
 */
import { compileDocumentMarkup } from "@/lib/client/documents/compile-template";

export function compileLoose(template: string, context: object, partials: Readonly<Record<string, string>> = {}): string {
  return compileDocumentMarkup({ template, partials }, context, { strict: false });
}
