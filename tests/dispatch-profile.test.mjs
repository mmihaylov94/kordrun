// Configuration-aware agent profiles: the pure evaluator (tools/workflow/dispatch-profile.mjs) and the
// `dispatch-profile` runtime command (task 2026-12-06-configuration-aware-agent-profiles, plan 006 section 2 and
// delta 008).
//
// Every test here is a FIXTURE test: isolated temporary repositories, a relocated copy of the built plugin artifact
// whose agents/<role>.md files are edited to simulate other installed definitions, no real Claude session, no service,
// no credentials, no network. A passing run proves the runtime computes and records the documented decisions from
// those fixtures. It does not prove what a live Claude Code session does with the parameters.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, readFileSync, writeFileSync, appendFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { buildPlugin, installPlugin } from '../scripts/plugin-package.mjs';
import { evaluateProfile } from '../tools/workflow/dispatch-profile.mjs';
import { installedProfiles } from '../tools/workflow/project-context.mjs';
import { json, pluginProfiles, tempDir } from './config-fixtures.mjs';
import { createProject, defaultConfig, mergeConfig } from './runtime-fixtures.mjs';

const ALIASES = ['sonnet', 'opus', 'haiku', 'fable'];
const FULL_ID = 'claude-opus-4-1-20250805';
const OTHER_ID = 'claude-opus-4-5-20251101';
const INSTALLED = pluginProfiles();

// planner and implementer differ from each other and from the installed definitions; plan-critic asks for a cap
// above the installed one (a lower installed cap is allowed with a warning).
const PROFILE_CONFIG = mergeConfig(defaultConfig(), { agents: { profiles: {
  planner: { model: 'sonnet', effort: 'low' },
  implementer: { model: 'haiku', effort: 'max' },
  'plan-critic': { max_turns: 30 }
} } });

// ---------------------------------------------------------------------------------------------------------------
// Harness (a relocated artifact copy per project; its agents/ directory is the installed definition set)

// One built artifact per file; created lazily, removed after the whole file (module-level hook, not a per-test one).
const artifactDir = tempDir({ after }, 'kordrun-runtime-');
let sharedArtifact = null;
function artifactSource() {
  sharedArtifact ??= installPlugin(buildPlugin({ output: join(artifactDir, 'artifact') }).destination, join(artifactDir, 'home')).target;
  return sharedArtifact;
}

