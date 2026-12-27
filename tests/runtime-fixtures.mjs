// Fixtures for the configured startup/resume runtime tests (tests/config-runtime.test.mjs).
// Everything runs in isolated temporary repositories with a bare remote, isolated git configuration and a
// temporary TMPDIR so that leaked temporary worktrees can be detected. Nothing touches the real home
// directory, real services or the network. Like config-fixtures.mjs this module imports nothing from
// tools/workflow, so a missing or broken runtime fails only the test files that need it.
import assert from 'node:assert/strict';
import { appendFileSync, mkdirSync, writeFileSync, readFileSync, readdirSync, existsSync, lstatSync, chmodSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawnSync } from 'node:child_process';
import { REPO, tempDir, isolatedGitEnv, json, treeSnapshot } from './config-fixtures.mjs';

export const RUNTIME = join(REPO, 'tools/workflow/plugin-runtime.mjs');
export const MARKER = '<!-- dayflow-generated-task-record:1 -->';
export const L04 = 'record is outside tasks.root; changing tasks.root with existing records is unsupported in v1';

/** The standard configured project: non-default remote, default branch, prefixes, task root and scratch. */
export const defaultConfig = () => ({
  schema_version: 1,
  project: { id: 'rt-demo', name: 'Runtime demo' },
  repository: { host: 'github', slug: 'owner/rt-demo', default_branch: 'trunk', remote: 'upstream', protected_branches: ['release'] },
  tasks: { root: 'work/audit', scratch_dir: '.scratch', branch_prefixes: { feature: 'feature/', bug: 'fix/' } }
});

// Workflows that don't exercise custom branch policy can inherit the shared
// defaults. Each explicit protected branch or prefix costs a real Git
// check-ref-format on every config load, even for read-only commands.
export function workflowConfig() {
  const config = defaultConfig();
  delete config.repository.protected_branches;
  delete config.tasks.branch_prefixes;
  return config;
}

const isObject = value => value && typeof value === 'object' && !Array.isArray(value);
/** Deep merge for plain objects; a `null` patch value deletes the member, arrays and scalars replace. */
export function mergeConfig(base, patch) {
  const out = structuredClone(base);
  for (const [key, value] of Object.entries(patch ?? {})) {
    if (value === null) delete out[key];
    else if (isObject(value) && isObject(out[key])) out[key] = mergeConfig(out[key], value);
    else out[key] = structuredClone(value);
  }
  return out;
}

/** Relative path to bytes for every regular file below `dir` (empty directories are not listed). */
export function readTree(dir) {
  const out = {};
  const visit = (current, prefix) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name);
      const stat = lstatSync(full);
      if (stat.isDirectory()) visit(full, prefix + name + '/');
      else out[prefix + name] = readFileSync(full);
    }
  };
  if (existsSync(dir)) visit(dir, '');
  return out;
}

export const readText = path => (existsSync(path) ? readFileSync(path, 'utf8') : null);

/**
 * Create an isolated project. Options: `config` (object, serialized and committed on trunk; `null` for an
 * unconfigured project), `remoteName` (default `upstream`), `defaultBranch` (default `trunk`).
 * Write `initialFiles` over the defaults before the first commit and push.
 */
