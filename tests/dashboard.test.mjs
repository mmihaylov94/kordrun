// Real HTTPS, short-lived test CA and an isolated PostgreSQL login. No deployed audit data.
import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { Agent, request } from 'node:https';
import test, { after } from 'node:test';
import { startDashboardFixture } from './dashboard-fixture.mjs';
import { at } from './monitor-fixtures.mjs';
import { assertUsage } from './claude-usage-fixture.mjs';

const f = await startDashboardFixture();
const options = { skip: f.skip ?? false };
after(async () => { if (!f.skip) await f.close(); });

function fetchDashboard(path, { client = f.client, agent = false, ...rest } = {}) {
  return new Promise((resolve, reject) => {
    const req = request(f.origin + path, { ca: f.ca, servername: 'localhost', ...client, agent, ...rest }, res => {
      let text = '';
      res.setEncoding('utf8');
      res.on('data', chunk => { text += chunk; });
      res.on('error', reject);
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, reused: req.reusedSocket, text }));
    });
    req.on('error', reject);
    req.setTimeout(15000, () => req.destroy(new Error('Dashboard request timed out')));
    req.end();
  });
}

async function api(operation, params = {}, status = 200) {
  const response = await fetchDashboard('/api/' + operation + '?' + new URLSearchParams(params));
  assert.equal(response.status, status, operation + ' status');
  assert.match(response.headers['cache-control'], /no-store/);
  assert.match(response.headers['content-type'], /^application\/json/);
  assert.doesNotMatch(response.text, /private-|dashboard_reader|kordrun_test_|api_credentials|secret_sha256/i);
  const body = JSON.parse(response.text);
  if (status !== 200) {
    assert.deepEqual(Object.keys(body), ['error']);
    assert.equal(typeof body.error, 'string');
  } else if (operation === 'download') {
    assert.match(response.headers['content-disposition'], /^attachment;.*\.json/);
  }
  return body;
}
const activity = (params, status) => api('activity', params, status);

