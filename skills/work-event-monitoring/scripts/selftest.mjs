#!/usr/bin/env node
// Offline self-test for probe-lib.mjs (no network except a loopback test server). Run: node scripts/selftest.mjs
// Each case reproduces a failure sequence that once lost, repeated or hid events.
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, writeFileSync, mkdirSync, rmSync, existsSync, utimesSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runProbe, client, clip, excerpt } from './probe-lib.mjs';

const dir = mkdtempSync(join(tmpdir(), 'wem-'));
let n = 0; const failures = [];
async function test(name, fn) { try { await fn(); n++; console.log('ok   ' + name); } catch (e) { failures.push(name); console.log('FAIL ' + name + ': ' + e.message); } }

async function run(state, items, o = {}) {
  const logs = []; const log = console.log; const exit = process.exit;
  console.log = (...a) => logs.push(a.join(' ')); process.exit = () => { throw new Error('EXIT'); };
  try {
    await runProbe({ tag: 'T', stateFile: state, o, collect: async () => { if (items instanceof Error) throw items; return typeof items === 'function' ? items() : items; } });
  } catch (e) { if (e.message !== 'EXIT') throw e; } finally { console.log = log; process.exit = exit; }
  return logs.join('\n');
}
const ev = (id, line = 'T ' + id, x = {}) => ({ id, line, ...x });
const st = (name) => join(dir, name + '.json');

await test('baseline is silent, a new event is reported once', async () => {
  const s = st('a');
  assert.match(await run(s, [ev('old')]), /^T-NONE baseline=1$/);
  assert.equal(await run(s, [ev('old'), ev('e1')]), 'T e1');
  assert.equal(await run(s, [ev('old'), ev('e1')]), 'T-NONE cooldown');
  assert.equal(await run(s, [ev('old'), ev('e1')]), 'T-NONE');
});

await test('events seen during the cooldown run are kept and reported next, even if they vanish', async () => {
  const s = st('b');
  await run(s, []); await run(s, [ev('e1')]);
  assert.equal(await run(s, [ev('e2')]), 'T-NONE cooldown'); // e2 seen during cooldown
  assert.equal(await run(s, []), 'T e2'); // gone from the source, still reported
});

await test('an error right after a report is reported on the following run', async () => {
  const s = st('c');
  await run(s, []); await run(s, [ev('e1')]);
  assert.equal(await run(s, new Error('HTTP 500 /x')), 'T-NONE cooldown');
  assert.match(await run(s, new Error('HTTP 500 /y')), /^PROBE-ERROR T HTTP 500/);
  assert.equal(await run(s, new Error('HTTP 500 /z')), 'T-NONE cooldown');
});

await test('truncation on the first run is reported, not baselined away', async () => {
  const s = st('e');
  const out = await run(s, [ev('old'), ev('trunc:x', 'T truncated: more than 500 items', { cond: true, health: true })]);
  assert.match(out, /truncated/);
});

await test('malformed state shapes are treated as corrupt', async () => {
  for (const bad of ['{"seen":42}', '{"seen":[]}', '{"seen":{"a":{"t":"x"}}}', '{trunc', '[]']) {
    const s = st('f' + bad.length); writeFileSync(s, bad);
    assert.match(await run(s, []), /state file was unreadable/, bad);
    assert.ok(existsSync(s + '.corrupt'));
  }
});

await test('bad --max / --since / --lookback-days print PROBE-ERROR', async () => {
  for (const o of [{ max: 'bogus' }, { max: '0' }, { since: 'abc' }, { since: true }, { 'lookback-days': '-1' }]) {
    assert.match(await run(st('g'), [], o), /^PROBE-ERROR T config/, JSON.stringify(o));
  }
});

await test('conditions are cleared only by a complete scan; held ones are kept', async () => {
  const s = st('h'); const c1 = (x = {}) => ev('c1', 'T conflict', { cond: true, ...x });
  await run(s, []);
  assert.equal(await run(s, [c1()]), 'T conflict');
  assert.equal(await run(s, [c1()]), 'T-NONE cooldown');
  assert.equal(await run(s, [c1({ hold: true, line: '' })]), 'T-NONE'); // status unsettled: earlier report kept
  assert.equal(await run(s, [c1()]), 'T-NONE'); // same condition, not repeated
  assert.equal(await run(s, [ev('p', 'T partial', { cond: true, health: true, incomplete: true })]), 'T partial'); // partial scan: c1 is not cleared
  assert.equal(await run(s, [c1()]), 'T-NONE cooldown');
  assert.equal(await run(s, [c1()]), 'T-NONE');
  assert.equal(await run(s, []), 'T-NONE'); // complete scan without c1 clears it
  assert.equal(await run(s, [c1()]), 'T conflict'); // it comes back: reported again
});

