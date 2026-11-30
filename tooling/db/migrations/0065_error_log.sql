-- kind: expand
-- #2340 (ADR 0043): felloggen i databasen. Serverns poster på warn och error
-- sparas här också (samma poster som containerloggen får), och klienterna
-- rapporterar sina fel hit i en senare arbetsorder. Poster äldre än 30 dagar
-- raderas varje natt (kön error-log-retention, ADR 0024).
--
-- Serverintern som email_dispatch_log: ingen entitet, synkas aldrig. Fälten är
-- LogRecord-fälten (docs/observability.md); bara message är fri text, maskerad.
--
-- error_log_digest: en text per byrå och dygn (sammanfattningen av gårdagens fel).
--
-- Additivt: äldre kod läser och skriver inte tabellerna.

CREATE TABLE IF NOT EXISTS error_log (
  id uuid PRIMARY KEY,
  organization_id uuid NOT NULL,
  ts timestamptz NOT NULL DEFAULT now(),
  level text NOT NULL,
  event text NOT NULL,
  source text NOT NULL,
  location text,
  code text,
  message text,
  request_id text,
  user_id uuid,
  outcome text,
  duration_ms integer,
  attempt integer,
  count integer,
  total integer,
  ids text[]
);

CREATE INDEX IF NOT EXISTS error_log_org_ts_idx ON error_log (organization_id, ts);
CREATE INDEX IF NOT EXISTS error_log_org_event_ts_idx ON error_log (organization_id, event, ts);

CREATE TABLE IF NOT EXISTS error_log_digest (
  organization_id uuid NOT NULL,
  day date NOT NULL,
  text text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT error_log_digest_pk PRIMARY KEY (organization_id, day)
);
