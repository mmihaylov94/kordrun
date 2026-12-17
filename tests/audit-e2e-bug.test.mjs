// End to end, project B (plan revision 005 sections 7.2 and 10, criteria 18, 19, 22 and 26): a bug task (route, bug-investigator,
// test-writer and implementer dispatches) in a second project against the real service, cross-project denial with a minimal
// project A, hook capture with and without a user collector store, offline resume, and clean repositories. Live slash commands are
// not run. Without a server the file skips; KORDRUN_TEST_PG=require turns skips into failures.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as fixtures from './runtime-fixtures.mjs';
import { centralProject, setupPostgres } from './pg-harness.mjs';

const pg = await setupPostgres();
const skip = pg.skip ? pg.skip : false;
// Fixtures live for the whole file, so their cleanup is registered at file level (a test-level `after` would run after that test).
const cleanups = [];
const owner = { after: fn => { cleanups.push(fn); } };
after(async () => {
  for (const fn of cleanups.splice(0).reverse()) { try { await fn(); } catch { /* best effort */ } }
  if (!pg.skip) await pg.teardown();
});

const json = text => { try { return JSON.parse(text); } catch { assert.fail('not JSON: ' + String(text).slice(0, 400)); } };
let service, bug, minimal, collectorHome;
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
const batch = (id, events) => ({ type: 'batch', batch_id: id, events });
const hookPayload = (project, session) => JSON.stringify({ hook_event_name: 'SubagentStart', cwd: project.p.root, session_id: session, agent_id: 'agent-' + session, agent_type: 'kordrun:bug-investigator' });
const captureLines = project => {
  const dir = join(project.projectDir, 'capture');
  return existsSync(dir) ? readdirSync(dir).filter(name => name.endsWith('.jsonl')).flatMap(name => readFileSync(join(dir, name), 'utf8').split('\n').filter(Boolean).map(json)) : [];
};

test('setup: migrate, start the service, create project B (bug workflow), a minimal project A and a user collector store', { skip, timeout: 240000 }, async t => {
  assert.equal(pg.migrate().status, 0);
  service = await pg.serve();
  collectorHome = mkdtempSync(join(tmpdir(), 'kordrun-e2e-collector-'));
  owner.after(() => rmSync(collectorHome, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }));
  // The store exists only for the project that registers it; the first project below runs without one.
  bug = await centralProject(owner, pg, service, fixtures, { projectId: 'rt-bug', name: 'Project B' });
  minimal = await centralProject(owner, pg, service, fixtures, { projectId: 'rt-demo', name: 'Project A' });
  assert.ok(bug.token && minimal.token);
});

