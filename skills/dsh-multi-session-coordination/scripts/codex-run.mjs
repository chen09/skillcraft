#!/usr/bin/env node
// Run one Codex CLI task from a coordinator (a DSH, Claude or other agent that can run Node) and collect the answer.
//
//   node codex-run.mjs <task-file> --out <answer-file> [--cwd <dir>] [--sandbox read-only|workspace-write]
//                      [--timeout-sec <n>] [--keep-log] [--pass-env NAME,NAME]
//
// - The task file (strict UTF-8) is copied to a private temporary directory and given to `codex exec` as its prompt. Codex writes its
//   answer and log inside that directory; only a successful run publishes the answer to --out (replacing any older file), so two
//   runs never read each other's answer or delete each other's files unless they share the same --out.
// - Default sandbox is read-only. That stops Codex writing local files; it does NOT stop it reading files the user can read,
//   and it does not limit tools Codex gets from its own configuration (for example MCP tools). See references/codex-channel.md.
// - The child gets a short allow-list of environment variables, not the coordinator's whole environment (no tokens, no DSH_*).
//   Add names with --pass-env only when the task needs them.
// - There is deliberately no option for `--dangerously-bypass-approvals-and-sandbox`: it needs the user's consent for each
//   run, so run it by hand.
// - Starts a NEW Codex session every time. It cannot resume a session that the Codex desktop app has open.
// - Codex's log (it repeats the task and may hold file contents) is deleted with the temporary directory after a success unless
//   --keep-log; after a failure or timeout it is copied to <answer-file>.log. Put --out outside any repository.
// Exit codes: 0 answer written; 1 usage, bad input or I/O error; 2 timeout (Codex was stopped; if the stop failed this is
// printed); 3 Codex failed; 4 no answer; 5 Codex not found. CODEX-DONE only means this run produced an answer; whether a
// review passed is in the answer text.
// CODEX_BIN (optional): a codex.js file (run with this Node) or a native executable. A .cmd or .bat launcher is refused (Node
// cannot start it safely); point at the codex.js it calls. Without CODEX_BIN, PATH is searched for the npm layout
// (node_modules/@openai/codex/bin/codex.js next to the launcher), then for a native codex executable.
import { readFileSync, writeFileSync, openSync, closeSync, existsSync, statSync, mkdirSync, mkdtempSync, rmSync, accessSync, constants } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { delimiter, join, dirname, resolve } from 'node:path';
import { tmpdir } from 'node:os';

const USAGE = 'usage: codex-run.mjs <task-file> --out <file> [--cwd <dir>] [--sandbox read-only|workspace-write] [--timeout-sec <n>] [--keep-log] [--pass-env A,B]';
const ENV_ALLOW = ['SystemRoot', 'SystemDrive', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'windir', 'COMSPEC', 'USERPROFILE', 'HOME', 'USERNAME', 'APPDATA', 'LOCALAPPDATA', 'TEMP', 'TMP', 'TMPDIR', 'PATH', 'PATHEXT', 'CODEX_HOME', 'LANG', 'LC_ALL', 'TERM', 'SHELL', 'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_CACHE_HOME', 'NO_PROXY', 'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS']; // proxy URLs can hold a password: pass HTTP_PROXY/HTTPS_PROXY/ALL_PROXY, and OPENAI_API_KEY for API-key logins, with --pass-env;

