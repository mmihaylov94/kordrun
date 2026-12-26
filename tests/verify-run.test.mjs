// `verify run` (task 2026-12-09-lightweight-default-batched-bookkeeping, plan revision 2, acceptance criteria 15 to 25): the runtime
// selects, executes, times and captures the configured commands of a version 2 task in one call and writes schema 3 evidence that
// `verify check` accepts. The tests run the real runtime CLI in isolated temporary repositories whose configured commands are
// `node fake-check.mjs <id>` (tests/bookkeeping-replay-fixtures.mjs): the commands, the shells and the process handling are real;
// nothing needs Gradle, a device, the network or a real service. The spawned runtime is interrupted, timed out and fed hostile
// arguments for real; only the minute-scale timer is shortened by a test-only --import preload.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { appendFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { delimiter, dirname, isAbsolute, join, relative } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { RUNTIME } from './runtime-fixtures.mjs';
import { processAlive, resolveShell, runLine } from '../tools/workflow/process-runner.mjs';
import { verifyRunMain } from '../tools/workflow/verify-run.mjs';
import { consumerDeps } from '../tools/workflow/plugin-runtime.mjs';
import { bootstrapProject, findAll, parsed, sha256, verificationProject, verificationConfig, decisionsFor } from './verification-fixtures.mjs';
import {
  routeProject, routeConfig, routeProjectFiles, decisionsV2, selectV2, checkV2, copyEvidence, evidenceHash, review, reviewedCase, SHELL, diagnosticCodes
} from './verification-v2-fixtures.mjs';
import {
  FAKE_CHECK, executions, executionIds, control, releaseChecks, installFakeGh, usableShells, onCi, dayflowShapedConfig, DAYFLOW_FILES, dayflowDecisions,
  expandedPassingDevice, expandedPlannedDevice, inTask, taskFile, readTaskJson, scratch
} from './bookkeeping-replay-fixtures.mjs';

const COMMAND_IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
const RULES = ['code', 'checks', 'all', 'documents', 'prose', 'corpus'];

/** The route configuration with every command pointing at the fake check, plus a platform-split `corpus` command that takes extra arguments. */
function runConfig(patch = {}) {
  const base = routeConfig();
  return routeConfig({
    commands: {
      ...Object.fromEntries(COMMAND_IDS.map(id => [id, { argv: ['node', 'fake-check.mjs', id] }])),
      corpus: { description: 'Receives literal arguments', extra_args: true,
        platforms: { windows: { argv: ['node.exe', 'fake-check.mjs', 'corpus'] }, linux: { argv: ['node', 'fake-check.mjs', 'corpus'] } } }
    },
    verification: { rules: [...base.verification.rules, { id: 'corpus', applies_when: 'literal arguments', commands: ['corpus'] }] },
    ...patch
  });
}
const decisions = (applying, patch = {}) => ({
  ...decisionsV2([]),
  rules: RULES.map(id => ({ id, applies: applying.includes(id), reason: applying.includes(id) ? id + ' applies' : id + ' does not apply' })),
  ...patch
});
const MANY = ['checks', 'documents', 'all'];

function fixture(t, { config = runConfig(), slug = 'run', check = FAKE_CHECK } = {}) {
  return routeProject(t, { config, files: { ...routeProjectFiles(), 'fake-check.mjs': check }, slug });
}
/** `verify run`; options: shell, prior, context, annotations, extra (CLI arguments), run (p.run options). */
function runIn(env, applying, { patch = {}, shell = SHELL, prior = null, context = null, annotations = null, extra = [], run, decided } = {}) {
  const file = scratch(env.p, 'decisions.json', decided ?? decisions(applying, patch));
  const args = ['verify', 'run', env.taskPath, '--decisions', file, '--shell', shell];
  if (prior) args.push('--prior', prior);
  if (context) args.push('--context', scratch(env.p, 'context.json', context));
  if (annotations) args.push('--annotations', scratch(env.p, 'annotations.json', annotations));
  return parsed(env.p.run([...args, ...extra], run));
}
const evidenceOf = (env, result) => readTaskJson(env.p, env.taskPath, result.out.evidence_path);
const relOf = (env, result) => inTask(env.taskPath, result.out.evidence_path);
const TOOLS = { tools: { node: '26.0.0' } };
/** Issue #22: every configured call that reaches admission logs one request entry under evidence/requests/. */
const isRequest = name => /(^|\/)evidence\/requests\//.test(name);
const withoutRequests = files => Object.fromEntries(Object.entries(files).filter(([name]) => !isRequest(name)));

// ---------------------------------------------------------------------------------------------------------------
// D028 regression: shell resolution follows symbolic links (Ubuntu's /bin/sh -> dash, /usr/bin/pwsh -> the install directory)

test('verify run: shell resolution accepts an executable reached through a symbolic link (D028 regression)', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-shell-link-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const target = join(dir, 'pwsh-real');
  writeFileSync(target, '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const link = join(dir, 'pwsh');
  try { symlinkSync(target, link, 'file'); } catch (error) {
    // Only an unprivileged Windows account without developer mode cannot create a file symlink; nothing else skips.
    if (error?.code === 'EPERM') { t.skip('creating a symbolic link is not permitted here (EPERM)'); return; }
    throw error;
  }
  assert.ok(lstatSync(link).isSymbolicLink(), 'the fixture is a real symbolic link');
  const resolved = resolveShell('powershell', { platform: 'linux', env: { PATH: dir } });
  assert.equal(resolved.ok, true, JSON.stringify(resolved));
  assert.equal(resolved.executable, link, 'the PATH entry itself is used, not the link target');
  assert.equal(resolved.label, 'pwsh');
  // A dangling link is still not an executable.
  unlinkSync(target);
  assert.equal(resolveShell('powershell', { platform: 'linux', env: { PATH: dir } }).ok, false, 'a dangling link is refused');
});

// F001 F4: the WSL-launcher exclusion also applies to the directory a PATH candidate resolves to.
test('verify run: a bash.exe link in another PATH directory that resolves into System32 or WindowsApps is skipped (F001 F4)', t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'kordrun-shell-skip-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const systemRoot = join(root, 'Windows'), system32 = join(systemRoot, 'System32'), windowsApps = join(root, 'Microsoft', 'WindowsApps'), tools = join(root, 'tools');
  for (const dir of [system32, windowsApps, tools]) mkdirSync(dir, { recursive: true });
  writeFileSync(join(system32, 'bash.exe'), 'wsl launcher');
  writeFileSync(join(windowsApps, 'bash.exe'), 'wsl alias');
  // ProgramFiles points nowhere, so the Git for Windows default location cannot answer instead.
  const env = { PATH: tools, SystemRoot: systemRoot, ProgramFiles: join(root, 'nowhere') };
  // A directory junction (no privilege needed on Windows; a directory link elsewhere) named like an ordinary PATH entry
  // that resolves into System32 is skipped as well.
  const junction = join(root, 'linked-tools');
  symlinkSync(system32, junction, 'junction');
  assert.equal(resolveShell('posix', { platform: 'win32', env: { ...env, PATH: junction } }).ok, false, 'a PATH directory that resolves into System32 is skipped');
  const candidate = join(tools, 'bash.exe');
  try { symlinkSync(join(system32, 'bash.exe'), candidate, 'file'); } catch (error) {
    if (error?.code === 'EPERM') { t.skip('creating a symbolic link is not permitted here (EPERM)'); return; }
    throw error;
  }
  const intoSystem32 = resolveShell('posix', { platform: 'win32', env });
  assert.equal(intoSystem32.ok, false, 'a link into System32 is skipped: ' + JSON.stringify(intoSystem32));
  unlinkSync(candidate);
  symlinkSync(join(windowsApps, 'bash.exe'), candidate, 'file');
  assert.equal(resolveShell('posix', { platform: 'win32', env }).ok, false, 'a link into WindowsApps is skipped');
  // Control: a regular bash.exe in the same PATH directory is still found.
  unlinkSync(candidate);
  writeFileSync(candidate, 'git bash');
  const regular = resolveShell('posix', { platform: 'win32', env });
  assert.equal(regular.ok, true, JSON.stringify(regular));
  assert.equal(regular.executable, candidate);
  assert.equal(regular.label, 'bash.exe');
});

