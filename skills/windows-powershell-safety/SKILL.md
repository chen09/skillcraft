---
name: windows-powershell-safety
description: Use when running commands in Windows PowerShell or generating DSH run_code programs, especially shell searches with `rg`, `git grep`, `Select-String`, `findstr`, Git revision path syntax, fixed-string patterns, quoted code snippets, native CLI arguments, npm/node/playwright commands, variable interpolation, commands copied from Bash, or calls to tools.grep and MCP browser tools. Prevents quoting, escaping, wildcard, pipeline, stderr, secret-log, and argument-boundary mistakes, JavaScript/JSON/regex/Windows-path escaping mistakes, missing current tool arguments such as pageId, and unsafe whole-program retries after partial effects. Also use when editing text files on Windows, to prevent mixed CRLF/LF edits.
---

# Windows PowerShell Safety

## DSH run_code: Mandatory Preflight

Apply this BEFORE every nontrivial DSH run_code program, even when no PowerShell is involved.
- Treat transport JSON, TypeScript/JavaScript source, tool argument JSON, regex, and PowerShell/native argv as DIFFERENT layers. Single quotes in JavaScript do not make a raw string.
- Use declared SDK grep/glob/read/edit tools instead of shell text-search/file-reading commands when they are available. Shell examples below do not override the active tool policy.
- Prefer a regex with no backslash when matching literal punctuation: opening parenthesis [(], closing parenthesis [)], dot [.].
- For actual backslashes, prefer String.raw tagged templates. The outer JSON still needs normal JSON escaping; serialize structured arguments rather than manually guessing extra escape levels.
- For Windows paths in JavaScript, prefer forward-slash paths or String.raw. Never paste unescaped backslashes into an ordinary JS literal: numeric path components can cause strict-mode octal SyntaxError; \t/\n/\v can silently alter paths.
- String.raw disables escape processing, NOT template interpolation. PowerShell ${name} can still be interpolated by JavaScript; keep such command text in an ordinary quoted string or explicitly protect the dollar sign.
- A backtick also ends a JavaScript template literal, including inside String.raw. When PowerShell text is embedded in a template, avoid the PowerShell backtick escape (for example `? or `: after a variable); build the string by concatenation instead: '$K/files/'+$e+'?ref='+$sha.
- Some SDK tools are deferred and can reject inside a program with "is deferred and not yet loaded" even after earlier use (seen with subagent and send_message). Load them in a separate step with tool_search or defer_execute_tool, then retry only the rejected call; earlier calls in that program may already have completed, so never replay the whole program.
- `ask_user_question` (structured choice control) is callable only inside a run_code program, so the whole program is capped at 600000 ms: if the user does not answer within about 10 minutes the control is closed and the program times out. Tell the user to choose within 10 minutes; after a timeout, say why and ask again with the control rather than silently switching to a typed list. Ask one decision batch per program and do no other slow work in it.
- When polling another DSH session for completion, use `session/state` `running === false`; `active` can stay `true` on an idle session, so a probe that requires `!active` never fires.
- Keep programs short and group only independent read-only operations. Run an unfamiliar required-argument tool probe separately BEFORE combining it with writes. Never replay a whole partially executed program blindly.

Verified source-level examples (these are JavaScript/TypeScript, not outer transport JSON):

