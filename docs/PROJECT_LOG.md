# Project log

A summary of our discussions, not a word-for-word transcript. Newest work goes at the bottom of each section.

## Session of 24 December 2026

1. **API key error.** `ask.py` was reported as failing on an API key. The file was not in the repo, and `ingest.py` used the OpenAI client, which needs `OPENAI_API_KEY`, while `.env` held `GOOGLE_GEMINI_API_KEY`.
   - Fix: `config.py` points the OpenAI SDK at Gemini's OpenAI-compatible endpoint. `.env` was not changed.
   - `ask.py` was written, and `ingest.py` was moved to Gemini embeddings with waiting for rate limits.
   - The pump manual was loaded: 142 chunks from 56 pages with text (60 pages in the PDF).
2. **Run the app locally.** Added `server.py` (FastAPI), a plain web page, `README.md` and `.claude/launch.json`. Tested in the browser at http://localhost:8000.
3. **First push.** The user committed and pushed the working app to `main` (`f5f7101`).
4. **Design review.** Read the project guide (v1.0) and the Figma document, compared them with the code, and wrote `docs/ROADMAP.md` and `CLAUDE.md`.
5. **Phase 1b.** `ask()` returns JSON with citations whose quotes are checked against the retrieved text. Added `test_ask.py` and an 11-question eval set.
   - Final run: page cited 9/9, expected fact 9/9, refusals 2/2, average 1.9 s.
   - Earlier runs had errors from Gemini overloads and one vibration answer with no verifiable citation. After the fixes, vibration passed 8 of 8 repeats.
6. **Phase 2, part 1.** Added the NestJS app in `apps/api` with `POST /auth/login`, a role guard, SQL migrations and seed data.
   - The 142 chunks were linked to `documents`; a checksum of their ids, text and embeddings was the same before and after.
   - 10 API tests and 3 Python tests pass. Evals: page cited 9/9, expected fact 9/9, refusals 2/2, average 3.3 s.
   - `ingest.py` now needs the migrations. It was tested on a scratch database with fake embeddings, so the manual was not re-embedded.
7. **Phase 2, part 2.** Answers stream over SSE: FastAPI `POST /api/ask/stream`, relayed by NestJS `POST /chat`, which needs a token.
   - Checked with curl: a cited answer streams with a token, 401 without one, 503 when the AI service is stopped.
   - If the caller leaves, the relay and the Gemini request stop.
   - 16 API tests and 9 Python tests pass. Evals are unchanged: page cited 9/9, expected fact 9/9, refusals 2/2, average 3.3 s.
8. **Phase 2, part 3.** Added the Next.js app in `apps/web` with the login and Copilot chat screens, built from the live Figma file. Removed the plain page and the open `/api/ask` route.
   - Tested in the browser at 1280, 768 and 375 px: wrong password, both roles, streamed answer, switching sources, question not covered, API stopped, Gemini overloaded, rejected token.
   - Found and fixed: Next.js compressed the stream and held it until the end. NestJS now sends `no-transform`.
9. **Phase 3a and 3b: evals and hybrid search.** 30 eval questions, plus 12 in other words that only test the search. Keyword search (migration `004`) is combined with vector search. No re-embedding.
   - Vector to hybrid, same citation check: page retrieved 23/26 to 25/26, page cited 22/26 to 25/26, expected fact 23/26 to 25/26, refusals 4/4 both.
   - Found on the way: a quote that skipped words with "..." was rejected, so a right answer was lost. It is now accepted if every piece is in the passage word for word and in order.
   - 17 API tests and 10 Python tests pass.
10. **Phase 3c: tables and boxed warnings.** `extracts.py` reads 29 tables cell by cell and 38 boxed warnings (migrations `005` and `006`). The 3 best tables and 2 best warnings are sent along with the 10 passages. They are found by keyword, so nothing was re-embedded.
   - 13 table questions, 3 tries each: 23/39 to 39/39 right. Before, it gave wrong values, such as dimension A = 26 instead of 13.50.
   - "Can I run the pump with the coupling guard off?": 0/3 to 3/3.
   - Full set, now 48 questions: page cited 43/43, expected fact 42/43, refusals 5/5, average 3.1 s. Run in two parts because the Gemini quota ran out. One right answer ("0 seal cages") was first marked wrong by the test pattern.
   - 18 API tests and 15 Python tests pass.
