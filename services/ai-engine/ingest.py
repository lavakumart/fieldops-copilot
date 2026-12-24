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

def check_schema():
    """Stop before using any Gemini quota if the migrations have not been run."""
    with psycopg.connect(DATABASE_URL) as conn:
        linked = conn.execute(
            "SELECT 1 FROM information_schema.columns "
            "WHERE table_name = 'chunks' AND column_name = 'document_id'").fetchone()
    if not linked:
        sys.exit("The database tables are not ready. In apps/api, run: npm run db:migrate")

def main(path: Path):
    check_schema()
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
        document_id = conn.execute(
            "INSERT INTO documents (file_name, status) VALUES (%s, 'ready') "
            "ON CONFLICT (file_name) DO UPDATE SET status = 'ready' RETURNING id",
            (path.name,)).fetchone()[0]
        conn.execute("DELETE FROM chunks WHERE document_id = %s", (document_id,))

        for (page_no, text), vector in zip(rows, vectors):
            conn.execute(
                "INSERT INTO chunks (document_id, file_name, page, content, embedding) "
                "VALUES (%s, %s, %s, %s, %s)",
                (document_id, path.name, page_no, text, Vector(vector)))
    print(f"Stored {len(rows)} chunks from {path.name}")

if __name__ == "__main__":
    if len(sys.argv) != 2:
        sys.exit("Usage: python ingest.py ../../data/pump-manual.pdf")
    main(Path(sys.argv[1]))
