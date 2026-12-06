// Task overrides in the runtime (checklist rows 1-3, 11, 12; T-02, T-05, T-07, T-08, T-09, T-10, T-11, L-01, L-02; Minor 5, 7;
// C3): `runtime override <task-dir> --input <file>`, the stored-only task-override record, the config-resolution phase
// `override`, supersession, the evidence-hash precondition, `record --input` rejection, blocked_roles, concurrency refusal on
// new events only, and the local-commit rules of the recorder, delivery-context and ci-readiness. Isolated temporary
// repositories only; both test guards on; no network, Claude or services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, utimesSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { hostname } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProject, RUNTIME } from './runtime-fixtures.mjs';
import { taskWriteLockPath } from '../tools/workflow/task-record.mjs';
import { verificationProject } from './verification-fixtures.mjs';
import { isolate, sha256Hex, LOCAL_COMMIT_NOTE } from './step5-fixtures.mjs';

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
function override(p, taskPath, input, { raw = null } = {}) {
  p.write('.scratch/override.json', raw ?? JSON.stringify(input));
  const result = p.run(['override', taskPath, '--input', '.scratch/override.json']);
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
  const retried = override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.'));
  assert.equal(retried.status, 0, retried.out);
  assert.equal(retried.body.override_id, 'O002');
  assert.equal(retried.body.set_aside_evidence, `${taskPath}/config/002-resolution.orphaned-1.json`);
  assert.match(retried.body.stale_lock, /was taken over \(its process \d+ is no longer running on this host/, 'the dead writer\'s lock is taken over and reported');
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

/** Run `first` (runtime args) with the second writer `second` (runtime args) injected before record `record`; returns both results. */
function race(p, first, second, record) {
  const preload = join(p.dir, 'second-writer.mjs');
  writeFileSync(preload, SECOND_WRITER);
  const out = join(p.dir, 'second-writer-' + record + '.json');
  const a = p.run(first, { nodeArgs: ['--import', pathToFileURL(preload).href], env: { KORDRUN_TEST_SECOND_WRITER: JSON.stringify({ record, argv: [RUNTIME, ...second], out }) } });
  assert.ok(existsSync(out), 'the second writer ran inside the first one\'s write: ' + a.out);
  return { a, b: JSON.parse(readFileSync(out, 'utf8')) };
}
const configNames = (p, taskPath) => readdirSync(join(p.root, taskPath, 'config')).sort();
const expectLocked = (b, taskPath) => {
  assert.equal(b.status, 3, b.stdout + b.stderr);
  const body = JSON.parse(b.stdout);
  assert.equal(body.kind, 'kordrun-precondition');
  assert.equal(body.code, 'task-locked');
  assert.ok(body.message.includes('Another Kordrun command is writing to task ' + taskPath), body.message);
  assert.match(body.message, /nothing was changed/);
  assert.match(body.message, /stale/);
  return body;
};

test('OV-23 / SF-1 two writers on one task: the second refuses with task-locked and changes nothing; the first succeeds and the audit verifies', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  // appendTaskOverride against appendTaskOverride (different values, so different evidence bytes for the same ordinal).
  p.write('.scratch/override.json', JSON.stringify(LOCAL));
  p.write('.scratch/override-b.json', JSON.stringify(ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')));
  const first = race(p, ['override', taskPath, '--input', '.scratch/override.json'], ['override', taskPath, '--input', '.scratch/override-b.json'], '000002.json');
  assert.equal(first.a.status, 0, first.a.out);
  expectLocked(first.b, taskPath);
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
  expectLocked(second.b, taskPath);
  assert.deepEqual(types(p, taskPath), ['config-resolution', 'task-override', 'config-resolution', 'config-resolution']);
  assert.deepEqual(configNames(p, taskPath), ['001-resolution.json', '002-resolution.json', '003-resolution.json']);
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(p.ok(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-plan']).status, 0);
  assert.equal(existsSync(taskWriteLockPath(p.root, taskPath)), false, 'the lock is released');
  // The refused writer can simply retry.
  assert.equal(override(p, taskPath, ask('/concurrency/max_implementers', 1, 'Use at most one implementer.')).status, 0);
});

test('OV-24 / SF-1 a held lock refuses at once; a stale lock (dead process on this host, or older than the age bound) is taken over and reported', t => {
  const { p, taskPath } = started(t, { prompt: INSTRUCTION + '\nUse at most one implementer.\n' });
  const lock = taskWriteLockPath(p.root, taskPath);
  const locks = dirname(lock);
  const holder = (pid, host = hostname()) => JSON.stringify({ kind: 'kordrun-task-write-lock', schema_version: 1, task: taskPath, pid, host, created_at: new Date().toISOString(), token: 'test' }) + '\n';
  const placeLock = text => { mkdirSync(locks, { recursive: true }); writeFileSync(lock, text); return text; };

  // The lock is outside the working tree: git status does not see it and it can never be committed.
  const live = placeLock(holder(process.pid));
  assert.ok(!lock.startsWith(join(p.root, taskPath)), 'the lock is not in the task directory');
  assert.equal(p.git('status', '--porcelain', '--untracked-files=all', '--ignored').split('\n').filter(line => /lock/.test(line)).length, 0);

  // Held by a live process (this test runner): refused at once, nothing changed, the lock kept.
  const before = p.taskFiles(taskPath);
  const refused = override(p, taskPath, LOCAL);
  const body = expectLocked({ status: refused.status, stdout: refused.stdout, stderr: refused.stderr }, taskPath);
  assert.ok(body.message.includes('process ' + process.pid), body.message);
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(readFileSync(lock, 'utf8'), live, 'the held lock is untouched');
  // A dead process on another host is not provably dead: still refused while the lock is young.
  const dead = spawnSync(process.execPath, ['-e', '']).pid;
  placeLock(holder(dead, 'another-host.invalid'));
  assert.equal(override(p, taskPath, LOCAL).status, 3);
  assert.deepEqual(p.taskFiles(taskPath), before);

  // A dead process on this host: taken over and reported; the lock is released afterwards and nothing is left behind.
  placeLock(holder(dead));
  const taken = override(p, taskPath, LOCAL);
  assert.equal(taken.status, 0, taken.out);
  assert.match(taken.body.stale_lock, new RegExp('stale write lock of task ' + taskPath + ' was taken over \\(its process ' + dead + ' is no longer running on this host'));
  assert.equal(existsSync(lock), false);
  assert.deepEqual(readdirSync(locks), [], 'no moved-aside lock remains');

  // A live holder older than the age bound (here: this runner, aged 11 minutes): resume takes it over and says so.
  placeLock(holder(process.pid));
  const old = new Date(Date.now() - 11 * 60 * 1000);
  utimesSync(lock, old, old);
  const config = JSON.parse(p.read('kordrun.config.json'));
  config.project.name = 'Renamed with a stale lock';
  p.commitConfig(config);
  const resumed = p.json(['resume', taskPath]).configuration;
  assert.equal(resumed.status, 'appended', JSON.stringify(resumed));
  assert.ok(resumed.notes.some(note => /stale write lock .* taken over \(it is older than 10 minutes/.test(note)), JSON.stringify(resumed.notes));
  assert.equal(existsSync(lock), false);

  // A no-op override path is unaffected, and the audit verifies.
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');
  assert.equal(p.run(['report', taskPath]).status, 0);
  assert.equal(override(p, taskPath, LOCAL).body.stale_lock, null, 'no lock to take over');
});
