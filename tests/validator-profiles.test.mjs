// Validator profiles (checklist row 2, AT-15): validate.mjs takes its role profiles from the loader's effective profiles when a
// root kordrun.config.json exists and from the shared defaults otherwise; Kordrun's own CLI output and exit code do not change.
// Decision 003: the shared test-writer effort is medium; the inactive Dayflow templates keep high and the CLI checks them against
// the Dayflow example's profiles (templateProfiles), so that is the only deviation between the template and shared sets.
// The module is imported as a namespace so that a missing export fails only the cases that need it.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, tempDir, json, minimal, pluginProfiles, initRepository, isolatedGitEnv, put } from './config-fixtures.mjs';
import { copyToolRoot } from './step5-fixtures.mjs';
import * as validator from '../tools/workflow/validate.mjs';

const TEMPLATES = join(REPO, 'templates/dayflow');
/** The profile table validate.mjs carried before this change (model and effort only); the Dayflow templates still match it. */
const LEGACY_TABLE = {
  planner: ['opus', 'high'], 'plan-critic': ['opus', 'xhigh'], implementer: ['opus', 'high'], 'test-writer': ['sonnet', 'high'],
  'code-reviewer': ['opus', 'xhigh'], 'docs-updater': ['sonnet', 'medium'], 'bug-investigator': ['opus', 'xhigh']
};
const SUCCESS_LINE = 'Workflow definitions and required files are valid.\n';
const plain = value => JSON.parse(JSON.stringify(value));
/** The Dayflow template profiles: the shared defaults with test-writer effort high (decision 003). */
const templateSet = () => ({ ...pluginProfiles(), 'test-writer': { ...pluginProfiles()['test-writer'], effort: 'high' } });
const agentFile = (definitions, role, prefix = 'dayflow-') => join(definitions, '.claude/agents', prefix + role + '.md');

function copyDefinitions(t) {
  const dir = tempDir(t, 'kordrun-definitions-');
  cpSync(join(TEMPLATES, '.claude'), join(dir, '.claude'), { recursive: true });
  return dir;
}
/** A temporary repository root holding only a project configuration (never committed: the validator reads the working tree). */
function configuredRoot(t, config) {
  const dir = tempDir(t, 'kordrun-validator-root-');
  initRepository(dir, isolatedGitEnv(tempDir(t, 'kordrun-gitenv-')));
  mkdirSync(join(dir, 'docs/tasks'), { recursive: true });
  put(dir, 'kordrun.config.json', typeof config === 'string' ? config : json(config));
  return dir;
}
const withProfiles = profiles => ({ ...minimal(), agents: { profiles } });
const runCli = (root, extraEnv = {}) => spawnSync(process.execPath, [join(root, 'tools/workflow/validate.mjs')],
  { cwd: root, encoding: 'utf8', timeout: 60000, env: { ...process.env, ...extraEnv } });

// ---------------------------------------------------------------------------------------------------------------
// Before = after

test('VP-01 the shared defaults equal the installed plugin definitions; the templates equal the legacy table and the template profiles; the two sets differ only in test-writer effort', () => {
  const defaults = JSON.parse(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'), 'utf8')).values.agents.profiles;
  assert.deepEqual(plain(defaults), pluginProfiles());
  const fromTemplates = {};
  for (const role of Object.keys(LEGACY_TABLE)) {
    const front = /^---\r?\n([\s\S]*?)\r?\n---/.exec(readFileSync(agentFile(TEMPLATES, role), 'utf8'))[1];
    const field = name => new RegExp('^' + name + ': (.+)$', 'm').exec(front)[1].trim();
    fromTemplates[role] = { model: field('model'), effort: field('effort'), max_turns: Number(field('maxTurns')) };
    assert.deepEqual([fromTemplates[role].model, fromTemplates[role].effort], LEGACY_TABLE[role], role + ' still matches the old validator table');
  }
  assert.deepEqual(fromTemplates, plain(validator.templateProfiles(REPO)), 'templates and the Dayflow example profiles (including max_turns) are one set');
  assert.deepEqual(fromTemplates, templateSet(), 'templates and shared defaults differ only in test-writer effort (high vs medium)');
  assert.equal(defaults['test-writer'].effort, 'medium');
});

test('VP-02 without a root configuration the profiles are the shared defaults, which equal the old validator table except test-writer effort medium', t => {
  assert.equal(typeof validator.validatorProfiles, 'function', 'validate.mjs exports validatorProfiles(root)');
  const root = tempDir(t, 'kordrun-validator-empty-');
  const profiles = plain(validator.validatorProfiles(root));
  assert.deepEqual(Object.keys(profiles).sort(), Object.keys(LEGACY_TABLE).sort());
  assert.deepEqual(profiles, pluginProfiles());
  for (const [role, [model, effort]] of Object.entries(LEGACY_TABLE)) {
    assert.deepEqual([profiles[role].model, profiles[role].effort], role === 'test-writer' ? [model, 'medium'] : [model, effort], role);
  }
});

test('VP-03 Kordrun\'s own validation is unchanged: no errors, same output text, exit 0', t => {
  assert.deepEqual(validator.validate(REPO, { definitionsRoot: TEMPLATES, profiles: validator.templateProfiles(REPO) }), []);
  const unconfigured = tempDir(t, 'kordrun-validator-unconfigured-');
  const sharedProfiles = validator.validatorProfiles(unconfigured);
  assert.ok(validator.validate(REPO, { definitionsRoot: TEMPLATES, profiles: sharedProfiles })
    .includes('.claude/agents/dayflow-test-writer.md: model/effort profile invalid'),
    'against the shared defaults the templates differ in test-writer effort');
  const result = runCli(REPO, {});
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stdout, SUCCESS_LINE);
  assert.equal(result.stderr, '');
});