// F001 F6: PATH entries that are not absolute are never searched.
test('verify run: shell lookup skips PATH entries that are not absolute (F001 F6)', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-shell-relative-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(join(dir, 'pwsh'), '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const relativeEntry = relative(process.cwd(), dir);
  if (isAbsolute(relativeEntry)) { t.skip('the temporary directory is on another drive than the working directory'); return; }
  assert.equal(resolveShell('powershell', { platform: 'linux', env: { PATH: relativeEntry } }).ok, false, 'a relative entry that would find pwsh is skipped');
  assert.equal(resolveShell('powershell', { platform: 'linux', env: { PATH: ['.', relativeEntry].join(delimiter) } }).ok, false);
  const absolute = resolveShell('powershell', { platform: 'linux', env: { PATH: ['.', relativeEntry, dir].join(delimiter) } });
  assert.equal(absolute.ok, true, JSON.stringify(absolute));
  assert.equal(absolute.executable, join(dir, 'pwsh'), 'only the absolute entry answers');
});

/**
 * verifyRunMain in this process with the runtime's own deps (consumerDeps) and the fixture's environment, plus `overrides`
 * (fakes for runLine, processAlive, the admission wait bound). The decisions apply MANY.
 */
async function verifyRunInProcess(env, overrides) {
  const { p, taskPath } = env;
  const decisionsFile = scratch(p, 'decisions.json', decisions(MANY));
  const saved = process.env;
  process.env = { ...p.env };
  try {
    return await verifyRunMain([taskPath, '--decisions', decisionsFile, '--shell', SHELL], { ...consumerDeps(p.root, p.root, 'verify'), resolveShell: shell => resolveShell(shell), ...overrides });
  } finally { process.env = saved; }
}
const LOCK = 'evidence/verify-run.lock';
const lockBytes = pid => JSON.stringify({ schema_version: 1, kind: 'kordrun-verify-run-admission-lock', pid, token: pid + '-fixture', acquired_ms: Date.now(), acquired_at: new Date().toISOString() }, null, 2) + '\n';

// F001 F1: the admission lock is recovered from a dead holder and respected while its holder is alive.
test('verify run: an admission lock (and a recovery break file) left by a dead process is recovered and the run proceeds (F001 F1)', t => {
  const env = fixture(t, { slug: 'run-stale-lock' });
  const { p, taskPath } = env;
  const lockFile = taskFile(p, taskPath, LOCK);
  mkdirSync(dirname(lockFile), { recursive: true });
  writeFileSync(lockFile, lockBytes(2147483000));
  // A recoverer that died inside the recovery left its break file behind as well; it is recovered by the same rule.
  writeFileSync(lockFile + '.break', lockBytes(2147483003).replace('kordrun-verify-run-admission-lock', 'kordrun-verify-run-admission-lock-break'));
  const result = runIn(env, MANY);
  assert.equal(result.status, 0, result.raw);
  assert.equal(result.out.status, 'recorded');
  assert.equal(result.out.check.verdict, 'passed');
  assert.ok(executions(p.root).length > 0, 'the commands ran');
  const left = readdirSync(dirname(lockFile)).filter(name => name.startsWith('verify-run.lock'));
  assert.deepEqual(left, [], 'neither the stale lock, its break file nor a set-aside copy remains, and the run released its own lock');
});

test('verify run: a live admission holder makes another call wait a bounded time, then refuse run-in-progress and write nothing (F001 F1)', async t => {
  const env = fixture(t, { slug: 'run-live-lock' });
  const { p, taskPath } = env;
  const lockFile = taskFile(p, taskPath, LOCK);
  mkdirSync(dirname(lockFile), { recursive: true });
  // The holder is this test process: alive for the whole call. The call under test uses another PID.
  writeFileSync(lockFile, lockBytes(process.pid));
  const filesBefore = p.taskFiles(taskPath);
  const calls = [];
  const startedMs = Date.now();
  const result = await verifyRunInProcess(env, {
    pid: 2147483002, admissionWaitMs: 400, admissionPollMs: 50,
    runLine: async () => { calls.push('runLine'); throw new Error('nothing may run'); },
  });
  assert.equal(result.exitCode, 3, JSON.stringify(result.output));
  assert.equal(result.output.code, 'run-in-progress');
  assert.equal(result.output.details.admission, true);
  assert.equal(result.output.details.holder_pid, process.pid);
  assert.ok(result.output.details.waited_ms >= 400 && Date.now() - startedMs < 30000, 'it waited the injected bound, not 60 s: ' + JSON.stringify(result.output.details));
  assert.deepEqual(calls, [], 'nothing ran');
  assert.equal(executions(p.root).length, 0);
  const filesAfter = p.taskFiles(taskPath);
  // Issue #22: the refusal is logged as one request entry (evidence/requests/); nothing else is written or removed.
  const logged = Object.keys(filesAfter).filter(isRequest);
  assert.equal(logged.length, 1, 'one request entry: ' + logged.join(', '));
  const entry = JSON.parse(filesAfter[logged[0]].toString('utf8'));
  assert.deepEqual([entry.request_type, entry.status, entry.code, entry.exit_code], ['run', 'refused', 'run-in-progress', 3]);
  assert.deepEqual(Object.keys(filesAfter).filter(name => !logged.includes(name)).sort(), Object.keys(filesBefore).sort(), 'nothing else was written or removed');
  assert.ok(filesAfter[LOCK].equals(filesBefore[LOCK]), 'the live holder\'s lock is untouched');
});