11. **Phase 3d: reranking, tested and left out.** The model now gets 8 passages instead of 10.
   - Tested two free local models (MiniLM and Jina turbo, 0.4 to 0.6 s per question). Jina was better: right page in the top 5 for 52/55 questions, from 48/55.
   - Answers did not gain from it. On the 4 hardest questions, 4 tries each, Jina with 7 passages and plain search with 8 both scored 15/16. With 5 plain passages, 3 of those 4 failed every time.
   - Full set with 8 passages: page cited 43/43, expected fact 43/43, refusals 5/5. Average 4.5 s, with Gemini overloaded twice.
12. **Phase 3e: tracing.** Every question leaves one record in `services/ai-engine/traces`: passages found, time per step, each model tried with its raw reply, tokens and outcome. `tracing.py` lists them or shows one.
   - Checked with live questions: answered, not covered, a fallback after a Gemini 503, and a caller who left early. Embedding took about 0.5 s and the search under 0.1 s; most of the time is Gemini writing.
   - 19 Python tests pass. Search ranking was run, but not the full evals: prompt, search and models did not change, and the free quota is limited.
13. **Phase 4a: work orders and approval.** Agreed the phase 4 plan (steps in the roadmap). Added migration `007` and the NestJS routes: `GET /equipment`, and under `/work-orders`: list, read, create, edit, submit, approve, reject.
   - Every change names the version the user saw; an outdated one gets 409. Each change adds a history record with who, when, their role and the content at that moment.
   - 33 API tests pass. The full flow was also run on a temporary copy of the database with real manual quotes, so the local database has no test work orders.
14. **Phase 4b: MCP server.** `services/mcp-server` has three tools: `create_draft`, `revise_draft`, `get_work_order`. It passes the caller's token to NestJS and has no database access.
   - NestJS can make a 5-minute agent token (`agentToken()` in `auth.service.ts`). It creates a draft, or reads and revises one named work order. All other routes refuse it.
   - Migration `008`: the history shows what the agent did, and keeps the reasoning and sources of each version.
   - 34 API tests and 9 MCP tests pass. The chain from MCP client to NestJS was also run on a temporary copy of the database, with a real manual quote, an invented one, an outdated version and a false token.
15. **Phase 4c: drafting agent.** `agent.py` in the AI service is a LangGraph run: search, draft, save through MCP, pause, then revise or end. New routes: `POST /work-orders/draft` and `POST /work-orders/:id/revise`.
   - Migration `009`: `agent_run` makes a repeated save return the same draft, and the role `fieldops_ai` can reach the manuals and its own schema `agent`, but not users or work orders.
   - The full chain was run on a temporary copy of the database, with the AI service restarted during the pause: draft, reject, revise, submit, approve. The agent's token was not in the saved state, and the state was gone after approval.
   - Reading the drafts found what the first checks missed: hands-on work without a lockout step. The manual's lockout and isolation warnings are now always sent along, and the eval requires lockout.
   - `gemini-flash-lite-latest` failed both repeats, and one draft told people to unlock the power. `gemini-3.5-flash-lite` had lockout in every draft it wrote.
   - Final draft eval: 6/6, with one case repeated because Gemini was unavailable. 37 API, 31 AI-service and 9 MCP tests pass. Search ranking was run, and one chat question answered; the full chat evals were not, because its prompt, search and models did not change.
16. **Phase 4d: work-order screens.** `/work-orders` lists the orders, `/work-orders/:id` shows one with its task, sources and history, and "Draft work order" in the chat works for technicians.
   - Run in the browser on a temporary copy of the database: draft, edit, submit, reject with a reason, revise with the copilot, submit, approve. An approval on an outdated page was refused with a "Reload" button. Checked at 1280, 768 and 375 px.
   - This also repeated the full agent chain after the prompt and model changes of 4c. The agent's saved state was gone after the approval.
   - With the MCP server stopped, drafting ends with a clear message.
   - 5 web tests pass. The API and Python code did not change.