test('VP-04 existing errors keep their text: a wrong model/effort, a wrong tool list and a missing file', t => {
  const definitions = copyDefinitions(t);
  const planner = agentFile(definitions, 'planner');
  writeFileSync(planner, readFileSync(planner, 'utf8').replace('effort: high', 'effort: low'));
  const critic = agentFile(definitions, 'plan-critic');
  writeFileSync(critic, readFileSync(critic, 'utf8').replace('tools: Read, Glob, Grep', 'tools: Read, Glob, Grep, Bash'));
  rmSync(agentFile(definitions, 'docs-updater'));
  const errors = validator.validate(REPO, { definitionsRoot: definitions });
  assert.ok(errors.includes('.claude/agents/dayflow-planner.md: model/effort profile invalid'), errors.join('\n'));
  assert.ok(errors.includes('.claude/agents/dayflow-plan-critic.md: reviewer tools must be read-only'), errors.join('\n'));
  assert.ok(errors.includes('Missing .claude/agents/dayflow-docs-updater.md'), errors.join('\n'));
});

// ---------------------------------------------------------------------------------------------------------------
// New behaviour

test('VP-05 profiles passed in are the oracle, and a frontmatter maxTurns above the configured max_turns is an error', t => {
  const definitions = copyDefinitions(t);
  const profiles = templateSet();
  assert.deepEqual(validator.validate(REPO, { definitionsRoot: definitions, profiles }), [], 'equal caps pass');
  const lowered = { ...profiles, planner: { ...profiles.planner, max_turns: profiles.planner.max_turns - 1 } };
  const errors = validator.validate(REPO, { definitionsRoot: definitions, profiles: lowered });
  assert.deepEqual(errors, [`.claude/agents/dayflow-planner.md: maxTurns exceeds configured max_turns ${lowered.planner.max_turns}`]);
  const raised = { ...profiles, planner: { ...profiles.planner, max_turns: profiles.planner.max_turns + 10 } };
  assert.deepEqual(validator.validate(REPO, { definitionsRoot: definitions, profiles: raised }), [], 'a higher configured cap than the definition is fine');
  const changed = { ...profiles, implementer: { ...profiles.implementer, model: 'sonnet' } };
  assert.ok(validator.validate(REPO, { definitionsRoot: definitions, profiles: changed }).includes('.claude/agents/dayflow-implementer.md: model/effort profile invalid'));
});

test('VP-06 a root configuration supplies the profiles: project values win per key, the other roles keep the shared defaults', t => {
  const root = configuredRoot(t, withProfiles({ planner: { model: 'sonnet', effort: 'low', max_turns: 20 }, 'test-writer': { effort: 'high', max_turns: 10 } }));
  const profiles = plain(validator.validatorProfiles(root));
  assert.deepEqual(profiles.planner, { model: 'sonnet', effort: 'low', max_turns: 20 });
  assert.deepEqual(profiles['test-writer'], { ...pluginProfiles()['test-writer'], effort: 'high', max_turns: 10 });
  for (const role of Object.keys(LEGACY_TABLE).filter(name => !['planner', 'test-writer'].includes(name))) assert.deepEqual(profiles[role], pluginProfiles()[role], role);
  const errors = validator.validate(REPO, { definitionsRoot: copyDefinitions(t), profiles });
  assert.ok(errors.includes('.claude/agents/dayflow-planner.md: model/effort profile invalid'), errors.join('\n'));
  assert.ok(errors.includes('.claude/agents/dayflow-planner.md: maxTurns exceeds configured max_turns 20'), errors.join('\n'));
  assert.ok(errors.includes('.claude/agents/dayflow-test-writer.md: maxTurns exceeds configured max_turns 10'), errors.join('\n'));
  assert.equal(errors.length, 3, errors.join('\n'));
});