// F002: an owner that died after its last command, while publishing, is recovered by the resume path.
test('verify run: a run whose owner died while publishing is resumed, executes nothing and is published (F002)', t => {
  const env = fixture(t, { slug: 'run-publish-died' });
  const { p, taskPath } = env;
  const first = runIn(env, MANY);
  assert.equal(first.status, 0, first.raw);
  const executed = executions(p.root).length;
  // Rewind to the moment before publication: every result is on disk, the evidence is not, and state.json still holds the
  // publishing claim of a runner that has ended.
  const evidencePath = inTask(taskPath, first.out.evidence_path);
  const runDir = evidencePath.replace(/-verification\.json$/, '-run');
  unlinkSync(taskFile(p, taskPath, evidencePath));
  const statePath = taskFile(p, taskPath, runDir + '/state.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  state.active = { runner_pid: 2147483004, child_pid: null, command_id: null, sequence: null, started_at: new Date().toISOString(), phase: 'publishing' };
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');

  const retried = runIn(env, MANY);
  assert.equal(retried.status, 0, retried.raw);
  assert.equal(retried.out.status, 'resumed');
  assert.equal(retried.out.evidence_path, first.out.evidence_path, 'the same run is published under its own number');
  assert.equal(retried.out.check.verdict, 'passed');
  assert.equal(executions(p.root).length, executed, 'nothing executed again');
  assert.equal(evidenceOf(env, retried).execution.resumed, true);
  assert.equal(JSON.parse(readFileSync(statePath, 'utf8')).active, null, 'the claim is cleared after publication');
});

// F002 m2: a briefly busy lock file at publication (Windows EPERM) is polled, not reported as the owner's failure.
test('verify run: an EPERM from the lock file at publication is retried and the owner publishes (F002 m2)', async t => {
  const env = fixture(t, { slug: 'run-publish-eperm' });
  const { p, taskPath } = env;
  const base = consumerDeps(p.root, p.root, 'verify');
  const lockCalls = [];
  const result = await verifyRunInProcess(env, {
    runLine, platform: 'win32',
    createTaskFile: (path, rel, data) => {
      if (rel === LOCK) {
        lockCalls.push(rel);
        // Call 1 is admission; call 2 is the first publication attempt, which fails once as a busy Windows file would.
        if (lockCalls.length === 2) throw eperm();
      }
      return base.createTaskFile(path, rel, data);
    },
  });
  assert.equal(result.exitCode, 0, JSON.stringify(result.output));
  assert.equal(result.output.status, 'recorded');
  assert.equal(result.output.check.verdict, 'passed');
  assert.equal(lockCalls.length, 3, 'admission, the failed publication attempt, the successful retry');
  assert.ok(existsSync(taskFile(p, taskPath, inTask(taskPath, result.output.evidence_path))), 'the evidence is published');
  assert.ok(!existsSync(taskFile(p, taskPath, LOCK)), 'the lock is released');
});
const eperm = () => Object.assign(new Error('EPERM: operation not permitted, open (injected)'), { code: 'EPERM' });

// F002 repair 2: the publication poll is bounded; a persistent busy error fails the owner, and a retry recovers.
test('verify run: a persistent EPERM at publication fails after the bound and a retry resumes and publishes without executing (F002)', async t => {
  const env = fixture(t, { slug: 'run-publish-stuck' });
  const { p, taskPath } = env;
  const base = consumerDeps(p.root, p.root, 'verify');
  let lockCalls = 0;
  const startedMs = Date.now();
  await assert.rejects(verifyRunInProcess(env, {
    runLine, platform: 'win32', publishBusyLimitMs: 300, admissionPollMs: 50,
    // Admission (call 1) works; every publication attempt fails as a file stuck busy would.
    createTaskFile: (path, rel, data) => {
      if (rel === LOCK && ++lockCalls > 1) throw eperm();
      return base.createTaskFile(path, rel, data);
    },
  }), error => error?.code === 'EPERM');
  assert.ok(lockCalls > 2 && Date.now() - startedMs < 60000, 'it polled for the injected bound, then gave up: ' + lockCalls + ' attempts');
  const executed = executions(p.root).length;
  assert.ok(executed > 0, 'the commands ran');
  const evidenceDirectory = taskFile(p, taskPath, 'evidence');
  assert.deepEqual(readdirSync(evidenceDirectory).filter(name => name.endsWith('-verification.json')), [], 'no evidence was published');
  const runDir = readdirSync(evidenceDirectory).find(name => /^[0-9]{3,6}-run$/.test(name));
  const statePath = taskFile(p, taskPath, 'evidence/' + runDir + '/state.json');
  const state = JSON.parse(readFileSync(statePath, 'utf8'));
  assert.equal(state.active?.phase, 'publishing', 'the claim stays with the owner');
  assert.equal(state.active?.runner_pid, process.pid);
  // The owner has exited: its PID is dead. A retry resumes the run, executes nothing and publishes.
  state.active.runner_pid = 2147483005;
  writeFileSync(statePath, JSON.stringify(state, null, 2) + '\n');
  const retried = runIn(env, MANY);
  assert.equal(retried.status, 0, retried.raw);
  assert.equal(retried.out.status, 'resumed');
  assert.equal(retried.out.check.verdict, 'passed');
  assert.equal(executions(p.root).length, executed, 'nothing executed again');
});

test('verify run: an EPERM from the lock file at admission fails at once, before any command runs (F002)', async t => {
  const env = fixture(t, { slug: 'run-admission-eperm' });
  const { p } = env;
  let lockCalls = 0;
  await assert.rejects(verifyRunInProcess(env, {
    runLine, platform: 'win32',
    createTaskFile: () => { lockCalls += 1; throw eperm(); },
  }), error => error?.code === 'EPERM');
  assert.equal(lockCalls, 1, 'admission does not poll on EPERM');
  assert.equal(executions(p.root).length, 0, 'nothing ran');
});

// F001 F3: a command whose status is unknown (the Windows process listing failed) blocks verify run.
test('verify run: an unfinished run whose command status is unknown refuses with run-status-unknown and runs nothing (F001 F3)', async t => {
  const env = fixture(t, { slug: 'run-unknown' });
  const { p, taskPath } = env;
  const stateFile = taskFile(p, taskPath, 'evidence/001-run/state.json');
  mkdirSync(dirname(stateFile), { recursive: true });
  writeFileSync(stateFile, JSON.stringify({ schema_version: 1, kind: 'kordrun-verification-run-state', identity: {}, started_at: '2026-12-09T10:00:00.000Z', abandoned: [],
    active: { runner_pid: 2147483000, child_pid: 2147483001, command_id: 'build', sequence: 1, started_at: '2026-12-09T10:00:01.000Z' } }, null, 2) + '\n');
  const filesBefore = p.taskFiles(taskPath);
  const calls = [];
  const result = await verifyRunInProcess(env, {
    runLine: async () => { calls.push('runLine'); throw new Error('nothing may run'); },
    processAlive: (pid, options) => { calls.push([pid, Boolean(options?.tree)]); return options?.tree ? 'unknown' : false; },
  });
  assert.equal(result.exitCode, 3, JSON.stringify(result.output));
  assert.equal(result.output.kind, 'kordrun-precondition');
  assert.equal(result.output.code, 'run-status-unknown');
  assert.deepEqual(result.output.details, { run_dir: 'evidence/001-run', command_id: 'build', runner_alive: false, command_status: 'unknown' });
  assert.ok(!calls.includes('runLine'), 'nothing ran');
  assert.deepEqual(calls, [[2147483000, false], [2147483001, true]], 'the runner and the command tree were both checked');
  assert.equal(executions(p.root).length, 0);
  const filesAfter = p.taskFiles(taskPath);
  assert.equal(Object.keys(filesAfter).filter(isRequest).length, 1, 'the refusal is logged as one request entry');
  assert.deepEqual(Object.keys(withoutRequests(filesAfter)).sort(), Object.keys(filesBefore).sort(), 'nothing else was written');
});

// ---------------------------------------------------------------------------------------------------------------
// Criteria 15 and 16: the same selection as `verify select`, only `run` entries execute, schema 3 evidence passes `verify check`

test('verify run: the selection, route and run lines equal verify select; only run entries execute, one after another, stdin closed (criterion 15)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const selected = selectV2(p, taskPath, decisions(MANY));
  assert.equal(selected.status, 0, selected.raw);
  const ids = selected.out.run.map(item => item.command_id);
  assert.ok(ids.length >= 3, 'the fixture needs several commands: ' + ids.join());
  control(p.root, 'stdin', ids[0]);
  const result = runIn(env, MANY, { run: { input: 'SECRET-STDIN-TEXT\n' } });
  assert.equal(result.status, 0, result.raw);
  assert.equal(result.out.kind, 'kordrun-verification-run');
  assert.equal(result.out.configured, true);
  assert.equal(result.out.status, 'recorded');
  assert.deepEqual(executionIds(p.root), ids, 'exactly the run lines of verify select executed, in its sequence order');
  assert.equal(readFileSync(join(p.root, '.scratch/exec', `stdin-${ids[0]}.txt`), 'utf8'), '', 'the command could read nothing from the runtime\'s standard input');
  for (const id of ids) assert.equal(result.out.commands.find(item => item.command_id === id)?.outcome, 'passed', id);

  const evidence = evidenceOf(env, result);
  assert.deepEqual(evidence.route, selected.out.route, 'the route is the one verify select printed');
  assert.deepEqual(evidence.selection, selected.out.selection);
  assert.deepEqual(evidence.results.map(item => item.command_id), ids);
  assert.deepEqual(evidence.execution.commands.map(item => item.command_id), ids);
  // Sequential: each command starts after the previous one finished.
  const times = evidence.execution.commands;
  times.forEach((entry, index) => {
    assert.ok(Date.parse(entry.started_at) <= Date.parse(entry.finished_at), 'a command finishes after it starts');
    if (index > 0) assert.ok(Date.parse(times[index - 1].finished_at) <= Date.parse(entry.started_at), 'commands never overlap');
  });
  assert.equal(result.out.check.verdict, 'passed');
});

test('verify run: the evidence is schema 3, every captured file matches its hash and verify check accepts it (criterion 16)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  control(p.root, 'print', ids[0], 'hello from the check\n');
  const result = runIn(env, MANY);
  assert.equal(result.status, 0, result.raw);
  const rel = relOf(env, result);
  assert.equal(result.out.evidence_sha256, evidenceHash(p, taskPath, rel));
  const evidence = evidenceOf(env, result);
  assert.equal(evidence.schema_version, 3);
  assert.equal(evidence.execution.runner, 'kordrun-verify-run');
  assert.equal(evidence.execution.resumed, false);
  assert.match(evidence.execution.shell_executable, SHELL === 'powershell' ? /^(pwsh|powershell)(\.exe)?$/i : /^(sh|bash)(\.exe)?$/i, 'a name, never a path');
  evidence.execution.commands.forEach((entry, index) => {
    assert.equal(entry.sequence, index + 1);
    assert.equal(entry.exit_status, 0);
    assert.equal(entry.timed_out, false);
    assert.ok(Number.isInteger(entry.duration_ms) && entry.duration_ms >= 0);
    for (const stream of ['stdout', 'stderr']) {
      const file = readFileSync(taskFile(p, taskPath, entry[stream].path));
      // The committed hash is the portable one (CRLF read as LF), as for every other evidence file.
      assert.equal(sha256(file.toString('utf8').replaceAll('\r\n', '\n')), entry[stream].sha256, `${entry.command_id} ${stream}: the committed file matches its hash`);
      if (!entry[stream].truncated) assert.equal(entry[stream].bytes, file.length);
    }
  });
  const first = evidence.execution.commands[0];
  assert.equal(readFileSync(taskFile(p, taskPath, first.stdout.path), 'utf8'), 'hello from the check\n');
  assert.equal(first.stdout.raw_sha256, sha256('hello from the check\n'), 'the hash of the raw bytes is kept');
  assert.equal(evidence.results[0].outcome, 'passed');
  const checked = checkV2(p, taskPath, rel);
  assert.equal(checked.status, 0, checked.raw);
  assert.equal(checked.out.verdict, 'passed');
  assert.deepEqual(checked.out.route_summary, result.out.check.route_summary);
  assert.equal(readTaskJson(p, taskPath, evidence.content.manifest_path).fingerprint, evidence.content.fingerprint);
});

