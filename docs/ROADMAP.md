# Build roadmap

Source: Fieldops Copilot project guide v1.0 and the Figma document. Last updated 30 December 2026.

## Where we are

```mermaid
flowchart TD
    P0["Setup: repo, database, Gemini key<br/>DONE"] --> P1A["Phase 1a: ingest one PDF, cited answer, basic page<br/>DONE"]
    P1A --> P1B["Phase 1b: checked citations and first eval set<br/>DONE"]
    P1B --> P2["Phase 2: NestJS login and roles, streaming chat, Next.js screens<br/>DONE"]
    P2 --> P3["Phase 3, weeks 7-10: tables, hybrid search, reranking, 30-question evals, tracing<br/>DONE"]
    P3 --> P4["Phase 4, weeks 11-15: agent, MCP work-order tool, approval screen<br/>DONE"]
    P4 --> P5["Phase 5, weeks 16-18: full Docker Compose, basic Kubernetes<br/>DONE"]
    P5 --> P6["Phase 6: safety checks for drafts and sign-in<br/>DONE"]
    P6 --> P7["Phase 7: README, diagrams, demo script, case study<br/>DONE, video still to record"]
    classDef done fill:#d3efdf,stroke:#1d7a4a,color:#0f3d26
    classDef now fill:#ffe3b0,stroke:#b86e00,color:#4a2c00,stroke-width:3px
    class P0,P1A,P1B,P2,P3,P4,P5,P6 done
    class P7 now
```

## Plan compared with the code

| Guide item | Now | Gap |
|---|---|---|
| Ingest a PDF | Works, one manual, linked to the `documents` table | 5 to 10 manuals, table extraction |
| Cited answer as JSON | Works: every quote is checked against the retrieved pages | None for phase 1 |
| Eval set | 48 questions plus 12 search-only ones, `evals/run.py` | Grow it when a new fault shows up |
| NestJS API, login, roles | Login and role guard work; work-order routes with approval | None for phase 4a |
| Next.js screens | Login, chat, work-order list and review | Documents |
| Streaming | Works: `POST /chat` relays SSE from the AI service | None for phase 2 |
| Hybrid search, reranking | Vector and keyword search combined, plus tables and boxed warnings by keyword. A reranker was tested and not needed | Test a reranker again when there are more manuals |
| Tracing | Works: one local record per question, read with `tracing.py` | None for phase 3 |
| Approvals | Works in the API and the database: draft, submit, approve or reject, with history, on screen too | None for phase 4d |
| MCP server | Works: create a draft, revise one, read one | None for phase 4b |
| Agent | Works through the API: drafts from the manual, pauses, revises after a rejection, ends after approval. Started from the chat | None for phase 4d |
| Deployment | The whole app starts with one command, in Compose or on the local cluster | None: it stays on this computer |

## The right way to build it

1. Finish one phase before starting the next. Each ends with something you can run and test.
2. Build the eval set before improving search. Without scores you cannot tell whether hybrid search or reranking helped.
3. Keep the responsibilities apart: Next.js shows screens, NestJS owns login, roles and work orders, FastAPI owns search and answers. The browser talks only to NestJS.
4. Enforce approval in the NestJS server and the database, not in the agent's prompt.
5. Leave Kubernetes, cloud and SSO until the full workflow works on your computer.

## Prompts

How to keep token use low:

- Start a new session for each prompt. `CLAUDE.md` loads the project context, so you need not explain it again.
- Paste one prompt at a time. Name files rather than attaching the Word documents again.
- Ask for a short summary, and commit after each step.

### Prompt 1: finish phase 1 (done 24 December 2026)