test('HTTPS requires the pinned owner even on assets, with bearer keys and on reused TLS connections', options, async () => {
  const headers = { authorization: 'Bearer kordrun-ar1.synthetic' };
  const page = await fetchDashboard('/');
  assert.equal(page.status, 200);
  assert.match(page.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.match(page.headers['cache-control'], /no-store/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.equal(page.headers['access-control-allow-origin'], undefined);
  const download = '/api/download?project=kordrun&id=' + f.ids.kordrun;
  for (const path of ['/', '/app.js', '/style.css', '/api/activity', download]) {
    await assert.rejects(fetchDashboard(path, { client: null, headers }), err =>
      err.code === 'ECONNRESET' || /certificate required|handshake failure/i.test(err.message));
    const wrong = await fetchDashboard(path, { client: f.other });
    assert.equal(wrong.status, 403);
    assert.equal(wrong.headers['content-disposition'], undefined);
    assert.doesNotMatch(wrong.text, /dayflow|kordrun|synthetic/i);
  }
  for (const h of [headers, { host: 'wrong.invalid' }, { origin: 'https://wrong.invalid' }, { 'sec-fetch-site': 'cross-site' }]) {
    assert.equal((await fetchDashboard('/api/activity', { headers: h })).status, 403);
  }
  assert.equal((await fetchDashboard('/api/activity', { method: 'POST' })).status, 405);
  for (const path of ['/v1/projects/dayflow', '/api/credentials', '/api/search', '/api/manage', '/api/ingest']) {
    assert.equal((await fetchDashboard(path)).status, 404);
  }

  const agent = new Agent({ keepAlive: true, maxSockets: 1 });
  try {
    assert.equal((await fetchDashboard('/api/activity', { agent })).status, 200);
    writeFileSync(f.pinFile, new X509Certificate(f.other.cert).fingerprint256);
    const denied = await fetchDashboard(download, { agent });
    assert.equal(denied.reused, true);
    assert.equal(denied.status, 403);
    assert.doesNotMatch(denied.text, /dayflow|kordrun|synthetic/i);
    assert.equal((await fetchDashboard('/api/activity', { client: f.other })).status, 200);
    writeFileSync(f.pinFile, '');
    assert.equal((await fetchDashboard('/', { client: f.other })).status, 403);
  } finally {
    writeFileSync(f.pinFile, new X509Certificate(f.client.cert).fingerprint256);
    agent.destroy();
  }
});

test('dashboard login cannot access raw requests, credentials, management or writes, and excess grants fail startup', options, async () => {
  const { ctx, pool } = f, q = ctx.schema;
  const { checkDashboardRole } = await import('../service/lib/dashboard-data.mjs');
  assert.equal(ctx.mode, 'cluster');
  assert.equal((await pool.query('SELECT current_user AS login')).rows[0].login, 'dashboard_reader');
  for (const sql of [
    `SELECT secret_sha256 FROM ${q}.api_credentials`,
    `SELECT reason FROM ${q}.api_credential_revocations`,
    `SELECT verifier FROM ${q}.review_managers`,
    `SELECT client_name FROM ${q}.managed_review_keys`,
    `SELECT ${q}.manage_review_v1('dayflow','','list','','','')`,
    `SELECT raw FROM ${q}.requests`,
    `SELECT result FROM ${q}.ingestion_batches`,
    `INSERT INTO ${q}.projects(key) VALUES ('unauthorized')`,
    `UPDATE ${q}.tasks SET slug = 'changed' WHERE false`,
    `DELETE FROM ${q}.records WHERE false`,
    `CREATE TABLE ${q}.extra (id int)`,
  ]) await assert.rejects(pool.query(sql), { code: '42501' }, sql);
  for (const privilege of [`SELECT(raw) ON ${q}.requests`, `UPDATE(slug) ON ${q}.tasks`,
    `EXECUTE ON FUNCTION ${q}.manage_review_v1(text,text,text,text,text,text)`]) {
    await ctx.query(`GRANT ${privilege} TO dashboard_reader`);
    try { await assert.rejects(checkDashboardRole(pool, q), /privileges/i); }
    finally { await ctx.query(`REVOKE ${privilege} FROM dashboard_reader`); }
  }
  const view = q + '.claude_request_usage';
  const projection = await pool.query('SELECT * FROM ' + view + ' WHERE task_id = $1', [f.ids.gamma]);
  assert.equal(projection.rows.length, 6);
  assert.deepEqual(projection.fields.map(field => field.name).sort(), [
    'project_id', 'task_id', 'scope', 'role', 'model', 'effort', 'input_tokens', 'output_tokens',
    'cache_read_tokens', 'cache_write_tokens', 'duration_ms',
  ].sort());
  assert.doesNotMatch(JSON.stringify(projection.rows), /private-/);
  await ctx.query('REVOKE SELECT(model) ON ' + view + ' FROM dashboard_reader');
  try { await assert.rejects(checkDashboardRole(pool, q), /privileges/i); }
  finally { await ctx.query('GRANT SELECT(model) ON ' + view + ' TO dashboard_reader'); }
  await checkDashboardRole(pool, q);
});

test('all-project activity uses event time, breaks ties deterministically and filters before counting', options, async () => {
  const first = await activity();
  assert.deepEqual(first.projects, ['dayflow', 'gamma', 'kordrun'].map(key => ({ key, repo: 'synthetic/' + key })));
  assert.equal(first.total, 14);
  assert.equal(first.items.length, 12);
  assert.ok(first.next_cursor);
  assert.ok(Number.isFinite(Date.parse(first.as_of)));
  assert.deepEqual(first.items.slice(0, 3).map(row => [row.project, row.latest_at, row.last_ingested_at]), [
    ['dayflow', at(20), at(100)], ['kordrun', at(20), at(100)], ['gamma', at(10), at(200)]]);
  const next = await activity({ cursor: first.next_cursor });
  assert.equal(next.next_cursor, null);
  assert.equal(next.as_of, first.as_of);
  assert.equal(next.total, 14);
  const rows = first.items.concat(next.items);
  assert.equal(new Set(rows.map(item => item.audit_id)).size, 14);
  const unknown = rows.slice(3);
  assert.ok(unknown.every(row => row.latest_at === null && row.last_ingested_at === null && row.state === 'unknown'));
  const ids = unknown.map(row => row.audit_id);
  assert.deepEqual(ids, [...ids].sort());
  assert.deepEqual((await activity({ limit: 40 })).items, rows);
  const ready = await activity({ state: 'ready', since: at(20), until: at(21), pr: 18, task: 'shared-release', limit: 1 });
  assert.equal(ready.total, 2);
  assert.equal(ready.items.length, 1);
  assert.equal(ready.items[0].stage, 'review');
  assert.equal(ready.items[0].latest_type, 'delivery');
  assert.equal(ready.items[0].pr_url, 'https://github.com/synthetic/dayflow/pull/18');
  assert.equal(ready.items[0].failed, false);
  const filtered = await activity({ project: 'kordrun', task: '2026-01-01-shared-release', pr: 18 });
  assert.deepEqual(filtered.items.map(row => row.audit_id), [f.ids.kordrun]);
  assert.equal((await activity({ task: 'shared' })).total, 0);
  assert.equal((await activity({ pr: 1 })).total, 0);
  assert.equal((await activity({ state: 'unknown' })).total, 11);
  const failed = await activity({ state: 'failed' });
  assert.deepEqual(failed.items, [rows[2]]);
  assert.equal(failed.items[0].failed, true);
  assert.deepEqual((await activity({ since: at(10), until: at(20) })).items, failed.items);
  await activity({ project: 'absent' }, 404);
  for (const bad of [{ since: '2026-02-31T12:00:00Z' }, { since: at(20), until: at(20) }, { limit: 41 },
    { pr: '18a' }, { task: '%' }, { limit: 0 }, { state: 'up' }, { query: 'secret' }, [['limit', 2], ['limit', 4]]]) {
    await activity(bad, 400);
  }
});

test('a fresh page is one-based and clamped, and cursor navigation keeps the same snapshot', options, async () => {
  const page = await activity({ page: 2, limit: 5 });
  const all = await activity({ limit: 40 });
  assert.equal(page.page, 2);
  assert.deepEqual(page.items, all.items.slice(5, 10));
  assert.ok(page.next_cursor && page.previous_cursor);
  const previous = await activity({ cursor: page.previous_cursor, limit: 5 });
  assert.equal(previous.page, 1);
  assert.equal(previous.previous_cursor, null);
  assert.equal(previous.as_of, page.as_of);
  assert.deepEqual(previous.items, all.items.slice(0, 5));
  assert.deepEqual(await activity({ cursor: previous.next_cursor, limit: 5 }), page);
  const last = await activity({ page: 99, limit: 5 });
  assert.equal(last.page, 3);
  assert.equal(last.next_cursor, null);
  assert.deepEqual(last.items, all.items.slice(10));
  assert.equal((await activity({ page: 1 })).page, 1);
  await activity({ page: 0 }, 400);
  await activity({ page: 1, cursor: page.previous_cursor, limit: 5 }, 400);
});

test('cursors retain a bounded snapshot across new arrivals and reject changed filters and expired snapshots', options, async () => {
  const { ctx } = f, q = ctx.schema;
  const cursor = (await activity({ limit: 1 })).next_cursor;
  await activity({ limit: 1, project: 'gamma', cursor }, 400);
  await activity({ limit: 2, cursor }, 400);
  await ctx.query(`INSERT INTO ${q}.tasks(id, project_id, slug, workflow, tasks_root)
    SELECT gen_random_uuid(), id, 'another', 'feature', 'docs/tasks/' FROM ${q}.projects WHERE key = 'gamma'`);
  const next = await activity({ limit: 1, cursor });
  assert.equal(next.total, 14);
  assert.equal(next.items[0].audit_id, f.ids.kordrun);
  for (let i = 0; i < 8; ++i) assert.equal((await activity({ limit: 1 })).total, 15);
  await activity({ limit: 1, cursor }, 410);
});

test('owner report and JSON download reconcile all Claude groups against the shared 100-token history', options, async () => {
  const params = { project: 'gamma', id: f.ids.gamma };
  const report = await api('report', params);
  const download = await api('download', params);
  assertUsage(report.claude);
  assert.deepEqual(download.claude, report.claude);
  assert.equal(download.codex, null);
  await api('download', { ...params, project: 'kordrun' }, 404);
});

test('reports, downloads and evidence stay scoped to the task and project, including revision and usage data', options, async () => {
  const params = { project: 'kordrun', id: f.ids.kordrun };
  const doc = { path: 'plan/001.md', revision: 1 };
  const report = await api('report', params);
  const download = await api('download', params);
  assert.deepEqual({ ...download, as_of: report.as_of }, report);
  assert.equal(report.project, 'kordrun');
  assert.equal(report.task.audit_id, params.id);
  assert.equal(report.task.state, 'ready');
  assert.equal(report.task.latest_at, at(20));
  assert.equal(report.task.local, null);
  assert.equal(report.timeline[0].ref.revision, 1);
  assert.deepEqual(report.documents.filter(d => d.path === doc.path).map(d => d.revision), [2, 1]);
  assert.equal(report.claude.requests, 1);
  assert.equal(report.claude.total_tokens, 223);
  assert.equal(report.codex.total_tokens, 100);
  assert.equal(report.codex.coordinator_share, 0.6);
  assert.doesNotMatch(JSON.stringify(download), /dayflow|records\.jsonl|baseline|aliases|synthetic kordrun|private-/);
  const dayflow = { project: 'dayflow', id: f.ids.dayflow };
  const second = await api('report', dayflow);
  assert.equal(second.codex, null);
  assert.equal(second.claude.total_tokens, 123);
  for (const op of ['report', 'download', 'evidence']) {
    const extra = op === 'evidence' ? doc : {};
    await api(op, { ...extra, project: 'dayflow', id: params.id }, 404);
    await api(op, { ...extra, id: params.id }, 400);
  }
  assert.equal((await api('evidence', { ...dayflow, ...doc })).text, '<b>synthetic dayflow</b> [redacted]');
  assert.equal((await api('evidence', { ...params, ...doc })).text, '<b>synthetic kordrun</b> [redacted]');
  assert.equal((await api('evidence', { ...params, ...doc, revision: 2 })).text, 'corrected kordrun');
  await api('evidence', { ...params, ...doc, revision: 3 }, 404);
  await api('evidence', { ...params, ...doc, path: 'records/000001.json' }, 404);
  await api('evidence', { ...params, ...doc, path: 'records.jsonl' }, 404);
  await api('evidence', { ...params, ...doc, path: '../records.jsonl' }, 400);
  assert.equal(Object.hasOwn(report.codex, 'ref'), false);
  assert.ok(!JSON.stringify(download).includes(f.snapshotPath));
  await api('evidence', { ...params, ...doc, path: f.snapshotPath }, 404);
  await api('download', { ...params, ...doc, path: f.snapshotPath }, 400);
  const long = { ...params, ...doc, path: 'plan/002.md' };
  const first = await api('evidence', long);
  assert.ok(first.next_after);
  const last = await api('evidence', { ...long, after: first.next_after });
  assert.equal(first.text + last.text, 'x'.repeat(11995) + ' [redacted]\nend');
  assert.equal(last.next_after, null);
});

// Append through the migrator to the same synthetic task while a snapshot is outstanding.
// Each late upload gets a new batch receipt and leaves earlier records immutable.
async function append(project, sequence, type, event, recorded) {
  const { ctx } = f, q = ctx.schema;
  const result = await ctx.query(`WITH batch AS (
    INSERT INTO ${q}.ingestion_batches (id, project_id, task_id, credential_id, machine_id,
      idempotency_key, request_sha256, item_count, result, received_at)
    SELECT gen_random_uuid(), project_id, task_id, credential_id, machine_id,
      encode(sha256(gen_random_uuid()::text::bytea),'hex'), request_sha256, 1, '{}', $6
      FROM ${q}.ingestion_batches WHERE task_id = $1 LIMIT 1 RETURNING id
  )
  INSERT INTO ${q}.records (task_id, sequence, event_type, event, recorded_at, batch_id, source_revision_id)
  SELECT task_id, $2, $3, $4, $5, batch.id, source_revision_id
    FROM ${q}.records CROSS JOIN batch WHERE task_id = $1 AND sequence = 1`,
  [f.ids[project], sequence, type, event, recorded, at(300 + sequence)]);
  assert.equal(result.rowCount, 1);
}

test('fresh snapshots discover new projects and late follow-ups while existing pages remain frozen', options, async () => {
  const first = await activity({ limit: 1 });
  const { ctx } = f;
  await ctx.query(`INSERT INTO ${ctx.schema}.projects(key, repository_slug) VALUES ('delta','synthetic/delta')`);
  const delivery = pr => ({ state: 'ready', pr_url: 'https://github.com/synthetic/kordrun/pull/' + pr });
  await append('kordrun', 3, 'delivery', delivery(18), at(21));
  await append('kordrun', 4, 'delivery', delivery(19), at(22));
  await append('kordrun', 5, 'follow-up', { action: 'start', follow_up_id: 'F001' }, at(23));
  const frozen = await activity({ limit: 1, cursor: first.next_cursor });
  assert.deepEqual(frozen.projects, first.projects);
  assert.equal(frozen.items[0].audit_id, f.ids.kordrun);
  assert.equal(frozen.items[0].state, 'ready');
  assert.equal(frozen.items[0].latest_at, at(20));
  assert.equal(frozen.items[0].last_ingested_at, at(100));
  const fresh = await activity();
  assert.ok(fresh.projects.some(p => p.key === 'delta' && p.repo === 'synthetic/delta'));
  assert.equal((await activity({ project: 'delta' })).total, 0);
  assert.equal(fresh.items[0].audit_id, f.ids.kordrun);
  assert.equal(fresh.items[0].state, 'open');
  assert.equal(fresh.items[0].latest_at, at(23));
  assert.equal(fresh.items[0].last_ingested_at, at(305));
  assert.equal(fresh.items[0].pr_url, delivery(19).pr_url);
  for (const pr of [18, 19]) {
    const filtered = await activity({ project: 'kordrun', pr });
    assert.equal(filtered.total, 1);
    assert.equal(filtered.items[0].pr_url, delivery(pr).pr_url);
  }

  const earlier = '2026-01-01T00:00:24.000001Z', later = '2026-01-01T00:00:24.000002Z';
  await append('dayflow', 3, 'checkpoint', { stage: 'review' }, earlier);
  await append('kordrun', 6, 'follow-up', { action: 'finish', outcome: 'blocked', follow_up_id: 'F001' }, later);
  const latest = await activity({ since: earlier });
  assert.deepEqual(latest.items.map(row => row.project), ['kordrun', 'dayflow']);
  assert.equal(latest.items[0].state, 'blocked');
  assert.equal(latest.items[0].failed, true);
  assert.deepEqual((await activity({ since: earlier, until: later })).items, [latest.items[1]]);
  assert.deepEqual((await activity({ since: later, state: 'failed' })).items, [latest.items[0]]);
});

test('database outage returns a generic 503, including cached pages and report downloads', options, async () => {
  const cursor = (await activity({ limit: 1 })).next_cursor;
  const params = { project: 'dayflow', id: f.ids.dayflow };
  await f.pool.end();
  await activity({}, 503);
  await activity({ limit: 1, cursor }, 503);
  await api('report', params, 503);
  await api('download', params, 503);
  await api('evidence', { ...params, path: 'plan/001.md', revision: 1 }, 503);
});
