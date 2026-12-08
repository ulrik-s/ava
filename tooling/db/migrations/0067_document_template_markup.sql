-- kind: expand
-- #2407: dokumentmallens språk (ADR 0042, tillägget, beslut 2). `markup` NULL
-- är en HTML-mall (alla befintliga rader); 'LAYOUT' är en mall i layoutspråket,
-- som ärendedokumenten. Motormallarna (`engine_key` satt) är alltid i
-- layoutspråket. Inget index: det unika indexet från 0064 gäller bara rader med
-- `engine_key`, så en byrå kan ha hur många ärendedokument som helst.
--
-- Additivt: äldre kod läser inte kolumnen, så en release kan backas.
ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS markup text;
