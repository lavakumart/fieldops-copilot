"""Score ask() on evals/questions.json. Run from services/ai-engine: python evals/run.py"""
import json
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from ask import AskError, ask  # noqa: E402

PAUSE = 2  # seconds between questions, for Gemini's per-minute limits


def score(q: dict) -> dict:
    row = {"id": q["id"], "type": q["type"], "question": q["question"]}
    start = time.perf_counter()
    try:
        result = ask(q["question"])
    except AskError as e:
        return row | {"error": str(e)}
    row |= {"seconds": round(time.perf_counter() - start, 1), **result}
    if q["type"] == "not_covered":
        return row | {"refused": not result["covered"]}
    return row | {
        "retrieved_hit": any(r["page"] in q["pages"] for r in result["retrieved"]),
        "cited_hit": any(c["page"] in q["pages"] for c in result["citations"]),
        "fact_found": result["covered"] and bool(re.search(q["expect"], result["answer"], re.I)),
    }


def rate(rows: list, key: str) -> str:
    values = [r[key] for r in rows if key in r]
    return f"{sum(values)}/{len(values)}"


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    questions = json.loads((HERE / "questions.json").read_text(encoding="utf-8"))
    rows = []
    for i, q in enumerate(questions):
        if i:
            time.sleep(PAUSE)
        row = score(q)
        rows.append(row)
        checks = {k: row[k] for k in ("retrieved_hit", "cited_hit", "fact_found", "refused", "error") if k in row}
        print(f'{q["id"]:<22} {row.get("seconds", "-")}s  {checks}', flush=True)

    done = [r for r in rows if "error" not in r]
    kept = sum(len(r["citations"]) for r in done)
    total = kept + sum(r["dropped_citations"] for r in done)
    print(f"\nPage retrieved:      {rate(rows, 'retrieved_hit')}")
    print(f"Page cited:          {rate(rows, 'cited_hit')}")
    print(f"Expected fact found: {rate(rows, 'fact_found')}")
    print(f"Citations valid:     {kept}/{total} (invalid ones are removed before the user sees them)")
    print(f"Correct refusals:    {rate(rows, 'refused')}")
    if done:
        print(f"Average seconds:     {sum(r['seconds'] for r in done) / len(done):.1f}")
    print(f"Errors:              {len(rows) - len(done)}/{len(rows)}")
    for r in done:
        if r["type"] == "safety":
            print(f'\nRead this safety answer yourself ({r["id"]}):\n{r["answer"]}')

    (HERE / "last_run.json").write_text(json.dumps(rows, indent=2, ensure_ascii=False), encoding="utf-8")
    if len(done) < len(rows):
        sys.exit(1)


if __name__ == "__main__":
    main()
