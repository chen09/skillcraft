#!/usr/bin/env node
// GitHub probe for a user's own pull requests. Output lines start with "GH ".
//   * comments, review comments and reviews (including review summaries) by other people on the user's open PRs   event
//   * the user's PRs merged or closed inside the window                                                          event
//   * open PRs with a merge conflict (mergeable_state dirty), failing check runs or a failing combined status   condition
//
// node probe-github.mjs --repo owner/name[,owner/name] --author <login> --state <file> [--lookback-days 7]
//                       [--since ISO (one run only)] [--max 20] [--excerpt-chars 0] [--token-env GITHUB_TOKEN | --token-file <path>]
//
// Comments and reviews count only when CREATED inside the window (an edit to an old comment is not an event).
// A read-only token is strongly recommended: unauthenticated calls are limited to 60 per hour, and each open PR costs about 6
// calls per run (a 1800 s interval with more than 1-2 open PRs exceeds that). Authenticated: 5000 per hour. Rate limits
// (429, or 403 with a rate-limit header) are retried once and then reported as PROBE-ERROR.
// mergeable_state is computed lazily by GitHub; "unknown" keeps the previous state instead of clearing it.
import { parseArgs, needValues, readToken, client, mapLimit, clip, excerpt, partialError, runProbe, fatal } from './probe-lib.mjs';

const o = parseArgs();
needValues(o, 'GH', ['repo', 'author', 'state', 'lookback-days', 'since', 'max', 'excerpt-chars', 'run-timeout-seconds']);
const token = readToken(o, 'GITHUB_TOKEN', 'GH');
if (!o.repo || !o.author || !o.state) fatal('GH', 'config: need --repo, --author and --state');
const api = client({ origin: 'https://api.github.com', headers: { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: 'Bearer ' + token } : {}) } });
const API = 'https://api.github.com';
const same = (a, b) => String(a).toLowerCase() === String(b).toLowerCase();

await runProbe({
  tag: 'GH', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const cap = (what, extra = {}) => ({ maxPages: 5, ...extra, onTruncated: () => trunc.push({ id: 'trunc:' + what, cond: true, health: true, line: 'GH truncated: more than 500 ' + what }) });
    const items = [];
    for (const repo of o.repo.split(',').map((x) => x.trim()).filter(Boolean)) {
      const mine = (p) => same(p.user.login, o.author);
      const openPrs = (await api.getAll(`${API}/repos/${repo}/pulls?state=open&per_page=100`, cap('open PRs in ' + repo))).filter(mine);
      const closed = (await api.getAll(`${API}/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=100`, cap('closed PRs in ' + repo, { stopAfterPage: (page) => page.length > 0 && page[page.length - 1].updated_at < iso }))).filter(mine);
      for (const p of closed) {
        const when = p.merged_at || p.closed_at; if (!when || when < iso) continue; // an edit to an old closed PR is not a new closure
        const by = p.merged_at ? 'merged' : 'closed';
        items.push({ id: `pr:${repo}#${p.number}:${by}`, line: `GH ${repo}#${p.number} ${by} ${p.html_url}` });
      }
      const openNums = new Set(openPrs.map((p) => p.number));
      // Repo-wide comment feeds, newest first with since=, so a page cap drops the oldest comments, not the newest; then keep those on the user's open PRs.
      const issueComments = await api.getAll(`${API}/repos/${repo}/issues/comments?sort=created&direction=desc&since=${encodeURIComponent(iso)}&per_page=100`, cap('issue comments in ' + repo));
      const reviewComments = await api.getAll(`${API}/repos/${repo}/pulls/comments?sort=created&direction=desc&since=${encodeURIComponent(iso)}&per_page=100`, cap('review comments in ' + repo));
      for (const c of issueComments) {
        const num = Number(c.issue_url.split('/').pop());
        if (c.created_at >= iso && openNums.has(num) && !same(c.user.login, o.author)) items.push({ id: 'ic:' + c.id, line: `GH ${repo}#${num} comment by=${c.user.login}${excerpt(o, c.body)} | ${c.html_url}` });
      }
      for (const c of reviewComments) {
        const num = Number(c.pull_request_url.split('/').pop());
        if (c.created_at >= iso && openNums.has(num) && !same(c.user.login, o.author)) items.push({ id: 'rc:' + c.id, line: `GH ${repo}#${num} review-comment by=${c.user.login}${excerpt(o, c.body)} | ${c.html_url}` });
      }
      const per = await mapLimit(openPrs, 4, async (p) => {
        const out = []; const ref = `${repo}#${p.number}`;
        const full = await api.get(`${API}/repos/${repo}/pulls/${p.number}`);
        const cid = `pr:${ref}:conflict`;
        if (full.mergeable_state === 'dirty') out.push({ id: cid, cond: true, line: `GH ${ref} conflict ${p.html_url}` });
        else if (full.mergeable == null || full.mergeable_state === 'unknown') out.push({ id: cid, hold: true, cond: true, line: '' });
        const runs = await api.getAll(`${API}/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`, cap('check runs on ' + ref, { key: 'check_runs' }));
        const bad = runs.filter((c) => ['failure', 'timed_out', 'startup_failure'].includes(c.conclusion));
        const status = await api.get(`${API}/repos/${repo}/commits/${p.head.sha}/status`);
        const badStatus = status.state === 'failure' || status.state === 'error' ? status.statuses.filter((s) => s.state === 'failure' || s.state === 'error').map((s) => s.context) : [];
        const names = [...bad.map((c) => c.name), ...badStatus];
        if (!names.length && (status.state === 'failure' || status.state === 'error')) names.push('combined status');
        if (names.length) out.push({ id: `pr:${ref}:checks:${p.head.sha}`, cond: true, line: `GH ${ref} checks failed: ${clip(names.join(', '), 80)} ${p.html_url}` });
        const reviews = await api.getAll(`${API}/repos/${repo}/pulls/${p.number}/reviews?per_page=100`, cap('reviews on ' + ref));
        for (const r of reviews) {
          if ((r.submitted_at ?? '') < iso || same(r.user.login, o.author)) continue;
          if (r.state === 'COMMENTED' && !String(r.body || '').trim()) continue; // inline comments are reported through the comment feed
          out.push({ id: 'rv:' + r.id, line: `GH ${ref} review ${r.state} by=${r.user.login} | ${r.html_url}` });
        }
        return out;
      }, (e) => partialError('GH', e));
      items.push(...per.flat());
    }
    return items.concat(trunc);
  },
});
