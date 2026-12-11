// Shared helpers for the work-event probes.
//
// A probe is a short command run on an interval by a watcher (a DSH sentinel, cron, a scheduler). The watcher wakes an
// agent when the probe output changes from "no line matches the pattern" to "some line matches" (the no-match to match
// edge). The helpers below make that edge safe:
//   * Items are remembered by id in a state file and reported once. Nothing needs a hand-advanced "since" time.
//   * After a run that reported something, the next run prints a NONE line (cooldown): two consecutive runs that both print
//     events would be one unbroken match and the second would never wake anyone. Whatever the cooldown run observes is kept in
//     the state file ("pending") and reported by the run after it, so nothing seen during the cooldown is lost even if it
//     disappears again. The cooldown is per probe: register ONE WATCH PER PROBE; do not chain probes in one command.
//   * Failures (collector errors, a corrupt state file, a bad token file, a run that takes too long) print PROBE-ERROR once per
//     kind of outage instead of looking like "nothing happened".
//   * The first successful run only records a baseline of old events (prints NONE) unless --since is given. Health lines
//     (truncated scans, partial errors) are never baselined away.
//   * Order of writes: the recovery log is appended BEFORE the state is committed. If the log cannot be written, the events are
//     kept in the state (pending) and reported later, so a failed write cannot turn into a lost event. Stdout cannot confirm that the watcher delivered the line: read <state>.log
//     after a crash, restart or gap. The log is trimmed at 1 MB.
//   * One run at a time per state file (owner-checked lock file); a second run prints NONE locked. A manual run with the same
//     --state consumes events the watcher would have reported: use a different --state file for manual runs.
//   * A run is bounded (default 10 minutes, --run-timeout-seconds) and prints PROBE-ERROR if it exceeds that.
//   * Credentialed requests go only to the configured origin over https (loopback http is allowed for tests); redirects are
//     not followed and pagination links to another origin are refused. Untrusted text is stripped of control characters, and
//     excerpts of message or comment text are off unless --excerpt-chars N is given.
import { readFileSync, writeFileSync, appendFileSync, existsSync, renameSync, unlinkSync, statSync } from 'node:fs';
import { createHash, randomUUID } from 'node:crypto';

export function parseArgs(argv = process.argv.slice(2)) {
  const o = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith('--')) continue;
    const k = argv[i].slice(2);
    const n = argv[i + 1];
    if (n === undefined || n.startsWith('--')) o[k] = true; else { o[k] = n; i++; }
  }
  return o;
}

// Print a matching error line and stop. If the state file exists, mark it so the NEXT run starts with a cooldown (two matching
// prints in a row would be one unbroken match). Atomic: a kill during the write must not damage committed state.
export function markReported(stateFile) {
  try {
    const j = JSON.parse(readFileSync(stateFile, 'utf8'));
    if (j && typeof j === 'object' && !Array.isArray(j)) { j.reported = true; writeFileSync(stateFile + '.tmp', JSON.stringify(j), { mode: 0o600 }); renameSync(stateFile + '.tmp', stateFile); }
  } catch { /* no state yet, or unreadable: nothing to mark */ }
}
export function fatal(tag, msg, stateFile) { console.log('PROBE-ERROR ' + tag + ' ' + msg); if (stateFile) markReported(stateFile); process.exit(0); }
// Options that need a value: a bare flag (parsed as true) is a configuration error, not a crash.
export function needValues(o, tag, keys) { for (const k of keys) if (o[k] === true) fatal(tag, 'config: --' + k + ' needs a value', typeof o.state === 'string' ? o.state : undefined); }

// The token comes from an environment variable or a file; never from the command line, which other processes can read.
// A missing or unreadable token file prints PROBE-ERROR instead of throwing.
export function readToken(o, defaultEnv, tag) {
  needValues(o, tag, ['token-file', 'token-env']);
  if (o['token-file']) {
    try { return readFileSync(o['token-file'], 'utf8').trim(); }
    catch (e) { fatal(tag, 'config: cannot read --token-file (' + (e.code || 'error') + ')', typeof o.state === 'string' ? o.state : undefined); }
  }
  return process.env[o['token-env'] || defaultEnv] || '';
}

