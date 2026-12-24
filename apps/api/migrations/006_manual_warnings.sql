-- Boxed warnings are stored next to the tables: inside a long passage about something else,
-- the search missed them.
ALTER TABLE manual_tables RENAME TO manual_extracts;
ALTER INDEX manual_tables_document_id_idx RENAME TO manual_extracts_document_id_idx;
ALTER TABLE manual_extracts ADD COLUMN kind text NOT NULL DEFAULT 'table' CHECK (kind IN ('table', 'warning'));
ALTER TABLE manual_extracts ALTER COLUMN kind DROP DEFAULT;
