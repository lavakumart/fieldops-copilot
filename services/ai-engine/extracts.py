"""Read the ruled tables and boxed warnings of a PDF, which plain text extraction runs together."""
import logging
import re

import pdfplumber

SIGNAL = re.compile(r"(DANGER|WARNING|CAUTION|NOTICE):")


def read_table(table) -> list[list[str]]:
    """Rows of cell texts. A merged cell gives its text to every row and column it covers."""
    grid = [list(zip(row.cells, texts)) for row, texts in zip(table.rows, table.extract())]
    cells = [(box, text) for row in grid for box, text in row if box]

    def middle(line, start, end):
        """Centre of a row or column, from its smallest cell: a merged one reaches into the next."""
        box = min((box for box, _ in line if box), key=lambda box: box[end] - box[start])
        return (box[start] + box[end]) / 2

    down = [middle(row, 1, 3) for row in grid]
    across = [middle(column, 0, 2) for column in zip(*grid)]
    return [[" ".join(next((text or "" for (x0, top, x1, bottom), text in cells
                            if x0 <= x <= x1 and top <= y <= bottom), "").split())
             for x in across] for y in down]


def is_data(rows) -> bool:
    """False for drawings and boxed notes, which also have ruled lines."""
    filled = sum(bool(cell) for row in rows for cell in row)
    return len(rows) > 1 and len(rows[0]) > 1 and filled * 2 > len(rows) * len(rows[0])


def read_tables(path) -> list[tuple[int, str]]:
    """(page, text) for each table, one line per row, cells split by " | " and "-" for an empty cell."""
    logging.getLogger("pdfminer").setLevel(logging.ERROR)
    found, last = [], None
    with pdfplumber.open(path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            for table in page.find_tables():
                rows = read_table(table)
                if not is_data(rows):
                    continue
                # A table continued from the page before leaves out the first cell, such as the symptom.
                if last and last[0] == page_no - 1 and last[1][0] == rows[0]:
                    for row in rows[1:]:
                        if row[0]:
                            break
                        row[0] = last[1][-1][0]
                last = (page_no, rows)
                found.append((page_no, "\n".join(" | ".join(cell or "-" for cell in row) for row in rows)))
    return found


def read_warnings(path) -> list[tuple[int, str]]:
    """(page, text) for each warning printed between two ruled lines."""
    logging.getLogger("pdfminer").setLevel(logging.ERROR)
    found = []
    with pdfplumber.open(path) as pdf:
        for page_no, page in enumerate(pdf.pages, start=1):
            rules = sorted(shape["top"] for shape in page.lines + page.rects + page.curves
                           if shape["width"] > 150 and shape["height"] < 3)
            for line in page.extract_text_lines():
                if not SIGNAL.match(line["text"]):
                    continue
                boxed = any(0 < line["top"] - rule < 15 for rule in rules)
                end = next((rule for rule in rules if rule > line["bottom"]), None)
                if boxed and end:
                    box = (max(0, line["x0"] - 3), line["top"] - 1, page.width, end)
                    found.append((page_no, page.crop(box).extract_text()))
    return found
