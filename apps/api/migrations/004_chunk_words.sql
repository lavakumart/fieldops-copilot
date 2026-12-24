-- Words of each chunk, for keyword search in services/ai-engine/ask.py.
-- Questions go through the same function. It joins digits split by a dash, so part number
-- 3–402–0 (as printed) and 3-402-0 (as typed) are the same single word.
CREATE FUNCTION search_words(content text) RETURNS tsvector
LANGUAGE sql IMMUTABLE PARALLEL SAFE
RETURN to_tsvector('english'::regconfig, regexp_replace(content, '(\d)[-–](?=\d)', '\1x', 'g'));

ALTER TABLE chunks ADD COLUMN words tsvector GENERATED ALWAYS AS (search_words(content)) STORED;