test('VP-07 the definition prefix is a parameter: another prefix validates its own renamed definitions and not the dayflow- ones', t => {
  const definitions = copyDefinitions(t);
  for (const role of Object.keys(LEGACY_TABLE)) {
    const from = agentFile(definitions, role), to = agentFile(definitions, role, 'acme-');
    writeFileSync(from, readFileSync(from, 'utf8').replace('name: dayflow-' + role, 'name: acme-' + role));
    renameSync(from, to);
  }
  for (const skill of ['task', 'bug', 'audit', 'test', 'commit', 'ci', 'ui-review']) {
    const from = join(definitions, '.claude/skills', 'dayflow-' + skill), to = join(definitions, '.claude/skills', 'acme-' + skill);
    const file = join(from, 'SKILL.md');
    writeFileSync(file, readFileSync(file, 'utf8').replace('name: dayflow-' + skill, 'name: acme-' + skill));
    renameSync(from, to);
  }
  assert.deepEqual(validator.validate(REPO, { definitionsRoot: definitions, prefix: 'acme-', profiles: templateSet() }), []);
  const stray = validator.validate(REPO, { definitionsRoot: definitions, profiles: templateSet() });
  assert.ok(stray.includes('Missing .claude/agents/dayflow-planner.md'), stray.join('\n'));
  assert.equal(readdirSync(join(definitions, '.claude/agents')).every(name => name.startsWith('acme-')), true);
});

// ---------------------------------------------------------------------------------------------------------------
// The CLI in a scratch copy of the tooling, so the root it resolves from its own location carries a configuration

test('VP-08 CLI: a root configuration with the same profiles as the templates passes with the unchanged output', t => {
  const root = copyToolRoot(t);
  const plainRun = runCli(root);
  assert.equal(plainRun.status, 0, plainRun.stderr);
  assert.equal(plainRun.stdout, SUCCESS_LINE);
  writeFileSync(join(root, 'kordrun.config.json'), json(withProfiles({ planner: { model: 'opus', effort: 'high', max_turns: 30 }, 'test-writer': { effort: 'high' } })));
  const configured = runCli(root);
  assert.equal(configured.status, 0, configured.stderr + configured.stdout);
  assert.equal(configured.stdout, SUCCESS_LINE);
});

test('VP-09 CLI: a configured max_turns below a template maxTurns fails the validation with the exact error', t => {
  const root = copyToolRoot(t);
  writeFileSync(join(root, 'kordrun.config.json'), json(withProfiles({ implementer: { model: 'opus', effort: 'high', max_turns: 40 }, 'test-writer': { effort: 'high' } })));
  const result = runCli(root);
  assert.equal(result.status, 1, result.stdout);
  assert.match(result.stderr, /^\.claude\/agents\/dayflow-implementer\.md: maxTurns exceeds configured max_turns 40$/m);
  assert.equal(result.stdout, '');
});

test('VP-10 CLI: an invalid root configuration stops with a fixed first line, then the loader diagnostics (no fallback to the defaults)', t => {
  const root = copyToolRoot(t);
  writeFileSync(join(root, 'kordrun.config.json'), '{"schema_version": 1}\n');
  const result = runCli(root);
  assert.equal(result.status, 1, result.stdout);
  assert.equal(result.stdout, '');
  const lines = result.stderr.split(/\r?\n/).filter(line => line !== '');
  assert.equal(lines[0], 'kordrun.config.json is invalid; validator profiles unavailable.');
  assert.ok(lines.length > 1, 'the loader diagnostics follow the first line');
  assert.ok(lines.slice(1).some(line => /project\.id|repository|tasks|required/i.test(line)), lines.join('\n'));
  const wrongProfiles = join(root, 'kordrun.config.json');
  writeFileSync(wrongProfiles, json(withProfiles({ planner: { model: 'opus', effort: 'maximum', max_turns: 30 } })));
  const invalidValue = runCli(root);
  assert.equal(invalidValue.status, 1);
  assert.equal(invalidValue.stderr.split(/\r?\n/)[0], 'kordrun.config.json is invalid; validator profiles unavailable.');
});
