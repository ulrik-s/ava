-- kind: expand
-- #2292: resan ett utlägg ersätter (från, till, mil, kr/mil), t.ex. en
-- milersättning. NULL = utlägget är ingen resa. Ingen ifyllnad av äldre rader.
ALTER TABLE expenses ADD COLUMN IF NOT EXISTS trip jsonb;
