-- The table ingest.py used to create. Existing databases already have it.
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS chunks (
  id bigserial PRIMARY KEY,
  file_name text,
  page int,
  content text,
  embedding vector(1536)
);