test('/kordrun:bug: start, bind, route and the three dispatches reach the store; resume works in a new process', { skip, timeout: 300000 }, async () => {
  const started = await bug.start('e2e-bug', ['--workflow', 'bug']);
  assert.match(started.taskPath, /e2e-bug$/);
  assert.match(bug.p.git('branch', '--show-current'), /^fix\//, 'the bug branch prefix applies');
  assert.equal(started.audit.storage, 'central');
  assert.equal((await bug.rt(['bind', bug.taskPath, '--session', 'bug-session'])).status, 0);
  for (const id of ['D001', 'D002', 'D003']) bug.put('agents/' + id + '-result.md', 'Result ' + id + '\n');
  const events = [{ type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null },
    await dispatchEvent(bug, 'D001', 'W-bug', 'bug-investigator'), await dispatchEvent(bug, 'D002', 'W-test', 'test-writer'), await dispatchEvent(bug, 'D003', 'W-impl', 'implementer')];
  const recorded = await bug.record(batch('B001', events));
  assert.equal(recorded.status, 0, recorded.out.slice(0, 500));
  const results = await bug.record(batch('B002', [result('D001'), result('D002'), result('D003'), { type: 'checkpoint', stage: 'implement', next_action: 'Verify', open_items: [] }]));
  assert.equal(results.status, 0, results.out.slice(0, 500));
  const resumed = await bug.rt(['resume', bug.taskPath]);
  assert.equal(resumed.status, 0, resumed.out.slice(0, 500));
  const synced = await bug.rt(['sync', bug.taskPath]);
  assert.equal(synced.status, 0, synced.out.slice(0, 800));
  const verify = await bug.rt(['sync', 'verify', bug.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  const index = (await bug.api('/tasks/' + bug.auditId())).body;
  assert.equal(index.task.workflow, 'bug');
  assert.equal(index.record_count, readdirSync(join(bug.tree, 'records')).filter(name => /^\d{6}\.json$/.test(name)).length);
  const dispatches = (await pg.query('SELECT count(*)::int AS n FROM ' + pg.schema + '.dispatches')).rows[0].n;
  assert.ok(dispatches >= 3, 'the three dispatches are derived: ' + dispatches);
});

test('hook capture without a user collector store appends to capture/ in the sync store, never to the checkout', { skip, timeout: 120000 }, async () => {
  const before = captureLines(bug).length;
  const hook = await bug.rt(['hook'], { input: hookPayload(bug, 'bug-session') });
  assert.equal(hook.status, 0, hook.out.slice(0, 300));
  const lines = captureLines(bug);
  assert.equal(lines.length, before + 1, 'one captured event');
  assert.equal(lines.at(-1).session_id, 'bug-session');
  assert.ok(!JSON.stringify(lines.at(-1)).includes(bug.p.root), 'no checkout path in the event');
  assert.equal(existsSync(join(bug.p.root, '.kordrun')) || existsSync(join(bug.p.root, '.dayflow')), false);
});

test('hook capture with a user collector store delivers to that store instead of capture/', { skip, timeout: 240000 }, async () => {
  const storeModule = await import('../tools/workflow/audit-store.mjs');
  const store = storeModule.openStore(collectorHome, { create: true });
  store.close?.();
  const env = { KORDRUN_AUDIT_HOME: collectorHome };
  const second = await minimal.start('e2e-collector');
  assert.ok(second.taskPath);
  assert.equal((await minimal.rt(['bind', minimal.taskPath, '--session', 'collector-session'], { env })).status, 0);
  const before = captureLines(minimal).length;
  const hook = await minimal.rt(['hook'], { env, input: hookPayload(minimal, 'collector-session') });
  assert.equal(hook.status, 0, hook.out.slice(0, 300));
  const reopened = storeModule.openStore(collectorHome, { create: false });
  try {
    const events = reopened.readSessionEvents('collector-session');
    assert.ok(events.length >= 1, 'the event is in the user collector store');
  } finally { reopened.close?.(); }
  assert.equal(captureLines(minimal).length, before, 'nothing was appended to capture/');
  assert.equal(minimal.gitStatus().length, 0, 'the checkout is clean');
});

test('cross-project denial: each credential sees only its own project, on every retrieval route', { skip, timeout: 120000 }, async () => {
  const auditId = bug.auditId();
  const tail = ['', '/records', '/documents', '/documents/prompts/001.md', '/report', '/export'];
  for (const suffix of tail) {
    const own = await bug.api('/tasks/' + auditId + suffix);
    assert.equal(own.status, 200, 'own project ' + suffix + ' -> ' + own.status);
    const foreign = await minimal.api('/tasks/' + auditId + suffix, { token: minimal.token, project: 'rt-demo' });
    assert.equal(foreign.status, 404, 'project A cannot see project B\'s task ' + suffix);
    const mismatch = await minimal.api('/tasks/' + auditId + suffix, { token: minimal.token, project: 'rt-bug' });
    assert.equal(mismatch.status, 403, 'project A\'s credential on project B\'s URL ' + suffix);
  }
  const list = await minimal.api('/tasks?slug=e2e-bug', { token: minimal.token, project: 'rt-demo' });
  assert.deepEqual(list.body, { tasks: [] });
  assert.equal(await (async () => (await pg.query('SELECT count(*)::int AS n FROM ' + pg.schema + '.tasks')).rows[0].n)() >= 2, true);
});

test('offline resume: with the service down the bug task resumes from the local store and its work waits for the restart', { skip, timeout: 300000 }, async () => {
  await service.stop();
  bug.put('notes/late.md', 'written while the service is down\n');
  const resumed = await bug.rt(['resume', bug.taskPath]);
  assert.equal(resumed.status, 0, resumed.out.slice(0, 500));
  assert.equal((await bug.record({ type: 'progress', phase: 'verify' })).status, 0);
  const status = json((await bug.rt(['sync', 'status'])).stdout).tasks.find(task => task.task === bug.taskPath);
  assert.ok(status.pending_documents.includes('notes/late.md'));
  service = await pg.serve();
  bug.setUrl(service.url);
  minimal.setUrl(service.url);
  assert.equal((await bug.rt(['sync', bug.taskPath])).status, 0);
  assert.equal(json((await bug.rt(['sync', 'verify', bug.taskPath])).stdout).status, 'complete');
  const fetched = await bug.api('/tasks/' + bug.auditId() + '/documents/notes/late.md');
  assert.equal(fetched.text, 'written while the service is down\n');
});

test('sync resilience (AC15): A to B to A survives a crash at send, ack and journal-released on the real service: three revisions, no duplicate row, request keys unchanged', { skip, timeout: 300000 }, async () => {
  const count = async sql => (await pg.query(sql)).rows[0].n;
  const revisionsSql = "SELECT count(*)::int AS n FROM " + pg.schema + ".document_revisions";
  const requestsSql = "SELECT count(*)::int AS n FROM " + pg.schema + ".requests";
  const baseline = await bug.rt(['sync', bug.taskPath]);
  assert.equal(baseline.status, 0, baseline.out.slice(0, 800));
  const [revisionsBefore, requestsBefore] = [await count(revisionsSql), await count(requestsSql)];
  const path = 'notes/sync-resilience.md';
  const crashes = [['A\n', 'send'], ['B\n', 'ack'], ['A\n', 'journal-released']];
  for (const [text, point] of crashes) {
    bug.put(path, text);
    const crashed = await bug.rt(['sync', bug.taskPath], { env: { KORDRUN_TEST_SYNC_EXIT_AFTER: point } });
    assert.equal(crashed.status, 75, 'crash at ' + point + ': ' + crashed.out.slice(0, 800));
    const recovered = await bug.rt(['sync', bug.taskPath]);
    assert.equal(recovered.status, 0, 'recovery after ' + point + ': ' + recovered.out.slice(0, 1200));
    assert.equal(JSON.parse(recovered.stdout).status, 'synced');
  }
  const rows = (await pg.query("SELECT r.revision, encode(r.content, 'escape') AS text FROM " + pg.schema + ".document_revisions r JOIN " + pg.schema + ".documents d ON d.id = r.document_id WHERE d.path = $1 ORDER BY r.revision", [path])).rows;
  assert.deepEqual(rows.map(row => row.text), ['A\n', 'B\n', 'A\n'], 'three revisions in order, none duplicated by the resends');
  assert.equal(await count(revisionsSql) - revisionsBefore, 3, 'no other revision row appeared');
  assert.equal(await count(requestsSql), requestsBefore, 'request keys are unchanged');
  const verify = await bug.rt(['sync', 'verify', bug.taskPath]);
  assert.equal(verify.status, 0, verify.out.slice(0, 400));
  assert.equal(JSON.parse(verify.stdout).status, 'complete');
});

test('clean repositories: nothing but summaries in either checkout, and no task directory, .kordrun or .dayflow', { skip, timeout: 120000 }, async () => {
  for (const project of [bug, minimal]) {
    const lines = project.gitStatus();
    assert.deepEqual(lines.filter(line => !/^\?\? work\/audit\/[^/]+\.md$/.test(line)), [], lines.join(' | '));
    assert.equal(existsSync(join(project.p.root, '.kordrun')) || existsSync(join(project.p.root, '.dayflow')), false);
    assert.equal(existsSync(join(project.p.root, 'work', 'audit', project.taskId)), false);
  }
});

test('no secret or setting reaches the export or the service output', { skip, timeout: 120000 }, async () => {
  const exported = await bug.api('/tasks/' + bug.auditId() + '/export');
  const logs = service.logs();
  for (const value of [bug.token, bug.token.split('.')[2], minimal.token.split('.')[2], pg.database.host, pg.database.migrator_password_file, pg.database.app_password_file, bug.syncDir]) {
    assert.ok(!exported.text.includes(value), 'the export holds a secret or path');
    assert.ok(!(logs.stdout + logs.stderr).includes(value), 'the service output holds a secret or path');
  }
});
