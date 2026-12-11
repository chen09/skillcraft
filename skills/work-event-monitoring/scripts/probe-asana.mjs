#!/usr/bin/env node
// Asana probe: new activity on tasks assigned to a user. Reports comments, mentions, assignments, date changes, field
// changes and completion made by other people. Output lines start with "ASANA ".
//
// node probe-asana.mjs --workspace <gid> --state <file> [--assignee me|<gid>] [--self <gid>] [--types a,b,c]
//                      [--lookback-days 7] [--since ISO (one run only)] [--max 20] [--excerpt-chars 0]
//                      [--token-env ASANA_TOKEN | --token-file <path>]
//
// Read-only. Uses GET /tasks (modified_since) and GET /tasks/<gid>/stories, following next_page. Caps: 500 tasks, 500 stories
// per task (Asana returns stories oldest first, so a task with more than 500 stories can hide the newest; that is reported as
// a truncated line). Limits: only tasks assigned to --assignee are seen, so a mention on someone else's task is not.
// A failing task read is reported as a partial PROBE-ERROR; the other tasks are still reported.
import { parseArgs, needValues, readToken, client, mapLimit, clip, excerpt, partialError, runProbe, fatal } from './probe-lib.mjs';

const o = parseArgs();
needValues(o, 'ASANA', ['workspace', 'state', 'assignee', 'self', 'types', 'lookback-days', 'since', 'max', 'excerpt-chars', 'run-timeout-seconds']);
const token = readToken(o, 'ASANA_TOKEN', 'ASANA');
if (!token || !o.workspace || !o.state) fatal('ASANA', 'config: need --workspace, --state and a token (ASANA_TOKEN or --token-file)');
const B = 'https://app.asana.com/api/1.0';
const api = client({ origin: 'https://app.asana.com', headers: { Authorization: 'Bearer ' + token } });
const types = new Set((o.types || 'comment_added,mentioned,assigned,due_date_changed,start_date_changed,marked_complete,marked_incomplete,enum_custom_field_changed,text_custom_field_changed').split(','));

await runProbe({
  tag: 'ASANA', stateFile: o.state, o,
  async collect({ since }) {
    const iso = since.toISOString();
    const trunc = [];
    const selfGid = o.self || (await api.get(B + '/users/me?opt_fields=gid')).data.gid;
    const assignee = o.assignee || 'me';
    const tasks = await api.getAll(`${B}/tasks?assignee=${assignee}&workspace=${o.workspace}&completed_since=${encodeURIComponent(iso)}&modified_since=${encodeURIComponent(iso)}&limit=100&opt_fields=name,permalink_url`, { kind: 'asana', maxPages: 5, onTruncated: () => trunc.push({ id: 'trunc:tasks', cond: true, health: true, line: 'ASANA truncated: more than 500 modified tasks; narrow --lookback-days' }) });
    const per = await mapLimit(tasks, 5, async (t) => {
      const stories = await api.getAll(`${B}/tasks/${t.gid}/stories?limit=100&opt_fields=gid,created_at,resource_subtype,text,created_by.gid,created_by.name`, { kind: 'asana', maxPages: 5, onTruncated: () => trunc.push({ id: 'trunc:stories:' + t.gid, cond: true, health: true, line: `ASANA truncated: task ${clip(t.name, 30)} has more than 500 stories; ${t.permalink_url}` }) });
      return stories
        .filter((s) => s.created_at >= iso && types.has(s.resource_subtype) && s.created_by?.gid !== selfGid)
        .map((s) => ({ id: 's:' + s.gid, line: `ASANA ${clip(t.name, 40)} | ${s.resource_subtype} by ${clip(s.created_by?.name, 20)}${s.resource_subtype === 'comment_added' ? excerpt(o, s.text) : ''} | ${t.permalink_url}` }));
    }, (e) => partialError('ASANA', e));
    return per.flat().concat(trunc);
  },
});
