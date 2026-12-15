// Bounded replay of PR #16's recorded work items through the new rules (task 2026-12-09-project-skills-agents-testing, plan revision 2
// section 8, acceptance criterion AC11). A STRUCTURAL WHAT-IF, NOT A BENCHMARK: PR #16 ran unconfigured with the old default profiles, so
// tokens, elapsed time and the Sonnet/medium default are outside what this measures. It counts dispatches, identities, command
// executions and recorder decisions; it reads only the committed fixture tests/fixtures/routing-replay (made by capture-routing-replay.mjs).
//
// WHAT THE DIFFERENCES MEAN (review finding M1). The after side forces the lightweight route on every scope, while PR #16's main scope used
// the full route (planner, plan-critic and docs-updater dispatches existed there, and the route refuses them here). Check runs become
// `verify run`, which PR #15 delivered. The before command executions are a re-enactment that the fixture determines (a two-command fake
// check per check-running dispatch, again on an unchanged snapshot), not executions PR #16 measured. So 53 -> 40 dispatches and 14 -> 12
// executions come from the combined rules of PR #15, PR #16 and this task, and are not gains of this task alone. This task's own part is:
// it documents and regression-tests the existing lightweight test-writer refusal (PR #16 already enforced it), routine tests stay with
// the implementer, and a resume reuses the recorded agent and skills (a skill change on resume is refused). HEADER (below) prints this text with the counts.
//
//   Before   DERIVED from the committed fixture, which is the recorded history and needs no re-recording: dispatches, roles, identities,
//            check-running dispatches and repeats are counted from the items. The command executions of the old pattern (the test writer
//            runs the project commands at every check-running dispatch, again on an unchanged snapshot) are real: the commands run in a
//            scratch directory, once per check-running item. Record calls are derived (one call per event, nothing batched).
//   After    A temporary configured repository (version 2 configuration, specialists declared, the fixture skills and agents committed,
//            check commands that are `node fake-check.mjs <id>`), the real runtime CLI and the real recorder under the lightweight route:
//            `runtime routing` chooses agent and skills, dispatch-profile gives new or resume, accepted events are recorded in BATCHES
//            (a result rides with the next dispatch of another worker, scope changes carry the follow-up and route records), each
//            check-running item is one real `verify run` (a repeat on an unchanged snapshot must return already-verified with no command
//            executed), and every item the route forbids (a test writer, a planner, a critic, a docs updater, a second implementer
//            identity, a resume that changes skills) is submitted to the recorder and must be refused with the message and an untouched
//            audit. The route refusals and the batches of resumes and results use the recorder library in process (the rule under test is the
//            recorder's own; one runtime CLI call costs about a second); batches that start a worker, a follow-up or a route and the resume
//            that changes skills go through the runtime CLI because they need the repository checks.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, existsSync, mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { recordTask } from '../tools/workflow/task-record.mjs';
import { repositoryDeps } from '../tools/workflow/routing.mjs';
import { git } from '../tools/workflow/start-task.mjs';
import { executions, FAKE_CHECK, usableShells, onCi } from './bookkeeping-replay-fixtures.mjs';
import { routeConfig, routeProjectFiles, decisionsV2, SHELL } from './verification-v2-fixtures.mjs';
import { writeScratch, parsed } from './verification-fixtures.mjs';
import { pluginProfiles } from './config-fixtures.mjs';
import { routingHarness, STANDARD_SPECIALISTS, lightweightRoute, TASKS_ROOT } from './routing-fixtures.mjs';

const read = name => JSON.parse(readFileSync(new URL('./fixtures/routing-replay/' + name, import.meta.url), 'utf8'));
const WORK = read('work-items.json');
const SOURCE = read('source.json');
const ITEMS = WORK.items;
const SKIP = !usableShells()[SHELL] && !onCi ? `no ${SHELL} shell on this machine; hosted CI fails instead of skipping` : false;
const CHECK_IDS = ['unit', 'lint-check'];
const COMMAND_IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
const ROLE_TAGS = { 'kordrun:implementer': ['compose'], 'kordrun:code-reviewer': ['ui'] };
const LIGHTWEIGHT = new Set(['kordrun:implementer', 'kordrun:code-reviewer']);
const bare = role => role.slice('kordrun:'.length);
const HEADER = [
  'Routing replay: structural what-if (not a benchmark; PR #16 was unconfigured: Sonnet/medium default and token usage are outside its scope)',
  'Reading the counts:',
  '  - the after side forces the lightweight route on every scope; PR #16\'s main scope used the full route',
  '  - check runs become `verify run`, which comes from PR #15',
  '  - the before command executions are a re-enactment that the fixture determines, not executions PR #16 measured',
  '  - so the differences come from the combined rules of PR #15, PR #16 and this task, not from this task alone;',
  '    this task\'s own part: it documents and regression-tests the existing lightweight test-writer refusal (already enforced by PR #16),',
  '    routine tests stay with the implementer, and a resume reuses the recorded agent and skills (a skill change on resume is refused)'
].join('\n');
const REFUSED = /route lightweight: record an escalation to full before dispatching kordrun:/;