const CTRL = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2066-\u2069\ufeff]/g;
export const clip = (s, n) => String(s ?? '').replace(CTRL, ' ').replace(/\s+/g, ' ').trim().slice(0, n);
// Untrusted free text is opt-in: --excerpt-chars N adds an N-character excerpt after the line. Default is none; the agent
// must read the original through the link.
export const excerpt = (o, s) => { const n = Number(o['excerpt-chars'] || 0); return n > 0 && s ? ' | ' + clip(s, n) : ''; };
export const hash = (s) => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
export const kindOf = (e) => /HTTP \d+/.exec(e.message)?.[0] || (/abort|timeout/i.test(e.message) ? 'timeout' : /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN/i.test(e.message) ? 'network' : hash(e.message));
export const partialError = (tag, e) => [{ id: 'err:' + kindOf(e), line: 'PROBE-ERROR ' + tag + ' partial: ' + clip(e.message, 140), cond: true, health: true, incomplete: true }];

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function retryAfterSeconds(r) {
  const ra = r.headers.get('retry-after');
  if (ra) { if (/^\d+$/.test(ra)) return Number(ra); const t = Date.parse(ra); if (!Number.isNaN(t)) return Math.max(1, (t - Date.now()) / 1000); }
  const reset = Number(r.headers.get('x-ratelimit-reset'));
  if (reset) return Math.max(1, reset - Date.now() / 1000);
  return 3;
}

// A client bound to one origin. Credentials in `headers` are only ever sent there.
export function client({ origin, headers = {}, timeoutMs = 20000 }) {
  const base = new URL(origin);
  const loopback = ['localhost', '127.0.0.1', '[::1]'].includes(base.hostname);
  if (base.protocol !== 'https:' && !(base.protocol === 'http:' && loopback)) throw new Error('config: the server URL must be https (http only for loopback)');
  async function getRaw(url) {
    const u = new URL(url, base);
    if (u.origin !== base.origin) throw new Error('refusing a request to a different origin: ' + u.origin);
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(u, { headers, redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
      if (r.ok) return { json: await r.json(), link: r.headers.get('link') || '' };
      const limited = r.status === 429 || (r.status === 403 && (r.headers.get('x-ratelimit-remaining') === '0' || r.headers.get('retry-after')));
      if ((limited || r.status >= 500) && attempt < 1) { await sleep(Math.min(30, retryAfterSeconds(r)) * 1000); continue; }
      const path = u.pathname;
      if (r.status >= 300 && r.status < 400) throw new Error('HTTP ' + r.status + ' redirect not followed ' + path);
      throw new Error('HTTP ' + r.status + (limited ? ' rate-limited ' : ' ') + path);
    }
  }
  const get = async (url) => (await getRaw(url)).json;
  // Follow pages until the end or maxPages. kind 'link' follows the Link rel="next" header (GitLab, GitHub); 'asana' follows
  // next_page.uri; 'wrapped' reads json[key] (GitHub check-runs). stopAfterPage(page) ends early (newest-first lists).
  async function getAll(url, { kind = 'link', maxPages = 10, onTruncated, stopAfterPage, key } = {}) {
    const out = []; let next = url; let cur = new URL(url, base);
    for (let page = 0; next; page++) {
      if (page >= maxPages) { onTruncated?.(); break; }
      const { json, link } = await getRaw(next);
      let items;
      if (kind === 'asana') { items = json.data; next = json.next_page?.uri || ''; }
      else { items = key ? json[key] : json; next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] || ''; }
      if (!Array.isArray(items)) throw new Error('unexpected response shape from ' + cur.pathname);
      if (next) { cur = new URL(next, cur); next = cur.href; }
      out.push(...items);
      if (stopAfterPage?.(items)) next = '';
    }
    return out;
  }
  return { get, getAll };
}

// Run async fn over list with limited concurrency, keeping order. A failing item does not discard the others: onError(e, item)
// supplies replacement items (use partialError).
export async function mapLimit(list, limit, fn, onError) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) {
      const k = i++;
      try { out[k] = await fn(list[k], k); } catch (e) { if (!onError) throw e; out[k] = onError(e, list[k]); }
    }
  }));
  return out;
}