```typescript
const pattern = 'service_now_request[(]';
await tools.grep({ pattern, path: 'repo/app', include: '*.py' });
// For an escaped regex instead:
const escaped = String.raw`service_now_request\(`;
// Inspect only non-secret arguments: JSON.stringify({ pattern: escaped })
const forward = 'C:/example/0548315/app';
const native = String.raw`C:\example\0548315\app`;
```

Do NOT copy this broken ordinary literal:

```typescript
const broken = 'service_now_request\('; // JS loses the backslash; regex has an unclosed group.
```

## MCP Current-Contract Check

- Use the current tool input schema, not a remembered SDK version. If a binding is typed unknown, the description alone is NOT proof of its required fields.
- On MCC, the captured navigate_page and take_snapshot schemas required pageId. This is dated source evidence, not the receiver tool contract: check the current schema on the target host. If it requires pageId, obtain the actual ID from list_pages and keep it explicit; never hardcode a future page ID or import MCC arguments into another browser API.
- First navigate/snapshot separately as read-only probes; only then perform UI mutations using the newest snapshot. Do not guess schemas for other browser tools.
- Required at pageId / MCP -32602 is argument validation, not a website, permission, or service-outage error. Correct only the missing argument and retry that read-only call.
- An unauthenticated DSH root page is not a dead server. Use only an already authorized token URL when browser access is necessary; never restart a listening service or expose/search for credentials to solve an unrelated skill edit. Local user-skill text updates do not require browser login.

## Chrome DevTools MCP: Missing Tools and Stdio Recovery

Use this workflow when Chrome/CDP access is already authorized but `mcp__chrome_devtools__...` tools are absent from the current turn. Prefer a working injected tool or Chrome extension. This recovery path does not override an explicit policy denial or a request to stop browser control.

### Inputs and Connection Workflow

1. Inspect enabled MCP configuration without printing secrets. Check the configured local debugging port. Reuse a listening controlled Chrome; do not close other Chrome windows or launch duplicate profiles to fix a client problem. If no listener exists, launch Chrome through an allowed route with a persistent profile outside the repository and enough disk space. Ask the user to log in when they chose manual login.
2. Separate package startup from MCP transport. Run the official package's `--version` directly through `exec_command` once before embedding npm/npx inside another process. If that succeeds, use the installed package instead of repeatedly downloading `@latest` in a nested child.
3. Resolve the executable and package entrypoint at runtime. Use the current `package.json` `bin` field; never persist an `_npx` hash or a machine-specific executable path in a reusable client. A cache override is per command, not a global npm configuration change. Prefer existing usable caches; use a temporary cache with enough space when necessary.

The following PowerShell preflight was the successful shape. Derive the script directory from the selected Node installation; verify it exists before use. A different Node distribution may expose a different npm layout.

```powershell
$taskNode = (Get-Command node.exe -ErrorAction Stop).Source
$taskNpmCli = Join-Path (Split-Path -Parent $taskNode) 'node_modules\npm\bin\npx-cli.js'
if (-not (Test-Path -LiteralPath $taskNpmCli)) { throw 'Discover this Node installation''s npm CLI before continuing' }
$taskCache = Join-Path $env:TEMP ('chrome-mcp-npm-' + [guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $taskCache | Out-Null
& $taskNode $taskNpmCli --cache $taskCache --yes chrome-devtools-mcp@latest --version
if ($LASTEXITCODE -ne 0) { throw 'Package preflight failed; inspect its actual error before retrying' }
$taskCandidates = @(
    Get-ChildItem -LiteralPath (Join-Path $taskCache '_npx') -Directory |
    ForEach-Object {
        $taskManifest = Join-Path $_.FullName 'node_modules\chrome-devtools-mcp\package.json'
        if (Test-Path -LiteralPath $taskManifest) { $taskManifest }
    }
)
if ($taskCandidates.Count -ne 1) { throw 'Resolve one matching package rather than guessing its cache hash' }
$taskPackage = Get-Content -LiteralPath $taskCandidates[0] -Raw | ConvertFrom-Json
$taskEntry = Join-Path (Split-Path -Parent $taskCandidates[0]) $taskPackage.bin.'chrome-devtools-mcp'
if (-not (Test-Path -LiteralPath $taskEntry)) { throw 'Package entrypoint missing' }
# Use this argv in the temporary stdio MCP client. Do not compose a shell string.
$taskServerArgv = @($taskNode, $taskEntry, '--browser-url=http://127.0.0.1:9222')
```

4. Start the resolved Node entrypoint directly from the temporary client with separate argv entries and piped stdin/stdout/stderr. Perform JSON-RPC `initialize`, then `notifications/initialized`, then `tools/list`. Use the advertised schemas before calling `list_pages`, `new_page`, `navigate_page`, `take_snapshot`, or `take_screenshot`; inspect every result and `isError`. Initialization alone is not completion.
5. Keep the client alive between calls. Plain `exec_command` stdin can reach EOF immediately, so `for line in sys.stdin` is unreliable as a keepalive. The verified alternative was a temporary UTF-8 JSONL request file: the live client reads appended complete lines, waits briefly at EOF, and retains the same server session. The parent tool writes requests with structured JSON serialization. Keep credentials and generated PATs out of this request file.
6. Read server stdout as newline-delimited JSON-RPC messages using a background reader and a queue, correlating responses by request ID. Drain stderr separately to prevent blocking; retain bounded diagnostics without secrets. Apply response deadlines and check child exit status early. Do not report a process that already exited as only a timeout, or send follow-up requests after failed initialization.
7. Obtain current page IDs from `list_pages`; obtain element UIDs from a fresh snapshot. Do not reuse IDs from another server session. Open a foreground page only when the user requested a visible browser. Verify the requested URL and rendered content before claiming browser access or login.

### Screenshot Output and Failure Recovery

- If `take_screenshot(filePath=...)` cannot write, inspect the actual result instead of claiming that the file exists. The verified fallback was `take_screenshot` without `filePath`, consuming its MCP `image` content in memory, and having the parent PowerShell tool write decoded bytes with `[System.IO.File]::WriteAllBytes`. Never print base64 image data. Verify the file exists before embedding its absolute path.
- Direct package preflight succeeded where npm launched inside the temporary Python client reported filesystem permission errors. This comparison proved an alternate startup path worked; it did not establish the OS-level cause. A generic npm permission error is not proof that Chrome, CDP, or the MCP server is unusable. Do not change ACLs, elevate, or keep trying unrelated caches without new evidence.
- An extension or Windows Computer Use URL-identification failure belongs to that route. A separately authorized CDP route may still work. An explicit instruction to stop computer use must be respected; do not switch routes in that same turn to evade it.
- The temporary client is disposable. Retain it only while the browser task continues; stop only its owned server process when finished. Do not kill Chrome, unrelated Node processes, or a DSH supervisor. Never depend on temporary scripts/cache paths being available in a future session.

### Credentials and Verified Outcome

- Prefer user-owned local credential files outside repositories. Derive their root from user/environment input and use one file per service. Read only credentials required for the authorized task. Never include passwords, PATs, OAuth secrets, or generated-key dialogs in snapshots, logs, reusable examples, or skill text. A username/password file is not an API PAT.
- For a future repair, validate the current package version, schemas, requested page content, and output file again. Do not substitute this historical result or a `dry_run` for current verification.
- Official entrypoint reference: https://github.com/ChromeDevTools/chrome-devtools-mcp/blob/main/docs/advanced-usage.md

## DSH Tool-Call Hygiene

- A tool call must be a real call. Never type tool-call markup or JSON into the reply text: it executes nothing, shows the user raw markup, and looks like you stopped working. If a call cannot be made, say so plainly.
- Check argument types before sending. Numbers and arrays are not strings: `timeoutMs`, `limit`, `offset` take numbers, `todos` takes an array. A schema rejection ("must be a number") means nothing ran; fix the type and retry once, do not resend the identical call.
- When the user must choose, call the host's structured choice control (for example `ask_user_question`) with the recommended option first. Fall back to a lettered text list only if the control is unavailable, and say why.
- Finish every reply. If output may be cut off, put the conclusion and the decision needed first.
- Delegating read-only inventories that call `gh`, `git`, or other native CLIs: do not use the `readonly` preset. Its sandbox runs PowerShell in ConstrainedLanguage mode and blocks named pipes, so `gh.exe` fails to start (access to the named pipe is denied) and the child can verify nothing. Use the `general` preset and state "no writes" in the brief.

## Browser UI Editing And Automation Gates

- Rich designers (flow editors, Monaco-style inputs) may not commit synthetic text: `Input.insertText` after a JS selection can update only the visible DOM while the underlying definition keeps the old value, and a later save silently persists that old value. Use real input events instead: triple-click to select the field content, Backspace, per-character `Input.dispatchKeyEvent` with `text`, then Tab to commit. After saving, reload the page and read the server state (code view, definition, or API) to verify; the editor display alone is not proof.
- A Power Automate send action under the Yes branch can be kept disabled with a constant false condition such as `equals('LOCKED', 'UNLOCKED')`. Equal values, such as `equals('LOCKED', 'LOCKED')`, evaluate to true. A run page that draws both branches can mislead: the branch label does not tell you whether an action ran. Check the action's own result icon on the run page (skipped is a grey dash, not a green check) and read the gate expression in code view before claiming that a guarded action did or did not execute.
- Treat a temporarily enabled send gate as an exposed write window: prepare the edit, run exactly once, then relock and verify by reloading, before reporting anything else. If a step in the window fails, restoring the gate takes priority over retries or reports.

## Failure Classification And Partial Effects

1. Syntax/compile error before run_code execution: no program operations ran. Fix source syntax/literals before retrying.
2. ToolCallError after earlier awaited calls: earlier goal/todo/file/network operations MAY already have completed. Inspect those effects; retry only the failed dependent operation.
3. Regex parse error: inspect the final non-secret pattern value, replace a literal delimiter with [(] when appropriate, and retry the scoped grep. Never switch to a forbidden shell search to hide the error.
4. Current MCP validation failure: consult the active schema/error, update required fields, probe read-only, then continue.
5. Distinguish expected failure assertions in a regression self-test from real operational errors. Do not deliberately submit known-broken tools to reproduce failures in the user session.

## Verification

From this skill directory, run node --check scripts/check_dsh_literals.mjs, then node scripts/check_dsh_literals.mjs. Both must exit0. The self-test uses synthetic fixed strings and compiles snippets without side effects; it does not invoke MCP or prove every provider schema.
For the line-ending guard, also run node --check scripts/check_line_endings.mjs and node scripts/check_line_endings.mjs --self-test. The self-test is synthetic and does not modify files; it is not evidence that a repository's format or build checks passed.
After editing, reload this skill through the official skill tool and verify the new trigger/sections are present. For new schema versions, refresh the contract examples from real read-only evidence rather than asserting that documentation prevents all errors.

## Default Checks

Before running a non-trivial PowerShell command, check these points:

- Use single quotes for literal search patterns.
- Do not backslash-escape double quotes inside single-quoted strings.
- Use `${var}` when interpolating a variable before `:` or another name character.
- Prefer separate CLI arguments over one composed command string.
- Do not use Bash here-doc syntax in PowerShell.
- For file operations, use native PowerShell cmdlets with `-LiteralPath`.
- Treat `-like` and `-notlike` as wildcard operators, not literal string operators.
- Give helper functions descriptive names and check short ones with `Get-Command <name> -All`: an alias takes precedence over a function of the same name, so a helper called `Rd` silently ran `Remove-Item` (`rd`). Alias precedence was reproduced with `gci` in Windows PowerShell 5.1 and PowerShell 7.
- Wrap generated output in `& { ... }` before piping a `foreach` loop.
- For native CLIs that may write benign stderr (`npm`, `node`, `playwright`, `python`, `gh`), capture output explicitly and check `$LASTEXITCODE`.
- For secret-bearing commands, write raw output to a temp log, redact before display, then remove the temp log.

## Text Edits: Preserve Line Endings

Before editing text files on Windows, inspect the applicable `.gitattributes`, `.editorconfig`, formatter settings, `git config --get core.autocrlf`, and `git ls-files --eol -- <affected paths>` inside the target repository. Use existing repository policy, not a blanket preference for LF or CRLF. Outside Git, inspect the existing file directly. An index reported as `i/lf` and a worktree reported as `w/crlf` is normal with checkout conversion, not mixed line endings.

- Check the affected files before and after edits, and before staging/committing. Do not assume a targeted patch preserves CRLF: an editor or patch tool can insert LF into an otherwise CRLF file.
- Run the read-only checker below against explicit affected UTF-8/ASCII text paths. It prints paths and counts, never file contents. Exit 0 means uniform LF/CRLF or no newlines; exit 1 means mixed endings or lone CR; exit 2 means a read/input error or unsupported NUL-containing input. It does not validate the project's preferred EOL style or formatting.
- If the baseline is already mixed, record that before editing; do not blame the new patch without evidence. Stop before committing affected mixed files. Normalize only files in scope with the approved formatter/editor and recheck; ask before touching unrelated files or changing project-wide policy.
- Preserve encoding/BOM and substantive contents during normalization. Run the project's formatter check plus `git diff --check` and inspect both working/staged diffs. A clean Git diff alone does not prove the physical worktree passes formatting: Git may normalize EOL on comparison.
- Do not change global `core.autocrlf`, introduce `.gitattributes`/`.editorconfig` policy, run repository-wide conversion, or normalize secret/config files unless explicitly requested.

```powershell
# Set taskSkillDir to the discovered installed skill directory, and taskAffectedFiles to exact file paths.
$taskChecker = Join-Path $taskSkillDir 'scripts/check_line_endings.mjs'
node $taskChecker @taskAffectedFiles
if ($LASTEXITCODE -ne 0) { throw 'Line-ending check failed; do not commit.' }
# Also examine the eventual commit, not just the worktree.
git diff --check
git diff --cached --check
```

## Literal Search Patterns

Distinguish PowerShell cmdlets from native executables.
PowerShell stores double quotes inside single-quoted strings literally, but native executables receive arguments through Windows argv parsing.
For native executables such as `git.exe`, `rg.exe`, and `python.exe`, embedded double quotes may be stripped unless escaped for native argv.

For PowerShell cmdlets such as `Select-String`, do not escape double quotes:

```powershell
$pattern = 'name="delivery_outside_tel"'
Select-String -Path .\src\file.tsx -Pattern $pattern -SimpleMatch
```

For native CLIs, either escape embedded double quotes or search for a shorter quote-free token:

```powershell
git grep -n -F 'name=\"delivery_outside_tel\"' origin/main -- src
git grep -n -F 'restrictInput(e.target.value' origin/pr/1701 -- src
rg -n -F 'setValue(\"address2\"' src
```

To inspect what a native executable receives, print argv:

```powershell
python -c "import sys; print(repr(sys.argv[1]))" 'setValue(\"address2\"'
```

Expected output:

```text
'setValue("address2"'
```

If this prints `setValue(address2`, the quotes were stripped before the target CLI received the argument.

## Variable Interpolation

PowerShell treats `:` after a variable name as part of scoped variable syntax.
Use `${var}` when a variable is followed by `:`.

Good:

```powershell
"--- ${file}:$($line)"
```

Bad:

```powershell
"--- $file:$($line)"
```

The bad form can fail with `Variable reference is not valid`.

## Literal Versus Wildcard Matching

PowerShell wildcard operators interpret `*`, `?`, and `[]`.
Do not use `-like` for literal markers that contain square brackets, such as GitHub issue tags.

Good:

```powershell
$comment.body.StartsWith('[controller-key-rotation-published][mcc]')
$comment.body.Contains('[mcc-e2e-complete]')
$comment.body -match ('^' + [regex]::Escape('[review-complete]'))
```

Bad:

```powershell
$comment.body -like '[controller-key-rotation-published][mcc]*'
```

The bad form treats bracketed text as wildcard character classes and can throw `WildcardPatternException`.

## Piping Loop Output

PowerShell does not pipe directly from a `foreach` statement.
Wrap the loop in a script block when generated objects should flow into another command.

Good:

```powershell
& {
  foreach ($path in $paths) {
    [pscustomobject]@{
      Path = $path
      Exists = (Test-Path -LiteralPath $path)
    }
  }
} | Format-Table -AutoSize
```

Bad:

```powershell
foreach ($path in $paths) {
  [pscustomobject]@{ Path = $path }
} | Format-Table -AutoSize
```

The bad form can fail with `An empty pipe element is not allowed`.

## Git Revision Paths

Use a backtick before `:` when constructing `rev:path` inside an interpolated string.

Good:

```powershell
git show "origin/main`:src/components/atomic/ActiveTextField.tsx"
git show "${rev}`:${path}"
```

For a literal rev path, no backtick is needed:

```powershell
git show origin/main:src/components/atomic/ActiveTextField.tsx
```

## Paths, CLI Contracts, And Owned Temporary Handles

- Discover unfamiliar existing paths with the filesystem glob tool before reading; do not assume mirrored repositories use the same test directory. A failed read makes no file change, but earlier calls in the program may already have completed.
- A read result may contain fewer lines than requested because of payload limits. Before any whole-file reconstruction, verify continuous line numbers through `totalLines`; continue with `offset = lastReturnedLine + 1` until complete. Never overwrite a long file from only the returned prefix. Prefer targeted edits; if an owned-only truncation occurs, stop, verify its exact path/lease, recover only that file from the known clean baseline and prove the tail/functions are intact before continuing.
- In generated JavaScript program source, avoid hand-quoted single-quote strings containing prose apostrophes such as `don't`; bind text with a correctly serialized JSON string or safe double-quoted literal. Compile/pure-preflight generated source before any tool side effects. Parser rejection means no tools in that program ran; do not infer partial mutations from that rejection.
- Check the exact native subcommand help before using an unverified flag in a mutation. GitHub CLI REST `gh api` uses a fully qualified endpoint and does not accept the `gh pr` subcommand's `--repo` flag.
- Never use `git remote -v`, remote URL getters, or raw Git config output as routine repo orientation: URLs can contain embedded credentials. Supplied owner/repo, root, branch, status and commit ids suffice. If exposed, stop repeating it, report the fact without the value, and request human account handling rather than rotating credentials silently.
- In Windows-only offline tests that redirect file logging into an owned temporary directory, close every owned handler before cleanup. Put `logging.shutdown()` or explicit handler closes in `finally` before `TemporaryDirectory` exits. Tests passing followed by a cleanup error is NOT a successful command; fix the harness and rerun without changing production code.

## Native CLI Arguments

Prefer direct argument lists.
Do not compose one large command string unless there is no alternative.

Good:

```powershell
git grep -n -F 'restrictInput(e.target.value' origin/pr/1701 -- src/components
rg -n -F 'field.onChange(filteredValue)' src/components
```

Avoid:

```powershell
$cmd = "git grep -n -F 'restrictInput(e.target.value' origin/pr/1701 -- src/components"
Invoke-Expression $cmd
```

## Native CLI Stderr And Exit Codes

Windows PowerShell can surface native stderr as `NativeCommandError`, especially under `$ErrorActionPreference = 'Stop'`.
Do not let warning text from `node`, `npm`, `playwright`, `python`, or similar tools decide whether a command succeeded.
Capture stdout and stderr to a log, then check `$LASTEXITCODE`.

For commands where raw output may include secrets, do not stream output to the chat.
Write to a temp log, redact, summarize, and remove the log.

Preferred pattern:

```powershell
$logPath = Join-Path $env:TEMP ('tool-' + [guid]::NewGuid().ToString('N') + '.log')
$command = 'npm run test > "' + $logPath + '" 2>&1'
& cmd.exe /d /s /c $command
$exitCode = $LASTEXITCODE

$raw = Get-Content -LiteralPath $logPath -Raw
$redacted = $raw `
  -replace 'Bearer\s+[^\s''"\}\],)]+', 'Bearer [REDACTED]' `
  -replace '(ATH_(E2E_)?MACHINE_KEY\s*=\s*)[^\s]+', '$1[REDACTED]'

Remove-Item -LiteralPath $logPath -Force -ErrorAction SilentlyContinue
if ($exitCode -ne 0) {
  throw "Command failed with exit code ${exitCode}`n${redacted}"
}
```

Use this pattern for Playwright or staging tests that may include auth headers, API keys, cookies, traces, screenshots, or replayable requests.

## Bash Syntax To Avoid

PowerShell does not support Bash here-docs:

```powershell
python - <<'PY'
```

Use `python -c`, a temporary file, or a script already in the repository.

## Recovery Rule

If a search returns no matches but the pattern is expected to exist:

1. Identify whether the search tool is a PowerShell cmdlet or native executable.
2. Print the exact native argv with `python -c "import sys; print(repr(sys.argv[1]))" <pattern>`.
3. Try a shorter quote-free fixed string first.
4. Use `git show rev:path` or `Get-Content -Encoding UTF8` to inspect the target lines.
