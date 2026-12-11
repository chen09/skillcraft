// Shared helpers for the work-event probes.
//
// A probe is a short command run on an interval by a watcher (a DSH sentinel, cron, a scheduler). The watcher wakes an
// agent when the probe output changes from "no line matches the pattern" to "some line matches" (the no-match to match
// edge). The helpers below make that edge safe:
//   * Items are remembered by id in a state file and reported once. Nothing needs a hand-advanced "since" time.
//   * After a run that reported something, the next run prints a NONE line and reports nothing (cooldown). Without it two
//     consecutive runs that both print events would be one unbroken match, and the second event would never wake anyone.
//     The cooldown is per probe, so register ONE WATCH PER PROBE; do not chain probes in one command.
//   * A failing collector (or a corrupt state file) prints PROBE-ERROR once per outage instead of looking like "nothing happened".
//   * The first successful run only records a baseline (prints NONE) unless --since is given, so old items do not flood the agent.
//   * Every reported batch is appended in full to <state file>.log (items are marked seen when printed). The log is trimmed at 1 MB.
//   * Only one run at a time per state file (lock file); a second run prints NONE locked. A manual run with the same --state
//     consumes events the watcher would have reported: use a different --state file for manual runs.
//   * After a report, the next run prints the cooldown line even if it failed, and an error is not marked seen in that run,
//     so an outage that starts right after a report is still reported on the following run.
import { readFileSync, writeFileSync, appendFileSync, existsSync, renameSync, openSync, closeSync, unlinkSync, statSync } from 'node:fs';
import { createHash } from 'node:crypto';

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

// The token comes from an environment variable or a file; never from the command line, which other processes can read.
export function readToken(o, defaultEnv) {
  if (o['token-file']) return readFileSync(o['token-file'], 'utf8').trim();
  return process.env[o['token-env'] || defaultEnv] || '';
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// GET with one retry on 429 and 5xx (honours Retry-After up to 30 s). Returns { json, link }.
export async function getRaw(url, headers = {}, timeoutMs = 20000) {
  for (let attempt = 0; ; attempt++) {
    const r = await fetch(url, { headers, signal: AbortSignal.timeout(timeoutMs) });
    if (r.ok) return { json: await r.json(), link: r.headers.get('link') || '' };
    if ((r.status === 429 || r.status >= 500) && attempt < 1) {
      await sleep(Math.min(30, Number(r.headers.get('retry-after')) || 3) * 1000);
      continue;
    }
    throw new Error('HTTP ' + r.status + ' ' + url.split('?')[0].replace(/^https?:\/\/[^/]+/, ''));
  }
}
export async function getJson(url, headers = {}, timeoutMs = 20000) { return (await getRaw(url, headers, timeoutMs)).json; }

// Follow pages until the end or maxPages. kind 'link' follows the Link rel="next" header (GitLab, GitHub);
// kind 'asana' follows next_page.uri. truncated(label) is called if the cap is hit, so the caller can report it.
export async function getAll(url, headers, { kind = 'link', maxPages = 10, onTruncated, stopAfterPage } = {}) {
  const out = []; let next = url;
  for (let page = 0; next; page++) {
    if (page >= maxPages) { onTruncated?.(); break; }
    const { json, link } = await getRaw(next, headers);
    if (kind === 'asana') { out.push(...json.data); next = json.next_page?.uri || ''; }
    else { out.push(...(Array.isArray(json) ? json : [])); next = /<([^>]+)>;\s*rel="next"/.exec(link)?.[1] || ''; }
    if (stopAfterPage && stopAfterPage(kind === 'asana' ? json.data : json)) next = ''; // e.g. a newest-first list whose last item is already older than the window
  }
  return out;
}

// Run async fn over list with limited concurrency, keeping order.
export async function mapLimit(list, limit, fn) {
  const out = new Array(list.length); let i = 0;
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, async () => {
    while (i < list.length) { const k = i++; out[k] = await fn(list[k], k); }
  }));
  return out;
}

export const clip = (s, n) => String(s ?? '').replace(/\s+/g, ' ').trim().slice(0, n);
const hash = (s) => createHash('sha1').update(String(s)).digest('hex').slice(0, 12);
export { hash };
export function validSince(o) {
  if (o.since === undefined) return;
  if (o.since === true || Number.isNaN(Date.parse(o.since))) { console.log('PROBE-ERROR config: --since needs an ISO date such as 2026-12-01T00:00:00Z'); process.exit(0); }
}

