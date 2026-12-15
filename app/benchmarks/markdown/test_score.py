import unittest

from generate import markdown, markdown_table, page_source
from score import measure, summarize


class ScoreTests(unittest.TestCase):
    def setUp(self):
        self.p = page_source(1)
        self.md = markdown(self.p)

    def test_self(self):
        pages = [page_source(n) for n in range(1, 31)]
        rows = [measure(p, markdown(p))[0] for p in pages]
        totals = summarize(rows)
        self.assertEqual(totals["perfect"], 30)
        self.assertEqual(totals["cells"], 4070)
        self.assertEqual(totals["as_heading"], 165)
        self.assertEqual(totals["columns"], 75)
        self.assertEqual(totals["notes"], 30)
        self.assertEqual(totals["f1"], 100)

    def test_note_and_running_footer_are_distinct(self):
        body = self.md.removesuffix(self.p["footer"])
        self.assertEqual(measure(self.p, body)[0]["notes"], 1)
        without_note, _ = measure(self.p, body.replace(self.p["note"], ""))
        self.assertEqual(without_note["notes"], 0)
        self.assertEqual(without_note["exact"], 2)

    def test_column_swap(self):
        a, b = self.p["table"][1][1:3]
        counts, errors = measure(self.p, self.md.replace(f"{a} | {b}", f"{b} | {a}"))
        self.assertEqual([e["column"] for e in errors], [2, 3])
        self.assertEqual(counts["numeric"] - counts["numbers"], 2)

    def test_missing_and_extra(self):
        table = markdown_table(self.p["second"])
        fewer, _ = measure(self.p, self.md.replace(table, ""))
        extra, _ = measure(self.p, self.md + "\n\n" + table)
        self.assertEqual(fewer["found"], 1)
        self.assertEqual(fewer["cells"] - fewer["correct"], 36)
        self.assertLess(summarize([extra])["precision"], 100)
        self.assertEqual(summarize([extra])["recall"], 100)
        self.assertGreater(extra["edits"], 0)

    def test_order_and_roles(self):
        original = self.p["columns"]
        self.p["columns"] = original[::-1]
        reversed_text = markdown(self.p)
        self.p["columns"] = original
        swapped, _ = measure(self.p, reversed_text)
        self.assertEqual(swapped["ordered"], 0)
        self.assertEqual(swapped["paragraphs"], 3)
        unstyled, _ = measure(self.p, self.md.replace("## Boundary", "Boundary"))
        self.assertEqual(unstyled["edits"], 0)
        self.assertEqual(unstyled["as_heading"], unstyled["headings"] - 1)

    def test_sign_vs_typography(self):
        for replacement, folded in [("-0.08", 1), ("0.08", 0), ("+0.08", 0)]:
            result, _ = measure(self.p, self.md.replace("−0.08", replacement))
            self.assertEqual(result["minus_only"], folded)
            self.assertEqual(result["numbers"], result["numeric"] - 1)
            self.assertEqual(result["edits"], 1)

    def test_blank_vs_zero(self):
        _, errors = measure(self.p, self.md.replace(" |  | ", " | 0 | ", 1))
        self.assertEqual(errors[0]["expected"], "")
        self.assertEqual(errors[0]["actual"], "0")
