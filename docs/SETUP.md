# Setup

The quickest way is the container version, first below. For all of them you need a free Gemini API key and a PDF manual of
your own: the pump manual used here belongs to Xylem Inc. and is not in the repository.

## Run everything in containers

This needs only Docker and Node, not the development setup below. From the project root, the first time:

1. `node infra/compose/make-env.mjs` makes `infra/compose/.env` with random passwords. Add your Gemini key to it.
2. If you have a development database with a manual in it, copy it: `node infra/compose/copy-dev-data.mjs`. It copies users and work orders too, and only works before the first start.
3. Start the app: `docker compose -f infra/compose/app.yml up -d --build`
4. Without step 2, put the manual in `data` and load it: `docker compose -f infra/compose/app.yml exec ai-engine python ingest.py /manuals/pump-manual.pdf`

Open http://localhost:8080. The passwords for `technician@fieldops.example` and `supervisor@fieldops.example` are in `infra/compose/.env`.

- Later starts: only step 3. Without `--build` it uses the images you already have.
- Stop: `docker compose -f infra/compose/app.yml down`. Adding `-v` also deletes the app's database and traces.
- Traces: `docker compose -f infra/compose/app.yml exec ai-engine python tracing.py`
- Only the web port is published. The AI service and the MCP server have no login, so do not publish theirs.
- `DB_PASSWORD` counts only when the database is first made. After changing another password, start the app again.
- Building the images needs internet.

## Development setup (PowerShell, from the project root)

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

If you loaded a manual before the migrations existed, step 2 links it. You do not need to load it again.

## Run the development version

Start the database (step 1 above) if it is not running. Then use one terminal for each:

1. AI service, from `services/ai-engine`: `.venv\Scripts\python.exe -m uvicorn server:app --port 8000`
2. API, from `apps/api`: `npm run start:dev` (port 3000)
3. Web app, from `apps/web`: `npm run dev` (port 3001)
4. MCP server, from `services/mcp-server` (needed to draft work orders): `.venv\Scripts\python.exe -m uvicorn server:app --port 8001`

Open http://localhost:3001 and sign in with a login from `apps/api/scripts/seed.ts`.

## Run on Kubernetes

This uses the cluster in Docker Desktop: turn it on under Settings > Kubernetes, with the type kubeadm. From the project root:

1. `node infra/compose/make-env.mjs`, if `infra/compose/.env` does not exist yet, and add your Gemini key to it.
2. Build the images: `docker compose -f infra/compose/app.yml build`
3. Start the app: `node infra/k8s/start.mjs`. The first time, add `--copy-dev-data` to copy the development database.
4. Open a way in, and leave it running: `kubectl --context docker-desktop -n fieldops port-forward service/web 8081:3001`

Open http://localhost:8081. The logins are the same as for Compose, but the database is a separate one.

- After building new images or changing `.env`, run step 3 again.
- Load a manual, instead of copying the development database: `kubectl --context docker-desktop -n fieldops cp data/pump-manual.pdf <ai-engine pod>:/manuals/`, then `kubectl --context docker-desktop -n fieldops exec deploy/ai-engine -- python ingest.py /manuals/pump-manual.pdf`. `kubectl --context docker-desktop -n fieldops get pods` shows the pod's name.
- Remove everything, including the database: `kubectl --context docker-desktop delete namespace fieldops`

## Test

- `apps/api`: `npm test` (the database must be running; tests use their own databases)
- `apps/web`: `npm test`
- `services/mcp-server`: `.venv\Scripts\python.exe -m unittest`
- `services/ai-engine`: `.venv\Scripts\python.exe -m unittest` and `.venv\Scripts\python.exe evals/run.py`
