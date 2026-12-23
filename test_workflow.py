import json
import os
from pathlib import Path
import subprocess
import tempfile
import textwrap
import unittest


ROOT = Path(__file__).resolve().parent
WORKFLOW = ROOT / ".github" / "workflows" / "publish-static.yml"


class SnapshotPushTests(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.addCleanup(self.temporary.cleanup)
        self.root = Path(self.temporary.name)
        self.remote = self.root / "remote.git"
        self.seed = self.root / "seed"
        self.runner = self.root / "runner"
        self.concurrent = self.root / "concurrent"
        self.git(self.root, "init", "--bare", "--initial-branch=main", str(self.remote))
        self.git(self.root, "clone", str(self.remote), str(self.seed))
        self.configure(self.seed)
        (self.seed / "data").mkdir()
        (self.seed / "scripts").mkdir()
        (self.seed / "data" / "wind.json").write_text('{"snapshot":"initial"}\n')
        (self.seed / "scripts" / "update_snapshot.py").write_text(
            'from pathlib import Path\n'
            'Path("data/wind.json").write_text(\'{"snapshot":"refreshed"}\\n\')\n'
        )
        self.git(self.seed, "add", ".")
        self.git(self.seed, "commit", "-m", "Initial snapshot")
        self.git(self.seed, "push", "origin", "main")
        self.git(self.root, "clone", str(self.remote), str(self.runner))
        self.git(self.root, "clone", str(self.remote), str(self.concurrent))
        self.configure(self.runner)
        self.configure(self.concurrent)

    def git(self, directory, *arguments):
        return subprocess.run(
            ["git", *arguments], cwd=directory, check=True, text=True, capture_output=True
        ).stdout.strip()

    def configure(self, directory):
        self.git(directory, "config", "user.name", "Workflow Test")
        self.git(directory, "config", "user.email", "workflow-test@example.invalid")

    def advance_remote(self, update_snapshot):
        (self.concurrent / "new-code.txt").write_text("newer code\n")
        if update_snapshot:
            (self.concurrent / "data" / "wind.json").write_text('{"snapshot":"remote"}\n')
        self.git(self.concurrent, "add", ".")
        self.git(self.concurrent, "commit", "-m", "Concurrent update")
        self.git(self.concurrent, "push", "origin", "main")

    def run_snapshot_step(self, check=True):
        contents = WORKFLOW.read_text()
        step = contents.split("      - name: Commit refreshed snapshot\n        run: |\n", 1)[1]
        step = step.split("      - name: Assemble static site\n", 1)[0]
        return subprocess.run(
            ["bash", "-e", "-o", "pipefail", "-c", textwrap.dedent(step)],
            cwd=self.runner,
            env={**os.environ, "GITHUB_REF_NAME": "main"},
            check=check,
            text=True,
            capture_output=True,
        )

    def assert_latest_code_and_snapshot(self):
        self.assertEqual(self.git(self.remote, "--git-dir=.", "show", "main:new-code.txt"), "newer code")
        snapshot = json.loads(self.git(self.remote, "--git-dir=.", "show", "main:data/wind.json"))
        self.assertEqual(snapshot["snapshot"], "refreshed")
        self.assertEqual(self.git(self.runner, "rev-parse", "HEAD"), self.git(self.remote, "--git-dir=.", "rev-parse", "main"))

    def test_rejected_push_refreshes_on_top_of_latest_branch(self):
        (self.runner / "data" / "wind.json").write_text('{"snapshot":"old-run"}\n')
        self.advance_remote(update_snapshot=True)
        result = self.run_snapshot_step()
        self.assertIn("fetching the latest branch", result.stdout)
        self.assert_latest_code_and_snapshot()

    def test_unchanged_snapshot_still_detects_new_branch_commit(self):
        self.advance_remote(update_snapshot=False)
        result = self.run_snapshot_step()
        self.assertIn("Publishing branch advanced", result.stdout)
        self.assert_latest_code_and_snapshot()

    def test_persistent_push_failure_stops_after_three_attempts(self):
        hook = self.remote / "hooks" / "pre-receive"
        hook.write_text("#!/bin/sh\nexit 1\n")
        hook.chmod(0o755)
        (self.runner / "data" / "wind.json").write_text('{"snapshot":"new"}\n')
        result = self.run_snapshot_step(check=False)
        self.assertNotEqual(result.returncode, 0)
        self.assertIn("Snapshot push failed after three attempts", result.stdout)
        self.assertEqual(result.stderr.count("[remote rejected]"), 3)


if __name__ == "__main__":
    unittest.main()