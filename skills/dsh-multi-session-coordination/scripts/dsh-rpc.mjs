#!/usr/bin/env node
// Local RPC helper for a DeepSeek Harness (DSH) Web server. Lets a coordinator (a DSH, Codex or Claude
// session) inspect, compact and hand work to other DSH sessions on the same machine.
//
//   node dsh-rpc.mjs find <keyword>                      sessions whose workspace directory name contains the keyword
//   node dsh-rpc.mjs state <sessionId>                   {running, active, queue, ...}; idle means running === false
//   node dsh-rpc.mjs perm <sessionId>                    permission preset (session/projections permissions.currentValue)
//   node dsh-rpc.mjs ctx <sessionId>                     context size in tokens (contextPressure.projectedTokens)
//   node dsh-rpc.mjs model <sessionId>                   model the session uses next (modelSelection.next)
//   node dsh-rpc.mjs compact <sessionId>                 run /compact; prints the result text
//   node dsh-rpc.mjs prompt <sessionId> <file> [queue|steer]   post the file's text as a user message (queue: idle session only; steer: only a running session)
//   node dsh-rpc.mjs send <sessionId> <file>             queue the file's text (strict UTF-8) as a user message to any session, even a running one (no idle, permission or model change); for replies to a coordinator
//   node dsh-rpc.mjs call <method> <json>                any other RPC; json is the args object
//
// Environment:
//   DSH_HOME                   required. The DSH data directory (holds sessions/ and .browser-launch-url.tmp).
//   DSH_RPC_MODEL_PROVIDER, DSH_RPC_MODEL, DSH_RPC_EFFORT
//                              optional. When provider and model are set, `prompt` first switches the target session
//                              to that model if its next model differs. Unset = never touch the model.
//   DSH_RPC_SEND_TO            optional. When set, `send` refuses every session id except this one (binds a worker's replies to its coordinator).
//   DSH_RPC_ANY_PERMISSION=1   (exactly 1) let `prompt` post to a session that is not in danger-full-access.
// Needs Node 20 or later (Headers.getSetCookie). `call` sends the JSON you give as the args object, unchanged.
//
// Contract used (verified on DSH Web, Windows): the launch URL file is exchanged for a session cookie; requests are
// POST <origin>/api/<method> with {type:"client-request", rpcId, method, payload:{args}}. session/* methods wrap
// their args as {request:{...}}. The launch URL and cookie are secrets and are never printed.
import { readFileSync, readdirSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { join } from 'node:path';

const DATA = process.env.DSH_HOME;
// Read a text file as strict UTF-8 (TextDecoder drops one leading UTF-8 BOM). Anything else (UTF-16, a legacy code page) would be sent as garbage, so refuse it.
function readUtf8(path) {
  const buf = readFileSync(path);
  if ((buf[0] === 0xff && buf[1] === 0xfe) || (buf[0] === 0xfe && buf[1] === 0xff)) throw new Error('UTF-16 file; save it as UTF-8');
  const text = new TextDecoder('utf-8', { fatal: true }).decode(buf);
  if (text.includes('\u0000')) throw new Error('file contains NUL characters; save it as UTF-8');
  return text;
}
const [cmd, a1, a2, a3] = process.argv.slice(2);
if (!cmd || !['find', 'state', 'perm', 'ctx', 'model', 'compact', 'prompt', 'send', 'call'].includes(cmd)) {
  console.log('usage: find|state|perm|ctx|model|compact|prompt|send|call (see header of this file)');
  process.exit(1);
}
if (!DATA) { console.log('DSH_HOME is not set (the DSH data directory containing sessions/ and .browser-launch-url.tmp)'); process.exit(1); }

if (cmd === 'send') { // validate before any login
  const only = process.env.DSH_RPC_SEND_TO; // set but empty = refuse every target
  if (process.argv.length !== 5 || !a1 || !a2) { console.log('usage: send <sessionId> <file>'); process.exit(1); }
  if (only !== undefined && a1 !== only) { console.log('REFUSED: DSH_RPC_SEND_TO does not allow this target'); process.exit(1); }
}

if (cmd === 'find') {
  const S = join(DATA, 'sessions'); const out = [];
  for (const ws of readdirSync(S)) {
    if (!ws.toLowerCase().includes(String(a1 ?? '').toLowerCase())) continue;
    for (const s of readdirSync(join(S, ws))) if (s.startsWith('session-')) out.push(ws + '  ' + s);
  }
  console.log(out.join('\n') || 'NOT FOUND');
  process.exit(0);
}

let launch; let base;
try {
  launch = readFileSync(join(DATA, '.browser-launch-url.tmp'), 'utf8').trim();
  const u = new URL(launch);
  // The launch URL carries a login token. Only ever send it to this machine.
  if (!['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname) || !['http:', 'https:'].includes(u.protocol)) throw new Error('not loopback');
  base = u.origin;
} catch { console.log('DSH_HOME/.browser-launch-url.tmp is missing, invalid or not a loopback URL (is DSH Web running on this machine?)'); process.exit(1); } // never print the URL or the parse error: it holds the login token
async function login() {
  const r = await fetch(launch, { redirect: 'manual', signal: AbortSignal.timeout(20000) });
  const cookie = r.headers.getSetCookie().map((s) => s.split(';')[0]).join('; ');
  if (r.status !== 303 || !cookie) throw new Error('AUTH_FAILED ' + r.status);
  return cookie;
}
async function rpc(cookie, method, args, timeoutMs = 60000) {
  const r = await fetch(base + '/api/' + method, {
    method: 'POST',
    headers: { Cookie: cookie, Origin: base, 'Content-Type': 'application/json' },
    redirect: 'manual',
    body: JSON.stringify({ type: 'client-request', rpcId: randomUUID(), method, payload: { args } }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const d = await r.json();
  if (!d.result || d.result.ok === false) throw new Error('RPC_FAILED ' + method + ' ' + JSON.stringify(d.result?.error ?? d).slice(0, 400));
  return d.result.value;
}

// Return exit codes instead of calling process.exit(): on Windows, exiting while fetch connections are still closing aborts Node with a libuv assertion.
async function main() {
  const cookie = await login();
  const proj = async (id) => (await rpc(cookie, 'session/projections', { request: { sessionId: id } })).values ?? {};
  const nextModel = async (id) => (await proj(id)).modelSelection?.next;

  if (cmd === 'perm') console.log((await proj(a1)).permissions?.currentValue);
  else if (cmd === 'ctx') console.log((await proj(a1)).contextPressure?.projectedTokens ?? 0);
  else if (cmd === 'model') console.log(JSON.stringify(await nextModel(a1)));
  else if (cmd === 'state') console.log(JSON.stringify(await rpc(cookie, 'session/state', { request: { sessionId: a1 } })));
  else if (cmd === 'compact') {
    const st = await rpc(cookie, 'session/state', { request: { sessionId: a1 } });
    if (st.running) { console.log('BUSY (running); not compacting'); return 2; }
    const v = await rpc(cookie, 'commands/execute', { agentId: a1, line: '/compact', submittedAttachments: [] }, 240000);
    console.log(v?.result?.text ?? JSON.stringify(v));
  } else if (cmd === 'prompt') {
    const mode = a3 || 'queue';
    if (!['queue', 'steer'].includes(mode)) { console.log('mode must be queue or steer'); return 1; }
    let text; try { text = readUtf8(a2); } catch (e) { console.log('Cannot read the brief file as UTF-8: ' + a2 + ' (' + e.message + ')'); return 1; }
    if (!text.trim()) { console.log('The brief file is empty'); return 1; }
    const st = await rpc(cookie, 'session/state', { request: { sessionId: a1 } });
    const busy = st.running || (st.queue || []).some((q) => q.placement !== 'context');
    if (mode === 'queue' && busy) { console.log('BUSY ' + JSON.stringify(st)); return 2; }
    if (mode === 'steer' && !st.running) { console.log('NOT-RUNNING: steer only applies to a running session; use queue'); return 2; }
    const pm = (await proj(a1)).permissions?.currentValue;
    if (pm !== 'danger-full-access' && process.env.DSH_RPC_ANY_PERMISSION !== '1') { console.log('PERMISSION ' + pm + ' (need danger-full-access; set DSH_RPC_ANY_PERMISSION=1 to override)'); return 3; }
    const { DSH_RPC_MODEL_PROVIDER: provider, DSH_RPC_MODEL: model, DSH_RPC_EFFORT: effort } = process.env;
    if (provider && model) {
      const nm = await nextModel(a1);
      const matches = (x) => x?.model === model && x?.provider === provider && (!effort || x?.reasoningEffort === effort);
      if (!matches(nm)) {
        await rpc(cookie, 'session/selectModel', { request: { sessionId: a1, provider, model, ...(effort ? { reasoningEffort: effort } : {}) } });
        const chk = await nextModel(a1);
        console.log('MODEL-SET ' + (nm?.model ?? '?') + ' -> ' + chk?.model);
        if (!matches(chk)) { console.log('MODEL-NOT-APPLIED (nothing was posted; check `model <id>` for the current selection)'); return 4; }
      }
    }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const v = await rpc(cookie, 'session/prompt', { request: { requestId: randomUUID(), sessionId: a1, mode, content: [{ type: 'text', text }], clientTimeZone: tz } });
    console.log('ACCEPTED ' + JSON.stringify(v));
  } else if (cmd === 'send') {
    let text; try { text = readUtf8(a2); } catch (e) { console.log('Cannot read the message file as UTF-8: ' + a2 + ' (' + e.message + ')'); return 1; }
    if (!text.trim()) { console.log('The message file is empty'); return 1; }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const v = await rpc(cookie, 'session/prompt', { request: { requestId: randomUUID(), sessionId: a1, mode: 'queue', content: [{ type: 'text', text }], clientTimeZone: tz } });
    console.log('ACCEPTED ' + JSON.stringify(v)); // accepted for delivery only; says nothing about the receiver having read or acted on it
  } else if (cmd === 'call') console.log(JSON.stringify(await rpc(cookie, a1, JSON.parse(a2 || '{}'))));
  return 0;
}
process.exitCode = await main();
