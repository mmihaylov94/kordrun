// End to end, project A (plan revision 005 sections 7.2 and 10, criteria 18 to 22): a feature task and a follow-up run through the
// runtime commands behind /kordrun:task, /kordrun:follow-up, the test, commit and ci skills, against the real service and PostgreSQL:
// outage and restart, crash windows (b) to (d) with replay, A to B to A, complete retrieval without duplicates, separate model and
// effort columns, unknown tokens NULL and a clean repository. Live slash commands are not run. Without a server the file skips;
// KORDRUN_TEST_PG=require turns skips into failures.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as fixtures from './runtime-fixtures.mjs';
import { centralProject, clockOffset, setupPostgres } from './pg-harness.mjs';

const pg = await setupPostgres();
const skip = pg.skip ? pg.skip : false;
// Fixtures live for the whole file, so their cleanup is registered at file level (a test-level `after` would run after that test).
const cleanups = [];
const owner = { after: fn => { cleanups.push(fn); } };
after(async () => {
  for (const fn of cleanups.splice(0).reverse()) { try { await fn(); } catch { /* best effort */ } }
  if (!pg.skip) await pg.teardown();
});

const sha = bytes => createHash('sha256').update(bytes).digest('hex');
const json = text => { try { return JSON.parse(text); } catch { assert.fail('not JSON: ' + String(text).slice(0, 400)); } };
const SESSION = 'e2e-session-a';
let service, w, other;

/** A dispatch event exactly as the protocol prescribes: mode, runtime_id, reason and profile_evidence copied from dispatch-profile. */
async function dispatchEvent(project, id, worker, role, extra = {}) {
  const run = await project.rt(['dispatch-profile', project.taskPath, '--role', role, '--worker', worker]);
  assert.equal(run.status, 0, 'dispatch-profile ' + role + ': ' + run.out.slice(0, 400));
  const out = json(run.stdout);
  assert.ok(out.mode, 'dispatch-profile gave no dispatchable decision for ' + role);
  project.put('agents/' + id + '-prompt.md', 'Prompt ' + id + '\n');
  return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: out.mode, role: out.agent_type, prompt_path: 'agents/' + id + '-prompt.md',
    ...(out.runtime_id ? { runtime_id: out.runtime_id } : {}), ...(out.profile_evidence ? { profile_evidence: out.profile_evidence } : {}), ...(out.reason ? { reason: out.reason } : {}), ...extra };
}
const result = id => ({ type: 'result', dispatch_id: id, outcome: 'completed', result_path: 'agents/' + id + '-result.md' });
const route = (scope, evidence) => ({ type: 'route', scope, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: evidence, quote: null });
const batch = (id, events) => ({ type: 'batch', batch_id: id, events });
const count = async (sql, params = []) => (await pg.query(sql, params)).rows[0].n;
const S = () => pg.schema;
const syncNow = (extra = {}) => w.rt(['sync', w.taskPath], extra);
const walk = (dir, prefix = '', out = []) => {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, prefix + name + '/', out); else out.push(prefix + name);
  }
  return out;
};
const isTransient = path => /\.(lock|tmp|takeover)$|\.lock\.break$|\.tmp-\d+-[a-z0-9]+$/.test(path);

test('setup: migrate, start the service, create the central project A and its credential', { skip, timeout: 240000 }, async t => {
  assert.equal(pg.migrate().status, 0);
  service = await pg.serve();
  w = await centralProject(owner, pg, service, fixtures, { projectId: 'rt-demo', name: 'Project A' });
  other = await centralProject(owner, pg, service, fixtures, { projectId: 'rt-other', name: 'Project Z' });
  assert.ok(w.token && other.token);
});