17. **Phase 4e: final checks. Phase 4 is complete.** Run in the browser on a temporary copy of the database: a supervisor's own edits, a question that needs no work order, Gemini unavailable, and an expired login. This found four faults, now fixed:
   - The agent drafted a work order for "What is part number 3-402-0?". It now refuses plain questions.
   - A revised draft said "Unlock power to the driver" in the middle of a repair, copied from the first-start check on page 26. Repairs no longer see that passage, and the code refuses such a draft.
   - The oil-change draft refilled the oil without putting the drain plug back, because the procedure continues on page 45. Drafts now also get the start of the next page when a procedure runs on.
   - An expired login led to the login page without a reason. It now says so.
   - Draft eval with the final prompt: all 7 cases right, vibration 4 of 4, one case repeated because Gemini was unavailable. The oil-change case now also accepts pages 44 and 45, where the procedure is, and requires the plug to go back before filling. Tests: 34 AI-service, 5 web.
18. **Phase 5a: services ready for containers.** New settings `HOST` (API) and `MCP_ALLOWED_HOSTS` (MCP server); without them both work as before. New health checks: `GET /health` on the API, which fails until the tables exist, and on the MCP server.
   - `npm run db:setup` runs the migrations and sets the passwords of both users and `fieldops_ai` from the environment. It refuses missing, short, repeated and public passwords before it changes anything.
   - Run on a temporary copy of the database: the new passwords work, the public one is refused, and `fieldops_ai` cannot read users. 40 API, 34 AI-service, 10 MCP and 5 web tests pass. No Gemini calls.
19. **Phase 5b: Dockerfiles.** One each for the API, web app, AI service and MCP server (306, 321, 455 and 239 MB). They run as user 1000, and the AI service can write only to `traces`. The API image also runs `scripts/setup.ts`.
   - No value from the local `.env` files is in any image or its build history, and no manual, trace, test or `.env` file.
   - Started together on a temporary copy of the database, with a fake Gemini key: login and work orders through the web app, the MCP tools under the name `mcp-server`, and a trace on a volume. A Gemini error reached the caller as a message. A real answer and draft follow in 5c.
20. **Phase 5c: the whole app with one Compose command.** `infra/compose/app.yml` starts the database, a setup job, API, MCP server, AI service and web app in that order, in about 20 seconds once the images exist. `make-env.mjs` makes the passwords, `copy-dev-data.mjs` copies the development database.
   - Full test on a copy of the database, through the web port: sign in, cited answer (2 s), draft (3 s), submit, restart the AI service while the order waits, a technician refused, a supervisor approves. The agent's saved state was gone afterwards.
   - The web container reaches only the API. The AI service cannot read users or work orders. An empty database, a second start, a public password and a missing development database were also tried.
21. **Phase 5d: Kubernetes manifests.** `infra/k8s` has one file per service and a migration job. `start.mjs` applies them in order on the cluster in Docker Desktop (kubeadm, 1.34) with the passwords from `infra/compose/.env`: about 20 seconds.
   - Run in a test namespace on a copy of the database: login through the web app, the MCP tools, the AI service refused on users and work orders, a removed database pod, a second start with traces and manual kept, and a public password refused before any service starts.
   - Pods run as normal users and pass the "restricted" security check. They use 25 to 115 MB each. No Gemini calls; the full test follows in 5e.
22. **Phase 5e: final checks. Phase 5 is complete.** Full test on the local cluster, on a copy of the database: sign in, cited answer (2 s), draft (3 s), submit, replace the AI service's pod while the order waits, a technician refused, a supervisor approves, saved agent state gone. All tests pass: 40 API, 34 AI-service, 10 MCP, 5 web.
   - Reading the draft found a fault that the checks do not catch: see the mechanical seal in the known issues. The chat and draft evals were not run, because prompts, search and models did not change in this phase.
