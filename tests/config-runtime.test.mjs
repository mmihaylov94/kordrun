// Integration tests for configuration-aware task startup and resume (plan 004, section 8, RT-01 to RT-25).
// They drive the runtime CLI (tools/workflow/plugin-runtime.mjs) in isolated temporary repositories with a bare
// remote named `upstream`, default branch `trunk`, tasks.root work/audit, ignored scratch .scratch, prefixes
// feature/ and fix/ and protected branch `release`. Nothing touches the real home directory or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, mkdirSync, cpSync, readdirSync, realpathSync, lstatSync, unlinkSync, rmSync } from 'node:fs';
import { homedir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { join, dirname, isAbsolute, relative, resolve } from 'node:path';
import { loadConfig, platformFromNode } from '../tools/workflow/config-loader.mjs';
import { buildPlugin, installPlugin, verifyPlugin } from '../scripts/plugin-package.mjs';
import { readBindings, readEvents } from '../tools/workflow/agent-audit.mjs';
import { readTaskRecords, readFollowUp } from '../tools/workflow/task-record.mjs';
import { REPO, PACKAGE_VERSION, SHARED_LABEL, lfHash, json, credentialSamples, pluginProfiles, tempDir, tryLink } from './config-fixtures.mjs';
import { MARKER, L04, defaultConfig, mergeConfig, createProject, assertNoneIn, readTree } from './runtime-fixtures.mjs';

const PLATFORM = platformFromNode(process.platform);
const CONFIG_FILE = 'kordrun.config.json';
const idOf = taskPath => taskPath.split('/').at(-1);
const ID_PATTERN = slug => new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${slug}$`);
const configBytes = p => readFileSync(join(p.root, CONFIG_FILE));
const renamed = (name, patch = {}) => mergeConfig(defaultConfig(), { project: { name }, ...patch });

/** Messages the loader itself reports for the committed configuration in `p` (the runtime must print each one). */
function loaderMessages(p, task) {
  const result = loadConfig({ repositoryRoot: realpathSync.native(p.root), platform: PLATFORM, ...(task ? { task } : {}) });
  return { result, messages: result.diagnostics.map(diagnostic => diagnostic.message) };
}

function assertOutputHasAll(out, messages) {
  assert.ok(messages.length > 0, 'the fixture must produce loader diagnostics');
  for (const message of messages) assert.ok(out.includes(message), `output lacks the loader diagnostic:\n${message}\n--- output ---\n${out}`);
}

/** Bytes of every file in `before` still match in `after` (except generated views named in `except`). */
function assertBytesKept(before, after, except = []) {
  for (const [path, bytes] of Object.entries(before)) {
    if (except.includes(path)) continue;
    assert.ok(after[path] && after[path].equals(bytes), `${path} must stay byte-identical`);
  }
}
const VIEWS = ['status.md', 'agents/execution.md'];

/** A refused command left refs, tree, exclude file and worktrees alone and leaked no temporary worktree. */
function assertRefused(p, before, { localExcludes = false } = {}) {
  const after = p.snapshot();
  if (localExcludes) {
    // Plan 5.1 S3 ensures the local scratch excludes before the fetch, so a refusal after S3 may have added them (and only them).
    assert.ok((after.exclude ?? '').startsWith(before.exclude ?? ''), 'the exclude file is only appended to');
    const added = (after.exclude ?? '').slice((before.exclude ?? '').length).split('\n').map(line => line.trim()).filter(Boolean);
    for (const line of added) assert.match(line, /^(?:# Kordrun bootstrap local scratch|\/\.dayflow\/|\/\.kordrun\/)$/);
    assert.deepEqual({ ...after, exclude: null }, { ...before, exclude: null });
  } else assert.deepEqual(after, before);
  assert.equal(p.worktreeCount(), 1);
  assert.deepEqual(p.leakedTemporaries(), []);
}

function noTaskDirectories(p) {
  assert.equal(existsSync(join(p.root, 'work')), false, 'no task directory may exist');
  assert.equal(existsSync(join(p.root, 'docs/tasks')), false);
}

/** Verify one stored config-resolution record and its evidence file; returns the parsed evidence. */
function verifyResolution(p, taskPath, record, { phase, projectId = 'rt-demo' } = {}) {
  const { event } = record;
  assert.equal(record.schema_version, 1);
  assert.deepEqual(Object.keys(event).sort(), ['changed_sources', 'note', 'phase', 'project_id', 'resolution_path', 'task_id', 'type']);
  assert.equal(event.type, 'config-resolution');
  if (phase) assert.equal(event.phase, phase);
  assert.equal(event.project_id, projectId);
  assert.equal(event.task_id, idOf(taskPath));
  assert.ok(Array.isArray(event.changed_sources));
  const ordinal = p.configRecords(taskPath).findIndex(item => item.sequence === record.sequence) + 1;
  assert.equal(event.resolution_path, `config/${String(ordinal).padStart(3, '0')}-resolution.json`);
  const bytes = readFileSync(join(p.root, taskPath, event.resolution_path));
  assert.deepEqual(record.evidence, { path: event.resolution_path, algorithm: 'sha256-utf8-lf-v1', sha256: lfHash(bytes) });
  const evidence = JSON.parse(bytes.toString('utf8'));
  assert.deepEqual(Object.keys(evidence).sort(), ['kind', 'resolution', 'schema_version', 'warnings']);
  assert.equal(evidence.kind, 'kordrun-config-resolution');
  assert.equal(evidence.schema_version, 1);
  assert.equal(evidence.resolution.project_id, projectId);
  assert.equal(evidence.resolution.task_id, idOf(taskPath));
  assert.ok(Array.isArray(evidence.warnings));
  assert.equal(Object.hasOwn(evidence, 'config'), false, 'the raw configuration must never be recorded');
  return evidence;
}
const sourceOf = (evidence, label) => evidence.resolution.sources.find(source => source.label === label);

function recordEvent(p, taskPath, event) {
  p.write('.scratch/event.json', JSON.stringify(event));
  return p.ok(['record', taskPath, '--input', '.scratch/event.json']);
}
/**
 * Record a configured-task kordrun dispatch the way the protocol prescribes: ask the runtime's dispatch-profile for the
 * decision, then record its mode, runtime_id, reason and profile_evidence verbatim (the recorder recomputes and rejects anything else).
 */
function recordDispatch(p, taskPath, { dispatch, worker, role, prompt = 'agents/' + dispatch + '-prompt.md' }) {
  const decision = p.json(['dispatch-profile', taskPath, '--role', role, '--worker', worker]);
  assert.ok(decision.mode, 'dispatch-profile gave a dispatchable decision: ' + decision.decision);
  assert.equal(decision.agent_type, 'kordrun:' + role);
  assert.ok(decision.profile_evidence, 'a configured task gets profile_evidence');
  recordEvent(p, taskPath, { type: 'dispatch', dispatch_id: dispatch, worker_id: worker, mode: decision.mode, role: decision.agent_type, prompt_path: prompt,
    ...(decision.runtime_id ? { runtime_id: decision.runtime_id } : {}), ...(decision.reason ? { reason: decision.reason } : {}), profile_evidence: decision.profile_evidence });
  return decision;
}

// ---------------------------------------------------------------------------------------------------------
// RT-01 to RT-02 feature and bug starts

test('RT-01 configured feature start honours the configuration and leaves verified, hashed evidence', t => {
  const p = createProject(t);
  const prepared = p.json(['prepare']);
  assert.equal(prepared.configured, true);
  assert.equal(prepared.scratch_dir, '.scratch');
  assert.equal(typeof prepared.store_dir, 'string');
  assert.equal(isAbsolute(prepared.store_dir), false, 'prepare reports relative paths');
  assert.ok(existsSync(join(p.root, '.scratch')));
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'a configured scratch directory replaces the .kordrun fallback');
  const exclude = p.read('.git/info/exclude') ?? '';
  assert.match(exclude, /^\/\.dayflow\/$/m);
  assert.match(exclude, /^\/\.kordrun\/$/m, 'both project store parents are always excluded');
  assert.doesNotMatch(exclude, /^\/?\.scratch\/?$/m, 'the scratch directory must already be ignored; no exclude is written for it');

  p.write('.scratch/prompt.md', 'Build the feature.\n');
  const base = p.git('rev-parse', 'upstream/trunk');
  const started = p.json(['start', 'rt-feature', '--prompt-file', '.scratch/prompt.md']);
  const id = idOf(started.taskPath);
  assert.match(id, ID_PATTERN('rt-feature'));
  assert.equal(started.taskPath, 'work/audit/' + id);
  assert.equal(started.branch, 'feature/' + id);
  assert.equal(started.branchMode, 'new');
  assert.equal(started.workflow, 'feature');
  assert.equal(Object.hasOwn(started, 'root'), false, 'start output no longer prints the absolute root');
  assert.equal(p.git('branch', '--show-current'), started.branch);
  assert.equal(p.git('rev-parse', 'HEAD'), base);

  const task = p.taskJson(started.taskPath);
  assert.deepEqual(Object.keys(task).sort(), ['base_commit', 'base_ref', 'branch', 'branch_mode', 'configuration', 'created_at', 'default_branch', 'delivery',
    'id', 'initial_state', 'launch_arguments', 'runtime', 'runtime_artifact', 'session_id', 'workflow']);
  assert.equal(task.id, id);
  assert.equal(task.workflow, 'feature');
  assert.equal(task.branch, started.branch);
  assert.equal(task.branch_mode, 'new');
  assert.equal(task.base_ref, 'upstream/trunk');
  assert.equal(task.base_commit, base);
  assert.equal(task.default_branch, 'trunk');
  assert.equal(task.delivery, 'pull-request');
  assert.equal(task.initial_state, 'initialized');
  assert.equal(task.runtime, 'kordrun-bootstrap-v1');
  assert.equal(task.session_id, null);
  assert.deepEqual(task.launch_arguments, { slug: 'rt-feature', workflow: null, branch: null, base: null });
  assert.deepEqual(task.configuration, { mode: 'configured', file: CONFIG_FILE, project_id: 'rt-demo' });

  const directory = join(p.root, started.taskPath);
  assert.equal(readFileSync(join(directory, 'prompts/001.md'), 'utf8'), 'Build the feature.\n');
  assert.deepEqual(readdirSync(join(directory, 'records')), ['000001.json']);
  assert.deepEqual(readdirSync(join(directory, 'config')), ['001-resolution.json']);
  const [record] = p.records(started.taskPath);
  assert.equal(record.sequence, 1);
  const evidence = verifyResolution(p, started.taskPath, record, { phase: 'start' });
  assert.equal(evidence.resolution.platform, PLATFORM);
  assert.equal(evidence.resolution.repository_slug, 'owner/rt-demo');
  assert.deepEqual(evidence.resolution.applied_overrides, []);
  assert.equal(evidence.resolution.shared_defaults.label, SHARED_LABEL);
  assert.equal(sourceOf(evidence, CONFIG_FILE).sha256, lfHash(configBytes(p)));
  // The proposed task.json that was validated in the temporary worktree is the one that was committed last.
  assert.equal(sourceOf(evidence, started.taskPath + '/task.json').sha256, lfHash(readFileSync(join(directory, 'task.json'))));

  const status = readFileSync(join(directory, 'status.md'), 'utf8');
  assert.ok(status.startsWith(MARKER));
  assert.match(status, /Initialized; configuration recorded/);
  assert.match(status, /Begin the workflow from prompts\/001\.md\./);
  assert.match(status, /^Configuration:/m);
  const ledger = readFileSync(join(directory, 'agents/execution.md'), 'utf8');
  assert.ok(ledger.startsWith(MARKER));
  assert.match(ledger, /config-resolution/);

  const configuration = started.configuration;
  assert.equal(configuration.status, 'recorded');
  assert.equal(configuration.project_id, 'rt-demo');
  const enforced = configuration.enforced;
  assert.equal(enforced.remote, 'upstream');
  assert.equal(enforced.default_branch, 'trunk');
  assert.deepEqual(enforced.protected_branches, ['release']);
  assert.equal(enforced.new_task_base, 'upstream/trunk');
  assert.equal(enforced.tasks_root, 'work/audit');
  assert.equal(enforced.scratch_dir, '.scratch');
  assert.match(JSON.stringify(enforced.branch_prefixes), /feature\/.*fix\/|fix\/.*feature\//);
  assert.ok(configuration.guidance && configuration.unmigrated, 'the summary separates enforced, guidance and unmigrated settings');
});

test('RT-02 bug start uses the configured bug prefix; a bug/ branch is refused from the validation worktree', t => {
  const p = createProject(t);
  const started = p.start('rt-bug', ['--workflow', 'bug']);
  assert.equal(started.workflow, 'bug');
  assert.equal(started.branch, 'fix/' + idOf(started.taskPath));
  const task = p.taskJson(started.taskPath);
  assert.equal(task.workflow, 'bug');
  assert.equal(task.launch_arguments.workflow, 'bug');
  verifyResolution(p, started.taskPath, p.records(started.taskPath)[0], { phase: 'start' });

  const q = createProject(t);
  const before = q.snapshot();
  // The configured bug prefix is enforced before the switch (planTask policy; the loader's cross.bug-prefix is the second line of defence).
  q.startFail('wrong-prefix', /Bug fixes require a fix\/ branch|bug work requires a branch starting with the configured/, ['--workflow', 'bug', '--branch', 'bug/x']);
  assertRefused(q, before, { localExcludes: true });
  noTaskDirectories(q);
  assert.equal(q.git('branch', '--list', 'bug/x'), '');
});

// ---------------------------------------------------------------------------------------------------------
// RT-03 branch reuse and refusals

test('RT-03 explicit branch reuse: local, remote-only and fast-forward', async t => {
  await t.test('existing local branch', sub => {
    const p = createProject(sub);
    p.git('switch', '-q', '-c', 'feature/local-only');
    p.write('local.txt', 'local work\n');
    const tip = p.commitAll('Local work');
    p.git('switch', '-q', 'trunk');
    const started = p.start('reuse-local', ['--branch', 'feature/local-only']);
    assert.equal(started.branchMode, 'existing-local');
    assert.equal(started.branch, 'feature/local-only');
    assert.equal(p.git('branch', '--show-current'), 'feature/local-only');
    const task = p.taskJson(started.taskPath);
    assert.equal(task.branch_mode, 'existing-local');
    assert.equal(task.base_commit, tip);
    assert.equal(task.launch_arguments.branch, 'feature/local-only');
    const [record] = p.records(started.taskPath);
    const evidence = verifyResolution(p, started.taskPath, record, { phase: 'start' });
    const override = evidence.resolution.applied_overrides.find(entry => entry.pointer === '/task/branch');
    assert.equal(override?.value, 'feature/local-only');
    assert.equal(override.source, 'launch-argument');
    assert.equal(override.evidence, started.taskPath + '/task.json');
  });

  await t.test('remote-only branch is created tracking the configured remote', sub => {
    const p = createProject(sub);
    const tip = p.remoteBranch('feature/remote-only');
    const started = p.start('reuse-remote', ['--branch', 'feature/remote-only']);
    assert.equal(started.branchMode, 'existing-remote');
    assert.equal(p.git('rev-parse', 'HEAD'), tip);
    assert.equal(p.git('config', 'branch.feature/remote-only.remote'), 'upstream');
    assert.equal(p.taskJson(started.taskPath).base_commit, tip);
  });

  await t.test('a local branch behind its remote is fast-forwarded', sub => {
    const p = createProject(sub);
    const { local, remote } = p.branchBehind('feature/ff');
    assert.notEqual(local, remote);
    const started = p.start('reuse-ff', ['--branch', 'feature/ff']);
    assert.equal(started.branchMode, 'existing-local');
    assert.equal(p.git('rev-parse', 'feature/ff'), remote);
    assert.equal(p.git('rev-parse', 'HEAD'), remote);
    p.git('merge-base', '--is-ancestor', local, remote);
    assert.equal(p.taskJson(started.taskPath).base_commit, remote);
  });
});

test('RT-03 refusals: --base with a reused branch, divergence and an occupied worktree change nothing', async t => {
  await t.test('--base with a reused branch', sub => {
    const p = createProject(sub);
    p.remoteBranch('feature/reuse-base', { keepLocal: true });
    const before = p.snapshot();
    p.startFail('base-reuse', /--base is only for a new branch/, ['--branch', 'feature/reuse-base', '--base', 'upstream/trunk']);
    assertRefused(p, before, { localExcludes: true });
    noTaskDirectories(p);
  });

  await t.test('diverged local and remote branches', sub => {
    const p = createProject(sub);
    p.git('switch', '-q', '-c', 'feature/diverged');
    p.write('remote-side.txt', 'remote\n');
    p.commitAll('Remote side');
    p.git('push', '-q', 'upstream', 'feature/diverged');
    p.git('reset', '-q', '--hard', 'trunk');
    p.write('local-side.txt', 'local\n');
    p.commitAll('Local side');
    p.git('switch', '-q', 'trunk');
    const before = p.snapshot();
    p.startFail('diverged', /diverged/, ['--branch', 'feature/diverged']);
    assertRefused(p, before, { localExcludes: true });
    noTaskDirectories(p);
  });

  await t.test('a branch checked out in another worktree', sub => {
    const p = createProject(sub);
    p.git('worktree', 'add', '-q', '-b', 'feature/occupied', join(p.dir, 'other-worktree'));
    const before = p.snapshot();
    const result = p.startFail('occupied', [], ['--branch', 'feature/occupied']);
    assert.match(result.out, /checked out|used by worktree|another worktree|occupied/i);
    assert.equal(p.snapshot().head, before.head);
    assert.equal(p.snapshot().branch, 'trunk');
    assert.equal(p.worktreeCount(), 2);
    assert.deepEqual(p.leakedTemporaries(), []);
    noTaskDirectories(p);
  });
});

test('RT-04 protected, default and remote-qualified branches are refused without mutation', t => {
  const p = createProject(t);
  const before = p.snapshot();
  const cases = [['release', /protected/], ['trunk', /default.branch/i], ['main', /main/], ['master', /master/], ['upstream/x', /upstream\//]];
  for (const [branch, pattern] of cases) {
    p.startFail('refused-' + branch.replace(/\W/g, '-'), pattern, ['--branch', branch]);
    assertRefused(p, before, { localExcludes: true });
  }
  noTaskDirectories(p);
});

// ---------------------------------------------------------------------------------------------------------
// RT-05 to RT-06 invalid configuration

test('RT-05 invalid configuration prints the loader diagnostics from prepare and start and changes nothing', async t => {
  const variants = {
    'syntax error': '{"schema_version": 1,',
    'schema error': json({ ...defaultConfig(), bogus_setting: true }),
    'scratch directory not ignored': json(mergeConfig(defaultConfig(), { tasks: { scratch_dir: '.not-ignored' } }))
  };
  for (const [name, content] of Object.entries(variants)) {
    await t.test(name, sub => {
      const p = createProject(sub, { config: content });
      const { messages } = loaderMessages(p);
      const before = p.snapshot();
      for (const args of [['prepare'], ['start', 'invalid', '--prompt-file', p.prompt]]) {
        const result = p.fail(args);
        assertOutputHasAll(result.out, messages);
        assertRefused(p, before);
      }
      assert.equal(existsSync(join(p.root, '.kordrun')), false, 'no fall back to bootstrap defaults');
      assert.equal(existsSync(join(p.root, '.scratch')), false);
      noTaskDirectories(p);
    });
  }
});

test('RT-05 a scratch directory that is a link leaving the repository is refused before anything is written', t => {
  const p = createProject(t);
  const outside = join(p.dir, 'outside');
  mkdirSync(outside);
  const link = tryLink(outside, join(p.root, '.scratch'), process.platform === 'win32' ? 'junction' : 'dir');
  if (!link.ok) { t.skip(link.reason); return; }
  const { result, messages } = loaderMessages(p);
  assert.equal(result.ok, false, 'the loader must reject a scratch link that leaves the repository');
  const before = p.snapshot();
  assertOutputHasAll(p.fail(['start', 'linked', '--prompt-file', p.prompt]).out, messages);
  assertOutputHasAll(p.fail(['prepare']).out, messages);
  assert.deepEqual(readdirSync(outside), []);
  assertRefused(p, before);
});

test('RT-06 an untracked or modified configuration file is refused (commit or restore)', async t => {
  await t.test('untracked', sub => {
    const p = createProject(sub, { config: null });
    p.write(CONFIG_FILE, json(defaultConfig()));
    const before = p.snapshot();
    p.startFail('untracked', /commit or restore kordrun\.config\.json/);
    assertRefused(p, before);
  });
  await t.test('modified in the working tree', sub => {
    const p = createProject(sub);
    p.write(CONFIG_FILE, json(renamed('Edited but not committed')));
    const before = p.snapshot();
    p.startFail('modified', /commit or restore kordrun\.config\.json/);
    assertRefused(p, before);
  });
  await t.test('staged but not committed', sub => {
    const p = createProject(sub);
    p.write(CONFIG_FILE, json(renamed('Staged only')));
    p.git('add', CONFIG_FILE);
    const before = p.snapshot();
    p.startFail('staged', /commit or restore kordrun\.config\.json/);
    assertRefused(p, before);
  });
});

// ---------------------------------------------------------------------------------------------------------
// RT-07 configuration differences between checkout and selected base

test('RT-07 presence mismatch is refused before any worktree is created', async t => {
  await t.test('the base removes the configuration', sub => {
    const p = createProject(sub);
    p.remoteBranch('legacy', { files: { [CONFIG_FILE]: null } });
    const before = p.snapshot();
    const result = p.startFail('removes', [/removes kordrun\.config\.json/, /start from a checkout of that commit/], ['--base', 'upstream/legacy']);
    assert.ok(!result.out.includes('kordrun-validate'));
    assertRefused(p, before, { localExcludes: true });
    noTaskDirectories(p);
  });

  await t.test('the base adds the configuration to an unconfigured checkout', sub => {
    const p = createProject(sub, { config: null, remoteName: 'origin' });
    const adding = mergeConfig(defaultConfig(), { repository: { remote: 'origin' } });
    p.remoteBranch('withconfig', { files: { [CONFIG_FILE]: json(adding) } });
    const before = p.snapshot();
    p.startFail('adds', [/adds kordrun\.config\.json/, /start from a checkout of that commit/], ['--base', 'origin/withconfig']);
    assertRefused(p, before, { localExcludes: true });
    noTaskDirectories(p);
  });
});

test('RT-07 a compatible content difference is accepted and the evidence hashes the target blob', t => {
  const p = createProject(t);
  const variant = renamed('Variant name');
  const tip = p.remoteBranch('variant', { files: { [CONFIG_FILE]: json(variant) } });
  const checkoutHash = lfHash(configBytes(p));
  const started = p.start('compatible', ['--base', 'upstream/variant']);
  assert.equal(p.git('rev-parse', 'HEAD'), tip);
  assert.equal(p.taskJson(started.taskPath).base_ref, 'upstream/variant');
  const blobHash = lfHash(Buffer.from(p.gitRaw('show', 'upstream/variant:' + CONFIG_FILE)));
  assert.notEqual(blobHash, checkoutHash);
  const evidence = verifyResolution(p, started.taskPath, p.records(started.taskPath)[0], { phase: 'start' });
  assert.equal(sourceOf(evidence, CONFIG_FILE).sha256, blobHash);
  assert.equal(evidence.resolution.effective.project.name, 'Variant name');
  assert.equal(lfHash(configBytes(p)), blobHash, 'the switched checkout holds the target configuration');
  assert.deepEqual(p.leakedTemporaries(), []);
  assert.equal(p.worktreeCount(), 1);
});

test('RT-07 a target configuration that is invalid or moves the task root or a prefix is refused from the worktree', async t => {
  const targets = [
    { name: 'invalid target', files: json({ ...defaultConfig(), bogus_setting: true }), patterns: [/unknown/i], extra: [] },
    { name: 'tasks.root moved', files: json(mergeConfig(defaultConfig(), { tasks: { root: 'audit/records' } })), patterns: [/record is outside tasks\.root|the selected base\/branch changes enforced configuration \([^)]*tasks\.root/], extra: [] },
    { name: 'bug prefix changed', files: json(mergeConfig(defaultConfig(), { tasks: { branch_prefixes: { bug: 'bugfix/' } } })),
      patterns: [/bug work requires a branch starting with the configured|the selected base\/branch changes enforced configuration \([^)]*prefix/], extra: ['--workflow', 'bug'] }
  ];
  for (const target of targets) {
    await t.test(target.name, sub => {
      const p = createProject(sub);
      p.remoteBranch('target', { files: { [CONFIG_FILE]: target.files } });
      const before = p.snapshot();
      const result = p.startFail('target-check', target.patterns, ['--base', 'upstream/target', ...target.extra]);
      for (const secret of p.temporaryPaths()) assert.ok(!result.out.includes(secret), 'the temporary worktree path must be scrubbed from the output');
      assert.ok(!result.out.includes('kordrun-validate'));
      assertRefused(p, before, { localExcludes: true });
      assert.equal(p.git('branch', '--list', 'feature/*', 'fix/*'), '');
      noTaskDirectories(p);
    });
  }
});

// ---------------------------------------------------------------------------------------------------------
// RT-08 post-checkout / post-merge hooks and the recovery output

function recoveryCommands(out) {
  const match = /Current state: branch (\S+) at ([0-9a-f]+); previously (\S+?)\.?\s/.exec(out + '\n');
  assert.ok(match, 'the exact state line is printed:\n' + out);
  return { branch: match[1], head: match[2], previous: match[3] };
}

test('RT-08 a post-checkout hook that dirties the tree: forced worktree removal, no task files, exact manual recovery (new branch)', t => {
  const p = createProject(t);
  p.installHook('post-checkout', 'echo hook > hook-artifact.txt');
  const base = p.git('rev-parse', 'upstream/trunk');
  const result = p.startFail('hooked', [/Startup stopped after switching:/, /No task files were written\./, /Nothing was rewound automatically\./]);
  const { branch, previous } = recoveryCommands(result.out);
  assert.match(branch, /^feature\/\d{4}-\d{2}-\d{2}-hooked$/);
  assert.equal(previous, 'trunk');
  assert.equal(p.git('branch', '--show-current'), branch, 'nothing is rewound automatically');
  assert.equal(p.git('rev-parse', 'HEAD'), base);
  assert.ok(result.out.includes('git switch trunk'));
  assert.ok(result.out.includes(`git branch -d ${branch}`));
  assert.ok(result.out.includes(`git update-ref -d refs/heads/${branch} ${base}`));
  assert.ok(result.out.indexOf('git switch trunk') < result.out.indexOf('git branch -d'), 'recovery switches away before touching the branch');
  noTaskDirectories(p);
  // (i) the temporary worktree held an untracked hook file, so it was removed by `git worktree remove --force`.
  assert.deepEqual(p.leakedTemporaries(), []);
  assert.equal(p.worktreeCount(), 1);
  const registered = join(p.root, '.git/worktrees');
  assert.ok(!existsSync(registered) || readdirSync(registered).length === 0, 'no stale worktree administration remains');
  for (const secret of p.temporaryPaths()) assert.ok(!result.out.includes(secret), 'the temporary worktree path must not be printed');
  assert.ok(!result.out.includes('kordrun-validate'));
});

test('RT-08 recovery commands depend on the branch mode', async t => {
  await t.test('existing remote branch: git branch -d plus the conditional update-ref -d fallback', sub => {
    const p = createProject(sub);
    const tip = p.remoteBranch('feature/hook-remote');
    p.installHook('post-checkout', 'echo hook > hook-artifact.txt');
    const result = p.startFail('hook-remote', /Startup stopped after switching:/, ['--branch', 'feature/hook-remote']);
    assert.ok(result.out.includes('git switch trunk'));
    assert.ok(result.out.includes('git branch -d feature/hook-remote'));
    assert.ok(result.out.includes(`git update-ref -d refs/heads/feature/hook-remote ${tip}`), 'the conditional fallback is printed');
    assert.ok(result.out.indexOf('git update-ref -d') > result.out.indexOf('git branch -d feature/hook-remote'));
    assert.ok(!/git update-ref refs\/heads\/feature\/hook-remote [0-9a-f]+ [0-9a-f]+/.test(result.out), 'no restoring update-ref line');
    assert.equal(p.git('rev-parse', 'HEAD'), tip);
    noTaskDirectories(p);
  });

  await t.test('existing local branch fast-forwarded after switching: conditional update-ref restores the old commit', sub => {
    const p = createProject(sub);
    const { local, remote } = p.branchBehind('feature/hook-ff');
    p.installHook('post-checkout', 'echo hook > hook-artifact.txt');
    const result = p.startFail('hook-ff', /Startup stopped after switching:/, ['--branch', 'feature/hook-ff']);
    const switchAt = result.out.indexOf('git switch trunk');
    const restore = new RegExp(`git update-ref refs/heads/feature/hook-ff ${local.slice(0, 7)}[0-9a-f]* ${remote.slice(0, 7)}[0-9a-f]*`).exec(result.out);
    assert.ok(switchAt >= 0, 'the manual commands switch away first');
    assert.ok(restore, 'the restore command names the old commit, conditional on the fast-forwarded one:\n' + result.out);
    assert.ok(restore.index > switchAt);
    assert.equal(p.git('rev-parse', 'feature/hook-ff'), remote, 'the branch was not rewound automatically');
    noTaskDirectories(p);
  });

  await t.test('branch already checked out: fast-forward is reported, no rewind command is offered', sub => {
    const p = createProject(sub);
    const { local, remote } = p.branchBehind('feature/hook-here');
    p.git('switch', '-q', 'feature/hook-here');
    p.installHook('post-merge', 'echo hook > merge-artifact.txt');
    const result = p.startFail('hook-here', /Startup stopped after switching:|No task files were written\./, ['--branch', 'feature/hook-here']);
    assert.match(result.out, /branch feature\/hook-here was fast-forwarded from [0-9a-f]{7,40} to [0-9a-f]{7,40}; fast-forward only, no commits lost\./);
    assert.ok(result.out.includes(local.slice(0, 7)) && result.out.includes(remote.slice(0, 7)));
    assert.ok(!/git update-ref/.test(result.out) && !/git branch -d/.test(result.out), 'no rewind command is offered');
    assert.equal(p.git('rev-parse', 'HEAD'), remote);
    noTaskDirectories(p);
  });
});

// ---------------------------------------------------------------------------------------------------------
// RT-09 initialization incomplete

test('RT-09 an incomplete task directory is never treated as initialized', async t => {
  await t.test('a partial directory without task.json blocks a new start', sub => {
    const p = createProject(sub);
    const id = new Date().toISOString().slice(0, 10) + '-partial';
    mkdirSync(join(p.root, 'work/audit', id, 'prompts'), { recursive: true });
    const before = p.snapshot();
    p.startFail('partial', /exists without task\.json \(incomplete initialization\); remove it/);
    assertRefused(p, before);
    assert.deepEqual(readdirSync(join(p.root, 'work/audit', id)), ['prompts']);
  });

  await t.test('a configured task.json without a config-resolution record is refused on resume', sub => {
    const p = createProject(sub);
    const started = p.start('half-done');
    unlinkSync(join(p.root, started.taskPath, 'records/000001.json'));
    p.fail(['resume', started.taskPath], /initialization incomplete/i);
  });

  await t.test('a configured task directory without task.json gives the incomplete-initialization text, no ENOENT and no absolute path', sub => {
    const p = createProject(sub);
    const started = p.start('no-marker');
    unlinkSync(join(p.root, started.taskPath, 'task.json'));
    for (const args of [['resume', started.taskPath], ['bind', started.taskPath, '--session', 'orphan'], ['record', started.taskPath, '--input', '.scratch/event.json']]) {
      p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'x', next_action: 'y', open_items: [] }));
      assertIncompleteTask(p, p.fail(args, /incomplete initialization/i));
    }
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });

  await t.test('a bootstrap task directory without task.json gives the same text', sub => {
    const { p, taskPath } = bootstrapProject(sub);
    unlinkSync(join(p.root, taskPath, 'task.json'));
    assertIncompleteTask(p, p.fail(['resume', taskPath], /incomplete initialization/i));
  });
});

// ---------------------------------------------------------------------------------------------------------
// RT-10 to RT-14 resume

test('RT-10 an unchanged resume appends nothing and leaves every file byte-identical', t => {
  const p = createProject(t);
  const started = p.start('unchanged');
  const files = p.taskFiles(started.taskPath);
  const head = p.git('rev-parse', 'HEAD');
  const resumed = p.json(['resume', started.taskPath, '--workflow', 'feature']);
  assert.equal(resumed.configuration.status, 'unchanged');
  assert.match(JSON.stringify(resumed.configuration), /unchanged since record 1/);
  const after = p.taskFiles(started.taskPath);
  assert.deepEqual(Object.keys(after).sort(), Object.keys(files).sort());
  assertBytesKept(files, after);
  assert.equal(p.configRecords(started.taskPath).length, 1);
  assert.equal(p.git('rev-parse', 'HEAD'), head);
  assert.equal(p.git('branch', '--show-current'), started.branch);
  p.fail(['resume', started.taskPath, '--workflow', 'bug']);
});

test('RT-10 tampered resolution evidence is detected on resume', t => {
  const p = createProject(t);
  const started = p.start('tampered');
  const file = join(p.root, started.taskPath, 'config/001-resolution.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"rt-demo"', '"rt-demo-forged"'));
  p.fail(['resume', started.taskPath], /changed audit evidence|evidence/i);
  assert.equal(p.configRecords(started.taskPath).length, 1);
});

test('RT-11 a committed valid configuration change appends a record; an uncommitted edit is refused', t => {
  const p = createProject(t);
  const started = p.start('changed');
  const before = p.taskFiles(started.taskPath);
  const firstHash = sourceOf(p.evidence(started.taskPath, p.records(started.taskPath)[0]), CONFIG_FILE).sha256;

  p.write(CONFIG_FILE, json(renamed('Edited but not committed')));
  p.fail(['resume', started.taskPath], /commit or restore kordrun\.config\.json/);
  assertBytesKept(before, p.taskFiles(started.taskPath));
  assert.equal(p.configRecords(started.taskPath).length, 1);
  p.git('checkout', '-q', '--', CONFIG_FILE);

  p.commitConfig(renamed('Runtime demo, revised'));
  const resumed = p.json(['resume', started.taskPath]);
  assert.equal(resumed.configuration.status, 'appended');
  assert.deepEqual(resumed.configuration.changed_sources, [CONFIG_FILE]);
  const after = p.taskFiles(started.taskPath);
  assertBytesKept(before, after, VIEWS);
  assert.deepEqual(Object.keys(after).filter(path => !(path in before)).sort(), ['config/002-resolution.json', 'records/000002.json']);

  const records = p.configRecords(started.taskPath);
  assert.equal(records.length, 2);
  const evidence = verifyResolution(p, started.taskPath, records[1], { phase: 'resume' });
  assert.equal(records[1].event.note, 'configuration changed since the last resolution');
  assert.deepEqual(records[1].event.changed_sources, [CONFIG_FILE]);
  assert.equal(sourceOf(evidence, CONFIG_FILE).sha256, lfHash(configBytes(p)));
  assert.notEqual(sourceOf(evidence, CONFIG_FILE).sha256, firstHash);

  const again = p.json(['resume', started.taskPath]);
  assert.equal(again.configuration.status, 'unchanged');
  assert.match(JSON.stringify(again.configuration), /unchanged since record 2/);
  assert.equal(p.configRecords(started.taskPath).length, 2);
});

test('RT-12 invalid or removed configuration stops resume and appends nothing', async t => {
  await t.test('invalid committed configuration', sub => {
    const p = createProject(sub);
    const started = p.start('invalid-later');
    const before = p.taskFiles(started.taskPath);
    p.commitConfig(json({ ...defaultConfig(), bogus_setting: true }));
    const { messages } = loaderMessages(p);
    const result = p.fail(['resume', started.taskPath]);
    assertOutputHasAll(result.out, messages);
    assert.deepEqual(p.taskFiles(started.taskPath), before);
  });

  await t.test('configuration removed by a commit never resumes unconfigured', sub => {
    const p = createProject(sub);
    const started = p.start('removed-committed');
    const before = p.taskFiles(started.taskPath);
    p.removeConfigCommitted();
    const result = p.fail(['resume', started.taskPath], [/kordrun\.config\.json is missing on/, /never resumes unconfigured/]);
    assert.ok(result.out.includes(`missing on ${started.branch}`));
    assert.deepEqual(p.taskFiles(started.taskPath), before);
  });

  await t.test('configuration file deleted from the working tree', sub => {
    const p = createProject(sub);
    const started = p.start('removed-working');
    const before = p.taskFiles(started.taskPath);
    unlinkSync(join(p.root, CONFIG_FILE));
    p.fail(['resume', started.taskPath], [/kordrun\.config\.json is missing on/, /never resumes unconfigured/]);
    assert.deepEqual(p.taskFiles(started.taskPath), before);
  });
});

test('RT-13 fixed identity: prefix, protected branch and project.id changes stop resume', async t => {
  await t.test('bug prefix changed under a bug task', sub => {
    const p = createProject(sub);
    const started = p.start('bug-prefix', ['--workflow', 'bug']);
    p.commitConfig(mergeConfig(defaultConfig(), { tasks: { branch_prefixes: { bug: 'bugfix/' } } }));
    p.fail(['resume', started.taskPath], [/bug work requires a branch starting with the configured/, /bugfix\//]);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });

  await t.test('the task branch becomes protected', sub => {
    const p = createProject(sub);
    const started = p.start('now-protected');
    p.commitConfig(mergeConfig(defaultConfig(), { repository: { protected_branches: ['release', started.branch] } }));
    p.fail(['resume', started.taskPath], /branch is refused \(rule: protected-branch\)/);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });

  await t.test('project.id changed', sub => {
    const p = createProject(sub);
    const started = p.start('new-identity');
    p.commitConfig(mergeConfig(defaultConfig(), { project: { id: 'rt-demo-renamed' } }));
    p.fail(['resume', started.taskPath], /task identity \(project\.id, task ID\) is fixed; restore project\.id or start a new task/);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });

  await t.test('an inconsistent launch_arguments edit', sub => {
    const p = createProject(sub);
    const started = p.start('launch-edit', ['--branch', 'feature/named']);
    const task = p.taskJson(started.taskPath);
    task.launch_arguments.branch = 'feature/other';
    p.writeTaskJson(started.taskPath, task);
    p.fail(['resume', started.taskPath], /launch-argument value does not match the value recorded in task\.json/);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });

  await t.test('a consistent task.json edit is a hard stop (B1)', sub => {
    const p = createProject(sub);
    const started = p.start('immutable');
    const task = p.taskJson(started.taskPath);
    task.created_at = '2020-01-01T00:00:00.000Z';
    p.writeTaskJson(started.taskPath, task);
    p.fail(['resume', started.taskPath], [/task\.json is immutable/, /restore it from git/]);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });
});

test('RT-14 moving tasks.root with existing records gives the documented diagnostic', t => {
  const p = createProject(t);
  const started = p.start('root-move');
  const before = p.taskFiles(started.taskPath);
  p.commitConfig(mergeConfig(defaultConfig(), { tasks: { root: 'audit/records' } }));
  const result = p.fail(['resume', started.taskPath], L04);
  assert.ok(result.out.includes(L04));
  assert.deepEqual(p.taskFiles(started.taskPath), before);
});

// ---------------------------------------------------------------------------------------------------------
// RT-15 follow-up in the custom root, RT-19 supporting operations

function followUpFlow(p, taskPath) {
  p.write(`${taskPath}/follow-ups/F001/start-parent-1.md`, 'Follow-up request.\n');
  p.write(`${taskPath}/agents/D001-prompt.md`, 'Prompt.\n');
  p.write(`${taskPath}/agents/D001-result.md`, 'Result.\n');
  p.write(`${taskPath}/follow-ups/F001/closure.md`, 'Closure.\n');
  recordEvent(p, taskPath, { type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'parent-1', context_mode: 'continued', prompt_path: 'follow-ups/F001/start-parent-1.md' });
  recordDispatch(p, taskPath, { dispatch: 'D001', worker: 'W-impl', role: 'implementer' });
  recordEvent(p, taskPath, { type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md', runtime_id: 'actual-agent-one' });
  recordEvent(p, taskPath, { type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/closure.md' });
}

test('RT-15 follow-up in a custom task root: resume, bind and recording work; record and bind wait for resume after a change', t => {
  const p = createProject(t);
  const started = p.start('follow-up');
  const taskPath = started.taskPath;
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'unchanged');

  const bound = p.json(['bind', taskPath, '--session', 'parent-1']);
  assert.ok(bound);
  const binding = readBindings(p.root).find(item => item.session_id === 'parent-1');
  assert.equal(binding?.task_path, taskPath);
  assert.equal(binding.branch, started.branch);

  followUpFlow(p, taskPath);
  assert.equal(readFollowUp(p.root, taskPath, 'F001', { tasksRoot: 'work/audit' }).finish.event.outcome, 'completed');
  const records = readTaskRecords(p.root, taskPath, { tasksRoot: 'work/audit' });
  assert.deepEqual(records.map(record => record.event.type), ['config-resolution', 'follow-up', 'dispatch', 'result', 'follow-up']);
  assert.throws(() => readTaskRecords(p.root, taskPath), /docs\/tasks/, 'the default task root stays docs/tasks');
  const status = readFileSync(join(p.root, taskPath, 'status.md'), 'utf8');
  assert.match(status, /F001/);

  p.commitConfig(renamed('Changed after recording'));
  p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Review', next_action: 'Continue', open_items: [] }));
  p.fail(['record', taskPath, '--input', '.scratch/event.json'], /configuration changed since the last resolution; run runtime resume/);
  p.fail(['bind', taskPath, '--session', 'parent-2'], /configuration changed since the last resolution; run runtime resume/);
  assert.equal(readBindings(p.root).some(item => item.session_id === 'parent-2'), false);
  assert.equal(p.records(taskPath).length, 5);

  assert.equal(p.json(['resume', taskPath]).configuration.status, 'appended');
  p.ok(['record', taskPath, '--input', '.scratch/event.json']);
  p.ok(['bind', taskPath, '--session', 'parent-2']);
  assert.deepEqual(p.records(taskPath).map(record => record.event.type), ['config-resolution', 'follow-up', 'dispatch', 'result', 'follow-up', 'config-resolution', 'checkpoint']);
});

// ---------------------------------------------------------------------------------------------------------
// RT-16 launch arguments

test('RT-16 launch arguments are recorded raw and verified through applied_overrides', t => {
  const p = createProject(t);
  const defaults = p.start('plain-args');
  assert.deepEqual(p.taskJson(defaults.taskPath).launch_arguments, { slug: 'plain-args', workflow: null, branch: null, base: null });
  const plain = p.evidence(defaults.taskPath, p.records(defaults.taskPath)[0]);
  assert.deepEqual(plain.resolution.applied_overrides, []);

  const q = createProject(t);
  const started = q.start('raw-args', ['--workflow', 'bug', '--branch', 'fix/raw', '--base', 'upstream/trunk']);
  const task = q.taskJson(started.taskPath);
  assert.deepEqual(task.launch_arguments, { slug: 'raw-args', workflow: 'bug', branch: 'fix/raw', base: 'upstream/trunk' });
  const evidence = verifyResolution(q, started.taskPath, q.records(started.taskPath)[0], { phase: 'start' });
  const applied = Object.fromEntries(evidence.resolution.applied_overrides.map(entry => [entry.pointer, entry]));
  assert.deepEqual(Object.keys(applied).sort(), ['/task/base', '/task/branch', '/task/workflow']);
  assert.equal(applied['/task/workflow'].value, 'bug');
  assert.equal(applied['/task/branch'].value, 'fix/raw');
  assert.equal(applied['/task/base'].value, 'upstream/trunk');
  for (const entry of Object.values(applied)) {
    assert.equal(entry.source, 'launch-argument');
    assert.equal(entry.evidence, started.taskPath + '/task.json');
  }
});

// ---------------------------------------------------------------------------------------------------------
// RT-17 redaction canary

test('RT-17 redaction: no absolute path, home path, canary store value or credential reaches the audit files or output', t => {
  const token = credentialSamples()['github-classic'];
  const p = createProject(t, { config: mergeConfig(defaultConfig(), { project: { name: token } }) });
  const canary = 'CANARY-AUDIT-HOME-7f3a91';
  const env = { DAYFLOW_AUDIT_HOME: join(p.dir, canary) };
  const outputs = [p.ok(['prepare'], { env }).out];
  const started = p.start('canary', [], { env });
  outputs.push(JSON.stringify(started));
  p.commitConfig(mergeConfig(defaultConfig(), { project: { name: token }, repository: { protected_branches: ['release', 'staging'] } }));
  const resumed = p.ok(['resume', started.taskPath], { env });
  outputs.push(resumed.out);
  assert.equal(JSON.parse(resumed.stdout).configuration.status, 'appended');

  const needles = [...p.absoluteSecrets(), homedir(), canary, token];
  assertNoneIn('task directory and command output', needles, outputs.join('\n'), join(p.root, started.taskPath));
  const records = p.configRecords(started.taskPath);
  assert.equal(records.length, 2);
  for (const record of records) {
    const evidence = verifyResolution(p, started.taskPath, record);
    assert.equal(evidence.resolution.effective.project.name, '<redacted>');
    assert.ok(evidence.warnings.some(warning => warning.code === 'credential.suspected' && warning.severity === 'warning'), 'warnings are part of the evidence');
    // Machine-local inputs reach the loader (machine-local.mjs loaderInput): their values are always redacted, never recorded.
    for (const value of Object.values(evidence.resolution.effective.machine ?? {})) assert.ok(value === null || value === '<redacted>', String(value));
    assert.ok(!JSON.stringify(evidence.resolution.sources).includes(canary), 'machine-local sources carry labels only');
  }
  assert.ok(Array.isArray(started.configuration.warnings));
  assert.ok(started.configuration.warnings.length > 0, 'the summary surfaces the credential warning');
});

// ---------------------------------------------------------------------------------------------------------
// RT-18 historical compatibility and adoption

const ADOPTED = () => ({
  schema_version: 1, project: { id: 'hist-demo', name: 'Historical' },
  repository: { host: 'github', slug: 'owner/hist-demo', default_branch: 'trunk' }, tasks: { root: 'docs/tasks' }
});
const ADOPTION_NOTE = 'configuration adopted at this resume; earlier configuration not recorded';

function bootstrapProject(t) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start('historic');
  return { p, started, taskPath: started.taskPath };
}

test('RT-18 a bootstrap task in an unconfigured repository resumes unchanged and reports "configuration not recorded"', t => {
  const { p, started, taskPath } = bootstrapProject(t);
  assert.equal(Object.hasOwn(started, 'root'), false);
  const task = p.taskJson(taskPath);
  assert.deepEqual(task.launch_arguments, { slug: 'historic', workflow: null, branch: null, base: null });
  assert.equal(Object.hasOwn(task, 'configuration'), false);
  const before = p.taskFiles(taskPath);
  const resumed = p.json(['resume', taskPath]);
  assert.equal(resumed.configuration, 'configuration not recorded');
  assert.deepEqual(p.taskFiles(taskPath), before);
});

test('RT-18 a historical task adopts configuration at resume; the earlier period stays unrecorded and the old view is preserved', t => {
  const { p, taskPath } = bootstrapProject(t);
  const handwritten = readFileSync(join(p.root, taskPath, 'status.md'));
  assert.ok(!handwritten.toString('utf8').startsWith(MARKER), 'the bootstrap writes a handwritten status.md');
  const before = p.taskFiles(taskPath);
  p.commitConfig(ADOPTED());

  const resumed = p.json(['resume', taskPath]);
  assert.equal(resumed.configuration.status, 'adopted');
  const [record] = p.records(taskPath);
  assert.equal(record.sequence, 1);
  const evidence = verifyResolution(p, taskPath, record, { phase: 'resume', projectId: 'hist-demo' });
  assert.equal(record.event.note, ADOPTION_NOTE);
  assert.deepEqual(record.event.changed_sources, []);
  assert.equal(evidence.resolution.task_id, idOf(taskPath));
  assert.ok(readFileSync(join(p.root, taskPath, 'records/legacy/status.md')).equals(handwritten), 'the handwritten view is backed up losslessly');
  assert.ok(readFileSync(join(p.root, taskPath, 'status.md'), 'utf8').startsWith(MARKER));
  assertBytesKept(before, p.taskFiles(taskPath), VIEWS);

  // From then on the task is configured: it never resumes unconfigured.
  p.removeConfigCommitted();
  p.fail(['resume', taskPath], /never resumes unconfigured/);
  assert.equal(p.configRecords(taskPath).length, 1);
});

test('RT-18 adoption keeps old records readable, numbers evidence by ordinal and reports missing launch arguments', t => {
  const { p, taskPath } = bootstrapProject(t);
  p.write('.kordrun/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Planning', next_action: 'Draft the plan', open_items: [] }));
  p.ok(['record', taskPath, '--input', '.kordrun/event.json', '--adopt-legacy']);
  const task = p.taskJson(taskPath);
  delete task.launch_arguments; // a task created before launch arguments were recorded
  p.writeTaskJson(taskPath, task);
  const first = readFileSync(join(p.root, taskPath, 'records/000001.json'));
  p.commitConfig(ADOPTED());

  const resumed = p.json(['resume', taskPath]);
  assert.equal(resumed.configuration.status, 'adopted');
  assert.match(JSON.stringify(resumed.configuration), /launch arguments not recorded/);
  assert.ok(readFileSync(join(p.root, taskPath, 'records/000001.json')).equals(first));
  const records = readTaskRecords(p.root, taskPath);
  assert.deepEqual(records.map(record => record.event.type), ['checkpoint', 'config-resolution']);
  assert.equal(records[1].event.resolution_path, 'config/001-resolution.json');
  assert.equal(records[1].event.note, ADOPTION_NOTE);
});

test('RT-18 a historical docs/tasks task is refused with the tasks.root diagnostic when the configured root differs', t => {
  const { p, taskPath } = bootstrapProject(t);
  p.commitConfig(mergeConfig(ADOPTED(), { tasks: { root: 'work/audit' } }));
  const before = p.taskFiles(taskPath);
  const result = p.fail(['resume', taskPath], L04);
  assert.ok(result.out.includes(L04));
  assert.deepEqual(p.taskFiles(taskPath), before);
  assert.equal(existsSync(join(p.root, taskPath, 'records/legacy')), false);
});

// ---------------------------------------------------------------------------------------------------------
// RT-19 custom root: hook, report, fingerprint

test('RT-19 custom task root: hook capture, report, follow-up report and fingerprint exclusions', t => {
  const p = createProject(t);
  const started = p.start('custom-root');
  const taskPath = started.taskPath;
  p.ok(['bind', taskPath, '--session', 'custom-session']);
  const hook = p.run(['hook'], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'custom-session', agent_id: 'custom-agent', agent_type: 'kordrun:planner' }) });
  assert.equal(hook.status, 0, hook.out);
  const events = readEvents(p.root);
  assert.equal(events.length, 1, 'the hook captured the event for the bound custom-root task');
  assert.equal(events[0].configured_model, pluginProfiles().planner.model);
  assert.equal(events[0].requested_model, null);

  followUpFlow(p, taskPath);
  p.ok(['report', taskPath]);
  assert.ok(existsSync(join(p.root, taskPath, 'metrics/agents.json')));
  p.ok(['report', taskPath, '--follow-up', 'F001']);
  assert.ok(existsSync(join(p.root, taskPath, 'follow-ups/F001/metrics/summary.md')));
  p.fail(['report', 'docs/tasks/' + idOf(taskPath)]);

  p.write('docs/tasks/plain/note.md', 'not an audit of this project\n');
  const manifest = JSON.parse(p.ok(['fingerprint', '--manifest']).stdout);
  const paths = manifest.files.map(file => file.path);
  assert.ok(!paths.some(path => path.startsWith('work/audit/')), 'tasks.root is excluded');
  assert.ok(paths.includes('docs/tasks/plain/note.md'), 'docs/tasks is only excluded when it is the configured root');
  assert.ok(paths.includes('README.md') && paths.includes(CONFIG_FILE));
  p.write('.scratch/before.json', JSON.stringify(manifest));

  p.write(`${taskPath}/notes.md`, 'an audit-only change\n');
  let compare = p.run(['fingerprint', '--compare', '.scratch/before.json']);
  assert.equal(compare.status, 0, compare.out);
  assert.equal(JSON.parse(compare.stdout).unchanged, true);
  p.write('README.md', '# Changed source\n');
  compare = p.run(['fingerprint', '--compare', '.scratch/before.json']);
  assert.equal(compare.status, 1, compare.out);
  assert.deepEqual(JSON.parse(compare.stdout).changed, ['README.md']);
});

test('RT-19 commands that read the project configuration stop on an invalid configuration', t => {
  const p = createProject(t);
  const started = p.start('then-invalid');
  p.commitConfig(json({ ...defaultConfig(), bogus_setting: true }));
  const { messages } = loaderMessages(p);
  assertOutputHasAll(p.fail(['fingerprint', '--manifest']).out, messages);
  assertOutputHasAll(p.fail(['report', started.taskPath]).out, messages);
  assertOutputHasAll(p.fail(['bind', started.taskPath, '--session', 'blocked']).out, messages);
});

test('RT-19 the default fingerprint exclusion and its hash bytes are unchanged in an unconfigured repository', t => {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  p.write('docs/tasks/old-task/note.md', 'excluded audit\n');
  p.write('work/audit/y.md', 'not excluded without configuration\n');
  p.write('src/a.txt', 'a\n');
  const manifest = JSON.parse(p.ok(['fingerprint', '--manifest']).stdout);
  const paths = manifest.files.map(file => file.path);
  assert.ok(!paths.some(path => path.startsWith('docs/tasks/')));
  assert.ok(paths.includes('work/audit/y.md'));
  const hash = createHash('sha256');
  for (const file of manifest.files) {
    assert.equal(file.type, 'file');
    assert.equal(file.sha256, createHash('sha256').update(readFileSync(join(p.root, file.path))).digest('hex'));
    hash.update(file.path + '\0' + 'file\0' + file.mode + '\0');
    hash.update(Buffer.from(file.sha256, 'hex'));
  }
  assert.equal(manifest.fingerprint, hash.digest('hex'));
  assert.equal(p.ok(['fingerprint']).stdout.trim(), manifest.fingerprint);
});

// ---------------------------------------------------------------------------------------------------------
// RT-20 installed artifact outside the Kordrun checkout

function installed(p) {
  const artifact = buildPlugin({ output: join(p.dir, 'artifact-build') });
  const home = join(p.dir, 'claude-home');
  const install = installPlugin(artifact.destination, home);
  const copy = join(p.dir, 'elsewhere', 'kordrun');
  mkdirSync(dirname(copy), { recursive: true });
  cpSync(install.target, copy, { recursive: true });
  return { artifact, home, install, copy, runtime: join(copy, 'tools/workflow/plugin-runtime.mjs') };
}

function listFiles(root, prefix = '') {
  return readdirSync(join(root, prefix)).sort().flatMap(name => {
    const path = prefix ? prefix + '/' + name : name;
    return lstatSync(join(root, path)).isDirectory() ? listFiles(root, path) : [path];
  });
}

test('RT-20 the artifact import and asset closure stays inside the artifact', t => {
  const dir = tempDir(t, 'kordrun-runtime-');
  const artifact = buildPlugin({ output: join(dir, 'artifact') });
  const meta = verifyPlugin(artifact.destination);
  const root = artifact.destination;
  const names = Object.keys(meta.files);
  for (const name of ['tools/workflow/config-loader.mjs', 'tools/workflow/config-schema.mjs', 'tools/workflow/config-json.mjs', 'tools/workflow/project-context.mjs',
    'tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json', 'package.json']) assert.ok(meta.files[name], name + ' is in the artifact');
  assert.equal(names.some(name => /kordrun\.config\.json$/.test(name) || name.startsWith('docs/tasks')), false);
  assert.deepEqual(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')), { name: 'kordrun', version: PACKAGE_VERSION, private: true });
  const checked = [];
  for (const rel of listFiles(root).filter(name => name.endsWith('.mjs'))) {
    const text = readFileSync(join(root, rel), 'utf8');
    const literals = [...text.matchAll(/['"](\.{1,2}\/[^'"\s]+\.(?:mjs|json))['"]/g)].map(match => match[1]);
    const urls = [...text.matchAll(/new URL\(\s*['"]([^'"]+)['"]\s*,\s*import\.meta\.url\s*\)/g)].map(match => match[1]);
    for (const reference of [...literals, ...urls]) {
      const target = resolve(dirname(join(root, rel)), reference);
      const inside = relative(root, target);
      assert.ok(!inside.startsWith('..') && !isAbsolute(inside), `${rel} references ${reference} outside the artifact`);
      assert.ok(existsSync(target), `${rel} references ${reference}, which is not in the artifact`);
      checked.push(reference);
    }
  }
  assert.ok(checked.some(reference => reference.endsWith('config-loader.mjs')), 'the import closure includes the loader');
  // plugin-runtime.mjs loads project-context.mjs through a lazy dynamic import('./project-context.mjs'); the quoted-specifier scan above follows it.
  assert.match(readFileSync(join(root, 'tools/workflow/plugin-runtime.mjs'), 'utf8'), /import\(\s*['"]\.\/project-context\.mjs['"]\s*\)/);
  assert.ok(checked.some(reference => reference.endsWith('project-context.mjs')), 'the dynamic import of project-context.mjs is part of the closure');
  assert.ok(checked.some(reference => reference.endsWith('project-config.v1.schema.json')), 'the asset closure includes the schema');
  assert.ok(checked.some(reference => reference.endsWith('package.json')), 'the asset closure includes the version metadata');
});

test('RT-20 the installed, relocated artifact runs the full configured flow from an unrelated repository', t => {
  const p = createProject(t);
  const { artifact, home, copy, runtime } = installed(p);
  assert.ok(home.startsWith(p.dir), 'a temporary Claude home is used');
  assert.equal(existsSync(join(copy, 'docs/tasks')), false);
  const run = (args, options) => p.ok(args, { runtime, ...options });

  const prepared = JSON.parse(run(['prepare']).stdout);
  assert.equal(prepared.configured, true);
  p.write('.scratch/prompt.md', 'Installed flow.\n');
  const started = JSON.parse(run(['start', 'installed', '--prompt-file', '.scratch/prompt.md']).stdout);
  const taskPath = started.taskPath;
  assert.equal(taskPath, 'work/audit/' + idOf(taskPath));
  const task = p.taskJson(taskPath);
  assert.equal(task.runtime_artifact.source_hash, artifact.digest);
  const evidence = verifyResolution(p, taskPath, p.records(taskPath)[0], { phase: 'start' });
  assert.equal(evidence.resolution.shared_defaults.sha256, lfHash(readFileSync(join(REPO, 'tools/workflow/config-defaults.v1.json'))));
  assert.equal(evidence.resolution.shared_defaults.label, SHARED_LABEL);
  assert.equal(JSON.parse(run(['resume', taskPath]).stdout).configuration.status, 'unchanged');

  run(['bind', taskPath, '--session', 'installed-session']);
  assert.equal(readBindings(p.root)[0].task_path, taskPath);
  p.write('.scratch/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Installed', next_action: 'Review', open_items: [] }));
  run(['record', taskPath, '--input', '.scratch/event.json']);
  run(['report', taskPath]);
  assert.ok(existsSync(join(p.root, taskPath, 'metrics/agents.json')));
  const manifest = JSON.parse(run(['fingerprint', '--manifest']).stdout);
  assert.ok(!manifest.files.some(file => file.path.startsWith('work/audit/')));
  assert.equal(existsSync(join(copy, '.dayflow')), false);
  assert.equal(existsSync(join(p.root, '.claude')), false);

  p.commitConfig(json(renamed('Installed change')));
  assert.equal(JSON.parse(run(['resume', taskPath]).stdout).configuration.status, 'appended');
  assert.equal(p.configRecords(taskPath).length, 2);
});

test('RT-20 the installed artifact refuses an invalid configuration', t => {
  const p = createProject(t, { config: json({ ...defaultConfig(), bogus_setting: true }) });
  const { runtime } = installed(p);
  const { messages } = loaderMessages(p);
  const before = p.snapshot();
  assertOutputHasAll(p.fail(['start', 'invalid', '--prompt-file', p.prompt], [], { runtime }).out, messages);
  assertOutputHasAll(p.fail(['prepare'], [], { runtime }).out, messages);
  assertRefused(p, before);
});

// RT-20 (profiles): the relocated artifact decides from its own agents/ directory (fixture test; no live Claude session).

/** Replace one frontmatter line of an installed definition in the relocated artifact copy. */
function editInstalledDefinition(copy, role, key, value) {
  const file = join(copy, 'agents', role + '.md');
  const source = readFileSync(file, 'utf8');
  const pattern = new RegExp('^' + key + ':.*$', 'm');
  assert.match(source, pattern);
  writeFileSync(file, source.replace(pattern, key + ': ' + value));
}

test('RT-20 the artifact contains the profile evaluator and its hook, dispatch-profile and record run from an unrelated repository against the definitions of the artifact itself', t => {
  const p = createProject(t);
  const { artifact, copy, runtime } = installed(p);
  assert.ok(verifyPlugin(artifact.destination).files['tools/workflow/dispatch-profile.mjs'], 'the built artifact ships dispatch-profile.mjs (a package omission would break the hook path too)');
  assert.ok(existsSync(join(copy, 'tools/workflow/dispatch-profile.mjs')));
  const run = (args, options) => p.ok(args, { runtime, ...options });
  const started = JSON.parse(run(['start', 'relocated-profiles', '--prompt-file', p.prompt]).stdout);
  const taskPath = started.taskPath;

  // hook: the package imports dispatch-profile.mjs, so a missing file would surface here (the hook stays fail-soft, but the event must be written).
  run(['bind', taskPath, '--session', 'relocated-session']);
  const payload = (agent, role) => ({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'relocated-session', agent_id: agent, agent_type: 'kordrun:' + role });
  const hook = p.run(['hook'], { runtime, input: JSON.stringify(payload('relocated-agent', 'planner')) });
  assert.equal(hook.status, 0, hook.out);
  assert.doesNotMatch(hook.out, /metadata was not captured|Cannot find module|ERR_MODULE_NOT_FOUND/);
  assert.equal(readEvents(p.root).find(event => event.agent_id === 'relocated-agent')?.configured_model, pluginProfiles().planner.model);

  // dispatch-profile and record: unedited definitions decide, and the record is accepted by the same artifact.
  const profile = role => JSON.parse(p.run(['dispatch-profile', taskPath, '--role', role, '--worker', 'W-' + role], { runtime }).stdout);
  const fresh = profile('planner');
  assert.equal(fresh.decision, 'dispatch');
  assert.deepEqual(fresh.agent_parameters, { model: pluginProfiles().planner.model, effort: pluginProfiles().planner.effort });
  p.write(taskPath + '/agents/D001-prompt.md', 'Prompt.\n');
  recordEvent(p, taskPath, { type: 'dispatch', dispatch_id: 'D001', worker_id: 'W-planner', mode: fresh.mode, role: fresh.agent_type, prompt_path: 'agents/D001-prompt.md', profile_evidence: fresh.profile_evidence });
  assert.deepEqual(p.records(taskPath).at(-1).event.profile_evidence, fresh.profile_evidence);

  // Editing the artifact's agents/planner.md (not the checkout's) changes the decision and what the recorder accepts.
  editInstalledDefinition(copy, 'planner', 'maxTurns', String(pluginProfiles().planner.max_turns + 1));
  const blocked = p.run(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-other'], { runtime });
  assert.equal(blocked.status, 1, blocked.out);
  assert.equal(JSON.parse(blocked.stdout).decision, 'blocked');
  p.write(taskPath + '/agents/D002-prompt.md', 'Prompt.\n');
  p.write('.scratch/event.json', JSON.stringify({ type: 'dispatch', dispatch_id: 'D002', worker_id: 'W-other', mode: 'new', role: 'kordrun:planner', prompt_path: 'agents/D002-prompt.md', profile_evidence: fresh.profile_evidence }));
  const before = p.taskFiles(taskPath);
  const rejected = p.run(['record', taskPath, '--input', '.scratch/event.json'], { runtime });
  assert.notEqual(rejected.status, 0, rejected.out);
  assert.deepEqual(p.taskFiles(taskPath), before, 'a rejected dispatch leaves the audit untouched');
  // Another role, same artifact, still works; the checkout's own runtime (plugin/agents, unedited) is not blocked.
  assert.equal(JSON.parse(p.run(['dispatch-profile', taskPath, '--role', 'implementer', '--worker', 'W-impl'], { runtime }).stdout).decision, 'dispatch');
  const checkout = p.run(['dispatch-profile', taskPath, '--role', 'planner', '--worker', 'W-other']);
  assert.equal(checkout.status, 0, checkout.out);
  assert.equal(existsSync(join(copy, '.dayflow')), false, 'nothing is written inside the artifact');
});

// ---------------------------------------------------------------------------------------------------------
// RT-22 resume arguments and branch

test('RT-22 resume rejects --base and --branch and refuses a different branch', async t => {
  await t.test('configured task', sub => {
    const p = createProject(sub);
    const started = p.start('resume-args');
    p.fail(['resume', started.taskPath, '--base', 'upstream/trunk']);
    p.fail(['resume', started.taskPath, '--branch', 'feature/other']);
    p.git('switch', '-q', 'trunk');
    p.fail(['resume', started.taskPath], /Task branch differs from this checkout/);
    assert.equal(p.configRecords(started.taskPath).length, 1);
  });
  await t.test('bootstrap task', sub => {
    const { p, taskPath } = bootstrapProject(sub);
    p.fail(['resume', taskPath, '--base', 'origin/trunk']);
    p.fail(['resume', taskPath, '--branch', 'feat/other']);
    p.git('switch', '-q', 'trunk');
    p.fail(['resume', taskPath], /Task branch differs from this checkout/);
  });
});

// ---------------------------------------------------------------------------------------------------------
// RT-23 resume appends and recorder state

test('RT-23 a resume append during an active dispatch leaves the worker state; the later result is accepted', t => {
  const p = createProject(t);
  const started = p.start('active-dispatch');
  const taskPath = started.taskPath;
  p.write(`${taskPath}/agents/D001-prompt.md`, 'Prompt.\n');
  p.write(`${taskPath}/agents/D001-result.md`, 'Result.\n');
  recordDispatch(p, taskPath, { dispatch: 'D001', worker: 'W-impl', role: 'implementer' });
  const stage = () => /^Stage: .*$/m.exec(readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'))?.[0];
  const stageBefore = stage();
  assert.ok(stageBefore);
  p.commitConfig(renamed('Changed during the dispatch'));
  const resumed = p.json(['resume', taskPath]);
  assert.equal(resumed.configuration.status, 'appended');
  assert.equal(stage(), stageBefore);
  const status = readFileSync(join(p.root, taskPath, 'status.md'), 'utf8');
  assert.match(status, /W-impl.*active/);
  recordEvent(p, taskPath, { type: 'result', dispatch_id: 'D001', outcome: 'completed', result_path: 'agents/D001-result.md', runtime_id: 'actual-agent-one' });
  assert.deepEqual(p.records(taskPath).map(record => record.event.type), ['config-resolution', 'dispatch', 'config-resolution', 'result']);
  const [dispatch] = p.records(taskPath).filter(record => record.event.type === 'dispatch');
  assert.equal(dispatch.event.profile_evidence.config_record, 1, 'the dispatch keeps its original config_record after a later resolution');
  assert.equal(p.records(taskPath)[2].sequence, 3);
});

test('RT-23 a resume append after a published delivery leaves the delivery state unchanged', t => {
  const p = createProject(t);
  const started = p.start('after-delivery');
  const taskPath = started.taskPath;
  p.write(`${taskPath}/published.md`, 'Published.\n');
  const published = { type: 'delivery', state: 'published', head_sha: 'a'.repeat(40), pr_url: 'https://github.com/owner/rt-demo/pull/1', open_items: ['CI'], evidence_path: 'published.md' };
  recordEvent(p, taskPath, published);
  const status = () => readFileSync(join(p.root, taskPath, 'status.md'), 'utf8');
  assert.match(status(), /Delivery observed: published/);
  p.commitConfig(renamed('Changed after delivery'));
  assert.equal(p.json(['resume', taskPath]).configuration.status, 'appended');
  assert.match(status(), /Delivery observed: published/);
  assert.match(status(), /https:\/\/github\.com\/owner\/rt-demo\/pull\/1/);
  p.write(`${taskPath}/ready.md`, 'Ready.\n');
  recordEvent(p, taskPath, { ...published, state: 'ready', open_items: [], evidence_path: 'ready.md' });
  assert.match(status(), /Delivery observed: ready/);
});

test('RT-23 record --input rejects configuration evidence', t => {
  const p = createProject(t);
  const started = p.start('forged');
  const before = p.taskFiles(started.taskPath);
  p.write('.scratch/event.json', JSON.stringify({ type: 'config-resolution', phase: 'start', project_id: 'rt-demo', task_id: idOf(started.taskPath), changed_sources: [], note: null, resolution_path: 'config/002-resolution.json' }));
  p.fail(['record', started.taskPath, '--input', '.scratch/event.json'], /Configuration evidence is written only by the runtime\./);
  assert.deepEqual(p.taskFiles(started.taskPath), before);
});

// ---------------------------------------------------------------------------------------------------------
// RT-24 profiles and model provenance (installed artifact: the agent definitions are part of it)

test('RT-24 the start summary lists, per role and field, what would be sent or supplied by the installed definition and which roles are blocked; the hook records configured values from the evidence', t => {
  const config = mergeConfig(defaultConfig(), { agents: { profiles: { planner: { model: 'sonnet', max_turns: 12 }, implementer: { model: 'opus' }, 'plan-critic': { max_turns: 40 } } } });
  const p = createProject(t, { config });
  const { runtime } = installed(p);
  const run = (args, options) => p.ok(args, { runtime, ...options });
  const started = JSON.parse(run(['start', 'profiles', '--prompt-file', p.prompt]).stdout);
  const installedProfiles = pluginProfiles();
  const listed = started.configuration.profiles;
  assert.equal(Array.isArray(listed), false, 'a per-role object, no longer the list of values that were not applied');
  assert.deepEqual(Object.keys(listed).sort(), Object.keys(installedProfiles).sort(), 'every role is evaluated');
  // planner: the alias is sent as a parameter, but its configured cap 12 is below the installed 30, which cannot be lowered: blocked.
  assert.equal(listed.planner.decision, 'blocked');
  assert.deepEqual(listed.planner.fields.model, { configured: 'sonnet', installed: installedProfiles.planner.model, value: 'sonnet', via: 'parameter', status: 'to send as parameter' });
  assert.deepEqual(listed.planner.fields.effort, { configured: installedProfiles.planner.effort, installed: installedProfiles.planner.effort, value: installedProfiles.planner.effort, via: 'parameter', status: 'to send as parameter' });
  assert.deepEqual(listed.planner.fields.max_turns, { configured: 12, installed: installedProfiles.planner.max_turns, value: null, via: null, status: 'blocked' });
  assert.deepEqual(listed.planner.diagnostics.map(item => [item.code, item.severity]), [['max_turns.installed-higher', 'error']]);
  // implementer: a configured alias equal to the installed value is still sent (always-send).
  assert.equal(listed.implementer.decision, 'dispatch');
  assert.deepEqual([listed.implementer.fields.model.value, listed.implementer.fields.model.via], ['opus', 'parameter']);
  assert.deepEqual([listed.implementer.fields.max_turns.value, listed.implementer.fields.max_turns.via, listed.implementer.fields.max_turns.status], [installedProfiles.implementer.max_turns, 'definition', 'installed definition file']);
  // plan-critic: the installed cap 25 is lower than the configured 40: dispatch, the installed cap is in effect, warning.
  assert.equal(listed['plan-critic'].decision, 'dispatch');
  assert.deepEqual([listed['plan-critic'].fields.max_turns.configured, listed['plan-critic'].fields.max_turns.value, listed['plan-critic'].fields.max_turns.via], [40, installedProfiles['plan-critic'].max_turns, 'definition']);
  assert.match(listed['plan-critic'].fields.max_turns.status, /warning/);
  assert.deepEqual(listed['plan-critic'].diagnostics.map(item => [item.code, item.severity]), [['max_turns.installed-lower', 'warning']]);
  assert.deepEqual(started.configuration.blocked_roles, ['planner']);
  assert.equal(listed['code-reviewer'].decision, 'dispatch');
  assert.equal(p.configRecords(started.taskPath)[0].event.type, 'config-resolution', 'a blocked role does not fail start');
  const resumed = JSON.parse(run(['resume', started.taskPath]).stdout);
  assert.deepEqual(resumed.configuration.blocked_roles, ['planner'], 'resume reports the same roles');
  assert.equal(resumed.configuration.status, 'unchanged');

  run(['bind', started.taskPath, '--session', 'profile-session']);
  const hook = agent => p.run(['hook'], { runtime, input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'profile-session', agent_id: agent, agent_type: 'kordrun:planner' }) });
  assert.equal(hook('profile-agent').status, 0);
  const first = readEvents(p.root).find(event => event.agent_id === 'profile-agent');
  assert.equal(first.configured_model, 'sonnet', 'configured_* comes from the latest verified record');
  assert.equal(first.configured_effort, installedProfiles.planner.effort);
  assert.equal(first.requested_model, null, 'requested_* is set only for values actually sent (the hook only sees Agent tool input)');
  assert.equal(first.requested_effort, null);

  const evidenceFile = join(p.root, started.taskPath, 'config/001-resolution.json');
  writeFileSync(evidenceFile, readFileSync(evidenceFile, 'utf8').replace('"sonnet"', '"haiku"'));
  assert.equal(hook('tampered-agent').status, 0, 'the hook stays fail-soft');
  const second = readEvents(p.root).find(event => event.agent_id === 'tampered-agent');
  assert.ok(second, 'the event is still captured');
  assert.equal(second.configured_model, null, 'a tampered latest evidence file gives null');
});

// ---------------------------------------------------------------------------------------------------------
// RT-25 summary and changedSources units

function resolutionFor(t, config = defaultConfig()) {
  const p = createProject(t, { config });
  const result = loadConfig({ repositoryRoot: realpathSync.native(p.root), platform: PLATFORM });
  assert.equal(result.ok, true, JSON.stringify(result.diagnostics));
  return { p, result };
}

test('RT-25 changedSources is limited to the project file and the shared defaults hash (decision 006: a label-only change is not a change)', async t => {
  const { changedSources } = await import('../tools/workflow/project-context.mjs');
  const { result } = resolutionFor(t);
  const previous = structuredClone(result.resolution);
  assert.deepEqual(changedSources(previous, structuredClone(previous)), []);

  const project = structuredClone(previous);
  project.sources.find(source => source.layer === 'project').sha256 = 'f'.repeat(64);
  assert.deepEqual(changedSources(previous, project), [CONFIG_FILE]);

  // A package version bump changes only the label: the shared defaults are the same bytes, so nothing changed.
  const label = structuredClone(previous);
  label.sources.find(source => source.layer === 'shared').label = 'shared:9.9.9';
  label.shared_defaults.label = 'shared:9.9.9';
  assert.deepEqual(changedSources(previous, label), [], 'a label-only change is not a configuration change');

  // A changed shared defaults hash is a change, whatever the label says.
  const hash = structuredClone(previous);
  hash.sources.find(source => source.layer === 'shared').sha256 = 'e'.repeat(64);
  assert.deepEqual(changedSources(previous, hash), ['shared'], 'a shared defaults hash change is reported');
  const hashAndLabel = structuredClone(hash);
  hashAndLabel.sources.find(source => source.layer === 'shared').label = 'shared:9.9.9';
  assert.deepEqual(changedSources(previous, hashAndLabel), ['shared']);

  // Both the project file and the shared defaults changed: the expected pair, in a stable set.
  const both = structuredClone(project);
  both.sources.find(source => source.layer === 'shared').sha256 = 'e'.repeat(64);
  assert.deepEqual([...changedSources(previous, both)].sort(), [CONFIG_FILE, 'shared']);
  // Project file and label only: just the project file.
  const projectAndLabel = structuredClone(project);
  projectAndLabel.sources.find(source => source.layer === 'shared').label = 'shared:9.9.9';
  assert.deepEqual(changedSources(previous, projectAndLabel), [CONFIG_FILE]);

  // A missing shared source on either side is a change.
  const missing = structuredClone(previous);
  missing.sources = missing.sources.filter(source => source.layer !== 'shared');
  assert.deepEqual(changedSources(previous, missing), ['shared']);
  assert.deepEqual(changedSources(missing, previous), ['shared']);

  const task = structuredClone(previous);
  task.sources.push({ layer: 'task', label: 'work/audit/x/task.json', algorithm: 'sha256-utf8-lf-v1', sha256: 'a'.repeat(64) });
  const evidence = structuredClone(task);
  evidence.sources.find(source => source.layer === 'task').sha256 = 'b'.repeat(64);
  assert.deepEqual(changedSources(task, evidence), [], 'task-layer sources never count as a configuration change');
  assert.deepEqual(changedSources(previous, task), []);
});

test('RT-25 a configured task resumes unchanged and records nothing new when only the package version differs (decision 006)', t => {
  const p = createProject(t);
  const started = p.start('version-only');
  const before = p.taskFiles(started.taskPath);
  assert.equal(p.configRecords(started.taskPath).length, 1);
  // A second runtime tree: the same bytes except package.json, whose version (and so the shared label) differs.
  const copy = join(p.dir, 'runtime-next-version');
  for (const rel of ['tools', 'docs/workflow-config', 'plugin']) cpSync(join(REPO, ...rel.split('/')), join(copy, ...rel.split('/')), { recursive: true });
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  pkg.version = '9.8.7-dev.1';
  writeFileSync(join(copy, 'package.json'), JSON.stringify(pkg, null, 2) + '\n');
  const runtime = join(copy, 'tools', 'workflow', 'plugin-runtime.mjs');
  const loaded = loadConfig({ repositoryRoot: realpathSync.native(p.root), platform: PLATFORM });
  assert.equal(loaded.resolution.shared_defaults.label, SHARED_LABEL, 'the premise: the recorded label names the current version');
  const resumed = p.json(['resume', started.taskPath, '--workflow', 'feature'], { runtime });
  assert.equal(resumed.configuration.status, 'unchanged');
  assert.match(JSON.stringify(resumed.configuration), /unchanged since record 1/);
  assert.equal(p.configRecords(started.taskPath).length, 1, 'no configuration record was appended');
  assertBytesKept(before, p.taskFiles(started.taskPath));
  // The read commands do not refuse with config-changed-unresolved either.
  const profile = p.run(['dispatch-profile', started.taskPath, '--role', 'planner', '--worker', 'w-version-only'], { runtime });
  assert.doesNotMatch(profile.out, /config-changed-unresolved/);
});

test('RT-25 summary flags platform drift and is built from the safe resolution', async t => {
  const { summary } = await import('../tools/workflow/project-context.mjs');
  const config = mergeConfig(defaultConfig(), { agents: { profiles: { planner: { model: 'sonnet' } } } });
  const { result } = resolutionFor(t, config);
  const recorded = PLATFORM === 'windows' ? 'linux' : 'windows';
  const latestResolution = structuredClone(result.resolution);
  latestResolution.platform = recorded;
  const latest = { sequence: 1, recorded_at: '2026-12-05T10:00:00.000Z', event: { type: 'config-resolution', phase: 'start', changed_sources: [] }, resolution: latestResolution, warnings: [] };
  const drift = summary({ resolution: result.resolution, warnings: [], latest, installedProfiles: pluginProfiles(), notes: [] });
  const text = JSON.stringify(drift);
  assert.match(text, new RegExp(`platform differs from the recorded resolution \\(recorded ${recorded}, current ${PLATFORM}\\)`));
  assert.match(text, /rt-demo/);
  assert.equal(drift.profiles.planner.fields.model.status, 'to send as parameter');
  assert.equal(drift.profiles.planner.fields.model.value, 'sonnet');
  assert.deepEqual(drift.blocked_roles, []);
  assert.doesNotMatch(text, /not applied; installed value used/, 'the old list is gone');

  latest.resolution = structuredClone(result.resolution);
  const same = JSON.stringify(summary({ resolution: result.resolution, warnings: [], latest, installedProfiles: pluginProfiles(), notes: [] }));
  assert.doesNotMatch(same, /platform differs/);
});

// ---------------------------------------------------------------------------------------------------------
// Repair round 1 (D-04): hook failures, detached origin, incomplete task directories, report arguments, adopted tasks

/** The output names the incomplete task directory without a raw filesystem error or any absolute path. */
function assertIncompleteTask(p, result) {
  assert.doesNotMatch(result.out, /ENOENT|no such file|EPERM|at \S+ \(.*\.mjs/i, 'no raw filesystem error or stack');
  for (const secret of [...p.absoluteSecrets(), homedir()]) assert.ok(!result.out.includes(secret), `output leaks ${secret}`);
}

// A hook directory is the main worktree when `.git` is a directory and a linked worktree when it is a file.
const FAIL_ON_REAL_SWITCH = 'if [ -d .git ]; then echo "hook refused the switch" >&2; exit 1; fi';
const FAIL_IN_LINKED_WORKTREE = 'if [ -f .git ]; then echo "hook refused the worktree" >&2; exit 1; fi';

test('M1(i) a post-checkout hook that exits 1 during the real switch gives the "stopped after switching" output', t => {
  const p = createProject(t);
  p.installHook('post-checkout', FAIL_ON_REAL_SWITCH);
  const base = p.git('rev-parse', 'upstream/trunk');
  const result = p.startFail('hook-exit', [/Startup stopped after switching:/, /No task files were written\./, /Nothing was rewound automatically\./]);
  assert.doesNotMatch(result.out, /Command failed/, 'the raw git error is replaced by the recovery output');
  const { branch, previous } = recoveryCommands(result.out);
  assert.match(branch, /^feature\/\d{4}-\d{2}-\d{2}-hook-exit$/);
  assert.equal(previous, 'trunk');
  assert.equal(p.git('branch', '--show-current'), branch, 'the switch happened and nothing was rewound');
  assert.equal(p.git('rev-parse', 'HEAD'), base);
  assert.ok(result.out.includes('git switch trunk'));
  assert.ok(result.out.includes(`git branch -d ${branch}`));
  assert.ok(result.out.includes(`git update-ref -d refs/heads/${branch} ${base}`));
  noTaskDirectories(p);
  assert.deepEqual(p.leakedTemporaries(), []);
  assert.equal(p.worktreeCount(), 1);
  for (const secret of p.temporaryPaths()) assert.ok(!result.out.includes(secret));
});

test('M1(ii) a post-checkout hook that fails inside the validation worktree: refused, checkout untouched, worktree removed', t => {
  const p = createProject(t);
  p.installHook('post-checkout', FAIL_IN_LINKED_WORKTREE);
  const before = p.snapshot();
  const result = p.startFail('hook-validation', []);
  assert.doesNotMatch(result.out, /Startup stopped after switching/, 'nothing was switched');
  assert.ok(!result.out.includes('kordrun-validate'));
  for (const secret of p.temporaryPaths()) assert.ok(!result.out.includes(secret), 'the temporary path is scrubbed');
  assert.match(result.out, /hook refused the worktree|<temporary worktree>/, 'the first line of git output is reported with the path scrubbed');
  assertRefused(p, before, { localExcludes: true });
  noTaskDirectories(p);
  const registered = join(p.root, '.git/worktrees');
  assert.ok(!existsSync(registered) || readdirSync(registered).length === 0, 'no stale worktree administration remains');
  assert.equal(p.git('branch', '--list', 'feature/*'), '');
});

test('the detached-origin recovery line names the detached commit and a git switch --detach command', t => {
  const p = createProject(t);
  p.git('switch', '-q', '--detach', 'trunk');
  const origin = p.git('rev-parse', 'HEAD');
  p.installHook('post-checkout', 'echo hook > hook-artifact.txt');
  const base = p.git('rev-parse', 'upstream/trunk');
  const result = p.startFail('detached-origin', [/Startup stopped after switching:/, /No task files were written\./]);
  const detached = /previously detached ([0-9a-f]{7,40})\b/.exec(result.out);
  assert.ok(detached, 'the state line says previously detached <short commit>:\n' + result.out);
  assert.ok(origin.startsWith(detached[1]));
  const command = new RegExp(`git switch --detach ${origin.slice(0, 7)}[0-9a-f]*`).exec(result.out);
  assert.ok(command, 'the manual command returns to the detached commit');
  assert.ok(!result.out.includes('git switch trunk'), 'there is no original branch to switch back to');
  const { branch } = recoveryCommands(result.out);
  assert.ok(result.out.includes(`git branch -d ${branch}`));
  assert.ok(result.out.indexOf(command[0]) < result.out.indexOf('git branch -d'), 'recovery leaves the new branch before deleting it');
  assert.equal(p.git('rev-parse', 'HEAD'), base);
  assert.equal(p.git('branch', '--show-current'), branch);
  noTaskDirectories(p);
});

test('m3 a missing or malformed report argument is an argument error, not the tasks.root diagnostic', t => {
  const p = createProject(t);
  const started = p.start('report-args');
  for (const args of [['report'], ['report', '--follow-up', 'F001'], ['report', '../escape'], ['report', 'Work/Audit/Upper'], ['report', 'work\\audit\\x']]) {
    const result = p.fail(args);
    assert.ok(result.out.trim().length > 0, 'an error is printed');
    assert.ok(!result.out.includes(L04), `${args.join(' ')} must not give the tasks.root diagnostic:\n${result.out}`);
    assert.doesNotMatch(result.out, /outside tasks\.root/);
  }
  // A well-formed task outside tasks.root keeps the documented diagnostic.
  assert.ok(p.fail(['report', 'docs/tasks/' + idOf(started.taskPath)]).out.includes(L04));
  p.ok(['report', started.taskPath]);
});

test('m4 an adopted task whose trailing config-resolution record was deleted never resumes as unconfigured', async t => {
  async function adopted(sub) {
    const { p, taskPath } = bootstrapProject(sub);
    p.write('.kordrun/event.json', JSON.stringify({ type: 'checkpoint', stage: 'Planning', next_action: 'Draft', open_items: [] }));
    p.ok(['record', taskPath, '--input', '.kordrun/event.json', '--adopt-legacy']);
    p.commitConfig(ADOPTED());
    assert.equal(p.json(['resume', taskPath]).configuration.status, 'adopted');
    assert.ok(existsSync(join(p.root, taskPath, 'config/001-resolution.json')));
    return { p, taskPath };
  }
  const refusal = result => {
    assert.doesNotMatch(result.stdout, /configuration not recorded/, 'it must not degrade to an unconfigured resume');
    assert.match(result.out, /incomplete|integrity|missing|evidence|sequential|never resumes unconfigured/i);
  };

  await t.test('trailing record deleted, configuration still committed', async sub => {
    const { p, taskPath } = await adopted(sub);
    unlinkSync(join(p.root, taskPath, 'records/000002.json'));
    refusal(p.fail(['resume', taskPath]));
  });

  await t.test('trailing record deleted and the configuration also removed', async sub => {
    const { p, taskPath } = await adopted(sub);
    unlinkSync(join(p.root, taskPath, 'records/000002.json'));
    p.removeConfigCommitted();
    refusal(p.fail(['resume', taskPath]));
    assert.ok(existsSync(join(p.root, taskPath, 'config/001-resolution.json')), 'the evidence file is left alone');
  });

  await t.test('trailing record unreadable', async sub => {
    const { p, taskPath } = await adopted(sub);
    writeFileSync(join(p.root, taskPath, 'records/000002.json'), '{ not json');
    p.removeConfigCommitted();
    refusal(p.fail(['resume', taskPath]));
  });

  await t.test('the only record of an adopted legacy task deleted', async sub => {
    const { p, taskPath } = bootstrapProject(sub);
    p.commitConfig(ADOPTED());
    assert.equal(p.json(['resume', taskPath]).configuration.status, 'adopted');
    unlinkSync(join(p.root, taskPath, 'records/000001.json'));
    p.removeConfigCommitted();
    refusal(p.fail(['resume', taskPath]));
  });
});

// ---------------------------------------------------------------------------------------------------------
// Repair round 2 (D-06): existing-remote recovery text and prune scope

test('n1 a post-checkout hook that exits 1 on the real switch of a remote-only branch prints both recovery commands', t => {
  const p = createProject(t);
  const tip = p.remoteBranch('feature/remote-hook');
  p.installHook('post-checkout', FAIL_ON_REAL_SWITCH);
  const result = p.startFail('remote-hook', [/Startup stopped after switching:/, /No task files were written\./, /Nothing was rewound automatically\./], ['--branch', 'feature/remote-hook']);
  assert.doesNotMatch(result.out, /Command failed/);
  const { branch, previous } = recoveryCommands(result.out);
  assert.equal(branch, 'feature/remote-hook');
  assert.equal(previous, 'trunk');
  assert.equal(p.git('branch', '--show-current'), 'feature/remote-hook', 'nothing was rewound automatically');
  assert.equal(p.git('rev-parse', 'HEAD'), tip);
  const switchAt = result.out.indexOf('git switch trunk');
  const deleteAt = result.out.indexOf('git branch -d feature/remote-hook');
  const fallback = `git update-ref -d refs/heads/feature/remote-hook ${tip}`;
  const fallbackAt = result.out.indexOf(fallback);
  assert.ok(switchAt >= 0 && deleteAt > switchAt, 'the manual commands switch away before deleting the branch');
  assert.ok(fallbackAt > deleteAt, 'the conditional update-ref -d fallback follows the git branch -d line:\n' + result.out);
  assert.ok(!/git update-ref refs\/heads\/feature\/remote-hook [0-9a-f]+ [0-9a-f]+/.test(result.out), 'a remote-only branch has no local commit to restore');
  noTaskDirectories(p);
  assert.deepEqual(p.leakedTemporaries(), []);
  // The printed commands work. The failing hook is the user's own, so a real user removes it first.
  unlinkSync(join(p.root, '.git/hooks/post-checkout'));
  p.git('switch', '-q', 'trunk');
  if (p.gitTry('branch', '-d', 'feature/remote-hook').status !== 0) p.git('update-ref', '-d', 'refs/heads/feature/remote-hook', tip);
  assert.equal(p.git('branch', '--list', 'feature/remote-hook'), '');
});

/** A linked worktree whose directory is gone: git lists it as prunable. */
function staleWorktree(p) {
  const path = join(p.dir, 'stale-worktree');
  p.git('worktree', 'add', '-q', '-b', 'feature/stale-holder', path);
  rmSync(path, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  const listed = p.gitRaw('worktree', 'list', '--porcelain');
  assert.match(listed, /stale-worktree/);
  assert.match(listed, /prunable/, 'the fixture entry is prunable');
  return path;
}
const adminEntries = p => (existsSync(join(p.root, '.git/worktrees')) ? readdirSync(join(p.root, '.git/worktrees')) : []);

test('prune scope: a refused start removes only its own temporary worktree entry, not an unrelated prunable one', t => {
  const p = createProject(t);
  staleWorktree(p);
  const entriesBefore = adminEntries(p);
  assert.equal(entriesBefore.length, 1);
  p.installHook('post-checkout', FAIL_IN_LINKED_WORKTREE);
  const before = p.snapshot();
  const result = p.startFail('prune-scope', []);
  assert.ok(!result.out.includes('kordrun-validate'));
  for (const secret of p.temporaryPaths()) assert.ok(!result.out.includes(secret));
  const after = p.snapshot();
  assert.deepEqual({ ...after, exclude: null }, { ...before, exclude: null }, 'refs, tree and the worktree list (including the prunable entry) are unchanged');
  assert.match(after.worktrees, /stale-worktree/);
  assert.match(after.worktrees, /prunable/, 'the unrelated entry is still listed as prunable');
  assert.deepEqual(adminEntries(p), entriesBefore, 'only our own temporary administration entry is gone');
  assert.deepEqual(p.leakedTemporaries(), []);
  noTaskDirectories(p);
});

test('prune scope: a successful start also leaves an unrelated prunable worktree entry alone', t => {
  const p = createProject(t);
  staleWorktree(p);
  const entriesBefore = adminEntries(p);
  const started = p.start('prune-success');
  assert.equal(started.branchMode, 'new');
  assert.deepEqual(adminEntries(p), entriesBefore);
  assert.match(p.gitRaw('worktree', 'list', '--porcelain'), /prunable/);
  assert.deepEqual(p.leakedTemporaries(), []);
});

// ---------------------------------------------------------------------------------------------------------
// F001: cleanup of the temporary validation worktree. The faults below are SIMULATED through a test-only
// `--import` preload (see runtime-fixtures.mjs, project.faults()); real Windows file-lock behaviour is not tested.

/** Fail when any needle appears in a working-tree file (the .git directory is not part of the task tree). */
function assertWorkingTreeFree(p, needles) {
  for (const [path, bytes] of Object.entries(readTree(p.root))) {
    if (path.startsWith('.git/')) continue;
    for (const needle of needles) assert.ok(!bytes.includes(needle), `${path} contains ${needle}`);
  }
}

/** Common assertions for a start that stopped because the validation worktree could not be cleaned up. */
function assertCleanupFailureStopped(p, before, result, { originalFailure } = {}) {
  const after = p.snapshot();
  assert.equal(after.head, before.head, 'HEAD is unchanged: no switch');
  assert.equal(after.branch, before.branch);
  assert.equal(after.refs, before.refs, 'no branch was created');
  assert.equal(after.status, before.status);
  assert.deepEqual(after.tree, before.tree);
  noTaskDirectories(p);
  assert.doesNotMatch(result.out, /Startup stopped after switching/, 'nothing was switched');
  assert.match(result.out, /clean ?up|could not (?:remove|clean)|still (?:exists|registered|remains)/i, 'the output names the cleanup failure:\n' + result.out);
  assert.match(result.out, /git worktree remove --force/, 'narrowly scoped recovery command:\n' + result.out);
  assert.doesNotMatch(result.out, /git worktree prune/, 'no repository-wide prune is ever printed');
  for (const name of p.leakedTemporaries()) assert.ok(result.out.includes(name), 'the leftover directory is named in the recovery output');
  if (originalFailure) assert.match(result.out, originalFailure, 'the original failure stays diagnosable:\n' + result.out);
  assertWorkingTreeFree(p, [...p.temporaryPaths(), 'kordrun-validate-']);
}

test('F001 (simulated failing targeted removal) the fallback leaves an unrelated prunable worktree untouched', t => {
  const p = createProject(t);
  staleWorktree(p);
  const entriesBefore = p.adminEntries();
  assert.equal(entriesBefore.length, 1);
  const staleDir = join(p.root, '.git/worktrees', entriesBefore[0]);
  const metadataBefore = readTree(staleDir);
  assert.ok(Object.keys(metadataBefore).length > 0);
  // A real hook leaves an untracked file and fails; the simulated fault then makes every `git worktree remove` fail.
  p.installHook('post-checkout', 'if [ -f .git ]; then echo leftover > leftover.txt; exit 1; fi');
  const faults = p.faults({ failWorktreeRemove: true });
  const result = p.startFail('f001-fallback', [], [], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && entry.failed), 'the targeted removal was observed failing, so the fallback path ran');
  assert.ok(existsSync(staleDir), 'the unrelated administrative entry still exists');
  assert.deepEqual(readTree(staleDir), metadataBefore, 'the unrelated registration metadata is byte-unchanged');
  assert.ok(!log.some(entry => entry.args?.[1] === 'prune'), 'no repository-wide git worktree prune was run');
  assert.match(p.gitRaw('worktree', 'list', '--porcelain'), /stale-worktree[\s\S]*prunable|prunable[\s\S]*stale-worktree/);
  // The fallback removes only our own directory and our single administrative entry, so nothing of ours remains.
  assert.deepEqual(p.adminEntries().filter(name => !entriesBefore.includes(name)), [], 'our own administrative entry is gone');
  assert.deepEqual(p.leakedTemporaries(), [], 'our temporary directory is gone');
  assert.ok(!p.gitRaw('worktree', 'list', '--porcelain').includes('kordrun-validate-'), 'our registration is gone');
  assert.doesNotMatch(result.out, /git worktree prune/);
  assert.equal(p.git('branch', '--show-current'), 'trunk');
  noTaskDirectories(p);
});

test('F001 (real hook) a failing hook that leaves an untracked file does not make cleanup prune an unrelated worktree', t => {
  const p = createProject(t);
  staleWorktree(p);
  const entriesBefore = p.adminEntries();
  const staleDir = join(p.root, '.git/worktrees', entriesBefore[0]);
  const metadataBefore = readTree(staleDir);
  p.installHook('post-checkout', 'if [ -f .git ]; then echo leftover > leftover.txt; exit 1; fi');
  const faults = p.faults();
  p.startFail('f001-real-hook', [], [], faults);
  assert.ok(existsSync(staleDir), 'the unrelated administrative entry still exists');
  assert.deepEqual(readTree(staleDir), metadataBefore, 'the unrelated registration metadata is byte-unchanged');
  assert.ok(!faults.log().some(entry => entry.args?.[1] === 'prune'), 'no repository-wide git worktree prune was run');
  assert.deepEqual(p.adminEntries().filter(name => !entriesBefore.includes(name)), [], 'our own administrative entry is gone');
  assert.deepEqual(p.leakedTemporaries(), [], 'our temporary directory is gone');
  assert.ok(!p.gitRaw('worktree', 'list', '--porcelain').includes('kordrun-validate-'));
  noTaskDirectories(p);
});

test('F001 (simulated) validation succeeds, then removal fails: start stops before the switch with a scoped recovery', t => {
  const p = createProject(t);
  const before = p.snapshot();
  const faults = p.faults({ rmEbusy: true, failWorktreeRemove: true });
  const result = p.startFail('f001-removal', [], [], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.fn === 'rmSync' && entry.faulted), 'the EBUSY fault was injected');
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && entry.failed), 'the git worktree remove fault was injected');
  assertCleanupFailureStopped(p, before, result, { originalFailure: /validated successfully/ });
  assert.deepEqual(p.records('work/audit'), [], 'no task records exist');
});

test('F001 (simulated) EBUSY on the temporary directory alone is a startup failure, not a recorded success', t => {
  const p = createProject(t);
  const before = p.snapshot();
  const faults = p.faults({ rmEbusy: true });
  const result = p.startFail('f001-ebusy', [], [], faults);
  assert.ok(faults.log().some(entry => entry.fn === 'rmSync' && entry.faulted));
  assert.doesNotMatch(result.stdout, /"status":\s*"recorded"/);
  assertCleanupFailureStopped(p, before, result, { originalFailure: /validated successfully/ });
});

test('F001 (simulated) a failed validation combined with a failed cleanup reports both failures', async t => {
  await t.test('invalid target configuration', sub => {
    const p = createProject(sub);
    p.remoteBranch('target', { files: { [CONFIG_FILE]: json({ ...defaultConfig(), bogus_setting: true }) } });
    const before = p.snapshot();
    const faults = p.faults({ rmEbusy: true, failWorktreeRemove: true });
    const result = p.startFail('f001-invalid', [], ['--base', 'upstream/target'], faults);
    assert.ok(faults.log().some(entry => entry.fn === 'rmSync' && entry.faulted));
    assertCleanupFailureStopped(p, before, result, { originalFailure: /unknown|bogus_setting/i });
  });

  await t.test('failing post-checkout hook in the validation worktree', sub => {
    const p = createProject(sub);
    p.installHook('post-checkout', FAIL_IN_LINKED_WORKTREE);
    const before = p.snapshot();
    const faults = p.faults({ rmEbusy: true, failWorktreeRemove: true });
    const result = p.startFail('f001-hook', [], [], faults);
    assertCleanupFailureStopped(p, before, result, { originalFailure: /hook refused the worktree|Could not create the temporary validation worktree/ });
  });
});

test('F001 normal cleanup removes the temporary directory, its parent and our worktree registration', t => {
  const p = createProject(t);
  const faults = p.faults();
  const started = p.start('f001-clean', [], faults);
  assert.equal(started.configuration.status, 'recorded');
  const log = faults.log();
  assert.ok(log.some(entry => entry.args?.[1] === 'add'), 'a validation worktree was created');
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && !entry.failed), 'it was removed by git');
  assert.ok(!log.some(entry => entry.args?.[1] === 'prune'), 'no prune');
  assert.deepEqual(p.leakedTemporaries(), [], 'the temporary parent directory is gone');
  assert.equal(p.worktreeCount(), 1, 'git worktree list shows only the main worktree');
  assert.deepEqual(p.adminEntries(), [], 'no administrative entry of ours remains');
  assert.ok(!p.gitRaw('worktree', 'list', '--porcelain').includes('kordrun-validate-'));
  assertNoneIn('task directory', p.temporaryPaths(), '', join(p.root, started.taskPath));
});

// ---------------------------------------------------------------------------------------------------------
// F001 repair round 1: link guard, ownership through the listing, no false failure

/** An unrelated registered worktree holding uncommitted work, with a probe of everything that must not change. */
function otherWorktree(p) {
  const path = join(p.dir, 'other-worktree');
  p.git('worktree', 'add', '-q', '-b', 'feature/other-holder', path);
  writeFileSync(join(path, 'uncommitted.txt'), 'precious uncommitted work\n');
  writeFileSync(join(path, 'README.md'), '# edited and not committed\n');
  const admin = join(p.root, '.git/worktrees/other-worktree');
  assert.ok(existsSync(admin), 'git registered the other worktree as other-worktree');
  const state = () => ({
    files: readTree(path),
    status: p.gitRaw('-C', path, 'status', '--porcelain=v1', '-uall'),
    admin: readTree(admin),
    listed: p.gitRaw('worktree', 'list', '--porcelain').split(/\r?\n\r?\n/).filter(block => block.includes('other-worktree'))
  });
  const initial = state();
  assert.match(initial.status, /uncommitted\.txt/);
  assert.match(initial.status, /README\.md/);
  assert.equal(initial.listed.length, 1);
  return { path, admin, state, initial };
}

test('F001 (simulated link swap) a temporary worktree path replaced by a link to another worktree is never removed through git', t => {
  const p = createProject(t);
  const other = otherWorktree(p);
  const probe = tryLink(other.path, join(p.dir, 'link-probe'), 'junction');
  if (!probe.ok) { t.skip(probe.reason); return; }
  const head = p.git('rev-parse', 'HEAD');
  const faults = p.faults({ linkTo: other.path });
  const result = p.startFail('f001-link', [], [], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.fn === 'interfere' && entry.kind === 'link'), 'the temporary worktree path was swapped for a link at the start of cleanup:\n' + JSON.stringify(log));
  // The other worktree is unchanged in every respect git or the file system could change.
  assert.deepEqual(other.state(), other.initial, 'the other worktree, its uncommitted files, its registration and its administrative entry survived');
  for (const call of log.filter(entry => entry.args?.[1] === 'remove')) {
    const target = String(call.args.at(-1));
    assert.ok(!target.includes('kordrun-validate-'), 'no git worktree remove was run on the link: ' + target);
    assert.ok(!target.replaceAll('\\', '/').toLowerCase().endsWith('other-worktree'), 'no git worktree remove was run on the other worktree: ' + target);
  }
  assert.ok(!log.some(entry => entry.args?.[1] === 'prune'), 'no prune');
  // Start stopped before the switch, with nothing written, and says why.
  assert.equal(p.git('rev-parse', 'HEAD'), head);
  assert.equal(p.git('branch', '--show-current'), 'trunk');
  noTaskDirectories(p);
  assert.deepEqual(p.records('work/audit'), []);
  assert.doesNotMatch(result.out, /Startup stopped after switching/, 'nothing was switched');
  assert.match(result.out, /clean ?up|could not (?:remove|clean)|still (?:exists|registered|remains)/i, 'the output names the cleanup failure:\n' + result.out);
  assert.match(result.out, /not our (?:temporary )?(?:worktree )?directory/i, 'the output reports that the path was not our directory:\n' + result.out);
  assert.doesNotMatch(result.out, /git worktree prune/);
  assertWorkingTreeFree(p, [...p.temporaryPaths(), 'kordrun-validate-']);
  // Recovery for a link: the link itself goes first, never its target, and nothing recursive is aimed at it.
  const lines = result.out.split(/\r?\n/);
  const links = [...new Set(result.out.match(/[^\s"']*kordrun-validate-[^\s"'\\/]+[\\/]w(?=["'\s]|$)/g) ?? [])];
  assert.equal(links.length, 1, 'the output names exactly one temporary worktree path <w>:\n' + result.out);
  const [link] = links;
  const linkStep = lines.findIndex(line => line.includes(`rmdir "${link}"`) || line.includes(`rm "${link}"`));
  assert.ok(linkStep >= 0, 'the recovery has a link-only removal step (rmdir without /s, rm without -r) for our <w>:\n' + result.out);
  const removeLines = lines.map((line, index) => ({ line, index })).filter(({ line }) => line.includes('git worktree remove'));
  for (const { line, index } of removeLines) assert.ok(index > linkStep, `the git worktree remove line comes after the link removal step: ${line}\n` + result.out);
  for (const line of lines.filter(entry => entry.includes(link))) {
    assert.doesNotMatch(line, /(?:^|\s)\/s(?=\s|$)/i, 'no rmdir /s targets <w>: ' + line);
    assert.doesNotMatch(line, /\brm\s+-\S*[rR]/, 'no rm -r targets <w>: ' + line);
  }
});

/**
 * Ownership of our administrative entry must come from the listing and the gitdir match when <worktree>/.git cannot be
 * used. `makeDotGit(staleEntryDirectory)` is the simulated damage to <worktree>/.git done at the start of cleanup; every
 * `git worktree remove` is simulated to fail, so the fallback is the only way to clean up.
 */
function listingCase(t, slug, damage, makeDotGit) {
  const p = createProject(t);
  staleWorktree(p);
  const [staleName] = p.adminEntries();
  const staleDir = join(p.root, '.git/worktrees', staleName);
  const staleBefore = readTree(staleDir);
  const before = p.snapshot();
  const faults = p.faults({ failWorktreeRemove: true, dotGit: makeDotGit(staleDir.replaceAll('\\', '/')) });
  const result = p.run(['start', slug, '--prompt-file', p.prompt], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.fn === 'interfere' && entry.kind === damage), `${damage} was applied to the validation worktree:\n` + JSON.stringify(log));
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && entry.failed), 'the targeted removal failed, so ownership decided the fallback');
  assert.ok(!log.some(entry => entry.args?.[1] === 'prune'), 'no repository-wide prune was run');
  // Nothing outside our own entry is deleted, and the unrelated entry is never named.
  assert.ok(existsSync(staleDir), 'the unrelated administrative entry still exists');
  assert.deepEqual(readTree(staleDir), staleBefore, 'the unrelated registration metadata is byte-unchanged');
  assert.match(p.gitRaw('worktree', 'list', '--porcelain'), /stale-worktree[\s\S]*prunable|prunable[\s\S]*stale-worktree/, 'the unrelated worktree is still registered and prunable');
  assert.doesNotMatch(result.out, /stale-worktree/, 'the unrelated entry is never named in the output:\n' + result.out);
  assert.doesNotMatch(result.out, /git worktree prune/);
  assert.deepEqual(p.adminEntries().filter(name => name !== staleName).filter(name => !/^w\d*$/.test(name)), [], 'no other entry appeared or went missing');
  if (result.status === 0) {
    // Cleanup succeeded fully: nothing of ours remains, the start went on normally.
    assert.equal(JSON.parse(result.stdout).configuration.status, 'recorded');
    assert.deepEqual(p.leakedTemporaries(), [], 'our temporary directory is gone');
    assert.deepEqual(p.adminEntries(), [staleName], 'our administrative entry is gone, the unrelated one remains');
    assert.ok(!p.gitRaw('worktree', 'list', '--porcelain').includes('kordrun-validate-'), 'our registration is gone');
  } else {
    // Cleanup could not prove ownership: it fails with only our paths named.
    assertCleanupFailureStopped(p, before, result, { originalFailure: /validated successfully/ });
  }
  return { p, result };
}

test('F001 (simulated) ownership found through the listing when <worktree>/.git is deleted: only our entry can go', t => {
  listingCase(t, 'f001-no-dotgit', 'remove-dot-git', () => ({ remove: true }));
});

test('F001 (simulated) <worktree>/.git rewritten to an unrelated entry: the unrelated entry is neither deleted nor named', t => {
  listingCase(t, 'f001-wrong-dotgit', 'rewrite-dot-git', staleEntry => ({ pointAt: staleEntry }));
});

test('F001 (simulated) a failing ownership check after a clean removal is not a startup failure', t => {
  const p = createProject(t);
  const faults = p.faults({ failCommonDir: true });
  const started = p.start('f001-no-false-failure', [], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.args?.[1] === '--git-common-dir' && entry.failed && entry.simulated), 'the ownership check was made to fail:\n' + JSON.stringify(log));
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && !entry.failed), 'git removed our worktree');
  assert.equal(started.configuration.status, 'recorded');
  assert.deepEqual(p.leakedTemporaries(), [], 'our temporary directory is gone');
  assert.equal(p.worktreeCount(), 1, 'git worktree list shows only the main worktree');
  assert.deepEqual(p.adminEntries(), [], 'no administrative entry of ours remains');
  assertNoneIn('task directory', p.temporaryPaths(), '', join(p.root, started.taskPath));
});

test('F001 (simulated) a failing ownership check still fails the start when the fallback was needed', t => {
  const p = createProject(t);
  staleWorktree(p);
  const [staleName] = p.adminEntries();
  const staleDir = join(p.root, '.git/worktrees', staleName);
  const staleBefore = readTree(staleDir);
  const before = p.snapshot();
  const faults = p.faults({ failCommonDir: true, failWorktreeRemove: true });
  const result = p.startFail('f001-ownership-needed', [], [], faults);
  const log = faults.log();
  assert.ok(log.some(entry => entry.args?.[1] === '--git-common-dir' && entry.failed && entry.simulated), 'the ownership check was made to fail');
  assert.ok(log.some(entry => entry.args?.[1] === 'remove' && entry.failed), 'the targeted removal failed');
  assert.ok(existsSync(staleDir), 'the unrelated administrative entry still exists');
  assert.deepEqual(readTree(staleDir), staleBefore, 'the unrelated registration metadata is byte-unchanged');
  assert.ok(!log.some(entry => entry.args?.[1] === 'prune'), 'no repository-wide prune was run');
  assertCleanupFailureStopped(p, before, result, { originalFailure: /validated successfully/ });
  assert.match(result.out, /ownership|git-common-dir|administrative entry/i, 'the output says why our entry could not be removed:\n' + result.out);
  assert.doesNotMatch(result.out, /stale-worktree/, 'the unrelated entry is never named');
});

// Repair R2-6: validateInWorktree keeps the machine-local flag of a failed load, so its headline stays the machine-local one.
const VALIDATE_CHILD = [
  "const [url, root, base, taskPath] = process.argv.slice(1);",
  "const ctx = await import(url);",
  "const result = ctx.validateInWorktree(root, base, taskPath, '{}', []);",
  "const headline = ctx.diagnosticsError('The configuration does not resolve.', result).message.split(String.fromCharCode(10))[0];",
  "process.stdout.write(JSON.stringify({ ok: result.ok, machineLocal: result.machineLocal ?? null, layers: result.diagnostics.map(item => item.layer), headline, text: JSON.stringify(result) }));"
].join('\n');

test('R2-6 validateInWorktree keeps machineLocal on a machine-local failure; the headline is the machine-local one and no value leaks', t => {
  const p = createProject(t);
  const canary = 'relative-audit-canary';
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', VALIDATE_CHILD,
    pathToFileURL(join(REPO, 'tools/workflow/project-context.mjs')).href, realpathSync.native(p.root), p.git('rev-parse', 'HEAD'), 'work/audit/2026-12-06-r2-6'],
  { cwd: p.root, encoding: 'utf8', timeout: 120000, env: { ...p.env, KORDRUN_AUDIT_HOME: canary, DAYFLOW_AUDIT_HOME: canary } });
  assert.equal(child.status, 0, child.stderr);
  const out = JSON.parse(child.stdout);
  assert.equal(out.ok, false);
  assert.equal(out.machineLocal, true);
  assert.ok(out.layers.length > 0 && out.layers.every(layer => layer === 'machine-local'), JSON.stringify(out.layers));
  assert.match(out.headline, /^Machine-local configuration is invalid/);
  assert.ok(!out.text.includes(canary) && !out.headline.includes(canary), 'values are never reported');
  assert.equal(p.worktreeCount(), 1, 'the temporary worktree was removed');
});
