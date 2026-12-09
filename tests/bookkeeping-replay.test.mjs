// Replay proof (task 2026-12-09-lightweight-default-batched-bookkeeping, plan revision 2 section 4, acceptance criterion 31).
//
// The same logical task is run three ways in temporary Dayflow-shaped configured repositories (version 2 configuration, Dayflow's
// command IDs pointed at `node fake-check.mjs <id>`, a change touching one shared path plus code):
//   old      the protocol of HEAD (9028ca8): full feature workflow, seven workers, one `record` call per event, `verify select` and
//            check, hand-run lines, three hand-built CI polls, a head recheck, `gh pr ready`;
//   new      the lightweight default: two workers, five batches and one single record, `verify run` with an annotations step,
//            `ci wait` plus `ci wait --once`, `gh pr ready`;
//   control  the old roles on a full route with batching, with the new commands.
// plus an interrupted `verify run` with a retry, and an already-verified rerun.
//
// Every runtime command, record, project command and fake `gh` call is real; agent calls are simulated (counted, fixed result files).
// What the coordinator would do with a tool is counted per tool: runtime calls, other shell calls (the old path's run lines), direct gh
// calls, file writes, agent calls. The source of every modelled old-path step is the HEAD text it follows:
//   plugin/docs/WORKFLOW.md  prepare/start 50-57, bind 94-95, dispatch-profile 159-174, progress 249-253, roles 273-289
//   plugin/docs/AUDIT.md     Write plus record for each dispatch and result 8-18
//   plugin/skills/test/SKILL.md  context 15, decisions 19-24, select 25-28, fingerprint 29-31, run lines 31-34, evidence 35-39 and 46-52, check 40-44
//   plugin/skills/ci/SKILL.md    delivery-context 11-12, five gh calls 28-35, bundle 37-65, ci-readiness 66, wait progress 76-78, new NNN 88-90,
//                                head recheck and gh pr ready 97-99
//
// The assertions are relations between the rows, never fixed numbers, and no time or token figure is claimed: elapsed time and token
// savings are not measured here (they need a live Dayflow pilot). The printed table is the evidence saved with the task.
//
// Interface assumptions to confirm when the implementation joins: the verify run and ci wait output fields named below, the status
// strings, and that an annotations-only second step finishes with zero executions.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RUNTIME } from './runtime-fixtures.mjs';
import { isolate } from './step5-fixtures.mjs';
import { LINUX, WINDOWS, checkRun, successChecks, prView, runEntry, rulesWith, SAMPLES, checkRunsFromRollup, writeGhCase } from './ci-fixtures.mjs';
import { verificationProject, parsed } from './verification-fixtures.mjs';
import { recordEvidence } from './verification-v2-fixtures.mjs';
import {
  executions, executionIds, control, releaseChecks, installFakeGh, ghArgs, posixShellAvailable, onCi, runLineLikeCoordinator, dayflowShapedConfig,
  DAYFLOW_FILES, dayflowDecisions, expandedPassingDevice, expandedPlannedDevice, inTask, readTaskJson
} from './bookkeeping-replay-fixtures.mjs';

const SLUG = 'owner/rt-demo';
const PR = '7';
const PR_URL = `https://github.com/${SLUG}/pull/${PR}`;
const CLOCK = '2026-12-09T10:00:00Z';
const SKIP = !posixShellAvailable() && !onCi ? 'no POSIX shell (/bin/sh or Git Bash) on this machine; hosted CI fails instead of skipping' : false;

// ---------------------------------------------------------------------------------------------------------------
// The scenario: CI in progress on polls 1 and 2, success on poll 3, the same head on the recheck