23. **Fix: steps for the wrong kind of shaft seal.** Drafts for a leaking mechanical seal no longer replace packing.
   - Cause: the search finds passages about both kinds, and the drafting model sometimes used the wrong ones (1 of 5 drafts). Forbidding it in the prompt did not work: 2 of 6 were still wrong.
   - Now `one_seal()` in `agent.py` leaves out passages about only the other kind when the problem names one. For a mechanical seal the request also asks for steps that name it and fit the new parts; without that, drafts stopped at "replace worn parts". A problem that names both kinds or neither, such as "the shaft seal leaks", is not filtered.
   - Two new draft cases, `mechanical-seal` and `packing`. All 13 seal drafts with the final request were right. The requests for the other eight cases, `packing` included, are exactly the same as before.
24. **Phase 6: safety checks for drafts and sign-in.** Phase 6 is smaller than planned: see the decisions.
   - `lockout_fault()` in `agent.py` finds work on the equipment before the lockout step, or no lockout at all. The model may correct such a draft once, then the next model tries; otherwise there is no draft and the technician is told why. Only a task of nothing but readings needs no lockout.
   - Replayed on 140 saved drafts: it flagged 12, all of them really unsafe, for example removing a plug or replacing packing first. In the draft evals every draft had the lockout first; `revision` still skipped the bearing check (a known issue).
   - After 5 wrong passwords an email waits 15 minutes, also with the right password. Unknown emails are treated the same. 42 API and 37 AI-service tests pass.
25. **Phase 7: README, demo script, case study and license.** The README now starts with what the app does, a screenshot, two diagrams and results. The setup steps moved to `docs/SETUP.md`.
   - Full chat evals: page retrieved 43/43, page cited 42/43, expected fact 42/43, refusals 5/5, average 4.1 s. One question was repeated because Gemini was unavailable. The miss is `capscrew-torque`: the right page was found, but the quote was not word for word, so the app said it could not verify an answer.
   - Draft evals: 7/9, with `bearing-hot` and `oil-change` repeated because Gemini was unavailable. `revision` skipped the bearing check again, and `bearing-hot` stopped after the temperature check and the lockout.
   - The demo was run in a browser on a separate copy of the app: cited answer, question not covered, draft, submit, reject, revise, approve. Gemini was unavailable for three of the drafts and revisions; trying again worked. The video is not recorded yet.

## Decisions

