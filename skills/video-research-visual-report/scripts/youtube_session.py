#!/usr/bin/env python3
"""Hold a temporary YouTube download or an empty workspace for local analysis."""

import argparse
from contextlib import contextmanager
from importlib.util import find_spec
import json
from pathlib import Path
import re
import select
import shutil
import signal
import subprocess
import sys
import tempfile
import time
from urllib.parse import parse_qs, urlsplit


def video_id(url):
    parts = urlsplit(url)
    if parts.scheme not in {"https", "http"}:
        raise ValueError("Expected a YouTube URL")
    host = parts.hostname or ""
    path = parts.path.strip("/")
    if host == "youtu.be":
        candidate = path
    elif host in {"youtube.com", "www.youtube.com", "m.youtube.com", "music.youtube.com"}:
        if path == "watch":
            candidate = parse_qs(parts.query).get("v", [""])[0]
        elif path.startswith(("shorts/", "live/", "embed/")):
            candidate = path.split("/", 1)[1]
        else:
            candidate = ""
    else:
        candidate = ""
    if not re.fullmatch(r"[A-Za-z0-9_-]{11}", candidate):
        raise ValueError("Expected a single YouTube video URL")
    return candidate


def downloader_command():
    executable = shutil.which("yt-dlp")
    if executable:
        return [executable]
    if find_spec("yt_dlp") is not None:
        return [sys.executable, "-m", "yt_dlp"]
    raise FileNotFoundError(
        f'Install yt-dlp in this Python environment with "{sys.executable}" -m pip install "yt-dlp[default]"'
    )


def has_caption_text(path):
    text = path.read_text(encoding="utf-8-sig", errors="replace")
    if path.suffix in {".vtt", ".srt"}:
        return bool(re.search(r"-->[^\n]*\n[ \t]*\S", text))
    if path.suffix == ".ttml":
        return bool(re.search(r"<(?:\w+:)?p\b[^>]*>\s*\S", text))
    if path.suffix == ".json3":
        return bool(re.search(r'"utf8"\s*:\s*"[^"\s]', text))
    return False


def download(directory, source_id, mode, languages):
    options = [
        *downloader_command(), "--ignore-config", "--no-cache-dir", "--no-playlist",
        "--encoding", "utf-8",
        "--no-progress", "--no-simulate", "--retries", "2", "--extractor-retries", "1",
        "--socket-timeout", "20", "--match-filter", "!is_live",
        "--print", "%(.{id,title,channel,duration,language})j",
        "--output", "source.%(ext)s",
    ]
    if mode == "captions":
        options.extend([
            "--skip-download", "--write-subs", "--write-auto-subs",
            "--sub-langs", languages, "--sub-format", "vtt/best",
        ])
    elif mode == "frames":
        options.extend(["--format", "bv[height<=1080][acodec=none]/bv[acodec=none]"])
    else:
        options.extend(["--format", "ba[abr<=128]/ba"])

    url = f"https://www.youtube.com/watch?v={source_id}"
    result = subprocess.run(
        [*options, "--", url], cwd=directory, capture_output=True,
        encoding="utf-8", errors="replace", timeout=900,
    )
    identified = False
    for line in result.stdout.splitlines():
        if line.startswith("{"):
            info = json.loads(line)
            if info.get("id") != source_id:
                raise ValueError("Unexpected video ID")
            identified = True
            print(json.dumps(info, ensure_ascii=False), flush=True)
    if result.returncode:
        message = result.stderr.strip().splitlines()[-1:] or ["download failed"]
        print(re.sub(r"https?://\S+", "[URL]", message[0])[:400], file=sys.stderr)
    if not identified:
        raise ValueError("Could not identify the requested video. Stopping retrieval.")
    files = []
    for path in directory.glob("source.*"):
        if not path.is_file() or not path.stat().st_size:
            continue
        if mode == "captions":
            if path.suffix in {".vtt", ".srt", ".ttml", ".json3"} and has_caption_text(path):
                files.append(path.name)
        elif not result.returncode and path.suffix in {".mp4", ".webm", ".m4a", ".opus", ".mkv"}:
            files.append(path.name)
    if files:
        print(json.dumps({
            "mode": mode, "files": sorted(files), "partial": bool(result.returncode),
        }), flush=True)
        return True
    # Once the video is identified, a failed caption request can still use frames.
    if result.returncode and mode != "captions":
        raise ValueError(f"Retrieval failed for {mode} (exit {result.returncode}).")
    print(f"No {mode} retrieved.", flush=True)
    return False


def retrieve(directory, args):
    modes = ["captions", "frames"] if args.mode == "auto" else [args.mode]
    for mode in modes:
        try:
            if download(directory, args.url, mode, args.languages):
                return True
        except subprocess.TimeoutExpired as error:
            print(f"Timed out retrieving {mode} after {error.timeout} seconds.", file=sys.stderr)
    return False


def stop(signum, frame):
    raise SystemExit(128 + signum)


@contextmanager
def session_directory():
    directory = Path(tempfile.mkdtemp(prefix="yt-notes-")).resolve()
    try:
        print(f"Scratch {directory}", flush=True)
        yield directory
    finally:
        for attempt in range(3):
            try:
                shutil.rmtree(directory)
                break
            except OSError as error:
                if not directory.exists():
                    break
                if attempt == 2:
                    raise OSError(f"Temporary files remain at {directory}: {error}") from error
                time.sleep(0.25 * (attempt + 1))


def read_command(timeout):
    if sys.platform != "win32":
        if select.select([sys.stdin], [], [], timeout)[0]:
            return sys.stdin.readline()
        return ""

    # Windows select() accepts sockets only. Poll console input until the deadline.
    import msvcrt

    deadline = time.monotonic() + timeout
    line = ""
    while time.monotonic() < deadline:
        if not msvcrt.kbhit():
            time.sleep(0.1)
            continue
        char = msvcrt.getwch()
        if char in ("\x04", "\x1a"):
            return ""
        if char in ("\r", "\n"):
            return line + "\n"
        line = line[:-1] if char == "\b" else line + char
    return ""


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    source = parser.add_mutually_exclusive_group(required=True)
    source.add_argument("url", type=video_id, nargs="?")
    source.add_argument("--scratch-only", action="store_true", help="local analysis, no download")
    parser.add_argument(
        "--mode", choices=["auto", "captions", "frames", "speech"], default="auto",
        help="auto tries captions and falls back to silent video",
    )
    parser.add_argument("--languages", default="zh-Hans,zh-Hant,zh,en,ja")
    args = parser.parse_args()
    if not sys.stdin.isatty():
        parser.error("Use an interactive terminal so the session stays open for analysis.")
    for name in ("SIGTERM", "SIGHUP"):
        if hasattr(signal, name):
            signal.signal(getattr(signal, name), stop)
    with session_directory() as directory:
        if not args.scratch_only and not retrieve(directory, args):
            return 1
        print("Send done to erase scratch. EOF or 15 minutes idle also ends the session.", flush=True)
        while line := read_command(900):
            if line.strip() == "done":
                break
            print("Session active. Send done to finish.", flush=True)
    print("Scratch removed.", flush=True)
    return 0


if __name__ == "__main__":
    for stream in (sys.stdout, sys.stderr):
        stream.reconfigure(encoding="utf-8", errors="replace")
    try:
        sys.exit(main())
    except (OSError, ValueError, subprocess.TimeoutExpired) as error:
        sys.exit(str(error))
    except KeyboardInterrupt:
        sys.exit(130)