const validState = (s) => s && typeof s === 'object' && !Array.isArray(s)
  && s.seen && typeof s.seen === 'object' && !Array.isArray(s.seen)
  && Object.values(s.seen).every((v) => v && typeof v === 'object' && Number.isFinite(v.t))
  && (s.pending === undefined || (Array.isArray(s.pending) && s.pending.every((x) => typeof x === 'string')))
  && ['reported', 'baselined'].every((k) => s[k] === undefined || typeof s[k] === 'boolean');

function acquireLock(lock, owner, now, staleMs) {
  for (let attempt = 0; attempt < 2; attempt++) {
    try { writeFileSync(lock, owner, { flag: 'wx' }); return true; }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      // a lock older than staleMs belongs to a dead run (a live run stops itself first)
      let age; try { age = now - statSync(lock).mtimeMs; } catch { continue; } // vanished meanwhile: try again
      if (age <= staleMs) return false;
      const dead = lock + '.stale-' + randomUUID();
      try { renameSync(lock, dead); } catch (err) { if (err.code === 'ENOENT') continue; throw err; } // atomic; an error here must not look like "locked"
      if (now - statSync(dead).mtimeMs <= staleMs) { try { renameSync(dead, lock); } catch { /* ignore */ } return false; } // we grabbed a lock another contender just created
      unlinkSync(dead);
    }
  }
  return false;
}
const releaseLock = (lock, owner) => { try { if (readFileSync(lock, 'utf8') === owner) unlinkSync(lock); } catch { /* ignore */ } };