/** Replace (or, with null, remove) frontmatter lines of one installed definition in a relocated artifact. */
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
    start(slug = 'profiles') {
      h.taskPath = JSON.parse(h.ok(['start', slug, '--prompt-file', p.prompt]).stdout).taskPath;
      return h.taskPath;
    },
    resume: () => JSON.parse(h.ok(['resume', h.taskPath]).stdout),
    edit: (role, patch) => editDefinition(copy, role, patch),
    /** Run dispatch-profile; `out` is the parsed stdout (null when it is not JSON). */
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
    /** Record the dispatch exactly as the protocol prescribes: mode, runtime_id, reason and profile_evidence copied from the output. */
    dispatch(id, worker, role, { out, adopt = false, extra = {} } = {}) {
      out ??= h.dp(role, worker).out;
      assert.ok(out && out.mode, `dispatch-profile gave no dispatchable decision: ${JSON.stringify(out?.decision)}`);
      p.write(`${h.taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
      const event = { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: out.mode, role: out.agent_type, prompt_path: `agents/${id}-prompt.md`,
        ...(out.runtime_id ? { runtime_id: out.runtime_id } : {}), ...(out.profile_evidence ? { profile_evidence: out.profile_evidence } : {}),
        ...(out.reason ? { reason: out.reason } : {}), ...extra };
      const result = h.record(event, { adopt });
      assert.equal(result.status, 0, `record ${id} failed:\n${result.out}`);
      return event;
    },
    finish(id, runtimeId, outcome = 'completed') {
      p.write(`${h.taskPath}/agents/${id}-result.md`, 'Result.\n');
      const result = h.record({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...(runtimeId ? { runtime_id: runtimeId } : {}) });
      assert.equal(result.status, 0, `result ${id} failed:\n${result.out}`);
    },
    ids: () => p.records(h.taskPath).map(record => record.event.dispatch_id ?? record.event.type)
  };
  return h;
}
const field = (out, name) => out.fields.find(item => item.field === name);
const codes = out => out.diagnostics.map(item => item.code);

// ---------------------------------------------------------------------------------------------------------------
// Evaluator units (fixture inputs only; evaluateProfile is deterministic: no environment, no clock)

const profile = (model, effort, max_turns) => ({ model, effort, max_turns });
function evaluate(configured, installed, { effective = configured, role = 'planner' } = {}) {
  return evaluateProfile({ role, configured, effective, installed, anchor: null, reuseContext: {} });
}

test('UNIT evaluator: a configured alias is always sent as a parameter, whatever the installed value is (D-04)', () => {
  for (const alias of ALIASES) {
    for (const installed of [alias, 'opus', 'haiku', 'inherit', FULL_ID, null]) {
      const result = evaluate(profile(alias, 'high', 30), profile(installed, 'high', 30));
      assert.equal(result.decision, 'dispatch', `${alias} against installed ${installed}`);
      assert.equal(result.agent_parameters.model, alias);
      assert.equal(result.agent_parameters.effort, 'high');
    }
  }
});

test('UNIT evaluator: aliases are exact and case-sensitive; other values need an exact definition match (D-02)', () => {
  const upper = evaluate(profile('Opus', 'high', 30), profile('opus', 'high', 30));
  assert.equal(upper.decision, 'blocked', 'Opus is not the alias opus');
  assert.ok(upper.diagnostics.some(item => item.code === 'model.not-sendable' && item.severity === 'error'));
  assert.deepEqual(upper.agent_parameters, {});
  assert.equal(upper.profile_evidence, null);

  const blocked = evaluate(profile(FULL_ID, 'high', 30), profile('opus', 'high', 30));
  assert.equal(blocked.decision, 'blocked');
  const diagnostic = blocked.diagnostics.find(item => item.code === 'model.not-sendable');
  assert.ok(diagnostic, JSON.stringify(blocked.diagnostics));
  assert.ok(diagnostic.message.includes(FULL_ID) && diagnostic.message.includes('opus'), 'names the configured and the installed value');
  for (const alias of ALIASES) assert.ok(diagnostic.message.includes(alias), 'lists ' + alias);

  const exact = evaluate(profile(FULL_ID, 'high', 30), profile(FULL_ID, 'high', 30));
  assert.equal(exact.decision, 'dispatch');
  assert.deepEqual(exact.agent_parameters, { effort: 'high' }, 'a definition-supplied model is never sent');
  assert.deepEqual(exact.fields.find(item => item.field === 'model').via, 'definition');
  const near = evaluate(profile(FULL_ID, 'high', 30), profile(FULL_ID + '-x', 'high', 30));
  assert.equal(near.decision, 'blocked', 'only an exact match counts');
});

test('UNIT evaluator: inherit is definition-supplied only when the installed definition declares inherit', () => {
  const declared = evaluate(profile('inherit', 'medium', 30), profile('inherit', 'medium', 30));
  assert.equal(declared.decision, 'dispatch');
  assert.equal(declared.fields.find(item => item.field === 'model').via, 'definition');
  assert.equal(Object.hasOwn(declared.agent_parameters, 'model'), false);
  for (const installed of ['opus', FULL_ID, null]) {
    const result = evaluate(profile('inherit', 'medium', 30), profile(installed, 'medium', 30));
    assert.equal(result.decision, 'blocked', `installed ${installed}`);
    assert.ok(result.diagnostics.some(item => item.code === 'model.inherit-not-declared'), JSON.stringify(result.diagnostics));
  }
});

test('UNIT evaluator: max_turns equal is definition-supplied, lower warns, higher or unverifiable blocks (D-01)', () => {
  const equal = evaluate(profile('opus', 'high', 30), profile('opus', 'high', 30));
  assert.equal(equal.decision, 'dispatch');
  assert.deepEqual([equal.fields.find(item => item.field === 'max_turns').value, equal.fields.find(item => item.field === 'max_turns').via], [30, 'definition']);
  assert.deepEqual(equal.diagnostics.filter(item => item.field === 'max_turns'), []);

  const lower = evaluate(profile('opus', 'high', 30), profile('opus', 'high', 20));
  assert.equal(lower.decision, 'dispatch');
  const turns = lower.fields.find(item => item.field === 'max_turns');
  assert.deepEqual([turns.configured, turns.value, turns.via], [30, 20, 'definition'], 'the cap in effect is the installed one');
  const warning = lower.diagnostics.find(item => item.code === 'max_turns.installed-lower');
  assert.equal(warning.severity, 'warning');
  assert.match(warning.message, /30/);
  assert.match(warning.message, /20/);

  const higher = evaluate(profile('opus', 'high', 30), profile('opus', 'high', 31));
  assert.equal(higher.decision, 'blocked');
  assert.ok(higher.diagnostics.some(item => item.code === 'max_turns.installed-higher' && item.severity === 'error'));
  for (const unverifiable of [null, undefined]) {
    const result = evaluate(profile('opus', 'high', 30), { model: 'opus', effort: 'high', max_turns: unverifiable });
    assert.equal(result.decision, 'blocked');
    assert.ok(result.diagnostics.some(item => item.code === 'max_turns.unverifiable'), JSON.stringify(result.diagnostics));
  }
  for (const result of [higher, evaluate(profile('opus', 'high', 30), { model: 'opus', effort: 'high', max_turns: null })]) {
    assert.deepEqual(result.agent_parameters, {});
    assert.equal(result.profile_evidence, null, 'a blocked decision records nothing as requested');
  }
});

test('UNIT evaluator: effort is always a parameter; the effective profile drives the decision while configured is kept verbatim', () => {
  for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
    const result = evaluate(profile('opus', effort, 30), profile('opus', 'low', 30));
    assert.equal(result.agent_parameters.effort, effort);
    assert.deepEqual([field0(result, 'effort').value, field0(result, 'effort').via], [effort, 'parameter']);
  }
  // A recorded task cap (effective) narrows the configured value; configured stays as reported.
  const narrowed = evaluate(profile('opus', 'high', 30), profile('opus', 'high', 20), { effective: profile('opus', 'high', 20) });
  assert.equal(narrowed.decision, 'dispatch');
  assert.equal(field0(narrowed, 'max_turns').configured, 30);
  assert.equal(field0(narrowed, 'max_turns').effective, 20);
  assert.deepEqual(narrowed.diagnostics.filter(item => item.code === 'max_turns.installed-lower'), []);
});
function field0(result, name) { return result.fields.find(item => item.field === name); }

test('UNIT evaluator: it is deterministic and does not mutate its input', () => {
  const input = { role: 'planner', configured: profile('sonnet', 'low', 30), effective: profile('sonnet', 'low', 30),
    installed: profile('opus', 'high', 20), anchor: null, reuseContext: {} };
  const before = structuredClone(input);
  const first = evaluateProfile(input);
  assert.deepEqual(input, before);
  assert.deepEqual(evaluateProfile(structuredClone(input)), first);
  assert.deepEqual(JSON.parse(JSON.stringify(first)), first, 'the result is plain JSON data');
});

test('UNIT installedProfiles parses the frontmatter block only and counts maxTurns as verified only for a plain positive integer', t => {
  const dir = tempDir(t, 'kordrun-runtime-');
  const write = (role, front, body = '') => writeFileSync(join(dir, role + '.md'), `---\nname: ${role}\n${front}\n---\n${body}\n`);
  write('planner', 'model: opus\neffort: high\nmaxTurns: 30');
  write('plan-critic', 'model: opus\neffort: xhigh\nmaxTurns: 030');
  write('implementer', 'model: opus\neffort: high\nmaxTurns: 0');
  write('test-writer', 'model: sonnet\neffort: high\nmaxTurns: many');
  write('code-reviewer', 'model: opus\neffort: xhigh\nmaxTurns: 4e1');
  write('docs-updater', 'model: sonnet\neffort: medium', 'maxTurns: 30');
  const parsed = installedProfiles(dir);
  assert.equal(parsed.planner.max_turns, 30);
  assert.equal(parsed['plan-critic'].max_turns, null, 'leading zero');
  assert.equal(parsed.implementer.max_turns, null, 'zero');
  assert.equal(parsed['test-writer'].max_turns, null, 'text');
  assert.equal(parsed['code-reviewer'].max_turns, null, 'exponent');
  assert.equal(parsed['docs-updater'].max_turns, null, 'a maxTurns line in the body is not frontmatter');
  assert.equal(parsed['bug-investigator'].max_turns, null, 'a missing definition is unverifiable');
  assert.equal(parsed['bug-investigator'].model, null);
  assert.equal(parsed['test-writer'].max_turns_raw, 'many', 'the raw text is kept for diagnostics');
});

test('D-14 the shared default profiles equal the plugin agent frontmatter for all seven roles', () => {
  const shared = JSON.parse(readFileSync(join(import.meta.dirname, '../tools/workflow/config-defaults.v1.json'), 'utf8')).values.agents.profiles;
  const roles = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];
  assert.deepEqual(Object.keys(INSTALLED).sort(), [...roles].sort());
  for (const role of roles) assert.deepEqual(shared[role], INSTALLED[role], `${role}: a divergence would block every configured project`);
  const parsed = installedProfiles(join(import.meta.dirname, '../plugin/agents'));
  for (const role of roles) assert.deepEqual([parsed[role].model, parsed[role].effort, parsed[role].max_turns],
    [shared[role].model, shared[role].effort, shared[role].max_turns], role);
});

// ---------------------------------------------------------------------------------------------------------------
// dispatch-profile command: fresh decisions

test('CLI (fixture) roles with different configured settings get different parameters and fields in the settled JSON shape', t => {
  const h = harness(t);
  const taskPath = h.start();
  const sha = h.p.records(taskPath)[0].evidence.sha256;

  const planner = h.dp('planner', 'W-plan');
  assert.equal(planner.status, 0, planner.raw);
  const out = planner.out;
  for (const key of ['kind', 'schema', 'configured', 'task', 'role', 'agent_type', 'worker_id', 'decision', 'mode', 'call', 'runtime_id', 'agent_parameters', 'profile_evidence', 'fresh_agent_parameters', 'fresh_profile_evidence', 'reason', 'config_record', 'fields', 'diagnostics']) assert.ok(Object.hasOwn(out, key), 'missing ' + key);
  assert.equal(out.kind, 'kordrun-dispatch-profile');
  assert.equal(out.schema, 1);
  assert.equal(out.configured, true);
  assert.equal(out.task, taskPath);
  assert.deepEqual([out.role, out.agent_type, out.worker_id], ['planner', 'kordrun:planner', 'W-plan']);
  assert.deepEqual([out.decision, out.mode, out.call, out.runtime_id, out.reason], ['dispatch', 'new', 'agent', null, null]);
  assert.deepEqual(out.config_record, { sequence: 1, resolution_path: 'config/001-resolution.json', evidence_sha256: sha });
  assert.deepEqual(out.agent_parameters, { model: 'sonnet', effort: 'low' });
  const model = field(out, 'model'), effort = field(out, 'effort'), turns = field(out, 'max_turns');
  assert.deepEqual([model.configured, model.effective, model.installed, model.value, model.via], ['sonnet', 'sonnet', INSTALLED.planner.model, 'sonnet', 'parameter']);
  assert.deepEqual([effort.configured, effort.effective, effort.installed, effort.value, effort.via], ['low', 'low', INSTALLED.planner.effort, 'low', 'parameter']);
  assert.deepEqual([turns.configured, turns.effective, turns.installed, turns.value, turns.via], [30, 30, 30, 30, 'definition']);
  assert.match(model.status, /parameter/);
  assert.match(turns.status, /definition/);
  assert.deepEqual(out.diagnostics, []);
  assert.deepEqual(out.profile_evidence, {
    schema: 1, role: 'planner', config_record: 1,
    configured: { model: 'sonnet', effort: 'low', max_turns: 30 }, effective: { model: 'sonnet', effort: 'low', max_turns: 30 },
    installed: { model: INSTALLED.planner.model, effort: INSTALLED.planner.effort, max_turns: 30 },
    requested: { model: { value: 'sonnet', via: 'parameter' }, effort: { value: 'low', via: 'parameter' }, max_turns: { value: 30, via: 'definition' } },
    in_effect_from: null, in_effect: null, warnings: [], profile_change: null
  });

  const implementer = h.dp('kordrun:implementer', 'W-impl');
  assert.equal(implementer.status, 0);
  assert.deepEqual(implementer.out.agent_parameters, { model: 'haiku', effort: 'max' });
  assert.deepEqual([implementer.out.role, implementer.out.agent_type], ['implementer', 'kordrun:implementer']);
  assert.equal(field(implementer.out, 'max_turns').value, INSTALLED.implementer.max_turns);

  const reviewer = h.dp('code-reviewer', 'W-review');
  assert.deepEqual(reviewer.out.agent_parameters, { model: INSTALLED['code-reviewer'].model, effort: INSTALLED['code-reviewer'].effort },
    'a role without overrides sends the shared default, which equals the installed value');
  assert.notDeepEqual(planner.out.agent_parameters, implementer.out.agent_parameters);
  assert.notDeepEqual(planner.out.fields, reviewer.out.fields);
  // The command is read-only: it records nothing.
  assert.deepEqual(h.p.records(taskPath).map(record => record.event.type), ['config-resolution']);
});

test('CLI (fixture) a lower installed cap dispatches with a warning and the installed cap is the one in effect', t => {
  const h = harness(t);
  h.start();
  const result = h.dp('plan-critic', 'W-critic');
  assert.equal(result.status, 0, result.raw);
  const turns = field(result.out, 'max_turns');
  assert.deepEqual([turns.configured, turns.installed, turns.value, turns.via], [30, 25, 25, 'definition']);
  assert.match(turns.status, /warning/);
  const warning = result.out.diagnostics.find(item => item.code === 'max_turns.installed-lower');
  assert.ok(warning && warning.severity === 'warning' && warning.field === 'max_turns', JSON.stringify(result.out.diagnostics));
  assert.deepEqual(result.out.profile_evidence.warnings, [{ code: 'max_turns.installed-lower', configured: 30, in_effect: 25 }]);
  assert.deepEqual(result.out.profile_evidence.requested.max_turns, { value: 25, via: 'definition' });
  assert.deepEqual(result.out.profile_evidence.configured.max_turns, 30, 'configured stays verbatim');
});

test('CLI (fixture) always-send: an alias equal to the installed value is still sent, and a different installed value does not suppress it', t => {
  const h = harness(t, { config: defaultConfig() });
  h.start();
  const same = h.dp('planner', 'W-a');
  assert.deepEqual(same.out.agent_parameters, { model: INSTALLED.planner.model, effort: INSTALLED.planner.effort });
  h.edit('planner', { model: 'haiku', effort: 'low' });
  const different = h.dp('planner', 'W-b');
  assert.equal(different.status, 0, different.raw);
  assert.deepEqual(different.out.agent_parameters, { model: 'opus', effort: 'high' }, 'the configured profile wins over the installed definition');
  assert.equal(field(different.out, 'model').installed, 'haiku');
});

test('CLI (fixture) blocked cases exit 1, send nothing, record nothing as requested and name the remedy values', async t => {
  const blockedRun = (sub, { config, edits = {} }) => {
    const h = harness(sub, { config });
    h.start();
    for (const [role, patch] of Object.entries(edits)) h.edit(role, patch);
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 1, result.raw);
    const out = result.out;
    assert.equal(out.decision, 'blocked');
    assert.deepEqual([out.mode, out.call, out.profile_evidence, out.reason], [null, null, null, null]);
    assert.deepEqual(out.agent_parameters, {});
    assert.ok(out.diagnostics.some(item => item.severity === 'error'));
    assert.ok(out.fields.length >= 1);
    assert.deepEqual(h.p.records(h.taskPath).map(record => record.event.type), ['config-resolution'], 'nothing is recorded');
    return { h, out };
  };
  const withPlanner = patch => mergeConfig(defaultConfig(), { agents: { profiles: { planner: patch } } });

  await t.test('a full model ID the installed definition does not declare', sub => {
    const { out } = blockedRun(sub, { config: withPlanner({ model: FULL_ID }) });
    const diagnostic = out.diagnostics.find(item => item.code === 'model.not-sendable');
    assert.ok(diagnostic, JSON.stringify(out.diagnostics));
    assert.equal(diagnostic.field, 'model');
    assert.ok(diagnostic.message.includes(FULL_ID) && diagnostic.message.includes(INSTALLED.planner.model));
    for (const alias of ALIASES) assert.ok(diagnostic.message.includes(alias), 'the message lists ' + alias);
    assert.equal(field(out, 'model').status, 'blocked');
  });
  await t.test('inherit that the installed definition does not declare', sub => {
    const { out } = blockedRun(sub, { config: withPlanner({ model: 'inherit' }) });
    assert.ok(out.diagnostics.some(item => item.code === 'model.inherit-not-declared'), JSON.stringify(out.diagnostics));
  });
  await t.test('an installed cap higher than the configured one', sub => {
    const { out } = blockedRun(sub, { config: defaultConfig(), edits: { planner: { maxTurns: '31' } } });
    assert.ok(out.diagnostics.some(item => item.code === 'max_turns.installed-higher'), JSON.stringify(out.diagnostics));
    assert.equal(field(out, 'max_turns').status, 'blocked');
  });
  await t.test('an installed cap that cannot be verified (missing or not an integer)', sub => {
    for (const edit of [{ maxTurns: null }, { maxTurns: 'lots' }, { maxTurns: '030' }]) {
      const { out } = blockedRun(sub, { config: defaultConfig(), edits: { planner: edit } });
      assert.ok(out.diagnostics.some(item => item.code === 'max_turns.unverifiable'), JSON.stringify([edit, out.diagnostics]));
    }
  });
  await t.test('a blocked role does not stop the other roles', sub => {
    const h = harness(sub, { config: defaultConfig() });
    h.start();
    h.edit('planner', { maxTurns: '31' });
    assert.equal(h.dp('planner', 'W-plan').status, 1);
    assert.equal(h.dp('implementer', 'W-impl').status, 0);
  });
});

test('CLI (fixture) allowed cases: an exact full ID, a declared inherit and an equal cap are definition-supplied; nothing is sent for them', async t => {
  await t.test('full model ID declared exactly by the installed definition', sub => {
    const h = harness(sub, { config: mergeConfig(defaultConfig(), { agents: { profiles: { planner: { model: FULL_ID } } } }) });
    h.start();
    h.edit('planner', { model: FULL_ID });
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 0, result.raw);
    assert.deepEqual(result.out.agent_parameters, { effort: INSTALLED.planner.effort }, 'no model parameter');
    assert.deepEqual([field(result.out, 'model').value, field(result.out, 'model').via], [FULL_ID, 'definition']);
    assert.deepEqual(result.out.profile_evidence.requested.model, { value: FULL_ID, via: 'definition' });
    assert.deepEqual(result.out.profile_evidence.installed.model, FULL_ID);
  });
  await t.test('inherit declared by the installed definition', sub => {
    const h = harness(sub, { config: mergeConfig(defaultConfig(), { agents: { profiles: { planner: { model: 'inherit' } } } }) });
    h.start();
    h.edit('planner', { model: 'inherit' });
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 0, result.raw);
    assert.equal(Object.hasOwn(result.out.agent_parameters, 'model'), false);
    assert.deepEqual(result.out.profile_evidence.requested.model, { value: 'inherit', via: 'definition' });
  });
  await t.test('an equal cap', sub => {
    const h = harness(sub, { config: defaultConfig() });
    h.start();
    const result = h.dp('planner', 'W-plan');
    assert.deepEqual(result.out.profile_evidence.requested.max_turns, { value: 30, via: 'definition' });
    assert.deepEqual(result.out.profile_evidence.warnings, []);
  });
});

test('CLI (fixture) usage errors exit 2: unknown role, missing worker, a worker with another role, a worker with an active dispatch', t => {
  const h = harness(t, { config: defaultConfig() });
  const taskPath = h.start();
  assert.equal(h.dp('reviewer', 'W-x').status, 2);
  assert.equal(h.dp('kordrun:nobody', 'W-x').status, 2);
  assert.equal(h.dp('dayflow-planner', 'W-x').status, 2);
  assert.equal(h.run(['dispatch-profile', taskPath, '--role', 'planner']).status, 2, 'a worker is required');
  h.dispatch('D001', 'W-plan', 'planner');
  const active = h.dp('planner', 'W-plan');
  assert.equal(active.status, 2, 'the worker has an unfinished dispatch');
  h.finish('D001', 'agent-1');
  const other = h.dp('implementer', 'W-plan');
  assert.equal(other.status, 2, 'W-plan holds the planner role');
});

// ---------------------------------------------------------------------------------------------------------------
// Resume, replacement and the anchor

test('CLI (fixture) fresh, resume and resume-after-resume: nothing is sent and in_effect_from stays on the original anchor', t => {
  const h = harness(t);
  const taskPath = h.start();
  const first = h.dp('planner', 'W-plan').out;
  h.dispatch('D001', 'W-plan', 'planner', { out: first });
  h.finish('D001', 'agent-plan-1');

  const resume = h.dp('planner', 'W-plan');
  assert.equal(resume.status, 0, resume.raw);
  const out = resume.out;
  assert.deepEqual([out.decision, out.mode, out.call, out.runtime_id], ['resume', 'resume', 'send-message', 'agent-plan-1']);
  assert.deepEqual(out.agent_parameters, {});
  assert.equal(out.reason, null);
  const evidence = out.profile_evidence;
  assert.equal(evidence.requested, null);
  assert.equal(evidence.in_effect_from, 'D001');
  assert.deepEqual(evidence.in_effect, first.profile_evidence.requested, 'copied from the anchor');
  assert.equal(evidence.config_record, 1);
  assert.deepEqual(out.fresh_agent_parameters, { model: 'sonnet', effort: 'low' }, 'what a replacement made for another reason would send');
  assert.equal(out.fresh_profile_evidence.in_effect_from, null);
  h.dispatch('D002', 'W-plan', 'planner', { out });
  h.finish('D002', 'agent-plan-1');

  const again = h.dp('planner', 'W-plan').out;
  assert.equal(again.decision, 'resume');
  assert.equal(again.profile_evidence.in_effect_from, 'D001', 'a resume never moves the anchor');
  assert.deepEqual(again.profile_evidence.in_effect, first.profile_evidence.requested);
  h.dispatch('D003', 'W-plan', 'planner', { out: again });
  const stored = h.p.records(taskPath).filter(record => record.event.type === 'dispatch').map(record => record.event);
  assert.deepEqual(stored.map(event => [event.dispatch_id, event.mode, event.profile_evidence.in_effect_from]), [['D001', 'new', null], ['D002', 'resume', 'D001'], ['D003', 'resume', 'D001']]);
});

test('CLI (fixture) a configuration change is unresolved (exit 3) until resume, then a changed alias or effort requires a replacement with a generated reason', t => {
  const h = harness(t);
  const taskPath = h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  h.p.commitConfig(mergeConfig(PROFILE_CONFIG, { agents: { profiles: { planner: { model: 'haiku', effort: 'xhigh' } } } }));

  const unresolved = h.dp('planner', 'W-plan');
  assert.equal(unresolved.status, 3, unresolved.raw);
  assert.equal(unresolved.out.kind, 'kordrun-precondition');
  assert.equal(unresolved.out.code, 'config-changed-unresolved');
  assert.match(unresolved.out.message, /resume/);

  assert.equal(h.resume().configuration.status, 'appended');
  const result = h.dp('planner', 'W-plan');
  assert.equal(result.status, 0, result.raw);
  const out = result.out;
  assert.deepEqual([out.decision, out.mode, out.call], ['replacement-required', 'replacement', 'agent']);
  assert.equal(out.runtime_id, null, 'the previous runtime ID is not reused');
  assert.deepEqual(out.agent_parameters, { model: 'haiku', effort: 'xhigh' }, 'a replacement sends the fresh profile');
  assert.match(out.reason, /D001/);
  assert.match(out.reason, /model/);
  assert.match(out.reason, /effort/);
  const latest = h.p.configRecords(taskPath).at(-1).sequence;
  assert.ok(latest > 2, 'the second resolution is recorded after the dispatch and its result');
  assert.equal(out.config_record.sequence, latest, 'config_record is the record sequence of the latest resolution');
  const change = out.profile_evidence.profile_change;
  assert.deepEqual(change.map(item => item.field).sort(), ['effort', 'model']);
  const effort = change.find(item => item.field === 'effort');
  assert.match(JSON.stringify([effort.from, effort.to]), /low.*xhigh/);
  assert.equal(out.profile_evidence.config_record, latest);
  assert.deepEqual(out.profile_evidence.requested.model, { value: 'haiku', via: 'parameter' });
  assert.equal(out.profile_evidence.in_effect_from, null);

  // Recording the replacement makes it the new anchor; the same worker then resumes under the new profile.
  h.dispatch('D002', 'W-plan', 'planner', { out });
  h.finish('D002', 'agent-plan-2');
  const next = h.dp('planner', 'W-plan').out;
  assert.equal(next.decision, 'resume');
  assert.equal(next.runtime_id, 'agent-plan-2');
  assert.equal(next.profile_evidence.in_effect_from, 'D002');
  assert.equal(h.p.records(taskPath).filter(record => record.event.type === 'dispatch').length, 2);
});

test('CLI (fixture) a changed installed cap or a changed definition-supplied model requires a replacement; an unrelated configuration change does not', async t => {
  await t.test('installed cap changed between runs', sub => {
    const h = harness(sub, { config: defaultConfig() });
    h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    assert.equal(h.dp('planner', 'W-plan').out.decision, 'resume');
    h.edit('planner', { maxTurns: '25' });
    h.edit('implementer', { maxTurns: '70' });
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 0, result.raw);
    assert.equal(result.out.decision, 'replacement-required');
    const change = result.out.profile_evidence.profile_change.find(item => item.field === 'max_turns');
    assert.ok(change, JSON.stringify(result.out.profile_evidence.profile_change));
    assert.match(JSON.stringify([change.from, change.to]), /30.*25/);
    assert.match(result.out.reason, /maxTurns/);
    assert.ok(result.out.diagnostics.some(item => item.code === 'max_turns.installed-lower'), 'the lower cap is still warned about');
    assert.deepEqual(result.out.profile_evidence.requested.max_turns, { value: 25, via: 'definition' });
  });
  await t.test('definition-supplied model changed', sub => {
    const config = id => mergeConfig(defaultConfig(), { agents: { profiles: { planner: { model: id } } } });
    const h = harness(sub, { config: config(FULL_ID) });
    h.start();
    h.edit('planner', { model: FULL_ID });
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    assert.equal(h.dp('planner', 'W-plan').out.decision, 'resume');
    h.p.commitConfig(config(OTHER_ID));
    h.resume();
    h.edit('planner', { model: OTHER_ID });
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.out.decision, 'replacement-required');
    const change = result.out.profile_evidence.profile_change.find(item => item.field === 'model');
    assert.match(JSON.stringify([change.from, change.to]), new RegExp(FULL_ID + '.*' + OTHER_ID));
    assert.deepEqual(result.out.agent_parameters.model, undefined, 'a definition-supplied model is never sent');
  });
  await t.test('a configuration change that leaves the role profile equal keeps the resume', sub => {
    const h = harness(sub, { config: defaultConfig() });
    h.start();
    h.dispatch('D001', 'W-plan', 'planner');
    h.finish('D001', 'agent-plan-1');
    h.p.commitConfig(mergeConfig(defaultConfig(), { project: { name: 'Renamed' } }));
    h.resume();
    const result = h.dp('planner', 'W-plan').out;
    assert.equal(result.decision, 'resume');
    const latest = h.p.configRecords(h.taskPath).at(-1).sequence;
    assert.equal(result.config_record.sequence, latest);
    assert.equal(result.profile_evidence.in_effect_from, 'D001');
    assert.equal(result.profile_evidence.config_record, latest, 'the fragment names the latest resolution');
  });
});

test('CLI (fixture) blocked takes precedence over resume and replacement', t => {
  const h = harness(t, { config: defaultConfig() });
  h.start();
  h.dispatch('D001', 'W-plan', 'planner');
  h.finish('D001', 'agent-plan-1');
  h.edit('planner', { maxTurns: '31' });
  const result = h.dp('planner', 'W-plan');
  assert.equal(result.status, 1, result.raw);
  assert.equal(result.out.decision, 'blocked');
  assert.deepEqual([result.out.mode, result.out.runtime_id, result.out.profile_evidence], [null, null, null]);
  h.edit('planner', { maxTurns: '30', model: 'inherit' });
  const second = h.dp('planner', 'W-plan');
  assert.equal(second.status, 0, 'the configured model opus is an alias, so an installed inherit is not a blocker');
  assert.equal(second.out.decision, 'resume', 'the requested settings are unchanged, so the worker is still resumable');
});

test('CLI (fixture) legacy anchors force a replacement and the reason names the case', async t => {
  await t.test('an anchor dispatched before configuration was adopted', sub => {
    const h = harness(sub, { bootstrap: true });
    h.start('historic');
    h.dispatch('D001', 'W-plan', 'planner', { adopt: true });
    h.finish('D001', 'agent-plan-1');
    h.p.commitConfig(json({ schema_version: 1, project: { id: 'hist-demo', name: 'Historical' },
      repository: { host: 'github', slug: 'owner/hist-demo', default_branch: 'trunk' }, tasks: { root: 'docs/tasks' } }));
    assert.equal(h.resume().configuration.status, 'adopted');
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 0, result.raw);
    assert.equal(result.out.decision, 'replacement-required');
    assert.match(result.out.reason, /D001/);
    assert.match(result.out.reason, /before configuration was adopted/);
    assert.match(result.out.reason, /record \d+|record/);
    assert.deepEqual(result.out.agent_parameters, { model: INSTALLED.planner.model, effort: INSTALLED.planner.effort });
  });
  await t.test('a legacy dispatch record without profile_evidence in a configured task', sub => {
    const h = harness(sub, { config: defaultConfig() });
    h.start();
    writeLegacyDispatch(h, 'D001', 'W-plan', 'kordrun:planner', 'agent-plan-1');
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.status, 0, result.raw);
    assert.equal(result.out.decision, 'replacement-required');
    assert.match(result.out.reason, /D001 is a legacy dispatch record without profile_evidence/);
    assert.doesNotMatch(result.out.reason, /before configuration was adopted/);
  });
});

/**
 * An immutable legacy record pair written to disk directly (the recorder no longer accepts a configured kordrun dispatch
 * without profile_evidence, so this is how a pre-upgrade audit looks): a dispatch with the old coordinator-reported
 * `profile`, and its completed result.
 */
function writeLegacyDispatch(h, id, worker, role, runtimeId, profile = { model: 'opus', effort: 'high' }) {
  const { p, taskPath } = h;
  const folder = join(p.root, taskPath);
  const existing = p.records(taskPath).length;
  const hash = path => lfHashOf(readFileSync(join(folder, path)));
  const put = (sequence, event, path) => writeFileSync(join(folder, 'records', String(sequence).padStart(6, '0') + '.json'), JSON.stringify({
    schema_version: 1, sequence, recorded_at: new Date(Date.UTC(2026, 11, 6, 12, sequence)).toISOString(), event,
    evidence: { path, algorithm: 'sha256-utf8-lf-v1', sha256: hash(path) } }, null, 2) + '\n');
  p.write(`${taskPath}/agents/${id}-prompt.md`, 'Prompt.\n');
  p.write(`${taskPath}/agents/${id}-result.md`, 'Result.\n');
  put(existing + 1, { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, runtime_id: null, profile, phase: null, group: null,
    dependencies: [], ownership: [], snapshot: null, prompt_path: `agents/${id}-prompt.md`, reason: null }, `agents/${id}-prompt.md`);
  put(existing + 2, { type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, runtime_id: runtimeId }, `agents/${id}-result.md`);
}
function lfHashOf(bytes) { return createHash('sha256').update(Buffer.from(bytes).toString('utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex'); }

// ---------------------------------------------------------------------------------------------------------------
// Unconfigured tasks

test('CLI (fixture) an unconfigured task gets configured:false, no parameters and no evidence; reuse rules still apply', async t => {
  await t.test('unknown worker, finished worker with a runtime ID, and a worker without one', sub => {
    const h = harness(sub, { bootstrap: true });
    h.start('historic');
    const fresh = h.dp('planner', 'W-plan');
    assert.equal(fresh.status, 0, fresh.raw);
    assert.deepEqual([fresh.out.configured, fresh.out.decision, fresh.out.mode, fresh.out.call], [false, 'dispatch', 'new', 'agent']);
    assert.deepEqual(fresh.out.agent_parameters, {});
    assert.equal(fresh.out.profile_evidence, null);
    assert.equal(fresh.out.config_record, null);
    h.dispatch('D001', 'W-plan', 'planner', { out: fresh.out, adopt: true });
    h.finish('D001', 'agent-plan-1');
    const resume = h.dp('planner', 'W-plan').out;
    assert.deepEqual([resume.decision, resume.mode, resume.call, resume.runtime_id], ['resume', 'resume', 'send-message', 'agent-plan-1']);
    assert.deepEqual(resume.agent_parameters, {});
    assert.equal(resume.profile_evidence, null);

    h.dispatch('D002', 'W-other', 'implementer');
    h.finish('D002', null);
    const noTarget = h.dp('implementer', 'W-other');
    assert.equal(noTarget.status, 0, noTarget.raw);
    assert.deepEqual([noTarget.out.decision, noTarget.out.mode, noTarget.out.call, noTarget.out.runtime_id], ['replacement-required', 'replacement', 'agent', null]);
    assert.match(noTarget.out.reason, /runtime ID unknown; SendMessage has no target/);
    assert.equal(noTarget.out.profile_evidence, null);
  });
  await t.test('follow-up reuse: a reconstructed parent session and a different session forbid a resume', sub => {
    const h = harness(sub, { bootstrap: true });
    h.start('historic');
    h.dispatch('D001', 'W-plan', 'planner', { adopt: true });
    h.finish('D001', 'agent-plan-1');
    const follow = (round, mode, session) => {
      h.p.write(`${h.taskPath}/follow-ups/${round}/prompt.md`, 'Follow-up.\n');
      const result = h.record({ type: 'follow-up', action: 'start', follow_up_id: round, session_id: session, context_mode: mode, prompt_path: `follow-ups/${round}/prompt.md` });
      assert.equal(result.status, 0, result.out);
    };
    follow('F001', 'reconstructed', 'session-new');
    const reconstructed = h.dp('planner', 'W-plan');
    assert.equal(reconstructed.out.decision, 'replacement-required');
    assert.match(reconstructed.out.reason, /parent session|reconstructed/);
    // A continued round keeps a worker without a recorded parent session; it cannot cross sessions once one is recorded.
    h.dispatch('D002', 'W-late', 'implementer', { out: { ...reconstructed.out, mode: 'new', runtime_id: null, reason: null, profile_evidence: null, agent_type: 'kordrun:implementer' } });
    h.finish('D002', 'agent-late-1');
    h.p.write(`${h.taskPath}/follow-ups/F001/evidence.md`, 'Done.\n');
    assert.equal(h.record({ type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/evidence.md' }).status, 0);
    follow('F002', 'continued', 'session-other');
    const crossed = h.dp('implementer', 'W-late');
    assert.equal(crossed.out.decision, 'replacement-required');
    assert.match(crossed.out.reason, /parent session|session/);
  });
  await t.test('a follow-up resume needs the actual runtime ID', sub => {
    const h = harness(sub, { bootstrap: true });
    h.start('historic');
    h.dispatch('D001', 'W-plan', 'planner', { adopt: true });
    h.finish('D001', null);
    h.p.write(`${h.taskPath}/follow-ups/F001/prompt.md`, 'Follow-up.\n');
    assert.equal(h.record({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' }).status, 0);
    const result = h.dp('planner', 'W-plan');
    assert.equal(result.out.decision, 'replacement-required');
    assert.match(result.out.reason, /runtime ID/);
  });
});

// ---------------------------------------------------------------------------------------------------------------
// Environment warnings

test('CLI (fixture) environment overrides produce non-blocking warnings that name the variable only and never reach profile_evidence', t => {
  const h = harness(t);
  h.start();
  const secret = 'value-must-not-be-echoed';
  const env = { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: secret, CLAUDE_CODE_EFFORT_LEVEL: secret, CLAUDE_CODE_SUBAGENT_MODEL: secret };
  const result = h.dp('planner', 'W-plan', { env });
  assert.equal(result.status, 0, result.raw);
  const warnings = result.out.diagnostics.filter(item => item.code.startsWith('env.'));
  assert.deepEqual(warnings.map(item => item.code).sort(), ['env.effort-override', 'env.model-force-override', 'env.subagent-model-default']);
  for (const item of warnings) assert.equal(item.severity, 'warning');
  const message = code => warnings.find(item => item.code === code).message;
  assert.match(message('env.model-force-override'), /CLAUDE_CODE_SUBAGENT_MODEL_FORCE/);
  assert.match(message('env.model-force-override'), /overrid/i);
  assert.match(message('env.effort-override'), /CLAUDE_CODE_EFFORT_LEVEL/);
  assert.match(message('env.effort-override'), /overrid/i);
  assert.match(message('env.subagent-model-default'), /CLAUDE_CODE_SUBAGENT_MODEL\b/);
  assert.match(message('env.subagent-model-default'), /below|rank|lower/i, 'plain SUBAGENT_MODEL ranks below the Agent parameter');
  assert.ok(!result.stdout.includes(secret), 'the value is never echoed');
  assert.doesNotMatch(JSON.stringify(result.out.profile_evidence), /env\.|CLAUDE_CODE/);
  assert.deepEqual(result.out.agent_parameters, { model: 'sonnet', effort: 'low' }, 'the warning does not change what is sent');

  // The recorder accepts the same fragment whatever the environment of the recording process.
  h.dispatch('D001', 'W-plan', 'planner', { out: result.out });
  const clean = h.dp('implementer', 'W-impl', { env: { CLAUDE_CODE_SUBAGENT_MODEL_FORCE: undefined, CLAUDE_CODE_EFFORT_LEVEL: undefined, CLAUDE_CODE_SUBAGENT_MODEL: undefined } });
  if (!Object.keys(process.env).some(name => name.startsWith('CLAUDE_CODE_SUBAGENT_MODEL') || name === 'CLAUDE_CODE_EFFORT_LEVEL')) {
    assert.deepEqual(clean.out.diagnostics.filter(item => item.code.startsWith('env.')), []);
  }
});

test('CLI (fixture) the relocated runtime reads the installed definitions of its own artifact, not those of the checkout', t => {
  const h = harness(t, { config: defaultConfig() });
  h.start();
  appendFileSync(join(h.p.root, 'README.md'), 'unrelated edit\n');
  h.edit('planner', { maxTurns: '31' });
  assert.equal(h.dp('planner', 'W-plan').status, 1, 'the edited artifact definition decides');
  const checkout = h.p.run(['dispatch-profile', h.taskPath, '--role', 'planner', '--worker', 'W-plan']);
  assert.equal(checkout.status, 0, 'the repository checkout runtime uses plugin/agents, which is unedited:\n' + checkout.out);
});
