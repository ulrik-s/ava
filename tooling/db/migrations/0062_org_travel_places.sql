-- kind: expand
-- #2293: byråns reseplatser — restid och mil tur och retur från kontoret, och
-- sökorden som känner igen platsen i en text. Byråkonfiguration, samma mönster
-- som organizations.standard_atgarder (0020). Befintliga byråer får en tom lista.
ALTER TABLE organizations ADD COLUMN IF NOT EXISTS travel_places jsonb NOT NULL DEFAULT '[]'::jsonb;