await test('--max limits stdout but the log keeps everything', async () => {
  const s = st('i');
  await run(s, []);
  const out = await run(s, [ev('1'), ev('2'), ev('3')], { max: '2' });
  assert.match(out, /T \+1 more/);
  assert.equal(readFileSync(s + '.log', 'utf8').trim().split('\n').length - 1, 3);
});

await test('a held lock prints locked; a stale lock is taken over', async () => {
  const s = st('j');
  writeFileSync(s + '.lock', 'someone');
  assert.equal(await run(s, []), 'T-NONE locked');
  const old = new Date(Date.now() - 40 * 60000); utimesSync(s + '.lock', old, old);
  assert.match(await run(s, []), /^T-NONE/);
  assert.ok(!existsSync(s + '.lock'));
});

await test('a failed log write keeps a transient event in the state and the next report repeats it', async () => {
  const s = st('k');
  await run(s, []);
  mkdirSync(s + '.log');
  assert.match(await run(s, [ev('e1')]), /cannot write the recovery log/);
  rmSync(s + '.log', { recursive: true });
  assert.equal(await run(s, []), 'T-NONE cooldown'); // the error line counted as a report, so this run is the cooldown
  assert.equal(await run(s, []), 'T e1'); // the event was seen once, vanished from the source, and is still delivered
});

await test('numeric flags need numbers; state flags need booleans', async () => {
  for (const o of [{ max: true }, { 'lookback-days': true }, { 'run-timeout-seconds': '99999' }, { max: '1.5' }]) {
    assert.match(await run(st('l'), [], o), /^PROBE-ERROR T config/, JSON.stringify(o));
  }
  const s = st('m'); writeFileSync(s, '{"seen":{},"reported":"false"}');
  assert.match(await run(s, []), /state file was unreadable/);
});

await test('a lock taken over from a dead run is replaced; a fresh lock grabbed by mistake is given back', async () => {
  const s = st('n');
  writeFileSync(s + '.lock', 'dead'); const old = new Date(Date.now() - 3 * 3600e3); utimesSync(s + '.lock', old, old);
  assert.match(await run(s, []), /^T-NONE/);
  writeFileSync(s + '.lock', 'live'); // fresh: must not be taken over
  assert.equal(await run(s, []), 'T-NONE locked');
  assert.equal(readFileSync(s + '.lock', 'utf8'), 'live');
});

await test('a configuration error marks the state so the next run is a cooldown', async () => {
  const s = st('o');
  await run(s, []);
  assert.match(await run(s, [], { max: '0' }), /^PROBE-ERROR T config/);
  assert.equal(await run(s, [ev('e1')]), 'T-NONE cooldown');
  assert.equal(await run(s, []), 'T e1');
});

await test('control characters and excerpts', async () => {
  assert.equal(clip('a\u001b[31mb\u202ec\n d', 20), 'a [31mb c d');
  assert.equal(excerpt({}, 'secret text'), '');
  assert.equal(excerpt({ 'excerpt-chars': '6' }, 'secret text'), ' | secret');
});

// loopback server: redirect, cross-origin next link, rate limit
const srv = http.createServer((req, res) => {
  if (req.url === '/redirect') { res.writeHead(302, { Location: 'http://evil.example/' }); return res.end(); }
  if (req.url === '/pages') { res.writeHead(200, { 'content-type': 'application/json', Link: '<http://evil.example/p2>; rel="next"' }); return res.end('[1]'); }
  if (req.url === '/limited') { res.writeHead(403, { 'x-ratelimit-remaining': '0', 'retry-after': '0' }); return res.end('{}'); }
  res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}');
});
await new Promise((r) => srv.listen(0, '127.0.0.1', r));
const origin = 'http://127.0.0.1:' + srv.address().port;
await test('client: https required, no redirects, no cross-origin paging, rate limit is labelled', async () => {
  assert.throws(() => client({ origin: 'http://example.com' }), /https/);
  const api = client({ origin, headers: { 'PRIVATE-TOKEN': 'x' } });
  assert.deepEqual(await api.get(origin + '/ok'), { ok: true });
  await assert.rejects(api.get(origin + '/redirect'), /HTTP 302 redirect not followed/);
  await assert.rejects(api.getAll(origin + '/pages'), /different origin/);
  await assert.rejects(api.get('http://evil.example/'), /different origin/);
  await assert.rejects(api.get(origin + '/limited'), /HTTP 403 rate-limited/);
});
srv.close();
rmSync(dir, { recursive: true, force: true });
console.log(failures.length ? `\n${failures.length} FAILED of ${n + failures.length}` : `\nall ${n} passed`);
process.exitCode = failures.length ? 1 : 0;
