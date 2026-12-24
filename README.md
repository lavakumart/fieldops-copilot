# FieldOps Copilot

Ask questions about equipment manuals and get answers with page citations.

Plan and status: [docs/ROADMAP.md](docs/ROADMAP.md). History: [docs/PROJECT_LOG.md](docs/PROJECT_LOG.md).

## First-time setup (PowerShell, from the project root)

1. Start the database: `docker compose -f infra/compose/docker-compose.yml up -d`
2. Set up the API and the database tables (needs Node 24):
   1. `cd apps/api`
   2. `npm install`
   3. Copy `.env.example` to `.env` and set `JWT_SECRET` (the file shows how to generate one).
   4. `npm run db:migrate`
   5. `npm run db:seed` adds made-up users and equipment. The logins are in `scripts/seed.ts` and are for local use only.
   6. `cd ../..`
3. Set up the AI service:
   1. `cd services/ai-engine`
   2. `python -m venv .venv`
   3. `.venv\Scripts\python.exe -m pip install -r requirements.txt`
   4. Copy `.env.example` to `.env` and add your Gemini API key.
   5. Load a manual: `.venv\Scripts\python.exe ingest.py ../../data/pump-manual.pdf`

If you already loaded a manual before the migrations existed, step 2 links it. You do not need to load it again.

## Run

1. Start the database (step 1 above) if it is not running.
2. AI service, from `services/ai-engine`: `.venv\Scripts\python.exe -m uvicorn server:app --port 8000`
3. Open http://127.0.0.1:8000 (API docs are at `/docs`).
4. API, from `apps/api`: `npm run start:dev`. It listens on http://127.0.0.1:3000 and has `POST /auth/login` and `POST /chat`, which streams the answer and needs the AI service running. The web page does not use it yet.

## Test

- `apps/api`: `npm test` (the database must be running; tests use their own databases)
- `services/ai-engine`: `.venv\Scripts\python.exe -m unittest` and `.venv\Scripts\python.exe evals/run.py`
