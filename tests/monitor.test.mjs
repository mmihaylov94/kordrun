import test from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { startMonitor } from '../tools/cli/monitor.mjs';
import { createMonitor } from '../tools/cli/monitor-report.mjs';
import { assertUsage, expectedActivity } from './claude-usage-fixture.mjs';
import { at, audit, marker, project, repo, review, snapshot, verification } from './monitor-fixtures.mjs';

const env = { KORDRUN_REQUIRE_OVERRIDES: '1' };
const monitor = server => createMonitor({ project, repo, env, call: server.call });
const delivered = { state: 'ready', pr_url: 'https://github.com/' + repo + '/pull/18', head_sha: 'a'.repeat(40) };

test('overview pages independent tasks, filters by task and PR, and reopens after a delivery', async () => {
  const tasks = Array.from({ length: 9 }, (_, i) => audit(i + 1));
  const [active, ready] = tasks;
  active.record('checkpoint', { stage: 'implementation', next_action: marker }, 1);
  active.record('dispatch', { dispatch_id: 'D001', role: 'implementer' }, 2);
  ready.record('delivery', delivered, 3);
  const api = monitor(review(tasks));
  const first = await api.list();
  assert.equal(first.next_after, 8);
  assert.equal(first.items.length, 8);
  assert.deepEqual(first.items.slice(0, 3).map(t => t.state), ['open', 'ready', 'unknown']);
  assert.equal(first.items[0].stage, 'implementation');
  assert.equal(first.items[0].latest_at, at(2));
  assert.equal(first.items[0].local, null);
  assert.equal(first.items[1].pr_url, delivered.pr_url);
  assert.equal(first.items[1].head_sha, delivered.head_sha);
  assert.ok(!JSON.stringify(first).includes('private evidence'));
  const last = await api.list({ after: first.next_after });
  assert.deepEqual(last.items.map(t => t.audit_id), [tasks[8].audit_id]);
  assert.equal(last.next_after, null);
  assert.deepEqual((await api.list({ task: active.task_id, pr: 18 })).items, []);
  ready.record('follow-up', { action: 'start', follow_up_id: 'F001' }, 8);
  const changed = await api.list({ task: ready.task_id, pr: 18 });
  assert.deepEqual(changed.items.map(t => [t.audit_id, t.state, t.latest_type]), [[ready.audit_id, 'open', 'follow-up']]);
  ready.record('follow-up', { action: 'finish', follow_up_id: 'F001', outcome: 'blocked' }, 9);
  assert.equal((await api.report(ready.audit_id)).task.state, 'blocked');
});

test('overlapping dispatches, repair, repeated verification and immutable evidence links', async () => {
  const item = audit();
  const original = item.document('plans/001.md', marker);
  item.document('plans/001.md', 'revision two', 2);
  item.record('dispatch', { dispatch_id: 'D001', role: 'implementer' }, 0, original);
  item.record('dispatch', { dispatch_id: 'D002', role: 'test-writer' }, 1);
  item.record('result', { dispatch_id: 'D002', status: 'failed', summary: marker }, 9);
  item.record('result', { dispatch_id: 'D001', status: 'completed' }, 10);
  item.record('repair-round', { reason: marker }, 12);
  item.record('delivery', delivered, 24);
  verification(item, 1, true, 250);
  verification(item, 2, false, 500);
  const report = await monitor(review([item])).report(item.audit_id);
  assert.equal(report.work_ms, 18000);
  assert.equal(report.elapsed_ms, 24000);
  assert.equal(report.repair_rounds, 1);
  assert.deepEqual(report.checks, [{ command_id: 'check', runs: 2, failed: 1, duration_ms: 750 }]);
  assert.deepEqual(report.timeline.map(e => e.type), ['dispatch', 'dispatch', 'result', 'result',
    'repair-round', 'verification', 'verification', 'delivery']);
  assert.equal(report.timeline[0].ref.revision, 1);
  assert.equal(report.timeline[0].ref.sha256, original.sha256);
  assert.deepEqual(report.timeline.filter(e => e.failed).map(e => e.type), ['result', 'verification']);
  assert.equal(report.claude, null);
  assert.equal(report.codex, null);
  assert.ok(!JSON.stringify(report).includes('private evidence'));
});

