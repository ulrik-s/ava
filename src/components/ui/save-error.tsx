/**
 * `SaveError` (#2424) — felrutan i en dialog som inte kunde spara. Felet ska
 * synas där användaren står, aldrig tyst (#1170).
 */

/** Egenskaperna för {@link SaveError}. */
export interface SaveErrorProps {
  /** Mutationens fel, eller `null` när inget har gått fel. */
  error: { message: string } | null;
}

/** Röd ruta med "Kunde inte spara: …", eller ingenting när felet är `null`. */
export function SaveError({ error }: SaveErrorProps) {
  if (!error) return null;
  return (
    <p role="alert" className="mt-3 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800">
      Kunde inte spara: {error.message}
    </p>
  );
}