// opts: tag, stateFile, o (parsed args), collect({ since: Date }) => items[{id, line, cond?, hold?}]
//   cond:true marks a persistent condition (conflict, failing pipeline). It is forgotten when it disappears from a
//   SUCCESSFUL run, so it is reported again if it comes back.
//   hold:true means "status unknown this time" (for example merge status still being computed): the item is not reported
//   and an earlier report of the same id is kept, so an unsettled status does not make a condition flap.
//   Events (comments, to-dos) are reported once and pruned after a long window.
export async function runProbe({ tag, stateFile, o, collect, errTag = tag }) {
  validSince(o);
  const now = Date.now();
  const lookbackDays = Number(o['lookback-days'] || 7);
  const lock = stateFile + '.lock';
  try { if (existsSync(lock) && now - statSync(lock).mtimeMs > 30 * 60000) unlinkSync(lock); closeSync(openSync(lock, 'wx')); }
  catch (e) {
    // Only an existing lock means "another run is active". Anything else (missing or unwritable state directory) must not look like silence.
    console.log(e.code === 'EEXIST' ? tag + '-NONE locked' : 'PROBE-ERROR ' + errTag + ' cannot create lock file next to the state file: ' + clip(e.code || e.message, 60));
    return;
  }
  try {
    let st = { seen: {}, reported: false, baselined: false }; let stateBroken = false;
    if (existsSync(stateFile)) {
      try { st = JSON.parse(readFileSync(stateFile, 'utf8')); if (!st.seen) throw new Error('shape'); }
      catch { stateBroken = true; try { renameSync(stateFile, stateFile + '.corrupt'); } catch { /* ignore */ } st = { seen: {}, reported: false, baselined: false }; }
    }
    const since = new Date(o.since ? Date.parse(o.since) : now - lookbackDays * 864e5);
    let items = []; let failed = false;
    if (stateBroken) {
      failed = true;
      items = [{ id: 'err:state', line: 'PROBE-ERROR ' + errTag + ' state file was unreadable and was moved to ' + stateFile + '.corrupt; baseline restarts', cond: true }];
    } else {
      try { items = await collect({ since }); } catch (e) {
        failed = true;
        const kind = /HTTP \d+/.exec(e.message)?.[0] || (/abort|timeout/i.test(e.message) ? 'timeout' : /fetch failed|ENOTFOUND|ECONN|EAI_AGAIN/i.test(e.message) ? 'network' : hash(e.message));
        items = [{ id: 'err:' + kind, line: 'PROBE-ERROR ' + errTag + ' ' + clip(e.message, 160), cond: true }];
      }
    }
    if (!failed) {
      const present = new Set(items.map((i) => i.id));
      for (const [id, v] of Object.entries(st.seen)) if (v.cond && !present.has(id)) delete st.seen[id];
      for (const id of Object.keys(st.seen)) if (id.startsWith('err:')) delete st.seen[id]; // an outage ended
    }
    for (const i of items) if (st.seen[i.id]) st.seen[i.id].t = now; // refresh so standing conditions are not pruned and re-reported
    for (const [id, v] of Object.entries(st.seen)) if (!v.cond && now - v.t > Math.max(30, lookbackDays * 4) * 864e5) delete st.seen[id];
    const fresh = items.filter((i) => !i.hold && !st.seen[i.id]);
    let out; let full = '';
    if (!failed && !st.baselined && !o.since) {
      for (const i of fresh) st.seen[i.id] = { t: now, cond: !!i.cond };
      st.reported = false;
      out = tag + '-NONE baseline=' + fresh.length;
    } else if (st.reported) {
      st.reported = false;
      out = tag + '-NONE cooldown';
    } else if (fresh.length) {
      const max = Number(o.max || 20);
      for (const i of fresh) st.seen[i.id] = { t: now, cond: !!i.cond };
      full = fresh.map((i) => clip(i.line, 240)).join('\n');
      out = fresh.slice(0, max).map((i) => clip(i.line, 240)).join('\n') + (fresh.length > max ? '\n' + tag + ' +' + (fresh.length - max) + ' more (full list in ' + stateFile + '.log)' : '');
      st.reported = true;
    } else out = tag + '-NONE';
    if (!failed) st.baselined = true;
    const tmp = stateFile + '.tmp';
    writeFileSync(tmp, JSON.stringify(st), { mode: 0o600 });
    renameSync(tmp, stateFile);
    if (full) {
      const log = stateFile + '.log';
      try { if (existsSync(log) && statSync(log).size > 1e6) renameSync(log, log + '.1'); } catch { /* ignore */ }
      appendFileSync(log, new Date(now).toISOString() + '\n' + full + '\n', { mode: 0o600 });
    }
    console.log(out);
  } catch (e) {
    console.log('PROBE-ERROR ' + errTag + ' internal: ' + clip(e.message, 160));
  } finally { try { unlinkSync(lock); } catch { /* ignore */ } }
}
