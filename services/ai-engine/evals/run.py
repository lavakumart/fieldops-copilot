"""Score ask() on evals/questions.json. Run from services/ai-engine:

python evals/run.py            the full answers, about 3 minutes
python evals/run.py --retry    only the questions that ended in an error last time, keeping the other results
python evals/run.py --search   only the search, a few seconds and no answer model
"""
import json
import re
import sys
import time
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))
from ask import AskError, ask, search, search_extracts  # noqa: E402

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


def score_search(questions: list):
    """Rank of the first chunk from an expected page. Steadier than answers, which vary between runs."""
    ranks = {"Manual's wording": [], "Other wording": []}
    for q in questions:
        if "pages" in q:
            pages = [page for _, page, _ in search(q["question"])]
            rank = next((i for i, page in enumerate(pages, 1) if page in q["pages"]), None)
            ranks["Other wording" if q["type"] == "other_wording" else "Manual's wording"].append(rank)
            tables = [page for _, page, _ in search_extracts(q["question"], "table", 3)]
            table = next((f", table {i}" for i, page in enumerate(tables, 1) if page in q["pages"]), "")
            print(f'{q["id"]:<24} rank {rank or "not found"}{table}')
    print(f"\n{'Right page in the':<18} top 1  top 3  top 5  top 10  mean reciprocal rank")
    for name, found in ranks.items():
        tops = "".join(f"{sum(r is not None and r <= top for r in found):>4}/{len(found)}" for top in (1, 3, 5, 10))
        print(f"{name:<18}{tops}   {sum(1 / r for r in found if r) / len(found):.3f}")


def rate(rows: list, key: str) -> str:
    values = [r[key] for r in rows if key in r]
    return f"{sum(values)}/{len(values)}"


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    questions = json.loads((HERE / "questions.json").read_text(encoding="utf-8"))
    if sys.argv[1:] == ["--search"]:
        return score_search(questions)
    questions = [q for q in questions if q["type"] != "other_wording"]  # these only test the search
    last = {}
    if sys.argv[1:] == ["--retry"]:
        last = {r["id"]: r for r in json.loads((HERE / "last_run.json").read_text(encoding="utf-8")) if "error" not in r}
    rows = []
    for q in questions:
        if q["id"] in last:
            rows.append(last[q["id"]])
            continue
        time.sleep(PAUSE)
        row = score(q)
        rows.append(row)
        checks = {k: row[k] for k in ("retrieved_hit", "cited_hit", "fact_found", "refused", "error") if k in row}
        print(f'{q["id"]:<24} {row.get("seconds", "-")}s  {checks}', flush=True)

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
