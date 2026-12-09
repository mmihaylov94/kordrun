// Dayflow equality (AT-03, V-07, VALIDATION_CASES E-01..E-10 subset, checklist row 5): the resolved Dayflow example equals the
// legacy constants one by one: tasks root, scratch directory, branch prefixes, default branch, remote and base, the CI check
// names, the seven role profiles (including max_turns) against the template definition frontmatter and the validator table, with
// one asserted deviation from the shared defaults and plugin definitions (test-writer effort, decision 003), and the concurrency caps. The first part is offline and uses only this repository. The live part is opt-in
// (KORDRUN_DAYFLOW_CHECKOUT, an absolute path) and strictly read only against that checkout: it loads the checkout's own
// kordrun.config.json and compares it with the checkout's legacy files (definitions, validate.mjs PROFILES, start-task.mjs, the
// workflows through read-only git commands).
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { REPO, tempDir, example, materialize, fakeGit, initRepository, isolatedGitEnv } from './config-fixtures.mjs';
import { dayflowCheckout, SKIP_DAYFLOW, tokenSet, untracedTokens } from './step5-fixtures.mjs';
import { loadConfig, platformFromNode } from '../tools/workflow/config-loader.mjs';
import { BOOTSTRAP_POLICY, ROLES } from '../tools/workflow/project-context.mjs';
import { deriveInventory } from '../tools/workflow/ci-inventory.mjs';
import { templateProfiles, validatorProfiles } from '../tools/workflow/validate.mjs';

