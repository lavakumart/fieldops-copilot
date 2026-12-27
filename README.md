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
   5. `npm run db:seed` adds made-up users and equipment, and lets the AI service log in to the database. The logins are in `scripts/seed.ts` and are for local use only.
   6. `cd ../..`
3. Set up the AI service:
   1. `cd services/ai-engine`
   2. `python -m venv .venv`
   3. `.venv\Scripts\python.exe -m pip install -r requirements.txt`
   4. Copy `.env.example` to `.env` and add your Gemini API key.
   5. Load a manual: `.venv\Scripts\python.exe ingest.py ../../data/pump-manual.pdf`
4. Set up the MCP server, which the drafting agent uses:
   1. `cd services/mcp-server`
   2. `python -m venv .venv`
   3. `.venv\Scripts\python.exe -m pip install -r requirements.txt`
   4. `cd ../..`
5. Set up the web app: in `apps/web`, run `npm install`.

If you already loaded a manual before the migrations existed, step 2 links it. You do not need to load it again.

## Run

Start the database (step 1 above) if it is not running. Then use one terminal for each:

1. AI service, from `services/ai-engine`: `.venv\Scripts\python.exe -m uvicorn server:app --port 8000`
2. API, from `apps/api`: `npm run start:dev` (port 3000)
3. Web app, from `apps/web`: `npm run dev` (port 3001)
4. MCP server, from `services/mcp-server` (needed to draft work orders): `.venv\Scripts\python.exe -m uvicorn server:app --port 8001`

Open http://localhost:3001 and sign in with a login from `apps/api/scripts/seed.ts`.

## Container images

Each service has a Dockerfile. Building needs internet. From the project root:

```powershell
docker build -t fieldops-api apps/api
docker build -t fieldops-web apps/web
docker build -t fieldops-ai-engine services/ai-engine
docker build -t fieldops-mcp-server services/mcp-server
```

## Settings for containers

The Compose setup for the whole app is not ready yet (phase 5c). These settings are in place for it:

- `HOST`: the address the API listens on. The default, `127.0.0.1`, accepts only this computer.
- `MCP_ALLOWED_HOSTS`: extra names, separated by commas, that callers may use for the MCP server.
- `npm run db:setup` in `apps/api`: runs the migrations and sets all passwords from `AI_DB_PASSWORD`, `TECHNICIAN_PASSWORD` and `SUPERVISOR_PASSWORD`. For local development, use `db:migrate` and `db:seed` instead.

## Test

- `apps/api`: `npm test` (the database must be running; tests use their own databases)
- `apps/web`: `npm test`
- `services/mcp-server`: `.venv\Scripts\python.exe -m unittest`
- `services/ai-engine`: `.venv\Scripts\python.exe -m unittest` and `.venv\Scripts\python.exe evals/run.py`
