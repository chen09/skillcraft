#!/usr/bin/env node
// GitLab probe for a user's own work. Output lines start with "GL ".
//   * pending to-dos created inside the window (mentions, assignments, review requests, failed builds, unmergeable)  event
//     (to-dos belong to the token's owner, so they are only read when --user is that owner)
//   * other people's notes on the user's open merge requests, and assign/review-request notes                         event
//   * the user's merge requests merged or closed by someone else inside the window                                    event
//   * open merge requests that have a conflict or a failed head pipeline                                              condition
//
// node probe-gitlab.mjs --url https://gitlab.example.com --state <file> [--user <username>] [--lookback-days 7]
//                       [--since ISO (one run only)] [--max 20] [--excerpt-chars 0] [--token-env GITLAB_TOKEN | --token-file <path>]
//
// Read-only (read_api scope is enough). It asks GitLab to recheck merge status, because has_conflicts can be false while
// detailed_merge_status is still "unchecked"; a merge request whose status is not settled is held (not reported, and a
// previous conflict report is kept) until a later run. Lists follow pages (cap 10 pages of 100); a cap that is hit is a line.
// TLS: certificates are always verified. For a private CA set NODE_EXTRA_CA_CERTS=<CA file> (or node --use-system-ca). The
// token is sent only to --url over https, redirects are not followed, and Node's fetch ignores HTTPS_PROXY.
import { parseArgs, needValues, readToken, client, mapLimit, clip, excerpt, partialError, runProbe, fatal } from './probe-lib.mjs';

const o = parseArgs();
needValues(o, 'GL', ['url', 'state', 'user', 'lookback-days', 'since', 'max', 'excerpt-chars', 'run-timeout-seconds']);
const token = readToken(o, 'GITLAB_TOKEN', 'GL');
if (!token || !o.url || !o.state) fatal('GL', 'config: need --url, --state and a token (GITLAB_TOKEN or --token-file)');
let api; try { api = client({ origin: o.url, headers: { 'PRIVATE-TOKEN': token } }); } catch (e) { fatal('GL', e.message); }
const API = o.url.replace(/\/$/, '') + '/api/v4';
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();
const VERBS = /^(assigned|unassigned|reopened|requested review)/;

await runProbe({
  tag: 'GL', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const all = (p, what) => api.getAll(API + p + (p.includes('?') ? '&' : '?') + 'per_page=100', { maxPages: 10, onTruncated: () => trunc.push({ id: 'trunc:' + what, cond: true, health: true, line: 'GL truncated: more than 1000 ' + what }) });
    const tokenUser = (await api.get(API + '/user')).username;
    const me = o.user || tokenUser;
    const items = [];
    if (same(me, tokenUser)) {
      for (const t of await all('/todos?state=pending', 'to-dos')) {
        if (t.created_at < iso) continue;
        items.push({ id: 'todo:' + t.id, line: `GL todo ${t.action_name} ${t.project?.path_with_namespace ?? ''}${t.target_type === 'MergeRequest' ? '!' : '#'}${t.target?.iid ?? ''} by=${t.author?.username}` });
      }
    }
    const open = await all(`/merge_requests?scope=all&author_username=${me}&state=opened`, 'open merge requests');
    const done = await all(`/merge_requests?scope=all&author_username=${me}&updated_after=${encodeURIComponent(iso)}`, 'recent merge requests');
    for (const m of done.filter((x) => x.state === 'merged' || x.state === 'closed')) {
      const when = m.state === 'merged' ? m.merged_at : m.closed_at; // an edit to an old closed MR must not look like a new closure
      if (!when || when < iso) continue;
      const by = (m.state === 'merged' ? (m.merged_by ?? m.merge_user) : m.closed_by)?.username;
      if (by && same(by, me)) continue;
      items.push({ id: `mr:${m.id}:${m.state}`, line: `GL ${m.references.full} ${m.state} by=${by ?? '?'}` });
    }
    const per = await mapLimit(open, 5, async (m) => {
      const out = [];
      const full = await api.get(`${API}/projects/${m.project_id}/merge_requests/${m.iid}?with_merge_status_recheck=true`);
      const settled = !['unchecked', 'checking', 'preparing'].includes(full.detailed_merge_status);
      const cid = `mr:${m.id}:conflict`;
      if (!settled) out.push({ id: cid, hold: true, cond: true, line: '' });
      else if (full.has_conflicts || full.detailed_merge_status === 'conflict') out.push({ id: cid, cond: true, line: `GL ${m.references.full} conflict` });
      if (full.head_pipeline?.status === 'failed') out.push({ id: `mr:${m.id}:pipe:${full.head_pipeline.id}`, cond: true, line: `GL ${m.references.full} pipeline failed ${full.head_pipeline.web_url}` });
      const notes = await api.getAll(`${API}/projects/${m.project_id}/merge_requests/${m.iid}/notes?sort=desc&order_by=created_at&per_page=100`, { maxPages: 3, stopAfterPage: (page) => page.length > 0 && page[page.length - 1].created_at < iso, onTruncated: () => trunc.push({ id: 'trunc:notes:' + m.id, cond: true, health: true, line: `GL truncated: ${m.references.full} has more than 300 recent notes` }) });
      for (const n of notes) {
        if (n.created_at < iso || same(n.author.username, me)) continue;
        const link = `${m.web_url}#note_${n.id}`;
        if (!n.system) out.push({ id: 'note:' + n.id, line: `GL ${m.references.full} note by=${n.author.username}${excerpt(o, n.body)} | ${link}` });
        else if (VERBS.test(n.body)) out.push({ id: 'note:' + n.id, line: `GL ${m.references.full} ${n.body.split(' ')[0]} by=${n.author.username}` });
      }
      return out;
    }, (e) => partialError('GL', e));
    return items.concat(per.flat(), trunc);
  },
});
