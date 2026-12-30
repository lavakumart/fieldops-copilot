# Demo script: 3 minutes

Rehearsed on 30 December 2026. Most answers took 1 to 3 seconds, and drafts and revisions 2 to 3 seconds, when
Gemini was available. The model words things a little differently each time, so read what is on screen before you speak.

## Before recording

1. Use a separate copy of the app, because approved work orders cannot be deleted. In PowerShell, from the project root,
   with the development database running and `infra/compose/.env` filled in:

   ```powershell
   $env:COMPOSE_PROJECT_NAME = 'fieldops-demo'; $env:WEB_PORT = '8090'
   node infra/compose/copy-dev-data.mjs
   docker compose -f infra/compose/app.yml up -d --build --wait
   ```

2. Open http://localhost:8090 in two browser windows. Sign in as `technician@fieldops.example` in one and
   `supervisor@fieldops.example` in the other. The passwords are in
   `infra/compose/.env`. Do this before recording, so no password is on screen.
3. Do one full practice run. If Gemini is overloaded, the app says "No Gemini model is available right now". Wait a
   minute and click again. Cut the wait from the video, or record later.
4. Show only the app. Do not open the PDF: Xylem's terms do not allow its pages to be shown publicly. Put this line in the
   video description: "Quotes from the G&L Series A-C 9100 instruction manual, © 2019 Xylem Inc."

## The script

| Time | Do | Say |
|---|---|---|
| 0:00 | Technician window, empty chat | "FieldOps Copilot answers maintenance questions from the equipment manual and drafts work orders. The rule behind it: the AI has to show its proof, and a person decides." |
| 0:15 | Ask: **How fast should a packed stuffing box drip once the packing has run in?** Point at the source panel. | "Forty to sixty drops a minute. Next to it are the page and the exact words. The code has checked that this quote really is on that page. If it were not, the citation would be dropped." |
| 0:40 | Ask: **What is the maximum allowed vibration in mm/s for this pump?** | "The manual gives no such limit. The app says so instead of guessing." |
| 0:55 | Ask: **The packing leaks too much while the pump runs. What should I do?** Then click **Draft work order**. | "Now a real fault. An agent searches the manual and writes a draft. If a draft works on the pump before the power is locked out, the code refuses it." |
| 1:20 | Open the draft. Show the lockout step and the sources, then **Submit for approval**. | "Every draft names its sources. The agent cannot submit or approve: it has no tool for that. The technician submits." |
| 1:40 | Supervisor window: **Work orders**, open the order, **Reject**. Reason: **High priority, please. Isolate the pump and relieve the pressure before the old packing comes out.** | "The supervisor knows a step is missing, and says so." |
| 2:00 | Technician window: open the order again, **Ask the copilot to revise**. Show the new step and the priority, then submit. | "The agent was paused in the database. It reads the rejection itself and revises the draft. The technician checks it and submits again." |
| 2:25 | Supervisor window: open the order again, **Approve**, scroll to **History**. | "Now it is approved and cannot be changed. The history shows who did what, including the copilot. The server and the database both enforce this, so no prompt can get around it." |
| 2:45 | Stay on the history | "The limits: one manual, a small test set, and drafts that still need a careful reader. The code, results and case study are on GitHub." |

## If something differs

- **The first draft already isolates the pump:** use this reason instead: "High priority, please. Check the shaft sleeve
  for scoring before the new packing goes in."
- **"Draft work order" is greyed out:** the last answer was "not covered". Ask the packing question again.
- **The page does not show the latest status:** open the work order again. The screens do not update by themselves.

## Afterwards

This deletes the demo copy with its database, and nothing else:

```powershell
docker compose -p fieldops-demo -f infra/compose/app.yml down -v
```

Then close that PowerShell window, so the demo name does not stay set.
