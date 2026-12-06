// Opt-in live run of VALIDATION_CASES E-01..E-10 against a real Dayflow checkout. Skipped unless KORDRUN_DAYFLOW_CHECKOUT is
// an absolute path to a Dayflow checkout. Strictly read only: the checkout's files are read, git is used only for read-only
// commands (`rev-parse`, `status`, `check-ignore`, `ls-tree`, `cat-file`), nothing is written or created there, and the last
// test proves HEAD, the working tree status and the ref list are unchanged. The configuration under test is the checkout's own
// kordrun.config.json; it is loaded with the loader (no machine-local input) and checked against the checkout's legacy files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, platformFromNode } from '../tools/workflow/config-loader.mjs';
import { dayflowCheckout, SKIP_DAYFLOW, tokenSet, untracedTokens } from './step5-fixtures.mjs';

const checkout = dayflowCheckout();
const live = { skip: checkout ? false : SKIP_DAYFLOW };
const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];
const CI_NAMES = ['Android checks', 'Workflow tooling checks (Linux)', 'Workflow tooling checks (Windows)'];

const at = (...parts) => join(checkout, ...parts.flatMap(part => part.split('/')));
const text = rel => (existsSync(at(rel)) ? readFileSync(at(rel), 'utf8') : '');
const git = (...args) => spawnSync('git', ['-C', checkout, ...args], { encoding: 'utf8' });
const filesBelow = (rel, accept) => {
  const root = at(rel);
  if (!existsSync(root)) return [];
  return readdirSync(root, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile() && accept(entry.name)).map(entry => join(entry.parentPath ?? entry.path, entry.name));
};
const state = () => ({ head: git('rev-parse', 'HEAD').stdout, status: git('status', '--porcelain=v1', '-uall').stdout, refs: git('for-each-ref', '--format=%(refname) %(objectname)').stdout });

let before = null;
let configuration = null;
const config = () => {
  configuration ??= JSON.parse(readFileSync(at('kordrun.config.json'), 'utf8'));
  return configuration;
};
const corpus = () => [text('README.md'), text('AGENTS.md'), text('docs/CI.md'), text('docs/CLAUDE_WORKFLOW.md'), text('docs/WORKFLOW_EXECUTION.md'),
  ...filesBelow('.claude/skills', name => name.endsWith('.md')).map(file => readFileSync(file, 'utf8')),
  ...filesBelow('.github/workflows', name => /\.ya?ml$/.test(name)).map(file => readFileSync(file, 'utf8'))].join('\n');

test('E-00 the checkout is a Dayflow checkout whose configuration the loader accepts', live, () => {
  before = state();
  assert.ok(existsSync(at('kordrun.config.json')), 'the checkout has a kordrun.config.json');
  const result = loadConfig({ repositoryRoot: checkout, platform: platformFromNode(process.platform), machineLocal: {} });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics, null, 1));
  assert.equal(config().project.id, 'dayflow');
});

test('E-01 tasks.root is docs/tasks', live, () => {
  assert.equal(config().tasks.root, 'docs/tasks');
  assert.ok(statSync(at('docs/tasks')).isDirectory());
});

test('E-02 scratch_dir is .dayflow and .gitignore ignores it', live, () => {
  assert.equal(config().tasks.scratch_dir, '.dayflow');
  assert.equal(git('check-ignore', '--quiet', '--no-index', '--', '.dayflow/kordrun-probe').status, 0, '.gitignore ignores the scratch directory');
});

test('E-03 host, default branch, remote and slug agree with docs/CI.md and start-task.mjs', live, () => {
  const { repository, tasks } = config();
  assert.deepEqual([repository.host, repository.default_branch, repository.remote, repository.slug], ['github', 'main', 'origin', 'mmihaylov94/dayflow']);
  assert.equal(tasks.new_task.base, 'origin/main');
  const startTask = text('tools/workflow/start-task.mjs');
  assert.ok(startTask.includes('origin/main'), 'start-task.mjs bases new work on origin/main');
  assert.match(text('docs/CI.md'), /\bmain\b/);
});

test('E-04 branch prefixes feat/ and bug/ equal the legacy launcher constants', live, () => {
  assert.deepEqual(config().tasks.branch_prefixes, { feature: 'feat/', bug: 'bug/' });
  const startTask = text('tools/workflow/start-task.mjs');
  for (const prefix of ['feat/', 'bug/']) assert.ok(startTask.includes(prefix), prefix);
});

