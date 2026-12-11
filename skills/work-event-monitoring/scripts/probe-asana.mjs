#!/usr/bin/env node
// Asana probe: new activity on tasks assigned to a user. Reports comments, mentions, assignments, date changes, field
// changes and completion made by other people. Output lines start with "ASANA ".
//
// node probe-asana.mjs --workspace <gid> --state <file> [--assignee me|<gid>] [--self <gid>] [--types a,b,c]
//                      [--lookback-days 7] [--since ISO (one run only)] [--max 20] [--token-env ASANA_TOKEN | --token-file <path>]
//
// Read-only. Uses GET /tasks (modified_since) and GET /tasks/<gid>/stories, following next_page. Caps: 500 tasks, 500 stories
// per task; a cap that is hit is reported as a line instead of being dropped silently.
import { parseArgs, readToken, getJson, getAll, mapLimit, clip, runProbe } from './probe-lib.mjs';

const o = parseArgs();
const token = readToken(o, 'ASANA_TOKEN');
if (!token || !o.workspace || !o.state) { console.log('PROBE-ERROR ASANA config: need --workspace, --state and a token (ASANA_TOKEN or --token-file)'); process.exit(0); }
const B = 'https://app.asana.com/api/1.0';
const H = { Authorization: 'Bearer ' + token };
const types = new Set((o.types || 'comment_added,mentioned,assigned,due_date_changed,start_date_changed,marked_complete,marked_incomplete,enum_custom_field_changed,text_custom_field_changed').split(','));

await runProbe({
  tag: 'ASANA', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const selfGid = o.self || (await getJson(B + '/users/me?opt_fields=gid', H)).data.gid;
    const assignee = o.assignee || 'me';
    const tasks = await getAll(`${B}/tasks?assignee=${assignee}&workspace=${o.workspace}&completed_since=${encodeURIComponent(iso)}&modified_since=${encodeURIComponent(iso)}&limit=100&opt_fields=name,permalink_url`, H, { kind: 'asana', maxPages: 5, onTruncated: () => trunc.push({ id: 'trunc:tasks', cond: true, line: 'ASANA truncated: more than 500 modified tasks; narrow --lookback-days' }) });
    const per = await mapLimit(tasks, 5, async (t) => {
      const stories = await getAll(`${B}/tasks/${t.gid}/stories?limit=100&opt_fields=gid,created_at,resource_subtype,text,created_by.gid,created_by.name`, H, { kind: 'asana', maxPages: 5, onTruncated: () => trunc.push({ id: 'trunc:stories:' + t.gid, cond: true, line: `ASANA truncated: task ${clip(t.name, 30)} has more than 500 stories; ${t.permalink_url}` }) });
      return stories
        .filter((s) => s.created_at >= iso && types.has(s.resource_subtype) && s.created_by?.gid !== selfGid)
        .map((s) => ({
          id: 's:' + s.gid,
          line: `ASANA ${clip(t.name, 40)} | ${s.resource_subtype} by ${clip(s.created_by?.name, 20)}${s.resource_subtype === 'comment_added' ? ' | ' + clip(s.text, 80) : ''} | ${t.permalink_url}`,
        }));
    });
    return per.flat().concat(trunc);
  },
});
