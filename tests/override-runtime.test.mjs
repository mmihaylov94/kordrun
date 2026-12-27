// Task overrides in the runtime (checklist rows 1-3, 11, 12; T-02, T-05, T-07, T-08, T-09, T-10, T-11, L-01, L-02; Minor 5, 7;
// C3): `runtime override <task-dir> --input <file>`, the stored-only task-override record, the config-resolution phase
// `override`, supersession, the evidence-hash precondition, `record --input` rejection, blocked_roles, concurrency refusal on
// new events only, and the local-commit rules of the recorder, delivery-context and ci-readiness. Isolated temporary
// repositories only; both test guards on; no network, Claude or services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { hostname, uptime } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProject, RUNTIME, assertNoneIn, readTree } from './runtime-fixtures.mjs';
// A namespace import: the F001 helpers (lockProcessSpace, sameProcessSpace) are read through it so that this file also loads
// against code that lacks them, and the lock tests then fail on behaviour instead of at import time.
import * as taskRecord from '../tools/workflow/task-record.mjs';
import { verificationProject } from './verification-fixtures.mjs';
import { isolate, sha256Hex, LOCAL_COMMIT_NOTE } from './step5-fixtures.mjs';

const { taskWriteLockPath } = taskRecord;
const INSTRUCTION = 'Deliver as a local commit only; do not push or open a pull request.';
const CONCURRENCY_MESSAGE = /concurrency cap: \d+ active (agents|implementers) exceed max_(active_agents|implementers) \d+/;

