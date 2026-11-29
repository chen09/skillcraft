---
name: dsh-upgrade-history-safety
description: Safely upgrade, rebuild, switch, or repair a local DeepSeek Harness (DSH) installation that has persisted sessions. Use before any DSH runtime or plugin update, launcher change, restart following a format change, or history-load failure, especially errors mentioning SessionFormatUnsupportedError, v0/v1/v2/v3 migration, an unknown event, a subagent descriptor, or web/openai-codex-search-llm-request.
---

# DSH upgrade and history-safety gate

## Non-negotiable boundary

- Treat `$DSH_HOME/sessions` as immutable evidence. Never rename, delete, decompress-in-place, or overwrite `session*.jsonl[.zstd]` source generations.
- Never point the scheduled launcher or desktop shortcut at a candidate runtime until the candidate passes the full history preflight.
- A successful `http://127.0.0.1:3080` response is not enough: it proves the server started, not that historical sessions can open.
- Keep the last working runtime and a verified persistent local backup of the entire DSH home until post-upgrade history validation succeeds. Select an approved destination actually present on the receiver; MCC disk letters are not requirements.

## Required upgrade sequence

1. State the candidate version, current active version, persistent `DSH_HOME`, and the planned rollback runtime. Do not use `master` when a release/tag is the stated target.
2. Back up the whole DSH home, especially `sessions`, to a timestamped approved persistent location with sufficient space, independently recoverable from the runtime. Record that the copy completed before any upgrade mutation.
3. Build/install the candidate runtime in a parallel directory. Do not switch the launcher, scheduled task, or shortcut yet.
4. Stage a verified, independent copy of the sessions under an isolated DSH home. Run the target runtime's reader and the independent `dsh-codex` preview against that copy with the target release's event catalog. Follow the checks below before using [scripts/Invoke-DSH-History-Preflight.ps1](scripts/Invoke-DSH-History-Preflight.ps1).
5. If **any** preflight failure remains, stop the upgrade cutover. Do not mark the runtime update as complete. Diagnose the exact event/schema and add a narrow, tested migration that creates only a new current generation.
6. Only after a 0-failure dry-run, stop every DSH writer (scheduled supervisor, worker, and Web process) and verify that the actual approved listener port is no longer listening. If using the helper with `-Apply`, pass that port with `-ListeningPort` and verify the catalog used by the CLI in the apply home too.
7. After any repair, refresh the isolated copy from the resulting session tree and rerun both read-only checks. Require 0 failures and 0 remaining repairs. If a separately reviewed migration was required, confirm the generated current-format sibling files coexist with unchanged older source files. The bundled reader itself performs no migration.
8. Switch the launcher, restart DSH, verify the authenticated Web server, and open a representative recent session plus every session previously reported as broken. If an old-session route fails, roll back the launcher rather than deleting session files.

## Read-only compatibility preflight

`$DSH_HOME/maintenance/Repair-DSH-History.mjs` is the durable local history reader on MCC. A distribution snapshot is included at [scripts/Repair-DSH-History.mjs](scripts/Repair-DSH-History.mjs). The reader imports the **candidate** runtime's actual JSONL persistence implementation and opens/fully reads every current session generation, including frame, header, migration, vocabulary, and event validation. It requires the source-build layout `vendor/cordis/lib` and `packages/session/session-persistence-jsonl/lib`; do not claim it supports a packaged runtime with a different layout without adapting and testing it.

It is read-only: `--apply` is an explicit no-op compatibility mode and never alters a source generation. The previously needed legacy repairs have already published validated v3 siblings; keep those older generations as evidence. If a future candidate reports an unsupported shape, stop the cutover and add only an exact, lossless, independently tested sibling-generation migration. Never weaken the reader or mark an unknown event ignorable merely to make preflight pass.

Before running either reader:

- Copy the session files into a separate preflight directory. Preserve relative paths and generation names. Compare each copied file's SHA-256 with the corresponding file in the verified backup. Require a regular file with a link count of 1 for each copy. A hard link can pass the SHA-256 check and still fail `dsh-codex` with `source must be a single-link regular file`. Recreate any linked or mismatched input as a separate file and verify it again before running the preview.
- Use the event catalog shipped with or resolved by the exact target DSH runtime. In the isolated environment, check the package version and resolved location of `@deepseek-ai/dsh-session-format-catalog` from the independent CLI's import context and compare them with the target runtime's dependency tree. If the CLI resolves a different catalog, use a compatible isolated CLI installation that resolves the target catalog, then verify resolution again. An older active profile can label events supported by the target as unsupported. Keep the old production dependency tree out of this check.