test('/kordrun:task: start, bind, hook, record a batch and resume work online and write only under the sync store', { skip, timeout: 240000 }, async () => {
  const started = await w.start('e2e-feature', ['--workflow', 'feature']);
  assert.equal(started.audit.storage, 'central');
  assert.ok(!existsSync(join(w.p.root, started.taskPath)), 'no task directory in the checkout');
  assert.equal((await w.rt(['bind', w.taskPath, '--session', SESSION])).status, 0);
  const hook = await w.rt(['hook'], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: w.p.root, session_id: SESSION, agent_id: 'a1', agent_type: 'kordrun:planner' }) });
  assert.equal(hook.status, 0, hook.out.slice(0, 300));
  w.put('agents/D001-prompt.md', 'Plan the feature.\n');
  w.put('agents/D001-result.md', 'Planned.\n');
  const recorded = await w.record(batch('B001', [route(null, 'prompts/001.md'), await dispatchEvent(w, 'D001', 'W-impl-1', 'implementer'), { type: 'progress', phase: 'plan' }]));
  assert.equal(recorded.status, 0, recorded.out.slice(0, 500));
  assert.equal((await w.rt(['resume', w.taskPath])).status, 0);
  assert.equal((await syncNow()).status, 0);
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  assert.equal(json(verify.stdout).status, 'complete');
  const status = json((await w.rt(['sync', 'status'])).stdout).tasks.find(task => task.task === w.taskPath);
  assert.deepEqual([status.pending_documents, status.pending_requests, status.outbox_batches], [[], 0, 0]);
});

test('outage and restart: commands keep working with the service down, then the same task syncs to a restarted service', { skip, timeout: 300000 }, async () => {
  await service.stop();
  w.put('agents/D002-prompt.md', 'Implement.\n');
  w.put('agents/D002-result.md', 'Implemented.\n');
  w.put('agents/D003-prompt.md', 'Fix.\n');
  w.put('agents/D003-result.md', 'Fixed.\n');
  const first = await w.record(batch('B002', [result('D001')]));
  assert.equal(first.status, 0, first.out.slice(0, 500));
  const offline = await w.record(batch('B003', [await dispatchEvent(w, 'D002', 'W-impl-1', 'implementer'), { type: 'checkpoint', stage: 'implement', next_action: 'Review', open_items: [] }]));
  assert.equal(offline.status, 0, offline.out.slice(0, 500));
  const resumed = await w.rt(['resume', w.taskPath]);
  assert.equal(resumed.status, 0, resumed.out.slice(0, 500));
  const pending = json((await w.rt(['sync', 'status'])).stdout).tasks.find(task => task.task === w.taskPath);
  assert.ok(pending.outbox_batches + pending.pending_documents.length > 0, 'work is waiting for the service');
  assert.equal((await w.rt(['sync', 'verify', w.taskPath])).status, 3, 'verify reports unavailable');
  service = await pg.serve();
  w.setUrl(service.url);
  other.setUrl(service.url);
  assert.equal((await syncNow()).status, 0);
  const verify = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
});

