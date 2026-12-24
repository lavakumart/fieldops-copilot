-- Tables from the manuals, read cell by cell by services/ai-engine/tables.py.
-- They are found by keyword only, so they need no embedding.
CREATE TABLE manual_tables (
  id bigserial PRIMARY KEY,
  document_id bigint NOT NULL REFERENCES documents (id) ON DELETE CASCADE,
  page int NOT NULL,
  content text NOT NULL,
  words tsvector GENERATED ALWAYS AS (search_words(content)) STORED
);

CREATE INDEX manual_tables_document_id_idx ON manual_tables (document_id);
