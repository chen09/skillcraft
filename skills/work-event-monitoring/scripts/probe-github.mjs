#!/usr/bin/env node
// GitHub probe for a user's own pull requests. Output lines start with "GH ".
//   * comments, review comments and reviews written by other people on the user's open PRs   event
//   * the user's PRs that were merged or closed                                              event
//   * open PRs with a merge conflict (mergeable_state dirty) or failing checks               condition
//
// node probe-github.mjs --repo owner/name[,owner/name] --author <login> --state <file> [--lookback-days 7]
//                       [--since ISO (one run only)] [--max 20] [--token-env GITHUB_TOKEN | --token-file <path>]
//
// A read-only token is strongly recommended: unauthenticated calls are limited to 60 per hour, and each open PR costs
// about 5 calls per run (a 1800 s interval with more than 2-3 open PRs exceeds that). Authenticated: 5000 per hour.
// mergeable_state is computed lazily by GitHub; "unknown" keeps the previous state instead of clearing it.
import { parseArgs, readToken, getJson, getAll, mapLimit, clip, runProbe } from './probe-lib.mjs';

const o = parseArgs();
const token = readToken(o, 'GITHUB_TOKEN');
if (!o.repo || !o.author || !o.state) { console.log('PROBE-ERROR GH config: need --repo, --author and --state'); process.exit(0); }
const H = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28', ...(token ? { Authorization: 'Bearer ' + token } : {}) };
const API = 'https://api.github.com';
const g = (p) => getJson(API + p, H);

await runProbe({
  tag: 'GH', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const cap = (what) => ({ maxPages: 5, onTruncated: () => trunc.push({ id: 'trunc:' + what, cond: true, line: 'GH truncated: more than 500 ' + what }) });
    const items = [];
    for (const repo of o.repo.split(',').map((x) => x.trim()).filter(Boolean)) {
      const mine = (p) => p.user.login === o.author;
      const openPrs = (await getAll(`${API}/repos/${repo}/pulls?state=open&per_page=100`, H, cap('open PRs in ' + repo))).filter(mine);
      const closedPrs = (await g(`/repos/${repo}/pulls?state=closed&sort=updated&direction=desc&per_page=50`)).filter((p) => mine(p) && p.updated_at >= iso);
      for (const p of closedPrs) {
        const by = p.merged_at ? 'merged' : 'closed';
        items.push({ id: `pr:${repo}#${p.number}:${by}`, line: `GH ${repo}#${p.number} ${by} ${p.html_url}` });
      }
      const openNums = new Set(openPrs.map((p) => p.number));
      // Repo-wide comment feeds, newest first with since=, so a page cap drops the oldest comments, not the newest; then keep those on the user's open PRs.
      const issueComments = await getAll(`${API}/repos/${repo}/issues/comments?sort=created&direction=desc&since=${encodeURIComponent(iso)}&per_page=100`, H, cap('issue comments in ' + repo));
      const reviewComments = await getAll(`${API}/repos/${repo}/pulls/comments?sort=created&direction=desc&since=${encodeURIComponent(iso)}&per_page=100`, H, cap('review comments in ' + repo));
      for (const c of issueComments) {
        const num = Number(c.issue_url.split('/').pop());
        if (openNums.has(num) && c.user.login !== o.author) items.push({ id: 'ic:' + c.id, line: `GH ${repo}#${num} comment by=${c.user.login} | ${clip(c.body, 80)}` });
      }
      for (const c of reviewComments) {
        const num = Number(c.pull_request_url.split('/').pop());
        if (openNums.has(num) && c.user.login !== o.author) items.push({ id: 'rc:' + c.id, line: `GH ${repo}#${num} review-comment by=${c.user.login} | ${clip(c.body, 80)}` });
      }
      const per = await mapLimit(openPrs, 4, async (p) => {
        const out = []; const ref = `${repo}#${p.number}`;
        const full = await g(`/repos/${repo}/pulls/${p.number}`);
        const cid = `pr:${ref}:conflict`;
        if (full.mergeable_state === 'dirty') out.push({ id: cid, cond: true, line: `GH ${ref} conflict ${p.html_url}` });
        else if (full.mergeable == null || full.mergeable_state === 'unknown') out.push({ id: cid, hold: true, cond: true, line: '' });
        const checks = await g(`/repos/${repo}/commits/${p.head.sha}/check-runs?per_page=100`);
        const bad = checks.check_runs.filter((c) => ['failure', 'timed_out', 'startup_failure'].includes(c.conclusion));
        if (bad.length) out.push({ id: `pr:${ref}:checks:${p.head.sha}`, cond: true, line: `GH ${ref} checks failed: ${clip(bad.map((c) => c.name).join(', '), 80)} ${p.html_url}` });
        const reviews = await getAll(`${API}/repos/${repo}/pulls/${p.number}/reviews?per_page=100`, H, cap('reviews on ' + ref));
        for (const r of reviews) if ((r.submitted_at ?? '') >= iso && r.user.login !== o.author && r.state !== 'COMMENTED') out.push({ id: 'rv:' + r.id, line: `GH ${ref} review ${r.state} by=${r.user.login}` });
        return out;
      });
      items.push(...per.flat());
    }
    return items.concat(trunc);
  },
});