// opts: tag, stateFile, o (parsed args), collect({ since: Date }) => items[{id, line, cond?, hold?, health?, incomplete?}]
//   cond:true       persistent condition (conflict, failing pipeline). Forgotten when it disappears from a COMPLETE successful
//                   run, so it is reported again if it comes back.
//   hold:true       status unknown this time (merge status still being computed): not reported, earlier report kept.
//   health:true     collection-health line (truncation, partial error): never baselined away.
//   incomplete:true the scan was partial: conditions are not cleared in this run.
//   Events (comments, to-dos) are reported once and pruned after a long window.
export async function runProbe({ tag, stateFile, o, collect, errTag = tag, now = Date.now() }) {
  const num = (k, d) => {
    if (o[k] === undefined) return d;
    const v = typeof o[k] === 'string' && o[k].trim() !== '' ? Number(o[k]) : NaN;
    if (Number.isNaN(v)) fatal(errTag, 'config: --' + k + ' needs a number', stateFile);
    return v;
  };
  const lookbackDays = num('lookback-days', 7), max = num('max', 20), runTimeout = num('run-timeout-seconds', 600);
  if (o.since !== undefined && (o.since === true || Number.isNaN(Date.parse(o.since)))) fatal(errTag, 'config: --since needs an ISO date such as 2026-12-01T00:00:00Z', stateFile);
  if (!(lookbackDays > 0)) fatal(errTag, 'config: --lookback-days must be a positive number', stateFile);
  if (!Number.isInteger(max) || max < 1) fatal(errTag, 'config: --max must be a positive integer', stateFile);
  if (!(runTimeout > 0 && runTimeout <= 3600)) fatal(errTag, 'config: --run-timeout-seconds must be between 1 and 3600', stateFile);
  const lock = stateFile + '.lock'; const owner = process.pid + ':' + randomUUID();
  // Any run that prints a matching line must put the NEXT run into cooldown, or the two prints are one unbroken match.
  try { if (!acquireLock(lock, owner, now, runTimeout * 1000 + 60000)) { console.log(tag + '-NONE locked'); return; } }
  catch (e) { console.log('PROBE-ERROR ' + errTag + ' cannot create or replace the lock file next to the state file: ' + clip(e.code || e.message, 60)); markReported(stateFile); return; }
  const timer = setTimeout(() => { console.log('PROBE-ERROR ' + errTag + ' run exceeded ' + runTimeout + ' s and was stopped'); markReported(stateFile); releaseLock(lock, owner); process.exit(0); }, runTimeout * 1000);
  try {
    let st = { seen: {}, pending: [], reported: false, baselined: false }; let stateBroken = false;
    if (existsSync(stateFile)) {
      try { const j = JSON.parse(readFileSync(stateFile, 'utf8')); if (!validState(j)) throw new Error('shape'); st = { seen: j.seen, pending: j.pending ?? [], reported: !!j.reported, baselined: !!j.baselined }; }
      catch { stateBroken = true; try { renameSync(stateFile, stateFile + '.corrupt'); } catch { /* ignore */ } }
    }
    const since = new Date(o.since ? Date.parse(o.since) : now - lookbackDays * 864e5);
    let items = []; let failed = false;
    if (stateBroken) {
      failed = true;
      items = [{ id: 'err:state', line: 'PROBE-ERROR ' + errTag + ' state file was unreadable and was moved to ' + stateFile + '.corrupt; baseline restarts', cond: true, health: true }];
    } else {
      try { items = await collect({ since }); } catch (e) {
        failed = true;
        items = [{ id: 'err:' + kindOf(e), line: 'PROBE-ERROR ' + errTag + ' ' + clip(e.message, 160), cond: true, health: true }];
      }
    }
    const present = new Set(items.map((i) => i.id));
    // While any scan is incomplete (a truncation or partial error persists) NO condition is cleared, in any source.
    const incomplete = failed || items.some((i) => i.incomplete || i.id.startsWith('trunc:'));
    if (!incomplete) for (const [id, v] of Object.entries(st.seen)) if (v.cond && !present.has(id)) delete st.seen[id];
    if (!failed) for (const id of Object.keys(st.seen)) if (id.startsWith('err:') && !present.has(id)) delete st.seen[id]; // an outage ended
    for (const i of items) if (st.seen[i.id]) st.seen[i.id].t = now; // refresh so standing conditions are not pruned and re-reported
    for (const [id, v] of Object.entries(st.seen)) if (!v.cond && now - v.t > Math.max(30, lookbackDays * 4) * 864e5) delete st.seen[id];
    const fresh = items.filter((i) => !i.hold && !st.seen[i.id]);
    const mark = (i) => { st.seen[i.id] = { t: now, cond: !!i.cond }; };
    let toReport = fresh; let baselineCount = 0;
    // The first successful run baselines what exists, even if the scan was partial; items hidden by a partial first scan can
    // later look new (noise, not loss). Health lines are never baselined away.
    if (!failed && !st.baselined && !o.since) {
      toReport = fresh.filter((i) => i.health);
      for (const i of fresh) if (!i.health) { mark(i); baselineCount++; }
    }
    for (const i of toReport) mark(i);
    const lines = [...st.pending, ...toReport.map((i) => clip(i.line, 240))];
    if (!failed) st.baselined = true;
    const save = () => { const tmp = stateFile + '.tmp'; writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 }); renameSync(tmp, stateFile); };
    let out;
    if (st.reported) { st.reported = false; st.pending = lines; out = tag + '-NONE cooldown'; }
    else if (lines.length) {
      out = lines.slice(0, max).join('\n') + (lines.length > max ? '\n' + tag + ' +' + (lines.length - max) + ' more (full list in ' + stateFile + '.log)' : '');
      try {
        const log = stateFile + '.log';
        if (existsSync(log) && statSync(log).size > 1e6) renameSync(log, log + '.1');
        appendFileSync(log, new Date(now).toISOString() + '\n' + lines.join('\n') + '\n', { mode: 0o600 });
        st.pending = []; st.reported = true;
      } catch (e) { // the log is not writable: keep the events in the state (pending) and report them after the next cooldown run
        st.pending = lines; st.reported = true;
        out = 'PROBE-ERROR ' + errTag + ' cannot write the recovery log (' + clip(e.code || e.message, 40) + '); the events are kept and will be reported on a later run';
      }
    } else out = !failed && baselineCount ? tag + '-NONE baseline=' + baselineCount : tag + '-NONE';
    try { save(); }
    catch (e) { out += '\nPROBE-ERROR ' + errTag + ' cannot save state (' + clip(e.code || e.message, 40) + '); the observations of this run may be lost or repeated'; }
    console.log(out);
  } catch (e) {
    console.log('PROBE-ERROR ' + errTag + ' internal: ' + clip(e.message, 160)); markReported(stateFile);
  } finally { clearTimeout(timer); releaseLock(lock, owner); }
}