| Date | Decision | Reason |
|---|---|---|
| 24 Dec 2026 | One PostgreSQL database for app data and vectors | From the guide: fewer services to run |
| 24 Dec 2026 | Human approval for every work order | From the guide: safety and accountability |
| 24 Dec 2026 | Gemini through the OpenAI SDK (the guide says OpenAI or Anthropic) | The available key is Gemini; the SDK keeps a later switch small |
| 24 Dec 2026 | `gemini-embedding-2` at 1536 dimensions | Fits the existing `vector(1536)` column |
| 24 Dec 2026 | Flash-Lite first, then 3.5 Flash-Lite, then Flash | Flash was often overloaded (503) during testing |
| 24 Dec 2026 | Do not use `gemini-3.1-flash-lite` | It added safety warnings that were not in the excerpt |
| 24 Dec 2026 | Send 10 passages to the model (the guide says 5) | The best vibration passage ranks 9th; phase 3 reranking should allow fewer |
| 24 Dec 2026 | Every NestJS route needs a token unless marked `@Public()` | A forgotten guard then refuses access instead of granting it |
| 24 Dec 2026 | Plain SQL migrations with a small runner, no ORM | The Python service shares the tables, so the SQL is the common reference |
| 24 Dec 2026 | `chunks` keeps `file_name` next to `document_id` | Search and citations use it; no change to `ask.py` queries |
| 24 Dec 2026 | Stream the text first, then replace it with the checked answer in the `result` event | Quotes can only be checked once the whole reply has arrived |
| 24 Dec 2026 | `ask()` reads the same stream as the chat | The evals then test what users get |
| 24 Dec 2026 | The browser calls `/api/*` on the web app, which passes it to NestJS | One address, so no CORS setup |
| 24 Dec 2026 | The token is kept in `sessionStorage` | Works with the existing Bearer login; ends when the tab closes. Consider an httpOnly cookie before leaving localhost |
| 24 Dec 2026 | The product name is "FieldOps Copilot" | The live Figma file uses it; only the older Word document says "Maintenance Copilot" |
| 24 Dec 2026 | Keyword search counts for half in the combined ranking | Full weight scored higher on the manual's own wording but lost pages when the question used other words |
| 25 Dec 2026 | `pdfplumber` for tables, next to `pypdf` for text | Free and local; it reads merged cells and empty columns, which plain text loses |
| 25 Dec 2026 | Tables and warnings are extra passages found by keyword only | No embedding cost, and they do not push normal passages out |
| 25 Dec 2026 | Send 8 passages, no reranker | Same answers as a local reranker without its model, packages and half a second. With 10 passages, similar table rows were mixed up more often |
| 25 Dec 2026 | Traces are local JSON lines files, no tracing service | Free, no new package, still written when the database is down, and questions stay on this computer |
| 25 Dec 2026 | Approval rules are checked in NestJS and again by database triggers | A mistake in one place, or other code writing to the table, still cannot approve a work order |
| 25 Dec 2026 | Work-order routes read the role from the database, not the token | A token keeps an old role for up to an hour |
| 25 Dec 2026 | NestJS checks each quote against the manual again | The server does not have to trust the agent or the browser |
| 25 Dec 2026 | The MCP server has its own Python environment | It will be its own container, and its packages stay apart from the AI service |
| 25 Dec 2026 | The MCP tools leave out names and email addresses | The agent does not need them, and what it reads goes to Gemini |
| 25 Dec 2026 | The agent reads the decision from NestJS after each pause; nobody tells it | A false "approved" message to the agent then has no effect |
| 25 Dec 2026 | A rejection does not wake the agent; the technician asks for a revision | They may prefer to edit it themselves, and it saves Gemini calls |
| 25 Dec 2026 | Drafts use their own model list, without the smallest model | No draft is better than an unsafe one |
| 25 Dec 2026 | Approve, reject and submit are blocked while there are unsaved edits | The decision covers what is saved, so the screen must show the same |
| 25 Dec 2026 | A draft that restores power or jogs the motor is refused in code, unless the problem is about starting or rotation | The same prompt gave safe and unsafe drafts on different runs, so a prompt alone is not enough |
| 25 Dec 2026 | The containers get their own Compose file and database volume | The development database keeps port 5433 and its data, and the app publishes only the web port |
| 25 Dec 2026 | The MCP server lists the names it may be called by, instead of dropping the check | The check stops a web page from reaching it under another name |
| 27 Dec 2026 | Each `.dockerignore` leaves out everything and lists what to include | A new secret or data file then stays out of the image by default |
| 27 Dec 2026 | The setup job runs at every start | New migrations and changed passwords then need no extra step |
| 27 Dec 2026 | The web app is on its own network with the API | It cannot reach the services that have no login |
| 27 Dec 2026 | A small start script applies the manifests | Kubernetes has no start order: the migrations must finish before the API starts |
| 27 Dec 2026 | On the cluster the web app is reached with `kubectl port-forward` | Nothing is published, and only this computer can connect |
| 30 Dec 2026 | Free components only, no cloud deployment, no SSO | It is a portfolio project: the public repository is what people see |
| 30 Dec 2026 | The sign-in limit counts per email, not per address | Every request reaches the API through the web app, so all addresses look the same |
| 30 Dec 2026 | MIT license for the code | Short and well known; the manual is not covered by it |
| 30 Dec 2026 | No manual pages, figures or tables in the screenshot or video, only the short quotes the app shows, with credit | Xylem's website terms allow copies for non-commercial use, but not public display |

## Known issues

