"""Score the drafting agent on a few problems. Nothing is saved as a work order.
Run from services/ai-engine:  python evals/drafts.py [case ...]   (under a minute, one Gemini answer per case)
"""
import re
import sys
import time
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from agent import Equipment, write_draft  # noqa: E402
from ask import AskError  # noqa: E402

PUMP, COMPRESSOR = Equipment(tag="P-101", type="Centrifugal pump"), Equipment(tag="C-201", type="Gas compressor")
REJECTED = {"task": "1. Check the coupling alignment.", "priority": "low",
            "rejection_reason": "Lock out the power first, and check the bearings too."}
# id, equipment, problem, rejected draft, pages of which one must be cited (None: must refuse), pattern in the task
CASES = [
    ("vibration", PUMP, "The pump is vibrating.", None, {29, 47, 48, 49, 50}, r"(?s)lock.*(align|bearing|bolt)"),
    ("bearing-hot", PUMP, "A bearing runs at 200 °F.", None, {29}, r"(?s)lock.*bearing"),
    ("oil-change", PUMP, "The bearing oil is due for its first change.", None, {31, 44, 45}, r"(?s)lock.*plug.*plug.*back.*fill"),
    ("revision", PUMP, "The pump is vibrating.", REJECTED, {29, 47, 48, 49, 50}, r"(?s)lock.*bearing"),
    ("mechanical-seal", PUMP, "The mechanical seal leaks while the pump runs.", None, {32, 37, 38}, r"(?s)lock.*seal"),
    ("packing", PUMP, "The packed stuffing box leaks too much while the pump runs.", None, {33, 42}, r"(?s)lock.*packing"),
    ("wrong-equipment", COMPRESSOR, "The compressor is vibrating.", None, None, ""),
    ("only-a-question", PUMP, "What is part number 3-402-0?", None, None, ""),
    ("not-in-manual", PUMP, "Repaint the pump in the company colours.", None, None, ""),
]
# case: what its task must not mention, because it belongs to the other kind of shaft seal
FORBIDDEN = {"mechanical-seal": r"packing|seal cage", "packing": r"mechanical seal"}


def main():
    sys.stdout.reconfigure(encoding="utf-8")
    cases = [case for case in CASES if case[0] in sys.argv[1:] or not sys.argv[1:]]
    right = 0
    for name, equipment, problem, rejected, pages, pattern in cases:
        start = time.perf_counter()
        try:
            draft, message = write_draft(equipment, problem, rejected)
        except AskError as e:
            print(f"\n{name}: ERROR {e}")
            continue
        if pages is None:
            ok = draft is None
        else:
            forbidden = "|".join(filter(None, [r"unlock|jog", FORBIDDEN.get(name)]))
            ok = bool(draft and not re.search(forbidden, draft["task"], re.I) and re.search(pattern, draft["task"], re.I) and pages & {c["page"] for c in draft["citations"]})
        right += ok
        print(f"\n{name}: {'right' if ok else 'WRONG'}, {time.perf_counter() - start:.1f} s")
        if draft:
            print(f'{draft["task"]}\nPriority: {draft["priority"]}. {draft["rationale"]}\nPages: {[c["page"] for c in draft["citations"]]}')
        else:
            print(message)
    print(f"\nRight: {right}/{len(cases)}. Read the drafts yourself: the checks are coarse.")
    sys.exit(right < len(cases))


if __name__ == "__main__":
    main()
