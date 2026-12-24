# FieldOps Copilot

Ask questions about equipment manuals and get answers with page citations.

Plan and status: [docs/ROADMAP.md](docs/ROADMAP.md). History: [docs/PROJECT_LOG.md](docs/PROJECT_LOG.md).

## First-time setup (PowerShell, from the project root)

1. Start the database: `docker compose -f infra/compose/docker-compose.yml up -d`
2. `cd services/ai-engine`
3. Create the environment: `python -m venv .venv`
4. Install packages: `.venv\Scripts\python.exe -m pip install -r requirements.txt`
5. Copy `.env.example` to `.env` and add your Gemini API key.
6. Load a manual: `.venv\Scripts\python.exe ingest.py ../../data/pump-manual.pdf`

## Run

1. Start the database (step 1 above) if it is not running.
2. From `services/ai-engine`: `.venv\Scripts\python.exe -m uvicorn server:app --port 8000`
3. Open http://127.0.0.1:8000 (API docs are at `/docs`).