function snapshot(head, kind) {
  const checks = kind === 'pending' ? [checkRun(LINUX), checkRun(WINDOWS, { status: 'IN_PROGRESS' })] : successChecks();
  const pr = prView({ head, checks });
  return { pr, runs: [runEntry({ head, status: kind === 'pending' ? 'in_progress' : 'completed' })], checkRuns: checkRunsFromRollup(pr, head) };
}
function scenario(head) {
  const steps = [snapshot(head, 'pending'), snapshot(head, 'pending'), snapshot(head, 'success')];
  return { responses: {
    pr_view: steps.map(step => ({ stdout: step.pr })), run_list: steps.map(step => ({ stdout: step.runs })),
    check_runs: steps.map(step => ({ stdout: [step.checkRuns] })), rulesets: [{ stdout: rulesWith() }], branch: [{ stdout: SAMPLES.branch }],
    head_recheck: [{ stdout: { headRefOid: head } }]
  } };
}

// ---------------------------------------------------------------------------------------------------------------
// The environment and the coordinator's counted tools

/** A Dayflow-shaped configured project with a started task and a committed change: one shared path plus code. */
function replayEnv(t, label) {
  const env = verificationProject(t, { config: dayflowShapedConfig(), files: DAYFLOW_FILES, slug: 'replay-' + label, defaultBranch: 'main' });
  isolate(env.p);
  env.p.write('apps/mobile/shared/Core.kt', 'object Core { val version = 2 }\n');
  env.p.write('apps/mobile/src/Feature.kt', 'class Feature { val enabled = true }\n');
  env.head = env.p.commitAll('Change the shared core and the feature');
  env.fake = installFakeGh(join(env.p.dir, 'fake-gh'), scenario(env.head));
  return env;
}

const LIGHT_ROLES = { d1: ['implementer', 'W-impl'], d2: ['code-reviewer', 'W-review'] };
const FULL_ROLES = { d1: ['planner', 'W-plan'], d2: ['plan-critic', 'W-critic'], d3: ['implementer', 'W-impl'], d4: ['test-writer', 'W-test'],
  d5: ['test-writer', 'W-check'], d6: ['code-reviewer', 'W-review'], d7: ['docs-updater', 'W-docs'] };