export function createProject(t, { config = defaultConfig(), remoteName = 'upstream', defaultBranch = 'trunk', name = 'project', initialFiles = {} } = {}) {
  const dir = tempDir(t, 'kordrun-runtime-');
  const tmp = join(dir, 'tmp');
  mkdirSync(tmp);
  const env = { ...isolatedGitEnv(dir), DAYFLOW_REQUIRE_OVERRIDES: '1', TMPDIR: tmp, TEMP: tmp, TMP: tmp };
  // Machine-local inputs from the caller's environment (both name families) never reach a fixture; under the guard the
  // machine file is read only when KORDRUN_MACHINE_FILE names it.
  for (const name of ['DAYFLOW_AUDIT_HOME', 'KORDRUN_AUDIT_HOME', 'DAYFLOW_COLLECTOR_HOME', 'KORDRUN_COLLECTOR_HOME',
    'DAYFLOW_CLAUDE_BIN', 'KORDRUN_CLAUDE_EXECUTABLE', 'KORDRUN_MACHINE_FILE']) delete env[name];
  // Runtime overrides of the agent model/effort in the caller's environment would add env.* warnings to dispatch-profile output;
  // the explicit env-warning test injects them itself.
  for (const name of ['CLAUDE_CODE_EFFORT_LEVEL', 'CLAUDE_CODE_SUBAGENT_MODEL', 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE']) delete env[name];
  const remote = join(dir, name + '-remote.git');
  const root = join(dir, name);
  const write = (rel, content) => {
    const target = join(root, ...rel.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
    return target;
  };
  const gitRaw = (cwd, ...args) => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8', env, timeout: 60000 });
    assert.equal(result.status, 0, `git ${args.join(' ')}: ${result.stderr || result.error?.message}`);
    return result.stdout;
  };
  mkdirSync(remote);
  gitRaw(remote, 'init', '-q', '--bare', '--initial-branch=' + defaultBranch);
  mkdirSync(root);
  gitRaw(root, 'init', '-q', '--initial-branch=' + defaultBranch);
  gitRaw(root, 'remote', 'add', remoteName, remote);
  writeFileSync(join(root, 'README.md'), '# Runtime fixture\n');
  writeFileSync(join(root, '.gitignore'), '/.scratch/\n');
  if (config) writeFileSync(join(root, 'kordrun.config.json'), typeof config === 'string' ? config : json(config));
  for (const [rel, content] of Object.entries(initialFiles)) write(rel, content);
  gitRaw(root, 'add', '-A');
  gitRaw(root, 'commit', '-q', '-m', 'Initial');
  gitRaw(root, 'push', '-q', '-u', remoteName, defaultBranch);
  // Both repositories were initialized on this branch. No remote discovery needed.
  gitRaw(root, 'remote', 'set-head', remoteName, defaultBranch);

  const project = {
    dir, root, remote, tmp, env, remoteName, defaultBranch, config,
    prompt: (() => { const file = join(dir, 'prompt.md'); writeFileSync(file, 'Build a small feature.\n'); return file; })(),
    gitRaw: (...args) => gitRaw(root, ...args),
    git: (...args) => gitRaw(root, ...args).trim(),
    gitTry: (...args) => spawnSync('git', args, { cwd: root, encoding: 'utf8', env, timeout: 60000 }),
    write,
    read: rel => readText(join(root, ...rel.split('/'))),
    commitAll(message) { project.git('add', '-A'); project.git('commit', '-q', '-m', message); return project.git('rev-parse', 'HEAD'); },
    /** Write, stage and commit kordrun.config.json on the current branch. */
    commitConfig(next, message = 'Update configuration') {
      project.write('kordrun.config.json', typeof next === 'string' ? next : json(next));
      project.git('add', 'kordrun.config.json');
      project.git('commit', '-q', '-m', message);
      return project.git('rev-parse', 'HEAD');
    },
    removeConfigCommitted(message = 'Remove configuration') {
      project.git('rm', '-q', 'kordrun.config.json');
      project.git('commit', '-q', '-m', message);
    },
    /**
     * Create `branch` from `from`, commit `files` (path to content, `null` deletes) on it, push it to the remote and
     * return to the previous branch. The local branch is deleted unless `keepLocal`.
     */
    remoteBranch(branch, { from = defaultBranch, files = { [branch.replace(/\W+/g, '-') + '.txt']: branch + '\n' }, keepLocal = false } = {}) {
      const previous = project.git('branch', '--show-current');
      project.git('switch', '-q', '-c', branch, from);
      for (const [path, content] of Object.entries(files)) {
        if (content === null) project.git('rm', '-q', path); else project.write(path, content);
      }
      const commit = project.commitAll('Add ' + branch);
      project.git('push', '-q', remoteName, branch);
      project.git('switch', '-q', previous);
      if (!keepLocal) project.git('branch', '-D', branch);
      return commit;
    },
    /** A local branch one commit behind its pushed remote branch. Returns both commits. */
    branchBehind(branch) {
      const previous = project.git('branch', '--show-current');
      const local = project.git('rev-parse', 'HEAD');
      project.git('switch', '-q', '-c', branch, 'HEAD');
      project.write(branch.replace(/\W+/g, '-') + '-ahead.txt', 'ahead\n');
      const remoteCommit = project.commitAll('Remote ahead');
      project.git('push', '-q', remoteName, branch);
      project.git('switch', '-q', previous);
      project.git('branch', '-f', branch, local);
      return { local, remote: remoteCommit };
    },
    installHook(hookName, body) {
      const file = join(root, '.git/hooks', hookName);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, '#!/bin/sh\n' + body + '\n');
      chmodSync(file, 0o755);
      return file;
    },
    run(args, { cwd = root, env: extra = {}, input, runtime = RUNTIME, nodeArgs = [] } = {}) {
      const result = spawnSync(process.execPath, [...nodeArgs, runtime, ...args], { cwd, encoding: 'utf8', timeout: 120000, input, env: { ...env, ...extra } });
      assert.equal(result.error, undefined, String(result.error));
      return { status: result.status, stdout: result.stdout, stderr: result.stderr, out: result.stdout + '\n' + result.stderr };
    },
    ok(args, options) {
      const result = project.run(args, options);
      assert.equal(result.status, 0, `runtime ${args.join(' ')} failed:\n${result.out}`);
      return result;
    },
    json(args, options) { return JSON.parse(project.ok(args, options).stdout); },
    fail(args, patterns = [], options) {
      const result = project.run(args, options);
      assert.notEqual(result.status, 0, `runtime ${args.join(' ')} unexpectedly succeeded:\n${result.out}`);
      for (const pattern of [].concat(patterns)) {
        assert.ok(pattern instanceof RegExp ? pattern.test(result.out) : result.out.includes(pattern), `output lacks ${pattern}:\n${result.out}`);
      }
      return result;
    },
    start(slug, extra = [], options = {}) {
      return project.json(['start', slug, '--prompt-file', options.prompt ?? project.prompt, ...extra], options);
    },
    startFail(slug, patterns, extra = [], options = {}) {
      return project.fail(['start', slug, '--prompt-file', options.prompt ?? project.prompt, ...extra], patterns, options);
    },
    taskJson: taskPath => JSON.parse(readFileSync(join(root, taskPath, 'task.json'), 'utf8')),
    writeTaskJson: (taskPath, value) => writeFileSync(join(root, taskPath, 'task.json'), JSON.stringify(value, null, 2) + '\n'),
    records(taskPath) {
      const folder = join(root, taskPath, 'records');
      if (!existsSync(folder)) return [];
      return readdirSync(folder).filter(name => /^\d{6}\.json$/.test(name)).sort()
        .map(name => JSON.parse(readFileSync(join(folder, name), 'utf8')));
    },
    configRecords: taskPath => project.records(taskPath).filter(record => record.event.type === 'config-resolution'),
    evidence: (taskPath, record) => JSON.parse(readFileSync(join(root, taskPath, record.event.resolution_path), 'utf8')),
    taskFiles: taskPath => readTree(join(root, taskPath)),
    /** Everything a refused command must leave alone. */
    snapshot() {
      return {
        head: project.git('rev-parse', 'HEAD'),
        branch: project.git('branch', '--show-current'),
        refs: project.gitRaw('for-each-ref', '--format=%(refname) %(objectname)'),
        status: project.gitRaw('status', '--porcelain=v1', '-uall'),
        worktrees: project.gitRaw('worktree', 'list', '--porcelain'),
        exclude: readText(join(root, '.git/info/exclude')),
        tree: treeSnapshot(root)
      };
    },
    worktreeCount: () => project.gitRaw('worktree', 'list', '--porcelain').split('\n').filter(line => line.startsWith('worktree ')).length,
    /** Temporary validation directories left in the isolated TMPDIR. */
    leakedTemporaries: () => readdirSync(tmp).filter(name => name.startsWith('kordrun-validate-')),
    /**
     * Test-only fault injection (simulated faults, not real Windows file locks). Writes a preload that the runtime CLI is
     * spawned with (`--import`); it wraps fs.rmSync and child_process.execFileSync/spawnSync, then calls
     * module.syncBuiltinESMExports() so the runtime's named imports see the wrappers. Only the preload reads the two
     * environment variables. Returns run options ({nodeArgs, env}) and `log()`, the observed calls.
     * Faults: rmEbusy (recursive rmSync of a kordrun-validate-* path throws EBUSY), failWorktreeRemove (every
     * `git worktree remove` fails with status 1), failCommonDir (`git rev-parse --git-common-dir` fails with status 1; the
     * runtime only runs it while cleaning up). Worktree git calls and validation-path rmSync calls are always logged.
     * Interference with our temporary worktree directory, done once at the start of cleanup (after the validation file was
     * removed, before any git call of the cleanup): `linkTo` replaces <parent>/w by a junction (a symbolic link where
     * junctions do not exist) to that absolute directory; `dotGit` is `{ remove: true }` (delete <worktree>/.git) or
     * `{ pointAt: <absolute entry directory> }` (rewrite it to `gitdir: <entry>`). Every interference is logged as
     * `{ fn: 'interfere', kind, ... }`, so a test can prove it happened.
     */
    faults({ rmEbusy = false, failWorktreeRemove = false, failCommonDir = false, linkTo = null, dotGit = null } = {}) {
      const file = join(dir, 'fault-preload.mjs');
      const logFile = join(dir, 'fault-log.jsonl');
      writeFileSync(file, FAULT_PRELOAD);
      return {
        nodeArgs: ['--import', pathToFileURL(file).href],
        env: { KORDRUN_TEST_FAULT: JSON.stringify({ rmEbusy, failWorktreeRemove, failCommonDir, linkTo, dotGit }), KORDRUN_TEST_FAULT_LOG: logFile },
        log: () => (existsSync(logFile) ? readFileSync(logFile, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : [])
      };
    },
    /** Administration entries below .git/worktrees (linked worktrees git knows about). */
    adminEntries: () => (existsSync(join(root, '.git/worktrees')) ? readdirSync(join(root, '.git/worktrees')).sort() : []),
    /** The isolated TMPDIR in every spelling a leaked temporary worktree path could take. */
    temporaryPaths() {
      return [...new Set([tmp, realpathSync.native(tmp)].flatMap(value => [value, value.replaceAll('\\', '/')]))];
    },
    /** Absolute strings (both separator forms) that must never reach audit files or command output. */
    absoluteSecrets() {
      const forms = new Set();
      for (const value of [root, dir, tmp, realpathSync.native(root), realpathSync.native(dir), realpathSync.native(tmp)]) { forms.add(value); forms.add(value.replace(/\\/g, '/')); forms.add(value.replace(/\//g, '\\')); }
      return [...forms];
    }
  };
  return project;
}

/** Fail when any of `needles` occurs in `text` or in any file below `dir`. */
export function assertNoneIn(label, needles, text, dir) {
  for (const needle of needles) {
    assert.ok(!text.includes(needle), `${label}: output contains ${needle}`);
    if (!dir) continue;
    for (const [path, bytes] of Object.entries(readTree(dir))) assert.ok(!bytes.includes(needle), `${label}: ${path} contains ${needle}`);
  }
}

/** The preload used by project.faults(); see there. */
const FAULT_PRELOAD = `
import fs, { appendFileSync } from 'node:fs';
import { join } from 'node:path';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
const fault = JSON.parse(process.env.KORDRUN_TEST_FAULT ?? '{}');
const logFile = process.env.KORDRUN_TEST_FAULT_LOG;
const log = entry => { if (logFile) appendFileSync(logFile, JSON.stringify(entry) + '\\n'); };

const realRmSync = fs.rmSync;
let worktreePath = null;
let interfered = false;
// Simulated interference with our temporary worktree, once, at the start of cleanup.
function interfere(reason) {
  if (interfered || !worktreePath || !(fault.linkTo || fault.dotGit)) return;
  interfered = true;
  try {
    if (fault.linkTo) {
      realRmSync(worktreePath, { recursive: true, force: true });
      fs.symlinkSync(fault.linkTo, worktreePath, 'junction');
      log({ fn: 'interfere', kind: 'link', path: worktreePath, target: fault.linkTo, reason });
    } else if (fault.dotGit.remove) {
      realRmSync(join(worktreePath, '.git'), { force: true });
      log({ fn: 'interfere', kind: 'remove-dot-git', path: worktreePath, reason });
    } else {
      // Windows refuses to open the linked worktree's .git file for writing (EPERM), so replace the file instead.
      const file = join(worktreePath, '.git');
      const text = 'gitdir: ' + fault.dotGit.pointAt + '\\n';
      try { realRmSync(file, { force: true }); fs.writeFileSync(file, text); }
      catch {
        try { fs.writeFileSync(file + '.replacement', text); fs.renameSync(file + '.replacement', file); }
        catch { fs.chmodSync(file, 0o666); fs.writeFileSync(file, text); }
      }
      log({ fn: 'interfere', kind: 'rewrite-dot-git', path: worktreePath, target: fault.dotGit.pointAt, reason });
    }
  } catch (error) {
    log({ fn: 'interfere', kind: 'error', message: String(error.message) });
  }
}

fs.rmSync = function rmSync(path, options) {
  const text = String(path);
  const ours = text.includes('kordrun-validate-');
  if (ours && options?.recursive) {
    const faulted = Boolean(fault.rmEbusy);
    log({ fn: 'rmSync', path: text, faulted });
    if (faulted) throw Object.assign(new Error("EBUSY: resource busy or locked, rmdir '" + text + "' (simulated)"), { code: 'EBUSY', errno: -4082, syscall: 'rmdir', path: text });
  }
  const value = realRmSync.apply(this, arguments);
  // Cleanup starts by removing the task file this validation wrote into the worktree.
  if (ours && !options?.recursive && /task\\.json$/.test(text)) interfere('validation file removed');
  return value;
};

const isGit = command => /(?:^|[\\\\/])git(?:\\.exe)?$/i.test(String(command));
for (const name of ['execFileSync', 'spawnSync']) {
  const real = childProcess[name];
  childProcess[name] = function (command, args, ...rest) {
    const list = Array.isArray(args) ? args : [];
    const simulate = (call, text) => {
      log({ fn: name, args: call, failed: true, simulated: true });
      const stderr = 'fatal: simulated ' + text + ' failure\\n';
      if (name === 'spawnSync') return { status: 1, signal: null, stdout: '', stderr, output: [null, '', stderr], pid: 0 };
      throw Object.assign(new Error('Command failed: ' + text + ' (simulated)'), { status: 1, stdout: '', stderr });
    };
    if (isGit(command) && list.includes('--git-common-dir')) {
      interfere('before rev-parse --git-common-dir');
      if (fault.failCommonDir) return simulate(['rev-parse', '--git-common-dir'], 'git rev-parse --git-common-dir');
    }
    const at = isGit(command) ? list.indexOf('worktree') : -1;
    if (at < 0) return real.call(this, command, args, ...rest);
    const call = list.slice(at);
    if (call[1] === 'add') worktreePath = call[call.length - 2];
    if (call[1] === 'remove' || call[1] === 'list') interfere('before worktree ' + call[1]);
    if (call[1] === 'remove' && fault.failWorktreeRemove) return simulate(call, 'git worktree remove');
    try {
      const value = real.call(this, command, args, ...rest);
      log({ fn: name, args: call, failed: name === 'spawnSync' ? value.status !== 0 : false });
      return value;
    } catch (error) {
      log({ fn: name, args: call, failed: true });
      throw error;
    }
  };
}
syncBuiltinESMExports();
`;
