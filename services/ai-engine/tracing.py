"""One record per question: what was found, which models were tried, how long each step took.

Records are JSON lines in traces/<date>.jsonl, on this computer only. They hold the question and
the model's reply. Delete the files whenever you like.

python tracing.py         the last 20 questions
python tracing.py <id>    everything about one of them
"""
import json
import sys
import time
import uuid
from contextlib import contextmanager
from datetime import datetime
from pathlib import Path

TRACE_DIR = Path(__file__).with_name("traces")


def ms_since(start: float) -> int:
    return round((time.perf_counter() - start) * 1000)


class Trace:
    """Passed along explicitly: the server resumes a stream on different threads, which loses context variables."""

    def __init__(self, question: str, source: str):
        self.start = time.perf_counter()
        # "stopped" stays only if the caller leaves before there is a result or an error.
        self.data = {"id": uuid.uuid4().hex[:8], "time": datetime.now().astimezone().isoformat(timespec="seconds"),
                     "source": source, "question": question, "outcome": "stopped", "ms": None,
                     "steps_ms": {}, "passages": [], "models": []}

    @contextmanager
    def step(self, name: str):
        start = time.perf_counter()
        try:
            yield
        finally:
            self.data["steps_ms"][name] = ms_since(start)

    @contextmanager
    def attempt(self, model: str):
        """One try of one model. The caller fills in the outcome and the reply."""
        start = time.perf_counter()
        entry = {"model": model, "outcome": "stopped", "first_text_ms": None}
        self.data["models"].append(entry)
        try:
            yield entry
        finally:
            entry["ms"] = ms_since(start)

    def finish(self, outcome: str, **details):
        self.data |= {"outcome": outcome, "ms": ms_since(self.start), **details}

    def save(self):
        if self.data["ms"] is None:
            self.data["ms"] = ms_since(self.start)
        try:
            TRACE_DIR.mkdir(exist_ok=True)
            with open(TRACE_DIR / f"{self.data['time'][:10]}.jsonl", "a", encoding="utf-8") as f:
                f.write(json.dumps(self.data, ensure_ascii=False) + "\n")
        except OSError as e:  # a full disk must not cost the user their answer
            print(f"Could not save the trace: {e}", file=sys.stderr)


def load() -> list[dict]:
    """All records, oldest first."""
    return [json.loads(line) for path in sorted(TRACE_DIR.glob("*.jsonl"))
            for line in path.read_text(encoding="utf-8").splitlines()]


def summary(t: dict) -> str:
    steps, last = t["steps_ms"], (t["models"] or [{}])[-1]
    tokens = f'{last["tokens_in"]}/{last["tokens_out"]}' if "tokens_in" in last else "-"
    cells = (t["id"], t["time"][5:16].replace("T", " "), t["source"], t["outcome"], t["ms"], steps.get("embed", "-"),
             steps.get("search", "-"), last.get("first_text_ms") or "-", len(t["models"]), tokens)
    return ROW.format(*cells) + t["question"][:60]


ROW = "{:<9} {:<12} {:<7} {:<13} {:>6} {:>6} {:>7} {:>6} {:>6} {:>10}  "


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    traces = load()
    if len(sys.argv) > 1:
        found = [t for t in traces if t["id"] == sys.argv[1]]
        if not found:
            sys.exit(f"No trace with id {sys.argv[1]}.")
        print(json.dumps(found[0], indent=2, ensure_ascii=False))
        return
    print("Times in ms. text: until the last model tried wrote its first words. tokens: in/out.")
    print(ROW.format("id", "time", "source", "outcome", "total", "embed", "search", "text", "models", "tokens") + "question")
    for t in traces[-20:]:
        print(summary(t))


if __name__ == "__main__":
    main()
