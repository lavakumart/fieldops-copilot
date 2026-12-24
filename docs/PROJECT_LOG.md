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

## Known issues

- One test answer listed "test flanges for leakage with flame or match" (manual p. 48) as a safety warning. The manual limits it to non-explosive liquids and areas. Use this as an eval case.
- The manual has no dedicated vibration entry, so answers to that question are inferred from related faults.
- The citation check proves a quote is in the manual, not that the answer interprets it correctly.
- Some answers lack an inline `[1]` marker, although the source is still listed.
- The flame-test answer refuses a flame on crude oil, but some versions quote the permitted case first. Read safety answers yourself.
- Page numbers are PDF pages. The manual's printed numbers are 2 lower (PDF page 29 is printed as 27).
- The NestJS API has a login, but the page and FastAPI on port 8000 do not use it yet. Keep the app on localhost.
- Streamed text is unchecked until the `result` event. The chat screen must mark it as provisional, clear it on `reset`, and show the `result` answer instead.
- FastAPI has no login of its own and still serves the old page. Remove the page and `/api/ask` in part 3, so the browser talks only to NestJS.
- Login has no limit on repeated attempts. Add one before the app leaves localhost.
- A token lasts one hour and carries the role, so a role change takes effect at the next login.
- The database checks that an approved work order names an approver, not that the approver is a supervisor. Decide this in phase 4.

## Open questions

- Product name: the guide says "Fieldops Copilot", the screens say "Maintenance Copilot".
- The Figma document contains only the Login and Copilot chat screens. The Work order review and Documents screens still need a design, or need checking in the Figma file.
- The guide's API has no way to submit a draft, list work orders, or let a technician revise a rejected one (`PATCH` is supervisor only).