const PLATFORM = platformFromNode(process.platform);
const DEFAULTS = JSON.parse(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'), 'utf8'));
const CI_NAMES = ['Android checks', 'Workflow tooling checks (Linux)', 'Workflow tooling checks (Windows)'];

/** { model, effort, max_turns } from an agent definition's frontmatter. */
function frontmatter(file) {
  const block = readFileSync(file, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
  const field = name => block.match(new RegExp('^' + name + ': (.+)$', 'm'))?.[1].trim();
  return { model: field('model'), effort: field('effort'), max_turns: Number(field('maxTurns')) };
}
const definitionsIn = (folder, prefix) => Object.fromEntries(ROLES.map(role => [role, frontmatter(join(folder, prefix + role + '.md'))]));
const effectiveProfiles = config => Object.fromEntries(ROLES.map(role => [role, { model: config.profiles.effective[role].model, effort: config.profiles.effective[role].effort, max_turns: config.profiles.effective[role].max_turns }]));

// ---------------------------------------------------------------------------------------------------------------
// Offline: the example against this repository's constants

test('DE-01 / E-01..E-04 the resolved Dayflow example equals the legacy bootstrap constants: tasks root, scratch, prefixes, remote, default branch, base', t => {
  const config = example('dayflow');
  const root = tempDir(t, 'kordrun-dayflow-equality-');
  materialize(root, config);
  writeProject(root, config);
  const result = loadConfig({ repositoryRoot: root, platform: PLATFORM, git: fakeGit({ toplevel: root, ignored: ['.dayflow'] }) });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const resolved = result.config;
  assert.equal(resolved.tasks.root, BOOTSTRAP_POLICY.tasksRoot, 'E-01 tasks.root is docs/tasks');
  assert.equal(resolved.tasks.scratch_dir, '.dayflow', 'E-02 scratch_dir is .dayflow');
  assert.deepEqual(resolved.tasks.branch_prefixes, BOOTSTRAP_POLICY.prefixes, 'E-04 branch prefixes feat/ and bug/');
  assert.equal(resolved.repository.remote, BOOTSTRAP_POLICY.remote, 'E-03 remote origin');
  assert.equal(resolved.repository.default_branch, 'main', 'E-03 default branch');
  assert.equal(resolved.repository.host, 'github');
  assert.equal(resolved.repository.slug, 'mmihaylov94/dayflow');
  assert.equal(resolved.tasks.new_task.base, 'origin/main', 'the legacy start-task default base');
  assert.deepEqual([...resolved.repository.protected_branches], BOOTSTRAP_POLICY.protectedBranches);
  const startTask = readFileSync(join(REPO, 'tools/workflow/start-task.mjs'), 'utf8');
  assert.match(startTask, /defaultBase = 'origin\/main'/, 'the legacy constant in start-task.mjs');
});

function writeProject(root, config) {
  writeFileSync(join(root, 'kordrun.config.json'), JSON.stringify(config, null, 2) + '\n');
}

test('DE-02 / E-06 the seven example profiles equal the template definitions and the template validator table; the shared defaults equal the plugin definitions and the validator table without a configuration; the two sets differ only in test-writer effort (model, effort, max_turns)', t => {
  const config = example('dayflow');
  const root = tempDir(t, 'kordrun-dayflow-equality-');
  materialize(root, config);
  writeProject(root, config);
  const result = loadConfig({ repositoryRoot: root, platform: PLATFORM, git: fakeGit({ toplevel: root, ignored: ['.dayflow'] }) });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  const example7 = effectiveProfiles(result.config);
  assert.deepEqual(Object.keys(example7).sort(), [...ROLES].sort());
  assert.equal(ROLES.length, 7);
  // Dayflow: the example, its (inactive) template definitions and the validator table with the example as configuration.
  assert.deepEqual(example7, definitionsIn(join(REPO, 'templates/dayflow/.claude/agents'), 'dayflow-'), 'template definitions');
  const repository = tempDir(t, 'kordrun-dayflow-equality-');
  initRepository(repository, isolatedGitEnv(tempDir(t, 'kordrun-gitenv-')));
  materialize(repository, config);
  writeProject(repository, config);
  assert.deepEqual(example7, validatorProfiles(repository), 'the validator table with the example as the configuration');
  assert.deepEqual(example7, templateProfiles(REPO), 'the profiles npm run validate checks the templates against');
  // Shared: the defaults, the plugin definitions and the validator table without a configuration.
  const shared = Object.fromEntries(ROLES.map(role => [role, DEFAULTS.values.agents.profiles[role]]));
  assert.deepEqual(shared, definitionsIn(join(REPO, 'plugin/agents'), ''), 'plugin definitions');
  assert.deepEqual(shared, validatorProfiles(tempDir(t, 'kordrun-no-config-')), 'the validator table without a configuration');
  // The single deviation (decision 003): Dayflow keeps test-writer effort high as a project override of the shared medium.
  const deviations = ROLES.flatMap(role => ['model', 'effort', 'max_turns']
    .filter(field => example7[role][field] !== shared[role][field]).map(field => [role, field, example7[role][field], shared[role][field]]));
  assert.deepEqual(deviations, [['test-writer', 'effort', 'high', 'medium']], 'the example deviates from the shared defaults only in test-writer effort');
});

test('DE-03 / E-07 the example caps are the shared caps 3 and 2 (the legacy limits)', t => {
  const config = example('dayflow');
  const root = tempDir(t, 'kordrun-dayflow-equality-');
  materialize(root, config);
  writeProject(root, config);
  const { config: resolved } = loadConfig({ repositoryRoot: root, platform: PLATFORM, git: fakeGit({ toplevel: root, ignored: ['.dayflow'] }) });
  assert.deepEqual([resolved.concurrency.max_active_agents, resolved.concurrency.max_implementers], [3, 2]);
  assert.deepEqual(DEFAULTS.limits.concurrency, { max_active_agents: 3, max_implementers: 2 });
  assert.deepEqual(example('dayflow').concurrency ?? DEFAULTS.values.concurrency, DEFAULTS.values.concurrency, 'the example does not deviate from the shared caps');
});

test('DE-04 / E-05, E-10 the example commands and required checks: one exclusive Gradle group, the platform wrappers, the three CI check names in order', () => {
  const config = example('dayflow');
  assert.deepEqual(config.ci.required_checks, CI_NAMES, 'E-10 ci.required_checks in order');
  const gradle = Object.entries(config.commands).filter(([, command]) => command?.exclusive_group === 'gradle');
  assert.ok(gradle.length >= 3, 'the Gradle commands share one exclusive group');
  for (const [id, command] of gradle) {
    assert.equal(command.cwd, 'apps/mobile', id);
    assert.deepEqual([command.platforms.windows.argv[0], command.platforms.linux.argv[0]], ['./gradlew.bat', './gradlew'], id);
  }
  const argvs = Object.values(config.commands).flatMap(command => command?.platforms ? Object.values(command.platforms).map(item => item.argv) : command?.argv ? [command.argv] : []);
  assert.ok(argvs.some(argv => argv[0] === 'node' && argv.includes('tools/workflow/validate.mjs')), 'the workflow validator is a command');
  const documents = config.docs.map(item => item.path);
  assert.equal(config.docs.length, 12, 'E-08 twelve docs entries');
  assert.ok(documents.includes('docs/CLAUDE_WORKFLOW.md') && documents.includes('docs/WORKFLOW_EXECUTION.md'));
  assert.equal(config.docs.find(item => item.path === 'docs/DESIGN.md').when.startsWith('Android UI/UX'), true, 'DESIGN.md is conditional');
  assert.ok(config.manual_acceptance.some(item => /ui/i.test(item.id) && item.procedure), 'E-09 UI review');
});

test('DE-05 / E-05 exact token tracing: a truncated or extended command token does not trace (offline self-test of the live check)', () => {
  const known = tokenSet('Run `./gradlew --no-daemon build` or `./gradlew.bat build`; then ./gradlew :composeApp:testAndroidHostTest.');
  assert.deepEqual(untracedTokens(['./gradlew', 'build'], known), []);
  assert.deepEqual(untracedTokens(['./gradlew.bat', 'build'], known), []);
  assert.deepEqual(untracedTokens(['./gradlew', ':composeApp:testAndroidHostTest'], known), [], 'a sentence period after a token is accepted');
  assert.deepEqual(untracedTokens(['./gradle', 'buil', ':composeApp:test', './gradlew.ba'], known), ['./gradle', 'buil', ':composeApp:test', './gradlew.ba'], 'substrings of documented tokens do not trace');
  assert.deepEqual(untracedTokens(['apps/mobile'], known, token => token === 'apps/mobile'), [], 'an existing path traces');
});

// ---------------------------------------------------------------------------------------------------------------
// Opt-in live: the checkout's own configuration against its own legacy files (read only)

const checkout = dayflowCheckout();
const live = { skip: checkout ? false : SKIP_DAYFLOW };
const gitIn = (...args) => execFileSync('git', ['-C', checkout, ...args], { encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'] });

test('DE-L1 / V-07 the Dayflow checkout\'s kordrun.config.json loads, and its values equal the legacy constants one by one', live, async () => {
  const configPath = join(checkout, 'kordrun.config.json');
  assert.ok(existsSync(configPath), 'the checkout has a kordrun.config.json');
  const result = loadConfig({ repositoryRoot: checkout, platform: PLATFORM, machineLocal: {} });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics, null, 1));
  const config = result.config;
  assert.equal(config.tasks.root, 'docs/tasks');
  assert.equal(config.tasks.scratch_dir, '.dayflow');
  assert.deepEqual(config.tasks.branch_prefixes, { feature: 'feat/', bug: 'bug/' });
  assert.equal(config.repository.remote, 'origin');
  assert.equal(config.repository.default_branch, 'main');
  assert.equal(config.tasks.new_task.base, 'origin/main');
  assert.deepEqual([config.concurrency.max_active_agents, config.concurrency.max_implementers], [3, 2]);
  assert.deepEqual(config.ci.required_checks, CI_NAMES);

  // Profiles against the checkout's own definitions (model, effort and max_turns) and its legacy validator table (model, effort).
  const profiles = effectiveProfiles(config);
  const definitions = definitionsIn(join(checkout, '.claude/agents'), 'dayflow-');
  assert.deepEqual(profiles, definitions, 'the active config equals the checkout definitions');
  const validatorModule = join(checkout, 'tools/workflow/validate.mjs');
  assert.ok(existsSync(validatorModule), 'the checkout has tools/workflow/validate.mjs');
  const table = (await import(pathToFileURL(validatorModule).href)).PROFILES;
  assert.ok(table && typeof table === 'object', 'tools/workflow/validate.mjs exports PROFILES');
  assert.deepEqual(Object.keys(table).sort(), [...ROLES].sort(), 'PROFILES lists the seven roles');
  // The legacy table has no turn limits: max_turns comes from the agent definitions, never from the configuration under test.
  assert.deepEqual(Object.fromEntries(ROLES.map(role => [role, { model: table[role].model, effort: table[role].effort, max_turns: definitions[role].max_turns }])), profiles,
    'legacy PROFILES plus the definitions\' turn limits equal the active configuration');
});

test('DE-L2 / E-03, E-04 the legacy start-task.mjs and docs of the checkout still name the values the configuration declares', live, () => {
  const startTask = join(checkout, 'tools/workflow/start-task.mjs');
  assert.ok(existsSync(startTask), 'the checkout has tools/workflow/start-task.mjs');
  const source = readFileSync(startTask, 'utf8');
  for (const value of ['origin/main', 'feat/', 'bug/', 'docs/tasks']) assert.ok(source.includes(value), value);
  const ci = join(checkout, 'docs/CI.md');
  assert.ok(existsSync(ci), 'the checkout has docs/CI.md');
  for (const name of CI_NAMES) assert.ok(readFileSync(ci, 'utf8').includes(name), 'E-10 docs/CI.md names ' + name);
  const ignore = readFileSync(join(checkout, '.gitignore'), 'utf8');
  assert.match(ignore, /^\/?\.dayflow\/?$/m, 'E-02 .gitignore ignores the scratch directory');
});

test('DE-L3 / E-10 the check names derived from the checkout\'s own workflows at HEAD equal ci.required_checks (as a set)', live, () => {
  const head = gitIn('rev-parse', 'HEAD').toString().trim();
  const inventory = deriveInventory((...args) => gitIn(...args), head, { defaultBranch: 'main' });
  const names = inventory.workflows.flatMap(workflow => workflow.jobs.filter(job => job.status === 'derived').flatMap(job => job.check_names));
  assert.deepEqual([...new Set(names)].sort(), [...CI_NAMES].sort());
  assert.ok(inventory.workflows.every(workflow => workflow.applicability.status === 'derived' && workflow.applicability.applicable === true), 'every workflow is derived as applicable to pull requests into main');
  const config = JSON.parse(readFileSync(join(checkout, 'kordrun.config.json'), 'utf8'));
  assert.deepEqual([...config.ci.required_checks].sort(), [...new Set(names)].sort());
});

test('DE-L4 / E-05..E-09 every command of the example exists in the checkout\'s configuration with the same arguments, the docs and manual acceptance paths exist', live, () => {
  const mine = example('dayflow'), theirs = JSON.parse(readFileSync(join(checkout, 'kordrun.config.json'), 'utf8'));
  for (const [id, command] of Object.entries(mine.commands)) {
    if (id.startsWith('$')) continue;
    assert.deepEqual(theirs.commands[id]?.platforms ?? theirs.commands[id]?.argv, command.platforms ?? command.argv, 'command ' + id);
    assert.equal(theirs.commands[id]?.cwd ?? null, command.cwd ?? null, 'cwd of ' + id);
  }
  for (const item of theirs.docs) assert.ok(existsSync(join(checkout, ...item.path.split('/'))), 'E-08 ' + item.path);
  for (const item of theirs.manual_acceptance) assert.ok(!item.procedure || existsSync(join(checkout, ...item.procedure.split('/'))), 'E-09 ' + item.id);
  assert.ok(readdirSync(join(checkout, '.claude/agents')).length >= 7);
});