test('record and document pages preserve gaps, missing evidence and unfinished dispatches', async () => {
  const item = audit();
  for (let i = 1; i <= 42; i++) {
    item.record('checkpoint', { stage: 'review' }, i);
    item.document('plans/' + i + '.md', 'plan ' + i);
  }
  item.record('dispatch', { dispatch_id: 'D003' }, 43, { path: 'plans/1.md', revision: 1, sha256: 'b'.repeat(64) });
  item.records.splice(5, 1);
  const report = await monitor(review([item])).report(item.audit_id);
  assert.equal(report.documents.length, 42);
  assert.equal(report.timeline.length, 42);
  assert.equal(report.timeline.at(-1).sequence, 43);
  assert.equal(report.timeline.at(-1).ref, null);
  assert.equal(report.work_ms, null);
  assert.equal(report.repair_rounds, null);
  assert.match(report.gaps.join(' '), /sequence/i);
  assert.match(report.gaps.join(' '), /evidence/i);
  assert.match(report.gaps.join(' '), /dispatch/i);
  assert.ok(report.task.gaps.length);
});

test('reconciliation replaces partial Codex usage and a broken newest snapshot makes freshness unknown', async () => {
  const item = audit(), server = review([item]), api = monitor(server);
  const partial = snapshot(item, 1, { active: true });
  const first = await api.report(item.audit_id);
  assert.equal(first.codex.status, 'partial');
  assert.ok(first.codex.issues.includes('missing-final'));
  assert.equal(first.codex.total_tokens, 90);
  assert.equal(first.codex.ref.path, partial.path);
  const reconciled = snapshot(item, 2);
  const second = await api.report(item.audit_id);
  const { codex } = second;
  assert.equal(codex.status, 'observed');
  assert.equal(codex.ref.path, reconciled.path);
  assert.equal(codex.captured_at, at(12));
  assert.equal(codex.cutoff_start, at(4));
  assert.equal(codex.cutoff, at(6));
  assert.equal(codex.total_tokens, 100);
  assert.equal(codex.input_tokens, 80);
  assert.equal(codex.cached_input_tokens, 40);
  assert.equal(codex.output_tokens, 20);
  assert.equal(codex.reasoning_output_tokens, 10);
  assert.equal(codex.coordinator_share, 0.6);
  assert.deepEqual(codex.roles.find(r => r.role === 'implementer'),
    { role: 'implementer', model: 'gpt-5', effort: 'medium', total_tokens: 40 });
  assert.deepEqual(codex.requested, [{ role: 'implementer', model: 'gpt-5', effort: 'high' }]);
  assert.doesNotMatch(JSON.stringify(second), /aliases|baseline|instance|"turn"|"pins"/);
  assert.deepEqual(second.documents, []);
  await assert.rejects(api.evidence(item.audit_id, reconciled.path, 1), { code: 'missing' });
  item.record('dispatch', { dispatch_id: 'D002', role: 'reviewer' }, 15);
  const later = await api.report(item.audit_id);
  assert.equal(later.codex.status, 'partial');
  assert.ok(later.codex.issues.includes('dispatch-after-snapshot'));
  snapshot(item, 3, { change: data => { data.identity = 'b'.repeat(64); } });
  const stale = await api.report(item.audit_id);
  assert.equal(stale.codex.status, 'partial');
  assert.equal(stale.codex.ref.path, reconciled.path);
  assert.ok(stale.codex.issues.includes('latest-unknown'));
  assert.match(stale.gaps.join(' '), /Codex/);
});

test('malformed newest Codex pins and scopes fall back to a partial, explicitly scoped snapshot', async () => {
  const scoped = scope => data => {
    data.pins[0].scope = scope;
    for (const row of data.rows) row.scope = scope;
  };
  for (const [label, change] of [
    ['missing scopes', scoped(undefined)],
    ['invalid matching scopes', scoped('F1')],
    ['missing pin scope', data => { delete data.pins[0].scope; }],
    ['missing worker scope', data => { delete data.rows[1].scope; }],
    ['invalid session hash', data => { data.pins[0].session = 'z'.repeat(64); }],
    ['invalid unused root hash', data => { data.pins.push({ ...data.pins[0], root: 'abc' }); }],
  ]) {
    const item = audit();
    const valid = snapshot(item, 1, { change: scoped('F001') });
    snapshot(item, 2, { change });
    const { codex, gaps } = await monitor(review([item])).report(item.audit_id);
    assert.equal(codex?.ref.path, valid.path, label);
    assert.equal(codex.status, 'partial', label);
    assert.ok(codex.issues.includes('latest-unknown'), label);
    assert.match(gaps.join(' '), /Codex/, label);
  }
});

