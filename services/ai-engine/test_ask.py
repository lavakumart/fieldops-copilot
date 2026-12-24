"""Offline tests for citation checking. Run: python -m unittest"""
import unittest

from ask import Citation, Reply, verify

ROWS = [("m.pdf", 5, "Always disconnect\n and lock out power – first."), ("m.pdf", 6, "Check the bearings.")]


def cite(quote, page=5, file="m.pdf", number=1):
    return Citation(number=number, file=file, page=page, quote=quote)


def run(answer, *citations):
    return verify(Reply(covered=True, answer=answer, citations=list(citations)), ROWS)


class VerifyTest(unittest.TestCase):
    def test_keeps_exact_quote_despite_spacing_and_dashes(self):
        good = cite("disconnect and lock out power - first")
        self.assertEqual(run("Do it [1].", good), ("Do it [1].", [good]))

    def test_drops_bad_citations(self):
        for bad in (cite("Check the bearings."),            # right text, wrong page
                    cite("disconnect and lock out", 9),     # page not retrieved
                    cite("disconnect and lock out", file="x.pdf"),
                    cite("open the valve completely"),      # invented
                    cite("lock"), cite("")):                # too short
            with self.subTest(bad):
                self.assertEqual(run("Do it [1].", bad), ("Do it.", []))

    def test_renumbers_markers(self):
        answer, kept = run("A [1], B [2], C [1, 2].", cite("made up quote here"), cite("Check the bearings.", 6, number=2))
        self.assertEqual(answer, "A, B [1], C [1].")
        self.assertEqual(len(kept), 1)


if __name__ == "__main__":
    unittest.main()
