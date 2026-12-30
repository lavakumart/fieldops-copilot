# FieldOps Copilot

A technician asks about a pump and gets an answer with the manual page and the exact words that support it. If the job
needs doing, the copilot drafts a work order from the same manual. Only a supervisor can approve it, and that rule is
enforced by the server and the database, not by a prompt.

![The chat answers a question about a leaking pump. A panel beside the answer shows the cited page and quote.](docs/images/chat.png)

*Quote from the G&L Series A-C 9100 instruction manual, © 2019 Xylem Inc.*

This is a portfolio project with made-up users and equipment and a real pump manual. It runs on one computer, uses free
tools, and is not online. To see how it was thought through, read the [one-page case study](docs/CASE_STUDY.md) or the
[3-minute demo script](docs/DEMO.md).

## How it is built

```mermaid
flowchart LR
    B["Browser"] --> W["Web app<br/>Next.js"]
    W -->|"/api/*"| A["API<br/>NestJS<br/>login, roles, work orders"]
    A -->|"questions, draft requests"| S["AI service<br/>FastAPI + LangGraph<br/>search, answers, drafting agent"]
    S -->|"answers, embeddings"| G["Gemini<br/>free tier"]
    S -->|"create, revise, read"| M["MCP server<br/>work-order tools"]
    M -->|"short-lived agent token"| A
    A --> D[("Postgres + pgvector")]
    S -->|"manuals and agent state only"| D
```

The browser talks only to the web app. The AI service has its own database login, which cannot read users or work
orders. To save a draft, the agent has to go through the MCP server and the API, like any other caller.

## How a work order gets approved

```mermaid
flowchart LR
    N(["Technician, or the copilot for them"]) -->|writes| D["Draft"]
    D -->|creator submits| P["Waiting for approval<br/>a supervisor may edit it"]
    P -->|supervisor approves| A["Approved<br/>cannot be changed"]
    P -->|supervisor rejects with a reason| R["Rejected<br/>creator or copilot revises it"]
    R -->|creator submits again| P
```

Nobody can approve their own order. Every change needs the version the person saw, so nobody approves an edit they have
not read. After saving a draft, the agent pauses. Its state is in Postgres, so it survives a restart, and it reads the
decision from the API itself.

## Results

One full run on 30 December 2026, on one 60-page manual:

| Check | Result |
|---|---|
| Chat: the expected page is cited | 42 of 43 questions |
| Chat: the answer contains the expected fact | 42 of 43 questions |
| Chat: refuses what the manual does not cover | 5 of 5 questions |
| Chat: average time per answer | 4.1 seconds |
| Work-order drafts that pass their checks | 7 of 9 cases |

Three questions or cases were repeated because Gemini was unavailable. The misses:

- **Chat:** for one torque value, the model joined the table's heading and a row into one quote. That is not word for word in
  the manual, so the check dropped it, and the app said it could not verify an answer.
- **Drafts:** one revision left out the bearing check the supervisor had asked for. One draft for a hot bearing stopped
  after the temperature check and the lockout.

I wrote these questions and tuned the app on them, so the scores show that known cases still work. They do not predict
how it does on new questions or other manuals. The checks are in [`evals`](services/ai-engine/evals).

## Where to look in the code

- [`ask.py`](services/ai-engine/ask.py): search, streaming, and `verify()`, which drops citations whose quote is not on the page.
- [`agent.py`](services/ai-engine/agent.py): the drafting agent, and `lockout_fault()`, which refuses work before the lockout.
- [`007_work_order_approval.sql`](apps/api/migrations/007_work_order_approval.sql): the approval rules as database triggers.
- [`server.py`](services/mcp-server/server.py) of the MCP server: three tools, and on purpose none to submit or approve.
- [`work-orders.test.ts`](apps/api/test/work-orders.test.ts): the approval rules as tests.

## Limits

- It knows one manual, and the drafts are always for one pump.
- The quote check proves that the words are in the manual, not that the answer reads them correctly.
- The lockout check looks for known words, so a step in other words could pass. A person must read every draft.
- It depends on a free model service, which is sometimes overloaded.
- It is not hardened for the internet: there is no HTTPS or single sign-on.

The [case study](docs/CASE_STUDY.md) says more, and the [project log](docs/PROJECT_LOG.md) lists every known issue.

## Run it

You need Docker, Node 24, a free Gemini API key and a PDF manual of your own. From the project root:

1. `node infra/compose/make-env.mjs` makes `infra/compose/.env` with random passwords. Add your Gemini key to it.
2. `docker compose -f infra/compose/app.yml up -d --build`
3. Put the manual in `data` and load it: `docker compose -f infra/compose/app.yml exec ai-engine python ingest.py /manuals/pump-manual.pdf`

Open http://localhost:8080 and sign in as `technician@fieldops.example` or `supervisor@fieldops.example`. Their passwords
are in `infra/compose/.env`.

[docs/SETUP.md](docs/SETUP.md) covers development, Kubernetes and the tests. The [roadmap](docs/ROADMAP.md) shows how the
project was built, phase by phase.

## License

The code is under the [MIT License](LICENSE). The pump manual belongs to Xylem Inc. It is not in this repository and the
license does not cover it.