function project(t, options) {
  const p = createProject(t, options);
  isolate(p);
  return p;
}
/** Start a configured task whose prompt contains the instruction sentence (plus a second paragraph for further quotes). */
function started(t, { slug = 'ovr', prompt = INSTRUCTION + '\n\nUse at most one agent at a time.\r\nAdd the workflow-validate check.\n' } = {}) {
  const p = project(t);
  const file = join(p.dir, 'instruction.md');
  writeFileSync(file, prompt);
  const task = p.start(slug, [], { prompt: file });
  return { p, taskPath: task.taskPath, task };
}
/** A configured project that declares commands (so /task/extra_verification can name one), with a clarification file holding `text`. */
function withCommands(t, text) {
  const env = verificationProject(t, { slug: 'ovr-commands' });
  isolate(env.p);
  env.p.write(`${env.taskPath}/clarifications/001.md`, text);
  return env;
}
/** Run `runtime override` with `input`; returns { status, body, out }. */
function override(p, taskPath, input, { raw = null, options = {} } = {}) {
  p.write('.scratch/override.json', raw ?? JSON.stringify(input));
  const result = p.run(['override', taskPath, '--input', '.scratch/override.json'], options);
  let body = null;
  try { body = JSON.parse(result.stdout); } catch { /* the test asserts on shape where it matters */ }
  return { ...result, body };
}
const ask = (pointer, value, quote = INSTRUCTION, evidence_path = 'prompts/001.md') => ({ pointer, value, evidence_path, quote });
const LOCAL = ask('/task/delivery_mode', 'local-commit');
const types = (p, taskPath) => p.records(taskPath).map(record => record.event.type);
const recordEvent = (p, taskPath, event) => { p.write('.scratch/event.json', JSON.stringify(event)); return p.run(['record', taskPath, '--input', '.scratch/event.json']); };
function dispatch(p, taskPath, id, worker, role) {
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt ' + id + '\n');
  return recordEvent(p, taskPath, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md` });
}

// ---------------------------------------------------------------------------------------------------------------
// Recording

test('OV-01 / T-08 a recorded local-commit override writes a task-override record, a phase-override resolution and the pinned output', t => {
  const { p, taskPath } = started(t);
  const before = types(p, taskPath);
  const result = override(p, taskPath, LOCAL);
  assert.equal(result.status, 0, result.out);
  const body = result.body;
  assert.equal(body.kind, 'kordrun-override');
  assert.equal(body.schema_version, 1);
  assert.equal(body.ok, true);
  assert.equal(body.override_id, 'O001');
  assert.deepEqual(Object.keys(body).filter(key => ['kind', 'schema_version', 'ok', 'override_id', 'record', 'resolution_record', 'applied_overrides', 'superseded_overrides', 'blocked_roles', 'diagnostics'].includes(key)).sort(),
    ['applied_overrides', 'blocked_roles', 'diagnostics', 'kind', 'ok', 'override_id', 'record', 'resolution_record', 'schema_version', 'superseded_overrides']);
  assert.deepEqual(types(p, taskPath), [...before, 'task-override', 'config-resolution']);

  const records = p.records(taskPath);
  const overrideRecord = records.at(-2), resolutionRecord = records.at(-1);
  assert.deepEqual(overrideRecord.event, {
    type: 'task-override', override_id: 'O001', pointer: '/task/delivery_mode', value: 'local-commit', source: 'user-instruction',
    evidence_path: 'prompts/001.md', quote_sha256: sha256Hex(INSTRUCTION), supersedes: null
  });
  assert.equal(overrideRecord.evidence.path, 'prompts/001.md', 'the record evidence hashes the instruction file');
  assert.equal(overrideRecord.evidence.sha256.length, 64);
  assert.equal(resolutionRecord.event.phase, 'override');
  assert.ok(resolutionRecord.event.changed_sources.includes('task-overrides'));
  assert.match(body.record, /records\/\d{6}\.json$/);
  assert.match(body.resolution_record, /records\/\d{6}\.json$/);
  assert.ok(existsSync(join(p.root, body.record)) && existsSync(join(p.root, body.resolution_record)));
  assert.deepEqual(body.applied_overrides.map(entry => [entry.pointer, entry.value]), [['/task/delivery_mode', 'local-commit']]);
  assert.deepEqual(body.superseded_overrides, []);
  assert.deepEqual(body.blocked_roles, []);
  const evidence = p.evidence(taskPath, resolutionRecord);
  assert.equal(evidence.resolution.effective.task.delivery_mode, 'local-commit');
  assert.ok(evidence.resolution.sources.some(source => source.layer === 'task' || source.label === 'task-overrides' || /prompts\/001\.md/.test(JSON.stringify(source))), 'the instruction file is a recorded source');
});

test('OV-02 the quote is checked verbatim after CRLF to LF normalization, in the instruction file only', t => {
  const { p, taskPath } = started(t);
  const snapshot = () => ({ files: p.taskFiles(taskPath), head: p.git('rev-parse', 'HEAD') });
  const before = snapshot();
  const missing = override(p, taskPath, ask('/task/delivery_mode', 'local-commit', 'Deliver as a LOCAL commit only'));
  assert.equal(missing.status, 2, missing.out);
  assert.equal(missing.body.ok, false);
  assert.equal(missing.body.diagnostics[0].code, 'override-quote-not-found');
  assert.deepEqual(snapshot(), before, 'a rejected quote writes nothing');
  // A quote spanning the CRLF line break matches the LF-normalized text (the file has CRLF between the last two sentences).
  const crlf = override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one agent at a time.\nAdd the workflow-validate check.'));
  assert.equal(crlf.status, 0, 'a quote with LF where the file has CRLF is found: ' + crlf.out);
  const crlfFile = override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one agent at a time.\r\nAdd the workflow-validate check.'));
  assert.equal(crlfFile.status, 0, 'a quote with CRLF is normalized too: ' + crlfFile.out);
});

test('OV-03 invalid input is exit 2 with a coded diagnostic and nothing written', t => {
  const { p, taskPath } = started(t);
  const before = p.taskFiles(taskPath);
  const code = result => result.body?.diagnostics?.[0]?.code;
  const cases = [
    ['no --input', () => { const r = p.run(['override', taskPath]); return { ...r, body: JSON.parse(r.stdout) }; }, 'usage'],
    ['not json', () => override(p, taskPath, null, { raw: '{nope' }), 'override-input'],
    ['an array', () => override(p, taskPath, null, { raw: '[]' }), 'override-input'],
    ['an extra key', () => override(p, taskPath, { ...LOCAL, extra: 1 }), 'override-input'],
    ['a missing key', () => override(p, taskPath, { pointer: LOCAL.pointer, value: LOCAL.value, evidence_path: LOCAL.evidence_path }), 'override-input'],
    ['an empty quote', () => override(p, taskPath, { ...LOCAL, quote: '' }), 'override-input'],
    ['a quote over 2000 characters', () => override(p, taskPath, { ...LOCAL, quote: 'x'.repeat(2001) }), 'override-input'],
    ['task.json as evidence', () => override(p, taskPath, { ...LOCAL, evidence_path: 'task.json', quote: 'workflow' }), 'override-evidence-path'],
    ['status.md as evidence', () => override(p, taskPath, { ...LOCAL, evidence_path: 'status.md', quote: 'Task' }), 'override-evidence-path'],
    ['a record as evidence', () => override(p, taskPath, { ...LOCAL, evidence_path: 'records/000001.json', quote: 'task' }), 'override-evidence-path'],
    ['a missing evidence file', () => override(p, taskPath, { ...LOCAL, evidence_path: 'prompts/999.md' }), 'override-evidence-path'],
    ['an evidence path leaving the task', () => override(p, taskPath, { ...LOCAL, evidence_path: '../../README.md', quote: 'Runtime fixture' }), 'override-evidence-path']
  ];
  for (const [label, run, expected] of cases) {
    const result = run();
    assert.equal(result.status, 2, `${label}: ${result.out}`);
    assert.equal(code(result), expected, label);
    assert.deepEqual(p.taskFiles(taskPath), before, `${label}: nothing written`);
  }
});

test('OV-04 / T-08, T-10 the loader rejects forbidden overrides with exit 1, loader diagnostics and nothing written', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nmerge it\nuse five agents\nskip the critique\nRaise to 99\n' });
  const before = p.taskFiles(taskPath);
  const rejected = [
    ['pull-request delivery', ask('/task/delivery_mode', 'pull-request')],
    ['merge delivery', ask('/task/delivery_mode', 'merge', 'merge it')],
    ['a raised concurrency cap', ask('/concurrency/max_active_agents', 5, 'use five agents')],
    ['an unknown field', ask('/task/skip_critique', true, 'skip the critique')],
    ['a removal in extra_verification', ask('/task/extra_verification', ['!workflow-validate'], 'Raise to 99')],
    ['an unknown check id', ask('/task/extra_verification', ['no-such-check'], 'Raise to 99')],
    ['a forbidden field', ask('/verification/rules', [], 'Raise to 99')],
    ['a max_turns above the resolved value', ask('/agents/profiles/planner/max_turns', 99, 'Raise to 99')],
    ['a cap of zero', ask('/concurrency/max_implementers', 0, 'Raise to 99')],
    ['a null value', ask('/task/delivery_mode', null)]
  ];
  for (const [label, input] of rejected) {
    const result = override(p, taskPath, input);
    assert.equal(result.status, 1, `${label}: ${result.out}`);
    assert.equal(result.body.ok, false, label);
    assert.ok(result.body.diagnostics.length > 0 && result.body.diagnostics.every(item => typeof item.code === 'string' && typeof item.message === 'string'), label);
    assert.equal(result.body.override_id, null, label);
    assert.deepEqual(p.taskFiles(taskPath), before, `${label}: a loader rejection writes nothing`);
  }
  const cap = override(p, taskPath, ask('/concurrency/max_active_agents', 5, 'use five agents'));
  assert.match(cap.body.diagnostics.map(item => item.message).join('\n'), /exceeds|cap/i);
});

test('OV-05 / T-02, T-05, T-07, T-09 valid narrowings are recorded: a lower cap, a lower max_turns, a model change and extra verification', t => {
  const { p, taskPath } = withCommands(t, 'Use one implementer.\nUse haiku for the docs updater.\nAdd lint.\nLimit docs turns.\n');
  const clarification = 'clarifications/001.md';
  const record = (input, label) => {
    const result = override(p, taskPath, { ...input, evidence_path: clarification });
    assert.equal(result.status, 0, `${label}: ${result.out}`);
    return result.body;
  };
  const lowered = record(ask('/concurrency/max_implementers', 1, 'Use one implementer.'), 'T-02');
  assert.equal(lowered.override_id, 'O001');
  assert.deepEqual(lowered.applied_overrides.map(entry => [entry.pointer, entry.value]), [['/concurrency/max_implementers', 1]]);
  const turns = record(ask('/agents/profiles/docs-updater/max_turns', 10, 'Limit docs turns.'), 'T-05');
  assert.equal(turns.override_id, 'O002');
  const model = record(ask('/agents/profiles/docs-updater/model', 'haiku', 'Use haiku for the docs updater.'), 'T-07');
  assert.equal(model.override_id, 'O003');
  const extra = record(ask('/task/extra_verification', ['lint'], 'Add lint.'), 'T-09');
  assert.equal(extra.override_id, 'O004');
  const latest = p.configRecords(taskPath).at(-1);
  const evidence = p.evidence(taskPath, latest).resolution;
  assert.equal(evidence.effective.concurrency.max_implementers, 1);
  assert.equal(evidence.effective.profiles.effective['docs-updater'].max_turns, 10);
  assert.deepEqual(evidence.applied_overrides.filter(entry => entry.layer === 'task' && entry.source === 'user-instruction').map(entry => entry.pointer).sort(),
    ['/agents/profiles/docs-updater/max_turns', '/agents/profiles/docs-updater/model', '/concurrency/max_implementers', '/task/extra_verification']);
  assert.deepEqual(p.records(taskPath).filter(item => item.event.type === 'task-override').map(item => item.event.override_id), ['O001', 'O002', 'O003', 'O004']);
  // Unknown ids and removal syntax are loader errors (T-09), recorded nowhere.
  const before = p.taskFiles(taskPath);
  for (const value of [['no-such-command'], ['!lint']]) {
    const rejected = override(p, taskPath, { ...ask('/task/extra_verification', value, 'Add lint.'), evidence_path: clarification });
    assert.equal(rejected.status, 1, JSON.stringify(value) + ': ' + rejected.out);
  }
  assert.deepEqual(p.taskFiles(taskPath), before);
});

test('OV-06 / L-02 a later narrowing of the same pointer supersedes the earlier one; a raise above the resolved lower layers is rejected and nothing changes', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nOne agent.\nTwo agents.\nSix agents.\nOne implementer.\n' });
  // The project caps (3 agents, 2 implementers) must stay consistent: lower the implementers first.
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'One implementer.')).status, 0);
  const first = override(p, taskPath, ask('/concurrency/max_active_agents', 2, 'Two agents.'));
  assert.equal(first.status, 0, first.out);
  const second = override(p, taskPath, ask('/concurrency/max_active_agents', 1, 'One agent.'));
  assert.equal(second.status, 0, second.out);
  assert.equal(second.body.override_id, 'O003');
  assert.deepEqual(second.body.applied_overrides.filter(entry => entry.pointer === '/concurrency/max_active_agents').map(entry => entry.value), [1]);
  assert.deepEqual(second.body.superseded_overrides.map(entry => [entry.pointer, entry.value]), [['/concurrency/max_active_agents', 2]]);
  const stored = p.records(taskPath).filter(item => item.event.type === 'task-override');
  assert.deepEqual(stored.map(item => [item.event.override_id, item.event.supersedes]), [['O001', null], ['O002', null], ['O003', 'O002']]);
  const before = p.taskFiles(taskPath);
  const raise = override(p, taskPath, ask('/concurrency/max_active_agents', 6, 'Six agents.'));
  assert.equal(raise.status, 1, 'a raise above the resolved lower layers is rejected, not ignored: ' + raise.out);
  assert.deepEqual(p.taskFiles(taskPath), before);
  const latest = p.evidence(taskPath, p.configRecords(taskPath).at(-1)).resolution;
  assert.equal(latest.effective.concurrency.max_active_agents, 1, 'the rejected raise changed nothing');
});

test('OV-07 / T-09, L-01 extra_verification overrides are additive: several entries accumulate and none supersedes another', t => {
  const { p, taskPath } = withCommands(t, 'Check lint.\nCheck build.\n');
  const add = (id, quote) => override(p, taskPath, { ...ask('/task/extra_verification', [id], quote), evidence_path: 'clarifications/001.md' });
  const a = add('lint', 'Check lint.');
  assert.equal(a.status, 0, a.out);
  const b = add('build', 'Check build.');
  assert.equal(b.status, 0, b.out);
  const stored = p.records(taskPath).filter(item => item.event.type === 'task-override');
  assert.deepEqual(stored.map(item => [item.event.override_id, item.event.supersedes]), [['O001', null], ['O002', null]]);
  assert.deepEqual(b.body.superseded_overrides, []);
  assert.equal(b.body.applied_overrides.filter(entry => entry.pointer === '/task/extra_verification').length, 2);
});

// ---------------------------------------------------------------------------------------------------------------
// Preconditions

test('OV-08 the override command refuses unconfigured, changed-unresolved and unknown tasks with exit 3', t => {
  const unconfigured = project(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  const legacy = unconfigured.run(['override', 'docs/tasks/2026-12-01-nothing', '--input', '.scratch/o.json']);
  unconfigured.write('.scratch/o.json', JSON.stringify(LOCAL));
  const refused = unconfigured.run(['override', 'docs/tasks/2026-12-01-nothing', '--input', '.scratch/o.json']);
  assert.notEqual(refused.status, 0, legacy.out);
  assert.match(refused.out, /not-configured|task-invalid|not a configured|configured/);

  const { p, taskPath } = started(t, { slug: 'precondition' });
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed after start';
  p.commitConfig(config);
  const before = p.taskFiles(taskPath);
  const changed = override(p, taskPath, LOCAL);
  assert.equal(changed.status, 3, changed.out);
  assert.equal(JSON.parse(changed.stdout).code, 'config-changed-unresolved');
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(p.ok(['resume', taskPath]).status, 0);
  assert.equal(override(p, taskPath, LOCAL).status, 0, 'after resume the override is recorded');
});

test('OV-09 a changed instruction file of a recorded override is the override-evidence-changed precondition (exit 3), and the file is never rewritten', t => {
  const { p, taskPath } = started(t);
  assert.equal(override(p, taskPath, LOCAL).status, 0);
  const promptPath = join(p.root, taskPath, 'prompts', '001.md');
  const original = readFileSync(promptPath);
  writeFileSync(promptPath, original.toString('utf8') + 'Added later.\n');
  for (const args of [['resume', taskPath], ['override', taskPath, '--input', '.scratch/override.json']]) {
    p.write('.scratch/override.json', JSON.stringify(ask('/concurrency/max_implementers', 1)));
    const result = p.run(args);
    assert.equal(result.status, 3, `${args[0]}: ${result.out}`);
    const body = JSON.parse(result.stdout);
    assert.equal(body.kind, 'kordrun-precondition', args[0]);
    assert.equal(body.code, 'override-evidence-changed', args[0]);
  }
  for (const args of [['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-x'], ['delivery-context', taskPath]]) {
    const result = p.run(args);
    assert.notEqual(result.status, 0, `${args[0]} must not decide on changed override evidence: ${result.out}`);
    assert.match(result.out, /override-evidence-changed|task override O001/, args[0]);
  }
  const before = p.taskFiles(taskPath);
  const refused = recordEvent(p, taskPath, { type: 'checkpoint', stage: 'plan', next_action: 'Continue', open_items: [] });
  assert.notEqual(refused.status, 0);
  assert.match(refused.out, /override-evidence-changed|task override O001/);
  assert.deepEqual(p.taskFiles(taskPath), before, 'record must leave the entire task untouched');
  assert.equal(readFileSync(promptPath, 'utf8'), original.toString('utf8') + 'Added later.\n', 'the runtime did not rewrite the instruction file');
  writeFileSync(promptPath, original);
  assert.equal(p.run(['resume', taskPath]).status, 0, 'restored from git: resume works again');
});

test('OV-10 record --input rejects a task-override record: overrides are written only by the runtime', t => {
  const { p, taskPath } = started(t);
  const before = p.taskFiles(taskPath);
  const forged = recordEvent(p, taskPath, { type: 'task-override', override_id: 'O001', pointer: '/task/delivery_mode', value: 'local-commit', source: 'user-instruction',
    evidence_path: 'prompts/001.md', quote_sha256: sha256Hex(INSTRUCTION), supersedes: null });
  assert.equal(forged.status, 1, forged.out);
  assert.match(forged.out, /Task overrides are written only by the runtime\./);
  assert.deepEqual(p.taskFiles(taskPath), before);
});

// ---------------------------------------------------------------------------------------------------------------
// Minor 5 / C3 blocked roles, Minor 7 override then dispatch-profile then resume in a new process

test('OV-11 / C3 a max_turns cap below the installed definition blocks that role in blocked_roles and in dispatch-profile', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nLimit the docs updater to ten turns.\n' });
  const result = override(p, taskPath, ask('/agents/profiles/docs-updater/max_turns', 10, 'Limit the docs updater to ten turns.'));
  assert.equal(result.status, 0, result.out);
  assert.equal(result.body.ok, true);
  const blocked = result.body.blocked_roles.find(item => item.role === 'docs-updater');
  assert.ok(blocked, JSON.stringify(result.body.blocked_roles));
  assert.equal(blocked.cap, 10);
  assert.ok(Number.isInteger(blocked.installed_max_turns) && blocked.installed_max_turns > 10, 'the installed definition is higher and cannot be lowered');
  assert.deepEqual(result.body.blocked_roles.filter(item => item.role !== 'docs-updater'), []);
  const profile = p.run(['dispatch-profile', taskPath, '--role', 'docs-updater', '--worker', 'W-docs']);
  assert.equal(profile.status, 1, profile.out);
  assert.equal(JSON.parse(profile.stdout).decision, 'blocked');
  assert.equal(p.run(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-plan']).status, 0, 'other roles are unaffected');
});

test('OV-12 / Minor 7 an override after start changes dispatch-profile, and resume in a new process re-applies it without appending', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nUse haiku for the docs updater.\n' });
  const profileOf = () => JSON.parse(p.ok(['dispatch-profile', taskPath, '--role', 'docs-updater', '--worker', 'W-docs']).stdout);
  const before = profileOf();
  assert.notEqual(before.profile_evidence?.configured?.model ?? before.configured?.model, 'haiku');
  const result = override(p, taskPath, ask('/agents/profiles/docs-updater/model', 'haiku', 'Use haiku for the docs updater.'));
  assert.equal(result.status, 0, result.out);
  const after = profileOf();
  assert.match(JSON.stringify(after), /haiku/, 'the override is reflected in the profile decision');
  assert.doesNotMatch(JSON.stringify(before), /haiku/);
  const recordsBefore = p.records(taskPath).length;
  const resumed = p.json(['resume', taskPath]);
  assert.equal(resumed.configuration.status, 'unchanged', 'a recorded override is not a change');
  assert.deepEqual(resumed.configuration.overrides.applied.map(entry => entry.pointer), ['/agents/profiles/docs-updater/model']);
  assert.deepEqual(resumed.configuration.overrides.superseded, []);
  assert.equal(p.records(taskPath).length, recordsBefore);
  assert.deepEqual(profileOf(), after, 'a new process decides the same');
});

// ---------------------------------------------------------------------------------------------------------------
// Concurrency refusal on new events only

test('OV-13 recorder concurrency: a new dispatch beyond max_active_agents or max_implementers is refused with the pinned message and nothing written', t => {
  const { p, taskPath } = started(t);
  for (const [id, worker] of [['D001', 'W-a'], ['D002', 'W-b'], ['D003', 'W-c']]) {
    const result = dispatch(p, taskPath, id, worker, 'helper');
    assert.equal(result.status, 0, result.out);
  }
  p.write(`${taskPath}/agents/D004-prompt.md`, 'Prompt D004\n');
  const before = p.taskFiles(taskPath);
  const fourth = dispatch(p, taskPath, 'D004', 'W-d', 'helper');
  assert.equal(fourth.status, 1, fourth.out);
  assert.match(fourth.out, /concurrency cap: 4 active agents exceed max_active_agents 3/);
  assert.deepEqual(p.taskFiles(taskPath), before, 'a refused dispatch writes nothing');
  // A finished worker frees a slot.
  p.write(`${taskPath}/agents/D001-result.md`, 'Done.\n');
  assert.equal(recordEvent(p, taskPath, { type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md' }).status, 0);
  assert.equal(dispatch(p, taskPath, 'D004', 'W-d', 'helper').status, 0);

  const q = started(t, { slug: 'implementers' });
  assert.equal(dispatch(q.p, q.taskPath, 'D001', 'W-i1', 'team:implementer').status, 0);
  assert.equal(dispatch(q.p, q.taskPath, 'D002', 'W-i2', 'implementer').status, 0);
  const third = dispatch(q.p, q.taskPath, 'D003', 'W-i3', 'team:implementer');
  assert.equal(third.status, 1, third.out);
  assert.match(third.out, /concurrency cap: 3 active implementers exceed max_implementers 2/);
  assert.equal(dispatch(q.p, q.taskPath, 'D003', 'W-r', 'reviewer').status, 0, 'a non-implementer still fits the agent cap');
});

test('OV-14 the caps use the latest resolution (an override), and historical records are unaffected: replay, resume, results and reports still work', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nOne agent at a time.\n' });
  assert.equal(dispatch(p, taskPath, 'D001', 'W-a', 'helper').status, 0);
  assert.equal(dispatch(p, taskPath, 'D002', 'W-b', 'helper').status, 0);
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'One agent at a time.')).status, 0);
  const lowered = override(p, taskPath, ask('/concurrency/max_active_agents', 1, 'One agent at a time.'));
  assert.equal(lowered.status, 0, lowered.out);
  const refused = dispatch(p, taskPath, 'D003', 'W-c', 'helper');
  assert.equal(refused.status, 1, refused.out);
  assert.match(refused.out, /concurrency cap: 3 active agents exceed max_active_agents 1/);
  // The two historical active dispatches exceed the new cap but are never re-checked.
  assert.equal(p.run(['resume', taskPath]).status, 0);
  assert.equal(p.run(['report', taskPath]).status, 0);
  p.write(`${taskPath}/agents/D001-result.md`, 'Done.\n');
  p.write(`${taskPath}/agents/D002-result.md`, 'Done.\n');
  assert.equal(recordEvent(p, taskPath, { type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md' }).status, 0, 'results of existing dispatches are accepted');
  assert.equal(recordEvent(p, taskPath, { type: 'result', dispatch_id: 'D002', outcome: 'completed', result_path: 'agents/D002-result.md' }).status, 0);
  assert.equal(dispatch(p, taskPath, 'D003', 'W-c', 'helper').status, 0, 'one active agent fits the cap of one');
  assert.equal(dispatch(p, taskPath, 'D004', 'W-d', 'helper').status, 1);
});

test('OV-15 the concurrency rules apply to configured tasks only: an unconfigured task records any number of dispatches', t => {
  const p = project(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  const task = p.start('unconfigured-dispatch');
  for (const index of [1, 2, 3, 4, 5]) {
    const id = 'D00' + index;
    p.write(`${task.taskPath}/agents/${id}-prompt.md`, 'Prompt ' + id + '\n');
    p.write('.scratch/event.json', JSON.stringify({ type: 'dispatch', dispatch_id: id, worker_id: 'W-' + index, mode: 'new', role: 'helper', prompt_path: `agents/${id}-prompt.md` }));
    // An unconfigured task keeps its handwritten views until they are adopted explicitly.
    const result = p.run(['record', task.taskPath, '--input', '.scratch/event.json', ...(index === 1 ? ['--adopt-legacy'] : [])]);
    assert.equal(result.status, 0, result.out);
    assert.doesNotMatch(result.out, CONCURRENCY_MESSAGE);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Local-commit mode: delivery-context, the recorder, ci-readiness

test('OV-16 / T-08 delivery-context always reports delivery_mode; local-commit gives argv {} and the pinned note', t => {
  const { p, taskPath } = started(t);
  // The fixture remote is not a GitHub URL, so the pull-request context reports problems (exit 1); the mode and the argv are still reported.
  const normal = JSON.parse(p.run(['delivery-context', taskPath]).stdout);
  assert.equal(normal.delivery_mode, 'pull-request');
  assert.equal(Object.hasOwn(normal, 'note'), false);
  assert.notDeepEqual(normal.argv, {});
  assert.equal(override(p, taskPath, LOCAL).status, 0);
  const local = JSON.parse(p.run(['delivery-context', taskPath]).stdout);
  assert.equal(local.delivery_mode, 'local-commit');
  assert.deepEqual(local.argv, {});
  assert.equal(local.note, LOCAL_COMMIT_NOTE);
  assert.equal(local.task.path, taskPath);
});

test('OV-17 / T-08 a local-commit task accepts only local-complete delivery records', t => {
  const { p, taskPath } = started(t);
  p.write(`${taskPath}/delivered.md`, 'Evidence.\n');
  assert.equal(override(p, taskPath, LOCAL).status, 0);
  const published = { type: 'delivery', state: 'published', head_sha: 'a'.repeat(40), pr_url: 'https://github.com/owner/rt-demo/pull/1', open_items: ['CI'], evidence_path: 'delivered.md' };
  for (const state of ['published', 'ready', 'merged']) {
    const before = p.taskFiles(taskPath);
    const refused = recordEvent(p, taskPath, { ...published, state });
    assert.equal(refused.status, 1, `${state}: ${refused.out}`);
    assert.match(refused.out, /local-commit task: only local-complete delivery is allowed/);
    assert.deepEqual(p.taskFiles(taskPath), before, state);
  }
  const accepted = recordEvent(p, taskPath, { type: 'delivery', state: 'local-complete', evidence_path: 'delivered.md', open_items: [] });
  assert.equal(accepted.status, 0, accepted.out);
  assert.match(readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'), /Local work complete; not published/);
});

test('OV-18 a pull-request task still accepts every delivery state', t => {
  const { p, taskPath } = started(t);
  p.write(`${taskPath}/delivered.md`, 'Evidence.\n');
  const result = recordEvent(p, taskPath, { type: 'delivery', state: 'published', head_sha: 'a'.repeat(40), pr_url: 'https://github.com/owner/rt-demo/pull/1', open_items: ['CI'], evidence_path: 'delivered.md' });
  assert.equal(result.status, 0, result.out);
});

test('OV-19 / T-08 ci-readiness on a local-commit task is blocked with reason code local-commit, without reading the bundle', t => {
  const { p, taskPath } = started(t);
  assert.equal(override(p, taskPath, LOCAL).status, 0);
  const missingBundle = p.run(['ci-readiness', taskPath, '--input', 'does-not-exist.json']);
  assert.equal(missingBundle.status, 1, missingBundle.out);
  const body = JSON.parse(missingBundle.stdout);
  assert.equal(body.decision, 'blocked');
  assert.equal(body.ready, false);
  assert.ok(JSON.stringify(body.reasons ?? body).includes('local-commit'), JSON.stringify(body));
  assert.ok(missingBundle.stdout.includes(LOCAL_COMMIT_NOTE));
  // A pull-request task still needs a valid bundle (a missing one is invalid input, exit 2).
  const q = started(t, { slug: 'normal-ci' });
  assert.equal(q.p.run(['ci-readiness', q.taskPath, '--input', 'does-not-exist.json']).status, 2);
});

test('OV-20 the skills tell the agent to record overrides and to stop at a local commit', () => {
  const root = join(process.cwd(), 'plugin', 'skills');
  const texts = ['task', 'bug'].map(name => readFileSync(join(root, name, 'SKILL.md'), 'utf8'));
  for (const text of texts) {
    assert.match(text, /runtime override|override <task/);
    assert.match(text, /local-commit|local commit/);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Repair S2: a failure between the task-override record and its config-resolution record (simulated fault, test only).

const RECORD_FAULT = [
  "import fs from 'node:fs';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const target = process.env.KORDRUN_TEST_FAIL_RECORD;",
  "const real = fs.writeFileSync;",
  "fs.writeFileSync = function writeFileSync(path, ...rest) {",
  "  if (target && String(path).split(String.fromCharCode(92)).join('/').endsWith('/records/' + target)) {",
  "    throw Object.assign(new Error('EIO: simulated write failure'), { code: 'EIO' });",
  "  }",
  "  return real.call(this, path, ...rest);",
  "};",
  "syncBuiltinESMExports();",
  ""
].join('\n');

test('OV-21 / S2 an override interrupted before its resolution record is never applied; resume and a retried override recover without manual cleanup', t => {
  const { p, taskPath } = started(t);
  const preload = join(p.dir, 'record-fault.mjs');
  writeFileSync(preload, RECORD_FAULT);
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  const failed = p.run(['override', taskPath, '--input', '.scratch/override.json'], { nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_TEST_FAIL_RECORD: '000003.json' } });
  assert.notEqual(failed.status, 0, failed.out);
  assert.match(failed.out, /simulated write failure/);
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override'], 'the immutable override record stays; no resolution record');
  assert.equal(existsSync(join(p.root, taskPath, 'config', '002-resolution.json')), false, 'no unreferenced resolution evidence is left behind');

  // Not applied: resume finds nothing changed and the task still delivers by pull request.
  const resumed = p.run(['resume', taskPath]);
  assert.equal(resumed.status, 0, resumed.out);
  const summary = JSON.parse(resumed.stdout).configuration;
  assert.equal(summary.status, 'unchanged', JSON.stringify(summary));
  assert.ok(!JSON.stringify(summary.overrides.applied).includes('local-commit'), 'the interrupted override is not applied');
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'pull-request');

  // A retried override records the next identity and applies it; the task then ends with a local-complete delivery.
  const retried = override(p, taskPath, LOCAL);
  assert.equal(retried.status, 0, retried.out);
  assert.equal(retried.body.override_id, 'O002');
  assert.equal(retried.body.supersedes, null, 'an override that was never applied is not superseded');
  assert.equal(retried.body.set_aside_evidence, null, 'nothing was left behind to set aside');
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'task-override', 'config-resolution']);
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'local-commit');
  const again = JSON.parse(p.run(['resume', taskPath]).stdout).configuration;
  assert.equal(again.status, 'unchanged');
  const local = recordEvent(p, taskPath, { type: 'delivery', state: 'local-complete', evidence_path: 'prompts/001.md', open_items: [] });
  assert.equal(local.status, 0, local.out);
  assert.deepEqual(types(p, taskPath).slice(-1), ['delivery'], 'the local-complete delivery was recorded');

  // A separate task whose only override was interrupted still delivers by pull request: the recorder accepts and records a
  // published delivery (no override follows it).
  const q = started(t, { slug: 'ovr-interrupted-pr' });
  q.p.write('.scratch/override.json', JSON.stringify(LOCAL));
  const qFailed = q.p.run(['override', q.taskPath, '--input', '.scratch/override.json'], { nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_TEST_FAIL_RECORD: '000003.json' } });
  assert.notEqual(qFailed.status, 0, qFailed.out);
  const published = recordEvent(q.p, q.taskPath, { type: 'delivery', state: 'published', evidence_path: 'prompts/001.md', head_sha: 'a'.repeat(40), pr_url: 'https://github.com/o/r/pull/1', open_items: [] });
  assert.equal(published.status, 0, 'the recorder does not enforce the interrupted override: ' + published.out);
  assert.deepEqual(types(q.p, q.taskPath), ['config-resolution', 'task-override', 'delivery'], 'the published delivery was recorded');
  assert.equal(q.p.records(q.taskPath).at(-1).event.state, 'published');
});

// Repair R2-1: a process killed between the evidence write and its resolution record (no catch block runs).
const RECORD_KILL = RECORD_FAULT.replace("throw Object.assign(new Error('EIO: simulated write failure'), { code: 'EIO' });", 'process.exit(137);');

test('OV-22 / R2-1 resolution evidence left by a killed process is set aside with its bytes kept; a different override and a resume append recover', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  assert.notEqual(RECORD_KILL, RECORD_FAULT);
  const evidencePath = name => join(p.root, taskPath, 'config', name);
  const preload = join(p.dir, 'record-kill.mjs');
  writeFileSync(preload, RECORD_KILL);
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  const killed = p.run(['override', taskPath, '--input', '.scratch/override.json'], { nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_TEST_FAIL_RECORD: '000003.json' } });
  assert.equal(killed.status, 137, killed.out);
  // The kill state: an unapplied task-override record and config/002-resolution.json that no record references.
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override']);
  const orphan = readFileSync(evidencePath('002-resolution.json'), 'utf8');
  assert.match(orphan, /local-commit/, 'the left-behind evidence holds the interrupted resolution');
  assert.ok(existsSync(taskWriteLockPath(p.root, taskPath)), 'SF-1: the killed writer also left its task write lock behind');

  // A resume that appends nothing is unaffected; a different retried override sets the orphan aside and records normally.
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  // F5: the killed writer's pid is reported dead by a forced ESRCH (its number could have been reused by the runtime started here).
  const killedPid = JSON.parse(readFileSync(taskWriteLockPath(p.root, taskPath), 'utf8')).pid;
  const retried = override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.'), { options: killOutcome(p, 'ESRCH', killedPid) });
  assert.equal(retried.status, 0, retried.out);
  assert.equal(retried.body.override_id, 'O002');
  assert.equal(retried.body.set_aside_evidence, `${taskPath}/config/002-resolution.orphaned-1.json`);
  assert.match(retried.body.stale_lock, /^a stale write lock of task \S+ was taken over \(its process \d+ has exited; checked in the same process space\)$/, 'the dead writer\'s lock is taken over and reported');
  assert.equal(existsSync(taskWriteLockPath(p.root, taskPath)), false);
  assert.equal(readFileSync(evidencePath('002-resolution.orphaned-1.json'), 'utf8'), orphan, 'the orphan bytes are kept unchanged');
  assert.doesNotMatch(readFileSync(evidencePath('002-resolution.json'), 'utf8'), /local-commit/, 'the referenced evidence is the new resolution');
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'task-override', 'config-resolution']);
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'pull-request', 'the killed override is never applied');

  // appendConfigResolution: orphan evidence created directly at the next ordinal (003), with an earlier set-aside name taken.
  const direct = '{"orphan":"evidence of a resume killed before its record"}\n';
  p.write(`${taskPath}/config/003-resolution.json`, direct);
  p.write(`${taskPath}/config/003-resolution.orphaned-1.json`, 'taken\n');
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed after the kill';
  p.commitConfig(config);
  const appended = p.json(['resume', taskPath]).configuration;
  assert.equal(appended.status, 'appended', JSON.stringify(appended));
  assert.ok(appended.notes.some(note => note.includes(`${taskPath}/config/003-resolution.orphaned-2.json`)), JSON.stringify(appended.notes));
  assert.equal(readFileSync(evidencePath('003-resolution.orphaned-2.json'), 'utf8'), direct);
  assert.equal(readFileSync(evidencePath('003-resolution.orphaned-1.json'), 'utf8'), 'taken\n', 'an existing set-aside file is never overwritten');
  assert.match(readFileSync(evidencePath('003-resolution.json'), 'utf8'), /Renamed after the kill/);

  // Every hash check and the record validation still pass with the set-aside files present.
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(p.ok(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-plan']).status, 0);
  assert.equal(override(p, taskPath, LOCAL).status, 0, 'a later override records normally');
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'local-commit');
});

// ---------------------------------------------------------------------------------------------------------------
// Repair SF-1: the task write lock. A preload runs a second writer synchronously at the moment the first one has written its
// resolution evidence and is about to write its first record (test only), so the race is deterministic.

const SECOND_WRITER = [
  "import fs from 'node:fs';",
  "import { spawnSync } from 'node:child_process';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const spec = JSON.parse(process.env.KORDRUN_TEST_SECOND_WRITER);",
  "const real = fs.writeFileSync;",
  "let done = false;",
  "fs.writeFileSync = function writeFileSync(path, ...rest) {",
  "  if (!done && String(path).split(String.fromCharCode(92)).join('/').endsWith('/records/' + spec.record)) {",
  "    done = true;",
  "    const env = { ...process.env };",
  "    delete env.KORDRUN_TEST_SECOND_WRITER;",
  "    const second = spawnSync(process.execPath, spec.argv, { cwd: process.cwd(), env, encoding: 'utf8', timeout: 120000 });",
  "    real.call(fs, spec.out, JSON.stringify({ status: second.status, stdout: second.stdout, stderr: second.stderr }));",
  "  }",
  "  return real.call(this, path, ...rest);",
  "};",
  "syncBuiltinESMExports();",
  ""
].join('\n');

/**
 * Run `first` (runtime args) with the second writer `second` (runtime args) injected before record `record`; returns both results.
 * `firstPreloads` are extra modules the first writer is started with; `secondPreloads` the same for the second writer.
 */
function race(p, first, second, record, { firstPreloads = [], secondPreloads = [] } = {}) {
  const preload = join(p.dir, 'second-writer.mjs');
  writeFileSync(preload, SECOND_WRITER);
  const out = join(p.dir, 'second-writer-' + record + '.json');
  const imports = files => files.flatMap(file => ['--import', pathToFileURL(file).href]);
  const a = p.run(first, { nodeArgs: ['--import', pathToFileURL(preload).href, ...imports(firstPreloads)],
    env: { KORDRUN_TEST_SECOND_WRITER: JSON.stringify({ record, argv: [...imports(secondPreloads), RUNTIME, ...second], out }) } });
  assert.ok(existsSync(out), 'the second writer ran inside the first one\'s write: ' + a.out);
  return { a, b: JSON.parse(readFileSync(out, 'utf8')) };
}
const configNames = (p, taskPath) => readdirSync(join(p.root, taskPath, 'config')).sort();
/**
 * A refused write: exit 3, kordrun-precondition task-locked, the task path, "nothing was changed" and (F001) the recovery with the
 * redacted lock label; never the host name, the absolute lock path or the git directory. `phrase` keeps the held-lock wording
 * "Another Kordrun command is writing to task <path>" (the cases where a holder is known); `lock` is the absolute lock path.
 */
const expectLocked = (b, taskPath, { lock = null, phrase = true } = {}) => {
  assert.equal(b.status, 3, b.stdout + b.stderr);
  const body = JSON.parse(b.stdout);
  assert.equal(body.kind, 'kordrun-precondition');
  assert.equal(body.code, 'task-locked');
  assert.ok(body.message.includes(taskPath), body.message);
  if (phrase) assert.ok(body.message.includes('Another Kordrun command is writing to task ' + taskPath), body.message);
  assert.match(body.message, /nothing was changed/);
  assert.match(body.message, /retry/i, 'the recovery says to retry');
  assert.match(body.message, /remove\W{0,3}<git-dir>\/kordrun\/locks\/[0-9a-f]{24}\.lock/, 'the recovery names the lock by its label: ' + body.message);
  // F-D5: the claim file is named too, and the message says how to find <git-dir>.
  assert.match(body.message, /<git-dir>\/kordrun\/locks\/[0-9a-f]{24}\.lock\.takeover/, 'the recovery names the takeover claim file: ' + body.message);
  assert.ok(body.message.includes('git rev-parse --git-dir'), 'the recovery says how to find <git-dir>: ' + body.message);
  // F5: the runtime under test reports FAKE_HOST as its host name (useFakeHost), a unique token that cannot collide with the
  // fixed message words the way a real host name such as "machine" could.
  assert.ok(!(b.stdout + b.stderr).includes(FAKE_HOST), 'the host name is never printed');
  if (lock !== null) {
    assert.ok(body.message.includes('<git-dir>/kordrun/locks/' + basename(lock)), body.message);
    assert.ok(body.message.includes('<git-dir>/kordrun/locks/' + basename(lock) + '.takeover'), body.message);
    const gitDir = dirname(dirname(dirname(lock)));
    for (const form of [lock, lock.replaceAll('\\', '/'), gitDir, gitDir.replaceAll('\\', '/')]) assert.ok(!(b.stdout + b.stderr).includes(form), 'no absolute path: ' + form);
  }
  return body;
};

// ---------------------------------------------------------------------------------------------------------------
// F001: lock records and fake process spaces.

/** The first writer's process space is not this one: linux reads another boot_id, win32 and darwin report a boot an hour earlier. */
const HOLDER_SPACE = [
  "import fs from 'node:fs';",
  "import os from 'node:os';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const BOOT = '/proc/sys/kernel/random/boot_id';",
  "const realRead = fs.readFileSync;",
  "fs.readFileSync = function readFileSync(path, ...rest) {",
  "  if (process.platform === 'linux' && String(path) === BOOT) {",
  "    const text = 'f001f001-0000-4000-8000-000000000001' + String.fromCharCode(10);",
  "    return rest[0] && (typeof rest[0] === 'string' || rest[0].encoding) ? text : Buffer.from(text);",
  "  }",
  "  return realRead.call(this, path, ...rest);",
  "};",
  "if (process.platform !== 'linux') { const realUptime = os.uptime; os.uptime = () => realUptime.call(os) + 3600; }",
  "syncBuiltinESMExports();",
  ""
].join('\n');
/**
 * `process.kill(pid, 0)` reports the outcome the test dictates: by default ESRCH for the parent process (the first writer, as a
 * caller outside its PID space would see it); KORDRUN_TEST_KILL = { pid, code } names another pid and error code.
 */
const KILL_OUTCOME = [
  "const spec = process.env.KORDRUN_TEST_KILL ? JSON.parse(process.env.KORDRUN_TEST_KILL) : { pid: process.ppid, code: 'ESRCH' };",
  "const realKill = process.kill;",
  "process.kill = function kill(pid, signal) {",
  "  if (signal === 0 && Number(pid) === spec.pid) throw Object.assign(new Error('kill ' + spec.code), { code: spec.code, syscall: 'kill' });",
  "  return realKill.call(this, pid, signal);",
  "};",
  ""
].join('\n');
const preloadFile = (p, name, text) => { const file = join(p.dir, name); writeFileSync(file, text); return file; };

/** A real exited PID: for refusal cases only (a reuse of it can only make the runtime refuse more). Expected takeovers use killOutcome(). */
const deadPid = () => spawnSync(process.execPath, ['-e', '']).pid;
/**
 * F5: the runtime under test reports this unique host name (os.hostname is faked in every process of a project that called
 * useFakeHost), so the locks the tests build carry the same host and a leak of it into a message is detectable without
 * colliding with fixed message words.
 */
const FAKE_HOST = ['kordrun', 'host', 'canary', 'q4z8'].join('-');
const HOSTNAME_FAKE = [
  "import os from 'node:os';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "os.hostname = () => process.env.KORDRUN_TEST_HOSTNAME;",
  "syncBuiltinESMExports();",
  ""
].join('\n');
function useFakeHost(p) {
  const file = preloadFile(p, 'fake-hostname.mjs', HOSTNAME_FAKE);
  p.env.NODE_OPTIONS = [p.env.NODE_OPTIONS, '--import=' + pathToFileURL(file).href].filter(Boolean).join(' ');
  p.env.KORDRUN_TEST_HOSTNAME = FAKE_HOST;
  return p;
}
/** started() for the lock tests: the runtime reports FAKE_HOST. */
function startedLocked(t, options) { const result = started(t, options); useFakeHost(result.p); return result; }
/**
 * F5: run options under which process.kill(pid, 0) reports `code` (default ESRCH) for `pid`. The default pid is this test runner's:
 * it is alive, so it can never be the pid of the runtime process that is started (a just-exited pid could be reused by it).
 */
function killOutcome(p, code = 'ESRCH', pid = process.pid) {
  const file = preloadFile(p, 'kill-outcome.mjs', KILL_OUTCOME);
  return { nodeArgs: ['--import', pathToFileURL(file).href], env: { KORDRUN_TEST_KILL: JSON.stringify({ pid, code }) } };
}
const ownSpace = () => {
  assert.equal(typeof taskRecord.lockProcessSpace, 'function', 'task-record exports lockProcessSpace');
  return { ...taskRecord.lockProcessSpace(), host: FAKE_HOST };
};
/** This caller's process space with another boot: the owner ran elsewhere on the same host name. */
const otherBoot = space => (space.platform === 'linux' ? { ...space, boot_id: 'f001f001-0000-4000-8000-000000000002' } : { ...space, booted_at: space.booted_at + 3600 });
const lockRecord = (taskPath, over = {}) => JSON.stringify({ kind: 'kordrun-task-write-lock', schema_version: 2, task: taskPath, pid: process.pid,
  process_space: ownSpace(), created_at: new Date().toISOString(), token: 'test', ...over }) + '\n';
/** The pre-F001 record (schema 1: host and pid only). */
const oldLockRecord = (taskPath, pid, host = FAKE_HOST) => JSON.stringify({ kind: 'kordrun-task-write-lock', schema_version: 1, task: taskPath, pid, host,
  created_at: new Date().toISOString(), token: 'test' }) + '\n';
const placeLock = (lock, text) => { mkdirSync(dirname(lock), { recursive: true }); writeFileSync(lock, text); return text; };
const STALE_NOTE = (taskPath, pid) => 'a stale write lock of task ' + taskPath + ' was taken over (its process ' + pid + ' has exited; checked in the same process space)';

test('OV-23 / SF-1 two writers on one task: the second refuses with task-locked and changes nothing; the first succeeds and the audit verifies', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  // appendTaskOverride against appendTaskOverride (different values, so different evidence bytes for the same ordinal).
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  p.write('.scratch/override-b.json', JSON.stringify(ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')));
  const first = race(p, ['override', taskPath, '--input', '.scratch/override.json'], ['override', taskPath, '--input', '.scratch/override-b.json'], '000002.json');
  assert.equal(first.a.status, 0, first.a.out);
  expectLocked(first.b, taskPath, { lock: taskWriteLockPath(p.root, taskPath) });
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution'], 'only the first writer recorded');
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json'], 'nothing set aside, nothing extra');
  assert.match(readFileSync(join(p.root, taskPath, 'config', '002-resolution.json'), 'utf8'), /local-commit/, 'the evidence is the first writer\'s');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged', 'the audit verifies');
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'local-commit');

  // appendConfigResolution (resume after a committed change) against a second resume.
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed while two sessions resume';
  p.commitConfig(config);
  const second = race(p, ['resume', taskPath], ['resume', taskPath], '000004.json');
  assert.equal(second.a.status, 0, second.a.out);
  assert.equal(JSON.parse(second.a.stdout).configuration.status, 'appended');
  expectLocked(second.b, taskPath, { lock: taskWriteLockPath(p.root, taskPath) });
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution', 'config-resolution']);
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json', '003-resolution.json']);
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(p.ok(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-plan']).status, 0);
  assert.equal(existsSync(taskWriteLockPath(p.root, taskPath)), false, 'the lock is released');
  // The refused writer can simply retry.
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')).status, 0);
});

test('OV-24 / SF-1 / F001 a held lock refuses at once; only a dead owner in the caller\'s own process space is taken over and reported; no age takeover; a malformed lock is refused with the recovery', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const locks = dirname(lock);
  const refuse = (result, options = {}) => expectLocked({ status: result.status, stdout: result.stdout, stderr: result.stderr }, taskPath, { lock, ...options });

  // The lock is outside the working tree: git status does not see it and it can never be committed.
  const live = placeLock(lock, lockRecord(taskPath));
  assert.ok(!lock.startsWith(join(p.root, taskPath)), 'the lock is not in the task directory');
  assert.equal(p.git('status', '--porcelain', '--untracked-files=all', '--ignored').split('\n').filter(line => /lock/.test(line)).length, 0);

  // Held by a live process in this process space (the test runner): refused at once, nothing changed, the lock kept.
  const before = p.taskFiles(taskPath);
  const body = refuse(override(p, taskPath, LOCAL));
  assert.ok(body.message.includes('process ' + process.pid), body.message);
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(readFileSync(lock, 'utf8'), live, 'the held lock is untouched');

  // A dead process recorded in another process space is not provably dead (the caller cannot see that PID space): refused.
  const dead = deadPid();
  const elsewhere = placeLock(lock, lockRecord(taskPath, { pid: dead, process_space: { ...ownSpace(), host: 'another-host.invalid' } }));
  refuse(override(p, taskPath, LOCAL), { phrase: false });
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(readFileSync(lock, 'utf8'), elsewhere, 'a foreign-space lock is kept byte for byte');
  unlinkSync(lock);

  // A dead owner in this very process space: taken over and reported (the note is exact); the lock is released afterwards. F5: the
  // process check is forced to report ESRCH for the test runner's pid, so the result never depends on a just-exited pid staying unused.
  placeLock(lock, lockRecord(taskPath));
  const taken = override(p, taskPath, LOCAL, { options: killOutcome(p) });
  assert.equal(taken.status, 0, taken.out);
  assert.equal(taken.body.stale_lock, STALE_NOTE(taskPath, process.pid));
  assert.equal(existsSync(lock), false);
  assert.equal(existsSync(lock + '.takeover'), false, 'F2: no claim file remains');
  assert.deepEqual(readdirSync(locks), [], 'no moved-aside lock, claim or .stale- file remains');

  // F001: no age takeover. An 11-minute-old lock held by a live owner, and one whose owner is unverifiable, are both refused,
  // by override and by resume (which would otherwise append), and kept byte for byte.
  const aged = new Date(Date.now() - 11 * 60 * 1000);
  const agedLocks = [
    ['live owner in this space', lockRecord(taskPath, { created_at: aged.toISOString() })],
    ['dead owner in another space', lockRecord(taskPath, { pid: dead, created_at: aged.toISOString(), process_space: otherBoot(ownSpace()) })],
    ['older schema, this host, dead owner', oldLockRecord(taskPath, dead)]
  ];
  const agedRefusal = (command, label, text) => {
    placeLock(lock, text);
    utimesSync(lock, aged, aged);
    const files = p.taskFiles(taskPath);
    refuse(command(), { phrase: false });
    assert.deepEqual(p.taskFiles(taskPath), files, label + ': nothing was changed');
    assert.equal(readFileSync(lock, 'utf8'), text, label + ': the lock is kept byte for byte');
    unlinkSync(lock);
  };
  // override first (it needs a resolved configuration), then a committed change that only resume would record.
  for (const [label, text] of agedLocks) agedRefusal(() => override(p, taskPath, LOCAL), 'override, ' + label, text);
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed with an aged lock';
  p.commitConfig(config);
  for (const [label, text] of agedLocks) agedRefusal(() => p.run(['resume', taskPath]), 'resume, ' + label, text);

  // resume takes over a dead same-space owner and says so in its notes; then the audit verifies.
  placeLock(lock, lockRecord(taskPath));
  const resumed = p.json(['resume', taskPath], killOutcome(p)).configuration;
  assert.equal(resumed.status, 'appended', JSON.stringify(resumed));
  assert.ok(resumed.notes.includes(STALE_NOTE(taskPath, process.pid)), JSON.stringify(resumed.notes));
  assert.equal(existsSync(lock), false);
  assert.deepEqual(readdirSync(locks), [], 'F2: neither a claim nor a .stale- file remains');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);

  // A malformed or partly written lock (killed between create and write, or not ours): refused with the recovery; the lock is
  // kept; deleting the file lets the retry succeed.
  const settled = p.taskFiles(taskPath);
  for (const text of ['', '{"kind":"kordrun-task-write-lock","schema_ver', 'not json at all\n', '[1,2]', 'null', '"text"']) {
    placeLock(lock, text);
    refuse(override(p, taskPath, LOCAL), { phrase: false });
    assert.deepEqual(p.taskFiles(taskPath), settled, JSON.stringify(text) + ': nothing was changed');
    assert.equal(readFileSync(lock, 'utf8'), text, JSON.stringify(text) + ': the lock is kept');
    unlinkSync(lock);
  }
  const retried = override(p, taskPath, LOCAL);
  assert.equal(retried.status, 0, retried.out);
  assert.equal(retried.body.stale_lock, null, 'no lock to take over');
  assert.deepEqual(readdirSync(locks), []);
  assert.equal(p.run(['report', taskPath]).status, 0);
});

test('OV-25 / F001 a lock held in another process space whose PID the caller cannot see is refused: a real concurrent holder, the second writer exits task-locked, the first keeps ownership, the audit verifies', t => {
  if (!['linux', 'win32', 'darwin'].includes(process.platform)) return t.skip('no process-space identity on ' + process.platform);
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const firstPreloads = [preloadFile(p, 'holder-space.mjs', HOLDER_SPACE)];
  // process.kill(<the first writer's pid>, 0) throws ESRCH in the second writer: the PID is not visible from its space.
  const secondPreloads = [preloadFile(p, 'kill-esrch.mjs', KILL_OUTCOME)];

  // appendTaskOverride against appendTaskOverride.
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  p.write('.scratch/override-b.json', JSON.stringify(ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')));
  const first = race(p, ['override', taskPath, '--input', '.scratch/override.json'], ['override', taskPath, '--input', '.scratch/override-b.json'], '000002.json', { firstPreloads, secondPreloads });
  assert.equal(first.b.status, 3, 'the second writer must not enter: ' + first.b.stdout + first.b.stderr);
  assert.equal(first.a.status, 0, 'the first writer completes: ' + first.a.out);
  assert.match(expectLocked(first.b, taskPath, { lock, phrase: false }).message, /cannot check that holder: it ran in another process space/, 'F5: refused because the holder ran in another process space');
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution'], 'only the first writer recorded');
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json'], 'nothing set aside, nothing extra');
  assert.match(readFileSync(join(p.root, taskPath, 'config', '002-resolution.json'), 'utf8'), /local-commit/, 'the evidence is the first writer\'s');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged', 'the audit verifies');
  assert.equal(JSON.parse(p.run(['delivery-context', taskPath]).stdout).delivery_mode, 'local-commit');
  assert.equal(existsSync(lock), false, 'the first writer released its lock');
  assert.deepEqual(readdirSync(dirname(lock)), [], 'no moved-aside lock remains');

  // appendConfigResolution (resume after a committed change) against a second resume.
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed while two sessions resume in different spaces';
  p.commitConfig(config);
  const second = race(p, ['resume', taskPath], ['resume', taskPath], '000004.json', { firstPreloads, secondPreloads });
  assert.equal(second.b.status, 3, 'the second resume must not enter: ' + second.b.stdout + second.b.stderr);
  assert.equal(second.a.status, 0, 'the first resume completes: ' + second.a.out);
  assert.equal(JSON.parse(second.a.stdout).configuration.status, 'appended');
  assert.match(expectLocked(second.b, taskPath, { lock, phrase: false }).message, /cannot check that holder: it ran in another process space/, 'F5: refused because the holder ran in another process space');
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution', 'config-resolution']);
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json', '003-resolution.json']);
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(existsSync(lock), false, 'the lock is released');
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')).status, 0, 'the refused writer can retry');
});

test('OV-25 / F001 older, malformed and unverifiable lock records are never taken over: the exact old shape (schema 1, this host name, a dead PID) and every record that does not identify its process space', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const dead = deadPid();
  const space = ownSpace();
  const rows = [
    ['the old shape: schema 1, this host name, dead PID', oldLockRecord(taskPath, dead)],
    ['schema 1, this host name, live PID', oldLockRecord(taskPath, process.pid)],
    ['schema 1 with a process space', lockRecord(taskPath, { schema_version: 1, pid: dead })],
    ['schema 3', lockRecord(taskPath, { schema_version: 3, pid: dead })],
    ['process_space null', lockRecord(taskPath, { pid: dead, process_space: null })],
    ['process_space missing', lockRecord(taskPath, { pid: dead, process_space: undefined })],
    ['process_space a string', lockRecord(taskPath, { pid: dead, process_space: 'linux' })],
    ['another platform', lockRecord(taskPath, { pid: dead, process_space: { ...space, platform: space.platform === 'win32' ? 'linux' : 'win32' } })],
    ['another host', lockRecord(taskPath, { pid: dead, process_space: { ...space, host: 'another-host.invalid' } })],
    ['another boot', lockRecord(taskPath, { pid: dead, process_space: otherBoot(space) })],
    ['pid 0', lockRecord(taskPath, { pid: 0 })],
    ['pid negative', lockRecord(taskPath, { pid: -7 })],
    ['pid fractional', lockRecord(taskPath, { pid: 1.5 })],
    ['pid a string', lockRecord(taskPath, { pid: String(dead) })],
    ['pid missing', lockRecord(taskPath, { pid: undefined })]
  ];
  const before = p.taskFiles(taskPath);
  for (const [label, text] of rows) {
    placeLock(lock, text);
    const result = override(p, taskPath, LOCAL);
    expectLocked(result, taskPath, { lock, phrase: false });
    assert.deepEqual(p.taskFiles(taskPath), before, label + ': nothing was changed');
    assert.equal(readFileSync(lock, 'utf8'), text, label + ': the lock is kept byte for byte');
    assert.deepEqual(readdirSync(dirname(lock)), [basename(lock)], label + ': nothing was moved aside');
    unlinkSync(lock);
  }
  // resume with a committed change, which would append, meets the old shape the same way; removing the lock lets it append.
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed under an old-shape lock';
  p.commitConfig(config);
  const old = placeLock(lock, oldLockRecord(taskPath, dead));
  expectLocked(p.run(['resume', taskPath]), taskPath, { lock, phrase: false });
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(readFileSync(lock, 'utf8'), old);
  unlinkSync(lock);
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'appended');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
});

test('OV-25 / F001 only ESRCH from the process check, in the same process space, proves a dead owner; EPERM and any other error are uncertain', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const preload = preloadFile(p, 'kill-outcome.mjs', KILL_OUTCOME);
  const withOutcome = code => ({ nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_TEST_KILL: JSON.stringify({ pid: process.pid, code }) } });
  const run = code => { p.write('.scratch/override.json', JSON.stringify(LOCAL)); return p.run(['override', taskPath, '--input', '.scratch/override.json'], withOutcome(code)); };
  const before = p.taskFiles(taskPath);
  for (const code of ['EPERM', 'EIO', 'EINVAL']) {
    const text = placeLock(lock, lockRecord(taskPath));
    expectLocked(run(code), taskPath, { lock, phrase: false });
    assert.deepEqual(p.taskFiles(taskPath), before, code + ': nothing was changed');
    assert.equal(readFileSync(lock, 'utf8'), text, code + ': the lock is kept');
    unlinkSync(lock);
  }
  placeLock(lock, lockRecord(taskPath));
  const result = run('ESRCH');
  assert.equal(result.status, 0, result.out);
  assert.equal(JSON.parse(result.stdout).stale_lock, STALE_NOTE(taskPath, process.pid));
  assert.equal(existsSync(lock), false);
});

/** Every spelling a path could take in an output: native, forward-slash, backslash, realpath, lower- and upper-case drive. */
function pathForms(...paths) {
  const forms = new Set();
  for (const path of paths) {
    for (const base of [path, realpathSync.native(path)]) {
      for (const form of [base, base.replaceAll('\\', '/'), base.replaceAll('/', '\\')]) {
        forms.add(form);
        if (/^[A-Za-z]:/.test(form)) { forms.add(form[0].toLowerCase() + form.slice(1)); forms.add(form[0].toUpperCase() + form.slice(1)); }
      }
    }
  }
  return [...forms];
}

test('OV-26 / F001 in a linked worktree a held lock and an invalid lock file give task-locked with the <git-dir> label for override and resume; neither the worktree root nor the shared git directory appears anywhere', t => {
  const p = useFakeHost(project(t));
  const wt = join(p.dir, 'wt');
  p.git('worktree', 'add', '-q', '-b', 'linked-base', wt, p.defaultBranch);
  const instruction = join(p.dir, 'instruction.md');
  writeFileSync(instruction, INSTRUCTION + '\n\nUse at most one implementer.\n');
  const taskPath = p.start('linked', [], { prompt: instruction, cwd: wt }).taskPath;
  const taskDir = join(wt, taskPath);
  const lock = taskWriteLockPath(wt, taskPath);
  const gitDir = dirname(dirname(dirname(lock)));
  assert.ok(!lock.startsWith(wt), 'the git directory of a linked worktree is outside the checkout');
  assert.notEqual(realpathSync.native(gitDir), realpathSync.native(join(wt, '.git')), 'a git directory, not the .git link file');
  const label = '<git-dir>/kordrun/locks/' + basename(lock);
  const needles = pathForms(wt, join(p.root, '.git'), gitDir);
  assert.ok(needles.length >= 4, 'several spellings are checked');

  const gitIn = (...args) => { const result = spawnSync('git', args, { cwd: wt, encoding: 'utf8', env: p.env, timeout: 60000 }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  // A committed configuration change: resume would append (and so take the lock); override needs the resolved configuration, so it runs first.
  const commitRename = () => {
    const config = JSON.parse(readFileSync(join(wt, 'kordrun.config.json'), 'utf8'));
    config.project.name = 'Renamed in the linked worktree';
    writeFileSync(join(wt, 'kordrun.config.json'), JSON.stringify(config, null, 2) + '\n');
    gitIn('add', 'kordrun.config.json');
    gitIn('commit', '-q', '-m', 'Rename in the linked worktree');
  };
  const commands = [
    ['override', () => { mkdirSync(join(wt, '.scratch'), { recursive: true }); writeFileSync(join(wt, '.scratch', 'override.json'), JSON.stringify(LOCAL)); return p.run(['override', taskPath, '--input', '.scratch/override.json'], { cwd: wt }); }, () => {}],
    ['resume', () => p.run(['resume', taskPath], { cwd: wt }), commitRename]
  ];
  const cases = [
    ['a held lock (live holder, this process space)', () => placeLock(lock, lockRecord(taskPath)), () => unlinkSync(lock)],
    ['an invalid lock file (a directory)', () => mkdirSync(lock, { recursive: true }), () => rmSync(lock, { recursive: true, force: true })]
  ];
  for (const [command, run, prepare] of commands) {
    prepare();
    for (const [name, make, clear] of cases) {
      make();
      const before = readTree(taskDir);
      const result = run();
      const where = name + ' / ' + command;
      const body = expectLocked(result, taskPath, { lock, phrase: false });
      assert.ok(body.message.includes(label), where + ': ' + body.message);
      assertNoneIn(where, needles, result.stdout + '\n' + result.stderr, taskDir);
      assert.deepEqual(readTree(taskDir), before, where + ': nothing was changed');
      clear();
    }
  }
  // Control: with the lock gone the same resume appends (so the refusals above were the lock), and still names no path.
  const resumed = p.run(['resume', taskPath], { cwd: wt });
  assert.equal(resumed.status, 0, resumed.out);
  assert.equal(JSON.parse(resumed.stdout).configuration.status, 'appended');
  assertNoneIn('after the control resume', needles, resumed.stdout + '\n' + resumed.stderr, taskDir);
  assert.deepEqual(readdirSync(dirname(lock)), [], 'no lock is left behind');
});

test('OV-27 / F001 lockProcessSpace has the documented shape on this platform, and sameProcessSpace compares platform, host, boot identity and (win32, darwin) the boot instant within 120 s', () => {
  assert.equal(typeof taskRecord.lockProcessSpace, 'function', 'lockProcessSpace is exported');
  assert.equal(typeof taskRecord.sameProcessSpace, 'function', 'sameProcessSpace is exported');
  const { lockProcessSpace, sameProcessSpace } = taskRecord;

  const space = lockProcessSpace();
  if (process.platform === 'linux') {
    if (space === null) assert.equal(existsSync('/proc/sys/kernel/random/boot_id') && existsSync('/proc/self/ns/pid'), false, 'null only when the identity is unreadable');
    else {
      assert.deepEqual(Object.keys(space).sort(), ['boot_id', 'host', 'pid_namespace', 'platform']);
      assert.equal(space.platform, 'linux');
      assert.equal(space.host, hostname());
      assert.equal(space.boot_id, readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim());
      assert.match(space.pid_namespace, /^pid:\[\d+\]$/);
    }
  } else if (process.platform === 'win32' || process.platform === 'darwin') {
    assert.deepEqual(Object.keys(space).sort(), ['booted_at', 'host', 'platform']);
    assert.equal(space.platform, process.platform);
    assert.equal(space.host, hostname());
    assert.ok(Number.isInteger(space.booted_at), String(space.booted_at));
    assert.ok(Math.abs(space.booted_at - Math.round(Date.now() / 1000 - uptime())) <= 2, 'booted_at is the boot instant in seconds');
  } else assert.equal(space, null, 'no identity on other platforms');
  if (space !== null) {
    assert.deepEqual(JSON.parse(JSON.stringify(space)), space, 'the record is plain JSON');
    assert.equal(sameProcessSpace(space, lockProcessSpace()), true, 'two reads in one process are the same space');
  }

  const linux = { platform: 'linux', host: 'h1', boot_id: 'b1', pid_namespace: 'pid:[4026531836]' };
  const same = (a, b) => { const forward = sameProcessSpace(a, b); assert.equal(sameProcessSpace(b, a), forward, 'the comparison is symmetric'); return forward; };
  assert.equal(same(linux, { ...linux }), true);
  assert.equal(same(linux, { ...linux, host: 'h2' }), false, 'host differs');
  assert.equal(same(linux, { ...linux, platform: 'win32' }), false, 'platform differs');
  assert.equal(same(linux, { ...linux, boot_id: 'b2' }), false, 'boot_id differs');
  assert.equal(same(linux, { ...linux, pid_namespace: 'pid:[4026532000]' }), false, 'pid_namespace differs');
  for (const key of ['boot_id', 'pid_namespace', 'host', 'platform']) {
    const missing = { ...linux }; delete missing[key];
    assert.equal(same(linux, missing), false, key + ' missing on one side');
    assert.equal(same(linux, { ...linux, [key]: null }), false, key + ' null on one side');
  }
  // Two records that both lack the linux identity are not the same space (a false match is the unsafe error).
  for (const key of ['boot_id', 'pid_namespace']) {
    const missing = { ...linux }; delete missing[key];
    assert.equal(same(missing, { ...missing }), false, key + ' missing on both sides is not an identity');
    assert.equal(same({ ...linux, [key]: null }, { ...linux, [key]: null }), false, key + ' null on both sides is not an identity');
  }

  for (const platform of ['win32', 'darwin']) {
    const base = { platform, host: 'h1', booted_at: 1_800_000_000 };
    assert.equal(same(base, { ...base }), true, platform);
    assert.equal(same(base, { ...base, booted_at: base.booted_at + 120 }), true, platform + ': 120 s apart');
    assert.equal(same(base, { ...base, booted_at: base.booted_at - 120 }), true, platform + ': 120 s apart, other direction');
    assert.equal(same(base, { ...base, booted_at: base.booted_at + 121 }), false, platform + ': 121 s apart');
    assert.equal(same(base, { ...base, booted_at: base.booted_at - 121 }), false, platform + ': 121 s apart, other direction');
    assert.equal(same(base, { ...base, host: 'h2' }), false, platform + ': host differs');
    assert.equal(same(base, { ...base, platform: platform === 'win32' ? 'darwin' : 'win32' }), false, platform + ': platform differs');
    for (const bad of [null, undefined, '1800000000', 1_800_000_000.5, Number.NaN, Infinity, {}, []]) {
      assert.equal(same(base, { ...base, booted_at: bad }), false, platform + ': booted_at ' + String(bad));
    }
    const missing = { ...base }; delete missing.booted_at;
    assert.equal(same(base, missing), false, platform + ': booted_at missing');
    assert.equal(same(base, linux), false, platform + ' against linux');
  }

  for (const bad of [null, undefined, 'linux', 7, true]) {
    assert.equal(sameProcessSpace(bad, linux), false, 'left ' + String(bad));
    assert.equal(sameProcessSpace(linux, bad), false, 'right ' + String(bad));
    assert.equal(sameProcessSpace(bad, bad), false, 'both ' + String(bad));
  }
  assert.equal(sameProcessSpace([], linux), false, 'an array is not a record');
  assert.equal(sameProcessSpace(linux, []), false);
  assert.equal(taskRecord.STALE_LOCK_MINUTES, undefined, 'the age bound is gone');
});

// ---------------------------------------------------------------------------------------------------------------
// F001 repair round 1 (review F2): a takeover is serialized by an exclusive claim file <lock>.takeover.

const claimRecord = (taskPath, over = {}) => JSON.stringify({ kind: 'kordrun-task-write-lock-takeover', schema_version: 1, task: taskPath, pid: process.pid,
  process_space: ownSpace(), created_at: new Date().toISOString(), token: 'test', ...over }) + '\n';

test('OV-28 / F001 F2 a takeover claim file refuses the other takeover (override and resume), a directory at the claim path is refused, and a successful takeover leaves no claim and no .stale- file', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const claim = lock + '.takeover';
  const locks = dirname(lock);
  const refuse = result => expectLocked({ status: result.status, stdout: result.stdout, stderr: result.stderr }, taskPath, { lock, phrase: false });
  const dead = killOutcome(p); // the lock's owner (the live test runner) is reported dead: the takeover is attempted
  const before = p.taskFiles(taskPath);

  // A dead same-space lock with an existing claim: refused with "taking over"; both files keep their bytes; nothing else changed.
  const staleText = placeLock(lock, lockRecord(taskPath));
  for (const claimText of [claimRecord(taskPath, { pid: deadPid() }), '', 'not json']) {
    placeLock(claim, claimText);
    const body = refuse(override(p, taskPath, LOCAL, { options: dead }));
    assert.match(body.message, /taking over/, 'the reason says another command is taking over: ' + body.message);
    assert.deepEqual(p.taskFiles(taskPath), before, 'nothing was changed');
    assert.equal(readFileSync(lock, 'utf8'), staleText, 'the lock is kept byte for byte');
    assert.equal(readFileSync(claim, 'utf8'), claimText, 'the claim is kept byte for byte');
    unlinkSync(claim);
  }

  // A directory at the claim path is an invalid claim file: refused, both kept.
  mkdirSync(claim);
  const invalid = refuse(override(p, taskPath, LOCAL, { options: dead }));
  assert.match(invalid.message, /claim/, invalid.message);
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(readFileSync(lock, 'utf8'), staleText);
  assert.ok(existsSync(claim), 'the directory was left alone');
  rmSync(claim, { recursive: true });

  // Without a claim the takeover succeeds, reports the exact note and leaves no claim or .stale- file.
  const taken = override(p, taskPath, LOCAL, { options: dead });
  assert.equal(taken.status, 0, taken.out);
  assert.equal(taken.body.stale_lock, STALE_NOTE(taskPath, process.pid));
  assert.deepEqual(readdirSync(locks), [], 'no lock, claim or .stale- file remains');

  // resume (which would append) meets an existing claim the same way, then takes over once it is gone.
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed under a claim';
  p.commitConfig(config);
  const files = p.taskFiles(taskPath);
  placeLock(lock, staleText);
  const claimed = placeLock(claim, claimRecord(taskPath));
  const refusedResume = refuse(p.run(['resume', taskPath], dead));
  assert.match(refusedResume.message, /taking over/);
  assert.deepEqual(p.taskFiles(taskPath), files);
  assert.equal(readFileSync(lock, 'utf8'), staleText);
  assert.equal(readFileSync(claim, 'utf8'), claimed);
  unlinkSync(claim);
  const resumed = p.json(['resume', taskPath], dead).configuration;
  assert.equal(resumed.status, 'appended', JSON.stringify(resumed));
  assert.ok(resumed.notes.includes(STALE_NOTE(taskPath, process.pid)), JSON.stringify(resumed.notes));
  assert.deepEqual(readdirSync(locks), [], 'no lock, claim or .stale- file remains');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
});

/**
 * The first process, when it is about to remove the stale lock (its claim exists), runs a second contender synchronously and
 * records its result in spec.out: the second contender is inside the first one's claim window.
 */
const TAKEOVER_WINDOW = [
  "import fs from 'node:fs';",
  "import { spawnSync } from 'node:child_process';",
  "import { syncBuiltinESMExports } from 'node:module';",
  "const spec = JSON.parse(process.env.KORDRUN_TEST_TAKEOVER_WINDOW);",
  "const real = fs.unlinkSync;",
  "let done = false;",
  "fs.unlinkSync = function unlinkSync(path, ...rest) {",
  "  const name = String(path);",
  "  if (!done && name.endsWith('.lock') && fs.existsSync(name + '.takeover')) {",
  "    done = true;",
  "    const env = { ...process.env };",
  "    delete env.KORDRUN_TEST_TAKEOVER_WINDOW;",
  "    const second = spawnSync(process.execPath, spec.argv, { cwd: process.cwd(), env, encoding: 'utf8', timeout: 120000 });",
  "    fs.writeFileSync(spec.out, JSON.stringify({ status: second.status, stdout: second.stdout, stderr: second.stderr }));",
  "  }",
  "  return real.call(this, path, ...rest);",
  "};",
  "syncBuiltinESMExports();",
  ""
].join('\n');

test('OV-28 / F001 F2 two contenders find the same dead-owner lock: the second, started inside the first one\'s claim window, is refused (taking over) and only the first enters', t => {
  const { p, taskPath } = startedLocked(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const kill = killOutcome(p); // both contenders see the lock's owner as dead
  const windowFile = preloadFile(p, 'takeover-window.mjs', TAKEOVER_WINDOW);
  const out = join(p.dir, 'takeover-window.json');
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  p.write('.scratch/override-b.json', JSON.stringify(ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')));
  placeLock(lock, lockRecord(taskPath));
  const second = [...kill.nodeArgs, RUNTIME, 'override', taskPath, '--input', '.scratch/override-b.json'];
  const a = p.run(['override', taskPath, '--input', '.scratch/override.json'], {
    nodeArgs: [...kill.nodeArgs, '--import', pathToFileURL(windowFile).href],
    env: { ...kill.env, KORDRUN_TEST_TAKEOVER_WINDOW: JSON.stringify({ argv: second, out }) }
  });
  assert.ok(existsSync(out), 'the second contender ran inside the first one\'s claim window (no claim file was created?): ' + a.out);
  const b = JSON.parse(readFileSync(out, 'utf8'));
  const body = expectLocked(b, taskPath, { lock, phrase: false });
  assert.match(body.message, /taking over/, 'the second contender is refused because a takeover is in progress: ' + body.message);
  assert.equal(a.status, 0, 'the first contender takes over and completes: ' + a.out);
  assert.equal(JSON.parse(a.stdout).stale_lock, STALE_NOTE(taskPath, process.pid));
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution'], 'only the first contender recorded');
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json']);
  assert.match(readFileSync(join(p.root, taskPath, 'config', '002-resolution.json'), 'utf8'), /local-commit/, 'the evidence is the first contender\'s');
  assert.deepEqual(readdirSync(dirname(lock)), [], 'no lock, claim or .stale- file remains');
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged', 'the audit verifies');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')).status, 0, 'the refused contender can retry');
});
