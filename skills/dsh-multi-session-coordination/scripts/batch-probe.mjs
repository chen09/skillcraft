#!/usr/bin/env node
// Batch completion probe for a sentinel/cron wake-up. Prints "BATCH-DONE ..." when every listed DSH session is idle
// (not running, nothing queued) and, if merge requests are given, each one has no conflict and a finished head pipeline.
// Otherwise "WAIT ...". If the DSH server cannot be reached it prints "PROBE-ERROR BATCH ..." so a one-fire watch cannot
// wait forever in silence. Register with pattern ^(BATCH-DONE|PROBE-ERROR).
//
// node batch-probe.mjs --sessions id1,id2 [--gitlab-url https://gitlab.example.com --project 123 --mrs 26,24
//                      --token-env GITLAB_TOKEN | --token-file <path>] [--allow-no-pipeline] [--insecure]
//
// Needs DSH_HOME (see dsh-rpc.mjs). The GitLab token is never printed. TLS: prefer NODE_EXTRA_CA_CERTS=<CA file>;
// --insecure disables verification and sends the token over an unverified connection. Node's fetch ignores HTTPS_PROXY.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const arg = (k, d) => { const i = process.argv.indexOf('--' + k); return i > 0 ? process.argv[i + 1] : d; };
const sessions = arg('sessions', '').split(',').filter(Boolean);
const mrs = arg('mrs', '').split(',').filter(Boolean);
const project = arg('project', '');
const url = (arg('gitlab-url', '') || '').replace(/\/$/, '');
if (!sessions.length) { console.log('PROBE-ERROR BATCH config: --sessions is required'); process.exit(0); }
if (process.argv.includes('--insecure')) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const here = dirname(fileURLToPath(import.meta.url));

let idle = 0; let unreachable = 0;
for (const id of sessions) {
  try {
    const s = JSON.parse(execFileSync(process.execPath, [join(here, 'dsh-rpc.mjs'), 'state', id], { encoding: 'utf8', env: process.env, stdio: ['ignore', 'pipe', 'ignore'] }));
    const queued = (s.queue || []).some((q) => q.placement !== 'context');
    if (!s.running && !queued) idle++;
  } catch { unreachable++; }
}
if (unreachable > 0) { console.log(`PROBE-ERROR BATCH DSH server unreachable or ${unreachable} session id(s) invalid`); process.exit(0); }

const lines = [];
let mrOk = true;
if (mrs.length) {
  const tokenFile = arg('token-file', '');
  const token = tokenFile ? readFileSync(tokenFile, 'utf8').trim() : process.env[arg('token-env', 'GITLAB_TOKEN')];
  if (!url || !project || !token) { console.log('PROBE-ERROR BATCH config: need --gitlab-url, --project and a token'); process.exit(0); }
  for (const n of mrs) {
    try {
      // with_merge_status_recheck forces GitLab to recompute; without it has_conflicts can be false while the status is still 'unchecked'.
      const r = await fetch(`${url}/api/v4/projects/${project}/merge_requests/${n}?with_merge_status_recheck=true`, { headers: { 'PRIVATE-TOKEN': token }, signal: AbortSignal.timeout(20000) });
      if (!r.ok) { console.log(`PROBE-ERROR BATCH GitLab HTTP ${r.status} for !${n}`); process.exit(0); }
      const m = await r.json();
      const unsettled = ['unchecked', 'checking', 'preparing'].includes(m.detailed_merge_status);
      const conflict = unsettled ? 'Unchecked' : String(m.has_conflicts);
      const pipe = m.head_pipeline?.status ?? 'none';
      lines.push(`!${n} ${conflict} ${pipe}`);
      const pipeDone = ['success', 'failed', 'canceled'].includes(pipe) || (pipe === 'none' && process.argv.includes('--allow-no-pipeline'));
      if (!(conflict === 'false' && pipeDone)) mrOk = false;
    } catch { lines.push(`!${n} ERR`); mrOk = false; }
  }
}
const done = idle === sessions.length && mrOk;
console.log((done ? 'BATCH-DONE ' : 'WAIT ') + `idle=${idle}/${sessions.length}` + (lines.length ? ' ' + lines.join(' | ') : ''));