test('verify run: reused and covered commands never execute (criterion 15)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const first = runIn(env, ['code']);
  assert.equal(first.status, 0, first.raw);
  assert.deepEqual(executionIds(p.root).sort(), ['assemble', 'build'], '`build` covers `unit` and `lint-check`: only two commands ran');
  assert.deepEqual(first.out.check.route_summary, { run: 2, covered: 2, reused_automatic: 0, reused_reviewed: 0 });
  // A documentation-only change since: both run commands are reused on review, nothing executes.
  writeFileSync(join(p.root, 'docs/notes/a.md'), 'a, reworded\n');
  const second = runIn(env, ['code'], { prior: relOf(env, first), patch: { reuse_reviews: [review('build'), review('assemble')] } });
  assert.equal(second.status, 0, second.raw);
  assert.equal(second.out.status, 'recorded');
  assert.equal(executions(p.root).length, 2, 'no new execution');
  assert.deepEqual(second.out.check.route_summary, { run: 0, covered: 2, reused_automatic: 0, reused_reviewed: 2 });
  assert.deepEqual(evidenceOf(env, second).execution.commands, [], 'nothing ran, nothing is claimed');
  assert.equal(checkV2(p, taskPath, relOf(env, second)).status, 0);
});

test('verify run: tampered output, misaligned results and timings, absolute paths and leaks in the execution are refused (criterion 16)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const result = runIn(env, MANY);
  assert.equal(result.status, 0, result.raw);
  const rel = relOf(env, result);
  const original = evidenceOf(env, result);
  const base = original.execution.commands;
  const variant = (name, edit) => {
    const to = `evidence/9${String(variant.n = (variant.n ?? 0) + 1).padStart(2, '0')}-${name}.json`;
    copyEvidence(p, taskPath, rel, to, edit);
    return checkV2(p, taskPath, to);
  };
  // Every variant differs from the valid evidence above by exactly one edit, so the refusal is attributable to that edit.
  const refused = (name, edit) => {
    const checked = variant(name, edit);
    assert.equal(checked.status, 2, `${name}: ${checked.raw}`);
    assert.equal(checked.out.kind, 'kordrun-diagnostics');
    assert.ok(checked.out.diagnostics.length > 0, name);
  };
  refused('exit-mismatch', evidence => { evidence.results[0].exit_status = 1; evidence.results[0].outcome = 'failed'; });
  refused('result-dropped', evidence => { evidence.results.pop(); });
  refused('sequence-swapped', evidence => { [evidence.execution.commands[0].sequence, evidence.execution.commands[1].sequence] = [2, 1]; });
  refused('timing-unordered', evidence => { evidence.execution.commands[1].started_at = new Date(Date.parse(base[0].started_at) - 86400000).toISOString(); });
  refused('finish-before-start', evidence => { evidence.execution.commands[0].finished_at = new Date(Date.parse(base[0].started_at) - 1000).toISOString(); });
  refused('absolute-output-path', evidence => { evidence.execution.commands[0].stdout.path = process.platform === 'win32' ? 'C:/Windows/win.ini' : '/etc/hostname'; });
  refused('parent-output-path', evidence => { evidence.execution.commands[0].stdout.path = '../../README.md'; });
  refused('root-in-execution', evidence => { evidence.execution.shell_executable = p.root; });
  refused('hash-forged', evidence => { evidence.execution.commands[0].stdout.sha256 = 'f'.repeat(64); });
  refused('unknown-execution-field', evidence => { evidence.execution.extra = true; });
  refused('execution-removed', evidence => { delete evidence.execution; });
  const asVersion2 = variant('v2-with-execution', evidence => { evidence.schema_version = 2; });
  assert.equal(asVersion2.status, 2, 'version 2 evidence has exactly the version 2 fields');

  // A captured file changed after the fact: the very same evidence is refused, and accepted again once restored.
  const file = taskFile(p, taskPath, base[0].stdout.path);
  const bytes = readFileSync(file);
  appendFileSync(file, 'tampered\n');
  const tampered = checkV2(p, taskPath, rel);
  assert.equal(tampered.status, 2, tampered.raw);
  writeFileSync(file, bytes);
  assert.equal(checkV2(p, taskPath, rel).status, 0, 'the untouched evidence is still valid');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 17: the two-step device flow on the Dayflow-shaped fixture

test('verify run: two-step device flow, commands first, then the device section with zero executions (criterion 17)', t => {
  const env = routeProject(t, { config: dayflowShapedConfig(), files: DAYFLOW_FILES, slug: 'dayflow-device', defaultBranch: 'main' });
  const { p, taskPath } = env;
  const baseline = { device: { scope: 'none', reason_codes: ['no-device-impact'], reason: 'Host tests only for the first round.', policy_note: null, cases: [], reused_cases: [], runs: [],
    baseline_review: { reviewer: 'Fixture Reviewer', rationale: 'There is no earlier evidence and the change cannot affect a device.' } } };
  const first = runIn(env, null, { decided: dayflowDecisions(), annotations: baseline, context: TOOLS });
  assert.equal(first.status, 0, first.raw);
  assert.equal(first.out.check.device_status, 'not-applicable');
  const executed = executions(p.root).length;
  assert.deepEqual(executionIds(p.root).sort(), ['android-assemble-debug', 'android-build']);

  // The change touches a shared path and code: step 1 executes the commands and records the planned device cases; the device is not done.
  writeFileSync(join(p.root, 'apps/mobile/shared/Core.kt'), 'object Core { val changed = true }\n');
  writeFileSync(join(p.root, 'apps/mobile/src/Feature.kt'), 'class Feature { val changed = true }\n');
  const step1 = runIn(env, null, { decided: dayflowDecisions(), prior: relOf(env, first), annotations: { device: expandedPlannedDevice() }, context: TOOLS });
  assert.equal(step1.out.status, 'recorded');
  assert.notEqual(step1.out.check.device_status, 'passed');
  assert.equal(step1.out.check.device_status, 'incomplete');
  assert.equal(step1.status, 1, 'incomplete device acceptance is not a pass');
  assert.equal(executions(p.root).length, executed + 2, 'step 1 ran the two content-affected commands');
  const evidence1 = evidenceOf(env, step1);
  assert.equal(evidence1.execution.commands.length, 2);

  // The device runs happen on step 1's content fingerprint; step 2 adds them with the annotations file and runs nothing.
  const before = executions(p.root).length;
  const step2 = runIn(env, null, { decided: dayflowDecisions(), prior: relOf(env, step1), annotations: { device: expandedPassingDevice(evidence1.content.fingerprint) }, context: TOOLS });
  assert.equal(step2.status, 0, step2.raw);
  assert.equal(step2.out.check.device_status, 'passed');
  assert.equal(step2.out.check.verdict, 'passed');
  assert.equal(executions(p.root).length, before, 'zero executions: every command was reused from the same snapshot');
  const evidence2 = evidenceOf(env, step2);
  assert.deepEqual(evidence2.execution.commands, []);
  assert.equal(evidence2.content.fingerprint, evidence1.content.fingerprint);
  assert.equal(evidence2.prior.path, relOf(env, step1));
  assert.equal(checkV2(p, taskPath, relOf(env, step2)).out.device_status, 'passed');

  // Device reuse from a schema 3 source: a documentation-only change keeps every command reused; one acceptance case is reused on review
  // from step 2's schema 3 evidence and one new case ran on this snapshot's fingerprint.
  writeFileSync(join(p.root, 'docs/NOTES.md'), '# Notes, reworded\n');
  const fingerprint = p.json(['fingerprint', '--manifest']).fingerprint;
  const reuse = expandedPassingDevice(fingerprint);
  const device = { ...reuse, scope: 'targeted', reason_codes: ['covers-changed-behavior'], reason: 'One new case; the rest is reused from the earlier build.', policy_note: null,
    cases: [{ id: 'new-gesture', purpose: 'changed-behavior' }], reused_cases: [reviewedCase('acceptance-01', relOf(env, step2))],
    runs: [{ ...reuse.runs[0], results: [{ ...reuse.runs[0].results[0], case_id: 'new-gesture' }] }] };
  const step3 = runIn(env, null, { decided: dayflowDecisions(), prior: relOf(env, step2), annotations: { device }, context: TOOLS });
  assert.equal(step3.status, 0, step3.raw);
  assert.equal(step3.out.check.device_status, 'passed');
  assert.equal(executions(p.root).length, before, 'still no new execution');
  assert.equal(evidenceOf(env, step3).schema_version, 3);
});

test('verify run: an annotations file may hold only review_only_results, manual, additional_checks and device (plan 2.3)', t => {
  const env = routeProject(t, { config: dayflowShapedConfig(), files: DAYFLOW_FILES, slug: 'annotations', defaultBranch: 'main' });
  const unknown = runIn(env, null, { decided: dayflowDecisions(), annotations: { device: null, results: [] }, context: TOOLS });
  assert.equal(unknown.status, 2, unknown.raw);
  assert.equal(executions(env.p.root).length, 0, 'invalid input runs nothing');
  const leak = runIn(env, null, { decided: dayflowDecisions(), annotations: { additional_checks: [{ note: env.p.root }] }, context: TOOLS });
  assert.notEqual(leak.status, 0, 'the repository root in an annotation is refused');
  assert.equal(executions(env.p.root).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 18: interruption and retry

// The shared execution log precedes the block. Signal from inside the check instead,
// distinguishing an explicit release from the same 30-second safety timeout.
const interruptCheck = FAKE_CHECK + `
if (control('interrupt') !== null) {
  const deadline = Date.now() + 30000;
  writeFileSync(dir + '/held-' + process.pid, '');
  let outcome = 'expired-';
  while (Date.now() < deadline) {
    if (existsSync(dir + '/release')) { outcome = 'released-'; break; }
    await new Promise(resolve => setTimeout(resolve, 50));
  }
  process.once('exit', () => writeFileSync(dir + '/' + outcome + process.pid, ''));
}
`;

/** Kill the real runtime while its check is blocked. Always release the orphan, even on a failed assertion. */
async function interrupt(env, applying, blockId, whileHeld) {
  const { p, taskPath } = env;
  const block = control(p.root, 'interrupt', blockId);
  const dir = dirname(block);
  const file = scratch(p, 'decisions.json', decisions(applying));
  const child = spawn(process.execPath, [RUNTIME, 'verify', 'run', taskPath, '--decisions', file, '--shell', SHELL], { cwd: p.root, env: p.env, stdio: ['ignore', 'ignore', 'ignore'] });
  const deadline = Date.now() + 60000;
  let pid, shell;
  const released = () => existsSync(join(dir, 'released-' + pid));
  const assertHeld = () => assert.ok(processAlive(pid) && !released() && !existsSync(join(dir, 'expired-' + pid)), blockId + ' must still be held');
  try {
    while (!pid) {
      assert.ok(Date.now() < deadline && child.exitCode === null && child.signalCode === null, 'the runtime did not reach ' + blockId);
      pid = Number(readdirSync(dir).find(name => /^held-\d+$/.test(name))?.slice(5));
      if (!pid) await delay(50);
    }
    const active = readTaskJson(p, taskPath, 'evidence/001-run/state.json').active;
    assert.equal(active.command_id, blockId);
    shell = active.child_pid;
    assert.ok(Number.isSafeInteger(shell) && shell > 0, 'the runtime recorded the active shell');
    assert.ok(child.kill('SIGKILL'), 'the runtime was still running when interrupted');
    await once(child, 'exit');
    assertHeld();
    if (whileHeld) {
      whileHeld();
      assertHeld();
    }
  } finally {
    releaseChecks(p.root);
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    // Let the shell unwind within the old sleep budget. The host may defer
    // reaping orphan PIDs, so the check's own exit marker confirms completion.
    const end = Date.now() + 600;
    while (pid && Date.now() < end && (!released() || processAlive(pid) || processAlive(shell))) await delay(Math.min(10, end - Date.now()));
    unlinkSync(block);
  }
  assert.ok(released(), blockId + ' did not exit on release');
}
const listTree = directory => (existsSync(directory) ? readdirSync(directory, { recursive: true }).map(String).sort() : []);

test('verify run: an interrupted run keeps its completed commands and a retry executes only the remaining ones (criterion 18)', async t => {
  const env = fixture(t, { check: interruptCheck });
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  const n = ids.length;
  assert.ok(n >= 3);
  await interrupt(env, MANY, ids[1], () => {
    assert.deepEqual(executionIds(p.root), ids.slice(0, 2), 'the first command finished, the second started and was cut off');
    const evidenceDirectory = join(p.root, ...taskPath.split('/'), 'evidence');
    assert.ok(!listTree(evidenceDirectory).some(name => /verification\.json$/.test(name)), 'no evidence was written for the interrupted run');
    const kept = listTree(evidenceDirectory).filter(name => name.endsWith(`-${ids[0]}.json`));
    assert.equal(kept.length, 1, 'the completed command\'s result file is kept');

    // Repair M1: while the orphaned command of the cut-off run is still alive, a retry runs nothing and changes nothing.
    const filesBefore = withoutRequests(p.taskFiles(taskPath));
    const refused = runIn(env, MANY);
    assert.equal(refused.status, 3, refused.raw);
    assert.equal(refused.out.kind, 'kordrun-precondition');
    assert.equal(refused.out.code, 'run-in-progress', refused.raw);
    assert.deepEqual(executionIds(p.root), ids.slice(0, 2), 'the refused retry executed nothing');
    const filesAfter = withoutRequests(p.taskFiles(taskPath));
    assert.deepEqual(Object.keys(filesAfter).sort(), Object.keys(withoutRequests(filesBefore)).sort(), 'the refused retry wrote no file except its request entry');
    for (const [name, bytes] of Object.entries(filesBefore)) assert.ok(bytes.equals(filesAfter[name]), name + ' is unchanged');
  });

  // Once the orphan has ended the retry resumes the same run.
  const retried = runIn(env, MANY);
  assert.equal(retried.status, 0, retried.raw);
  assert.equal(retried.out.status, 'resumed');
  assert.deepEqual(retried.out.abandoned_runs, []);
  assert.deepEqual(executionIds(p.root), [...ids.slice(0, 2), ...ids.slice(1)], 'the retry ran the n-k remaining commands and not the finished one again');
  assert.equal(executionIds(p.root).length - 2, n - 1);
  const evidence = evidenceOf(env, retried);
  assert.equal(evidence.execution.resumed, true);
  assert.deepEqual(evidence.execution.commands.map(item => item.command_id), ids, 'the evidence lists every command, including the one finished before the interruption');
  assert.equal(checkV2(p, taskPath, relOf(env, retried)).status, 0);
});

test('verify run: a retry with other inputs leaves the partial run untouched, lists it as abandoned and starts a new run (criterion 18)', async t => {
  const env = fixture(t, { check: interruptCheck });
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  await interrupt(env, MANY, ids[1]);
  const partial = Object.fromEntries(Object.entries(p.taskFiles(taskPath)).filter(([name]) => name.startsWith('evidence/')));
  assert.ok(Object.keys(partial).length > 0);
  // Other inputs: another execution context. (Issue #22: a changed reason alone is not another input. The request key ignores
  // reason text, so a reworded retry of the same request resumes this run, joins or is already verified instead.)
  const retried = runIn(env, MANY, { context: { tools: { node: '26.0.1' } } });
  assert.equal(retried.status, 0, retried.raw);
  assert.equal(retried.out.status, 'recorded', 'a new run, not a resumed one');
  assert.equal(retried.out.abandoned_runs.length, 1);
  assert.equal(executionIds(p.root).length, 2 + ids.length, 'every command ran again in the new run');
  const after = p.taskFiles(taskPath);
  for (const [name, bytes] of Object.entries(partial)) assert.ok(after[name]?.equals(bytes), `${name} was not touched`);
  assert.notEqual(inTask(taskPath, retried.out.evidence_path).split('-')[0], Object.keys(partial)[0].split('-')[0], 'a new number was allocated');

  // Repair m5: abandoned_runs lists only the runs this call abandoned; the earlier one stays on disk and is not listed again.
  const next = runIn(env, MANY, { context: { tools: { node: '26.0.2' } } });
  assert.equal(next.status, 0, next.raw);
  assert.equal(next.out.status, 'recorded');
  assert.deepEqual(next.out.abandoned_runs, [], 'the run abandoned by an earlier call is not relisted');
  const final = p.taskFiles(taskPath);
  for (const [name, bytes] of Object.entries(partial)) assert.ok(final[name]?.equals(bytes), `${name} is still on disk, untouched`);
});

// Repair round 2 (R1): an abandoned run is never checked again, so a recorded process ID that was reused by an unrelated live process cannot
// block every later run.
test('verify run: an abandoned run whose recorded PIDs belong to a live unrelated process never blocks a later run (repair R1)', async t => {
  const env = fixture(t, { check: interruptCheck });
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  await interrupt(env, MANY, ids[1]);
  // A call with other inputs (another execution context; issue #22: reason text alone is not another input) abandons the
  // interrupted run and finishes a new one, which lists the old one as abandoned.
  const second = runIn(env, MANY, { context: { tools: { node: '26.0.1' } } });
  assert.equal(second.status, 0, second.raw);
  assert.equal(second.out.abandoned_runs.length, 1);
  const stateFile = join(p.root, ...taskPath.split('/'), 'evidence', '001-run', 'state.json');
  assert.ok(existsSync(stateFile), 'the abandoned run directory is kept');

  // The process ID recorded for the abandoned run is now taken by something unrelated and alive (PID reuse).
  const sleeper = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 120000)'], { stdio: 'ignore' });
  t.after(() => { try { sleeper.kill('SIGKILL'); } catch { /* already gone */ } });
  await once(sleeper, 'spawn');
  const state = JSON.parse(readFileSync(stateFile, 'utf8'));
  state.active = { ...(state.active ?? {}), runner_pid: sleeper.pid, child_pid: sleeper.pid, command_id: ids[1], sequence: 2, started_at: new Date().toISOString() };
  writeFileSync(stateFile, JSON.stringify(state, null, 2) + '\n');
  const tampered = readFileSync(stateFile, 'utf8');

  const executed = executionIds(p.root).length;
  let calls = 0;
  for (const label of ['a third set of inputs', 'a fourth set of inputs']) {
    calls += 1;
    const run = runIn(env, MANY, { context: { tools: { node: '26.0.' + (calls + 1) + '1' } } });
    assert.equal(run.status, 0, label + ': ' + run.raw);
    assert.notEqual(run.out.code, 'run-in-progress', label);
    assert.equal(run.out.status, 'recorded', label);
    assert.deepEqual(run.out.abandoned_runs, [], label + ': the abandoned run is not listed again');
    assert.equal(executionIds(p.root).length, executed + calls * ids.length, label + ': every command ran');
  }
  assert.equal(readFileSync(stateFile, 'utf8'), tampered, 'the abandoned run directory was not touched');
  assert.doesNotThrow(() => process.kill(sleeper.pid, 0), 'the unrelated process was left alone');
});

// Repair round 2 (R3): the signal path. POSIX only: Windows delivers no SIGTERM to a child process, it ends it without handlers.
test('verify run: SIGTERM to the runtime kills the command tree and exits 143 (repair R3)', { skip: process.platform === 'win32' ? 'POSIX signals: Windows ends a process on SIGTERM without running its handlers' : false }, async t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  // The first command starts a grandchild that would write its marker after 5 seconds, then waits for a minute.
  control(p.root, 'hang', ids[0]);
  const file = scratch(p, 'decisions.json', decisions(MANY));
  const child = spawn(process.execPath, [RUNTIME, 'verify', 'run', taskPath, '--decisions', file, '--shell', SHELL], { cwd: p.root, env: p.env, stdio: ['ignore', 'ignore', 'ignore'] });
  t.after(() => { try { child.kill('SIGKILL'); } catch { /* already gone */ } });
  const deadline = Date.now() + 60000;
  while (!executionIds(p.root).includes(ids[0])) {
    assert.ok(Date.now() < deadline && child.exitCode === null, 'the runtime did not reach ' + ids[0]);
    await delay(50);
  }
  child.kill('SIGTERM');
  const [code, signal] = await once(child, 'exit');
  assert.equal(signal, null, 'the runtime ended through its own handler, not by the signal');
  assert.equal(code, 143, 'exit status 128 + SIGTERM (15)');
  await delay(7000);
  assert.equal(existsSync(join(p.root, '.scratch/exec', 'grandchild-' + ids[0])), false, 'the grandchild was killed with the tree and never wrote its marker');
  assert.deepEqual(executionIds(p.root), [ids[0]], 'no further command started');
  const evidenceDirectory = join(p.root, ...taskPath.split('/'), 'evidence');
  assert.ok(!listTree(evidenceDirectory).some(name => /verification\.json$/.test(name)), 'no evidence file was written for the killed run');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 19: already verified, failed, --rerun

test('verify run: the same snapshot and inputs are already verified (zero executions); failed evidence needs --rerun --reason (criterion 19)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const first = runIn(env, MANY);
  assert.equal(first.status, 0, first.raw);
  const executed = executions(p.root).length;
  const filesBefore = Object.keys(withoutRequests(p.taskFiles(taskPath))).sort();
  const again = runIn(env, MANY);
  assert.equal(again.status, 0, again.raw);
  assert.equal(again.out.status, 'already-verified');
  assert.equal(again.out.evidence_path, first.out.evidence_path);
  assert.equal(again.out.evidence_sha256, first.out.evidence_sha256);
  assert.equal(executions(p.root).length, executed, 'no command ran again');
  assert.deepEqual(Object.keys(withoutRequests(p.taskFiles(taskPath))).sort(), filesBefore, 'and nothing new was written except the request entry');

  // Failed evidence for a snapshot: refused without --rerun, rerun on request (issue #22: --rerun needs --reason). The last command fails so the order is unambiguous.
  const failing = fixture(t, { slug: 'run-failed' });
  const ids = selectV2(failing.p, failing.taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  const last = ids.at(-1);
  control(failing.p.root, 'fail', last, 'boom: the check failed\n');
  const failed = runIn(failing, MANY);
  assert.equal(failed.status, 1, failed.raw);
  assert.equal(failed.out.commands.find(item => item.command_id === last).outcome, 'failed');
  assert.equal(failed.out.check.verdict, 'failed');
  const count = executions(failing.p.root).length;
  const refused = runIn(failing, MANY);
  assert.notEqual(refused.status, 0, refused.raw);
  assert.match(refused.raw, /rerun/i);
  assert.equal(executions(failing.p.root).length, count, 'a refused rerun executes nothing');
  unlinkSync(join(failing.p.root, '.scratch/exec', 'fail-' + last));
  const bare = runIn(failing, MANY, { extra: ['--rerun'] });
  assert.equal(bare.status, 2, '--rerun without --reason is a usage error: ' + bare.raw);
  assert.equal(executions(failing.p.root).length, count, 'a usage error executes nothing');
  const rerun = runIn(failing, MANY, { extra: ['--rerun', '--reason', 'the failing check was fixed'] });
  assert.equal(rerun.status, 0, rerun.raw);
  assert.equal(rerun.out.status, 'recorded');
  assert.ok(executions(failing.p.root).length > count);
  assert.equal(rerun.out.check.verdict, 'passed');
});

// ---------------------------------------------------------------------------------------------------------------
// Criteria 20 and 21: timeouts, content changes

test('verify run: a command over its limit is killed with its whole process tree and recorded as timed out (criterion 20)', async t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const fg = installFakeGh(join(p.dir, 'fake'), { responses: {} }, { timerScale: true });
  const ids = selectV2(p, taskPath, decisions(['code'])).out.run.map(item => item.command_id);
  assert.deepEqual(ids.sort(), ['assemble', 'build']);
  control(p.root, 'hang', 'assemble');
  const started = Date.now();
  const result = runIn(env, ['code'], { run: fg.options() });
  assert.ok(Date.now() - started < 50000, 'the 60 s wait of the command did not delay the run');
  assert.equal(result.status, 1, result.raw);
  const entry = evidenceOf(env, result).execution.commands.find(item => item.command_id === 'assemble');
  assert.equal(entry.timed_out, true);
  assert.equal(entry.exit_status, null);
  assert.equal(result.out.commands.find(item => item.command_id === 'assemble').outcome, 'failed');
  assert.notEqual(result.out.check.verdict, 'passed');
  // `assemble` declares expected_minutes 20: its limit is three times that.
  assert.ok(fg.timers().some(item => item.ms === 20 * 3 * 60000), 'a limit of 3 x expected_minutes was armed: ' + JSON.stringify(fg.timers()));
  // The grandchild the check started (which would write its marker after 5 s) was killed with the tree.
  await delay(4500);
  assert.equal(existsSync(join(p.root, '.scratch/exec/grandchild-assemble')), false, 'the process tree was killed');
});

// Criterion 20 only needs the requested limits (logged); shortening them to 1.5 s killed the ordinary fake checks under load, so the real delay is kept.
test('verify run: commands without expected_minutes use --timeout-minutes (default 60) (criterion 20)', t => {
  const env = fixture(t);
  const fg = installFakeGh(join(env.p.dir, 'fake'), { responses: {} }, { timerScale: 'log' });
  const first = runIn(env, ['checks'], { run: fg.options(), extra: ['--timeout-minutes', '7'] });
  assert.equal(first.status, 0, first.raw);
  assert.ok(fg.timers().some(item => item.ms === 7 * 60000), 'the --timeout-minutes value armed the limit: ' + JSON.stringify(fg.timers()));
  const second = fixture(t, { slug: 'run-default' });
  const other = installFakeGh(join(second.p.dir, 'fake'), { responses: {} }, { timerScale: 'log' });
  assert.equal(runIn(second, ['checks'], { run: other.options() }).status, 0);
  assert.ok(other.timers().some(item => item.ms === 60 * 60000), 'the default limit is 60 minutes: ' + JSON.stringify(other.timers()));
});

test('verify run: content that changes during the run is changed-during-run, exit 1, and never passed (criterion 21)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  control(p.root, 'touch', ids[1], 'docs/notes/b.txt');
  const result = runIn(env, MANY);
  assert.equal(result.status, 1, result.raw);
  assert.equal(result.out.status, 'changed-during-run');
  const evidence = evidenceOf(env, result);
  assert.ok(evidence.content.after_manifest_path, 'the after manifest is kept for the audit');
  assert.ok(existsSync(taskFile(p, taskPath, evidence.content.after_manifest_path)));
  assert.notEqual(readTaskJson(p, taskPath, evidence.content.after_manifest_path).fingerprint, evidence.content.fingerprint);
  assert.notEqual(result.out.check.verdict, 'passed');
  const checked = checkV2(p, taskPath, relOf(env, result));
  assert.notEqual(checked.status, 0, 'verify check does not pass it either');
  // The run is not claimed as verified later.
  const again = runIn(env, MANY);
  assert.notEqual(again.out?.status, 'already-verified');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 22: execution boundary

const CORPUS = ["it's", 'a$b', '$(echo injected)', 'x;y', 'a&b', 'p|q', '`tick`', '(paren)', '<in>out', '100%', 'bang!', 'caret^', 'star*', 'two  words', 'tab\there'.replace('\t', ' '),
  'ünïcödé ✓', '--flag=a b', "a'b'c", '~', '{brace}', '#hash', '@at', 'x=y', '*.md', '?q', 'back\\slash'];
// Windows PowerShell 5.1 passes an embedded double quote unescaped and a trailing backslash can escape a quote; the loader refuses both there.
const CORPUS_FOR_HOST = process.platform === 'win32' ? CORPUS : [...CORPUS, 'say "hi"', 'q"uote"', 'end\\'];

test('verify run: the hostile-argument corpus reaches the child literally in every usable shell (criterion 22)', async t => {
  const shells = usableShells();
  if (onCi) {
    assert.ok(shells.posix, 'the hosted runners must provide a POSIX shell');
    if (process.platform === 'win32') assert.ok(shells.powershell, 'the hosted Windows runner must provide PowerShell');
  }
  assert.ok(Object.keys(shells).length > 0, 'no usable shell on this host');
  for (const shell of Object.keys(shells)) {
    await t.test(`${shell}: extra_args are literal arguments`, () => {
      const env = fixture(t, { slug: 'corpus-' + shell });
      const { p } = env;
      control(p.root, 'args', 'corpus');
      const result = runIn(env, ['corpus'], { shell, patch: { extra_args: { corpus: CORPUS_FOR_HOST } } });
      assert.equal(result.status, 0, result.raw);
      assert.deepEqual(JSON.parse(readFileSync(join(p.root, '.scratch/exec/args-corpus.json'), 'utf8')), CORPUS_FOR_HOST, 'the child received exactly the literal arguments');
      assert.equal(executions(p.root).length, 1, 'nothing injected through the arguments ran');
      const entry = evidenceOf(env, result).execution;
      assert.match(entry.shell_executable, shell === 'powershell' ? /^(pwsh|powershell)(\.exe)?$/i : /^(sh|bash)(\.exe)?$/i);
    });
  }
});

test('verify run: only the committed, unmodified configuration is executed (criterion 22)', t => {
  // An uncommitted edit of the project file is refused before anything runs.
  const edited = fixture(t, { slug: 'edited-config' });
  const file = join(edited.p.root, 'kordrun.config.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  config.commands.unit.argv = ['node', '-e', 'process.exit(0)'];
  writeFileSync(file, JSON.stringify(config, null, 2) + '\n');
  const uncommitted = runIn(edited, MANY);
  assert.notEqual(uncommitted.status, 0, uncommitted.raw);
  assert.equal(executions(edited.p.root).length, 0);
  // A committed change that the task has not resolved yet is a precondition (exit 3).
  const changed = fixture(t, { slug: 'changed-config' });
  const next = runConfig();
  next.commands.unit.argv = ['node', 'fake-check.mjs', 'unit', '--changed'];
  changed.p.commitConfig(next);
  const unresolved = runIn(changed, MANY);
  assert.equal(unresolved.status, 3, unresolved.raw);
  assert.equal(unresolved.out.code, 'config-changed-unresolved');
  assert.equal(executions(changed.p.root).length, 0);
});

test('verify run: without a usable shell nothing runs and the exit is 3 shell-unavailable (criterion 24)', t => {
  const env = fixture(t);
  // The runtime needs node and git only; leave out every directory that could hold the shell.
  const find = name => (process.env.PATH ?? '').split(delimiter).find(dir => dir && existsSync(join(dir, name)));
  const gitDirectory = find(process.platform === 'win32' ? 'git.exe' : 'git');
  assert.ok(gitDirectory, 'git is needed by the runtime');
  const kept = [...new Set([dirname(process.execPath), gitDirectory])];
  const shell = process.platform === 'win32' ? 'posix' : 'powershell';
  const hides = shell === 'posix' ? ['bash.exe'] : ['pwsh'];
  if (kept.some(dir => hides.some(name => existsSync(join(dir, name))))) { t.skip('the shell lives next to node or git on this host'); return; }
  // Windows: the runtime also looks for Git Bash at its default location, and the environment of a child process cannot hide it (Windows keeps
  // ProgramFiles). Where Git Bash is installed there, this case can only run on a host without it (the hosted Linux runner has no PowerShell fallback).
  if (process.platform === 'win32' && existsSync(join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'bin', 'bash.exe'))) {
    t.skip('Git Bash is installed at its default location on this host, which verify run always finds');
    return;
  }
  const restricted = kept.join(delimiter);
  const before = p0(env);
  // The Git Bash fallback is found through ProgramFiles: point it at nothing.
  const nowhere = join(env.p.dir, 'nowhere');
  // Windows environment names are case-insensitive: replace each variable under the exact name the fixture's environment already uses.
  const named = name => Object.keys(env.p.env).find(key => key.toLowerCase() === name.toLowerCase()) ?? name;
  const result = runIn(env, MANY, { shell, run: { env: { [named('PATH')]: restricted, [named('ProgramFiles')]: nowhere } } });
  assert.equal(result.status, 3, result.raw);
  assert.equal(result.out.kind, 'kordrun-precondition');
  assert.equal(result.out.code, 'shell-unavailable');
  assert.equal(executions(env.p.root).length, 0);
  assert.deepEqual(Object.keys(env.p.taskFiles(env.taskPath)).sort(), before, 'no evidence was written');
});
const p0 = env => Object.keys(env.p.taskFiles(env.taskPath)).sort();

// ---------------------------------------------------------------------------------------------------------------
// Criterion 23: scrubbing

test('verify run: planted machine values and secrets never reach the committed files (criterion 23)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  const user = userInfo().username;
  const secret = 'hunter2-sup3r-secret-value';
  const tokens = ['ghp_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8', 'github_pat_' + '11ABCDEFG0abcdefghijkl_mnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRS', 'npm_' + 'A1b2C3d4E5f6G7h8I9j0K1l2M3n4O5p6Q7r8'];
  const real = realpathSync.native(p.root);
  const slashes = value => value.replaceAll('\\', '/'), doubled = value => value.replaceAll('\\', '\\\\');
  const roots = [...new Set([p.root, real, slashes(p.root), slashes(real), doubled(p.root), doubled(real)])];
  const drive = /^([A-Za-z]):[\\/](.*)$/.exec(real);
  if (drive) roots.push('/' + drive[1].toLowerCase() + '/' + slashes(drive[2]));
  const lines = [
    ...roots.map(form => 'root form: ' + form + '/src/file.txt'),
    'home: ' + join(homedir(), 'notes', 'private.txt'), 'tmp: ' + join(p.tmp, 'scratch', 'out.log'), 'host: ' + hostname(), 'user=' + user + ' end',
    ...tokens.map(token => 'token ' + token), 'header: Authorization: Bearer abc123def456ghi789', 'secret env: ' + secret
  ];
  control(p.root, 'print', ids[0], lines.join('\n') + '\n');
  const result = runIn(env, MANY, { run: { env: { KORDRUN_TEST_SECRET: secret } } });
  assert.equal(result.status, 0, result.raw);
  const evidence = evidenceOf(env, result);
  const entry = evidence.execution.commands.find(item => item.command_id === ids[0]);
  const committed = readFileSync(taskFile(p, taskPath, entry.stdout.path), 'utf8');
  assert.equal(entry.stdout.raw_sha256, sha256(lines.join('\n') + '\n'), 'the hash of the raw bytes proves what was printed');
  assert.notEqual(entry.stdout.sha256, entry.stdout.raw_sha256);
  // Everything committed below the task (evidence files and the run output) and everything printed.
  const everything = [result.raw, ...Object.entries(p.taskFiles(taskPath)).map(([, bytes]) => bytes.toString('utf8'))].join('\n');
  for (const needle of [...roots, homedir(), p.tmp, hostname(), secret, ...tokens, 'abc123def456ghi789']) {
    if (needle.length < 4) continue;
    assert.ok(!everything.includes(needle), `${needle.slice(0, 12)}... is not in any committed file or output`);
  }
  assert.ok(!committed.includes('user=' + user + ' end'), 'the user name is replaced in the captured stream');
  for (const placeholder of ['<repo>', '<home>', '<tmp>', '<host>', '<user>', '<redacted>', '<redacted:KORDRUN_TEST_SECRET>']) assert.ok(committed.includes(placeholder), `the stream shows ${placeholder}`);
  assert.equal(checkV2(p, taskPath, relOf(env, result)).status, 0);
});

test('verify run: a stream that still leaks after scrubbing is withheld, the exit status is kept (criterion 23)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  // A drive path of some other machine: no scrub rule knows it, the leak check does.
  control(p.root, 'print', ids[0], 'built at Z:\\elsewhere\\build\\out.log\n');
  const result = runIn(env, MANY);
  assert.equal(result.status, 0, result.raw);
  const evidence = evidenceOf(env, result);
  const entry = evidence.execution.commands.find(item => item.command_id === ids[0]);
  assert.equal(entry.exit_status, 0, 'the exit status is still recorded');
  assert.match(readFileSync(taskFile(p, taskPath, entry.stdout.path), 'utf8'), /withheld/);
  assert.ok(findAll(evidence.execution, item => item.withheld === true).length >= 1, 'the withheld stream is marked');
  assert.equal(evidence.results.find(item => item.command_id === ids[0]).summary, null);
  assert.ok(!JSON.stringify(Object.fromEntries(Object.entries(p.taskFiles(taskPath)).map(([name, bytes]) => [name, bytes.toString('utf8')]))).includes('elsewhere'));
  assert.equal(checkV2(p, taskPath, relOf(env, result)).status, 0, 'the evidence is still valid');
});

test('verify run: captured output is cut to its last 64 KiB with the raw hash and size kept (criterion 23)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const ids = selectV2(p, taskPath, decisions(MANY)).out.run.map(item => item.command_id);
  const text = Array.from({ length: 4000 }, (_, index) => `line ${String(index).padStart(5, '0')} of the long output`).join('\n') + '\nthe last line\n';
  assert.ok(text.length > 100000);
  control(p.root, 'print', ids[0], text);
  const result = runIn(env, MANY);
  assert.equal(result.status, 0, result.raw);
  const entry = evidenceOf(env, result).execution.commands.find(item => item.command_id === ids[0]);
  const committed = readFileSync(taskFile(p, taskPath, entry.stdout.path));
  assert.ok(committed.length <= 64 * 1024, 'at most 64 KiB is committed');
  assert.equal(entry.stdout.truncated, true);
  assert.equal(entry.stdout.raw_sha256, sha256(text));
  assert.ok(committed.toString('utf8').endsWith('the last line\n'), 'the tail is what is kept');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 24: configurations

test('verify run: a version 1 configuration is exit 2 usage.v2-only; an unconfigured project is configured false and runs nothing (criterion 24)', t => {
  const v1 = verificationProject(t, { config: verificationConfig(), slug: 'v1-run' });
  const file = scratch(v1.p, 'decisions.json', decisionsFor(['code']));
  const refused = parsed(v1.p.run(['verify', 'run', v1.taskPath, '--decisions', file, '--shell', SHELL]));
  assert.equal(refused.status, 2, refused.raw);
  assert.ok(diagnosticCodes(refused).includes('usage.v2-only'), refused.raw);
  assert.equal(existsSync(join(v1.p.root, ...v1.taskPath.split('/'), 'evidence')), false, 'nothing was written');

  const bare = bootstrapProject(t, { slug: 'bare-run' });
  const unconfigured = parsed(bare.p.run(['verify', 'run', bare.taskPath, '--decisions', scratch(bare.p, 'decisions.json', {}), '--shell', SHELL]));
  assert.equal(unconfigured.status, 0, unconfigured.raw);
  assert.equal(unconfigured.out.configured, false);
  assert.equal(existsSync(join(bare.p.root, ...bare.taskPath.split('/'), 'evidence')), false, 'nothing ran and nothing was written');
});

// ---------------------------------------------------------------------------------------------------------------
// Criterion 25: schema 3 wherever version 2 is accepted

test('verify run: schema 3 evidence is accepted as a prior in 2 to 3 and 3 to 2 chains and for device reuse (criterion 25)', t => {
  const env = fixture(t);
  const { p, taskPath } = env;
  const three = runIn(env, ['code']);
  assert.equal(three.status, 0, three.raw);
  // 3 -> 2: version 2 evidence built by hand on top of schema 3 evidence; a docs change lets both run commands be reused on review.
  writeFileSync(join(p.root, 'docs/notes/a.md'), 'a, reworded\n');
  const selected = selectV2(p, taskPath, decisions(['code'], { reuse_reviews: [review('build'), review('assemble')] }), { prior: relOf(env, three) });
  assert.equal(selected.status, 0, selected.raw);
  assert.deepEqual(selected.out.route_summary, { run: 0, covered: 2, reused_automatic: 0, reused_reviewed: 2 }, 'a schema 3 prior is a valid prior');
  const two = copyEvidence(p, taskPath, relOf(env, three), 'evidence/910-version2.json', evidence => {
    evidence.schema_version = 2; delete evidence.execution;
  });
  assert.equal(two.schema_version, 2);
  const asTwo = checkV2(p, taskPath, 'evidence/910-version2.json');
  // The copy is version 2 evidence of a tree that has since had a docs change: valid, passed, and stale only by that content delta.
  assert.equal(asTwo.out.verdict, 'passed', asTwo.raw);
  assert.deepEqual(asTwo.out.stale_reasons.map(item => item.code), ['content-delta'], asTwo.raw);
  // 2 -> 3: `verify run` on top of version 2 evidence.
  const chained = runIn(env, ['code'], { prior: 'evidence/910-version2.json', patch: { reuse_reviews: [review('build'), review('assemble')] } });
  assert.equal(chained.status, 0, chained.raw);
  assert.equal(evidenceOf(env, chained).schema_version, 3);
  assert.equal(evidenceOf(env, chained).prior.path, 'evidence/910-version2.json');
});
