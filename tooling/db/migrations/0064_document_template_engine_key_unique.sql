-- kind: contract
-- #2312: en byrå har högst en levande mall per sort. `db:check-migrations` räknar
-- ett unikt index på en befintlig tabell som contract. Det träffar bara rader
-- med `engine_key`, som kolumnen i 0063 är ny och den äldre koden aldrig
-- skriver, så den äldre koden märker inget. Routern ger `CONFLICT` före indexet;
-- villkoret `deleted_at IS NULL` gör att en mjukt raderad kopia inte krockar.
CREATE UNIQUE INDEX IF NOT EXISTS "document_templates_org_engine_key_uq"
  ON "document_templates" ("organization_id", "engine_key")
  WHERE "engine_key" IS NOT NULL AND "deleted_at" IS NULL;
