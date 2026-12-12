"""Unit tests for runtime.pipeline.extract_to_markdown launcher handling.

The two launch paths (the `markitdown` CLI and `python -m markitdown`) must be judged independently:
a failed attempt must not leave output that a later attempt can claim, an empty output is not a
conversion, an unlaunchable CLI must not abort the fallback, and only a missing top-level package is
reported as "skipped".
"""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

SKILL_ROOT = Path(__file__).resolve().parents[1]
if str(SKILL_ROOT) not in sys.path:
    sys.path.insert(0, str(SKILL_ROOT))

from runtime import pipeline  # noqa: E402

CLI = "markitdown-cli"


def _out_path(command: list[str]) -> Path:
    return Path(command[command.index("-o") + 1])


class ExtractToMarkdownTests(unittest.TestCase):
    def setUp(self) -> None:
        self._tmp = tempfile.TemporaryDirectory(prefix="odpa_md_test_")
        self.addCleanup(self._tmp.cleanup)
        root = Path(self._tmp.name)
        self.source = root / "in.xlsx"
        self.source.write_bytes(b"x")
        self.output = root / "out" / "in.md"

    def _run(self, fake_run_tool, *, cli: str | None = CLI):
        with patch.object(pipeline, "find_executable", return_value=cli), patch.object(
            pipeline.shutil, "which", return_value=cli
        ), patch.object(pipeline, "_run_tool", side_effect=fake_run_tool):
            return pipeline.extract_to_markdown(self.source, self.output)

    def test_cli_success_with_content(self) -> None:
        def fake(command, *a, **k):
            _out_path(command).write_text("# ok\ncontent", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "success")
        self.assertEqual(result.markdown_path, self.output.name)

    def test_cli_failure_leftover_file_is_not_claimed_by_module_attempt(self) -> None:
        """CLI writes output then exits non-zero; the module attempt exits 0 but writes nothing."""
        calls: list[str] = []

        def fake(command, *a, **k):
            if command[0] == CLI:
                calls.append("cli")
                _out_path(command).write_text("partial", encoding="utf-8")
                return 1, "cli crashed after writing"
            calls.append("module")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(calls, ["cli", "module"])
        self.assertNotEqual(result.status, "success", "stale CLI output must not count as a module success")

    def test_empty_output_from_cli_falls_back_to_module(self) -> None:
        launched: list[str] = []

        def fake(command, *a, **k):
            launched.append(command[0])
            if command[0] == CLI:
                _out_path(command).write_text("", encoding="utf-8")
                return 0, ""
            _out_path(command).write_text("# real", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "success")
        self.assertEqual(self.output.read_text(encoding="utf-8"), "# real")
        self.assertEqual(launched, [CLI, sys.executable], "the CLI must be tried first, then the module")

    def test_cli_launch_oserror_falls_back_to_module(self) -> None:
        def fake(command, *a, **k):
            if command[0] == CLI:
                raise OSError("cannot start markitdown-cli")
            _out_path(command).write_text("# real", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "success")

    def test_missing_top_level_package_is_skipped(self) -> None:
        def fake(command, *a, **k):
            return 1, "No module named markitdown"

        result = self._run(fake, cli=None)
        self.assertEqual(result.status, "skipped")

    def test_missing_main_module_is_failed_not_skipped(self) -> None:
        """A broken install ('markitdown.__main__' absent) must not look like 'not installed'."""

        def fake(command, *a, **k):
            return 1, "No module named markitdown.__main__; 'markitdown' is a package and cannot be directly executed"

        result = self._run(fake, cli=None)
        self.assertEqual(result.status, "failed")

    def test_module_only_success_when_no_cli(self) -> None:
        launched: list[str] = []

        def fake(command, *a, **k):
            launched.append(command[0])
            _out_path(command).write_text("# module", encoding="utf-8")
            return 0, ""

        result = self._run(fake, cli=None)
        self.assertEqual(result.status, "success")
        self.assertEqual(launched, [sys.executable], "only the module launcher may run when there is no CLI")

    def test_cli_success_does_not_run_module_launcher(self) -> None:
        launched: list[str] = []

        def fake(command, *a, **k):
            launched.append(command[0])
            _out_path(command).write_text("# cli", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "success")
        self.assertEqual(launched, [CLI])

    def test_both_launchers_fail_with_distinct_messages_are_both_logged(self) -> None:
        def fake(command, *a, **k):
            return 1, "cli boom" if command[0] == CLI else "module boom"

        result = self._run(fake)
        self.assertEqual(result.status, "failed")
        self.assertIn("cli boom", result.log)
        self.assertIn("module boom", result.log)

    def test_module_launch_oserror_is_failed_not_raised(self) -> None:
        def fake(command, *a, **k):
            raise OSError("cannot start")

        result = self._run(fake, cli=None)
        self.assertEqual(result.status, "failed")

    def test_launch_error_log_does_not_expose_the_exception_text(self) -> None:
        secret = r"C:\private\tools\markitdown.exe"

        def fake(command, *a, **k):
            raise OSError(2, "No such file", secret)

        result = self._run(fake)
        self.assertNotIn(secret, result.log)
        self.assertNotIn("private", result.log)

    def test_distribution_like_name_is_not_a_missing_package(self) -> None:
        def fake(command, *a, **k):
            return 1, "No module named markitdown-foo"

        result = self._run(fake, cli=None)
        self.assertEqual(result.status, "failed")

    def test_failed_attempt_keeps_an_existing_valid_output(self) -> None:
        self.output.parent.mkdir(parents=True, exist_ok=True)
        self.output.write_text("previous valid markdown", encoding="utf-8")

        def fake(command, *a, **k):
            return 1, "conversion failed"

        result = self._run(fake)
        self.assertEqual(result.status, "failed")
        self.assertEqual(self.output.read_text(encoding="utf-8"), "previous valid markdown")

    def test_success_replaces_an_existing_output_and_leaves_no_staging_file(self) -> None:
        self.output.parent.mkdir(parents=True, exist_ok=True)
        self.output.write_text("old", encoding="utf-8")

        def fake(command, *a, **k):
            _out_path(command).write_text("# new", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "success")
        self.assertEqual(self.output.read_text(encoding="utf-8"), "# new")
        self.assertEqual([p.name for p in self.output.parent.iterdir()], [self.output.name])

    def test_output_path_that_is_a_directory_is_failed_and_preserved(self) -> None:
        self.output.mkdir(parents=True)

        def fake(command, *a, **k):
            _out_path(command).write_text("# new", encoding="utf-8")
            return 0, ""

        result = self._run(fake)
        self.assertEqual(result.status, "failed")
        self.assertTrue(self.output.is_dir())
        self.assertEqual([p.name for p in self.output.parent.iterdir()], [self.output.name])

    def test_conversion_error_is_failed(self) -> None:
        def fake(command, *a, **k):
            return 1, "MissingDependencyException: install markitdown[xlsx]"

        result = self._run(fake)
        self.assertEqual(result.status, "failed")


if __name__ == "__main__":
    unittest.main()