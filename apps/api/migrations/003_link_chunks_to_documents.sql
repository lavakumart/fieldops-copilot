-- Adds a link only: no chunk is deleted and no embedding changes.
INSERT INTO documents (file_name, status)
SELECT DISTINCT file_name, 'ready' FROM chunks WHERE file_name IS NOT NULL;

ALTER TABLE chunks ADD COLUMN document_id bigint REFERENCES documents (id);

UPDATE chunks SET document_id = documents.id
FROM documents WHERE documents.file_name = chunks.file_name;

ALTER TABLE chunks ALTER COLUMN document_id SET NOT NULL;

CREATE INDEX chunks_document_id_idx ON chunks (document_id);