class Coordinator {
  constructor(env, label, route, roles) {
    Object.assign(this, { env, p: env.p, taskPath: env.taskPath, fake: env.fake, label, route, roles });
    this.c = { runtime_calls: 0, other_shell_calls: 0, gh_calls: 0, file_writes: 0, agent_calls: 0, worker_dispatches: 0, record_calls: 0, events: 0,
      verification_invocations: 0, polls: 0 };
    this.ids = new Map(); this.dispatched = 0; this.batches = 0; this.inputs = 0; this.baseRecords = 0;
  }
  // The counted tools.
  write(rel, content) { this.c.file_writes += 1; return this.p.write(rel, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n'); }
  writeTask(rel, content) { return this.write(`${this.taskPath}/${rel}`, content); }
  runtime(args, { options, verification = false } = {}) {
    this.c.runtime_calls += 1;
    if (verification) this.c.verification_invocations += 1;
    return parsed(this.p.run(args, options));
  }
  shell(line) {
    this.c.other_shell_calls += 1;
    const result = runLineLikeCoordinator(line);
    assert.equal(result.status, 0, `${line}\n${result.stderr}`);
    return result;
  }
  gh(args) {
    this.c.gh_calls += 1;
    const result = this.fake.gh(args);
    assert.equal(result.status, 0, `gh ${args.join(' ')}\n${result.stderr}`);
    return result;
  }
  agent(name) {
    this.c.agent_calls += 1; this.c.worker_dispatches += 1;
    // The worker's own result file (not a coordinator tool call).
    const id = this.ids.get(name);
    this.p.write(`${this.taskPath}/agents/${id}-result.md`, `Result ${id}\n`);
  }
  // Records.
  input(value) { this.inputs += 1; const rel = `.scratch/input-${this.inputs}.json`; this.write(rel, value); return rel; }
  record(event) {
    const result = this.runtime(['record', this.taskPath, '--input', this.input(event)]);
    assert.equal(result.status, 0, result.raw);
    this.c.record_calls += 1; this.c.events += 1;
  }
  batch(events) {
    if (events.length === 1) return this.record(events[0]);
    this.batches += 1;
    const id = 'B' + String(this.batches).padStart(3, '0');
    const result = this.runtime(['record', this.taskPath, '--input', this.input({ type: 'batch', batch_id: id, events })]);
    assert.equal(result.status, 0, result.raw);
    assert.equal(result.out?.status, 'recorded', result.raw);
    this.c.record_calls += 1; this.c.events += events.length;
  }
  // The events of the canonical script.
  build(name) {
    const { taskPath } = this;
    const dispatch = /^d(\d)$/.exec(name), result = /^r(\d)$/.exec(name);
    if (dispatch) {
      const [role, worker] = this.roles[name];
      const decided = this.runtime(['dispatch-profile', taskPath, '--role', role, '--worker', worker]).out;
      assert.ok(decided?.mode && decided.profile_evidence, 'dispatch-profile gave a dispatchable decision: ' + JSON.stringify(decided));
      this.dispatched += 1;
      const id = 'D' + String(this.dispatched).padStart(3, '0');
      this.ids.set(name, id);
      this.writeTask(`agents/${id}-prompt.md`, `Prompt ${id}\n`);
      return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: decided.mode, role: decided.agent_type, prompt_path: `agents/${id}-prompt.md`,
        ...(decided.runtime_id ? { runtime_id: decided.runtime_id } : {}), ...(decided.reason ? { reason: decided.reason } : {}), profile_evidence: decided.profile_evidence };
    }
    if (result) return { type: 'result', dispatch_id: this.ids.get('d' + result[1]), outcome: 'completed', result_path: `agents/${this.ids.get('d' + result[1])}-result.md` };
    const wait = (kind, action, ref) => ({ kind, action, ref });
    const progress = (phase, waitSpec) => ({ type: 'progress', phase, ...(waitSpec ? { wait: waitSpec } : {}) });
    const checkpoint = (stage, next) => ({ type: 'checkpoint', stage, next_action: next, open_items: [] });
    switch (name) {
      case 'route':
        return this.route === 'full'
          ? { type: 'route', scope: null, route: 'full', source: 'user-opt-in', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: 'Build a small feature.' }
          : { type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null };
      case 'p_plan': return progress('plan');
      case 'p_impl': return progress('implement');
      case 'p_verify': return progress('verify', wait('command', 'start', 'android-build'));
      case 'p_cmdend': return progress('verify', wait('command', 'end', 'android-build'));
      case 'p_review': return progress('review');
      case 'p_deliver': return progress('deliver', wait('ci', 'start', this.env.head));
      case 'p_ciend': return progress('deliver', wait('ci', 'end', this.env.head));
      case 'cp0': return checkpoint('planned', 'Implement the change');
      case 'cp1': return checkpoint('planned', 'Implement the change');
      case 'cp2': return checkpoint('implemented', 'Verify the change');
      case 'cp3': return checkpoint('verified', 'Review the change');
      case 'cp4': return checkpoint('reviewed', 'Deliver the change');
      case 'published': {
        this.writeTask('evidence/delivery.md', `Published ${this.env.head} as ${PR_URL}\n`);
        return { type: 'delivery', state: 'published', evidence_path: 'evidence/delivery.md', head_sha: this.env.head, pr_url: PR_URL, open_items: [] };
      }
      case 'ready': return { type: 'delivery', state: 'ready', evidence_path: 'evidence/delivery.md', head_sha: this.env.head, pr_url: PR_URL, open_items: [] };
      case 'outcome':
        this.writeTask('outcomes/001.md', '# Outcome\n\nThe change is delivered.\n');
        return { type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' };
      default: throw new Error('unknown script item ' + name);
    }
  }
  // Start of a task (identical on every path: counted as the same fixed steps).
  begin() {
    this.runtime(['prepare']);
    this.c.runtime_calls += 1; // start (run by the project fixture)
    this.c.file_writes += 1; // the saved prompt
    this.runtime(['bind', this.taskPath, '--session', 'replay-' + this.label]);
    this.baseRecords = this.logical().length;
  }
  logical() { return this.p.records(this.taskPath).filter(record => record.event.type !== 'config-resolution'); }
  // Old path: one record per event, in order, an agent call after each dispatch.
  single(names) { for (const name of names) { this.record(this.build(name)); if (/^d\d$/.test(name)) this.agent(name); } }
  // New and control paths: groups recorded as one batch (a group of one is a single record); a function is work between batches.
  groups(list) {
    for (const group of list) {
      if (typeof group === 'function') { group(); continue; }
      this.batch(group.map(name => this.build(name)));
      for (const name of group) if (/^d\d$/.test(name)) this.agent(name);
    }
  }
  // Work steps.
  decisionsFile() { const rel = '.scratch/decisions.json'; this.write(rel, dayflowDecisions()); return rel; }
  verifyOld() {
    const { p, taskPath } = this;
    this.runtime(['verify', 'context', taskPath], { verification: true });
    const decisions = this.decisionsFile();
    const selected = this.runtime(['verify', 'select', taskPath, '--decisions', decisions, '--shell', 'posix'], { verification: true });
    assert.equal(selected.status, 0, selected.raw);
    // fingerprint --manifest (a runtime call) and one shell call per run line
    this.runtime(['fingerprint', '--manifest']);
    for (const item of selected.out.run) this.shell(item.line);
    // The coordinator authors the manifest and the evidence file; the helper builds the same files (its own fingerprint call stands for the counted one).
    const built = recordEvidence(p, taskPath, selected, { name: '005-verification.json', manifestName: '005-content.json',
      mutate: evidence => { evidence.device = expandedPassingDevice(evidence.content.fingerprint); } });
    this.c.file_writes += 2;
    const checked = this.runtime(['verify', 'check', taskPath, '--evidence', `${taskPath}/${built.rel}`], { verification: true });
    assert.equal(checked.status, 0, checked.raw);
    assert.equal(checked.out.verdict, 'passed');
    this.verification = built.rel;
    this.c.selected_runs = selected.out.run.length;
  }
  verifyNew({ extra = [] } = {}) {
    const { p, taskPath } = this;
    const decisions = this.decisionsFile();
    const context = this.write('.scratch/context.json', { tools: { node: '26.0.0' } });
    const planned = this.write('.scratch/annotations-1.json', { device: expandedPlannedDevice() });
    const first = this.runtime(['verify', 'run', taskPath, '--decisions', decisions, '--shell', 'posix', '--context', context, '--annotations', planned, ...extra], { verification: true });
    assert.equal(first.out?.kind, 'kordrun-verification-run', first.raw);
    assert.equal(first.out.status, 'recorded', first.raw);
    assert.ok(!(first.status === 0 && first.out.check?.verdict === 'passed'), 'the first step, with the device cases planned but not run, is not a pass');
    const afterFirst = executions(p.root).length;
    const evidence = readTaskJson(p, taskPath, first.out.evidence_path);
    const passing = this.write('.scratch/annotations-2.json', { device: expandedPassingDevice(evidence.content.fingerprint) });
    const second = this.runtime(['verify', 'run', taskPath, '--decisions', decisions, '--shell', 'posix', '--context', context, '--prior', inTask(taskPath, first.out.evidence_path), '--annotations', passing],
      { verification: true });
    assert.equal(second.status, 0, second.raw);
    assert.equal(second.out.check?.verdict, 'passed', second.raw);
    this.annotationExecutions = executions(p.root).length - afterFirst;
    this.verification = inTask(taskPath, second.out.evidence_path);
    this.firstEvidence = inTask(taskPath, first.out.evidence_path);
    this.annotation = { decisions, passing, context };
    this.c.selected_runs = first.out.commands?.length ?? executions(p.root).length;
  }
  ciOld() {
    const { p, taskPath, env } = this;
    const head = env.head;
    const delivery = this.runtime(['delivery-context', taskPath]);
    // The fixture's remote is a local bare repository, so delivery-context reports ok false (no GitHub URL); the slug and base are configured.
    assert.equal(delivery.out?.repository_slug, SLUG, delivery.raw);
    const polls = ['pending', 'pending', 'success'];
    polls.forEach((kind, index) => {
      for (const kindName of ['pr_view', 'run_list', 'rulesets', 'branch', 'check_runs']) {
        this.gh(kindName === 'pr_view' ? ghArgs.pr_view(PR, SLUG) : kindName === 'run_list' ? ghArgs.run_list(head, SLUG) : kindName === 'rulesets' ? ghArgs.rulesets(SLUG, 'main')
          : kindName === 'branch' ? ghArgs.branch(SLUG, 'main') : ghArgs.check_runs(SLUG, head));
      }
      const snap = snapshot(head, kind);
      const written = writeGhCase(p, taskPath, `00${index + 1}`, { head, pr: snap.pr, runs: snap.runs, checkRuns: snap.checkRuns, recheck: null, verification: this.verification });
      this.c.file_writes += 1;
      const readiness = this.runtime(['ci-readiness', taskPath, '--input', written.arg]);
      assert.equal(readiness.status, 1, `poll ${index + 1} is not ready:\n${readiness.raw}`);
      this.c.polls += 1;
    });
    this.gh(ghArgs.head_recheck(PR, SLUG));
    const snap = snapshot(head, 'success');
    const final = writeGhCase(p, taskPath, '004', { head, pr: snap.pr, runs: snap.runs, checkRuns: snap.checkRuns, verification: this.verification });
    this.c.file_writes += 1;
    const ready = this.runtime(['ci-readiness', taskPath, '--input', final.arg]);
    assert.equal(ready.status, 0, ready.raw);
    assert.equal(ready.out.decision, 'ready');
    this.gh(ghArgs.pr_ready(PR, SLUG));
  }
  ciNew() {
    const { taskPath } = this;
    const delivery = this.runtime(['delivery-context', taskPath]);
    // The fixture's remote is a local bare repository, so delivery-context reports ok false (no GitHub URL); the slug and base are configured.
    assert.equal(delivery.out?.repository_slug, SLUG, delivery.raw);
    const gates = this.write('.scratch/gates.json', { schema_version: 1, decisions: [], exclusions: [], manual_acceptance: [], carried_gates: [], verification: { evidence_path: this.verification } });
    const clocked = { nodeArgs: this.fake.nodeArgs, env: { ...this.fake.env, KORDRUN_FAKE_CLOCK: CLOCK } };
    const waited = this.runtime(['ci', 'wait', taskPath, '--pr', PR, '--gates', gates, '--interval-seconds', '60'], { options: clocked });
    assert.equal(waited.status, 0, waited.raw);
    assert.equal(waited.out.outcome, 'ci-terminal');
    this.c.polls = this.fake.kinds().filter(kind => kind === 'pr_view').length;
    const once = this.runtime(['ci', 'wait', taskPath, '--pr', PR, '--gates', gates, '--once'], { options: clocked });
    assert.equal(once.status, 0, once.raw);
    assert.equal(once.out.ready, true);
    this.gh(ghArgs.pr_ready(PR, SLUG));
  }
  row() {
    const records = this.logical().length - this.baseRecords;
    const internal = this.fake.calls().length - this.c.gh_calls;
    const { selected_runs: _ignored, ...counts } = this.c;
    return { path: this.label, route: this.route ?? 'none', ...counts, records, records_per_event: counts.events ? records / counts.events : 0, internal_gh_calls: internal,
      command_executions: executions(this.p.root).length,
      coordinator_tool_calls: counts.runtime_calls + counts.other_shell_calls + counts.gh_calls + counts.file_writes + counts.agent_calls,
      types: this.logical().slice(this.baseRecords).map(record => record.event.type).sort() };
  }
}

// The canonical script (28 logical events on the old path).
const OLD_ORDER_A = ['p_plan', 'd1', 'r1', 'd2', 'r2', 'cp1', 'p_impl', 'd3', 'r3', 'd4', 'r4', 'cp2', 'p_verify'];
const OLD_ORDER_B = ['p_cmdend', 'd5', 'r5', 'cp3', 'p_review', 'd6', 'r6', 'd7', 'r7', 'cp4', 'p_deliver'];
const OLD_ORDER_C = ['p_ciend', 'published', 'ready', 'outcome'];

function oldPath(t) {
  const env = replayEnv(t, 'old');
  const L = new Coordinator(env, 'old', null, FULL_ROLES);
  L.begin();
  L.single(OLD_ORDER_A);
  L.verifyOld();
  L.single(OLD_ORDER_B);
  L.ciOld();
  L.single(OLD_ORDER_C);
  return L;
}
function controlPath(t) {
  const env = replayEnv(t, 'control');
  const L = new Coordinator(env, 'control', 'full', FULL_ROLES);
  L.begin();
  L.groups([['route', 'p_plan', 'd1'], ['r1'], ['d2'], ['r2', 'cp1', 'p_impl'], ['d3'], ['r3'], ['d4'], ['r4', 'cp2', 'p_verify'], () => L.verifyNew(),
    ['p_cmdend', 'd5'], ['r5', 'cp3', 'p_review'], ['d6'], ['r6'], ['d7'], ['r7', 'cp4', 'p_deliver'], () => L.ciNew(), ['p_ciend', 'published', 'ready', 'outcome']]);
  return L;
}
function newPath(t) {
  const env = replayEnv(t, 'new');
  const L = new Coordinator(env, 'new', 'lightweight', LIGHT_ROLES);
  L.begin();
  L.groups([['route', 'cp0', 'p_impl', 'd1'], ['r1', 'p_verify'], () => L.verifyNew(), ['p_cmdend', 'd2'], ['r2', 'cp4'], ['p_deliver'], () => L.ciNew(),
    ['p_ciend', 'published', 'ready', 'outcome']]);
  return L;
}

const COLUMNS = ['path', 'route', 'runtime_calls', 'other_shell_calls', 'gh_calls', 'file_writes', 'agent_calls', 'coordinator_tool_calls', 'worker_dispatches', 'records',
  'record_calls', 'records_per_event', 'verification_invocations', 'command_executions', 'polls', 'internal_gh_calls'];
function printTable(rows) {
  const cells = [COLUMNS, ...rows.map(row => COLUMNS.map(name => String(row[name] ?? '-')))];
  const widths = COLUMNS.map((_, index) => Math.max(...cells.map(line => line[index].length)));
  const line = values => '| ' + values.map((value, index) => value.padEnd(widths[index])).join(' | ') + ' |';
  console.log('\nBookkeeping replay (counts of coordinator tool calls and records; no time or token figures)\n' + [line(cells[0]), line(widths.map(width => '-'.repeat(width))), ...cells.slice(1).map(line)].join('\n') + '\n');
}

// ---------------------------------------------------------------------------------------------------------------

test('replay: old path, new lightweight path and the batched full-route control, measured by counts (criterion 31)', { skip: SKIP }, t => {
  const old = oldPath(t);
  const light = newPath(t);
  const ctrl = controlPath(t);
  const rows = [old.row(), light.row(), ctrl.row()];

  // Measured outside the new path: an already-verified rerun on the same snapshot.
  const before = executions(light.p.root).length;
  const rerun = light.runtime(['verify', 'run', light.taskPath, '--decisions', light.annotation.decisions, '--shell', 'posix', '--context', light.annotation.context, '--prior', light.firstEvidence, '--annotations', light.annotation.passing],
    { verification: true });
  assert.equal(rerun.out?.status, 'already-verified', rerun.raw);
  assert.equal(executions(light.p.root).length, before, 'an already-verified rerun executes nothing');
  const [oldRow, newRow, controlRow] = rows;
  rows.push({ path: 'new (already verified)', route: 'lightweight', runtime_calls: 1, verification_invocations: 1, command_executions: executions(light.p.root).length - before });

  // The interrupted row is measured by its own test below and added to the printed table by it.
  printTable(rows);

  // Every path records exactly one record per logical event.
  for (const row of [oldRow, newRow, controlRow]) {
    assert.equal(row.records_per_event, 1, `${row.path}: one record per logical event (${row.records} records for ${row.events} events)`);
    assert.equal(row.records, row.events);
  }
  // The new path costs the coordinator fewer tool calls than the old one, with two workers instead of seven.
  assert.ok(newRow.coordinator_tool_calls < oldRow.coordinator_tool_calls, `${newRow.coordinator_tool_calls} < ${oldRow.coordinator_tool_calls}`);
  assert.ok(newRow.runtime_calls < oldRow.runtime_calls);
  assert.ok(newRow.record_calls < oldRow.record_calls);
  assert.equal(oldRow.worker_dispatches, 7);
  assert.equal(newRow.worker_dispatches, 2);
  assert.equal(controlRow.worker_dispatches, 7);
  assert.equal(oldRow.agent_calls, 7);
  assert.equal(newRow.agent_calls, 2);
  // The control records what the old path recorded plus the route record, in fewer record calls.
  assert.deepEqual(controlRow.types.filter(type => type !== 'route'), oldRow.types, 'the control records the old events, plus the route');
  assert.equal(controlRow.types.filter(type => type === 'route').length, 1);
  assert.equal(controlRow.records, oldRow.records + 1);
  assert.ok(controlRow.record_calls < oldRow.record_calls, `${controlRow.record_calls} < ${oldRow.record_calls}`);
  assert.ok(controlRow.coordinator_tool_calls < oldRow.coordinator_tool_calls);
  assert.equal(oldRow.record_calls, oldRow.events, 'the old path makes one record call per event');
  // The same commands ran on the first pass of every path; the annotations step executed nothing.
  assert.equal(newRow.command_executions, oldRow.command_executions, 'the new path executes the same commands as the old run lines');
  assert.equal(controlRow.command_executions, oldRow.command_executions);
  assert.equal(oldRow.other_shell_calls, oldRow.command_executions, 'the old path ran one shell call per executed command');
  assert.equal(newRow.other_shell_calls, 0, 'the new path has no coordinator shell call for commands');
  assert.equal(light.annotationExecutions, 0, 'verify run with annotations and --prior executes zero commands');
  assert.equal(ctrl.annotationExecutions, 0);
  assert.ok(newRow.verification_invocations <= oldRow.verification_invocations);
  // CI: the same three observation polls; the new path's gh calls are internal to one wait, the coordinator's own gh call is gh pr ready.
  assert.equal(oldRow.polls, 3);
  assert.equal(newRow.polls, 3);
  assert.equal(oldRow.gh_calls, 3 * 5 + 1 + 1, 'the old path: five gh calls per poll, a recheck and gh pr ready');
  assert.equal(newRow.gh_calls, 1, 'the new path: only gh pr ready');
  assert.ok(newRow.internal_gh_calls > 0);
  // ci wait read only, never marked ready (the coordinator did, once, on every path).
  for (const L of [old, light, ctrl]) {
    assert.equal(L.fake.kinds().filter(kind => kind === 'pr_ready').length, 1, `${L.label}: gh pr ready exactly once`);
    assert.equal(L.fake.kinds().filter(kind => kind === 'unknown').length, 0, `${L.label}: no gh call outside the read list`);
  }
  assert.equal(light.logical().filter(record => record.event.type === 'route').length, 1);
});

test('replay: an interrupted verify run keeps its finished command and the retry runs the remaining n-1; an annotations step runs none (criterion 31)', { skip: SKIP }, async t => {
  const env = replayEnv(t, 'interrupted');
  const L = new Coordinator(env, 'new (interrupted)', 'lightweight', LIGHT_ROLES);
  const { p, taskPath } = env;
  const selected = parsed(p.run(['verify', 'select', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix']));
  assert.equal(selected.status, 0, selected.raw);
  const ids = selected.out.run.map(item => item.command_id);
  const n = ids.length;
  assert.ok(n >= 2, 'the fixture runs at least two commands: ' + ids.join());
  const context = L.write('.scratch/context.json', { tools: { node: '26.0.0' } });
  control(p.root, 'block', ids[1]);
  const child = spawn(process.execPath, [RUNTIME, 'verify', 'run', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix', '--context', context, '--annotations', L.write('.scratch/annotations-1.json', { device: expandedPlannedDevice() })],
    { cwd: p.root, env: p.env, stdio: ['ignore', 'ignore', 'ignore'] });
  const deadline = Date.now() + 60000;
  while (!executionIds(p.root).includes(ids[1])) {
    assert.ok(Date.now() < deadline && child.exitCode === null, 'the runtime did not reach ' + ids[1]);
    await delay(50);
  }
  child.kill('SIGKILL');
  await once(child, 'exit');
  releaseChecks(p.root);
  await delay(600);
  unlinkSync(join(p.root, '.scratch/exec', 'block-' + ids[1]));
  const interruptedAt = executions(p.root).length;
  assert.deepEqual(executionIds(p.root), ids.slice(0, 2), 'one command finished and the next started when the run was cut off');

  const retried = parsed(p.run(['verify', 'run', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix', '--context', context, '--annotations', '.scratch/annotations-1.json']));
  assert.equal(retried.out?.status, 'resumed', retried.raw);
  assert.equal(executions(p.root).length - interruptedAt, n - 1, 'the retry runs the n-1 commands that did not finish');
  assert.deepEqual(executionIds(p.root).slice(interruptedAt), ids.slice(1), 'and never the finished one again');
  const afterRetry = executions(p.root).length;
  // A snapshot whose device cases are only planned is not verified: a rerun asks for --rerun instead of claiming it is done.
  const planned = parsed(p.run(['verify', 'run', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix', '--context', context, '--annotations', '.scratch/annotations-1.json']));
  assert.equal(planned.status, 3, planned.raw);
  assert.equal(planned.out.code, 'failed-evidence-exists');
  // The device step completes it with zero executions; after that a rerun is already verified.
  const fingerprint = readTaskJson(p, taskPath, retried.out.evidence_path).content.fingerprint;
  const passing = L.write('.scratch/annotations-2.json', { device: expandedPassingDevice(fingerprint) });
  const completed = parsed(p.run(['verify', 'run', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix', '--context', context, '--prior', inTask(taskPath, retried.out.evidence_path), '--annotations', passing]));
  assert.equal(completed.status, 0, completed.raw);
  assert.equal(executions(p.root).length, afterRetry, 'the device step executed nothing');
  const again = parsed(p.run(['verify', 'run', taskPath, '--decisions', L.decisionsFile(), '--shell', 'posix', '--context', context, '--prior', inTask(taskPath, retried.out.evidence_path), '--annotations', passing]));
  assert.equal(again.out?.status, 'already-verified', again.raw);
  assert.equal(executions(p.root).length, afterRetry, 'a rerun on the same snapshot executes nothing');

  console.log(`\nInterrupted row: n=${n}, finished before the cut=1, retry executed ${afterRetry - interruptedAt}, device step executed 0, rerun executed 0 (verify run calls: 5)\n`);
});
