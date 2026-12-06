// Configuration-aware agent profiles: recorder enforcement, legacy compatibility and the generated views
// (task 2026-12-06-configuration-aware-agent-profiles, plan 006 section 2.4 and delta 008 "where each check runs").
//
// Every test here is a FIXTURE test: isolated temporary repositories, relocated copies of the built plugin artifact
// whose agents/<role>.md files are edited to simulate installed definitions, no real Claude session, no service, no
// credentials and no network. They prove what the recorder accepts, rejects and renders from those fixtures only.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { buildPlugin, installPlugin } from '../scripts/plugin-package.mjs';
import { recordTask, readTaskRecords, workerState } from '../tools/workflow/task-record.mjs';
import { REPO, pluginProfiles, tempDir } from './config-fixtures.mjs';
import { createProject, defaultConfig, mergeConfig } from './runtime-fixtures.mjs';

const INSTALLED = pluginProfiles();
const FULL_ID = 'claude-opus-4-1-20250805';
const TASKS_ROOT = 'work/audit';
const PROFILE_CONFIG = mergeConfig(defaultConfig(), { agents: { profiles: {
  planner: { model: 'sonnet', effort: 'low' },
  'plan-critic': { max_turns: 30 }
} } });

// ---------------------------------------------------------------------------------------------------------------
// Harness (same shape as tests/dispatch-profile.test.mjs; a fixture helper shared by both files would remove the copy)

