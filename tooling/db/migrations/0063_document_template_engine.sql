-- kind: expand
-- #2312: dokumentmallens sort och standardversion (ADR 0042). `engine_key` är
-- vilket motordokument mallen gäller (t.ex. FAKTURA); NULL är en HTML-mall för
-- Generera dokument, som alla befintliga rader. `based_on_version` är den
-- standardversion byråns kopia utgick från. Indexet (en mall per sort) ligger
-- i 0064: ett unikt index på en befintlig tabell är contract.
ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS engine_key text;
ALTER TABLE document_templates ADD COLUMN IF NOT EXISTS based_on_version integer;