```text
Phase 1b in docs/ROADMAP.md. Work on a new branch; commit CLAUDE.md, README.md and docs/ first.
Then, in services/ai-engine only:
1. Make ask() return structured JSON: answer, citations [{file, page, quote}], covered (true/false).
   Drop any citation whose page was not retrieved or whose quote is not in that chunk.
2. Add evals/questions.json with 10 questions on pump-manual.pdf: 7 answerable with expected pages,
   2 not covered, 1 safety case (flame leak test, p. 48). Check expected pages against the chunks table.
3. Add evals/run.py that prints page hit rate, citation validity, correct refusals and average seconds.
Keep the web page working. No new packages. Respect Gemini rate limits.
Done when: run.py completes and you show me the scores. Update the roadmap and log. Summary under 10 lines.
```

### Prompt 2: database tables and NestJS login (done 24 December 2026)

```text
Phase 2, part 1. In apps/api, create a NestJS app with POST /auth/login (JWT, hashed passwords)
and a server-side role guard for technician and supervisor (the supervisor is also admin in version 1).
Add SQL migrations for users, equipment, documents and work_orders, and link chunks to documents
without re-embedding. Seed made-up users and equipment, including pump P-101; keep seed passwords for local use only.
Done when: tests show a valid login, a wrong password, and a technician refused on a supervisor route.
Do not build chat or screens yet. Update the roadmap and log.
```

### Prompt 3: streaming chat (done 24 December 2026)

```text
Phase 2, part 2. Stream answers over SSE: FastAPI sends text, then the checked citations;
NestJS POST /chat requires a JWT and relays the stream. FastAPI must not be called by the browser.
Handle Gemini errors and a client that disconnects.
Done when: a curl call with a token streams a cited answer and one without a token gets 401.
Rerun evals/run.py and report any score change. Update the roadmap and log.
```

### Prompt 4: login and chat screens (done 24 December 2026)

```text
Phase 2, part 3. In apps/web, replace the plain page with a Next.js TypeScript app with two screens:
login and Copilot chat. Match the two screens in the Figma document: dark sidebar (Copilot chat,
Work orders, Documents), chat cards, and a source panel that shows the cited passage.
Use the existing NestJS endpoints. Show "Draft work order" disabled.
Done when: I can sign in as a technician and get a streamed, cited answer in the browser,
tested at desktop and tablet width. Update the roadmap and log.
```

### Prompt 5: better retrieval (done 25 December 2026)

```text
Phase 3. Improve search one change at a time: (a) grow the evals to 30 questions, (b) add Postgres keyword
search combined with vectors, (c) table extraction, (d) reranking, (e) tracing.
Run the evals after each change and keep it only if the scores improve. Start with (a) and (b), then stop
and show a before/after table. Ask before adding a paid service or re-embedding.
```

### Prompt 6: work orders and approval (done 25 December 2026)

```text
Phase 4. First propose a short plan covering: work-order states and who may make each change
(including submit, list, and revise after rejection, which the guide's API lacks), the MCP tool,
and the LangGraph pause for approval. Wait for my OK before coding.
The NestJS server must enforce approval, and record who decided and when.
```

Steps, each on its own branch:

| Step | What | Status |
|---|---|---|
| 4a | Migration `007`, work-order routes in NestJS, approval tests | Done 25 December 2026 |
| 4b | MCP server in `services/mcp-server`: create a draft, revise a draft, read a work order. No submit or approve tool. It calls NestJS with a short-lived token that works only on those three actions | Done 25 December 2026 |
| 4c | LangGraph agent: search, draft, check quotes, save through MCP, pause for the decision. State kept in Postgres. Give the AI service a database login without access to users and work orders. Small draft eval set | Done 25 December 2026 |
| 4d | Work-order list and review screens, and a working "Draft work order" button. A draft can take over 30 seconds when Gemini is busy: raise the proxy time limit in `next.config.ts` | Done 25 December 2026 |
| 4e | Full browser test as technician and supervisor. The main path was already run in 4d; left: expired login, a busy Gemini, a problem the manual does not cover, a supervisor's own edits | Done 25 December 2026 |