test('invalid snapshot content, scope, duplicate turn and forged totals do not enter a report', async () => {
  for (const change of [data => { data.rows[1].turn = data.rows[0].turn; },
    data => { data.rows[1].scope = 'F001'; },
    data => { data.totals.total_tokens++; }, null]) {
    const item = audit();
    snapshot(item, 1, { change });
    if (!change) item.documents[0].text += ' ';
    const result = await monitor(review([item])).report(item.audit_id);
    assert.equal(result.codex, null);
    assert.match(result.gaps.join(' '), /Codex/);
  }
});

test('Claude activity uses disjoint request fields and leaves totals unknown for incomplete counts', async () => {
  const item = audit(), api = monitor(review([item]));
  item.requests = { total: '2', input_tokens: '10', output_tokens: '4', cache_read_tokens: '6',
    cache_write_tokens: '2', duration_ms: '230', input_tokens_unknown: '0', output_tokens_unknown: '0',
    cache_read_tokens_unknown: '0', cache_write_tokens_unknown: '0', duration_ms_unknown: '0' };
  const observed = await api.report(item.audit_id);
  assert.deepEqual(observed.claude, { status: 'observed', requests: 2, total_tokens: 22,
    input_tokens: 10, output_tokens: 4, cache_read_tokens: 6, cache_write_tokens: 2, duration_ms: 230 });
  assert.equal(observed.codex, null);
  item.requests.cache_read_tokens_unknown = '1';
  const partial = await api.report(item.audit_id);
  assert.equal(partial.claude.status, 'partial');
  assert.equal(partial.claude.total_tokens, null);
  assert.equal(partial.claude.cache_read_tokens, 6);
});

test('Claude projections verify every dimension before exposing usage through the loopback report', async t => {
  const item = Object.assign(audit(), expectedActivity());
  const { send, backend } = await viewer(t, item);
  const report = async () => JSON.parse((await send('/api/report?id=' + item.audit_id)).text);
  // Derived metrics and arbitrary fields must never override the counters.
  Object.assign(item.claude_usage.by_scope[0], { raw: marker, share_percent: 999, total_tokens: '999' });
  assertUsage((await report()).claude);
  assert.deepEqual(backend.calls.filter(c => c.op === 'activity').map(c => c.limit), [1]);
  for (const corrupt of [
    groups => { groups.by_model[0].label = marker; },
    groups => { groups.by_model[0].label = 'sk-1234567890123456'; },
    groups => { groups.by_role[0].label = groups.by_role[1].label; },
    groups => { groups.by_effort[0].input_tokens = '9007199254740992'; },
    groups => { groups.by_scope[0].cache_read_tokens = '0'; },
    groups => { groups.by_scope[1].duration_ms_unknown = '1'; },
    groups => { groups.by_scope[1].total = '4'; },
    groups => { delete groups.by_scope; },
  ]) {
    item.claude_usage = expectedActivity().claude_usage;
    corrupt(item.claude_usage);
    const invalid = await report();
    assert.equal(invalid.claude.breakdown, undefined);
    assert.equal(invalid.claude.total_tokens, 100);
    assert.doesNotMatch(JSON.stringify(invalid), /private evidence|sk-123456/);
  }
});

