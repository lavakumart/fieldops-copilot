"""The answer service. Only the NestJS API calls it; it has no login of its own.

Run from services/ai-engine:  python -m uvicorn server:app --port 8000
"""
import json
import sys
import traceback
import uuid

import psycopg
from fastapi import FastAPI, Header, HTTPException
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, Field

import agent
from ask import AskError, ask_stream
from config import DATABASE_URL

app = FastAPI(title="FieldOps Copilot")


class Question(BaseModel):
    question: str = Field(max_length=1000)


@app.get("/api/health")
def health():
    try:
        with psycopg.connect(DATABASE_URL, connect_timeout=3) as conn:
            count = conn.execute("SELECT count(*) FROM chunks").fetchone()[0]
    except psycopg.Error:
        raise HTTPException(503, "The database is not ready.")
    return {"status": "ok", "chunks": count}


def clean(body: Question) -> str:
    question = body.question.strip()
    if not question:
        raise HTTPException(400, "Type a question first.")
    return question


def sse(event: str, data: dict) -> str:
    return f"event: {event}\ndata: {json.dumps(data)}\n\n"


def answer_events(question: str):
    try:
        for event, data in ask_stream(question):
            yield sse(event, data)
    except AskError as e:
        yield sse("error", {"message": str(e)})
    except Exception:  # the 200 status is already sent, so report it in the stream
        traceback.print_exc(file=sys.stderr)
        yield sse("error", {"message": "Something went wrong. Try again."})


class AnswerStream(StreamingResponse):
    """Closes the generator, and with it the Gemini request, when the caller leaves early."""

    def __init__(self, question: str):
        self.events = answer_events(question)
        super().__init__(self.events, media_type="text/event-stream", headers={"Cache-Control": "no-store"})

    async def __call__(self, scope, receive, send):
        try:
            await super().__call__(scope, receive, send)
        finally:
            self.events.close()


@app.post("/api/ask/stream")
def stream_answer(body: Question):
    """Server-sent events for the NestJS API: see ask_stream(), plus error {"message"}."""
    return AnswerStream(clean(body))


class NewDraft(BaseModel):
    run: uuid.UUID
    equipment: agent.Equipment
    problem: str = Field(min_length=1, max_length=1000)


class Resume(BaseModel):
    work_order_id: str
    equipment: agent.Equipment


def run_agent(action, *arguments) -> dict:
    """message says why there is no new draft; null if there is one. NestJS reads the draft itself."""
    try:
        return {"message": action(*arguments)}
    except AskError as e:
        raise HTTPException(503, str(e))


# The caller's token is only passed on: NestJS checks it when the agent uses its tools.
@app.post("/api/drafts")
def start_draft(body: NewDraft, authorization: str = Header()):
    return run_agent(agent.start, str(body.run), body.equipment, body.problem, authorization)


@app.post("/api/drafts/{run}/resume")
def resume_draft(run: uuid.UUID, body: Resume, authorization: str = Header()):
    return run_agent(agent.resume, str(run), body.work_order_id, body.equipment, authorization)
