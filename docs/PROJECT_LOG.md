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

## Decisions

| Date | Decision | Reason |
|---|---|---|
| 24 Dec 2026 | One PostgreSQL database for app data and vectors | From the guide: fewer services to run |
| 24 Dec 2026 | Human approval for every work order | From the guide: safety and accountability |
| 24 Dec 2026 | Gemini through the OpenAI SDK (the guide says OpenAI or Anthropic) | The available key is Gemini; the SDK keeps a later switch small |
| 24 Dec 2026 | `gemini-embedding-2` at 1536 dimensions | Fits the existing `vector(1536)` column |
| 24 Dec 2026 | Flash-Lite first, Flash as backup | Flash was overloaded (503) during testing |

## Known issues

- One test answer listed "test flanges for leakage with flame or match" (manual p. 48) as a safety warning. The manual limits it to non-explosive liquids and areas. Use this as an eval case.
- The manual has no dedicated vibration entry, so answers to that question are inferred from related faults.
- Citations are text written by the model. Nothing checks yet that a cited page was among the retrieved passages.
- There is no login. Keep the app on localhost.

## Open questions

- Product name: the guide says "Fieldops Copilot", the screens say "Maintenance Copilot".
- The Figma document contains only the Login and Copilot chat screens. The Work order review and Documents screens still need a design, or need checking in the Figma file.
- The guide's API has no way to submit a draft, list work orders, or let a technician revise a rejected one (`PATCH` is supervisor only).