- The lockout check knows a list of words for work on the equipment, such as remove, adjust and drain. A step in other words could still come before the lockout. A draft that is refused twice leaves the technician without one.
- Drafts for a mechanical seal go from isolating the pump to fitting the new seal, without steps to take the old one out: the manual describes disassembly only for pumps with packing (page 35). The technician has to add them.
- The manual itself says "200–4000 hours" for the longer oil-change period (page 31), and answers repeat it.
- On the cluster every pod can reach every other one, including the AI service and MCP server. Compose separates them. Add network policies if the app is ever put online, on a cluster that enforces them.
- In containers the API still logs in to the database as `postgres`, as in development, which can switch the approval triggers off. Give it its own role before the app leaves this computer.
- Building the web image needs internet: Next.js downloads the Inter font from Google. The first builds failed when the connection dropped; build again if that happens.
- The API address is fixed when the web image is built (`http://api:3000`). For another name, build with `--build-arg API_URL=...`.
- An expired login loses unsaved edits on a work order.
- After a rejection, the revised draft may cover a point only loosely, for example "check the bearings" by vibration readings alone. The draft case `revision` failed this way in 3 of 4 runs on 27 Dec 2026.
- A draft for a hot bearing can stop after the temperature check and the lockout, without the work on the bearing. The draft case `bearing-hot` failed this way on 30 Dec 2026.
- Leaving the chat for another screen clears the conversation.
- The chat always drafts for P-101. The equipment can be changed on the draft, but the agent wrote it for the pump.
- The list does not update by itself: open it again to see new work orders.
- Read every draft before submitting it. Steps can be in the wrong order, for example vibration readings after the lockout although the pump must run for them.
- Drafting fails with a message when both draft models are unavailable. This happened once in the final eval.
- The agent refuses equipment that the manual is not for, but only because the prompt says so. Link manuals to equipment types when there are more manuals.
- Trace files hold every question and reply, and are never deleted automatically. Decide how long to keep them before the app leaves localhost.
- Similar part numbers can be mixed up: with 10 passages, 3-904-9 was answered from the row of 1-904-9 in 4 of 9 tries. With 8 it was right 5 of 5 times, but check the number in the cited row.
- The page number of a table or warning is right, but a cited table row is shown with " | " between cells, and merged cells are repeated. It is not the printed layout.
- For 3 questions in other words the right page is only 6th or 7th of the 8 passages sent, so do not send fewer. With more manuals this gets tighter: measure again and reconsider a reranker.
- One test answer listed "test flanges for leakage with flame or match" (manual p. 48) as a safety warning. The manual limits it to non-explosive liquids and areas. Use this as an eval case.
- The manual has no dedicated vibration entry, so answers to that question are inferred from related faults.
- The citation check proves a quote is in the manual, not that the answer interprets it correctly.
- Some answers lack an inline `[1]` marker, although the source is still listed.
- The flame-test answer refuses a flame on crude oil, but some versions quote the permitted case first. Read safety answers yourself.
- Page numbers are PDF pages. The manual's printed numbers are 2 lower (PDF page 29 is printed as 27).
- FastAPI on port 8000 has no login of its own; only NestJS should call it. Keep the app on localhost.
- Streamed text is unchecked until the `result` event. The chat screen says so while it is being written, then replaces it.
- The model sometimes cites one short quote for several different claims, so the quote proves only one of them. Look at this in phase 3.
- Each question stands alone: the model does not see earlier questions in the chat.
- The chat heading "Pump P-101" is fixed, as in the design. There is no equipment choice yet.
- When Gemini is overloaded, an answer or an error can take over 20 seconds.
- The limit on sign-in attempts is kept in memory: a restart clears it. Anyone who knows an email address can also lock it for 15 minutes.
- A token lasts one hour and carries the role, so a role change takes effect at the next login.
- An older `services/ai-engine/.env` may still log in as `postgres`, which can switch the approval triggers off. Use the login from `.env.example`.
- The quote check exists twice, in `ask.py` and in `apps/api/src/work-orders/citations.ts`. Change both together.
- Work orders cannot be deleted or cancelled through the API. An approved one and its history cannot be removed at all.

## Open questions

- Answered: the live Figma file has all four screens, including Work order review and Documents. The Word document shows only two.
- Answered in phase 4a (see the states in the roadmap): the guide's API has no way to submit a draft, list work orders, or let a technician revise a rejected one (`PATCH` is supervisor only).
