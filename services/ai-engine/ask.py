import sys

import psycopg
from openai import APIConnectionError, APIStatusError, InternalServerError, NotFoundError, RateLimitError
from pgvector import Vector
from pgvector.psycopg import register_vector

from config import CHAT_MODELS, DATABASE_URL, client, embed

SYSTEM = """You are a maintenance assistant for oil and gas field technicians.
Answer only from the manual excerpts provided, and cite them like [file, p. 12].
If the excerpts do not contain the answer, say so. Do not guess.
Put any safety warnings from the excerpts first."""


class AskError(Exception):
    """A failure with a message that is safe to show to the user."""


def search(question: str, limit: int = 6):
    vector = Vector(embed([question])[0])
    with psycopg.connect(DATABASE_URL) as conn:
        register_vector(conn)
        return conn.execute(
            "SELECT file_name, page, content FROM chunks "
            "ORDER BY embedding <=> %s LIMIT %s", (vector, limit)).fetchall()


def answer(question: str, rows) -> str:
    context = "\n\n".join(f"[{name}, p. {page}]\n{text}" for name, page, text in rows)
    messages = [
        {"role": "system", "content": SYSTEM},
        {"role": "user", "content": f"Manual excerpts:\n{context}\n\nQuestion: {question}"},
    ]
    for model in CHAT_MODELS:
        try:
            reply = client.with_options(timeout=20, max_retries=0).chat.completions.create(
                model=model, messages=messages)
        except (InternalServerError, RateLimitError, NotFoundError, APIConnectionError) as e:
            reason = getattr(e, "status_code", None) or type(e).__name__
            print(f"{model} unavailable ({reason}), trying the next model.", file=sys.stderr)
            continue
        if reply.choices and reply.choices[0].message.content:
            return reply.choices[0].message.content
    raise AskError("No Gemini model is available right now. Try again in a minute.")


def ask(question: str):
    """Return (answer, source rows), or raise AskError."""
    try:
        rows = search(question)
        if not rows:
            raise AskError("The chunks table is empty. Run ingest.py first.")
        return answer(question, rows), rows
    except psycopg.errors.UndefinedTable:
        raise AskError("No manuals ingested yet. Run: python ingest.py ../../data/pump-manual.pdf")
    except psycopg.OperationalError:
        raise AskError("Cannot reach the database. Is the Docker container running?")
    except RateLimitError:
        raise AskError("Gemini's free limit was reached. Try again in a minute.")
    except (APIStatusError, APIConnectionError) as e:
        print(f"Gemini request failed: {e}", file=sys.stderr)
        raise AskError("The Gemini request failed. See the terminal for details.")


def main():
    question = " ".join(sys.argv[1:]).strip()
    if not question:
        sys.exit('Usage: python ask.py "The pump is vibrating. What should I check?"')
    try:
        print(ask(question)[0])
    except AskError as e:
        sys.exit(str(e))


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    main()
