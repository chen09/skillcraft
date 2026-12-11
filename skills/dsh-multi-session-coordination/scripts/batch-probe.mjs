#!/usr/bin/env node
// Batch completion probe for a sentinel/cron wake-up. Prints "BATCH-DONE ..." when every listed DSH session is idle
// (not running, nothing queued) and, if merge requests are given, each one has no conflict and a finished head pipeline
// (success, failed, canceled or skipped; running, pending, manual and no pipeline keep waiting, and --allow-no-pipeline
// accepts a missing pipeline). Otherwise "WAIT ...". Any failure to find out (DSH unreachable, a bad session id, GitLab
// timeout, DNS or HTTP error, bad token or token file, invalid JSON) prints "PROBE-ERROR BATCH ..." so a one-fire watch cannot
// wait forever in silence. Register with pattern ^(BATCH-DONE|PROBE-ERROR).
//
// node batch-probe.mjs --sessions id1,id2 [--gitlab-url https://gitlab.example.com --project 123 --mrs 26,24
//                      --token-env GITLAB_TOKEN | --token-file <path>] [--allow-no-pipeline]
//
// Needs DSH_HOME (see dsh-rpc.mjs). The GitLab token is never printed and is sent only to --gitlab-url over https;
// redirects are not followed. TLS is always verified (private CA: NODE_EXTRA_CA_CERTS=<CA file>). Node's fetch ignores HTTPS_PROXY.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
class Stop extends Error {}
const fail = (m) => { throw new Stop('PROBE-ERROR BATCH ' + m); }; // thrown, not process.exit(): exiting while fetch sockets close can abort Node on Windows
async function main() {
const sessions = arg('sessions', '').split(',').filter(Boolean);
const mrs = arg('mrs', '').split(',').filter(Boolean);
const project = arg('project', '');
const url = (arg('gitlab-url', '') || '').replace(/\/$/, '');
if (!sessions.length) fail('config: --sessions is required');
const here = dirname(fileURLToPath(import.meta.url));

let idle = 0; let unreachable = 0;
for (const id of sessions) {
  try {
    const s = JSON.parse(execFileSync(process.execPath, [join(here, 'dsh-rpc.mjs'), 'state', id], { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'ignore'] }));
    if (!s || typeof s.running !== 'boolean') throw new Error('unexpected state'); // never treat a malformed reply as idle
    const queued = (s.queue || []).some((q) => q.placement !== 'context');
    if (!s.running && !queued) idle++;
  } catch { unreachable++; }
}
if (unreachable > 0) fail(`DSH server unreachable or ${unreachable} session id(s) invalid`);

const lines = [];
let mrOk = true;
if (mrs.length) {
  let token = '';
  const tokenFile = arg('token-file', '');
  if (tokenFile) { try { token = readFileSync(tokenFile, 'utf8').trim(); } catch (e) { fail('config: cannot read --token-file (' + (e.code || 'error') + ')'); } }
  else token = process.env[arg('token-env', 'GITLAB_TOKEN')] || '';
  if (!url || !project || !token) fail('config: need --gitlab-url, --project and a token');
  let base; try { base = new URL(url); } catch { fail('config: --gitlab-url is not a URL'); }
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname))) fail('config: --gitlab-url must be https');
  for (const n of mrs) {
    if (!/^\d+$/.test(n) || !/^[\w.%-]+$/.test(project)) fail('config: --mrs must be numbers and --project an id or encoded path');
    let r;
    try {
      // with_merge_status_recheck forces GitLab to recompute; without it has_conflicts can be false while the status is still 'unchecked'.
      r = await fetch(`${url}/api/v4/projects/${project}/merge_requests/${n}?with_merge_status_recheck=true`, { headers: { 'PRIVATE-TOKEN': token }, redirect: 'manual', signal: AbortSignal.timeout(20000) });
    } catch (e) { fail(`GitLab request for !${n} failed (${e.cause?.code || e.name || 'error'})`); }
    if (!r.ok) fail(`GitLab HTTP ${r.status} for !${n}`);
    let m; try { m = await r.json(); } catch { fail(`GitLab returned invalid JSON for !${n}`); }
    if (!m || typeof m !== 'object' || Array.isArray(m)) fail(`GitLab returned an unexpected response for !${n}`);
    const unsettled = ['unchecked', 'checking', 'preparing'].includes(m.detailed_merge_status);
    const conflict = unsettled ? 'Unchecked' : String(m.has_conflicts);
    const pipe = m.head_pipeline?.status ?? 'none';
    lines.push(`!${n} ${conflict} ${pipe}`);
    const pipeDone = ['success', 'failed', 'canceled', 'skipped'].includes(pipe) || (pipe === 'none' && process.argv.includes('--allow-no-pipeline'));
    if (!(conflict === 'false' && pipeDone)) mrOk = false;
  }
}
const done = idle === sessions.length && mrOk;
console.log((done ? 'BATCH-DONE ' : 'WAIT ') + `idle=${idle}/${sessions.length}` + (lines.length ? ' ' + lines.join(' | ') : ''));
}
try { await main(); } catch (e) { if (e instanceof Stop) console.log(e.message); else console.log('PROBE-ERROR BATCH internal: ' + String(e.message).slice(0, 120)); }
