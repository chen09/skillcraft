# Knowledge notes

Use the user's language. A short summary can stay in chat. For reusable knowledge, save one Markdown note in the project's existing research or notes area, reusing a matching note by video ID. Follow the project's indexing convention. Keep the default note self-contained with links to source times.

## Retrieve evidence

1. Prefer the selected local file, supplied transcript or exposed captions. Confirm a supplied URL and filename point to the same video before attaching timestamps. Keep originals read-only. For local analysis run `python3 scripts/youtube_session.py --scratch-only` in the interactive terminal described below. This creates an empty private directory without downloading or copying the original. Direct all intermediate output there. Inspect streams with ffprobe and check for adjacent subtitles and burned-in text.
2. For a single public YouTube link, retrieve the needed evidence directly. A routine summary needs no separate rights questionnaire. Use normal public access. Do not bypass access controls or fetch protected music. For music tutorials use captions and silent frames, or inspect a user-supplied recording.
3. Run the [session helper](../scripts/youtube_session.py) from the skill directory with an interactive terminal (Codex `tty: true`, short initial yield). Supply the URL as one quoted argument. Record the session ID and the exact `Scratch` path. Wait for the file list before reading. The helper uses installed yt-dlp and ignores saved download settings. If a sandbox blocks networking, use the host's approval route for that invocation.

```sh
python3 scripts/youtube_session.py 'https://www.youtube.com/watch?v=VIDEO_ID'
```

On Windows PowerShell use `py -3 scripts/youtube_session.py 'https://www.youtube.com/watch?v=VIDEO_ID'` or the active environment's `python`. The helper uses the executable on PATH, then tries `-m yt_dlp` in the same interpreter. If both are missing and installing dependencies is in scope, install `"yt-dlp[default]"` with that interpreter's `-m pip install` in an isolated environment. Close readers of temporary media before sending `done` so Windows can delete the files.

- Default mode tries captions, then silent video automatically if subtitles are unavailable. Prefer the source caption language when known, e.g. `--languages ja`. For a talk use `--mode captions`, then `--mode speech` for spoken audio if captions are missing or unreliable. For screen demonstrations use `--mode frames` when visual evidence is needed, including after a successful caption pass.
- Check the returned languages and timed cues against the requested scope. A `partial: true` result means the downloader failed after leaving potentially useful captions. Inspect the available cues, obtain missing evidence separately and disclose remaining gaps. Even a successful download can cover only part of the programme.
- On caption throttling or timeout, auto mode tries silent video. Each mode has a 900-second download budget. If access to the video itself fails or a large download times out, use accessible transcripts, a supported media viewer or a supplied file. Check for ffmpeg and ffprobe before local frame extraction. Ask for a missing file only after available routes fail.
- Store derived frames, subtitle crops and transcription outputs inside that session's scratch directory. Use a separate session per input or mode. As soon as evidence is extracted, send `done\n` to the live terminal and verify the session exited and its exact directory disappeared. Do this for every session on success, cancellation or error. The helper also cleans up on normal errors, EOF, interrupt and 15 minutes of idle input. A force kill can leave files behind. Clean only the exact task-owned scratch directory after confirming the process has stopped. For local inputs remove only newly created scratch files. Keep screenshots or transcripts as deliverables only when requested.

## Extract and verify

- **Tutorials.** Sample across the full duration, then inspect the input, result, warnings and transitions at higher resolution. If subtitles are burned in, check a crop on several frames first. Read timestamped contact sheets directly when OCR fails. For short on-screen changes, sample more densely or inspect consecutive frames. Distinguish sampling from a complete frame-by-frame pass. A single-frame example with seconds measured from the video start follows.

```sh
ffmpeg -nostdin -v error -ss 149 -i "$scratch/$media" -frames:v 1 "$scratch/149.jpg"
```

- **Talks.** Read timed captions across the programme, merging rolling duplicates. When needed, test transcription on a short spoken passage before processing longer sections. Use an installed recognizer and existing model cache, with the host's prescribed HF_HOME. Check decisive terms, numbers and negations against slides or audio. Label unresolved readings.
- **Evidence.** Separate what appeared on screen, what the speaker concluded and any proposed follow-up. Preserve input differences between examples and distinguish the video clock from clocks inside a demo. Only claim listening, replication or external verification when performed. Follow the requested scope for any additional research.

## Markdown pattern

Adapt sections to the material. Keep each reusable finding close to its evidence. For a demonstration capture prerequisites, the action, observed result and failure conditions. For a talk capture the claim, reasoning, example and limits.

```markdown
# Topic and takeaway

[Original title](SOURCE_URL) · duration · source language
Brief summary and where to apply it.

## Methods or findings

| Replay | Method or claim | Evidence and limits |
| --- | --- | --- |
| [02:29](https://www.youtube.com/watch?v=VIDEO_ID&t=149s) | … | … |

## Reuse

Concrete steps, an adapted template or an experiment that tests a remaining uncertainty.

## Coverage

Evidence used, intervals sampled and material gaps.
```

Before delivery, reopen the saved note. Check every replay link against the source ID, displayed time in seconds and duration. Check chronological ranges and local asset links, then verify the index entry if edited. Remove links to temporary files. Return the note link and the most useful finding.