test('crash windows (b), (c) and (d) against the real service lose nothing and duplicate nothing', { skip, timeout: 300000 }, async () => {
  const auditId = w.auditId();
  const revisions = async path => count('SELECT count(*)::int AS n FROM ' + S() + '.document_revisions r JOIN ' + S() + '.documents d ON d.id = r.document_id JOIN ' + S() + '.tasks k ON k.id = d.task_id WHERE k.id = $1 AND d.path = $2', [auditId, path]);
  // (b) crash after the outbox write: nothing reached the service; the rerun sends the stored batch.
  w.put('notes/b.md', 'window b\n');
  assert.equal((await syncNow({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'outbox' } })).status, 75);
  assert.equal(await revisions('notes/b.md'), 0);
  assert.equal((await syncNow()).status, 0);
  assert.equal(await revisions('notes/b.md'), 1);
  // (c) crash after the server committed: the verbatim resend is a replay, not a second revision.
  w.put('notes/c.md', 'window c\n');
  assert.equal((await syncNow({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'send' } })).status, 75);
  assert.equal(await revisions('notes/c.md'), 1, 'the server committed before the crash');
  const batches = await count('SELECT count(*)::int AS n FROM ' + S() + '.ingestion_batches');
  assert.equal((await syncNow()).status, 0);
  assert.equal(await revisions('notes/c.md'), 1, 'the replay added no revision');
  assert.equal(await count('SELECT count(*)::int AS n FROM ' + S() + '.ingestion_batches'), batches, 'the replay added no batch');
  // (d) crash after the acks, before the unlink.
  w.put('notes/d.md', 'window d\n');
  assert.equal((await syncNow({ env: { KORDRUN_TEST_SYNC_EXIT_AFTER: 'ack' } })).status, 75);
  assert.equal((await syncNow()).status, 0);
  assert.equal(await revisions('notes/d.md'), 1);
  assert.equal(json((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
});

test('A to B to A produces three revisions and every one is retrievable', { skip, timeout: 240000 }, async () => {
  const auditId = w.auditId();
  for (const text of ['A\n', 'B\n', 'A\n']) {
    w.put('notes/aba.md', text);
    assert.equal((await syncNow()).status, 0);
  }
  const get = async revision => (await w.api('/tasks/' + auditId + '/documents/notes/aba.md?revision=' + revision)).text;
  assert.deepEqual([await get(1), await get(2), await get(3)], ['A\n', 'B\n', 'A\n']);
  assert.equal((await w.api('/tasks/' + auditId + '/documents/notes/aba.md?revision=4')).status, 404);
});

test('F2: revisions A, B and C written during an outage reach PostgreSQL in order after the service and the client restart', { skip, timeout: 300000 }, async () => {
  const auditId = w.auditId();
  await service.stop();
  const texts = ['revision A\n', 'revision B\n', 'revision C\n'];
  for (const text of texts) {
    w.put('notes/outage-abc.md', text);
    const offline = await w.rt(['sync', w.taskPath]);
    assert.notEqual(offline.status, 0, 'the sync cannot reach the service: ' + offline.out.slice(0, 200));
  }
  assert.equal((await w.rt(['resume', w.taskPath])).status, 0, 'resume works offline');
  service = await pg.serve();
  w.setUrl(service.url);
  other.setUrl(service.url);
  assert.equal((await syncNow()).status, 0);
  assert.equal((await syncNow()).status, 0);
  const revisions = (await pg.query('SELECT r.revision, r.sha256_raw FROM ' + S() + '.document_revisions r JOIN ' + S() + '.documents d ON d.id = r.document_id WHERE d.task_id = $1 AND d.path = $2 ORDER BY r.revision', [auditId, 'notes/outage-abc.md'])).rows;
  assert.deepEqual(revisions.map(row => [Number(row.revision), row.sha256_raw]), texts.map((text, index) => [index + 1, sha(Buffer.from(text))]), 'A, B and C in order');
  for (const [index, text] of texts.entries()) {
    const fetched = await w.api('/tasks/' + auditId + '/documents/notes/outage-abc.md?revision=' + (index + 1));
    assert.equal(fetched.text, text);
    assert.equal(fetched.headers.get('x-kordrun-sha256'), sha(Buffer.from(text)));
  }
  assert.equal((await w.api('/tasks/' + auditId + '/documents/notes/outage-abc.md?revision=4')).status, 404);
  assert.equal(json((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
});

test('telemetry: requests are uploaded once, with model and effort kept in separate columns and unknown tokens NULL', { skip, timeout: 240000 }, async () => {
  const day = new Date().toISOString().slice(0, 10);
  mkdirSync(join(w.projectDir, 'capture'), { recursive: true });
  const events = [
    { kind: 'api_request', session_id: SESSION, timestamp: '2026-01-02T03:04:05Z', agent_type: 'kordrun:planner', configured_model: 'cfg-m', configured_effort: 'cfg-e', requested_model: 'req-m', requested_effort: 'req-e', observed_model: 'obs-m', observed_effort: 'obs-e', input_tokens: 100, output_tokens: 50 },
    { kind: 'api_request', session_id: SESSION, timestamp: '2026-01-02T03:04:06Z', agent_type: 'kordrun:implementer' },
  ];
  appendFileSync(join(w.projectDir, 'capture', day + '.jsonl'), events.map(event => JSON.stringify(event)).join('\n') + '\n');
  const before = await count('SELECT count(*)::int AS n FROM ' + S() + '.requests');
  assert.equal((await syncNow()).status, 0);
  assert.equal(await count('SELECT count(*)::int AS n FROM ' + S() + '.requests') - before, 2);
  const row = (await pg.query('SELECT * FROM ' + S() + '.requests WHERE input_tokens = 100')).rows[0];
  assert.deepEqual([row.configured_model, row.requested_model, row.observed_model], ['cfg-m', 'req-m', 'obs-m']);
  assert.deepEqual([row.configured_effort, row.requested_effort, row.observed_effort], ['cfg-e', 'req-e', 'obs-e']);
  const unknown = (await pg.query("SELECT * FROM " + S() + ".requests WHERE agent_type = 'kordrun:implementer'")).rows[0];
  for (const column of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'observed_model', 'observed_effort']) assert.equal(unknown[column], null, column + ' is NULL when unknown');
  assert.equal((await syncNow()).status, 0);
  assert.equal(await count('SELECT count(*)::int AS n FROM ' + S() + '.requests') - before, 2, 'a second sync sends no request again');
});

test('F3: verify covers requests: incomplete while a request is missing from the service, complete after the sync', { skip, timeout: 240000 }, async () => {
  const auditId = w.auditId();
  const day = new Date().toISOString().slice(0, 10);
  appendFileSync(join(w.projectDir, 'capture', day + '.jsonl'), JSON.stringify({ kind: 'api_request', session_id: SESSION, timestamp: '2026-01-02T03:04:07Z', request_id: 'e2e-verify-1', input_tokens: 3 }) + '\n');
  const before = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(before.status, 1, before.out.slice(0, 400));
  const missing = json(before.stdout);
  assert.equal(missing.status, 'incomplete');
  const countOf = value => { assert.equal(typeof value, 'number', 'requests counts are numbers'); return value; };
  assert.equal(countOf(missing.requests.missing), 1);
  assert.ok(missing.capture_coverage, 'the capture coverage note is present');
  assert.equal((await syncNow()).status, 0);
  const done = await w.rt(['sync', 'verify', w.taskPath]);
  assert.equal(done.status, 0, done.out.slice(0, 400));
  const complete = json(done.stdout);
  assert.equal(complete.status, 'complete');
  assert.equal(countOf(complete.requests.missing), 0);
  assert.equal(countOf(complete.requests.stored), countOf(complete.requests.local));
  const key = createHash('sha256').update('kordrun-request-v1\nrequest:e2e-verify-1', 'utf8').digest('hex');
  const keys = await w.api('/tasks/' + auditId + '/request-keys');
  assert.equal(keys.status, 200);
  assert.ok(keys.body.source_keys.includes(key), 'the service lists the request key');
  assert.equal(await count('SELECT count(*)::int AS n FROM ' + S() + '.requests WHERE source_key = $1', [key]), 1);
});

test('/kordrun:follow-up, the test, commit and ci skills: follow-up rounds, outcomes, report, summary and delivery context', { skip, timeout: 360000 }, async () => {
  w.put('evidence/delivery.md', 'Local work done.\n');
  w.put('outcomes/001.md', 'Everything works.\n');
  w.put('follow-ups/F001/prompt.md', 'Fix the review finding.\n');
  w.put('follow-ups/F001/outcomes/001.md', 'Fixed.\n');
  const first = await w.record(batch('B004', [result('D002'), { type: 'delivery', state: 'local-complete', evidence_path: 'evidence/delivery.md', open_items: [] }, { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' }]));
  assert.equal(first.status, 0, first.out.slice(0, 500));
  const followUp = await w.record(batch('B005', [{ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: SESSION, context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' },
    route('F001', 'follow-ups/F001/prompt.md'), await dispatchEvent(w, 'D003', 'W-fix', 'implementer')]));
  assert.equal(followUp.status, 0, followUp.out.slice(0, 500));
  const closed = await w.record(batch('B006', [result('D003'),
    { type: 'outcome', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/outcomes/001.md' },
    { type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/outcomes/001.md' }]));
  assert.equal(closed.status, 0, closed.out.slice(0, 500));
  const report = await w.rt(['report', w.taskPath]);
  assert.equal(report.status, 0, report.out.slice(0, 500));
  const summary = await w.rt(['summary', w.taskPath, '--write']);
  assert.equal(summary.status, 0, summary.out.slice(0, 500));
  assert.ok(existsSync(join(w.p.root, ...json(summary.stdout).path.split('/'))));
  const delivery = await w.rt(['delivery-context', w.taskPath]);
  assert.ok([0, 1, 3].includes(delivery.status), delivery.out.slice(0, 300));
  { const run = await syncNow(); assert.equal(run.status, 0, run.out.slice(0, 800)); }
  const sync = json((await w.rt(['sync', 'status'])).stdout).tasks.find(task => task.task === w.taskPath);
  assert.deepEqual([sync.pending_documents, sync.pending_requests, sync.outbox_batches], [[], 0, 0]);
});

test('complete retrieval: every local document and record is in the store, byte for byte, with no duplicates', { skip, timeout: 300000 }, async () => {
  { const run = await syncNow(); assert.equal(run.status, 0, run.out.slice(0, 800)); }
  const auditId = w.auditId();
  const local = walk(w.tree).filter(path => !isTransient(path));
  const index = (await w.api('/tasks/' + auditId)).body;
  const central = new Map(index.documents.map(item => [item.path, item]));
  assert.deepEqual([...central.keys()].sort(), [...local].sort(), 'the same set of documents');
  for (const path of local) {
    const bytes = readFileSync(join(w.tree, ...path.split('/')));
    assert.equal(central.get(path).sha256, sha(bytes), path + ' hash');
    const fetched = await w.api('/tasks/' + auditId + '/documents/' + path.split('/').map(encodeURIComponent).join('/'));
    assert.equal(fetched.status, 200, path);
    assert.ok(fetched.bytes.equals(bytes), path + ' bytes are identical');
    assert.equal(fetched.headers.get('x-kordrun-sha256'), sha(bytes));
  }
  const localRecords = local.filter(path => /^records\/\d{6}\.json$/.test(path));
  const records = (await w.api('/tasks/' + auditId + '/records?limit=1000')).body.records;
  assert.deepEqual(records.map(item => item.sequence), localRecords.map(path => Number(path.slice(8, 14))), 'every record, in order, once');
  assert.equal(index.record_count, localRecords.length);
  assert.equal(await count('SELECT count(*)::int AS n FROM ' + S() + '.documents d WHERE d.task_id = $1', [auditId]), local.length, 'one document row per path');
  assert.equal(await count('SELECT count(*)::int AS n FROM (SELECT d.id, r.revision FROM ' + S() + '.document_revisions r JOIN ' + S() + '.documents d ON d.id = r.document_id WHERE d.task_id = $1 GROUP BY d.id, r.revision HAVING count(*) > 1) x', [auditId]), 0, 'no duplicate revision');
  assert.equal(json((await w.rt(['sync', 'verify', w.taskPath])).stdout).status, 'complete');
});

test('the report and the deterministic export hold no secrets or machine settings', { skip, timeout: 120000 }, async () => {
  const auditId = w.auditId();
  const one = await w.api('/tasks/' + auditId + '/export'), two = await w.api('/tasks/' + auditId + '/export');
  assert.equal(one.text, two.text);
  const report = await w.api('/tasks/' + auditId + '/report');
  assert.equal(report.status, 200);
  for (const secret of [w.token, w.token.split('.')[2], pg.database.host, pg.database.migrator_password_file, pg.database.app_password_file, w.syncDir, w.p.root]) {
    assert.ok(!one.text.includes(secret) && !report.text.includes(secret), 'a secret or path is in the export or report');
  }
  one.text.trim().split('\n').forEach(line => json(line));
});

test('clean repository: only the summary is left in the checkout; no .kordrun or .dayflow; no uploaded document is copied', { skip, timeout: 120000 }, async () => {
  const lines = w.gitStatus();
  assert.deepEqual(lines.filter(line => !/^\?\? work\/audit\/[^/]+\.md$/.test(line)), [], 'only summary files appear: ' + lines.join(' | '));
  assert.equal(existsSync(join(w.p.root, '.kordrun')) || existsSync(join(w.p.root, '.dayflow')), false);
  assert.equal(existsSync(join(w.p.root, w.taskPath)), false);
  const scan = walk(w.p.root).filter(path => !path.startsWith('.git/'));
  const hashes = new Set(walk(w.tree).filter(path => !isTransient(path)).map(path => sha(readFileSync(join(w.tree, ...path.split('/'))))));
  for (const path of scan.filter(item => !/^work\/audit\/[^/]+\.md$/.test(item) && item !== 'kordrun.config.json' && item !== 'README.md' && item !== '.gitignore')) {
    assert.ok(!hashes.has(sha(readFileSync(join(w.p.root, ...path.split('/'))))), path + ' is a copy of an uploaded document');
  }
});

test('other projects stay invisible: project Z\'s credential cannot read project A\'s task', { skip, timeout: 120000 }, async () => {
  const auditId = w.auditId();
  const foreign = await w.api('/tasks/' + auditId, { token: other.token, project: 'rt-other' });
  assert.equal(foreign.status, 404);
  const mismatch = await w.api('/tasks/' + auditId, { token: other.token, project: 'rt-demo' });
  assert.equal(mismatch.status, 403);
});

test('F4: two tasks with the same slug on different dates both start and sync through the runtime and are retrievable by audit ID', { skip, timeout: 300000 }, async t => {
  const same = await centralProject(owner, pg, service, fixtures, { projectId: 'rt-slug', name: 'Slug project' });
  const first = await same.start('e2e-same-slug', ['--workflow', 'feature'], { env: clockOffset(-2) });
  const firstPath = same.taskPath, firstId = same.taskId;
  assert.equal((await same.rt(['sync', firstPath])).status, 0);
  const firstAudit = same.auditId();
  const second = await same.start('e2e-same-slug', ['--workflow', 'feature']);
  const secondId = same.taskId;
  assert.notEqual(secondId, firstId, 'the dates differ, so the task IDs differ: ' + firstId + ' ' + secondId);
  assert.ok(firstId.endsWith('-e2e-same-slug') && secondId.endsWith('-e2e-same-slug'));
  assert.equal((await same.rt(['sync', same.taskPath])).status, 0);
  const secondAudit = same.auditId();
  assert.notEqual(firstAudit, secondAudit);
  for (const [audit, id] of [[firstAudit, firstId], [secondAudit, secondId]]) {
    const task = await same.api('/tasks/' + audit);
    assert.equal(task.status, 200, id);
    const documents = await same.api('/tasks/' + audit + '/documents');
    assert.ok(documents.body.documents.some(doc => doc.path.endsWith('task.json')), id + ' has its task.json');
  }
  const lookup = await same.api('/tasks?slug=e2e-same-slug');
  assert.equal(lookup.status, 200);
  assert.deepEqual(lookup.body.tasks.map(task => task.audit_id), [firstAudit, secondAudit], 'a slug lookup returns both, oldest first');
  assert.equal(json((await same.rt(['sync', 'verify', same.taskPath])).stdout).status, 'complete');
  assert.ok(first.audit && second.audit);
});
