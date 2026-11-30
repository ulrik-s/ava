-- kind: expand
-- #2358: slutregleringens körningar pekar på kostnadsräkningen de fakturerar.
--
-- billing_runs.kr_billing_run_id: på en FINAL-körning från slutregleringen
-- (betalarens och klientens) id:t på kostnadsräkningens körning
-- (type = 'KOSTNADSRAKNING'). Null för alla andra körningar, och för en
-- slutreglering utan kostnadsräkning (rättsskydd). Ingen främmande nyckel och
-- ingen CHECK (de vore en contract); koden skriver värdet.
--
-- Äldre slutregleringar kopplas av en uppstartsfyllning (startup-backfills.ts)
-- genom repona, så att klienterna får raderna via change_log (ADR 0017).
--
-- Additivt: äldre kod läser inte kolumnen, så en release kan backas.

ALTER TABLE billing_runs ADD COLUMN IF NOT EXISTS kr_billing_run_id uuid;
CREATE INDEX IF NOT EXISTS billing_runs_kr_billing_run_idx ON billing_runs (kr_billing_run_id);