Invoke the verified `dsh-codex` binary directly with `repair-session <copied-sessions-directory> --json` and omit `--apply`. On Windows, `dsh plugin exec` can leave a detached package-manager child after a cold build. The PowerShell helper uses the CLI under `-DshHome` without checking catalog resolution itself. Point the dry-run at the isolated home only after verifying that CLI and its catalog. Run both readers on the same copy and inspect both summaries before cutover.

## Post-upgrade tool and plugin-install gates

- After switching runtimes, run one trivial programmatic tool call (for example `run_code` with `return 1;`) in a new session. A Windows `Job runner exited with exit code 1` can be the outer symptom of a worker module load failure: check that every `@deepseek-ai/*` package the subprocess worker imports resolves in the profile dependency tree at the runtime version (a missing sibling such as `dsh-error` raises `ERR_MODULE_NOT_FOUND`).
- If profile `node_modules` or the lockfile were produced under another home (candidate or test home), check `node_modules/.modules.yaml` `virtualStoreDir` and every local `link:`/`file:` path in the lockfile before any `dsh plugin` command. Correct them only when they are actually stale; fixing only one leaves broken junctions and a half-applied install.
- Install plugins at an exact version. Rehearse in an isolated `DSH_HOME` and port, keep the passing lockfile as the approved baseline, and gate cutover on direct dependencies, `@deepseek-ai/*` and the target plugin resolving exactly as in that baseline. Treat any downgrade as a risk. Before rolling back, save the lockfile the install actually produced and compare it by dependency graph; an install exit code of 0 is not acceptance.
- When the agent itself runs inside the DSH being restarted, launch a detached switch script (stop listener, install, restart, verify, roll back on failure) that writes a result file, and wait on that file instead of the live session.

## Reboot and liveness safety on this host

- The following D:/S: and 3080 conventions are MCC-specific. Apply them only where those disks, launchers and port actually exist; other Windows hosts and macOS must retain their own approved installation and startup mechanisms.
- `D:\apps` is a disposable runtime cache. Keep launchers, profiles, credentials, history validators, and bootstrap diagnostics under persistent user paths. If the D: runtime is absent or stale, wait for the required S: source files before starting the supervisor; do not let a transient post-logon mount delay consume its retry circuit.
- A DSH Web route is authenticated by a launch token. Never use an unauthenticated HTTP response (`/`, `favicon.svg`, or a plugin route) as the supervisor's liveness check: `401`, timeout, or redirect does not mean the Web process is unhealthy. The supervisor should use the bound local port for liveness; the desktop opener must obtain and open the token URL recorded in the active run's stdout.
- A full cold rebuild on this host may take up to 900 seconds after the source is ready. The supervisor waits up to 900 seconds for S:; the desktop opener must allow the combined 1800-second end-to-end cold start. Keep the scheduled task and desktop shortcut on the independent launcher chain. Do not launch a foreground Web process owned by the current agent as a replacement.

## Invocation

On Windows, resolve the installed skill directory and approved candidate runtime from the target machine, then use the helper after the candidate has been built. Its bundled reader can be supplied explicitly; no MCC user directory is required:

```powershell
& (Join-Path $skillRoot 'scripts/Invoke-DSH-History-Preflight.ps1') `
  -RuntimeRoot $candidateRuntime -DshHome $isolatedPreflightHome `
  -MaintenanceScript (Join-Path $skillRoot 'scripts/Repair-DSH-History.mjs')
```

After the dry-run passes, all DSH writers are stopped, and the CLI in the apply home resolves the verified target catalog:

```powershell
& (Join-Path $skillRoot 'scripts/Invoke-DSH-History-Preflight.ps1') `
  -RuntimeRoot $candidateRuntime -DshHome $persistentDshHome `
  -ListeningPort $approvedListenerPort `
  -MaintenanceScript (Join-Path $skillRoot 'scripts/Repair-DSH-History.mjs') -Apply
```

The helper returns non-zero on any failure, remaining repair, invalid candidate runtime, running service on the configured listener port during `-Apply`, or disagreement between independent preflights. Treat this as a hard release gate.

On macOS/Linux, the bundled Node reader is available but the PowerShell process/port check is Windows-specific. Set `DSH_RUNTIME_ROOT` to the candidate and `DSH_HOME` to the isolated preflight home. Run `node <skill-dir>/scripts/Repair-DSH-History.mjs <DSH_HOME>/sessions --json`, then run the verified `dsh-codex` binary with `repair-session <DSH_HOME>/sessions --json`. Inspect both exit codes and all failures/pending results. Determine and stop every writer using the target host's own process/service controls before any actual migration. macOS execution has not been validated by MCC; source-layout compatibility and real history opens must be independently verified there.

## Reporting requirement

Before saying an upgrade or repair is complete, record the candidate version/commit, resolved event catalog, backup location, copy verification and both dry-run summaries. Include the applied-session count, post-apply zero-failure summaries, raw-source preservation evidence, service health and actual session-open verification. Update the active continuity handoff with these facts.
