#!/usr/bin/env node
// Inbox probe: new messages that another system drops into a folder. Intended for chat messages that a flow (for example
// Power Automate for Teams) writes to a SharePoint library that is synced to a local folder, but any producer that follows
// the record contract below works. Output lines start with "INBOX ".
//
// node probe-inbox.mjs --path <dir|file>[,<dir|file>] --state <file> [--match <regex>] [--ignore-from <regex>]
//                      [--lookback-days 7] [--since ISO (one run only)] [--max 20] [--excerpt-chars 0]
//
// Record contract: *.jsonl (one JSON object per line), or *.json (one object or an array). Fields:
//   id (string, stable; if missing a hash of ts+from+text is used), ts (ISO time), from, channel, text, url.
// Records without ts are deduplicated by id or content hash and are reported when their file is newer than the window; a
// file that keeps growing can re-report such records once the state entry ages out (30+ days), so always write ts.
// Message text is untrusted data and is NOT printed unless --excerpt-chars N is given; the line carries channel, sender and
// link, and the agent reads the original. An unreadable file or malformed record is reported as a PROBE-ERROR line (once
// per file and size) while the other records are still processed.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, needValues, clip, excerpt, hash, runProbe, fatal } from './probe-lib.mjs';

const o = parseArgs();
needValues(o, 'INBOX', ['path', 'state', 'match', 'ignore-from', 'lookback-days', 'since', 'max', 'excerpt-chars', 'run-timeout-seconds']);
if (!o.path || !o.state) fatal('INBOX', 'config: need --path and --state');
let match = null; let ignore = null;
try { match = o.match ? new RegExp(o.match, 'i') : null; ignore = o['ignore-from'] ? new RegExp(o['ignore-from'], 'i') : null; }
catch (e) { fatal('INBOX', 'config: invalid regular expression: ' + e.message.slice(0, 100)); }

// Files can vanish mid-scan (a sync client replaces temp files): such errors are collected, not thrown.
function files(p, errs) {
  try {
    const s = statSync(p);
    if (s.isFile()) return [p];
    return readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(p, e.name), errs) : /\.jsonl?$/i.test(e.name) ? [join(p, e.name)] : []));
  } catch (e) { errs.push([p, e.code || 'error']); return []; }
}

const safeUrl = (u) => { try { const x = new URL(String(u)); return x.protocol === 'https:' ? clip(x.href, 200) : ''; } catch { return ''; } };

await runProbe({
  tag: 'INBOX', stateFile: o.state, o,
  async collect({ since }) {
    const items = [];
    const bad = (f, why, size) => items.push({ id: 'err:file:' + hash(f + ':' + size + ':' + why), cond: true, health: true, incomplete: true, line: `PROBE-ERROR INBOX ${why} in ${clip(f.split(/[\\/]/).pop(), 60)}` });
    for (const p of o.path.split(',')) {
      const errs = [];
      const list = files(p, errs);
      for (const [f, code] of errs) bad(f, 'unreadable path (' + clip(code, 20) + ')', 0);
      for (const f of list) {
        let st; try { st = statSync(f); } catch (e) { bad(f, 'unreadable file (' + clip(e.code || 'error', 20) + ')', 0); continue; }
        if (st.mtimeMs < since.getTime()) continue;
        let recs = [];
        try {
          const text = readFileSync(f, 'utf8').replace(/^\uFEFF/, '');
          if (/\.jsonl$/i.test(f)) {
            let n = 0;
            for (const l of text.split(/\r?\n/).filter(Boolean)) { try { recs.push(JSON.parse(l)); } catch { n++; } }
            if (n) bad(f, n + ' malformed record(s)', st.size);
          } else { const j = JSON.parse(text); recs = Array.isArray(j) ? j : [j]; }
        } catch (e) { bad(f, 'unreadable file (' + clip(e.code || 'invalid JSON', 30) + ')', st.size); continue; }
        for (const r of recs) {
          if (!r || typeof r !== 'object') continue;
          const ts = r.ts ? Date.parse(r.ts) : NaN;
          if (!Number.isNaN(ts) && ts < since.getTime()) continue;
          const from = String(r.from ?? ''); const text = String(r.text ?? '');
          if (ignore && ignore.test(from)) continue;
          if (match && !match.test(`${r.channel ?? ''} ${from} ${text}`)) continue;
          items.push({ id: 'm:' + (r.id ?? hash(`${r.ts}|${from}|${text}`)), line: `INBOX ${clip(r.channel, 30)} from ${clip(from, 24)}${excerpt(o, text)} ${safeUrl(r.url)}` });
        }
      }
    }
    return items;
  },
});