Work-order states, enforced by NestJS. Database triggers repeat the approval rules and the allowed state changes, but not who may edit or the quote check:

| Change | Who |
|---|---|
| New draft, with at least one quote that is in the manual | Technician |
| Edit a draft or rejected order | Its creator |
| Submit a draft or rejected order | Its creator |
| Edit an order that waits for approval | Supervisor |
| Approve (final), or reject with a reason | Supervisor, never on their own order |

### Prompt 7: containers and basic Kubernetes (done 27 December 2026)

```text
Phase 5. First propose a short plan in small steps, and wait for my OK before coding.
1. One Dockerfile each for apps/api, apps/web, services/ai-engine and services/mcp-server: small,
   not running as root, no .env copied in. Put all of them in infra/compose with the database.
   Run the migrations before the API starts. Add health checks and start order.
   Publish only the web app's port. FastAPI and the MCP server have no login of their own.
   Secrets come from the environment. The AI service must log in as fieldops_ai, and the
   passwords from the migrations and the seed script must not be used outside this computer.
   Traces and the manual need a volume.
2. Then basic Kubernetes manifests for a local cluster (check which one is installed): deployments,
   services, probes, resource limits, secrets, and a job for the migrations.
Test on a copy of the database: sign in, ask, draft, submit, approve, and restart the AI service
while a work order waits.
```

Steps, each on its own branch:

| Step | What | Status |
|---|---|---|
| 5a | Container-ready services: listen address, allowed host names, health checks, and a setup script that takes every password from the environment | Done 25 December 2026 |
| 5b | Four small Dockerfiles, not running as root, without `.env`, manuals or traces in the images | Done 27 December 2026 |
| 5c | `infra/compose/app.yml`: every service with its own database volume, only the web port published. The development database keeps its own file and port 5433. Full test on a copy of the database | Done 27 December 2026 |
| 5d | Kubernetes manifests in `infra/k8s`, for the cluster in Docker Desktop (turned on for this step) | Done 27 December 2026 |
| 5e | Full test on the cluster, all tests again, documents | Done 27 December 2026 |

### Phase 6: safety checks (done 30 December 2026)

This is a portfolio project: the code is on GitHub and the app runs on one computer. It uses only free components.
So the private cloud and SSO are dropped, and only what matters for the code stays:

| Step | What | Status |
|---|---|---|
| 6a | The code refuses a draft that works on the equipment before the power is locked out | Done 30 December 2026 |
| 6b | A limit on sign-in attempts | Done 30 December 2026 |

Optional, later: SSO with Keycloak, which is free and runs in the local cluster. NestJS would check its token and still
read the role from our database. If the app is ever put online, first solve the points in `docs/PROJECT_LOG.md`: an
httpOnly cookie, HTTPS, a database role for the API, network policies, how long traces are kept, tested backups.

### Prompt 8: README, diagrams, demo video and case study (phase 7, done 30 December 2026 except the recording)

The results are `README.md`, `docs/SETUP.md`, `docs/DEMO.md`, `docs/CASE_STUDY.md` and `LICENSE` (MIT). Left: record the
video with the script, and link it from the README.

```text
Phase 7. The repository is public on GitHub, for my profile. Write for a hiring manager with five minutes,
who cannot try the app online. Use only free tools. First show me an outline, and wait for my OK.
1. README: start with what the app does, one screenshot, an architecture diagram and an approval-flow
   diagram drawn from the code as it is now, and real eval numbers from docs/PROJECT_LOG.md. Setup comes after that.
2. A script for a 3-minute demo: cited answer, a question the manual does not cover, draft, reject, revise, approve.
3. A one-page case study with the decisions. Name the limits honestly.
4. A LICENSE file: ask me which one (MIT is common).
The manual belongs to Xylem (Goulds): never commit it, and check its terms before a page of it appears
in a screenshot or the video. Run the full evals once before quoting numbers: they use Gemini's free tier.
```