// One built artifact per file; created lazily, removed after the whole file (module-level hook, not a per-test one).
const artifactDir = tempDir({ after }, 'kordrun-runtime-');
let sharedArtifact = null;
function artifactSource() {
  sharedArtifact ??= installPlugin(buildPlugin({ output: join(artifactDir, 'artifact') }).destination, join(artifactDir, 'home')).target;
  return sharedArtifact;
}
function editDefinition(copy, role, patch) {
  const file = join(copy, 'agents', role + '.md');
  let source = readFileSync(file, 'utf8');
  for (const [key, value] of Object.entries(patch)) {
    const pattern = new RegExp('^' + key + ':.*(?:\\r?\\n)', 'm');
    assert.match(source, pattern, `${role}.md has a ${key} line`);
    source = source.replace(pattern, value === null ? '' : key + ': ' + value + '\n');
  }
  writeFileSync(file, source);
}
function harness(t, { config = PROFILE_CONFIG, bootstrap = false } = {}) {
  const p = bootstrap ? createProject(t, { config: null, remoteName: 'origin' }) : createProject(t, { config });
  const copy = join(p.dir, 'elsewhere', 'kordrun');
  mkdirSync(dirname(copy), { recursive: true });
  cpSync(artifactSource(), copy, { recursive: true });
  const runtime = join(copy, 'tools/workflow/plugin-runtime.mjs');
  const h = {
    p, copy, runtime, taskPath: null,
    run: (args, options) => p.run(args, { runtime, ...options }),
    ok(args, options) {
      const result = h.run(args, options);
      assert.equal(result.status, 0, `runtime ${args.join(' ')} failed:\n${result.out}`);
      return result;
    },
    start(slug = 'profiles') { h.taskPath = JSON.parse(h.ok(['start', slug, '--prompt-file', p.prompt]).stdout).taskPath; return h.taskPath; },
    resume: () => JSON.parse(h.ok(['resume', h.taskPath]).stdout),
    edit: (role, patch) => editDefinition(copy, role, patch),
    dp(role, worker, options) {
      const result = h.run(['dispatch-profile', h.taskPath, '--role', role, '--worker', worker], options);
      let out = null;
      try { out = JSON.parse(result.stdout); } catch { /* not JSON */ }
      return { ...result, out, raw: result.out };
    },
    record(event, { adopt = false } = {}) {
      p.write('.scratch/event.json', JSON.stringify(event));
      return h.run(['record', h.taskPath, '--input', '.scratch/event.json', ...(adopt ? ['--adopt-legacy'] : [])]);
    },
    /** The dispatch event exactly as the protocol prescribes (prompt file written, nothing recorded). */
    eventFor(out, id, worker, extra = {}) {
      p.write(`${h.taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
      return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: out.mode, role: out.agent_type, prompt_path: `agents/${id}-prompt.md`,
        ...(out.runtime_id ? { runtime_id: out.runtime_id } : {}), ...(out.profile_evidence ? { profile_evidence: out.profile_evidence } : {}),
        ...(out.reason ? { reason: out.reason } : {}), ...extra };
    },
    dispatch(id, worker, role, { out, adopt = false, extra = {} } = {}) {
      out ??= h.dp(role, worker).out;
      assert.ok(out && out.mode, `no dispatchable decision: ${out?.decision}`);
      const event = h.eventFor(out, id, worker, extra);
      const result = h.record(event, { adopt });
      assert.equal(result.status, 0, `record ${id} failed:\n${result.out}`);
      return event;
    },
    finish(id, runtimeId, outcome = 'completed') {
      p.write(`${h.taskPath}/agents/${id}-result.md`, 'Result.\n');
      const result = h.record({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...(runtimeId ? { runtime_id: runtimeId } : {}) });
      assert.equal(result.status, 0, `result ${id} failed:\n${result.out}`);
    },
    /** Rejected means: non-zero exit, the message matches, and not one byte below the task directory changed. */
    reject(event, pattern, options) {
      const before = p.taskFiles(h.taskPath);
      const result = h.record(event, options);
      assert.notEqual(result.status, 0, `record unexpectedly succeeded:\n${result.out}`);
      assert.match(result.out, pattern);
      assert.deepEqual(p.taskFiles(h.taskPath), before, 'a rejected dispatch leaves the audit untouched');
      return result;
    },
    read: rel => readFileSync(join(p.root, h.taskPath, ...rel.split('/')), 'utf8')
  };
  return h;
}
const lfHash = bytes => createHash('sha256').update(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');

/**
 * An immutable pre-upgrade record pair written to disk directly (the recorder no longer accepts a configured kordrun
 * dispatch without profile_evidence): a dispatch with the old coordinator-reported `profile`, and its result.
 */
function writeLegacyDispatch(h, id, worker, role, runtimeId, profile = { model: 'opus', effort: 'high' }) {
  const { p, taskPath } = h;
  const folder = join(p.root, taskPath);
  const existing = p.records(taskPath).length;
  const put = (sequence, event, path) => writeFileSync(join(folder, 'records', String(sequence).padStart(6, '0') + '.json'), JSON.stringify({
    schema_version: 1, sequence, recorded_at: new Date(Date.UTC(2026, 11, 6, 12, sequence)).toISOString(), event,
    evidence: { path, algorithm: 'sha256-utf8-lf-v1', sha256: lfHash(readFileSync(join(folder, path))) } }, null, 2) + '\n');
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
  p.write(`${taskPath}/agents/${id}-result.md`, 'Result.\n');
  put(existing + 1, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, runtime_id: null, profile, phase: null, group: null,
    dependencies: [], ownership: [], snapshot: null, prompt_path: `agents/${id}-prompt.md`, reason: null }, `agents/${id}-prompt.md`);
  put(existing + 2, { type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, runtime_id: runtimeId }, `agents/${id}-result.md`);
}
const dispatchRecords = (p, taskPath) => p.records(taskPath).filter(record => record.event.type === 'dispatch').map(record => record.event);

// ---------------------------------------------------------------------------------------------------------------
// Acceptance: what a configured task stores

test('REC (fixture) a runtime-computed dispatch is stored verbatim; the stored shape keeps requested, in_effect and the config record', t => {
  const h = harness(t);
  const taskPath = h.start();
  const fresh = h.dp('planner', 'W-plan').out;
  h.dispatch('D001', 'W-plan', 'planner', { out: fresh });
  h.finish('D001', 'agent-plan-1');
  const resume = h.dp('planner', 'W-plan').out;
  h.dispatch('D002', 'W-plan', 'planner', { out: resume });
  const [first, second] = dispatchRecords(h.p, taskPath);
  assert.deepEqual(first.profile_evidence, fresh.profile_evidence);
  assert.equal(first.profile, null, 'the legacy profile key stays null next to profile_evidence');
  assert.deepEqual(first.profile_evidence.requested, { model: { value: 'sonnet', via: 'parameter' }, effort: { value: 'low', via: 'parameter' }, max_turns: { value: 30, via: 'definition' } });
  assert.equal(second.mode, 'resume');
  assert.equal(second.runtime_id, 'agent-plan-1');
  assert.equal(second.profile_evidence.requested, null);
  assert.equal(second.profile_evidence.in_effect_from, 'D001');
  assert.deepEqual(second.profile_evidence.in_effect, first.profile_evidence.requested);
});

test('REC (fixture) a dispatch keeps its original config_record after a later resolution, and the task still verifies and renders', t => {
  const h = harness(t);
  const taskPath = h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { project: { name: 'Renamed' } }));
  assert.equal(h.resume().configuration.status, 'appended');
  assert.equal(dispatchRecords(h.p, taskPath)[0].profile_evidence.config_record, 1, 'the stored dispatch is not rewritten');
  h.ok(['record', taskPath, '--render']);
  readTaskRecords(h.p.root, taskPath, { tasksRoot: TASKS_ROOT });
  const resume = h.dp('planner', 'W-plan').out;
  assert.equal(resume.decision, 'resume');
  const latest = h.p.configRecords(taskPath).at(-1).sequence;
  assert.equal(resume.profile_evidence.config_record, latest, 'the new dispatch names the latest resolution');
  h.dispatch('D002', 'W-plan', 'planner', { out: resume });
  assert.deepEqual(dispatchRecords(h.p, taskPath).map(event => event.profile_evidence.config_record), [1, latest]);
  assert.match(h.read('agents/execution.md'), new RegExp('config r' + latest));
});

// ---------------------------------------------------------------------------------------------------------------
// Recorder rejections (new event only)

test('REC (fixture) the recorder rejects a blocked role, a stale config_record, a mismatched fragment and a mode mismatch', async t => {
  await t.test('a role blocked by its profile', sub => {
    const h = harness(sub);
    h.start();
    const out = h.dp('planner', 'W-plan').out;
    const event = h.eventFor(out, 'D001', 'W-plan');
    h.edit('planner', { maxTurns: '31' });
    assert.equal(h.dp('planner', 'W-plan').status, 1);
    h.reject(event, /blocked/i);
  });
  await t.test('installed definitions that changed between dispatch-profile and record', sub => {
    const h = harness(sub);
    h.start();
    const event = h.eventFor(h.dp('planner', 'W-plan').out, 'D001', 'W-plan');
    h.edit('planner', { maxTurns: '25' });
    h.reject(event, /profile_evidence/);
  });
  await t.test('a fragment naming an older configuration record than the latest', sub => {
    const h = harness(sub);
    h.start();
    const event = h.eventFor(h.dp('planner', 'W-plan').out, 'D001', 'W-plan');
    h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { project: { name: 'Renamed' } }));
    h.resume();
    h.reject(event, /profile_evidence|config/i);
    const rerun = h.dp('planner', 'W-plan').out;
    assert.equal(rerun.profile_evidence.config_record, 2);
    h.dispatch('D001', 'W-plan', 'planner', { out: rerun });
  });
  await t.test('a fragment that differs from the recomputation, or is malformed', sub => {
    const h = harness(sub);
    h.start();
    const out = h.dp('planner', 'W-plan').out;
    const mutate = change => { const evidence = structuredClone(out.profile_evidence); change(evidence); return h.eventFor({ ...out, profile_evidence: evidence }, 'D001', 'W-plan'); };
    h.reject(mutate(e => { e.effective.effort = 'max'; }), /differs|profile_evidence/);
    h.reject(mutate(e => { e.requested.effort.value = 'max'; }), /differs|profile_evidence/);
    h.reject(mutate(e => { e.requested.model.via = 'definition'; }), /differs|profile_evidence/);
    h.reject(mutate(e => { e.warnings.push({ code: 'max_turns.installed-lower', configured: 30, in_effect: 20 }); }), /profile_evidence/);
    h.reject(mutate(e => { e.configured.model = 'opus'; }), /differs|profile_evidence/);
    h.reject(mutate(e => { e.installed.max_turns = 80; }), /differs|profile_evidence/);
    h.reject(mutate(e => { e.extra = true; }), /Invalid audit record fields|profile_evidence/);
    h.reject(mutate(e => { e.role = 'implementer'; }), /profile_evidence/);
    h.reject(mutate(e => { e.requested.model.value = 'a'.repeat(300); }), /profile_evidence/);
    h.dispatch('D001', 'W-plan', 'planner', { out });
  });
  await t.test('a mode that does not match the runtime decision', sub => {
    const h = harness(sub);
    h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { agents: { profiles: { planner: { effort: 'xhigh' } } } }));
    h.resume();
    const required = h.dp('planner', 'W-plan').out;
    assert.equal(required.decision, 'replacement-required');
    const anchor = dispatchRecords(h.p, h.taskPath)[0].profile_evidence;
    // A resume shaped to pass the structural checks, but a resume cannot change the effort.
    const sneaky = { ...structuredClone(required.profile_evidence), requested: null, in_effect_from: 'D001', in_effect: structuredClone(anchor.requested), profile_change: null };
    h.reject(h.eventFor({ ...required, mode: 'resume', runtime_id: 'agent-plan-1', profile_evidence: sneaky, reason: null }, 'D002', 'W-plan'), /does not match|decision|replacement/i);
    // The replacement with the fresh fragment is accepted.
    h.dispatch('D002', 'W-plan', 'planner', { out: required });
  });
});

test('REC (fixture) a replacement made for another reason is accepted with the fresh fragment; a resume fragment is not accepted as a replacement', t => {
  const h = harness(t);
  const taskPath = h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  const resume = h.dp('planner', 'W-plan').out;
  assert.equal(resume.decision, 'resume');
  h.reject(h.eventFor({ ...resume, mode: 'replacement', runtime_id: null, reason: 'context window exhausted' }, 'D002', 'W-plan'), /profile_evidence|replacement/i);
  const event = h.eventFor({ ...resume, mode: 'replacement', runtime_id: null, reason: 'context window exhausted', profile_evidence: resume.fresh_profile_evidence }, 'D002', 'W-plan');
  assert.equal(h.record(event).status, 0);
  const stored = dispatchRecords(h.p, taskPath)[1];
  assert.deepEqual([stored.mode, stored.reason, stored.runtime_id, stored.profile_evidence.in_effect_from, stored.profile_evidence.profile_change], ['replacement', 'context window exhausted', null, null, null]);
});

test('REC (fixture) profile and profile_evidence together, and evidence on unconfigured tasks or non-kordrun roles, are rejected', async t => {
  await t.test('profile together with profile_evidence', sub => {
    const h = harness(sub);
    h.start();
    const out = h.dp('planner', 'W-plan').out;
    h.reject(h.eventFor(out, 'D001', 'W-plan', { profile: { model: 'opus', effort: 'high' } }), /mutually exclusive/);
  });
  await t.test('a non-kordrun role in a configured task', sub => {
    const h = harness(sub);
    h.start();
    const out = h.dp('planner', 'W-plan').out;
    h.reject(h.eventFor({ ...out, agent_type: 'reviewer-x' }, 'D001', 'W-review'), /kordrun/);
    // The same role without evidence is unaffected by the requirement.
    h.dispatch('D001', 'W-review', 'planner', { out: { mode: 'new', agent_type: 'reviewer-x', profile_evidence: null } });
    assert.equal(dispatchRecords(h.p, h.taskPath)[0].role, 'reviewer-x');
  });
  await t.test('an unconfigured task', sub => {
    const h = harness(sub, { bootstrap: true });
    h.start('historic');
    const configured = harness(sub);
    configured.start();
    const out = configured.dp('planner', 'W-plan').out;
    h.p.write(`${h.taskPath}/agents/D001-prompt.md`, 'Prompt.\n');
    h.reject({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-plan', mode: 'new', role: 'kordrun:planner', prompt_path: 'agents/D001-prompt.md', profile_evidence: out.profile_evidence }, /configured|profile_evidence/i, { adopt: true });
    // Legacy profile reporting stays valid there, byte for byte as before.
    h.dispatch('D001', 'W-plan', 'planner', { adopt: true, extra: { profile: { model: 'opus', effort: 'high' } } });
    assert.deepEqual(dispatchRecords(h.p, h.taskPath)[0].profile, { model: 'opus', effort: 'high' });
    assert.equal(Object.hasOwn(dispatchRecords(h.p, h.taskPath)[0], 'profile_evidence'), false, 'an unconfigured stored dispatch keeps its exact shape');
  });
});

test('REC (fixture) a configured kordrun dispatch without profile_evidence is rejected; missing installed definitions are refused', async t => {
  await t.test('through the runtime: no profile_evidence', sub => {
    const h = harness(sub);
    h.start();
    h.p.write(`${h.taskPath}/agents/D001-prompt.md`, 'Prompt.\n');
    h.reject({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-plan', mode: 'new', role: 'kordrun:planner', prompt_path: 'agents/D001-prompt.md' }, /profile_evidence/);
    h.reject({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-plan', mode: 'new', role: 'kordrun:planner', prompt_path: 'agents/D001-prompt.md', profile: { model: 'opus', effort: 'high' } }, /profile_evidence/);
  });
  await t.test('library and direct CLI without installedProfiles', sub => {
    // tasks.root docs/tasks, so that the direct task-record CLI (which knows only that root) reaches the check.
    const h = harness(sub, { config: mergeConfig(PROFILE_CONFIG, { tasks: { root: 'docs/tasks' } }) });
    h.start();
    const tasksRoot = 'docs/tasks';
    const out = h.dp('planner', 'W-plan').out;
    const event = h.eventFor(out, 'D001', 'W-plan');
    const before = h.p.taskFiles(h.taskPath);
    assert.throws(() => recordTask(h.p.root, h.taskPath, event, { tasksRoot }), /record configured-task dispatches through the plugin runtime/);
    assert.throws(() => recordTask(h.p.root, h.taskPath, event, { tasksRoot, installedProfiles: null }), /record configured-task dispatches through the plugin runtime/);
    h.p.write('.scratch/event.json', JSON.stringify(event));
    const direct = spawnSync(process.execPath, [join(REPO, 'tools/workflow/task-record.mjs'), h.taskPath, '--input', '.scratch/event.json'], { cwd: h.p.root, encoding: 'utf8', env: h.p.env });
    assert.notEqual(direct.status, 0);
    assert.match(direct.stderr, /record configured-task dispatches through the plugin runtime/);
    assert.deepEqual(h.p.taskFiles(h.taskPath), before);
    // With the installed definitions supplied (library tests pass them explicitly) the same event is accepted.
    recordTask(h.p.root, h.taskPath, event, { tasksRoot, installedProfiles: INSTALLED });
    assert.equal(dispatchRecords(h.p, h.taskPath).length, 1);
    // A library caller that supplies different definitions is held to them.
    const other = structuredClone(INSTALLED);
    other.implementer.max_turns = 99;
    const implementer = h.dp('implementer', 'W-impl').out;
    assert.throws(() => recordTask(h.p.root, h.taskPath, h.eventFor(implementer, 'D002', 'W-impl'), { tasksRoot, installedProfiles: other }), /blocked|profile_evidence/i);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Stored mode and legacy compatibility

test('REC (fixture) stored-mode checks are structural: a tampered config_record or resume anchor is reported on replay', async t => {
  const prepare = sub => {
    const h = harness(sub);
    const taskPath = h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    h.dispatch('D002', 'W-plan', 'planner');
    return { h, taskPath };
  };
  const rewrite = (h, sequence, change) => {
    const file = join(h.p.root, h.taskPath, 'records', String(sequence).padStart(6, '0') + '.json');
    const stored = JSON.parse(readFileSync(file, 'utf8'));
    change(stored.event);
    writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');
  };
  await t.test('a config_record that is not the latest preceding resolution', sub => {
    const { h } = prepare(sub);
    rewrite(h, 2, event => { event.profile_evidence.config_record = 7; });
    const result = h.run(['record', h.taskPath, '--render']);
    assert.notEqual(result.status, 0);
    assert.match(result.out, /latest preceding configuration resolution/);
  });
  await t.test('a resume that does not name its anchor', sub => {
    const { h } = prepare(sub);
    const resumeSequence = h.p.records(h.taskPath).find(record => record.event.dispatch_id === 'D002').sequence;
    rewrite(h, resumeSequence, event => { event.profile_evidence.in_effect_from = 'D009'; });
    const result = h.run(['record', h.taskPath, '--render']);
    assert.notEqual(result.status, 0);
    assert.match(result.out, /anchor/);
  });
  await t.test('an untouched task replays', sub => {
    const { h } = prepare(sub);
    h.ok(['record', h.taskPath, '--render']);
  });
});

test('REC (fixture) a configured task with a legacy profile dispatch after config-resolution still renders, reports and verifies (AC21)', t => {
  const h = harness(t, { config: defaultConfig() });
  const taskPath = h.start();
  writeLegacyDispatch(h, 'D001', 'W-plan', 'kordrun:planner', 'agent-plan-1');
  h.ok(['record', taskPath, '--render']);
  const records = readTaskRecords(h.p.root, taskPath, { tasksRoot: TASKS_ROOT });
  assert.deepEqual(records.map(record => record.event.type), ['config-resolution', 'dispatch', 'result']);
  assert.deepEqual(records[1].event.profile, { model: 'opus', effort: 'high' });
  assert.match(h.read('agents/execution.md'), /profile \(coordinator-reported, legacy\): model opus, effort high/);
  assert.match(h.read('status.md'), /profile \(coordinator-reported, legacy\): model opus, effort high/);
  h.ok(['report', taskPath]);
  const verified = h.run(['verify', 'context', taskPath]);
  assert.equal(verified.status, 0, verified.out);
  assert.equal(JSON.parse(verified.stdout).configured, true);

  const state = workerState(records);
  assert.deepEqual(state.workers['W-plan'].anchor.profile_evidence, null);
  assert.deepEqual(state.workers['W-plan'].anchor.legacy_profile, { model: 'opus', effort: 'high' });
  assert.deepEqual([state.config_records, state.latest_config_record], [[1], 1]);

  // New dispatches in the same task still need evidence; reuse of the legacy worker needs a replacement.
  const worker = h.dp('planner', 'W-plan').out;
  assert.equal(worker.decision, 'replacement-required');
  h.dispatch('D002', 'W-plan', 'planner', { out: worker });
  h.finish('D002', 'agent-plan-2');
  assert.equal(h.dp('planner', 'W-plan').out.decision, 'resume', 'after the replacement the worker has an anchor with evidence');
});

test('REC (fixture) the recorder never re-checks historical records: a profile_evidence dispatch stays valid after the installed definition changes', t => {
  const h = harness(t, { config: defaultConfig() });
  const taskPath = h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  h.edit('planner', { maxTurns: '31' });
  h.ok(['record', taskPath, '--render']);
  h.ok(['report', taskPath]);
  const checkpoint = h.record({ type: 'checkpoint', stage: 'Blocked planner', next_action: 'Report the diagnostic', open_items: ['planner is blocked: installed maxTurns 31 is higher than 30'] });
  assert.equal(checkpoint.status, 0, 'a checkpoint is recorded for a blocked role (no dispatch is recorded)');
});

// ---------------------------------------------------------------------------------------------------------------
// Views

test('VIEW (fixture) the ledger and status show configuration, to-send values, installed definition values, warnings, anchors and replacement reasons', t => {
  const h = harness(t);
  const taskPath = h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  h.dispatch('D002', 'W-plan', 'planner');
  h.finish('D002', 'agent-plan-1');
  h.dispatch('D003', 'W-critic', 'plan-critic');
  h.finish('D003', 'agent-critic-1');
  h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { agents: { profiles: { planner: { effort: 'xhigh' } } } }));
  h.resume();
  const replacement = h.dp('planner', 'W-plan').out;
  h.dispatch('D004', 'W-plan', 'planner', { out: replacement });
  h.finish('D004', 'agent-plan-2');

  const ledger = h.read('agents/execution.md');
  const rows = id => ledger.split('\n').filter(line => line.includes(id) && line.includes('| dispatch |'));
  const [d1] = rows('D001'), [d2] = rows('D002'), [d3] = rows('D003'), [d4] = rows('D004');
  assert.match(d1, /new \/ kordrun:planner/);
  assert.match(d1, /config r1/);
  assert.match(d1, /to send \(runtime-computed\): model sonnet, effort low/);
  assert.match(d1, /installed definition file: maxTurns 30/);
  assert.match(d2, /nothing sent \(resume\); in effect from D001/);
  assert.doesNotMatch(d2, /to send \(runtime-computed\)/);
  assert.match(d3, /warning: .*maxTurns 25.*lower than configured 30/, 'the lower-cap warning and the cap in effect');
  assert.match(d3, /installed definition file: maxTurns 25/);
  assert.match(d4, new RegExp('config r' + h.p.configRecords(taskPath).at(-1).sequence + ' '));
  assert.match(d4, /effort xhigh/);
  assert.match(d4, /replacement reason: profile changed since D001/);
  assert.match(ledger, /coordinator-reported/);
  assert.match(ledger, /hook-observed sent values are in the report/);
  assert.match(ledger, /runtime-computed/);

  const status = h.read('status.md');
  assert.match(status, /\| Worker \| Role \| Runtime ID \| Reported state \| Settings in effect \|/);
  const worker = id => status.split('\n').find(line => line.startsWith('| ' + id + ' '));
  assert.match(worker('W-plan'), /effort xhigh/);
  assert.match(worker('W-plan'), /D004/, 'the settings in effect name their anchor');
  assert.match(worker('W-critic'), /maxTurns 25/);
});

test('VIEW (fixture) an unconfigured task renders exactly the previous ledger caveat and worker table', t => {
  const h = harness(t, { bootstrap: true });
  h.start('historic');
  h.dispatch('D001', 'W-plan', 'planner', { adopt: true, extra: { profile: { model: 'opus', effort: 'high' } } });
  h.finish('D001', 'agent-plan-1');
  const ledger = h.read('agents/execution.md');
  assert.ok(ledger.includes('Generated from immutable records. Recording times are not runtime start/finish times; profiles and outcomes are coordinator-reported.\n'));
  assert.doesNotMatch(ledger, /runtime-computed|hook-observed sent values|config r\d/);
  const status = h.read('status.md');
  assert.ok(status.includes('| Worker | Role | Runtime ID | Reported state |\n'), 'no Settings in effect column without configuration');
  assert.doesNotMatch(status, /Settings in effect/);
  assert.match(ledger, /new \/ kordrun:planner \/ runtime unavailable/);
});

// ---------------------------------------------------------------------------------------------------------------
// Review repair round 1 (D-19, D-21)

test('REC (fixture) a required replacement records the generated reason verbatim; a replacement chosen for another reason keeps free text (D-19)', async t => {
  await t.test('replacement-required: a different reason is rejected, the generated reason is accepted', sub => {
    const h = harness(sub);
    h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { agents: { profiles: { planner: { effort: 'xhigh' } } } }));
    h.resume();
    const required = h.dp('planner', 'W-plan').out;
    assert.equal(required.decision, 'replacement-required');
    assert.ok(required.reason);
    h.reject(h.eventFor({ ...required, reason: 'the owner asked for a fresh planner' }, 'D002', 'W-plan'), /generated reason/);
    h.reject(h.eventFor({ ...required, reason: required.reason + ' (edited)' }, 'D002', 'W-plan'), /generated reason/);
    h.dispatch('D002', 'W-plan', 'planner', { out: required });
    assert.equal(dispatchRecords(h.p, h.taskPath)[1].reason, required.reason);
  });
  await t.test('decision resume: a replacement for another reason accepts free text', sub => {
    const h = harness(sub);
    h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    const resume = h.dp('planner', 'W-plan').out;
    assert.equal(resume.decision, 'resume');
    h.dispatch('D002', 'W-plan', 'planner', { out: { ...resume, mode: 'replacement', runtime_id: null, reason: 'the owner asked for a fresh planner', profile_evidence: resume.fresh_profile_evidence } });
    assert.equal(dispatchRecords(h.p, h.taskPath)[1].reason, 'the owner asked for a fresh planner');
  });
});

test('REC (fixture) a duplicate dispatch ID and mode new for an existing worker report the structural error, not a profile mismatch (D-21)', t => {
  const h = harness(t);
  h.start();
  const fresh = h.dp('planner', 'W-plan').out;
  h.dispatch('D001', 'W-plan', 'planner', { out: fresh });
  h.finish('D001', 'agent-plan-1');
  const other = h.dp('implementer', 'W-impl').out;
  const duplicate = h.reject(h.eventFor(other, 'D001', 'W-impl'), /Duplicate dispatch ID/);
  assert.doesNotMatch(duplicate.out, /differs from the runtime-computed|does not match the runtime decision/);
  const again = h.reject(h.eventFor(fresh, 'D002', 'W-plan'), /Invalid worker creation\/resume\/replacement/);
  assert.doesNotMatch(again.out, /differs from the runtime-computed|does not match the runtime decision/);
});

// ---------------------------------------------------------------------------------------------------------------
// F001 F1: a replacement result must not reuse a runtime ID the worker has already retired

const RETIRED = /(?:previous|retired|earlier|prior)[^.\n]*runtime ID|runtime ID[^.\n]*(?:previous|retired|earlier|prior|reuse)/i;
const PLANNER_EFFORT = effort => mergeConfig(PROFILE_CONFIG, { agents: { profiles: { planner: { effort } } } });

/**
 * A real configuration change then `resume`, so dispatch-profile answers replacement-required; the replacement is recorded
 * exactly as the runtime printed it (runtime ID not yet known). Returns the harness, the replacement ID and the result input.
 */
function replacedPlanner(t, { finishFirst = 'agent-plan-1' } = {}) {
  const h = harness(t);
  h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', finishFirst);
  h.p.commitConfig(PLANNER_EFFORT('xhigh'));
  h.resume();
  const required = h.dp('planner', 'W-plan').out;
  assert.equal(required.decision, 'replacement-required');
  assert.ok(!required.runtime_id, 'a replacement carries no runtime ID until the result');
  h.dispatch('D002', 'W-plan', 'planner', { out: required });
  assert.equal(dispatchRecords(h.p, h.taskPath)[1].runtime_id, null);
  return h;
}
const resultEvent = (h, id, runtimeId, outcome = 'completed') => {
  h.p.write(`${h.taskPath}/agents/${id}-result.md`, 'Result.\n');
  return { type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...(runtimeId ? { runtime_id: runtimeId } : {}) };
};

test('F001 F1 (fixture) a replacement result carrying the previous runtime ID is rejected and the records, status and ledger are byte-identical', t => {
  const h = replacedPlanner(t);
  const event = resultEvent(h, 'D002', 'agent-plan-1');
  const status = h.read('status.md'), ledger = h.read('agents/execution.md');
  const recordCount = h.p.records(h.taskPath).length;
  // reject() proves the old ID is refused and that not one byte below the task directory changed.
  const rejected = h.reject(event, RETIRED);
  assert.match(rejected.out, /runtime ID/i);
  assert.equal(h.p.records(h.taskPath).length, recordCount, 'no record file was appended');
  assert.equal(h.read('status.md'), status);
  assert.equal(h.read('agents/execution.md'), ledger);
  // The replacement is still unfinished and its runtime identity still unknown.
  const worker = workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-plan'];
  assert.deepEqual([worker.active, worker.runtime_id, worker.outcome], [true, null, null]);
});

test('F001 F1 (fixture) a corrected replacement result with its own runtime ID is recorded, the worker ID stays, and resumes follow the new ID only', t => {
  const h = replacedPlanner(t);
  h.finish('D002', 'agent-plan-2');
  const records = readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT });
  const results = records.filter(record => record.event.type === 'result').map(record => [record.event.dispatch_id, record.event.runtime_id]);
  assert.deepEqual(results, [['D001', 'agent-plan-1'], ['D002', 'agent-plan-2']]);
  const worker = workerState(records).workers['W-plan'];
  assert.deepEqual([worker.role, worker.runtime_id, worker.active, worker.outcome], ['kordrun:planner', 'agent-plan-2', false, 'completed']);
  assert.match(h.read('status.md'), /\| W-plan \| kordrun:planner \| agent-plan-2 \|/);

  // A legitimate resume names the replacement's own ID, as before.
  const resume = h.dp('planner', 'W-plan').out;
  assert.equal(resume.decision, 'resume');
  assert.equal(resume.runtime_id, 'agent-plan-2');
  // ... and the retired ID is refused for the resume dispatch and for its result.
  h.reject(h.eventFor({ ...resume, runtime_id: 'agent-plan-1' }, 'D003', 'W-plan'), /runtime ID/i);
  h.dispatch('D003', 'W-plan', 'planner', { out: resume });
  assert.equal(dispatchRecords(h.p, h.taskPath)[2].runtime_id, 'agent-plan-2');
  h.reject(resultEvent(h, 'D003', 'agent-plan-1'), /runtime ID/i);
  h.finish('D003', 'agent-plan-2');
  assert.equal(workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-plan'].runtime_id, 'agent-plan-2');
});

test('F001 F1 (fixture) every runtime ID retired by earlier replacements stays refused for later replacement results and dispatches', async t => {
  const second = sub => {
    const h = replacedPlanner(sub);
    h.finish('D002', 'agent-plan-2');
    h.p.commitConfig(PLANNER_EFFORT('high'));
    h.resume();
    return h;
  };
  await t.test('a second replacement result may not name the first or the second runtime ID, and the third is accepted', sub => {
    const h = second(sub);
    const required = h.dp('planner', 'W-plan').out;
    assert.equal(required.decision, 'replacement-required');
    h.dispatch('D003', 'W-plan', 'planner', { out: required });
    for (const retired of ['agent-plan-2', 'agent-plan-1']) {
      h.reject(resultEvent(h, 'D003', retired), RETIRED);
    }
    h.finish('D003', 'agent-plan-3');
    assert.equal(workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT })).workers['W-plan'].runtime_id, 'agent-plan-3');
  });
  await t.test('a second replacement dispatch may not supply any retired runtime ID', sub => {
    const h = second(sub);
    const required = h.dp('planner', 'W-plan').out;
    assert.equal(required.decision, 'replacement-required');
    for (const retired of ['agent-plan-2', 'agent-plan-1']) {
      h.reject(h.eventFor(required, 'D003', 'W-plan', { runtime_id: retired }), /runtime ID/i);
    }
    h.dispatch('D003', 'W-plan', 'planner', { out: required });
  });
});

test('F001 F1 (fixture) a stored record set where a replacement result reused the old runtime ID is still read, rendered and reported', t => {
  const h = replacedPlanner(t);
  h.finish('D002', 'agent-plan-2');
  // Rewrite the stored D002 result to the shape recorded before this fix: the replacement result carries the old runtime ID.
  const sequence = h.p.records(h.taskPath).find(record => record.event.type === 'result' && record.event.dispatch_id === 'D002').sequence;
  const file = join(h.p.root, h.taskPath, 'records', String(sequence).padStart(6, '0') + '.json');
  const stored = JSON.parse(readFileSync(file, 'utf8'));
  stored.event.runtime_id = 'agent-plan-1';
  writeFileSync(file, JSON.stringify(stored, null, 2) + '\n');

  h.ok(['record', h.taskPath, '--render']);
  const records = readTaskRecords(h.p.root, h.taskPath, { tasksRoot: TASKS_ROOT });
  assert.deepEqual(records.filter(record => record.event.type === 'result').map(record => record.event.runtime_id), ['agent-plan-1', 'agent-plan-1']);
  assert.match(h.read('agents/execution.md'), /D002/);
  assert.match(h.read('status.md'), /\| W-plan \| kordrun:planner \| agent-plan-1 \|/);
  const worker = workerState(records).workers['W-plan'];
  assert.deepEqual([worker.active, worker.outcome], [false, 'completed']);
  h.ok(['report', h.taskPath]);
  const decision = h.dp('planner', 'W-plan');
  assert.ok(decision.out, 'dispatch-profile still evaluates the historical task:\n' + decision.raw);
});

// ---------------------------------------------------------------------------------------------------------------
// F001 repair round 1, m1: a resume must not reinstate a retired runtime ID (paths enforceProfile does not cover)

test('F001 R1 m1 (fixture) a resume naming a runtime ID retired by a replacement whose result had no ID is rejected untouched; a fresh ID is accepted', async t => {
  const ROLE = 'reviewer-x'; // not kordrun:, so no profile evidence is involved
  const scenario = (sub, { bootstrap }) => {
    const h = harness(sub, { bootstrap });
    h.start(bootstrap ? 'historic' : 'profiles');
    const adopt = bootstrap;
    const tasksRoot = bootstrap ? 'docs/tasks' : TASKS_ROOT;
    const free = (mode, extra = {}) => ({ mode, agent_type: ROLE, profile_evidence: null, ...extra });
    h.dispatch('D001', 'W1', 'planner', { out: free('new'), adopt });
    h.finish('D001', 'agent-A');
    h.dispatch('D002', 'W1', 'planner', { out: free('replacement', { reason: 'a fresh worker was requested' }), adopt });
    assert.equal(dispatchRecords(h.p, h.taskPath)[1].runtime_id, null, 'the replacement carries no runtime ID yet');
    h.finish('D002', null); // the replacement's result did not report a runtime ID either
    const worker = () => workerState(readTaskRecords(h.p.root, h.taskPath, { tasksRoot })).workers.W1;
    assert.equal(worker().runtime_id, null, 'the worker has no known runtime ID: the replay resume check does not apply');
    return { h, adopt, free, worker };
  };
  for (const [name, bootstrap] of [['a configured task, non-kordrun role', false], ['an unconfigured task', true]]) {
    await t.test(name, sub => {
      const { h, adopt, free, worker } = scenario(sub, { bootstrap });
      // The retired ID: rejected before anything is written (reject() compares every byte below the task directory).
      const rejected = h.reject(h.eventFor(free('resume', { runtime_id: 'agent-A' }), 'D003', 'W1'), /runtime ID/i, { adopt });
      assert.match(rejected.out, RETIRED);
      assert.ok(worker().retired_runtime_ids.includes('agent-A'), JSON.stringify(worker().retired_runtime_ids));
      // A resume naming a fresh ID is accepted, and its result with the same ID too; the old ID stays refused for the result.
      h.dispatch('D003', 'W1', 'planner', { out: free('resume', { runtime_id: 'agent-B' }), adopt });
      h.reject(resultEvent(h, 'D003', 'agent-A'), /runtime ID/i, { adopt });
      h.finish('D003', 'agent-B');
      assert.equal(worker().runtime_id, 'agent-B');
      assert.ok(worker().retired_runtime_ids.includes('agent-A'));
    });
  }
});