// ---------------------------------------------------------------------------------------------------------------
// The fixture itself: derived totals equal the source identity, whatever the numbers are

test('AC11 the committed work items are consistent with their source identity and the check-runner classification', () => {
  assert.equal(WORK.source_task, 'docs/tasks/' + SOURCE.task_id);
  assert.equal(ITEMS.length, SOURCE.dispatch_count, 'the dispatch count is the recorded one, never adjusted');
  const perRole = {};
  for (const item of ITEMS) perRole[item.role] = (perRole[item.role] ?? 0) + 1;
  assert.deepEqual(perRole, SOURCE.per_role);
  assert.equal(SOURCE.records.length, SOURCE.record_count);
  assert.deepEqual(SOURCE.records.map(record => record.sequence), SOURCE.records.map((_, index) => index + 1));
  for (const record of SOURCE.records) assert.match(record.file_sha256, /^[0-9a-f]{64}$/);
  // The source records, whenever they are in this checkout, are what the fixture was taken from (m7): every hash must match its file.
  const sourceDir = new URL('../' + WORK.source_task + '/records/', import.meta.url);
  if (existsSync(sourceDir)) {
    for (const record of SOURCE.records) {
      const name = String(record.sequence).padStart(6, '0') + '.json';
      const text = readFileSync(new URL(name, sourceDir), 'utf8').replaceAll('\r\n', '\n');
      assert.equal(createHash('sha256').update(text, 'utf8').digest('hex'), record.file_sha256, 'record ' + name + ' of the source differs from the fixture');
    }
    assert.equal(readdirSync(sourceDir).filter(name => /^\d{6}\.json$/.test(name)).length, SOURCE.record_count, 'the source holds exactly the recorded records');
  }
  assert.deepEqual(new Set(ITEMS.map(item => item.dispatch_id)).size, ITEMS.length, 'dispatch IDs are unique');
  // The table covers exactly the items it classifies; every other item is classified by its own recorded fields.
  const tabled = ITEMS.filter(item => item.classification === 'table').map(item => item.dispatch_id).sort();
  assert.deepEqual(tabled, Object.keys(WORK.check_runner_table).sort());
  for (const item of ITEMS.filter(entry => entry.classification === 'field')) {
    assert.equal(item.check_runner, item.role === 'kordrun:test-writer' && /^[0-9a-f]{64}$/.test(item.snapshot ?? '') && /verify/.test(item.phase ?? ''), item.dispatch_id);
  }
  assert.equal(ITEMS.filter(item => item.check_runner).length, SOURCE.check_runner_dispatches);
  assert.equal(ITEMS.filter(item => item.repeat_of !== null).length, SOURCE.check_runner_repeats);
  for (const item of ITEMS.filter(entry => entry.repeat_of)) assert.equal(ITEMS.find(entry => entry.dispatch_id === item.repeat_of).snapshot, item.snapshot);
  assert.deepEqual(WORK.source_routes, [], 'PR #16 predates route records');
  assert.equal(WORK.source_workflow, 'feature');
  const scopes = ITEMS.map(item => item.scope);
  assert.deepEqual([...new Set(scopes)], [null, 'F001', 'F002'], 'scopes appear in record order');
});

// ---------------------------------------------------------------------------------------------------------------
// Before: derived from the fixture; the old pattern's command executions run for real in a scratch directory

const sorted = object => Object.fromEntries(Object.entries(object).sort());

