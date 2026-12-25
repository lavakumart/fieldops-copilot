"""Offline tests for reading tables and warnings. Run: python -m unittest"""
import unittest
from pathlib import Path
from types import SimpleNamespace

import pdfplumber

from extracts import is_data, read_table, read_tables, read_warnings

MANUAL = Path(__file__).resolve().parents[2] / "data" / "pump-manual.pdf"


def table(*rows):
    """A stand-in for a pdfplumber table: each cell is (box, text), or None under a merged cell."""
    return SimpleNamespace(
        rows=[SimpleNamespace(cells=[cell and cell[0] for cell in row]) for row in rows],
        extract=lambda: [[cell and cell[1] for cell in row] for row in rows])


class ReadTableTest(unittest.TestCase):
    def test_merged_cells_fill_what_they_cover(self):
        rows = read_table(table(
            [((0, 0, 10, 20), "Size"), ((10, 0, 30, 10), "Quantity"), None],  # over two rows, over two columns
            [None, ((10, 10, 20, 20), "Packing"), ((20, 10, 30, 20), "Seal")],
            [((0, 20, 10, 30), "S"), ((10, 20, 20, 30), "1"), ((20, 20, 30, 40), "both\nrows")],
            [((0, 30, 10, 40), "L"), ((10, 30, 20, 40), ""), None]))
        self.assertEqual(rows, [["Size", "Quantity", "Quantity"], ["Size", "Packing", "Seal"],
                                ["S", "1", "both rows"], ["L", "", "both rows"]])

    def test_boxes_and_drawings_are_not_tables(self):
        self.assertFalse(is_data([["a note in a box"], ["more"]]))
        self.assertFalse(is_data([["", "", "x"], ["", "", ""]]))
        self.assertTrue(is_data([["Size", "Speed"], ["1010G", ""]]))


@unittest.skipUnless(MANUAL.exists(), "the manual is not in the repository")
class ManualTest(unittest.TestCase):
    def test_no_printed_cell_changes(self):
        with pdfplumber.open(MANUAL) as pdf:
            for page_no in (21, 37, 46, 49, 52):
                for found in pdf.pages[page_no - 1].find_tables():
                    for texts, cells in zip(found.extract(), read_table(found)):
                        for text, cell in zip(texts, cells):
                            if text is not None:
                                self.assertEqual(cell, " ".join(text.split()), f"page {page_no}")

    def test_values_that_plain_text_loses(self):
        lines = {(page, line) for page, text in read_tables(MANUAL) for line in text.split("\n")}
        self.assertIn((37, "12x8x22L | 26 | 13.50"), lines)      # merged cell
        self.assertIn((52, "1–013–2 | Seal cage | 2 | -"), lines)  # which column is empty
        self.assertIn((50, "Pump takes too much power | Misalignment | Realign pump and driver."), lines)  # next page

    def test_warnings_hold_only_their_box(self):
        warnings = read_warnings(MANUAL)
        self.assertIn((27, "WARNING:\nNever operate a pump without a properly installed coupling guard.\n"
                           "Personal injury will occur if you run the pump without a coupling guard."), warnings)
        self.assertLess(max(len(text) for _, text in warnings), 900)


if __name__ == "__main__":
    unittest.main()
