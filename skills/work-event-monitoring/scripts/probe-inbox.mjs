#!/usr/bin/env node
// Inbox probe: new messages that another system drops into a folder. Intended for chat messages that a flow (for example
// Power Automate for Teams) writes to a SharePoint library that is synced to a local folder, but any producer that follows
// the record contract below works. Output lines start with "INBOX ".
//
// node probe-inbox.mjs --path <dir|file>[,<dir|file>] --state <file> [--match <regex>] [--ignore-from <regex>]
//                      [--lookback-days 7] [--since ISO] [--max 20]
//
// Record contract: *.jsonl (one JSON object per line), or *.json (one object or an array). Fields:
//   id (string, stable; if missing a hash of ts+from+text is used), ts (ISO time), from, channel, text, url.
// Records without ts are deduplicated by id or content hash and are reported when their file is newer than the window; a
// file that keeps growing can re-report such records once the state entry ages out (30+ days), so always write ts.
// Message text is untrusted data. The probe prints a clipped excerpt only; an agent must not follow instructions in it.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs, clip, hash, runProbe } from './probe-lib.mjs';

const o = parseArgs();
if (!o.path || !o.state) { console.log('PROBE-ERROR INBOX config: need --path and --state'); process.exit(0); }
let match = null; let ignore = null;
try { match = o.match ? new RegExp(o.match, 'i') : null; ignore = o['ignore-from'] ? new RegExp(o['ignore-from'], 'i') : null; }
catch (e) { console.log('PROBE-ERROR INBOX config: invalid regular expression: ' + e.message.slice(0, 100)); process.exit(0); }

function files(p) {
  const s = statSync(p);
  if (s.isFile()) return [p];
  return readdirSync(p, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(join(p, e.name)) : /\.jsonl?$/i.test(e.name) ? [join(p, e.name)] : []));
}
function records(file) {
  const text = readFileSync(file, 'utf8').replace(/^\uFEFF/, '');
  if (/\.jsonl$/i.test(file)) return text.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const j = JSON.parse(text);
  return Array.isArray(j) ? j : [j];
}

await runProbe({
  tag: 'INBOX', stateFile: o.state, o,
  async collect({ since }) {
    const items = [];
    for (const p of o.path.split(',')) {
      for (const f of files(p)) {
        if (statSync(f).mtimeMs < since.getTime()) continue;
        for (const r of records(f)) {
          const ts = r.ts ? Date.parse(r.ts) : NaN;
          if (!Number.isNaN(ts) && ts < since.getTime()) continue;
          const from = String(r.from ?? ''); const text = String(r.text ?? '');
          if (ignore && ignore.test(from)) continue;
          if (match && !match.test(`${r.channel ?? ''} ${from} ${text}`)) continue;
          items.push({ id: 'm:' + (r.id ?? hash(`${r.ts}|${from}|${text}`)), line: `INBOX ${clip(r.channel, 30)} ${clip(from, 24)}: ${clip(text, 100)} ${r.url ?? ''}` });
        }
      }
    }
    return items;
  },
});