function before(t) {
  const perRole = {}, workers = {}, perScope = new Map();
  for (const item of ITEMS) {
    perRole[item.role] = (perRole[item.role] ?? 0) + 1;
    (workers[item.role] ??= new Set()).add(item.worker_id);
    if (item.role === 'kordrun:implementer') (perScope.get(item.scope) ?? perScope.set(item.scope, new Set()).get(item.scope)).add(item.worker_id);
  }
  // The old pattern: the test writer runs the full command set at each check-running dispatch (again on an unchanged snapshot).
  const root = mkdtempSync(join(tmpdir(), 'kordrun-replay-before-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  writeFileSync(join(root, 'fake-check.mjs'), FAKE_CHECK);
  mkdirSync(join(root, '.scratch'), { recursive: true });
  const seen = new Set();
  let repeated = 0;
  for (const item of ITEMS.filter(entry => entry.check_runner)) {
    for (const id of CHECK_IDS) {
      const result = spawnSync(process.execPath, ['fake-check.mjs', id], { cwd: root, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      const key = item.snapshot + ':' + id;
      if (seen.has(key)) repeated += 1;
      seen.add(key);
    }
  }
  const followUpScopes = new Set(ITEMS.map(item => item.scope).filter(scope => scope !== null)).size;
  return {
    basis: 'derived from the committed fixture; command executions run for real in a scratch directory; record calls derived (one per event, nothing batched)',
    worker_dispatches: ITEMS.length, per_role: sorted(perRole),
    distinct_identities: sorted(Object.fromEntries(Object.entries(workers).map(([role, set]) => [role, set.size]))),
    test_writer_dispatches: perRole['kordrun:test-writer'] ?? 0,
    check_running_dispatches: ITEMS.filter(item => item.check_runner).length,
    verify_invocations: 0, command_executions: executions(root).length, repeated_executions: repeated, already_verified: 0,
    recorder_refusals: 0, refused_by: {}, max_implementer_identities_in_one_scope: Math.max(0, ...[...perScope.values()].map(set => set.size)),
    record_calls: ITEMS.length * 2 + followUpScopes * 2
  };
}

// ---------------------------------------------------------------------------------------------------------------
// After: the real runtime, the lightweight route, batches

function project(t, slug) {
  const specialists = STANDARD_SPECIALISTS.slice(0, 2);
  const config = routeConfig({
    commands: Object.fromEntries(COMMAND_IDS.map(id => [id, { argv: ['node', 'fake-check.mjs', id] }])),
    agents: { specialists }
  });
  return routingHarness(t, { config, slug, extra: { ...routeProjectFiles(), 'fake-check.mjs': FAKE_CHECK } });
}

class Replay {
  constructor(h) {
    this.h = h; this.scope = null; this.started = false; this.snapshots = new Set(); this.runs = new Set(); this.scopeImplementers = new Set();
    this.pending = []; this.pendingWorker = null; this.batches = 0; this.viaRuntime = 0; this.events = 0; this.cache = new Map();
    this.c = { dispatches: 0, refusals: 0, verify_invocations: 0, repeated_executions: 0, already_verified: 0 };
    this.perRole = {}; this.identities = {}; this.refusedBy = {}; this.runtime = new Map(); this.maxScopeImplementers = 0;
  }
  /**
   * One record call with a batch of events (the ID is the next ordinal). Batches that start a worker, a follow-up or a route go through the
   * runtime CLI (it adds the repository checks of agents and skills); the batches of resumes and results run the same recorder in process.
   */
  batch(events) {
    this.batches += 1; this.events += events.length;
    const id = 'B' + String(this.batches).padStart(3, '0');
    const label = `batch ${id} (${events.map(event => event.type + (event.dispatch_id ? ' ' + event.dispatch_id : '')).join(', ')})`;
    const { h } = this;
    if (events.some(event => (event.type === 'dispatch' && event.mode === 'new') || event.type === 'follow-up' || event.type === 'route')) {
      this.viaRuntime += 1;
      const result = h.record({ type: 'batch', batch_id: id, events });
      assert.equal(result.status, 0, `${label}: ${result.out}`);
      assert.match(result.out, /"status": ?"recorded"/);
    } else {
      const result = recordTask(h.p.root, h.taskPath, { type: 'batch', batch_id: id, events },
        { tasksRoot: TASKS_ROOT, installedProfiles: pluginProfiles(), workflow: 'feature', repository: repositoryDeps(h.p.root, git) });
      assert.equal(result.batch.status, 'recorded', label);
    }
  }
  flush() {
    if (!this.pending.length) return;
    const events = this.pending; this.pending = []; this.pendingWorker = null;
    this.batch(events);
  }
  /** Scope change: pending results, the previous follow-up's finish, the next start and the route record are one batch. */
  enter(scope) {
    if (this.started && scope === this.scope) return;
    const { h } = this;
    const events = [...this.pending]; this.pending = []; this.pendingWorker = null;
    if (this.started && this.scope !== null) {
      h.put(`follow-ups/${this.scope}/outcomes/001.md`, 'Outcome.\n');
      events.push({ type: 'follow-up', action: 'finish', follow_up_id: this.scope, outcome: 'completed', evidence_path: `follow-ups/${this.scope}/outcomes/001.md` });
    }
    if (scope !== null) {
      h.put(`follow-ups/${scope}/prompts/001.md`, 'Follow-up request.\n');
      events.push({ type: 'follow-up', action: 'start', follow_up_id: scope, session_id: 'replay-session', context_mode: 'continued', prompt_path: `follow-ups/${scope}/prompts/001.md` });
    }
    events.push(lightweightRoute(scope === null ? {} : { scope, evidence_path: `follow-ups/${scope}/prompts/001.md` }));
    this.batch(events);
    this.scope = scope; this.started = true; this.scopeImplementers = new Set(); // the lightweight identity limit applies per route (scope)
  }
  /** Routing and dispatch-profile answers that do not change between items are asked once. */
  routingFor(role, tags) {
    const key = role + ':' + tags.join(',');
    if (!this.cache.has(key)) this.cache.set(key, this.h.routing({ role, tags }).out.agents);
    return this.cache.get(key);
  }
  /**
   * The dispatch-profile answer for the next dispatch. For one scope the answer of a new worker depends only on its role and agent, and the
   * answer of a resume only on the worker, so it is asked once and reused (the recorder recomputes and verifies the evidence on every event).
   */
  decide(target, worker, agentName, known) {
    const key = ['decide', this.scope ?? '-', target, agentName ?? '-', known ? worker : 'new'].join(':');
    if (!this.cache.has(key)) {
      if (known && this.pendingWorker === worker) this.flush(); // the first resume of a worker in a scope needs its previous result recorded
      this.cache.set(key, this.h.dp(target, worker, agentName ? { agent: agentName } : {}).out);
    }
    return this.cache.get(key);
  }
  probe(role) {
    const key = 'probe:' + role;
    if (!this.cache.has(key)) this.cache.set(key, this.h.dp(role, 'W-probe-' + role).out);
    return this.cache.get(key);
  }
  /** The recorder must refuse the dispatch with the route message and leave every byte of the audit as it was. */
  refuse(item, worker, role) {
    const { h } = this;
    const event = h.eventFor(this.probe(role), item.dispatch_id, worker, role);
    const files = h.p.taskFiles(h.taskPath);
    assert.throws(() => recordTask(h.p.root, h.taskPath, event, { tasksRoot: TASKS_ROOT, installedProfiles: pluginProfiles(), workflow: 'feature' }), REFUSED,
      `${item.dispatch_id}: ${role} ${worker} must be refused on the lightweight route`);
    assert.deepEqual(h.p.taskFiles(h.taskPath), files, `${item.dispatch_id}: a refused record leaves the audit untouched`);
    this.c.refusals += 1;
    const category = role === 'implementer' ? 'second implementer identity' : role;
    this.refusedBy[category] = (this.refusedBy[category] ?? 0) + 1;
  }
  /** A dispatch accepted in a batch; its result is queued to ride with the next record. */
  accept(item, worker, role, event, outcome) {
    const { h } = this;
    this.batch([...this.pending, event]); this.pending = [];
    this.c.dispatches += 1;
    this.perRole['kordrun:' + role] = (this.perRole['kordrun:' + role] ?? 0) + 1;
    (this.identities['kordrun:' + role] ??= new Set()).add(worker);
    if (role === 'implementer') { this.scopeImplementers.add(worker); this.maxScopeImplementers = Math.max(this.maxScopeImplementers, this.scopeImplementers.size); }
    const runtime = this.runtime.get(worker) ?? 'rt-' + worker;
    this.runtime.set(worker, runtime);
    h.put(`agents/${event.dispatch_id}-result.md`, 'Result.\n');
    this.pending = [{ type: 'result', dispatch_id: event.dispatch_id, outcome, result_path: `agents/${event.dispatch_id}-result.md`, runtime_id: runtime }];
    this.pendingWorker = worker;
  }
  /** A new content snapshot on first sight: a tracked file changes, so the fingerprint changes. */
  snapshot(item) {
    if (this.snapshots.has(item.snapshot)) return;
    this.snapshots.add(item.snapshot);
    this.h.writeRepo('src/app.kt', `fun main() {} // ${item.snapshot.slice(0, 12)}\n`);
  }
}

function verifyRun(r, item) {
  r.snapshot(item);
  const { h } = r;
  const logged = executions(h.p.root).length;
  const decisions = writeScratch(h.p, 'decisions.json', decisionsV2(['checks']));
  const result = parsed(h.p.run(['verify', 'run', h.taskPath, '--decisions', decisions, '--shell', SHELL]));
  r.c.verify_invocations += 1;
  assert.equal(result.status, 0, `${item.dispatch_id}: ${result.raw}`);
  const ran = executions(h.p.root).slice(logged).map(run => run.id);
  if (item.repeat_of) {
    assert.equal(result.out.status, 'already-verified', `${item.dispatch_id} repeats ${item.repeat_of} on an unchanged snapshot: ${result.raw}`);
    assert.deepEqual(ran, [], 'an already-verified repeat executes no command');
    r.c.already_verified += 1;
  } else {
    assert.equal(result.out.status, 'recorded', `${item.dispatch_id}: ${result.raw}`);
    assert.deepEqual([...ran].sort(), [...CHECK_IDS].sort(), 'the first run of a snapshot executes the selected commands once each');
  }
  for (const id of ran) {
    const key = item.snapshot + ':' + id;
    if (r.runs.has(key)) r.c.repeated_executions += 1;
    r.runs.add(key);
  }
}

function after(t) {
  const r = new Replay(project(t, 'replay-after'));
  const { h } = r;
  let skillsChecked = false;
  for (const item of ITEMS) {
    r.enter(item.scope);
    // Revised protocol (issue #22): verify run refuses while a writer dispatch has no result (writer-dispatch-active), so the pending result of the
    // last writer is recorded (joined) before the check runner's verification. The recorded results are the same ones the old pattern queued; only
    // their batch moves ahead of the verify call. The `before` replay keeps the recorded pattern unchanged.
    if (item.check_runner) { r.flush(); verifyRun(r, item); continue; }
    const role = bare(item.role);
    let worker = item.worker_id, target = role;
    if (!LIGHTWEIGHT.has(item.role) || (role === 'implementer' && r.scopeImplementers.size > 0 && !r.scopeImplementers.has(worker))) {
      r.refuse(item, worker, role);
      // Work that needs a writer goes to the implementer's resume; a planner, critic or docs updater has no lightweight equivalent.
      if (role === 'plan-critic' || role === 'planner' || role === 'docs-updater') continue;
      worker = [...(r.scopeImplementers.size ? r.scopeImplementers : r.identities['kordrun:implementer'] ?? ['W-impl-a'])][0]; target = 'implementer';
    }
    const tags = ROLE_TAGS['kordrun:' + target];
    const routing = r.routingFor(target, tags);
    const known = Boolean(r.identities['kordrun:' + target]?.has(worker));
    const fields = {};
    if (!known) {
      if (routing.selected.source === 'project') {
        fields.agentName = routing.selected.name;
        fields.agent = h.agentField(routing.selected.name, tags);
      } else fields.agent = h.builtinField(target, routing.fallback_reason, tags);
      if (target === 'implementer') fields.skills = [h.skillField('translate')];
    }
    const out = r.decide(target, worker, fields.agentName, known);
    assert.ok(out?.mode, `${item.dispatch_id}: no dispatchable decision ${JSON.stringify(out?.decision ?? out)}`);
    const event = h.eventFor(out, item.dispatch_id, worker, target, { agent: fields.agent, skills: fields.skills });
    r.accept(item, worker, target, event, item.outcome === 'cancelled' ? 'completed' : item.outcome);
    if (target === 'implementer' && !skillsChecked && known === false) {
      // A resume that tries to change the recorded skills is refused by the recorder (runtime path: it needs the repository checks).
      r.flush();
      const resume = r.decide('implementer', worker, undefined, true);
      const event = h.eventFor(resume, 'D900', worker, 'implementer', { skills: [h.skillField('copywriting')] });
      const files = h.p.taskFiles(h.taskPath);
      const changed = h.record(event);
      assert.notEqual(changed.status, 0, changed.out);
      assert.match(changed.out, /skill/i);
      assert.deepEqual(h.p.taskFiles(h.taskPath), files, 'a refused record leaves the audit untouched');
      r.c.refusals += 1;
      r.refusedBy['resume that changes skills'] = (r.refusedBy['resume that changes skills'] ?? 0) + 1;
      skillsChecked = true;
    }
  }
  r.flush();
  return {
    basis: 'real runtime CLI and recorder on a temporary configured repository; accepted events batched; refusals and resume/result batches run the same recorder library in process',
    worker_dispatches: r.c.dispatches, per_role: sorted(r.perRole),
    distinct_identities: sorted(Object.fromEntries(Object.entries(r.identities).map(([role, set]) => [role, set.size]))),
    test_writer_dispatches: r.perRole['kordrun:test-writer'] ?? 0, check_running_dispatches: 0,
    verify_invocations: r.c.verify_invocations, command_executions: executions(h.p.root).length, repeated_executions: r.c.repeated_executions,
    already_verified: r.c.already_verified, recorder_refusals: r.c.refusals, refused_by: r.refusedBy,
    max_implementer_identities_in_one_scope: r.maxScopeImplementers, record_calls: r.batches, record_calls_via_runtime_cli: r.viaRuntime, recorded_events: r.events
  };
}

test('AC11 replay of the PR #16 work items: structural what-if, before and after, by counts', { skip: SKIP }, t => {
  const rows = { before: before(t) };
  rows.after = after(t);
  console.log('\n' + HEADER + '\n' +
    'source: ' + SOURCE.task_id + ', ' + SOURCE.dispatch_count + ' dispatches (' + JSON.stringify(SOURCE.per_scope) + ')\n' + JSON.stringify(rows, null, 2) + '\n');

  // Before: exactly the recorded pattern.
  assert.equal(rows.before.worker_dispatches, SOURCE.dispatch_count);
  assert.deepEqual(rows.before.per_role, sorted(SOURCE.per_role));
  assert.equal(rows.before.test_writer_dispatches, SOURCE.per_role['kordrun:test-writer']);
  assert.equal(rows.before.check_running_dispatches, SOURCE.check_runner_dispatches);
  assert.equal(rows.before.command_executions, SOURCE.check_runner_dispatches * CHECK_IDS.length, 'the old pattern runs the full command set at every check-running dispatch');
  assert.equal(rows.before.repeated_executions, SOURCE.check_runner_repeats * CHECK_IDS.length, 'and again on an unchanged snapshot');

  // After: the lightweight route, with decisions from the runtime.
  assert.equal(rows.after.test_writer_dispatches, 0, 'no test writer in a lightweight feature');
  assert.equal(rows.after.max_implementer_identities_in_one_scope, 1, 'the lightweight identity limit is per route: one implementer identity in every scope');
  assert.ok(rows.after.worker_dispatches < rows.before.worker_dispatches);
  assert.equal(rows.after.verify_invocations, SOURCE.check_runner_dispatches);
  assert.equal(rows.after.already_verified, SOURCE.check_runner_repeats);
  assert.equal(rows.after.repeated_executions, 0, 'no command executes twice on an unchanged fingerprint');
  assert.equal(rows.after.command_executions, (SOURCE.check_runner_dispatches - SOURCE.check_runner_repeats) * CHECK_IDS.length);
  assert.ok(rows.after.command_executions < rows.before.command_executions);
  assert.ok(rows.after.recorder_refusals > 0, 'the new rules refused what they forbid');
  for (const pattern of ['test-writer', 'second implementer identity', 'resume that changes skills']) assert.ok(rows.after.refused_by[pattern] > 0, pattern);
  assert.ok(rows.after.record_calls < rows.before.record_calls, 'batching needs fewer record calls than one per event');
  // Refused items that carry work (test writer, second identity) became resumes of the one implementer identity.
  const carried = rows.before.per_role['kordrun:test-writer'] - SOURCE.check_runner_dispatches + rows.before.per_role['kordrun:implementer'];
  assert.ok(rows.after.per_role['kordrun:implementer'] >= carried, 'the carried work is dispatched to the implementer');
  assert.ok(rows.after.per_role['kordrun:code-reviewer'] > 0, 'the reviewer stays available on the lightweight route');
});
