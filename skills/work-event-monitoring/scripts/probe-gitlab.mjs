#!/usr/bin/env node
// GitLab probe for a user's own work. Output lines start with "GL ".
//   * pending to-dos created inside the window (mentions, assignments, review requests, failed builds, unmergeable)  event
//   * other people's notes on the user's open merge requests, and assign/review-request notes                         event
//   * the user's merge requests merged or closed by someone else                                                      event
//   * open merge requests that have a conflict or a failed head pipeline                                              condition
//
// node probe-gitlab.mjs --url https://gitlab.example.com --state <file> [--user <username>] [--lookback-days 7]
//                       [--since ISO (one run only)] [--max 20] [--token-env GITLAB_TOKEN | --token-file <path>] [--insecure]
//
// Read-only (read_api scope is enough). It asks GitLab to recheck merge status, because has_conflicts can be false while
// detailed_merge_status is still "unchecked"; a merge request whose status is not settled is held (not reported, and a
// previous conflict report is kept) until a later run. Lists follow pages (cap 10 pages of 100).
// TLS: prefer NODE_EXTRA_CA_CERTS=<corporate CA file>. --insecure turns verification off and sends the token over an
// unverified connection; use it only on a trusted network when you cannot supply the CA. Node's fetch ignores HTTPS_PROXY.
import { parseArgs, readToken, getJson, getAll, mapLimit, clip, runProbe } from './probe-lib.mjs';

const o = parseArgs();
const token = readToken(o, 'GITLAB_TOKEN');
if (!token || !o.url || !o.state) { console.log('PROBE-ERROR GL config: need --url, --state and a token (GITLAB_TOKEN or --token-file)'); process.exit(0); }
if (o.insecure) process.env.NODE_TLS_REJECT_UNAUTHORIZED = '0';
const API = o.url.replace(/\/$/, '') + '/api/v4';
const H = { 'PRIVATE-TOKEN': token };
const g = (p) => getJson(API + p, H);
const all = (p, trunc, what) => getAll(API + p + (p.includes('?') ? '&' : '?') + 'per_page=100', H, { maxPages: 10, onTruncated: () => trunc.push({ id: 'trunc:' + what, cond: true, line: 'GL truncated: more than 1000 ' + what }) });
const VERBS = /^(assigned|unassigned|reopened|requested review)/;

await runProbe({
  tag: 'GL', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const me = o.user || (await g('/user')).username;
    const items = [];
    for (const t of await all('/todos?state=pending', trunc, 'to-dos')) {
      if (t.created_at < iso) continue;
      items.push({ id: 'todo:' + t.id, line: `GL todo ${t.action_name} ${t.project?.path_with_namespace ?? ''}${t.target_type === 'MergeRequest' ? '!' : '#'}${t.target?.iid ?? ''} by=${t.author?.username}` });
    }
    const open = await all(`/merge_requests?scope=all&author_username=${me}&state=opened`, trunc, 'open merge requests');
    const done = await all(`/merge_requests?scope=all&author_username=${me}&updated_after=${encodeURIComponent(iso)}`, trunc, 'recent merge requests');
    for (const m of done.filter((x) => x.state === 'merged' || x.state === 'closed')) {
      const by = (m.state === 'merged' ? m.merged_by : m.closed_by)?.username;
      if (by === me) continue;
      items.push({ id: `mr:${m.id}:${m.state}`, line: `GL ${m.references.full} ${m.state} by=${by ?? '?'}` });
    }
    const per = await mapLimit(open, 5, async (m) => {
      const out = [];
      const full = await g(`/projects/${m.project_id}/merge_requests/${m.iid}?with_merge_status_recheck=true`);
      const settled = !['unchecked', 'checking', 'preparing'].includes(full.detailed_merge_status);
      const cid = `mr:${m.id}:conflict`;
      if (!settled) out.push({ id: cid, hold: true, cond: true, line: '' });
      else if (full.has_conflicts || full.detailed_merge_status === 'conflict') out.push({ id: cid, cond: true, line: `GL ${m.references.full} conflict` });
      if (full.head_pipeline?.status === 'failed') out.push({ id: `mr:${m.id}:pipe:${full.head_pipeline.id}`, cond: true, line: `GL ${m.references.full} pipeline failed ${full.head_pipeline.web_url}` });
      const notes = await getAll(`${API}/projects/${m.project_id}/merge_requests/${m.iid}/notes?sort=desc&order_by=created_at&per_page=100`, H, { maxPages: 3, stopAfterPage: (page) => page.length > 0 && page[page.length - 1].created_at < iso, onTruncated: () => trunc.push({ id: 'trunc:notes:' + m.id, cond: true, line: `GL truncated: ${m.references.full} has more than 300 notes` }) });
      for (const n of notes) {
        if (n.created_at < iso || n.author.username === me) continue;
        if (!n.system) out.push({ id: 'note:' + n.id, line: `GL ${m.references.full} note by=${n.author.username} | ${clip(n.body, 80)}` });
        else if (VERBS.test(n.body)) out.push({ id: 'note:' + n.id, line: `GL ${m.references.full} ${n.body.split(' ')[0]} by=${n.author.username}` });
      }
      return out;
    });
    return items.concat(per.flat(), trunc);
  },
});
