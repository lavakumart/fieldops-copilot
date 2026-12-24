"""Local web server: the ask API plus the page in apps/web.

Run from services/ai-engine:  python -m uvicorn server:app --port 8000
"""
from pathlib import Path

import psycopg
from fastapi import FastAPI, HTTPException
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from ask import AskError, ask
from config import DATABASE_URL

PAGE = Path(__file__).resolve().parents[2] / "apps" / "web" / "index.html"

app = FastAPI(title="FieldOps Copilot")


class Question(BaseModel):
    question: str = Field(max_length=1000)


@app.get("/", include_in_schema=False)
def home():
    return FileResponse(PAGE)


@app.get("/api/health")
def health():
    try:
        with psycopg.connect(DATABASE_URL, connect_timeout=3) as conn:
            count = conn.execute("SELECT count(*) FROM chunks").fetchone()[0]
    except psycopg.Error:
        raise HTTPException(503, "The database is not ready.")
    return {"status": "ok", "chunks": count}


@app.post("/api/ask")
def ask_question(body: Question):
    question = body.question.strip()
    if not question:
        raise HTTPException(400, "Type a question first.")
    try:
        text, rows = ask(question)
    except AskError as e:
        raise HTTPException(503, str(e))
    sources = sorted({(name, page) for name, page, _ in rows})
    return {"answer": text, "sources": [{"file": f, "page": p} for f, p in sources]}
