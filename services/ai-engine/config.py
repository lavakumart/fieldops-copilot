"""Shared settings for ingest.py and ask.py, read from services/ai-engine/.env."""
import os
import sys
from pathlib import Path

from dotenv import load_dotenv
from openai import OpenAI

load_dotenv(Path(__file__).with_name(".env"))


def require(name: str) -> str:
    value = os.getenv(name, "").strip()
    if not value:
        sys.exit(f"{name} is missing. Add it to services/ai-engine/.env (see .env.example).")
    return value


DATABASE_URL = require("DATABASE_URL")

# If you change the embedding model, run ingest.py again: vectors from
# different models cannot be compared.
EMBED_MODEL = os.getenv("EMBED_MODEL", "gemini-embedding-2")
EMBED_DIM = 1536  # must match the vector(1536) column

MCP_URL = os.getenv("MCP_URL", "").strip() or "http://127.0.0.1:8001/mcp"

# Tried in order, so an overloaded model falls through to the next one.
CHAT_MODELS = [m.strip() for m in os.getenv(
    "CHAT_MODELS", "gemini-flash-lite-latest,gemini-3.5-flash-lite,gemini-flash-latest").split(",") if m.strip()]

# For work-order drafts. gemini-flash-lite-latest is left out: it skipped steps, and once told people to
# unlock the power (see evals/drafts.py). gemini-flash-latest is second because it is often overloaded.
DRAFT_MODELS = [m.strip() for m in os.getenv(
    "DRAFT_MODELS", "gemini-3.5-flash-lite,gemini-flash-latest").split(",") if m.strip()]

# Gemini offers an OpenAI-compatible endpoint, so the OpenAI SDK works with it.
client = OpenAI(
    api_key=require("GOOGLE_GEMINI_API_KEY"),
    base_url="https://generativelanguage.googleapis.com/v1beta/openai/",
    timeout=30,
    max_retries=1,
)


def embed(texts: list[str], max_retries: int = 1) -> list[list[float]]:
    result = client.with_options(max_retries=max_retries).embeddings.create(
        model=EMBED_MODEL, input=texts, dimensions=EMBED_DIM)
    if len(result.data) != len(texts):
        raise RuntimeError(f"Expected {len(texts)} embeddings, got {len(result.data)}")
    return [item.embedding for item in result.data]
