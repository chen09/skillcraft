"""Exercise the session helper without a network connection or yt-dlp."""

from contextlib import redirect_stderr, redirect_stdout
from io import StringIO
import json
from pathlib import Path
import subprocess
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch

from scripts import youtube_session as session


class YouTubeSessionTests(unittest.TestCase):
    def test_python_module_when_executable_is_missing(self):
        with patch.object(session.shutil, "which", return_value=None), patch.object(
            session, "find_spec", return_value=object()
        ) as lookup:
            self.assertEqual(session.downloader_command(), [sys.executable, "-m", "yt_dlp"])
            lookup.assert_called_once_with("yt_dlp")

    def test_only_normalize_supported_video_links(self):
        self.assertEqual(session.video_id("https://youtu.be/abcdefghijk?t=4"), "abcdefghijk")
        for url in ("https://example.org/watch?v=abcdefghijk", "https://youtube.com/playlist?list=x"):
            with self.subTest(url=url), self.assertRaises(ValueError):
                session.video_id(url)

    def run_auto(self, caption_text="", metadata='{"id":"abcdefghijk"}'):
        args = SimpleNamespace(mode="auto", url="abcdefghijk", languages="en")
        output = StringIO()
        self.commands = []

        def run(command, *, cwd, **kwargs):
            self.commands.append(command)
            if "--skip-download" in command:
                (cwd / "source.en.vtt").write_text("WEBVTT\n\n" + caption_text, encoding="utf-8")
                return subprocess.CompletedProcess(command, 1, metadata, "HTTP 429")
            (cwd / "source.mp4").write_bytes(b"fixture")
            return subprocess.CompletedProcess(command, 0, metadata, "")

        with tempfile.TemporaryDirectory() as root, redirect_stdout(output), redirect_stderr(StringIO()):
            with patch.object(session, "downloader_command", return_value=["yt-dlp"]), patch.object(
                session.subprocess, "run", side_effect=run
            ):
                self.assertTrue(session.retrieve(Path(root), args))
        return json.loads(output.getvalue().splitlines()[-1])

    def test_header_only_caption_after_rate_limit_falls_back_to_silent_video(self):
        result = self.run_auto()
        self.assertEqual(result, {"mode": "frames", "files": ["source.mp4"], "partial": False})
        self.assertEqual(len(self.commands), 2)
        command = self.commands[1]
        formats = command[command.index("--format") + 1].split("/")
        self.assertTrue(all("[acodec=none]" in fmt for fmt in formats))

    def test_partial_caption_success_avoids_video_download(self):
        result = self.run_auto("00:00:01.000 --> 00:00:03.000\nExample\n")
        self.assertEqual(result, {"mode": "captions", "files": ["source.en.vtt"], "partial": True})
        self.assertEqual(len(self.commands), 1)

    def test_missing_or_wrong_id_stops_retrieval(self):
        for metadata in ("", '{"id":"other123456"}'):
            with self.subTest(metadata=metadata):
                with self.assertRaises(ValueError):
                    self.run_auto(metadata=metadata)
                self.assertEqual(len(self.commands), 1)

    def test_interrupt_removes_only_the_session_directory(self):
        with tempfile.TemporaryDirectory() as root, redirect_stdout(StringIO()):
            original = Path(root) / "local.webm"
            original.write_bytes(b"original")
            with patch.object(tempfile, "tempdir", root), self.assertRaises(KeyboardInterrupt):
                with session.session_directory() as scratch:
                    (scratch / "frame.jpg").write_bytes(b"temporary")
                    raise KeyboardInterrupt
            self.assertFalse(scratch.exists())
            self.assertEqual(original.read_bytes(), b"original")

    def test_windows_console_accepts_done(self):
        console = Mock()
        console.kbhit.return_value = True
        console.getwch.side_effect = iter("done\r")
        with patch.object(sys, "platform", "win32"), patch.dict(sys.modules, msvcrt=console):
            self.assertEqual(session.read_command(5), "done\n")
