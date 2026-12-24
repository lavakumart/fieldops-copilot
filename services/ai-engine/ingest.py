import sys
import time
from pathlib import Path

import psycopg
from openai import RateLimitError
from pgvector import Vector
from pgvector.psycopg import register_vector
from pypdf import PdfReader

from config import DATABASE_URL, embed

BATCH = 50  # Gemini's free tier allows 100 embeddings per minute

def chunks(text, size=1200, overlap=200):
    for start in range(0, len(text), size - overlap):
        yield text[start:start + size]

def embed_batch(texts, attempts=4):
    """Embed one batch, waiting out Gemini's per-minute limit if we hit it."""
    for attempt in range(1, attempts + 1):
        try:
            return embed(texts)
        except RateLimitError as e:
            if attempt == attempts:
                sys.exit(f"Gemini quota still exceeded, nothing was saved: {e}")
            print("Gemini rate limit reached, waiting 60 seconds...", flush=True)
            time.sleep(60)

def main(path: Path):
    rows = []
    for page_no, page in enumerate(PdfReader(path).pages, start=1):
        text = (page.extract_text() or "").replace("\x00", "").strip()
        rows += [(page_no, c) for c in chunks(text)]
    if not rows:
        sys.exit("No text found. Is this a scanned PDF?")

    # Embed everything first, so a failure leaves the stored manual untouched.
    vectors = []
    for i in range(0, len(rows), BATCH):
        vectors += embed_batch([text for _, text in rows[i:i + BATCH]])
        print(f"Embedded {len(vectors)}/{len(rows)} chunks", flush=True)

    with psycopg.connect(DATABASE_URL) as conn:
        register_vector(conn)
        conn.execute("""CREATE TABLE IF NOT EXISTS chunks (
            id bigserial PRIMARY KEY, file_name text, page int,
            content text, embedding vector(1536))""")
        conn.execute("DELETE FROM chunks WHERE file_name = %s", (path.name,))

        for (page_no, text), vector in zip(rows, vectors):
            conn.execute(
                "INSERT INTO chunks (file_name, page, content, embedding) "
                "VALUES (%s, %s, %s, %s)",
                (path.name, page_no, text, Vector(vector)))
    print(f"Stored {len(rows)} chunks from {path.name}")

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python ingest.py ../../data/pump-manual.pdf")
    main(Path(sys.argv[1]))
