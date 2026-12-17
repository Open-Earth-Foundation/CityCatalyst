import shutil
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path


class SkillSyncTest(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.git("init", "-q")
        self.git("config", "core.autocrlf", "false")
        self.git("config", "user.name", "Test")
        self.git("config", "user.email", "test@example.org")
        self.git("config", "commit.gpgsign", "false")
        (self.root / "tools").mkdir()
        shutil.copy(Path(__file__).with_name("sync_skills.py"), self.root / "tools")
        self.source = self.root / ".agents/skills/example"
        self.copy = self.root / ".claude/skills/example"
        self.source.mkdir(parents=True)
        (self.source / "SKILL.md").write_bytes(b"Example")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.root, check=True)

    def sync(self, *args, success=True):
        result = subprocess.run(
            [sys.executable, "tools/sync_skills.py", *args],
            cwd=self.root,
            capture_output=True,
            check=False,
        )
        self.assertEqual(result.returncode == 0, success, result.stderr)

    def test_check_sync_and_rename(self):
        (self.root / ".gitignore").write_bytes(b"logs/\n")
        (self.source / "logs").mkdir()
        (self.source / "logs/local").write_bytes(b"private")
        (self.source / "scripts").mkdir()
        asset = self.source / "scripts/resource"
        asset.write_bytes(b"\x00\xff")
        self.sync("--check", success=False)
        self.assertFalse(self.copy.exists())
        self.sync()
        self.assertFalse((self.copy / "logs").exists())
        self.git("add", ".")
        self.git("commit", "-qm", "Initial copies")
        self.sync("--check")
        asset.write_bytes(b"changed")
        self.sync("--check", success=False)
        self.assertEqual((self.copy / "scripts/resource").read_bytes(), b"\x00\xff")
        self.sync()
        self.assertEqual((self.copy / "scripts/resource").read_bytes(), b"changed")
        self.git("add", ".")
        self.git("commit", "-qm", "Update resource")
        self.source.rename(self.source.with_name("renamed"))
        self.sync("--check", success=False)
        local = self.copy / "SKILL.md"
        local.write_bytes(b"unfinished edit")
        self.sync(success=False)
        self.assertEqual(local.read_bytes(), b"unfinished edit")
        self.git("restore", ".claude/skills/example/SKILL.md")
        self.sync()
        self.assertFalse((self.copy / "SKILL.md").exists())
        self.assertEqual(
            (self.copy.parent / "renamed/scripts/resource").read_bytes(), b"changed"
        )
        self.sync("--check")

    def test_local_copy_is_not_overwritten(self):
        self.copy.mkdir(parents=True)
        local = self.copy / "SKILL.md"
        local.write_bytes(b"local")
        self.sync(success=False)
        self.assertEqual(local.read_bytes(), b"local")

    def test_incomplete_skill_does_not_get_published(self):
        (self.source / "SKILL.md").rename(self.source / "notes.md")
        self.sync(success=False)
        self.assertFalse(self.copy.exists())