function readUtf8(path) {
  const buf = readFileSync(path);
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error('UTF-16 file; save it as UTF-8');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  if (text.includes('\u0000')) throw new Error('file contains NUL characters; save it as UTF-8');
  return text;
}
function insideGit(dir) { for (let d = dir; ; d = dirname(d)) { if (existsSync(join(d, '.git'))) return true; if (dirname(d) === d) return false; } }
function executable(p) { try { if (!statSync(p).isFile()) return false; if (process.platform !== 'win32') accessSync(p, constants.X_OK); return true; } catch { return false; } }
function findCodex() {
  const viaJs = (js) => ({ cmd: process.execPath, pre: [js] });
  const bin = process.env.CODEX_BIN;
  if (bin) {
    if (/\.(cmd|bat)$/i.test(bin)) return { refused: 'CODEX_BIN is a .cmd/.bat launcher; point it at the codex.js it runs or at a native executable' };
    return /\.js$/i.test(bin) ? viaJs(bin) : { cmd: bin, pre: [] };
  }
  const dirs = (process.env.PATH || process.env.Path || '').split(delimiter).filter(Boolean);
  for (const d of dirs) { const js = join(d, 'node_modules', '@openai', 'codex', 'bin', 'codex.js'); if (existsSync(js)) return viaJs(js); }
  for (const d of dirs) { const n = join(d, process.platform === 'win32' ? 'codex.exe' : 'codex'); if (executable(n)) return { cmd: n, pre: [] }; }
  return null;
}
function parse(args) {
  const o = { sandbox: 'read-only', 'timeout-sec': '540', 'keep-log': false };
  const task = args[0];
  if (!task || task.startsWith('--')) throw new Error(USAGE);
  const seen = new Set();
  for (let i = 1; i < args.length; i++) {
    const k = args[i]?.startsWith('--') ? args[i].slice(2) : '';
    if (!['out', 'cwd', 'sandbox', 'timeout-sec', 'keep-log', 'pass-env'].includes(k) || seen.has(k)) throw new Error(USAGE);
    seen.add(k);
    if (k === 'keep-log') { o[k] = true; continue; }
    const v = args[++i];
    if (v === undefined || v.startsWith('--')) throw new Error(USAGE);
    o[k] = v;
  }
  if (!o.out) throw new Error(USAGE);
  if (!['read-only', 'workspace-write'].includes(o.sandbox)) throw new Error('sandbox must be read-only or workspace-write');
  const secs = Number(o['timeout-sec']);
  if (!Number.isFinite(secs) || secs < 10 || secs > 3600) throw new Error('timeout-sec must be 10..3600');
  return { task, ...o, secs };
}
const same = (a, b) => resolve(a).toLowerCase() === resolve(b).toLowerCase();