test('missing durations preserve token shares, partial token sums and zero totals suppress them', async () => {
  const item = audit(), api = monitor(review([item]));
  async function report(changes) {
    item.requests = { total: '2', input_tokens: '4', output_tokens: '0', cache_read_tokens: '0',
      cache_write_tokens: '0', duration_ms: '0', input_tokens_unknown: '0', output_tokens_unknown: '0',
      cache_read_tokens_unknown: '0', cache_write_tokens_unknown: '0', duration_ms_unknown: '0', ...changes };
    const group = label => [{ label, ...item.requests }];
    item.claude_usage = { by_scope: group('coordinator'), by_role: group('coordinator'),
      by_model: group('unknown'), by_effort: group('unknown') };
    return (await api.report(item.audit_id)).claude;
  }
  const timed = await report({ duration_ms_unknown: '1' });
  assert.equal(timed.status, 'partial');
  assert.equal(timed.duration_ms, 0);
  assert.equal(timed.duration_ms_unknown, 1);
  assert.equal(timed.breakdown.by_scope[0].share_percent, 100);
  const partial = await report({ input_tokens_unknown: '1', cache_write_tokens: null, cache_write_tokens_unknown: '2' });
  assert.equal(partial.total_tokens, null);
  assert.equal(partial.input_tokens, 4);
  for (const [row] of Object.values(partial.breakdown)) {
    assert.equal(row.share_percent, null);
    assert.equal(row.input_tokens_unknown, 1);
    assert.equal(row.cache_write_tokens, null);
    assert.equal(row.cache_write_tokens_unknown, 2);
    assert.equal(row.known_tokens, 4);
  }
  const zero = await report({ input_tokens: '0' });
  assert.equal(zero.total_tokens, 0);
  assert.equal(zero.breakdown.by_scope[0].share_percent, null);
});

test('two refreshes read each of 65 single-page verification documents only once', async () => {
  const item = audit(), server = review([item]), api = monitor(server);
  const paths = Array.from({ length: 65 }, (_, i) => verification(item, i + 1, false, 10).path);
  for (let refresh = 0; refresh < 2; refresh++) {
    const report = await api.report(item.audit_id);
    assert.deepEqual(report.checks, [{ command_id: 'check', runs: 65, failed: 0, duration_ms: 650 }]);
    const reads = server.calls.filter(c => c.op === 'document').map(c => c.path);
    assert.deepEqual(reads.sort(), paths);
  }
});

test('immutable projection reuse requires fresh authorization and metadata, including on revocation', async () => {
  const item = audit(), server = review([item]), api = monitor(server);
  const id = item.audit_id;
  const doc = verification(item, 1, true, 100);
  const reads = () => server.calls.filter(c => c.op === 'document').length;
  await api.report(id);
  await api.report(id);
  assert.equal(reads(), 1);
  verification(item, 1, false, 300, 2);
  const changed = await api.report(id);
  assert.deepEqual(changed.checks, [{ command_id: 'check', runs: 1, failed: 0, duration_ms: 300 }]);
  assert.equal(reads(), 2);
  server.error = 'network';
  await assert.rejects(api.report(id), { code: 'unavailable' });
  await assert.rejects(api.list(), { code: 'unavailable' });
  server.error = 'credential-revoked';
  await assert.rejects(api.report(id), { code: 'access' });
  server.error = null;
  await assert.rejects(api.evidence(id, doc.path, 1), { code: 'missing' });
  await api.report(id);
  assert.equal(reads(), 3);
  server.project = 'other';
  await assert.rejects(api.report(id), { code: 'access' });
  await assert.rejects(api.list(), { code: 'access' });
});

