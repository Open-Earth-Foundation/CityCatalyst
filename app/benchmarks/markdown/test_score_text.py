import copy
import unittest

from generate import markdown
from prose import append_stories
from score_text import score_story, total


class StoryTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.pages = [{"footer": "of 30"} for _ in range(30)]
        append_stories(cls.pages)

    def setUp(self):
        self.p = copy.deepcopy(self.pages[31])
        self.md = markdown(self.p)

    def test_self(self):
        t = total([score_story(p, markdown(p))[0] for p in self.pages[30:]])
        for key in [
            "word_errors",
            "char_edits",
            "full_char_edits",
            "role_errors",
            "inversions",
            "inexact_blocks",
        ]:
            self.assertEqual(t[key], 0, key)
        self.assertEqual(t["identified"], t["blocks"])
        self.assertEqual(t["words"], 2772)
        self.assertEqual(t["roles"], 80)

    def test_furniture_exclusion_preserves_notes(self):
        text = self.md.replace(self.p["header"], "").replace(self.p["footer"], "")
        self.assertEqual(score_story(self.p, text)[0]["word_errors"], 0)
        self.assertEqual(score_story(self.p, "■ " + self.md)[0]["word_errors"], 0)
        lost = score_story(self.p, text.replace(self.p["story"][-1], ""))[0]
        self.assertEqual(lost["note_missing"], 1)
        self.assertEqual(lost["deletions"], 12)
        self.assertEqual(lost["words_absent"], 12)

    def test_one_change_of_each_type(self):
        for old, new, kind in [
            ("the school", "the old school", "insertions"),
            ("noon", "night", "substitutions"),
            ("plane trees", "trees", "deletions"),
        ]:
            row, _ = score_story(self.p, self.md.replace(old, new, 1))
            self.assertEqual(row[kind], 1)
            self.assertEqual(row["word_errors"], 1)

    def test_removed_emphasis(self):
        row, _ = score_story(self.p, self.md.replace("**", ""))
        self.assertEqual(row["word_errors"], 0)
        self.assertEqual(row["bold_missing"], 1)
        self.assertEqual(row["role_errors"], 1)

    def test_column_order(self):
        p = self.pages[40]
        reordered = copy.deepcopy(p)
        items = reordered["story"]
        items[1], items[2] = items[2], items[1]
        row, _ = score_story(p, markdown(reordered))
        self.assertGreater(row["word_errors"], 0)
        self.assertEqual(row["inversions"], 1)
        self.assertEqual(row["words_absent"] + row["words_added"], 0)
        self.assertEqual(row["inexact_blocks"], 0)

    def test_minus_glyph_is_different_from_a_missing_sign(self):
        p = self.pages[35]
        for glyph, errors in [("-", 0), ("", 1), ("+", 1)]:
            row, _ = score_story(p, markdown(p).replace("−", glyph))
            self.assertEqual(row["word_errors"], 1)
            self.assertEqual(row["folded_edits"], errors)

    def test_caption_survives_image_placeholder(self):
        p = self.pages[36]
        md = markdown(p)
        caption = p["story"][4]
        with_image = md.replace(caption, "![Garden](image.jpg)\n\n" + caption)
        row, _ = score_story(p, with_image)
        self.assertEqual(row["word_errors"] + row["role_errors"], 0)
        row, _ = score_story(p, with_image.replace(caption, caption.strip("*")))
        self.assertEqual(row["word_errors"], 0)
        self.assertEqual(row["italic_missing"], 1)

    def test_apostrophe_diagnostic_preserves_word_boundaries(self):
        p = self.pages[40]
        for new, folded in [("'", 0), (" ", 2)]:
            row, _ = score_story(p, markdown(p).replace("’", new))
            self.assertGreater(row["word_errors"], 0)
            self.assertEqual(row["folded_edits"], folded)