test('E-05 every command token traces exactly to the README, the test skill, the CI docs or the workflows; apps/mobile, both wrappers, one exclusive Gradle group', live, () => {
  const known = tokenSet(corpus());
  const untraced = [];
  const gradleGroups = new Set();
  for (const [id, command] of Object.entries(config().commands)) {
    if (id.startsWith('$') || !command || typeof command !== 'object') continue;
    const variants = command.platforms ? Object.values(command.platforms) : [command];
    for (const variant of variants) {
      assert.ok(Array.isArray(variant.argv) && variant.argv.length > 0, id + ' has an argv array');
      // Per command: each argv element must equal a documented token exactly (or name an existing path in the command's cwd or the root).
      const pathExists = token => existsSync(at(command.cwd ?? '.', token)) || existsSync(at(token));
      for (const token of untracedTokens(variant.argv, known, pathExists)) untraced.push(`${id}: ${token}`);
    }
    if (command.cwd && command.cwd !== '.') assert.ok(statSync(at(command.cwd)).isDirectory(), 'cwd of ' + id);
    if (variants.some(variant => /gradlew/.test(variant.argv?.[0] ?? ''))) {
      assert.equal(command.cwd, 'apps/mobile', id);
      if (command.platforms) assert.deepEqual([command.platforms.windows?.argv?.[0], command.platforms.linux?.argv?.[0]], ['./gradlew.bat', './gradlew'], id);
      gradleGroups.add(command.exclusive_group);
    }
  }
  assert.deepEqual(untraced, [], 'untraced command tokens');
  assert.deepEqual([...gradleGroups], ['gradle'], 'every Gradle command shares one exclusive group');
  assert.ok(existsSync(at('apps/mobile')));
});

test('E-06 the seven role profiles equal the .claude/agents frontmatter', live, () => {
  const profiles = config().agents.profiles;
  assert.deepEqual(Object.keys(profiles).sort(), [...ROLES].sort());
  for (const role of ROLES) {
    const block = text(`.claude/agents/dayflow-${role}.md`).match(/^---\r?\n([\s\S]*?)\r?\n---/)?.[1] ?? '';
    const field = name => block.match(new RegExp('^' + name + ': (.+)$', 'm'))?.[1].trim();
    assert.deepEqual({ model: field('model'), effort: field('effort'), max_turns: Number(field('maxTurns')) }, profiles[role], role);
  }
});

test('E-07 the caps 3 and 2 agree with docs/WORKFLOW_EXECUTION.md', live, () => {
  const resolved = loadConfig({ repositoryRoot: checkout, platform: platformFromNode(process.platform), machineLocal: {} }).config;
  assert.deepEqual([resolved.concurrency.max_active_agents, resolved.concurrency.max_implementers], [3, 2]);
  const execution = text('docs/WORKFLOW_EXECUTION.md');
  assert.match(execution, /(?:three|\b3\b)[^\n]*(?:agent|active|concurrent)|(?:agent|active|concurrent)[^\n]*(?:three|\b3\b)/i, 'the active-agent cap');
  assert.match(execution, /(?:two|\b2\b)[^\n]*implement|implement[^\n]*(?:two|\b2\b)/i, 'the implementer cap');
});

test('E-08 docs[] keeps the twelve example entries (D-02 adds more) whose paths exist, DESIGN.md is conditional, and the two guides AGENTS.md requires are listed', live, () => {
  const docs = config().docs;
  // D-02 adds the DATA_MODEL and ARCHITECTURE documents to the twelve of the example, so the checkout may list more.
  const example = JSON.parse(readFileSync(new URL('../docs/workflow-config/examples/dayflow.example.json', import.meta.url), 'utf8')).docs;
  assert.equal(example.length, 12);
  for (const item of example) assert.deepEqual(docs.find(entry => entry.path === item.path), item, item.path);
  assert.ok(docs.length >= 12);
  for (const item of docs) assert.ok(existsSync(at(item.path)), item.path);
  assert.notEqual(docs.find(item => item.path === 'docs/DESIGN.md')?.when, 'always');
  const agents = text('AGENTS.md');
  for (const guide of ['docs/CLAUDE_WORKFLOW.md', 'docs/WORKFLOW_EXECUTION.md']) {
    assert.ok(docs.some(item => item.path === guide), guide + ' is listed');
    assert.ok(agents.includes(guide) || agents.includes(guide.slice('docs/'.length)), guide + ' is required by AGENTS.md');
  }
});

test('E-09 manual acceptance covers UI review and its procedure exists', live, () => {
  const items = config().manual_acceptance;
  assert.ok(items.length >= 1);
  const ui = items.find(item => /ui/i.test(item.id));
  assert.ok(ui, 'a UI acceptance entry');
  assert.ok(existsSync(at(ui.procedure)), ui.procedure);
});

test('E-10 ci.required_checks equals the names in docs/CI.md, in order', live, () => {
  assert.deepEqual(config().ci.required_checks, CI_NAMES);
  const ci = text('docs/CI.md');
  const positions = CI_NAMES.map(name => ci.indexOf(name));
  assert.ok(positions.every(position => position >= 0), 'every name appears in docs/CI.md: ' + positions);
  assert.deepEqual([...positions].sort((a, b) => a - b), positions, 'in the documented order');
});

test('E-11 the checkout was only read: HEAD, status and refs are unchanged after the run', live, () => {
  if (before === null) before = state();
  assert.deepEqual(state(), before);
  assert.equal(execFileSync('git', ['-C', checkout, 'rev-parse', '--is-inside-work-tree'], { encoding: 'utf8' }).trim(), 'true');
});