async function main() {
  let a; try { a = parse(process.argv.slice(2)); } catch (e) { console.log(e.message); return 1; }
  let text; try { text = readUtf8(a.task); } catch (e) { console.log('Cannot read the task file as UTF-8: ' + e.message); return 1; }
  if (!text.trim()) { console.log('The task file is empty'); return 1; }
  const codex = findCodex();
  if (!codex) { console.log('Codex not found: put it on PATH or set CODEX_BIN'); return 5; }
  if (codex.refused) { console.log(codex.refused); return 5; }
  const out = resolve(a.out); const log = out + '.log'; const cwd = resolve(a.cwd || process.cwd());
  if (same(out, a.task) || same(log, a.task)) { console.log('--out must not be the task file'); return 1; }
  if (!existsSync(cwd) || !statSync(cwd).isDirectory()) { console.log('--cwd is not a directory'); return 1; }
  if (process.platform === 'win32' && !(process.env.SystemRoot || process.env.windir)) { console.log('SystemRoot is not set; pass the Windows environment (SystemRoot, USERPROFILE, APPDATA, LOCALAPPDATA, TEMP, PATH) to this process'); return 1; }
  const env = {};
  for (const k of [...ENV_ALLOW, ...(a['pass-env'] ? a['pass-env'].split(',').map((s) => s.trim()).filter(Boolean) : [])]) if (process.env[k] !== undefined) env[k] = process.env[k];
  let tmp; let logFd; let inFd; let tmpAnswer; let tmpLog;
  try {
    mkdirSync(dirname(out), { recursive: true });
    tmp = mkdtempSync(join(tmpdir(), 'codex-run-')); // private (0700 on POSIX); holds the task copy, the answer and the log of this run only
    const tf = join(tmp, 'task.txt'); writeFileSync(tf, text, { mode: 0o600 });
    tmpAnswer = join(tmp, 'answer.txt'); tmpLog = join(tmp, 'codex.log');
    logFd = openSync(tmpLog, 'wx', 0o600); inFd = openSync(tf, 'r'); // files, not pipes: works under confined sandboxes too
  } catch (e) { console.log('I/O error: ' + e.message); if (tmp) rmSync(tmp, { recursive: true, force: true }); return 1; }
  let child; let spawnError = null;
  try {
    child = spawn(codex.cmd, [...codex.pre, 'exec', '-s', a.sandbox, '-C', cwd, ...(insideGit(cwd) ? [] : ['--skip-git-repo-check']), '-o', tmpAnswer, '-'],
      { stdio: [inFd, logFd, logFd], windowsHide: true, env, detached: process.platform !== 'win32' });
  } catch (e) { spawnError = e; }
  closeSync(inFd); closeSync(logFd);
  // Remove the temporary directory; if that fails (a stuck child may still hold files) say where it is.
  const cleanup = () => { try { rmSync(tmp, { recursive: true, force: true }); return ''; } catch { return ' (temporary directory could not be removed: ' + tmp + ')'; } };
  // Copy the log next to the answer for diagnosis; if that fails, point at the temporary copy and keep it.
  const keepLog = () => { try { writeFileSync(log, readFileSync(tmpLog), { mode: 0o600 }); return log; } catch { return tmpLog + ' (could not copy next to the answer)'; } };
  if (spawnError) { const n = cleanup(); console.log('Cannot start Codex: ' + spawnError.code + n); return spawnError.code === 'ENOENT' ? 5 : 3; }
  let stopFailed = false;
  const killTree = () => {
    if (process.platform === 'win32') { const r = spawnSync(join(process.env.SystemRoot || process.env.windir, 'System32', 'taskkill.exe'), ['/PID', String(child.pid), '/T', '/F'], { stdio: 'ignore', timeout: 10000 }); if (r.status !== 0 && r.status !== 128) stopFailed = true; }
    else { try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { stopFailed = true; } } }
  };
  let timedOut = false; let interrupted = false; let stuckResolve;
  const stuck = new Promise((r) => { stuckResolve = r; });
  const stopAndWatch = () => { killTree(); setTimeout(() => stuckResolve({ stuck: true }), 10000).unref(); }; // 10 s to confirm the exit
  const timer = setTimeout(() => { timedOut = true; stopAndWatch(); }, a.secs * 1000);
  const onSignal = () => { interrupted = true; stopAndWatch(); };
  process.on('SIGINT', onSignal); process.on('SIGTERM', onSignal);
  const exit = new Promise((r) => { child.on('error', (e) => r({ error: e })); child.on('exit', (c) => r({ code: c })); });
  const res = await Promise.race([exit, stuck]);
  clearTimeout(timer); process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
  if (res.stuck) child.unref(); // do not let a child we could not stop keep this process alive
  const unconfirmed = stopFailed || res.stuck ? 'COULD NOT CONFIRM Codex stopped, check for leftover processes' : 'stopped';
  if (res.error) { const n = cleanup(); console.log('Cannot run Codex: ' + res.error.code + n); return res.error.code === 'ENOENT' ? 5 : 3; }
  if (interrupted) { const l = keepLog(); const n = cleanup(); console.log('CODEX-INTERRUPTED; ' + unconfirmed + '; log: ' + l + n); return 2; }
  if (timedOut || res.stuck) { const l = keepLog(); const n = cleanup(); console.log('CODEX-TIMEOUT after ' + a.secs + 's; ' + unconfirmed + '; log: ' + l + n); return 2; }
  if (res.code !== 0) { const l = keepLog(); const n = cleanup(); console.log('CODEX-FAILED exit ' + res.code + '; log: ' + l + n); return 3; }
  let ok = false; try { const st = statSync(tmpAnswer); ok = st.isFile() && st.size > 0; } catch {}
  if (!ok) { const l = keepLog(); const n = cleanup(); console.log('CODEX-NO-ANSWER; log: ' + l + n); return 4; }
  try { writeFileSync(out, readFileSync(tmpAnswer)); } catch (e) { const l = keepLog(); const n = cleanup(); console.log('Cannot write the answer file: ' + e.code + '; log: ' + l + n); return 1; }
  let note = '';
  if (a['keep-log']) note = '; log: ' + keepLog();
  note += cleanup();
  console.log('CODEX-DONE answer: ' + out + note);
  return 0;
}
// Return an exit code instead of process.exit(): exiting while child handles close can abort Node on Windows.
process.exitCode = await main().catch((e) => { console.log('Unexpected error: ' + (e && e.message)); return 1; });