async function viewer(t, item) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-monitor-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const client = 'viewer', file = join(dir, 'audit-central.json');
  const credential = 'kordrun-ar1.' + 'a'.repeat(16) + '.' + 'b'.repeat(43);
  const backend = review([item]);
  const prefix = '/v1/projects/' + project + '/review/';
  const fake = createServer(async (req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, 'Bearer ' + credential);
    assert.ok(req.url.startsWith(prefix));
    const url = new URL(req.url, 'http://127.0.0.1');
    const args = Object.fromEntries(url.searchParams);
    for (const key of ['after', 'limit', 'pr', 'revision']) if (key in args) args[key] = Number(args[key]);
    const body = await backend.call(url.pathname.slice(prefix.length), args);
    res.writeHead(body.ok ? 200 : 403, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify(body));
  });
  const cleanup = server => t.after(() => { server.closeAllConnections(); server.close(); });
  fake.listen(0, '127.0.0.1');
  await once(fake, 'listening');
  cleanup(fake);
  mkdirSync(join(dir, 'review', client), { recursive: true });
  writeFileSync(join(dir, 'review', client, project + '.json'), JSON.stringify({
    schema_version: 1, kind: 'kordrun-review-credential', credential, project,
  }), { mode: 0o600 });
  writeFileSync(file, JSON.stringify({ schema_version: 1, credential_dir: dir,
    service_url: 'http://127.0.0.1:' + fake.address().port }));
  const server = await startMonitor({ project, client, repo, env: { ...env, KORDRUN_AUDIT_CENTRAL_FILE: file } });
  cleanup(server);
  const { address: host, port } = server.address();
  assert.equal(host, '127.0.0.1');
  const origin = 'http://' + host + ':' + port;
  const send = async (path, headers = {}, method = 'GET') => {
    const req = request({ host, port, path, headers: { 'X-Kordrun': 'monitor', ...headers }, method });
    req.end();
    const [res] = await once(req, 'response');
    let text = '';
    for await (const chunk of res.setEncoding('utf8')) text += chunk;
    assert.equal(res.headers['cache-control'], 'no-store');
    assert.equal(res.headers['access-control-allow-origin'], undefined);
    assert.ok(!text.includes(credential));
    return { status: res.statusCode, headers: res.headers, text };
  };
  return { send, origin, backend };
}

test('foreign hosts, origins, fetch sites, missing header and invalid routes never reach the reviewer', async t => {
  const item = audit();
  const { send, backend } = await viewer(t, item);
  const id = item.audit_id;
  for (const headers of [{ Host: 'untrusted.invalid' }, { Origin: 'https://other.invalid' }, { Origin: 'null' },
    { 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { 'X-Kordrun': '' }]) {
    assert.equal((await send('/api/list', headers)).status, 403);
  }
  assert.equal((await send('/api/list', {}, 'POST')).status, 405);
  for (const path of ['/api/list?project=other', '/api/list?pr=0', '/api/list?repo=other/name', '/api/list?after=-1',
    '/api/report?id=' + id + '&id=' + id, '/api/evidence?id=' + id + '&path=..%2Freview%2Fkey&revision=1',
    '/api/evidence?id=' + id + '&path=evidence/codex-usage/private.json&revision=1']) {
    assert.equal((await send(path)).status, 400, path);
  }
  assert.equal(backend.calls.length, 0);
});

test('browser sees sanitized metadata and only explicitly selected, pinned evidence as text', async t => {
  const item = audit();
  const doc = item.document('plans/001.md', 'a'.repeat(12000) + marker);
  item.record('checkpoint', { stage: marker, next_action: marker }, 1, doc);
  item.record('delivery', { ...delivered, pr_url: 'https://github.com/other/project/pull/42' }, 2);
  const { send, origin, backend } = await viewer(t, item);
  const shell = await send('/');
  assert.equal(shell.status, 200);
  assert.match(shell.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(shell.headers['content-security-policy'], /script-src 'self'/);
  const url = '/api/evidence?id=' + item.audit_id + '&path=plans%2F001.md&revision=1';
  assert.equal((await send(url)).status, 404);
  const list = await send('/api/list?task=' + item.task_id, { Origin: origin, 'Sec-Fetch-Site': 'same-origin' });
  assert.equal(list.status, 200);
  assert.equal(JSON.parse(list.text).items[0].pr_url, null);
  const report = await send('/api/report?id=' + item.audit_id);
  assert.equal(report.status, 200);
  assert.doesNotMatch(report.text + list.text, /private evidence|other\/project/);
  assert.equal(JSON.parse(report.text).documents[0].sha256, doc.sha256);
  const first = await send(url);
  assert.equal(JSON.parse(first.text).next_after, 12000);
  const second = await send(url + '&after=12000');
  assert.match(second.headers['content-type'], /^application\/json/);
  assert.equal(second.headers['x-content-type-options'], 'nosniff');
  assert.deepEqual(JSON.parse(second.text), { text: marker, next_after: null });
  backend.error = 'credential-revoked';
  const denied = await send(url);
  assert.equal(denied.status, 403);
  assert.deepEqual(JSON.parse(denied.text), { error: 'access' });
});
