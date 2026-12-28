// The scheduled sync launcher (task 2026-12-16-sync-resilience, plan revisions 002 and 003 section 3.9, decisions 002 and 003):
// configuration, the service policy (AC12), single instance and the watchdog (AC13), the incident and notification state machine
// (AC14), classification and the legacy-runtime fallback (AC16, AC21), the scheduled-task XML (AC18), status and stale (AC23),
// the pinned import closure (AC24) and a probe failure that still runs projects (AC31). Fake runtime, fake service probe, fake
// WSL, fake notifier and a fake clock: nothing real is spawned, probed or shown. State folders are isolated temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './config-fixtures.mjs';
import { lockProcessSpace } from '../tools/workflow/task-record.mjs';
import * as launcher from '../tools/workflow/sync-launcher.mjs';
import * as auditSync from '../tools/workflow/audit-sync.mjs';
import { ownerLockDeps, ownerRecord } from '../tools/workflow/owner-lock.mjs';
import { createProject, defaultConfig, RUNTIME } from './runtime-fixtures.mjs';
import { PIN_WARNING, isPinnedEntry, syncLauncherCommand } from '../tools/cli/sync-launcher-cli.mjs';

const {
  parseLauncherConfig, classifyProject, classifyRun, serviceAction, advanceIncident, recordNotification, legacyPlan, renderTaskXml, runLauncher, readLauncherStatus,
  wslStartArgv, wslShowArgv, normalizeState, parseMaintenance, pendingSum, createDefaultDeps,
} = launcher;
const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..');
const MIN = 60000, HOUR = 3600000;
const T0 = Date.parse('2026-12-16T10:00:00.000Z');
const iso = ms => new Date(ms).toISOString();
const SYNCED = { documents: 0, revisions: 0, requests: 0, outbox: 0, blocked: 0 };

// ---------------------------------------------------------------------------------------------------------------------
// Fakes

const syncTask = (over = {}) => ({ task: 'work/audit/2026-12-16-t1', status: 'synced', category: 'synced', pending: SYNCED, pending_before: SYNCED, progress: { batches: 0, documents: 0, revisions: 0, requests: 0 }, ...over });
const syncOut = (tasks = [syncTask()], over = {}) => ({ kind: 'kordrun-audit-sync', project: 'p', tasks, deadline_reached: false, duration_ms: 10, ...over });
const FAILING = () => ({ exitCode: 1, stdout: JSON.stringify(syncOut([syncTask({ status: 'offline', category: 'service-unreachable', reason: 'network', pending: { ...SYNCED, documents: 4 }, pending_before: { ...SYNCED, documents: 4 } })])) });
const GOOD = () => ({ exitCode: 0, stdout: JSON.stringify(syncOut()) });
const USAGE_REFUSAL = () => ({ exitCode: 2, stdout: JSON.stringify({ kind: 'kordrun-diagnostics', diagnostics: [{ code: 'usage', pointer: '', message: 'usage: sync <task-dir> | sync --all | sync status' }] }) });

/** A launcher rig: temp state folder, parsed config, fake deps with call records and a clock the test moves. */
function rig(t, { projects = ['alpha'], config = {}, script = GOOD, probe = () => ({ ok: true, status: 200, code: null }), wsl = null, notify = () => ({ ok: true, code: null }), uptimeMs = 3 * HOUR, realLock = false } = {}) {
  const dir = tempDir(t, 'kordrun-launcher-');
  const root = join(dir, 'state');
  const clock = { now: T0, mono: 1000 };
  const calls = { spawns: [], kills: [], notifies: [], wsl: [], timers: [], probes: 0 };
  const pids = new Map();
  const spawnWaiters = [];
  let nextPid = 5000;
  const parsed = parseLauncherConfig(JSON.stringify({
    schema_version: 1, distro: 'TestDistro', uid: 1000, ...config,
    projects: projects.map(name => ({ name, cwd: join(dir, name), node: process.execPath, runtime: join(dir, 'runtime-' + name + '.mjs') })),
  }));
  assert.ok(parsed.config, 'the test config is valid: ' + JSON.stringify(parsed.problems));
  const deps = {
    root, now: () => clock.now, monotonic: () => clock.mono, pid: 4242, uptimeMs: () => (typeof uptimeMs === 'function' ? uptimeMs() : uptimeMs),
    timer: (ms, fn) => { const entry = { ms, fn, cancelled: false }; calls.timers.push(entry); return () => { entry.cancelled = true; }; },
    spawn: (argv, { cwd }) => {
      const pid = nextPid++;
      calls.spawns.push({ argv, cwd, pid, at: clock.now });
      for (const wake of spawnWaiters.splice(0)) wake();
      const outcome = script(argv, { cwd, calls, pid });
      if (outcome?.hang) return { pid, done: new Promise(resolvePromise => pids.set(pid, resolvePromise)) };
      return { pid, done: Promise.resolve(outcome).then(value => ({ error: null, stderr: '', ...value })) };
    },
    killTree: pid => { calls.kills.push(pid); pids.get(pid)?.({ exitCode: null, stdout: '', stderr: '' }); },
    probeHealth: async () => { calls.probes += 1; return probe(); },
    wslExec: async (argv, timeoutMs) => { calls.wsl.push(argv); return wsl ? wsl(argv, timeoutMs) : { status: null, stdout: '', stderr: '' }; },
    notify: async message => { calls.notifies.push(message); return notify(message); },
  };
  if (!realLock) deps.acquireLock = () => ({ held: true, token: 'fake', release() {} });
  const read = name => { try { return JSON.parse(readFileSync(join(root, name), 'utf8')); } catch { return null; } };
  /** Resolves when the fake runtime has been spawned `count` times (a barrier, not a sleep). */
  const spawned = (count = 1) => new Promise(resolvePromise => { const check = () => { if (calls.spawns.length >= count) resolvePromise(); else spawnWaiters.push(check); }; check(); });
  return { dir, root, clock, calls, config: parsed.config, deps, read, spawned, async run(advanceMs = 0) { clock.now += advanceMs; clock.mono += advanceMs; return runLauncher({ config: parsed.config, deps }); } };
}
/** A bounded poll (25 ms steps) on a condition another process or promise will make true; fails at the limit. */
async function until(condition, what, limitMs = 30000) {
  const end = Date.now() + limitMs;
  while (!condition()) {
    if (Date.now() > end) assert.fail('timed out waiting for ' + what);
    await new Promise(done => setTimeout(done, 25));
  }
}
const unitInactive = argv => (argv.includes('show') ? { status: 0, stdout: 'ActiveState=inactive\nSubState=dead\nNRestarts=0\n', stderr: '' } : { status: 0, stdout: '', stderr: '' });
const noBus = () => ({ status: 1, stdout: '', stderr: 'Failed to connect to bus: No medium found\n' });
const allFiles = root => {
  const found = [];
  const walk = dir => { for (const name of readdirSync(dir, { withFileTypes: true })) { const path = join(dir, name.name); if (name.isDirectory()) walk(path); else found.push(path); } };
  if (existsSync(root)) walk(root);
  return found;
};

// ---------------------------------------------------------------------------------------------------------------------
// Configuration

test('the config is strict, carries defaults and refuses relative paths, unknown keys, duplicate names and a half WSL identity', () => {
  const good = parseLauncherConfig(JSON.stringify({ schema_version: 1, projects: [{ name: 'a', cwd: process.execPath, node: process.execPath, runtime: process.execPath }] }));
  assert.deepEqual(good.problems, undefined);
  assert.deepEqual([good.config.deadline_seconds, good.config.request_timeout_seconds, good.config.watchdog_grace_seconds, good.config.incident_after_minutes, good.config.reminder_hours,
    good.config.interval_minutes, good.config.min_consecutive, good.config.boot_grace_minutes, good.config.service.auto_start, good.config.parallel], [210, 60, 60, 30, 6, 5, 3, 10, true, true]);
  assert.deepEqual(good.config.retention, { days: 14, max_runs: 2000 });
  const project = { name: 'a', cwd: process.execPath, node: process.execPath, runtime: process.execPath };
  const problems = value => parseLauncherConfig(JSON.stringify(value)).problems?.map(item => item.code + '@' + item.pointer);
  assert.ok(problems({ schema_version: 1, projects: [{ ...project, cwd: 'relative/dir' }] }).includes('not-absolute@/projects/0/cwd'));
  assert.ok(problems({ schema_version: 1, projects: [project], mystery: 1 }).includes('unknown-key@/mystery'));
  assert.ok(problems({ schema_version: 1, projects: [project, project] }).some(item => item.startsWith('duplicate-name')));
  assert.ok(problems({ schema_version: 1, projects: [project], distro: 'X' }).some(item => item.startsWith('incomplete-wsl')));
  assert.ok(problems({ schema_version: 1, projects: [project], service_url: 'http://127.0.0.1:1' }).some(item => item.startsWith('unknown-key')), 'there is no service URL key (m4)');
  assert.ok(problems({ schema_version: 2, projects: [project] }).some(item => item.startsWith('schema-version')));
  assert.ok(problems({ schema_version: 1, projects: [project], deadline_seconds: 0 }).some(item => item.startsWith('range')));
  assert.ok(problems({ schema_version: 1, projects: [project], request_timeout_seconds: 59 }).includes('range@/request_timeout_seconds'), 'below the runtime\'s own 60 s request limit is refused');
  assert.equal(problems({ schema_version: 1, projects: [project], request_timeout_seconds: 60 }), undefined, '60 is the minimum and is accepted');
  assert.equal(problems({ schema_version: 1, projects: [project], request_timeout_seconds: 600 }), undefined);
  assert.ok(problems({ schema_version: 1, projects: [project], request_timeout_seconds: 601 }).includes('range@/request_timeout_seconds'));
  assert.ok(parseLauncherConfig('{').problems);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC12: slow start and the service policy

test('AC12: the unit start is bounded: never when healthy, not on the first unhealthy run, then at 5, 10, 20, 40 and 60 minute steps', () => {
  const diagnosis = { healthy: false, substate: 'unit-inactive', nrestarts: 0 };
  assert.equal(serviceAction(undefined, { healthy: true }, T0).action, 'none');
  let state = null, now = T0;
  const first = serviceAction(state, diagnosis, now);
  assert.equal(first.action, 'none', 'the first unhealthy run waits one more run');
  state = first.state;
  const starts = [];
  for (let step = 0; step < 200; step++) {
    now += MIN;
    const decision = serviceAction(state, diagnosis, now);
    state = decision.state;
    if (decision.action === 'start-unit') starts.push(now);
    else assert.equal(decision.action, 'none');
  }
  assert.deepEqual(starts.slice(1, 7).map((at, index) => (at - starts[index]) / MIN), [5, 10, 20, 40, 60, 60], 'one start per backoff step');
  assert.equal(starts[0] - T0, MIN, 'the first start is on the second unhealthy run (one minute after the first)');
  // Healthy resets the policy.
  const recovered = serviceAction(state, { healthy: true }, now);
  assert.equal(recovered.action, 'none');
  assert.equal(recovered.state.consecutive_unhealthy, 0);
  assert.equal(recovered.state.start_attempts, 0);
});

test('AC12: user-manager-inactive and wsl-unavailable give manual (no action); maintenance and auto_start false suppress the start; only unit-inactive and unit-failed start', () => {
  const warm = { consecutive_unhealthy: 5, next_start_at: null, start_attempts: 0 };
  for (const substate of ['user-manager-inactive', 'wsl-unavailable']) {
    const decision = serviceAction(warm, { healthy: false, substate }, T0);
    assert.equal(decision.action, 'manual', substate);
  }
  assert.equal(serviceAction(warm, { healthy: false, substate: 'unit-inactive' }, T0, { maintenance: true }).action, 'none');
  assert.equal(serviceAction(warm, { healthy: false, substate: 'unit-inactive' }, T0, { autoStart: false }).action, 'none');
  for (const substate of ['unit-inactive', 'unit-failed']) assert.equal(serviceAction(warm, { healthy: false, substate }, T0).action, 'start-unit', substate);
  for (const substate of ['unit-activating', 'api-unresponsive', 'crash-looping', 'unit-unknown']) assert.equal(serviceAction(warm, { healthy: false, substate }, T0).action, 'none', substate);
});

test('AC12: a launcher run starts the unit through a non-root systemctl --user start only after two unhealthy runs, and never when the service is healthy', async t => {
  const healthy = rig(t);
  await healthy.run();
  await healthy.run(5 * MIN);
  assert.deepEqual(healthy.calls.wsl, [], 'a healthy service is never diagnosed or started');
  const down = rig(t, { probe: () => ({ ok: false, status: null, code: 'ECONNREFUSED' }), wsl: unitInactive, script: GOOD });
  await down.run();
  assert.deepEqual(down.calls.wsl.map(argv => argv.includes('start')), [false], 'run 1 only reads the unit state');
  assert.deepEqual(down.calls.wsl[0], wslShowArgv('TestDistro', 1000));
  await down.run(MIN);
  const starts = down.calls.wsl.filter(argv => argv.includes('start'));
  assert.equal(starts.length, 1, 'run 2 starts the unit once');
  assert.deepEqual(starts[0], wslStartArgv('TestDistro', 1000));
  assert.deepEqual(starts[0], ['-d', 'TestDistro', '--exec', '/usr/bin/env', 'XDG_RUNTIME_DIR=/run/user/1000', 'systemctl', '--user', '--no-block', 'start', 'kordrun-audit.service'],
    'the start is queued with --no-block so a slow unit start never holds the run');
  assert.ok(starts[0].indexOf('--no-block') > starts[0].indexOf('--user') && starts[0].indexOf('--no-block') < starts[0].indexOf('start'));
  assert.ok(starts[0].includes('--user') && starts[0].includes('kordrun-audit.service'));
  assert.ok(!starts[0].some(arg => /^(root|sudo|su)$/.test(arg)) && !starts[0].includes('-u'), 'no root and no user switch: ' + starts[0].join(' '));
  await down.run(MIN);
  assert.equal(down.calls.wsl.filter(argv => argv.includes('start')).length, 1, 'inside the 5 minute backoff the unit is not started again');
  assert.equal(down.read('sync-latest.json').service.action, 'none');
  // Projects still run while the service is down (m4).
  assert.ok(down.calls.spawns.length >= 3);
});

test('AC12: a user manager that is not running yields manual steps in the incident notification and no start command', async t => {
  const down = rig(t, { probe: () => ({ ok: false, status: null, code: 'ECONNREFUSED' }), wsl: noBus, script: FAILING });
  for (let run = 0; run < 8; run++) await down.run(run === 0 ? 0 : 5 * MIN);
  assert.equal(down.calls.wsl.filter(argv => argv.includes('start')).length, 0, 'there is no automated action');
  assert.equal(down.calls.notifies.length, 1, 'exactly one incident toast');
  assert.match(down.calls.notifies[0].body, /user manager/i, 'the body carries the manual steps');
  assert.equal(down.read('sync-latest.json').service.substate, 'user-manager-inactive');
});

test('AC12: no root command exists in the launcher: a static scan finds no sudo, su, loginctl, user@ or -u root', () => {
  for (const file of ['tools/workflow/sync-launcher.mjs', 'tools/cli/sync-launcher-cli.mjs']) {
    const source = readFileSync(join(REPO, file), 'utf8').split('\n').filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
    assert.doesNotMatch(source, /\bsudo\b|\bsu\s+-|loginctl|user@|enable-linger|['"]-u['"]\s*,\s*['"]root['"]|-u\s+root|\bUser=root\b/, file);
  }
});

test('AC12: the launcher never restarts the unit: no quoted restart argument and no systemctl restart in the sources', () => {
  for (const file of ['tools/workflow/sync-launcher.mjs', 'tools/cli/sync-launcher-cli.mjs']) {
    const source = readFileSync(join(REPO, file), 'utf8').split('\n').filter(line => !/^\s*(\/\/|\*|\/\*)/.test(line)).join('\n');
    assert.doesNotMatch(source, /['"`]restart['"`]/, file + ' passes a restart argument');
    assert.doesNotMatch(source, /systemctl\s+(--\S+\s+)*restart\b/, file + ' runs systemctl restart');
  }
});

const autoRestart = state => argv => (argv.includes('show')
  ? { status: 0, stdout: 'ActiveState=' + state + '\nSubState=auto-restart\nNRestarts=3\n', stderr: '' } : { status: 0, stdout: '', stderr: '' });
const SERVICE_DOWN = () => ({ ok: false, status: null, code: 'ECONNREFUSED' });

test('SubState auto-restart means systemd is already restarting the unit: unit-activating whatever ActiveState says, crash-looping when NRestarts rose, and never started', async t => {
  const { diagnoseService } = launcher;
  for (const state of ['activating', 'failed', 'inactive', 'active']) {
    const stdout = 'ActiveState=' + state + '\nSubState=auto-restart\nNRestarts=3\n';
    assert.equal(diagnoseService({ status: 0, stdout, stderr: '' }, 3).substate, 'unit-activating', 'ActiveState=' + state + ' with a steady restart counter');
    assert.equal(diagnoseService({ status: 0, stdout, stderr: '' }, null).substate, 'unit-activating', 'ActiveState=' + state + ' without an earlier counter');
    assert.equal(diagnoseService({ status: 0, stdout, stderr: '' }, 2).substate, 'crash-looping', 'ActiveState=' + state + ' with a rising restart counter');
  }
  assert.equal(diagnoseService({ status: 0, stdout: 'ActiveState=failed\nSubState=failed\nNRestarts=3\n', stderr: '' }, 3).substate, 'unit-failed', 'a failed unit without an auto-restart is still startable');
  for (const state of ['activating', 'failed', 'inactive', 'active']) {
    const down = rig(t, { probe: SERVICE_DOWN, wsl: autoRestart(state), script: FAILING });
    for (let run = 0; run < 12; run++) await down.run(run === 0 ? 0 : 5 * MIN);
    assert.equal(down.calls.wsl.filter(argv => argv.includes('start')).length, 0, 'ActiveState=' + state + ': an auto-restarting unit is never started');
    assert.ok(down.calls.wsl.filter(argv => argv.includes('show')).length >= 12, 'it is still diagnosed every run');
    assert.equal(down.read('sync-latest.json').service.substate, 'unit-activating');
  }
});

test('the maintenance file is valid only with a reason and an expiry within 24 hours', () => {
  assert.equal(parseMaintenance(JSON.stringify({ until: iso(T0 + HOUR), reason: 'testing' }), T0).active, true);
  for (const bad of [{ until: iso(T0 - 1), reason: 'x' }, { until: iso(T0 + 25 * HOUR), reason: 'x' }, { until: iso(T0 + HOUR) }, { reason: 'x' }]) {
    const parsed = parseMaintenance(JSON.stringify(bad), T0);
    assert.equal(parsed.active, false);
    assert.equal(parsed.invalid, true);
  }
  assert.equal(parseMaintenance('not json', T0).invalid, true);
});

test('AC12: maintenance.json suppresses the unit start but the incident still opens', async t => {
  const down = rig(t, { probe: () => ({ ok: false, status: null, code: 'ECONNREFUSED' }), wsl: unitInactive, script: FAILING });
  mkdirSync(down.root, { recursive: true });
  const until = () => iso(down.clock.now + 6 * HOUR);
  for (let run = 0; run < 8; run++) {
    writeFileSync(join(down.root, 'maintenance.json'), JSON.stringify({ until: until(), reason: 'planned stop' }));
    await down.run(run === 0 ? 0 : 5 * MIN);
  }
  assert.equal(down.calls.wsl.filter(argv => argv.includes('start')).length, 0, 'no start during maintenance');
  assert.equal(down.calls.notifies.length, 1, 'the incident still opened and notified');
  assert.equal(down.read('state.json').incident.status, 'open');
});

test('AC12: config service.auto_start false never starts the unit', async t => {
  const down = rig(t, { config: { service: { auto_start: false } }, probe: () => ({ ok: false, status: null, code: 'ECONNREFUSED' }), wsl: unitInactive });
  for (let run = 0; run < 4; run++) await down.run(run === 0 ? 0 : 5 * MIN);
  assert.equal(down.calls.wsl.filter(argv => argv.includes('start')).length, 0);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC13: overlap and the watchdog

test('AC13: while one run is in progress a second run, a child process through the CLI, records overlap in its own run log only, exits 0 and leaves state, latest and history to the first', { timeout: 120000 }, async t => {
  const rg = rig(t, { realLock: true });
  let release, reachedGate = false;
  const gate = new Promise(resolvePromise => { release = resolvePromise; });
  rg.deps.probeHealth = async () => { reachedGate = true; await gate; return { ok: true, status: 200, code: null }; };
  const first = rg.run();
  await until(() => reachedGate, 'the first run to hold the launcher lock at its gate');
  assert.ok(existsSync(join(rg.root, 'launcher.lock')), 'the first run holds the lock');
  const configFile = join(rg.dir, 'second-run.json');
  writeFileSync(configFile, JSON.stringify({ schema_version: 1, state_dir: rg.root, projects: [{ name: 'alpha', cwd: rg.dir, node: process.execPath, runtime: join(rg.dir, 'runtime-alpha.mjs') }] }));
  const second = await new Promise(resolvePromise => {
    const child = spawn(process.execPath, [join(REPO, 'tools', 'cli', 'sync-launcher-cli.mjs'), 'run', '--config', configFile, '--json'],
      { cwd: rg.dir, env: { ...process.env, LOCALAPPDATA: rg.dir, APPDATA: rg.dir, KORDRUN_REQUIRE_OVERRIDES: '1' }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => resolvePromise({ code, stdout, stderr, pid: child.pid }));
  });
  assert.equal(second.code, 0, 'an overlapping run exits 0: ' + second.stdout + second.stderr);
  const latest = JSON.parse(second.stdout);
  assert.equal(latest.health, 'overlap', second.stdout);
  assert.equal(latest.lock.verdict, 'live', 'the holder is the first run, in another process: ' + second.stdout);
  assert.equal(rg.read('state.json'), null, 'the overlapping run wrote no state');
  assert.equal(rg.read('sync-latest.json'), null, 'and no latest');
  assert.ok(!existsSync(join(rg.root, 'history.jsonl')), 'and no history line: that belongs to the lock holder');
  const logs = readdirSync(join(rg.root, 'logs')).filter(name => name.endsWith('-' + second.pid + '.jsonl'));
  assert.equal(logs.length, 1, 'the second run wrote its own run log: ' + readdirSync(join(rg.root, 'logs')));
  const lines = readFileSync(join(rg.root, 'logs', logs[0]), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.ok(lines.some(line => line.t === 'end' && line.health === 'overlap'), 'the run log ends with overlap: ' + JSON.stringify(lines));
  assert.equal(readFileSync(join(rg.root, 'launcher.lock'), 'utf8').includes('"pid":' + second.pid), false, 'the lock is still the first run\'s');
  release();
  const done = await first;
  assert.equal(done.latest.health, 'healthy');
  assert.equal(rg.read('sync-latest.json').health, 'healthy');
  const history = readFileSync(join(rg.root, 'history.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line));
  assert.deepEqual(history.map(line => line.health), ['healthy'], 'history holds the first run only');
  assert.ok(!existsSync(join(rg.root, 'launcher.lock')), 'the lock is released');
});

test('AC13: a launcher.lock left by an earlier boot with a dead owner is recovered by the next run', async t => {
  const rg = rig(t, { realLock: true });
  mkdirSync(rg.root, { recursive: true });
  const dead = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  const pid = dead.pid;
  await new Promise(done => dead.on('close', done));
  const space = lockProcessSpace();
  const earlier = space.platform === 'linux' ? { ...space, boot_id: '00000000-0000-4000-8000-000000000000' } : { ...space, booted_at: space.booted_at - 400000 };
  writeFileSync(join(rg.root, 'launcher.lock'), JSON.stringify({ kind: launcher.LAUNCHER_LOCK_KIND, schema_version: 1, pid, process_space: earlier, token: 'old-token', created_at: iso(Date.now() - 24 * HOUR) }) + '\n');
  const result = await runLauncher({ config: rg.config, deps: { ...rg.deps, now: () => Date.now() } });
  assert.equal(result.exitCode, 0);
  assert.equal(result.latest.health, 'healthy', 'the stale lock did not make this run an overlap');
  assert.ok(!existsSync(join(rg.root, 'launcher.lock')));
});

test('AC13: the watchdog fires only after the deadline plus the request timeout plus the grace, and then kills the tree', async t => {
  const rg = rig(t, { script: () => ({ hang: true }) });
  const running = rg.run();
  await rg.spawned(1);
  assert.equal(rg.calls.spawns.length, 1);
  const argv = rg.calls.spawns[0].argv;
  assert.deepEqual(argv.slice(2), ['sync', '--all', '--deadline-seconds', '210']);
  const watchdogs = rg.calls.timers.filter(timer => timer.ms === (210 + 60 + 60) * 1000);
  assert.equal(watchdogs.length, 1, 'one watchdog of D + request timeout + grace = 330 s: ' + rg.calls.timers.map(timer => timer.ms));
  assert.equal(rg.calls.timers.filter(timer => timer.ms < 330000 && timer.ms > 1000).length, 0, 'no shorter timer can kill the run');
  assert.deepEqual(rg.calls.kills, [], 'nothing is killed before the watchdog fires');
  watchdogs[0].fn();
  const done = await running;
  assert.deepEqual(rg.calls.kills, [rg.calls.spawns[0].pid]);
  const project = done.latest.projects[0];
  assert.equal(project.category, 'watchdog-killed');
  assert.equal(project.health, 'failed');
  assert.equal(project.watchdog_killed, true);
});

test('AC13: projects run in parallel by default, a failure of one does not stop the others, and the order of projects is the config order', async t => {
  const rg = rig(t, { projects: ['alpha', 'beta', 'gamma'], script: (argv, { cwd }) => (cwd.endsWith('beta') ? { exitCode: null, stdout: '' } : GOOD()) });
  const done = await rg.run();
  assert.deepEqual(done.latest.projects.map(project => project.name), ['alpha', 'beta', 'gamma']);
  assert.deepEqual(done.latest.projects.map(project => project.health), ['healthy', 'failed', 'healthy']);
  assert.equal(done.latest.health, 'failed', 'the worst project health');
});

// ---------------------------------------------------------------------------------------------------------------------
// Classification

test('classifyProject: every runtime category maps to its health', () => {
  const one = (task, options = {}) => classifyProject(syncOut([syncTask(task)]), { exitCode: task.status === 'synced' ? 0 : 1, nowMs: T0, ...options });
  assert.equal(one({}).health, 'healthy');
  assert.equal(one({ status: 'pending', category: 'budget', reason: 'deadline', progress: { batches: 2, documents: 3, revisions: 0, requests: 0 } }).health, 'progressing', 'a budget pass with acknowledged progress is a progressing drain (decision 001 DC1, decision 002 M1)');
  assert.equal(one({ status: 'pending', category: 'budget', reason: 'deadline' }).health, 'stalled', 'a budget pass with no progress is stalled');
  for (const category of ['lock-unverifiable', 'lock-error', 'service-unreachable', 'connect-timeout', 'request-timeout', 'network', 'tls-failed', 'http-5xx', 'rejected', 'not-configured', 'error']) {
    assert.equal(one({ status: 'offline', category, reason: category }).health, 'failed', category);
  }
  assert.equal(one({ status: 'busy', category: 'busy', reason: 'lock-held', lock: { token: 'T' } }).health, 'stalled', 'busy is unresolved from its first sighting (DC1): there is no stall threshold');
  assert.equal(one({ status: 'pending', category: 'journal-busy', reason: 'journal-busy', lock: { token: 'T' } }).health, 'stalled', 'journal-busy too');
  assert.equal(classifyProject(null, { exitCode: 1 }).category, 'invalid-output');
  assert.equal(classifyProject(null, { exitCode: null, watchdogKilled: true }).category, 'watchdog-killed');
  assert.equal(classifyProject(null, { spawnError: 'ENOENT' }).category, 'spawn-failed');
  assert.equal(classifyProject({ code: 'audit-central-not-enabled' }, { exitCode: 3 }).category, 'not-configured');
  assert.equal(classifyProject(syncOut(), { exitCode: 9 }).health, 'failed');
  const mixed = classifyProject(syncOut([syncTask(), syncTask({ task: 'work/audit/b', status: 'offline', category: 'http-5xx' })]), { exitCode: 1 });
  assert.equal(mixed.health, 'failed', 'the worst task decides');
});

test('classifyRun: failed beats stalled beats neutral beats progressing beats healthy (decision 001 DC1); an unhealthy probe fails the run unless a project made progress; a busy lock is overlap', () => {
  const entry = (health, progressBatches = 0) => ({ health, progress: { batches: progressBatches, documents: 0, revisions: 0, requests: 0 } });
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('neutral'), entry('healthy'), entry('stalled')] }).health, 'stalled');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('failed')] }).health, 'failed');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('neutral'), entry('neutral')] }).health, 'neutral');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy')] }).health, 'healthy');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('neutral'), entry('healthy')] }).health, 'neutral', 'a healthy project never masks a waiting one');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('neutral')] }).health, 'neutral', 'whatever the order');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('progressing')] }).health, 'progressing');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('progressing'), entry('neutral')] }).health, 'neutral', 'waiting ranks above progressing');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('progressing'), entry('neutral'), entry('stalled'), entry('failed')] }).health, 'failed');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('progressing'), entry('neutral'), entry('stalled')] }).health, 'stalled');
  assert.equal(classifyRun({ overlap: true, projects: [] }).health, 'overlap');
  assert.equal(classifyRun({ service: { healthy: false }, projects: [entry('healthy', 0)] }).health, 'failed', 'probe failed and nothing uploaded');
  assert.equal(classifyRun({ service: { healthy: false }, projects: [entry('healthy', 2)] }).health, 'healthy', 'progress proves the API works');
});

test('AC31: when the probe fails the projects still run; progress makes the run healthy, no progress makes it failed, and the service URL never reaches a file', async t => {
  const URL_TEXT = 'http://127.0.0.1:43321/v1/health';
  const uploading = rig(t, { probe: () => ({ ok: false, status: null, code: URL_TEXT }), script: () => ({ exitCode: 0, stdout: JSON.stringify(syncOut([syncTask({ progress: { batches: 1, documents: 5, revisions: 0, requests: 0 } })])) }) });
  const done = await uploading.run();
  assert.equal(uploading.calls.spawns.length, 1, 'the project ran although the probe failed');
  assert.equal(done.latest.service.healthy, false);
  assert.equal(done.latest.health, 'healthy');
  const idle = rig(t, { probe: () => ({ ok: false, status: null, code: 'ECONNREFUSED' }) });
  const failed = await idle.run();
  assert.equal(idle.calls.spawns.length, 1);
  assert.equal(failed.latest.health, 'failed');
  for (const rg of [uploading, idle]) {
    for (const file of allFiles(rg.root)) {
      const text = readFileSync(file, 'utf8');
      assert.ok(!text.includes('127.0.0.1') && !text.includes('http://') && !text.includes('/v1/health'), 'the service URL is never written: ' + relative(rg.root, file));
      assert.ok(!text.includes(rg.dir), 'no project path or machine path is written: ' + relative(rg.root, file));
    }
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// AC14: the incident and notification state machine

/** Drives advanceIncident and recordNotification through scripted runs; returns every step and the final state. */
function drive(steps, { thresholds = {}, state = null, notifyOk = () => true } = {}) {
  let current = state;
  const log = [];
  for (const step of steps) {
    const at = T0 + step.min * MIN;
    const advanced = advanceIncident(current, { health: step.health, substate: step.substate ?? null }, at, thresholds, step.uptimeMin === undefined ? null : step.uptimeMin * MIN);
    current = advanced.state;
    const sent = [];
    for (const notification of advanced.notifications.slice(0, 1)) {
      const ok = notifyOk(notification, step);
      current = recordNotification(current, notification.kind, { ok, code: ok ? null : 'powershell-missing' }, at);
      sent.push({ kind: notification.kind, ok });
    }
    log.push({ ...step, status: current.incident.status, sent, events: advanced.events, count: current.incident.consecutive_non_healthy });
  }
  return { log, state: current };
}
const failedRuns = (from, to, every = 5) => Array.from({ length: Math.floor((to - from) / every) + 1 }, (_, index) => ({ min: from + index * every, health: 'failed' }));

test('AC14: no incident opens before three non-healthy runs and 30 minutes; then exactly one incident notification', () => {
  const sparse = drive([{ min: 0, health: 'failed' }, { min: 31, health: 'failed' }, { min: 62, health: 'failed' }], { thresholds: { interval_minutes: 60 } });
  assert.deepEqual(sparse.log.map(step => step.status), ['degraded', 'degraded', 'open'], 'two runs 31 minutes apart are not enough');
  assert.deepEqual(sparse.log.map(step => step.sent.length), [0, 0, 1]);
  const quick = drive([{ min: 0, health: 'failed' }, { min: 1, health: 'failed' }, { min: 2, health: 'failed' }, { min: 3, health: 'failed' }], { thresholds: { interval_minutes: 5 } });
  assert.deepEqual(quick.log.map(step => step.status), ['degraded', 'degraded', 'degraded', 'degraded'], 'many runs inside 30 minutes never open');
  const regular = drive(failedRuns(0, 60));
  assert.equal(regular.log.filter(step => step.sent.some(item => item.kind === 'incident')).length, 1, 'one incident notification');
  assert.equal(regular.log.find(step => step.status === 'open').min, 30);
  assert.equal(regular.log.filter(step => step.sent.length).length, 1, 'and nothing else in the first hour');
  assert.equal(regular.state.incident.notified_at !== null, true);
  assert.equal(regular.state.incident.incident_id, iso(T0), 'the incident id is the time the failure began');
});

test('AC14: reminders come every 6 hours while open, then one recovery notification, and a later healthy run says nothing', () => {
  const opened = drive(failedRuns(0, 30));
  const steps = [];
  for (let minute = 35; minute <= 30 + 13 * 60; minute += 5) steps.push({ min: minute, health: 'failed' });
  const later = drive(steps, { state: opened.state });
  const sent = later.log.filter(step => step.sent.length).map(step => [step.min, step.sent[0].kind]);
  assert.deepEqual(sent.map(item => item[1]), ['reminder', 'reminder'], 'two reminders in about 13 hours: ' + JSON.stringify(sent));
  assert.ok(sent[0][0] >= 30 + 6 * 60 && sent[0][0] < 30 + 6 * 60 + 10, 'the first reminder is 6 hours after the incident notification');
  assert.ok(sent[1][0] - sent[0][0] >= 6 * 60, 'the next one is another 6 hours later');
  const healed = drive([{ min: 30 + 13 * 60 + 5, health: 'healthy' }, { min: 30 + 13 * 60 + 10, health: 'healthy' }], { state: later.state });
  assert.deepEqual(healed.log.map(step => step.sent.map(item => item.kind)), [['recovery'], []]);
  assert.deepEqual(healed.log.map(step => step.status), ['ok', 'ok']);
});

test('AC14: a backlog drain (a budget pass with acknowledged progress) and neutral runs never open an incident', () => {
  const draining = classifyProject(syncOut([syncTask({ status: 'pending', category: 'budget', reason: 'deadline', progress: { batches: 3, documents: 9, revisions: 0, requests: 0 } })]), { exitCode: 1, nowMs: T0 });
  assert.equal(draining.health, 'progressing');
  const run = drive(Array.from({ length: 200 }, (_, index) => ({ min: index * 5, health: draining.health })));
  assert.ok(run.log.every(step => step.status === 'ok' && step.sent.length === 0));
  const neutral = drive(Array.from({ length: 100 }, (_, index) => ({ min: index * 5, health: index % 2 ? 'neutral' : 'overlap' })));
  assert.ok(neutral.log.every(step => step.status === 'ok' && step.sent.length === 0), 'neutral and overlap runs change nothing');
  const between = drive([{ min: 0, health: 'failed' }, { min: 5, health: 'neutral' }, { min: 10, health: 'overlap' }, { min: 15, health: 'failed' }]);
  assert.equal(between.log[3].count, 2, 'neutral and overlap runs do not count');
});

test('AC14: a persistent live busy owner is unresolved from its first sighting (stalled), whatever the lock token; there is no separate stall threshold', () => {
  const busy = token => syncOut([syncTask({ status: 'busy', category: 'busy', reason: 'lock-held', lock: { token, verdict: 'live' }, pending: { ...SYNCED, documents: 2 } })]);
  const healths = [];
  for (const minute of [0, 15, 30, 45]) healths.push(classifyProject(busy('T-1'), { exitCode: 1, nowMs: T0 + minute * MIN }).health);
  assert.deepEqual(healths, ['stalled', 'stalled', 'stalled', 'stalled'], 'decision 001 DC1: busy is unresolved from its first observation');
  assert.equal(classifyProject(busy('T-2'), { exitCode: 1, nowMs: T0 + 60 * MIN }).health, 'stalled', 'another lock instance is the same unresolved task');
  const stalledRun = drive(Array.from({ length: 8 }, (_, index) => ({ min: index * 5, health: 'stalled' })));
  assert.equal(stalledRun.log.at(-1).status, 'open', 'a stalled run counts toward an incident');
});

test('AC14: boot grace: under 10 minutes of uptime no incident opens, it opens on the first run past the grace (the gap rule is superseded by decision 002 M2, see the M2 tests)', () => {
  const bootGrace = drive(failedRuns(0, 40).map(step => ({ ...step, uptimeMin: 5 })));
  assert.ok(bootGrace.log.every(step => step.status !== 'open'), 'under 10 minutes of uptime no incident opens');
  const pastGrace = drive(failedRuns(0, 40).map(step => ({ ...step, uptimeMin: step.min < 35 ? 5 : 11 })));
  assert.equal(pastGrace.log.find(step => step.status === 'open')?.min, 35, 'it opens on the first run past the boot grace');
});

test('AC14: a toast that fails keeps the notification pending (notified_at stays null), is retried on the next run, and status exits 4 meanwhile', t => {
  const attempts = [];
  const run = drive(failedRuns(0, 40), { notifyOk: (notification, step) => { attempts.push(step.min); return step.min >= 40; } });
  const open = run.log.find(step => step.status === 'open');
  assert.equal(open.min, 30);
  assert.deepEqual(attempts, [30, 35, 40], 'attempted on the opening run and on every later run until it worked');
  assert.equal(run.state.incident.notified_at !== null, true, 'set only after a successful toast');
  const stuck = drive(failedRuns(0, 35), { notifyOk: () => false });
  assert.equal(stuck.state.incident.notified_at, null);
  assert.equal(stuck.state.pending_notification.kind, 'incident');
  assert.ok(stuck.state.pending_notification.attempts >= 2);
  assert.equal(stuck.state.pending_notification.last_code, 'powershell-missing');
  // status: exit 4 while a notification is pending, even with a fresh run
  const dir = tempDir(t, 'kordrun-launcher-status-');
  writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...stuck.state, last_run_at: iso(T0 + 35 * MIN) }));
  const config = parseLauncherConfig(JSON.stringify({ schema_version: 1, projects: [{ name: 'a', cwd: process.execPath, node: process.execPath, runtime: process.execPath }] })).config;
  const status = readLauncherStatus({ root: dir, config, nowMs: T0 + 36 * MIN });
  assert.equal(status.exitCode, 4);
  assert.equal(status.status.notification_pending, true);
  assert.equal(status.status.incident.status, 'open');
});

test('AC14: an incident that was never notified closes silently on recovery: no recovery toast and the pending notification is dropped', () => {
  const stuck = drive(failedRuns(0, 40), { notifyOk: () => false });
  assert.equal(stuck.state.incident.status, 'open');
  const healed = drive([{ min: 45, health: 'healthy' }], { state: stuck.state, notifyOk: () => false });
  assert.deepEqual(healed.log[0].sent, []);
  assert.equal(healed.log[0].status, 'ok');
  assert.ok(healed.log[0].events.includes('incident_closed_unnotified'));
  assert.equal(healed.state.pending_notification, null);
});

test('AC14: through whole launcher runs: one incident toast after 30 minutes, none for a short outage, one recovery toast, and status is 4 only while the incident is open', async t => {
  let mode = 'fail';
  const rg = rig(t, { script: () => (mode === 'fail' ? FAILING() : GOOD()) });
  for (let run = 0; run < 3; run++) await rg.run(run === 0 ? 0 : 5 * MIN);
  assert.equal(rg.calls.notifies.length, 0, 'ten minutes of failure is not an incident');
  for (let run = 0; run < 5; run++) await rg.run(5 * MIN);
  assert.equal(rg.calls.notifies.length, 1, 'one incident toast: ' + JSON.stringify(rg.calls.notifies.map(item => item.title)));
  assert.match(rg.calls.notifies[0].title, /needs attention/i);
  assert.equal(rg.read('state.json').incident.status, 'open');
  assert.equal(readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now }).exitCode, 4);
  for (let run = 0; run < 4; run++) await rg.run(5 * MIN);
  assert.equal(rg.calls.notifies.length, 1, 'no repeated toast while open');
  mode = 'ok';
  await rg.run(5 * MIN);
  assert.equal(rg.calls.notifies.length, 2);
  assert.match(rg.calls.notifies[1].title, /recovered/i);
  assert.equal(readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now }).exitCode, 0);
  await rg.run(5 * MIN);
  assert.equal(rg.calls.notifies.length, 2, 'a healthy run after recovery says nothing');
  for (const file of allFiles(rg.root)) assert.ok(!readFileSync(file, 'utf8').includes(rg.dir), 'no machine path is written: ' + relative(rg.root, file));
});

test('AC14: a failing toast in a whole run sets notification_pending in sync-latest.json and is retried by the next run', async t => {
  let works = false;
  const rg = rig(t, { script: FAILING, notify: () => (works ? { ok: true, code: null } : { ok: false, code: 'powershell-missing' }) });
  for (let run = 0; run < 7; run++) await rg.run(run === 0 ? 0 : 5 * MIN);
  assert.equal(rg.read('sync-latest.json').notification_pending, true);
  assert.equal(rg.read('state.json').incident.notified_at, null);
  assert.equal(readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now }).exitCode, 4);
  const failedAttempts = rg.calls.notifies.length;
  works = true;
  await rg.run(5 * MIN);
  assert.equal(rg.calls.notifies.length, failedAttempts + 1, 'retried on the next run');
  assert.equal(rg.read('sync-latest.json').notification_pending, false);
  assert.notEqual(rg.read('state.json').incident.notified_at, null);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC16, AC23: state compatibility, status and stale

test('AC16: an old or partial state.json loads with defaults, and a run on it works', async t => {
  const state = normalizeState({ kind: 'kordrun-sync-launcher-state', schema_version: 1, last_run_at: iso(T0 - 5 * MIN), incident: { status: 'ok' } });
  assert.deepEqual([state.pending_notification, state.service.consecutive_unhealthy, state.projects], [null, 0, {}]);
  assert.equal(normalizeState(null).incident.status, 'ok');
  assert.equal(normalizeState({ incident: { status: 'weird' } }).incident.status, 'ok');
  const rg = rig(t);
  mkdirSync(rg.root, { recursive: true });
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify({ kind: 'kordrun-sync-launcher-state', schema_version: 1, last_run_at: iso(T0 - 5 * MIN), incident: { status: 'ok', since: null } }));
  const done = await rg.run();
  assert.equal(done.exitCode, 0);
  assert.equal(done.latest.health, 'healthy');
});

test('AC23: status is exit 4 with stale true when the last run is older than three intervals, and 0 when it is fresh and nothing is open', t => {
  const dir = tempDir(t, 'kordrun-launcher-status-');
  const config = parseLauncherConfig(JSON.stringify({ schema_version: 1, projects: [{ name: 'a', cwd: process.execPath, node: process.execPath, runtime: process.execPath }] })).config;
  const at = (lastRun, extra = {}) => { writeFileSync(join(dir, 'state.json'), JSON.stringify({ ...normalizeState({ last_run_at: lastRun }), ...extra })); return readLauncherStatus({ root: dir, config, nowMs: T0 }); };
  const fresh = at(iso(T0 - 14 * MIN));
  assert.deepEqual([fresh.exitCode, fresh.status.stale], [0, false]);
  const stale = at(iso(T0 - 16 * MIN));
  assert.deepEqual([stale.exitCode, stale.status.stale], [4, true]);
  const never = readLauncherStatus({ root: tempDir(t, 'kordrun-launcher-status-'), config, nowMs: T0 });
  assert.deepEqual([never.exitCode, never.status.stale], [4, true], 'no run recorded is stale');
  const open = at(iso(T0 - MIN), { incident: { status: 'open', since: iso(T0 - HOUR), incident_id: iso(T0 - HOUR), notified_at: iso(T0 - HOUR), consecutive_non_healthy: 9, last_reminder_at: null } });
  assert.equal(open.exitCode, 4);
  assert.equal(open.status.incident.status, 'open');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC21: legacy runtimes

/** A fake legacy runtime: refuses --deadline-seconds with exit 2, answers `sync status` and `sync <task>`. */
function legacyRuntime(pending) {
  const attempts = [];
  const statusOf = () => ({ kind: 'kordrun-audit-sync-status', tasks: Object.entries(pending).map(([task, count]) => ({ task, pending_documents: Array.from({ length: count }, (_, index) => 'doc-' + index), pending_revisions: 0, pending_requests: 0, outbox_batches: 0, last_success_at: null })) });
  const script = argv => {
    if (argv.includes('--deadline-seconds')) return USAGE_REFUSAL();
    if (argv[3] === 'status') return { exitCode: 0, stdout: JSON.stringify(statusOf()) };
    if (argv[3] === 'sync' || argv[2] === 'sync') {
      const task = argv[argv.length - 1];
      attempts.push(task);
      pending[task] = 0;
      return { exitCode: 0, stdout: JSON.stringify({ kind: 'kordrun-audit-sync', task, status: 'synced', pending: SYNCED, last_success_at: null, last_error: null }) };
    }
    return { exitCode: 2, stdout: '' };
  };
  return { script, attempts };
}

test('AC21: a runtime that refuses --deadline-seconds is driven task by task, least recently attempted first, with progress from sync status', async t => {
  const fake = legacyRuntime({ 'work/audit/a': 3, 'work/audit/b': 2, 'work/audit/c': 0, 'work/audit/d': 1 });
  const rg = rig(t, { script: fake.script });
  mkdirSync(rg.root, { recursive: true });
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify({ ...normalizeState(null), projects: { alpha: { tasks: { 'work/audit/a': { last_attempt_at: iso(T0 - HOUR) }, 'work/audit/b': { last_attempt_at: iso(T0 - 3 * HOUR) } } } } }));
  const done = await rg.run();
  const verbs = rg.calls.spawns.map(spawned => spawned.argv.slice(2).join(' '));
  assert.equal(verbs[0], 'sync --all --deadline-seconds 210', 'the new invocation is tried first');
  assert.equal(verbs[1], 'sync status');
  assert.deepEqual(verbs.slice(2, 5), ['sync work/audit/d', 'sync work/audit/b', 'sync work/audit/a'], 'never attempted first, then the least recent; nothing pending is skipped: ' + verbs.join(' | '));
  assert.equal(verbs[5], 'sync status', 'progress is measured by a second status');
  assert.equal(verbs.length, 6);
  const project = done.latest.projects[0];
  assert.equal(project.legacy, true);
  assert.equal(project.health, 'healthy');
  assert.equal(project.pending_before, 6);
  assert.equal(project.pending_after, 0);
  assert.equal(project.progress.documents, 6);
  const tasks = rg.read('state.json').projects.alpha.tasks;
  assert.ok(Date.parse(tasks['work/audit/d'].last_attempt_at) >= T0, 'last_attempt_at is recorded per task');
  const perTask = rg.calls.timers.filter(timer => timer.ms === (120 + 60) * 1000);
  assert.equal(perTask.length, 3, 'each per-task run has its own watchdog of 120 s plus the grace');
  assert.equal(rg.calls.timers.filter(timer => timer.ms === 60000).length >= 2, true, 'and the status runs a 60 s watchdog');
});

test('AC21: the legacy detection is cached per project (no repeated probe), and re-probed with the new invocation after 24 hours', async t => {
  const fake = legacyRuntime({ 'work/audit/a': 1 });
  const rg = rig(t, { script: fake.script });
  await rg.run();
  const flagged = () => rg.calls.spawns.filter(spawned => spawned.argv.includes('--deadline-seconds')).length;
  assert.equal(flagged(), 1);
  assert.ok(rg.read('state.json').projects.alpha.legacy, 'the legacy mode is recorded in the project state');
  await rg.run(5 * MIN);
  assert.equal(flagged(), 1, 'the second run goes straight to legacy mode');
  await rg.run(23 * HOUR);
  assert.equal(flagged(), 1);
  await rg.run(2 * HOUR);
  assert.equal(flagged(), 2, 'after 24 hours the new invocation is probed again');
});

test('AC21: the legacy mapping: synced, budget by progress, network, busy tracked per task, and the watchdog', () => {
  const entry = (task, pending, success = null) => ({ task, pending_documents: Array.from({ length: pending }, (_, index) => 'd' + index), pending_revisions: 0, pending_requests: 0, outbox_batches: 0, last_success_at: success, rejected: null });
  const status = items => ({ kind: 'kordrun-audit-sync-status', tasks: items.map(([task, pending, success]) => entry(task, pending, success)) });
  const legacyOf = (before, after, runs, options = {}) => classifyProject({ status_before: status(before), status_after: after ? status(after) : null, runs, status_error: null }, { legacy: true, nowMs: T0, ...options });
  const run = (task, output, exitCode = 0, extra = {}) => ({ task, output, exitCode, watchdogKilled: false, spawnError: null, attempted_at: iso(T0), ...extra });
  const T = 'work/audit/a';
  assert.deepEqual(legacyOf([[T, 2]], [[T, 0]], [run(T, { status: 'synced' })]).health, 'healthy');
  const budgetDown = legacyOf([[T, 5, null]], [[T, 3, iso(T0)]], [run(T, { status: 'pending', reason: 'deadline' }, 1)]);
  assert.deepEqual([budgetDown.category, budgetDown.health], ['budget', 'progressing'], 'pending fell and last_success_at advanced: acknowledged progress, a progressing drain');
  const budgetUnacknowledged = legacyOf([[T, 5]], [[T, 3]], [run(T, { status: 'pending', reason: 'deadline' }, 1)]);
  assert.equal(budgetUnacknowledged.health, 'stalled', 'pending that falls without an acknowledged upload is not progress (decision 002 M1)');
  const budgetFlat = legacyOf([[T, 5]], [[T, 5]], [run(T, { status: 'pending', reason: 'deadline' }, 1)]);
  assert.deepEqual([budgetFlat.category, budgetFlat.health], ['budget', 'stalled']);
  const timeoutDown = legacyOf([[T, 5, null]], [[T, 4, iso(T0)]], [run(T, { status: 'offline', last_error: 'timeout' }, 1)]);
  assert.deepEqual([timeoutDown.category, timeoutDown.health], ['budget', 'progressing'], 'offline with a timeout and an acknowledged upload counts as a progressing budget pass');
  const offline = legacyOf([[T, 5]], [[T, 5]], [run(T, { status: 'offline', last_error: 'network' }, 1)]);
  assert.deepEqual([offline.category, offline.health], ['network', 'failed']);
  const killedProgress = legacyOf([[T, 5, null]], [[T, 2, iso(T0)]], [run(T, null, null, { watchdogKilled: true })]);
  assert.deepEqual([killedProgress.category, killedProgress.health], ['budget', 'progressing']);
  const killedFlat = legacyOf([[T, 5]], [[T, 5]], [run(T, null, null, { watchdogKilled: true })]);
  assert.deepEqual([killedFlat.category, killedFlat.health], ['watchdog-killed', 'failed']);
  for (const [output, code, category] of [[{ status: 'rejected' }, 1, 'rejected'], [{ status: 'not-configured' }, 1, 'not-configured'], [null, 1, 'invalid-output'], [{ status: 'synced' }, 9, 'error']]) {
    assert.equal(legacyOf([[T, 1]], [[T, 1]], [run(T, output, code)]).category, category, category);
  }
  // busy without a reason: unresolved (stalled) from the first sighting, with no per-task stall threshold
  let previous = {};
  const healths = [];
  for (const minute of [0, 15, 30, 45]) {
    const result = legacyOf([[T, 2]], [[T, 2]], [run(T, { status: 'busy' }, 1)], { previous, nowMs: T0 + minute * MIN });
    healths.push(result.health);
    previous = { tasks: result.task_states };
  }
  assert.deepEqual(healths, ['stalled', 'stalled', 'stalled', 'stalled']);
  assert.equal(legacyOf([[T, 2]], null, [], {}).category, 'budget', 'nothing reached: not a failure');
  assert.equal(classifyProject({ status_error: { category: 'invalid-output', reason: 'status' }, runs: [] }, { legacy: true }).health, 'failed');
});

test('AC21: legacyPlan orders by the launcher\'s own last_attempt_at, never attempted first, then task path, and drops tasks with nothing pending', () => {
  const status = { kind: 'kordrun-audit-sync-status', tasks: [
    { task: 'z', pending_documents: ['x'], pending_revisions: 0, pending_requests: 0, outbox_batches: 0 }, { task: 'y', pending_documents: [], pending_revisions: 2, pending_requests: 0, outbox_batches: 0 },
    { task: 'm', pending_documents: [], pending_revisions: 0, pending_requests: 0, outbox_batches: 0 }, { task: 'a', pending_documents: ['x'], pending_revisions: 0, pending_requests: 0, outbox_batches: 1 }] };
  const plan = legacyPlan(status, { tasks: { y: { last_attempt_at: iso(T0 - HOUR) }, a: { last_attempt_at: iso(T0 - 2 * HOUR) } } }, T0);
  assert.deepEqual(plan.map(item => item.task), ['z', 'a', 'y']);
  assert.deepEqual(plan.map(item => item.pending), [1, 2, 2]);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC18: the scheduled task XML

test('AC18: the task XML is rendered from its inputs only: triggers, IgnoreNew, PT15M, StartWhenAvailable, InteractiveToken and the pinned entry', () => {
  const input = { node: 'C:\\Program Files\\nodejs\\node.exe', entry: 'C:\\Users\\someone\\AppData\\Local\\Kordrun\\sync-launcher\\app\\abc123def\\tools\\cli\\sync-launcher-cli.mjs',
    config: 'C:\\Users\\someone\\AppData\\Local\\Kordrun\\sync-launcher.json', systemRoot: 'C:\\Windows' };
  const xml = renderTaskXml(input);
  assert.match(xml, /<LogonTrigger>/);
  assert.match(xml, /<TimeTrigger>[\s\S]*<Interval>PT5M<\/Interval>/);
  assert.match(xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
  assert.match(xml, /<ExecutionTimeLimit>PT15M<\/ExecutionTimeLimit>/);
  assert.match(xml, /<StartWhenAvailable>true<\/StartWhenAvailable>/);
  assert.match(xml, /<LogonType>InteractiveToken<\/LogonType>/);
  assert.match(xml, /<RunLevel>LeastPrivilege<\/RunLevel>/);
  assert.match(xml, /<Command>C:\\Windows\\System32\\conhost\.exe<\/Command>/);
  const args = /<Arguments>([^<]*)<\/Arguments>/.exec(xml)[1];
  assert.ok(args.startsWith('--headless '), 'headless conhost: ' + args);
  assert.ok(args.includes(input.entry), args);
  assert.ok(args.includes('Program Files\\nodejs\\node.exe'), 'the node path is passed (quoted): ' + args);
  assert.ok(args.includes('sync-launcher\\app\\abc123def\\tools\\cli\\sync-launcher-cli.mjs run --config '), 'the action is the pinned app\\<commit> entry: ' + args);
  assert.ok(!args.includes(REPO) && !xml.includes(REPO), 'it never points at a working tree');
  assert.equal(renderTaskXml(input), xml, 'the same inputs give the same XML');
  const other = renderTaskXml({ ...input, entry: input.entry.replace('abc123def', 'ffff0000'), intervalMinutes: 10, executionTimeLimit: 'PT30M' });
  assert.match(other, /ffff0000/);
  assert.match(other, /<Interval>PT10M<\/Interval>/);
  assert.match(other, /PT30M/);
  assert.ok(!other.includes('abc123def'));
  const escaped = renderTaskXml({ ...input, config: 'C:\\Users\\a&b\\x.json' });
  assert.ok(/a&amp;b/.test(escaped) && !/a&b/.test(escaped), 'XML special characters are escaped');
  assert.throws(() => renderTaskXml({ ...input, entry: 'relative\\entry.mjs' }), TypeError);
  assert.throws(() => renderTaskXml({ ...input, intervalMinutes: 0 }), TypeError);
  assert.throws(() => renderTaskXml({ ...input, executionTimeLimit: 'forever' }), TypeError);
});

test('task-xml reports whether its entry is a pinned copy: isPinnedEntry needs <app>/tools/cli/<file> and a manifest.json file at <app>', t => {
  const app = tempDir(t, 'kordrun-launcher-pin-');
  const entry = join(app, 'tools', 'cli', 'sync-launcher-cli.mjs');
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, '// entry\n');
  assert.equal(isPinnedEntry(entry), false, 'no manifest.json');
  mkdirSync(join(app, 'manifest.json'));
  assert.equal(isPinnedEntry(entry), false, 'a folder named manifest.json is not a manifest');
  rmSync(join(app, 'manifest.json'), { recursive: true });
  writeFileSync(join(app, 'manifest.json'), '{}\n');
  assert.equal(isPinnedEntry(entry), true);
  const elsewhere = join(app, 'other', 'sync-launcher-cli.mjs');
  mkdirSync(dirname(elsewhere), { recursive: true });
  writeFileSync(elsewhere, '// entry\n');
  assert.equal(isPinnedEntry(elsewhere), false, 'the entry must sit in tools/cli of the app');
  for (const bad of [null, undefined, '', 5, {}]) assert.equal(isPinnedEntry(bad), false);
  assert.ok(!/[A-Za-z]:\\|\/(Users|home)\//.test(PIN_WARNING), 'the warning names no absolute path');
});

test('task-xml --json carries pinned false and exactly one stderr warning without a manifest.json, pinned true and no warning with one; text mode warns the same way', { skip: process.platform === 'win32' ? false : 'the task XML is rendered for Windows paths' }, async t => {
  const app = tempDir(t, 'kordrun-launcher-pin-');
  const entry = join(app, 'tools', 'cli', 'sync-launcher-cli.mjs');
  mkdirSync(dirname(entry), { recursive: true });
  writeFileSync(entry, '// entry\n');
  const home = tempDir(t, 'kordrun-launcher-home-');
  const configFile = join(home, 'sync-launcher.json');
  writeFileSync(configFile, JSON.stringify({ schema_version: 1, projects: [{ name: 'a', cwd: home, node: process.execPath, runtime: join(home, 'runtime.mjs') }] }));
  const command = async (args) => {
    const out = [], err = [];
    const code = await syncLauncherCommand(args, { entry, out: line => out.push(line), err: line => err.push(line), env: { ...process.env, SystemRoot: 'C:\\Windows' } });
    return { code, out, err };
  };
  const unpinned = await command(['task-xml', '--config', configFile, '--json']);
  assert.equal(unpinned.code, 0, unpinned.out.join('\n') + unpinned.err.join('\n'));
  const json = JSON.parse(unpinned.out.join('\n'));
  assert.equal(json.kind, 'kordrun-sync-launcher-task-xml');
  assert.equal(json.pinned, false);
  assert.ok(json.xml.includes('<Task'), 'the XML is still rendered: nothing is refused');
  assert.deepEqual(unpinned.err, [PIN_WARNING], 'one warning line');
  const text = await command(['task-xml', '--config', configFile]);
  assert.equal(text.code, 0);
  assert.ok(text.out.join('\n').includes('<Task'), 'text mode prints the XML on stdout');
  assert.deepEqual(text.err, [PIN_WARNING]);
  writeFileSync(join(app, 'manifest.json'), '{}\n');
  const pinned = await command(['task-xml', '--config', configFile, '--json']);
  assert.equal(pinned.code, 0);
  assert.equal(JSON.parse(pinned.out.join('\n')).pinned, true);
  assert.deepEqual(pinned.err, [], 'no warning for a pinned copy');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC24: the pinned closure, run as a script from a copy of only those files

const CLOSURE = ['tools/cli/sync-launcher-cli.mjs', 'tools/workflow/sync-launcher.mjs', 'tools/workflow/owner-lock.mjs', 'tools/workflow/audit-central-config.mjs',
  'tools/workflow/config-json.mjs', 'tools/workflow/machine-local.mjs'].sort();
function importClosure(entry) {
  const seen = new Set(), builtins = new Set(), queue = [entry];
  while (queue.length) {
    const file = queue.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    const source = readFileSync(join(REPO, file), 'utf8');
    const specifiers = [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/g)].map(match => match[1])
      .concat([...source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)].map(match => match[1]))
      .concat([...source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]));
    for (const spec of specifiers) {
      if (spec.startsWith('node:')) builtins.add(spec);
      else if (spec.startsWith('.')) queue.push(relative(REPO, resolve(REPO, dirname(file), spec)).replaceAll('\\', '/'));
      else assert.fail(file + ' imports a bare package: ' + spec);
    }
  }
  return { files: [...seen].sort(), builtins };
}

test('AC24: the static import closure of sync-launcher-cli.mjs is exactly the six pinned files plus node: builtins', () => {
  const { files, builtins } = importClosure('tools/cli/sync-launcher-cli.mjs');
  assert.deepEqual(files, CLOSURE);
  assert.ok(builtins.size > 0 && [...builtins].every(name => name.startsWith('node:')));
});

test('AC24: sync-launcher-cli.mjs runs as a script from a copy of only those six files (status, task-xml and an unconfigured run)', { timeout: 120000 }, async t => {
  const app = tempDir(t, 'kordrun-launcher-app-');
  for (const file of CLOSURE) { mkdirSync(dirname(join(app, file)), { recursive: true }); cpSync(join(REPO, file), join(app, file)); }
  const home = tempDir(t, 'kordrun-launcher-home-');
  const configFile = join(home, 'sync-launcher.json');
  writeFileSync(configFile, JSON.stringify({ schema_version: 1, projects: [{ name: 'a', cwd: home, node: process.execPath, runtime: join(home, 'runtime.mjs') }] }));
  const run = (args, env = {}) => new Promise(resolvePromise => {
    const child = spawn(process.execPath, [join(app, 'tools', 'cli', 'sync-launcher-cli.mjs'), ...args], { cwd: home, env: { ...process.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.on('close', code => resolvePromise({ code, stdout, stderr }));
  });
  const status = await run(['status', '--config', configFile, '--json']);
  assert.equal(status.code, 4, 'no run recorded yet is stale: ' + status.stdout + status.stderr);
  const parsed = JSON.parse(status.stdout);
  assert.equal(parsed.kind, 'kordrun-sync-launcher-status');
  assert.equal(parsed.stale, true);
  const missing = await run(['status', '--config', join(home, 'nothing.json'), '--json']);
  assert.equal(missing.code, 3, missing.stdout + missing.stderr);
  const xml = await run(['task-xml', '--config', configFile, '--json'], { SystemRoot: 'C:\\Windows' });
  if (process.platform === 'win32') {
    assert.equal(xml.code, 0, xml.stdout + xml.stderr);
    assert.equal(JSON.parse(xml.stdout).pinned, false, 'a copy without manifest.json is not pinned');
    assert.equal(xml.stderr.trim(), PIN_WARNING, 'and the script warns once on stderr');
    writeFileSync(join(app, 'manifest.json'), '{}\n');
    const pinnedRun = await run(['task-xml', '--config', configFile, '--json'], { SystemRoot: 'C:\\Windows' });
    assert.equal(pinnedRun.code, 0, pinnedRun.stdout + pinnedRun.stderr);
    assert.equal(JSON.parse(pinnedRun.stdout).pinned, true, 'with manifest.json at the copy\'s root it is pinned');
    assert.equal(pinnedRun.stderr.trim(), '', 'without a warning');
    const rendered = JSON.parse(xml.stdout).xml;
    assert.ok(rendered.includes(join(app, 'tools', 'cli', 'sync-launcher-cli.mjs').replace(/&/g, '&amp;')), 'the action points at the copy it runs from');
  }
  const invalid = await run(['run', '--config', join(home, 'nothing.json')]);
  assert.equal(invalid.code, 2, 'a missing config is exit 2: ' + invalid.stdout + invalid.stderr);
  assert.equal(readdirSync(home).filter(name => name !== 'sync-launcher.json').length, 0, 'the commands created nothing next to the config');
});

test('notify-test sends one toast through the injected notifier and touches no state', async t => {
  const { syncLauncherCommand } = await import('../tools/cli/sync-launcher-cli.mjs');
  const sent = [], out = [];
  const home = tempDir(t, 'kordrun-launcher-home-');
  const code = await syncLauncherCommand(['notify-test', '--json'], { notify: async message => { sent.push(message); return { ok: true, code: null }; }, out: line => out.push(line), err: () => {}, env: { ...process.env, LOCALAPPDATA: home } });
  assert.equal(code, 0);
  assert.equal(sent.length, 1);
  assert.equal(JSON.parse(out.join('\n')).ok, true);
  assert.deepEqual(readdirSync(home), []);
  const failed = await syncLauncherCommand(['notify-test', '--json'], { notify: async () => ({ ok: false, code: 'powershell-missing' }), out: () => {}, err: () => {} });
  assert.equal(failed, 1);
});

// =====================================================================================================================
// Follow-up F001 (decision 001): per-task conditions (F1), failures before launcher.lock is held (F2) and blocked documents (F3).
// Whole launcher runs with a fake clock, fake runtime, fake probe, fake WSL and fake notifier in isolated temporary folders;
// the one real-store test runs the real runtime as a child process against a loopback service in a temporary store. The tests
// assert health, incident status, notification kinds and times, exit codes, counts and files, not the shape of the state.
// =====================================================================================================================

const kindOf = title => (/lock cleared/i.test(title) ? 'lock-cleared' : /recover/i.test(title) ? 'recovery' : /still failing|reminder/i.test(title) ? 'reminder' : /needs attention/i.test(title) ? 'incident' : 'other');
const at = (from, to, step = 5) => Array.from({ length: Math.floor((to - from) / step) + 1 }, (_, index) => from + index * step);
const DOWN = () => ({ ok: false, status: null, code: 'ECONNREFUSED' });
const UP = () => ({ ok: true, status: 200, code: null });
const docs = count => ({ ...SYNCED, documents: count });

/** One task of a `sync --all` answer: synced, unreachable, busy (a live lock), not-reached, budget-progress or blocked. */
function tk(task, state, { pending = 12, token = 'tok-' + task, blocked = 0, success = null } = {}) {
  switch (state) {
    case 'synced': return syncTask({ task, pending: { ...SYNCED, blocked }, pending_before: { ...SYNCED, blocked } });
    case 'unreachable': return syncTask({ task, status: 'offline', category: 'service-unreachable', reason: 'network', pending: docs(pending), pending_before: docs(pending), ...(success ? { last_success_at: success } : {}) });
    case 'busy': return syncTask({ task, status: 'busy', category: 'busy', reason: 'lock-held', lock: { token, verdict: 'live' }, pending: docs(pending), pending_before: docs(pending), ...(success ? { last_success_at: success } : {}) });
    case 'not-reached': return { task, status: 'pending', category: 'budget', reason: 'deadline', not_reached: true };
    case 'budget-progress': return syncTask({ task, status: 'pending', category: 'budget', reason: 'deadline', pending: docs(pending), pending_before: docs(pending + 3),
      progress: { batches: 1, documents: 3, revisions: 0, requests: 0 } });
    default: throw new Error('unknown task state ' + state);
  }
}

/** A rig whose fake runtime answers each project's `sync --all` from `tasksAt(project, minute)` and whose probe follows `probeAt(minute)`. */
function sceneRig(t, { projects = ['alpha'], tasksAt, probeAt = () => true, uptimeAt = null, ...options }) {
  let rg;
  const minuteNow = () => Math.round((rg.clock.now - T0) / MIN);
  const script = (argv, { cwd }) => {
    const tasks = tasksAt(basename(cwd), minuteNow());
    return { exitCode: tasks.every(item => item.status === 'synced') ? 0 : 1, stdout: JSON.stringify(syncOut(tasks)) };
  };
  rg = rig(t, { projects, script, probe: () => (probeAt(minuteNow()) ? UP() : DOWN()), ...(uptimeAt ? { uptimeMs: () => uptimeAt(minuteNow()) } : {}), ...options });
  return rg;
}
/** Runs the launcher at each absolute minute; records exit code, run health, incident status and the toasts of each run. */
async function timeline(rg, minutes) {
  const steps = [];
  for (const min of minutes) {
    const before = rg.calls.notifies.length;
    const result = await rg.run(T0 + min * MIN - rg.clock.now);
    const sent = rg.calls.notifies.slice(before);
    steps.push({ min, exit: result.exitCode, health: result.latest?.health, incident: result.latest?.incident?.status, sent, kinds: sent.map(item => kindOf(item.title)), latest: result.latest });
  }
  return steps;
}
const toasts = steps => steps.filter(step => step.sent.length).map(step => [step.min, ...step.kinds]);

// ---------------------------------------------------------------------------------------------------------------------
// F1 (AC-F1): conditions per task, unresolved from the first sighting, the threshold applied once, only observed resolution closes

test('F1 reviewer scenario: unreachable for 30 minutes, then busy behind a live lock with the probe back: no recovery notice, one incident notice at 30 minutes, none at 95', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => [tk('work/audit/a', 'synced'), tk('work/audit/b', min <= 30 ? 'unreachable' : 'busy')], probeAt: min => min >= 35 });
  const steps = await timeline(rg, at(0, 95));
  assert.deepEqual(toasts(steps), [[30, 'incident']], 'restored connectivity alone is not recovery, and the busy task does not start a second incident: ' + JSON.stringify(toasts(steps)));
  assert.equal(steps.find(step => step.min === 30).sent[0].title, 'Kordrun audit sync needs attention');
  for (const step of steps.filter(item => item.min >= 30)) assert.equal(step.incident, 'open', 'minute ' + step.min);
  assert.notEqual(steps.find(step => step.min === 35).health, 'healthy', 'a synced sibling does not make a run with a busy task healthy');
});

test('F1 one task continuously busy behind a live lock: the incident notice comes at 30 minutes (the threshold is applied once), not at 60', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk('work/audit/b', 'busy')] });
  const steps = await timeline(rg, at(0, 70));
  assert.deepEqual(toasts(steps), [[30, 'incident']], JSON.stringify(toasts(steps)));
  assert.notEqual(steps[0].health, 'healthy', 'busy is unresolved from its first sighting');
});

test('F1 two projects: a project that is synced never masks the other one that is busy: no run is healthy and the incident notice comes at 30 minutes', async t => {
  const rg = sceneRig(t, { projects: ['alpha', 'beta'], tasksAt: project => (project === 'alpha' ? [tk('work/audit/a1', 'synced')] : [tk('work/audit/b1', 'busy')]) });
  const steps = await timeline(rg, at(0, 40));
  assert.ok(steps.every(step => step.health !== 'healthy'), 'run healths: ' + steps.map(step => step.health));
  assert.deepEqual(toasts(steps), [[30, 'incident']], JSON.stringify(toasts(steps)));
});

test('F1 task order that changes every run (as the runtime rotates it) keeps both busy tasks one continuous condition: one incident notice at 30 minutes, none after', async t => {
  let run = 0;
  const rg = sceneRig(t, { tasksAt: () => { run += 1; const list = [tk('work/audit/x', 'busy', { token: 'tx' }), tk('work/audit/y', 'busy', { token: 'ty' })]; return run % 2 ? list : list.reverse(); } });
  const steps = await timeline(rg, at(0, 150));
  assert.deepEqual(toasts(steps), [[30, 'incident']], JSON.stringify(toasts(steps)));
  assert.ok(steps.filter(step => step.min >= 30).every(step => step.incident === 'open'));
});

test('F1 a changing failure category keeps continuity: unreachable then busy from minute 20 still opens at 30 minutes, alone and with a synced sibling', async t => {
  for (const withSibling of [false, true]) {
    const rg = sceneRig(t, { tasksAt: (project, min) => [...(withSibling ? [tk('work/audit/a', 'synced')] : []), tk('work/audit/b', min < 20 ? 'unreachable' : 'busy')] });
    const steps = await timeline(rg, at(0, 60));
    assert.deepEqual(toasts(steps), [[30, 'incident']], (withSibling ? 'with a synced sibling: ' : 'alone: ') + JSON.stringify(toasts(steps)));
  }
});

test('F1 a busy lock whose holder is uploading (acknowledged uploads: last_success_at keeps advancing and the pending count falls) is progress and never opens an incident', async t => {
  const busyDrain = sceneRig(t, { tasksAt: (project, min) => [tk('work/audit/b', 'busy', { pending: 1000 - min * 3, success: iso(T0 + min * MIN) })] });
  const first = await timeline(busyDrain, at(0, 240));
  assert.deepEqual(toasts(first), [], 'a busy lock whose holder keeps acknowledging uploads is progress: ' + JSON.stringify(toasts(first)));
  assert.ok(first.every(step => step.incident === 'ok' && !['failed', 'stalled'].includes(step.health)), 'health and incident stay ok');
});

test('F1 a budget drain with progress and tasks the deadline did not reach (rotating order) never opens an incident', async t => {
  let run = 0;
  const budgetDrain = sceneRig(t, { tasksAt: () => { run += 1; const list = [tk('work/audit/x', 'budget-progress'), tk('work/audit/y', 'not-reached')]; return run % 2 ? list : list.reverse(); } });
  const second = await timeline(budgetDrain, at(0, 240));
  assert.deepEqual(toasts(second), []);
  assert.ok(second.every(step => step.incident === 'ok' && !['failed', 'stalled'].includes(step.health)));
});

test('F1 partial recovery keeps the incident open and genuine recovery sends exactly one recovery notice: a task that is still busy is not resolved by its sibling or the probe', async t => {
  const rg = sceneRig(t, {
    tasksAt: (project, min) => [tk('work/audit/b', min <= 30 ? 'unreachable' : 'synced'), tk('work/audit/c', min <= 30 ? 'unreachable' : min < 60 ? 'busy' : 'synced')],
    probeAt: min => min >= 35,
  });
  const steps = await timeline(rg, at(0, 85));
  assert.deepEqual(toasts(steps), [[30, 'incident'], [60, 'recovery']], JSON.stringify(toasts(steps)));
  assert.equal(steps.find(step => step.min === 60).sent[0].title, 'Kordrun audit sync recovered');
  for (const step of steps.filter(item => item.min >= 30 && item.min < 60)) assert.equal(step.incident, 'open', 'minute ' + step.min);
  assert.equal(steps.find(step => step.min === 60).incident, 'ok');
});

test('F1 an incident that was never notified closes silently when its task resolves, and a busy episode shorter than the threshold says nothing', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => [tk('work/audit/b', min <= 20 ? 'busy' : 'synced')] });
  const steps = await timeline(rg, at(0, 60));
  assert.deepEqual(toasts(steps), []);
  assert.ok(steps.filter(step => step.min >= 25).every(step => step.incident === 'ok'));
});

test('F1 unchanged rules still hold in whole runs: a reminder every 6 hours, a failed toast is retried on the next run and not duplicated, boot grace delays the notice', async t => {
  const failing = () => [tk('work/audit/b', 'unreachable')];
  const reminders = sceneRig(t, { tasksAt: failing, probeAt: () => false });
  assert.deepEqual(toasts(await timeline(reminders, at(0, 400))), [[30, 'incident'], [390, 'reminder']], 'incident at 30 minutes, one reminder 6 hours later');
  let attempts = 0;
  const retried = sceneRig(t, { tasksAt: failing, notify: () => (++attempts === 1 ? { ok: false, code: 'powershell-missing' } : { ok: true, code: null }) });
  const retry = await timeline(retried, at(0, 60));
  assert.deepEqual(toasts(retry), [[30, 'incident'], [35, 'incident']], 'the failed toast is retried once on the next run: ' + JSON.stringify(toasts(retry)));
  assert.equal(retry.find(step => step.min === 30).latest.notification_pending, true);
  assert.equal(retry.find(step => step.min === 35).latest.notification_pending, false);
  const grace = sceneRig(t, { tasksAt: failing, uptimeAt: min => (min - 22) * MIN });
  assert.deepEqual(toasts(await timeline(grace, at(0, 50))), [[35, 'incident']], 'at minute 30 the machine had been up 8 minutes, so the notice waits for the 10 minute grace');
});

// ---------------------------------------------------------------------------------------------------------------------
// F2 (AC-F2): failures before launcher.lock is held

const foreignLockText = (rg, over = {}) => {
  mkdirSync(rg.root, { recursive: true });
  const record = { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND, deps: rg.lockDeps }), pid: 987654, token: 'foreign-token',
    machine: { platform: 'plan9', host_hash: 'f'.repeat(16), boot_id: null, pid_namespace: null }, ...over };
  const text = JSON.stringify(record) + '\n';
  writeFileSync(join(rg.root, 'launcher.lock'), text);
  return text;
};
/** A rig with the real owner lock on a fake clock, retention 10 runs. */
function lockRig(t, options = {}) {
  const rg = rig(t, { realLock: true, config: { retention: { days: 14, max_runs: 10 } }, ...options });
  rg.lockDeps = ownerLockDeps({ now: () => rg.clock.now, monotonic: () => rg.clock.mono });
  rg.deps.lockDeps = rg.lockDeps;
  return rg;
}
const alertFiles = rg => { try { return readdirSync(join(rg.root, 'alerts')).sort(); } catch { return []; } };
const logCount = rg => readdirSync(join(rg.root, 'logs')).length;
async function lockTimeline(rg, minutes) {
  const steps = [];
  for (const min of minutes) {
    const before = rg.calls.notifies.length;
    const result = await rg.run(T0 + min * MIN - rg.clock.now);
    steps.push({ min, exit: result.exitCode, latest: result.latest, sent: rg.calls.notifies.slice(before), logs: logCount(rg) });
  }
  return steps;
}

test('F2 an unverifiable launcher.lock over 16 runs: exit 5 every run, nothing probed or synced, one notice after the threshold, logs bounded by max_runs, lock and state untouched', async t => {
  const rg = lockRig(t);
  const planted = foreignLockText(rg);
  const steps = await lockTimeline(rg, at(0, 75));
  assert.equal(steps.length, 16);
  const { diagnostic } = steps[0].latest.lock;
  assert.equal(diagnostic.stage, 'owner-check');
  assert.equal(diagnostic.verdict, 'unverifiable');
  assert.ok(!JSON.stringify(diagnostic).includes(JSON.parse(planted).token));
  assert.deepEqual(steps.map(step => step.exit), steps.map(() => 5), 'every run exits 5');
  assert.equal(rg.calls.probes, 0, 'a run that does not hold the lock never probes');
  assert.equal(rg.calls.spawns.length, 0, 'and never syncs');
  assert.equal(rg.calls.wsl.length, 0, 'and never touches the unit');
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.min, step.sent.length]), [[30, 1]], 'one notice, at the threshold');
  assert.equal(steps.find(step => step.min === 30).sent[0].title, 'Kordrun sync launcher needs attention');
  assert.ok(alertFiles(rg).some(name => /^prelock-.+\.since$/.test(name)), 'the first blocked run publishes the since marker: ' + alertFiles(rg));
  assert.ok(!alertFiles(rg).some(name => name.endsWith('.notifying')), 'and no claim is left behind');
  assert.ok(!steps.find(step => step.min === 30).sent[0].body.includes(rg.dir), 'the notice names no path');
  assert.ok(steps.every(step => step.logs <= 10), 'run logs are bounded by retention.max_runs on every path: ' + steps.map(step => step.logs));
  assert.equal(readFileSync(join(rg.root, 'launcher.lock'), 'utf8'), planted, 'the lock is never taken over or removed');
  for (const name of ['state.json', 'sync-latest.json', 'history.jsonl']) assert.ok(!existsSync(join(rg.root, name)), name + ' is written by the lock holder only');
  assert.ok(alertFiles(rg).some(name => name.startsWith('prelock-') && name.endsWith('.notified')), 'the notice is recorded in the alerts ledger: ' + alertFiles(rg));
});

test('F2 reminders for a blocked launcher.lock come every 6 hours, not before', async t => {
  const rg = lockRig(t);
  foreignLockText(rg);
  const steps = await lockTimeline(rg, at(0, 395));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.min, step.sent.length]), [[30, 1], [390, 1]]);
  assert.equal(steps.find(step => step.min === 390).sent[0].title, 'Kordrun sync launcher is still failing');
  assert.ok(alertFiles(rg).some(name => /^prelock-.+\.reminder-1$/.test(name)), 'the reminder is recorded as reminder-1: ' + alertFiles(rg));
  assert.ok(steps.every(step => step.exit === 5 && step.logs <= 10));
});

test('F2 a live launcher.lock older than the longest possible run is stuck: exit 5 and one notice', async t => {
  const stuck = lockRig(t);
  foreignLockText(stuck, { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND, deps: stuck.lockDeps }), created_at: iso(T0 - 3 * HOUR), token: 'stuck-token' });
  const steps = await lockTimeline(stuck, at(0, 40));
  assert.ok(steps.every(step => step.exit === 5), 'exit codes ' + steps.map(step => step.exit));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.min, step.sent.length]), [[10, 1]], 'decision 003 R2: the ledger time is the lock creation (3 h ago), so the notice is due at the third keyed run');
  assert.equal(stuck.calls.spawns.length, 0);
  const notice = steps.flatMap(step => step.sent)[0].body;
  assert.match(notice, /verify the scheduled task and process identity/i);
  assert.doesNotMatch(notice, /end that process/i);
  const since = alertFiles(stuck).find(name => name.endsWith('.since'));
  assert.ok(since && Math.abs(Date.parse(readFileSync(join(stuck.root, 'alerts', since), 'utf8').trim()) - (T0 - 3 * HOUR)) <= 2000, 'the since marker is the lock creation time');
});

test('F2 legitimate overlap with a live, recent launcher (a run still in progress) stays exit 0 with no notice and no ledger entry', async t => {
  const busy = lockRig(t);
  let reached = false, release;
  const gate = new Promise(resolvePromise => { release = resolvePromise; });
  busy.deps.probeHealth = async () => { reached = true; await gate; return UP(); };
  const first = busy.run();
  await until(() => reached, 'the first run to hold the lock at its gate');
  for (let index = 0; index < 6; index++) {
    busy.clock.now += MIN; busy.clock.mono += MIN;
    const second = await runLauncher({ config: busy.config, deps: { ...busy.deps, pid: 4300 + index } });
    assert.equal(second.exitCode, 0, 'legitimate overlap exits 0');
    assert.equal(second.latest.health, 'overlap');
  }
  assert.deepEqual(busy.calls.notifies, [], 'and notifies nobody');
  assert.deepEqual(alertFiles(busy).filter(name => name.startsWith('prelock-')), [], 'and leaves no ledger entry');
  release();
  assert.equal((await first).latest.health, 'healthy');
});

test('F2 a filesystem error on launcher.lock (it is a directory) is not overlap: exit 5 each run, one notice, the directory untouched', async t => {
  const rg = lockRig(t);
  mkdirSync(join(rg.root, 'launcher.lock'), { recursive: true });
  const steps = await lockTimeline(rg, at(0, 40));
  assert.ok(steps.every(step => step.exit === 5), 'exit codes ' + steps.map(step => step.exit));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.min, step.sent.length]), [[30, 1]]);
  assert.equal(statSync(join(rg.root, 'launcher.lock')).isDirectory(), true);
  assert.deepEqual(readdirSync(join(rg.root, 'launcher.lock')), []);
  assert.ok(steps.every(step => step.logs <= 10));
});

test('F2 lock recovery: the next holder sends exactly one recovery notice and clears the ledger; a failed recovery toast keeps the ledger and is retried; a lock that never reached the threshold recovers silently', async t => {
  const notified = lockRig(t);
  foreignLockText(notified);
  await lockTimeline(notified, at(0, 35));
  assert.equal(notified.calls.notifies.length, 1);
  rmSync(join(notified.root, 'launcher.lock'));
  const after = await lockTimeline(notified, at(40, 55));
  assert.equal(after[0].exit, 0, 'the holder run completes normally');
  assert.deepEqual(after.filter(step => step.sent.length).map(step => [step.min, step.sent.length, kindOf(step.sent[0].title)]), [[40, 1, 'recovery']], 'exactly one recovery notice');
  assert.deepEqual(alertFiles(notified).filter(name => name.startsWith('prelock-')), [], 'the ledger is cleared');
  let attempts = 0;
  const retried = lockRig(t, { notify: message => (/recover/i.test(message.title) && ++attempts === 1 ? { ok: false, code: 'powershell-missing' } : { ok: true, code: null }) });
  foreignLockText(retried);
  await lockTimeline(retried, at(0, 35));
  rmSync(join(retried.root, 'launcher.lock'));
  const tries = await lockTimeline(retried, at(40, 55));
  assert.deepEqual(tries.filter(step => step.sent.length).map(step => [step.min, kindOf(step.sent[0].title)]), [[40, 'recovery'], [45, 'recovery']], 'the failed recovery toast is retried by the next holder run');
  assert.deepEqual(alertFiles(retried).filter(name => name.startsWith('prelock-')), [], 'and the ledger is cleared after the successful retry');
  const quiet = lockRig(t);
  foreignLockText(quiet);
  await lockTimeline(quiet, at(0, 10));
  assert.ok(alertFiles(quiet).some(name => name.startsWith('prelock-')), 'a young blocked lock is tracked');
  rmSync(join(quiet.root, 'launcher.lock'));
  const silent = await lockTimeline(quiet, at(15, 25));
  assert.deepEqual(silent.flatMap(step => step.sent), [], 'no notice was ever sent, so no recovery notice');
  assert.deepEqual(alertFiles(quiet).filter(name => name.startsWith('prelock-')), [], 'and the tracking entries are removed');
});

test('F2 two non-holder runs that reach the threshold at the same moment send one notice between them', async t => {
  const rg = lockRig(t);
  foreignLockText(rg);
  await lockTimeline(rg, at(0, 25));
  assert.equal(rg.calls.notifies.length, 0);
  rg.clock.now = T0 + 30 * MIN; rg.clock.mono += 30 * MIN;
  const both = await Promise.all([5001, 5002].map(pid => runLauncher({ config: rg.config, deps: { ...rg.deps, pid } })));
  assert.deepEqual(both.map(item => item.exitCode), [5, 5]);
  assert.equal(rg.calls.notifies.length, 1, 'the ledger deduplicates the notice across concurrent runs');
  const later = await lockTimeline(rg, at(35, 45));
  assert.deepEqual(later.flatMap(step => step.sent), [], 'and later runs do not repeat it');
});

test('F2 a notice that fails to send is not recorded as sent: the next non-holder run retries it', async t => {
  let attempts = 0;
  const rg = lockRig(t, { notify: () => (++attempts === 1 ? { ok: false, code: 'powershell-missing' } : { ok: true, code: null }) });
  foreignLockText(rg);
  const steps = await lockTimeline(rg, at(0, 45));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => step.min), [30, 35], 'one failed attempt, then one retry, then nothing');
  assert.equal(rg.calls.notifies.length, 2);
});

test('F2 status shows the blocked launcher.lock: exit 4, a launcher_lock block with verdict, reason, holder, since and notified, health from the failed run; it disappears after recovery', async t => {
  const rg = lockRig(t);
  foreignLockText(rg);
  await lockTimeline(rg, at(0, 10));
  let status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.equal(status.exitCode, 4, 'a pre-lock condition is exit 4 from the first blocked run');
  assert.equal(status.status.launcher_lock.verdict, 'unverifiable');
  assert.equal(status.status.launcher_lock.diagnostic.stage, 'owner-check');
  assert.equal(status.status.launcher_lock.reason, 'another-machine-or-os');
  assert.equal(status.status.launcher_lock.holder_pid, 987654);
  assert.equal(typeof status.status.launcher_lock.since, 'string');
  assert.ok(!status.status.launcher_lock.notified, 'not notified yet');
  assert.ok(typeof status.status.health === 'string' && status.status.health !== 'healthy', 'health comes from the blocked run: ' + status.status.health);
  await lockTimeline(rg, at(15, 35));
  status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.equal(status.exitCode, 4);
  assert.equal(status.status.launcher_lock.notified, true);
  rmSync(join(rg.root, 'launcher.lock'));
  await lockTimeline(rg, [40, 45]);
  status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.ok(!status.status.launcher_lock?.verdict, 'no launcher_lock condition after recovery');
  assert.equal(status.exitCode, 0);
});

test('F2 through the CLI: run exits 5 on a blocked launcher.lock and status --json carries the launcher_lock block with exit 4', async t => {
  const home = tempDir(t, 'kordrun-launcher-cli-');
  const root = join(home, 'state');
  mkdirSync(root, { recursive: true });
  const configFile = join(home, 'sync-launcher.json');
  writeFileSync(configFile, JSON.stringify({ schema_version: 1, state_dir: root, projects: [{ name: 'a', cwd: home, node: process.execPath, runtime: join(home, 'runtime.mjs') }] }));
  writeFileSync(join(root, 'launcher.lock'), JSON.stringify({ ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND }), pid: 987654, token: 'foreign-token',
    machine: { platform: 'plan9', host_hash: 'f'.repeat(16), boot_id: null, pid_namespace: null } }) + '\n');
  const out = [], toastsSent = [];
  const deps = { out: line => out.push(line), err: () => {}, env: { ...process.env, LOCALAPPDATA: home, APPDATA: home, KORDRUN_REQUIRE_OVERRIDES: '1' },
    launcherDeps: { notify: async message => { toastsSent.push(message); return { ok: true, code: null }; }, probeHealth: async () => UP(), spawn: () => { throw new Error('a blocked run never spawns'); }, wslExec: async () => ({ status: null }) } };
  assert.equal(await syncLauncherCommand(['run', '--config', configFile, '--json'], deps), 5);
  assert.deepEqual(toastsSent, [], 'one run is below the threshold');
  out.length = 0;
  assert.equal(await syncLauncherCommand(['status', '--config', configFile, '--json'], deps), 4);
  assert.equal(JSON.parse(out.join('\n')).launcher_lock.verdict, 'unverifiable');
});

// ---------------------------------------------------------------------------------------------------------------------
// F3 (AC-F3): blocked documents

const BLOCKED = size => [{ path: 'big.bin', size, reason: 'too-large' }];
const legacyEntry = (task, { pending = 0, blocked = [] } = {}) => ({ task, pending_documents: Array.from({ length: pending }, (_, index) => 'doc-' + index), pending_revisions: 0, pending_requests: 0, outbox_batches: 0, blocked });
const legacyStatus = entries => ({ kind: 'kordrun-audit-sync-status', tasks: entries });

test('F3 unit: blockedSum counts blocked documents in both formats and pendingSum stays the uploadable backlog', () => {
  assert.equal(typeof launcher.blockedSum, 'function', 'blockedSum is exported next to pendingSum');
  assert.equal(launcher.blockedSum({ ...SYNCED, blocked: 2 }), 2, 'new format: a count');
  assert.equal(launcher.blockedSum(legacyEntry('t', { blocked: BLOCKED(2097153) })), 1, 'legacy format: a list');
  assert.equal(launcher.blockedSum(SYNCED), 0);
  assert.equal(launcher.blockedSum(null), 0);
  assert.equal(pendingSum({ ...SYNCED, documents: 1, blocked: 2 }), 1, 'blocked documents are not uploadable pending');
  assert.equal(pendingSum(legacyEntry('t', { pending: 3, blocked: BLOCKED(2097153) })), 3);
});

test('F3 unit (new format): a task with blocked documents is blocked and stalled, never healthy, whatever its siblings or progress do; a rejection still ranks above it', () => {
  const classify = tasks => classifyProject(syncOut(tasks), { exitCode: tasks.every(item => item.status === 'synced') ? 0 : 1, nowMs: T0 });
  const alone = classify([tk('work/audit/a', 'synced', { blocked: 1 })]);
  assert.deepEqual([alone.category, alone.health, alone.pending_after], ['blocked', 'stalled', 0], 'category blocked, health stalled, nothing uploadable pending');
  const sibling = classify([tk('work/audit/a', 'synced'), tk('work/audit/b', 'synced', { blocked: 2 })]);
  assert.deepEqual([sibling.category, sibling.health], ['blocked', 'stalled'], 'a synced sibling does not hide it');
  const draining = classify([tk('work/audit/a', 'budget-progress'), tk('work/audit/b', 'synced', { blocked: 1 })]);
  assert.equal(draining.health, 'stalled', 'progress elsewhere does not clear a blocked document');
  const rejected = classify([tk('work/audit/a', 'synced', { blocked: 1 }), syncTask({ task: 'work/audit/b', status: 'rejected', category: 'rejected', reason: 'hash-mismatch' })]);
  assert.equal(rejected.health, 'failed', 'blocked stays distinct from a rejection, which ranks above it');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [{ health: alone.health, progress: alone.progress }] }).health, 'stalled');
});

test('F3 unit (legacy format): blocked documents in sync status make the project blocked and stalled, even when every uploadable task synced; blocked-only tasks are never planned', () => {
  const run = (task, output = { status: 'synced' }) => ({ task, output, exitCode: 0, watchdogKilled: false, spawnError: null, attempted_at: iso(T0) });
  const blockedOnly = classifyProject({ status_before: legacyStatus([legacyEntry('work/audit/a', { blocked: BLOCKED(2097153) })]), status_after: null, runs: [], status_error: null }, { legacy: true, nowMs: T0 });
  assert.deepEqual([blockedOnly.category, blockedOnly.health, blockedOnly.pending_before], ['blocked', 'stalled', 0]);
  const mixed = classifyProject({ status_before: legacyStatus([legacyEntry('work/audit/a', { pending: 2 }), legacyEntry('work/audit/b', { blocked: BLOCKED(2097153) })]),
    status_after: legacyStatus([legacyEntry('work/audit/a'), legacyEntry('work/audit/b', { blocked: BLOCKED(2097153) })]), runs: [run('work/audit/a')], status_error: null }, { legacy: true, nowMs: T0 });
  assert.deepEqual([mixed.category, mixed.health], ['blocked', 'stalled'], 'the synced task does not hide the blocked one');
  const plan = legacyPlan(legacyStatus([legacyEntry('work/audit/a', { blocked: BLOCKED(2097153) }), legacyEntry('work/audit/b', { pending: 2, blocked: BLOCKED(2097153) }), legacyEntry('work/audit/c', { blocked: BLOCKED(5000000) })]), {}, T0);
  assert.deepEqual(plan, [{ task: 'work/audit/b', pending: 2 }], 'only tasks with uploadable pending are planned, counted without the blocked documents');
});

test('F3 whole runs (new format): a blocked document opens an incident at 30 minutes with guidance, is reported per project, and only an observed count of 0 recovers it', async t => {
  const rg = sceneRig(t, { projects: ['alpha'], tasksAt: (project, min) => (min <= 30 ? [tk('work/audit/a', 'synced', { blocked: 1 }), tk('work/audit/y', 'synced')]
    : min <= 45 ? [tk('work/audit/a', 'not-reached'), tk('work/audit/y', 'budget-progress')] : [tk('work/audit/a', 'synced'), tk('work/audit/y', 'synced')]) });
  const steps = await timeline(rg, at(0, 60));
  assert.deepEqual(toasts(steps), [[30, 'incident'], [50, 'recovery']], 'a not-reached run has no counts and keeps the condition; progress elsewhere does not clear it: ' + JSON.stringify(toasts(steps)));
  assert.match(steps.find(step => step.min === 30).sent[0].body, /runtime sync status/, 'guidance names the command that lists the blocked documents');
  assert.match(steps.find(step => step.min === 30).sent[0].body, /2 MiB|split|move|rename/i);
  const first = steps[0].latest.projects[0];
  assert.deepEqual([first.category, first.health, first.pending_after, first.blocked], ['blocked', 'stalled', 0, 1]);
  assert.equal(JSON.parse(readFileSync(join(rg.root, 'history.jsonl'), 'utf8').split('\n').filter(Boolean)[0]).projects[0].blocked, 1, 'history carries the blocked count');
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.ok(Object.hasOwn(status.status.projects[0], 'blocked'), 'status carries it too');
});

test('F3 whole runs (legacy runtime): a blocked-only task is visible, stalled and notified, and is never spawned', async t => {
  const calls = [];
  const script = argv => {
    if (argv.includes('--deadline-seconds')) return USAGE_REFUSAL();
    calls.push(argv.slice(2).join(' '));
    if (argv[3] === 'status') return { exitCode: 0, stdout: JSON.stringify(legacyStatus([legacyEntry('work/audit/a', { blocked: BLOCKED(2097153) })])) };
    return { exitCode: 0, stdout: JSON.stringify({ kind: 'kordrun-audit-sync', task: argv[argv.length - 1], status: 'synced', pending: { ...SYNCED, blocked: 1 }, last_success_at: null, last_error: null }) };
  };
  const rg = rig(t, { script });
  const steps = await timeline(rg, at(0, 40));
  assert.ok(calls.every(call => call === 'sync status'), 'only sync status is run, never sync <task>: ' + [...new Set(calls)]);
  assert.equal(steps[0].latest.projects[0].legacy, true);
  assert.deepEqual([steps[0].latest.projects[0].category, steps[0].latest.projects[0].health], ['blocked', 'stalled']);
  assert.deepEqual(toasts(steps), [[30, 'incident']], JSON.stringify(toasts(steps)));
});

/** A minimal loopback audit service: acknowledges every batch and counts requests (the real fake lives in tests/audit-sync.test.mjs). */
async function loopbackService(t) {
  const state = { requests: [], posts: [], revisions: new Map() };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      state.requests.push(req.method + ' ' + req.url.split('?')[0]);
      res.writeHead(200, { 'content-type': 'application/json' });
      if (req.method === 'GET') { res.end(req.url.includes('/request-keys') ? JSON.stringify({ source_keys: [], next_after: null }) : JSON.stringify({ documents: [] })); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      state.posts.push(body);
      const documents = body.documents.map(doc => { const revision = (state.revisions.get(doc.path) ?? 0) + 1; state.revisions.set(doc.path, revision); return { path: doc.path, sha256: doc.sha256, revision, new: true }; });
      res.end(JSON.stringify({ batch_id: 'batch-' + state.posts.length, status: 'accepted', documents, records: [], requests: { inserted: body.requests.length, existing: 0 } }));
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }));
  state.url = 'http://127.0.0.1:' + server.address().port;
  return state;
}
const runChildProcess = (args, { cwd, env }) => new Promise(resolvePromise => {
  const child = spawn(process.execPath, args, { cwd, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let stdout = '', stderr = '';
  child.stdout.on('data', chunk => { stdout += chunk; });
  child.stderr.on('data', chunk => { stderr += chunk; });
  child.on('close', status => resolvePromise({ status, stdout, stderr }));
});

test('F3 real store: a 2 MiB + 1 B file in a task tree, the real runtime spawned by the launcher against a loopback service: blocked/stalled, one spawn per run, never uploaded, incident at the third run', { timeout: 240000 }, async t => {
  const config = { ...defaultConfig(), schema_version: 3, audit: { storage: 'central', summary: true } };
  const project = createProject(t, { config, name: 'central' });
  const dir = tempDir(t, 'kordrun-launcher-real-');
  const service = await loopbackService(t);
  const syncDir = join(dir, 'sync store'), credDir = join(dir, 'credentials'), home = join(dir, 'home');
  for (const folder of [credDir, home]) mkdirSync(folder, { recursive: true });
  const central = join(dir, 'audit-central.json');
  writeFileSync(central, JSON.stringify({ schema_version: 1, sync_dir: syncDir, credential_dir: credDir, service_url: service.url }));
  const credential = join(credDir, config.project.id + '.json');
  writeFileSync(credential, JSON.stringify({ schema_version: 1, kind: 'kordrun-audit-credential', project: config.project.id, credential: 'kordrun-ak1.0123456789abcdef.' + 'x'.repeat(43) }), { mode: 0o600 });
  if (process.platform !== 'win32') chmodSync(credential, 0o600);
  // The child's environment: the project fixture's, with every user location redirected into the temporary folder and no KORDRUN_/DAYFLOW_ value of this machine.
  const env = Object.fromEntries(Object.entries(project.env).filter(([name]) => !/^(KORDRUN|DAYFLOW)_/i.test(name)));
  Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), LOCALAPPDATA: join(home, 'Local'), XDG_DATA_HOME: join(home, 'xdg-data'), XDG_CONFIG_HOME: join(home, 'xdg-config'),
    KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: central });
  const started = await runChildProcess([RUNTIME, 'start', 'sync-task', '--prompt-file', project.prompt], { cwd: project.root, env });
  assert.equal(started.status, 0, started.stdout + started.stderr);
  const taskPath = JSON.parse(started.stdout).taskPath;
  const tree = join(syncDir, 'projects', config.project.id, 'tree', ...taskPath.split('/'));
  const baseline = await runChildProcess([RUNTIME, 'sync', taskPath], { cwd: project.root, env });
  assert.equal(baseline.status, 0, baseline.stdout + baseline.stderr);
  const uploadedBefore = service.posts.length;
  writeFileSync(join(tree, 'big.bin'), Buffer.alloc(2 * 1024 * 1024 + 1, 7));
  const direct = await runChildProcess([RUNTIME, 'sync', '--all', '--deadline-seconds', '30'], { cwd: project.root, env });
  assert.equal(direct.status, 0, 'the runtime reports synced with exit 0 although a document is blocked: ' + direct.stdout + direct.stderr);
  const reported = JSON.parse(direct.stdout).tasks.find(item => item.task === taskPath);
  assert.deepEqual([reported.status, reported.category, reported.pending.blocked], ['synced', 'synced', 1], 'the real runtime counts the blocked document: ' + JSON.stringify(reported));
  assert.equal(service.posts.length, uploadedBefore, 'and sends nothing for it');
  // The launcher with the real spawn of the runtime; probe, WSL, notifier and clock are fakes.
  const root = join(dir, 'launcher-state');
  const parsed = parseLauncherConfig(JSON.stringify({ schema_version: 1, interval_minutes: 15, projects: [{ name: 'alpha', cwd: project.root, node: process.execPath, runtime: RUNTIME }] }));
  assert.ok(parsed.config, JSON.stringify(parsed.problems));
  const clock = { now: T0, mono: 1000 };
  const sent = [], argvs = [];
  const real = createDefaultDeps({ root, env, platform: process.platform });
  const deps = { ...real, now: () => clock.now, monotonic: () => clock.mono, pid: 4242, uptimeMs: () => 3 * HOUR, probeHealth: async () => UP(), wslExec: async () => ({ status: null, stdout: '', stderr: '' }),
    notify: async message => { sent.push(message); return { ok: true, code: null }; }, acquireLock: () => ({ held: true, token: 'fake', release() {} }),
    spawn: (argv, options) => { argvs.push(argv.slice(2).join(' ')); return real.spawn(argv, options); } };
  const results = [];
  for (const minute of [0, 15, 30]) {
    clock.now = T0 + minute * MIN; clock.mono = 1000 + minute * MIN;
    results.push(await runLauncher({ config: parsed.config, deps }));
  }
  for (const result of results) {
    const entry = result.latest.projects[0];
    assert.deepEqual([entry.category, entry.health, entry.pending_after, entry.blocked], ['blocked', 'stalled', 0, 1], JSON.stringify(entry));
  }
  assert.deepEqual(argvs, Array(3).fill('sync --all --deadline-seconds 210'), 'one spawn per run: a blocked file is never retried');
  assert.equal(service.posts.length, uploadedBefore, 'the blocked file was never uploaded and nothing else was sent');
  assert.deepEqual(sent.map(message => kindOf(message.title)), ['incident'], 'one incident notice, at the third run (30 minutes)');
  assert.match(sent[0].body, /runtime sync status/);
  assert.ok(!sent[0].body.includes(project.root) && !sent[0].body.includes(dir), 'the notice names no path');
  assert.deepEqual(results.map(result => result.latest.notifications.length), [0, 0, 1]);
});

// =====================================================================================================================
// Follow-up F001, decision 002 (critique dispositions): merged incidents, acknowledged progress, accumulated time, vanished
// tasks, rebuilt state, the notification claim, the configuration limit, unlock and the status details.
// =====================================================================================================================

/** A lock rig (real owner lock on the fake clock) whose fake runtime and probe follow the scene, like sceneRig. */
function sceneLock(t, { tasksAt, probeAt = () => true, ...options }) {
  let rg;
  const minuteNow = () => Math.round((rg.clock.now - T0) / MIN);
  const script = (argv, { cwd }) => {
    const tasks = tasksAt(basename(cwd), minuteNow());
    return { exitCode: tasks.every(item => item.status === 'synced') ? 0 : 1, stdout: JSON.stringify(syncOut(tasks)) };
  };
  rg = lockRig(t, { script, probe: () => (probeAt(minuteNow()) ? UP() : DOWN()), ...options });
  return rg;
}
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise(done => child.on('close', done));
  return pid;
}
const sentOf = steps => steps.filter(step => step.sent.length).map(step => [step.min, ...step.sent.map(item => kindOf(item.title))]);
const logText = rg => readdirSync(join(rg.root, 'logs')).map(name => readFileSync(join(rg.root, 'logs', name), 'utf8')).join('\n');
const A1 = 'work/audit/a', B1 = 'work/audit/b';

// ---------------------------------------------------------------------------------------------------------------------
// B1: one merged incident

test('B1 a blocked launcher.lock is notified, then the lock clears while the service is still down: one "lock cleared" notice, no recovery, the incident stays open, one recovery when the sync resolves', async t => {
  const rg = sceneLock(t, { tasksAt: (project, min) => [tk(A1, min < 105 ? 'unreachable' : 'synced')], probeAt: min => min >= 105 });
  foreignLockText(rg);
  const blocked = await lockTimeline(rg, at(0, 35));
  assert.deepEqual(sentOf(blocked), [[30, 'incident']], 'the lock incident is notified at 30 minutes');
  rmSync(join(rg.root, 'launcher.lock'));
  const open = await lockTimeline(rg, at(40, 100));
  assert.deepEqual(sentOf(open), [[40, 'lock-cleared']], 'exactly one notice: ' + JSON.stringify(sentOf(open)));
  assert.equal(open[0].sent[0].title, 'Kordrun sync launcher lock cleared');
  assert.match(open[0].sent[0].body, /audit sync still needs attention/i);
  assert.ok(open.every(step => step.exit === 0 && step.latest.incident.status === 'open'), 'the incident stays open through the whole outage');
  assert.deepEqual(alertFiles(rg).filter(name => name.startsWith('prelock-')), [], 'the lock markers were merged into the incident and deleted');
  const healed = await lockTimeline(rg, [105, 110]);
  assert.deepEqual(sentOf(healed), [[105, 'recovery']], 'one recovery notice for the merged incident');
  assert.equal(healed[0].latest.incident.status, 'ok');
});

// ---------------------------------------------------------------------------------------------------------------------
// M1: progress is acknowledged uploads only

test('M1 pending that falls without an acknowledged upload is not progress: a busy task whose pending shrinks but nothing was acknowledged opens the incident at 30 minutes', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => [tk(B1, 'busy', { pending: 500 - min * 3 })] });
  assert.deepEqual(toasts(await timeline(rg, at(0, 70))), [[30, 'incident']]);
});

test('M1 a 422 with falling pending is a rejection, not progress: it opens the incident at 30 minutes', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => [syncTask({ task: B1, status: 'rejected', category: 'rejected', reason: 'hash-mismatch', pending: docs(400 - min * 3), pending_before: docs(403 - min * 3) })] });
  assert.deepEqual(toasts(await timeline(rg, at(0, 70))), [[30, 'incident']]);
});

test('M1 a network failure after one acknowledged batch holds the condition: it neither clears an open incident nor counts as an observed failure', async t => {
  const flaky = sceneRig(t, { tasksAt: (project, min) => [{ ...tk(B1, 'unreachable', { success: iso(T0 + min * MIN) }), progress: { batches: 1, documents: 2, revisions: 0, requests: 0 } }] });
  const quiet = await timeline(flaky, at(0, 150));
  assert.deepEqual(toasts(quiet), [], 'a link that fails but uploads something every run is not an incident');
  const held = sceneRig(t, { tasksAt: (project, min) => [min <= 30 ? tk(B1, 'unreachable') : min < 60 ? { ...tk(B1, 'unreachable', { success: iso(T0 + min * MIN) }), progress: { batches: 1, documents: 1, revisions: 0, requests: 0 } } : tk(B1, 'synced')] });
  const steps = await timeline(held, at(0, 70));
  assert.deepEqual(toasts(steps), [[30, 'incident'], [60, 'recovery']], 'the open incident is not cleared by runs that failed after an acknowledged batch: ' + JSON.stringify(toasts(steps)));
  for (const step of steps.filter(item => item.min >= 30 && item.min < 60)) assert.equal(step.incident, 'open', 'minute ' + step.min);
});

test('M1 slow-drain cap: a task that keeps progressing but has not been synced for reminder_hours becomes a stalled condition and opens an incident', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(B1, 'budget-progress', { pending: 50000 })] });
  const steps = await timeline(rg, at(0, 420));
  const sent = sentOf(steps);
  assert.equal(sent.length, 1, 'one notice: ' + JSON.stringify(sent));
  assert.equal(sent[0][1], 'incident');
  assert.ok(sent[0][0] >= 360 && sent[0][0] <= 395, 'it comes once the task has gone 6 hours without a synced observation (and 30 observed minutes): minute ' + sent[0][0]);
  assert.ok(steps.filter(step => step.min < 360).every(step => step.incident === 'ok'), 'nothing before the cap');
});

// ---------------------------------------------------------------------------------------------------------------------
// M2: observed time accumulates across gaps

test('M2 alternating 20 minutes awake and 30 minutes asleep opens the incident after 30 minutes of observed time', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(B1, 'unreachable')] });
  const awake = [];
  for (let start = 0; start < 300; start += 50) awake.push(...at(start, start + 20));
  const steps = await timeline(rg, awake);
  assert.deepEqual(sentOf(steps).slice(0, 1), [[55, 'incident']], 'observed time: 20 minutes in the first block, +5 for the first run after the gap, 30 at minute 55: ' + JSON.stringify(sentOf(steps)));
  assert.equal(sentOf(steps).length, 1, 'and it is one incident');
});

test('M2 a gap of sleep never counts as failure time and never resets the time already observed', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(B1, 'unreachable')] });
  const steps = await timeline(rg, [0, 5, 10, ...at(70, 110)]);
  assert.deepEqual(sentOf(steps), [[85, 'incident']], '10 observed minutes before the gap, 5 for the first run after it, 30 at minute 85: ' + JSON.stringify(sentOf(steps)));
});

// ---------------------------------------------------------------------------------------------------------------------
// M3: vanished tasks, empty listings and removed projects

test('M3 a task with unsent data that vanishes from the listing stays a task-missing condition and is not recovered by its absence; it clears when the task is seen again resolved', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => (min <= 20 ? [tk(A1, 'synced'), tk(B1, 'unreachable')] : min < 60 ? [tk(A1, 'synced')] : [tk(A1, 'synced'), tk(B1, 'synced')]) });
  const steps = await timeline(rg, at(0, 70));
  assert.deepEqual(sentOf(steps), [[30, 'incident'], [60, 'recovery']], JSON.stringify(sentOf(steps)));
  for (const step of steps.filter(item => item.min >= 30 && item.min < 60)) assert.equal(step.incident, 'open', 'minute ' + step.min);
  const clean = sceneRig(t, { tasksAt: (project, min) => (min <= 20 ? [tk(A1, 'synced'), tk(B1, 'synced')] : [tk(A1, 'synced')]) });
  const quiet = await timeline(clean, at(0, 70));
  assert.deepEqual(sentOf(quiet), [], 'a task that was fully synced and is deleted is not a condition');
  assert.ok(quiet.every(step => step.incident === 'ok' && step.health === 'healthy'));
});

test('M3 a listing that shrinks from some tasks to none is a project-level listing-empty condition: it opens an incident and clears when tasks are listed again', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => (min >= 25 && min < 60 ? [] : [tk(A1, 'synced'), tk(B1, 'synced')]) });
  const steps = await timeline(rg, at(0, 70));
  assert.deepEqual(sentOf(steps), [[55, 'incident'], [60, 'recovery']], JSON.stringify(sentOf(steps)));
  assert.notEqual(steps.find(step => step.min === 25).health, 'healthy');
});

test('M3 a project removed from the configuration drops its conditions with no recovery notice: an incident that was notified closes silently, one that was not simply closes', async t => {
  for (const [label, lastFailing, expected] of [['notified', 30, [[30, 'incident']]], ['not notified', 20, []]]) {
    const rg = sceneRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [tk(A1, 'synced')] : [tk(B1, min <= lastFailing ? 'unreachable' : 'synced')]) });
    const first = await timeline(rg, at(0, lastFailing));
    const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'alpha') };
    rg.clock.now = T0 + (lastFailing + 5) * MIN; rg.clock.mono += 5 * MIN;
    const before = rg.calls.notifies.length;
    const result = await runLauncher({ config: reduced, deps: rg.deps });
    assert.equal(result.exitCode, 0);
    assert.deepEqual(sentOf(first), expected, label);
    assert.equal(rg.calls.notifies.length, before, label + ': no notice when the project is removed from the configuration');
    assert.equal(result.latest.incident.status, 'ok', label + ': the incident is closed');
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// M4: rebuilt state, a corrupt state file, a failed rename

test('M4 an upgrade with an open incident, no conditions and a deadline cut does not close early: it closes once every listed task has been observed resolved or progressing', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => (min < 5 ? [tk(A1, 'synced'), tk('work/audit/x', 'budget-progress'), tk(B1, 'not-reached')] : [tk(A1, 'synced'), tk('work/audit/x', 'synced'), tk(B1, 'synced')]) });
  mkdirSync(rg.root, { recursive: true });
  const old = normalizeState(null);
  old.incident = { status: 'open', since: iso(T0 - HOUR), consecutive_non_healthy: 12, incident_id: iso(T0 - HOUR), notified_at: iso(T0 - 30 * MIN), last_reminder_at: null };
  old.last_run_at = iso(T0 - 5 * MIN);
  old.projects = { alpha: { busy_token: 'old#token', busy_since: iso(T0 - HOUR), busy_count: 5 } };
  delete old.conditions;
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify(old));
  const steps = await timeline(rg, [0, 5, 10]);
  assert.deepEqual(sentOf(steps), [[5, 'recovery']], 'the first run saw a task that was not reached, so the incident stays open; the second run observed all: ' + JSON.stringify(sentOf(steps)));
  assert.deepEqual(steps.map(step => step.incident), ['open', 'ok', 'ok']);
});

test('M4 an unparsable state.json is a state-corrupt condition: logged, never a silent healthy reset, and the state is rewritten as valid JSON', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(A1, 'synced')] });
  mkdirSync(rg.root, { recursive: true });
  writeFileSync(join(rg.root, 'state.json'), '{ "incident": { not json');
  const result = await rg.run();
  assert.notEqual(result.latest.health, 'healthy', 'the run is not reported healthy');
  assert.ok(logText(rg).includes('state-corrupt'), 'the corruption is logged');
  assert.doesNotThrow(() => JSON.parse(readFileSync(join(rg.root, 'state.json'), 'utf8')), 'state.json is valid again');
});

test('M4 a rename of state.json that keeps failing leaves the previous file intact, logs state-write-failed and exits 1 (no in-place fallback)', { skip: process.platform === 'win32' ? false : 'a read-only target blocks a rename only on Windows' }, async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(A1, 'synced')] });
  await rg.run();
  const state = join(rg.root, 'state.json');
  const before = readFileSync(state, 'utf8');
  chmodSync(state, 0o444);
  t.after(() => { try { chmodSync(state, 0o666); } catch { /* gone */ } });
  const result = await rg.run(5 * MIN);
  assert.equal(result.exitCode, 1, 'an unwritable state is an internal failure');
  assert.equal(readFileSync(state, 'utf8'), before, 'the previous file is intact, not rewritten in place');
  assert.ok(logText(rg).includes('state-write-failed'));
});

// ---------------------------------------------------------------------------------------------------------------------
// M5: the notification claim is an owner lock

test('M5 a kill between the notification claim and the toast: a claim left by a dead process is recovered and the next run notifies once', async t => {
  // 1. Learn the claim file (name and record) from a normal run: it exists while the toast is sent.
  let learned = null;
  const first = lockRig(t, { notify: () => {
    for (const name of alertFiles(first)) if (name.endsWith('.notifying')) learned = { name, text: readFileSync(join(first.root, 'alerts', name), 'utf8') };
    return { ok: true, code: null };
  } });
  foreignLockText(first);
  await lockTimeline(first, at(0, 30));
  assert.ok(learned, 'the claim prelock-<key>.notifying is an owner lock held while the toast is sent');
  assert.match(learned.name, /^prelock-.+\.notifying$/);
  assert.equal(JSON.parse(learned.text).kind !== undefined, true);
  // 2. The same blocked lock; a claim of a killed process is planted just before the threshold run.
  const rg = lockRig(t);
  foreignLockText(rg);
  await lockTimeline(rg, at(0, 25));
  assert.ok(alertFiles(rg).includes(learned.name.replace(/\.notifying$/, '.since')), 'the same lock instance has the same key');
  writeFileSync(join(rg.root, 'alerts', learned.name), JSON.stringify({ ...JSON.parse(learned.text), pid: await deadPid() }) + '\n');
  const steps = await lockTimeline(rg, at(30, 45));
  assert.deepEqual(sentOf(steps), [[30, 'incident']], 'the dead claim is recovered and the notice is sent once: ' + JSON.stringify(sentOf(steps)));
  assert.ok(steps.every(step => step.exit === 5));
  assert.ok(alertFiles(rg).some(name => name.endsWith('.notified')), 'the notice is recorded only after the toast');
  assert.ok(!alertFiles(rg).some(name => name.endsWith('.notifying')), 'and the claim is released');
});

// ---------------------------------------------------------------------------------------------------------------------
// M6, m1 to m8

test('M6 min_consecutive above retention.max_runs is refused with exceeds-max-runs; equal values and the defaults are accepted', () => {
  const project = { name: 'a', cwd: process.execPath, node: process.execPath, runtime: process.execPath };
  const problems = value => parseLauncherConfig(JSON.stringify({ schema_version: 1, distro: 'TestDistro', uid: 1000, projects: [project], ...value })).problems?.map(item => item.code + '@' + item.pointer) ?? [];
  assert.deepEqual(problems({ min_consecutive: 11, retention: { days: 14, max_runs: 10 } }), ['exceeds-max-runs@/min_consecutive']);
  assert.deepEqual(problems({ min_consecutive: 10, retention: { days: 14, max_runs: 10 } }), []);
  assert.deepEqual(problems({}), []);
});

test('m4 a launcher.lock error without a file identity (an unreadable file) keeps one stable ledger key: exit 5 each run, one notice at 30 minutes, one since marker', async t => {
  const rg = lockRig(t);
  rg.deps.acquireLock = () => ({ held: false, report: { verdict: 'error', reason: 'fs-error', code: 'EACCES', holder_pid: null } });
  const steps = await lockTimeline(rg, at(0, 60));
  assert.ok(steps.every(step => step.exit === 5), 'exit codes ' + steps.map(step => step.exit));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.min, step.sent.length]), [[30, 1]]);
  assert.equal(alertFiles(rg).filter(name => name.endsWith('.since')).length, 1, 'the key does not change from run to run: ' + alertFiles(rg));
});

test('m5 sync-launcher unlock: refuses a live owner and a wrong token, removes exactly the named unverifiable instance, refuses a directory and a missing lock', async t => {
  const home = tempDir(t, 'kordrun-launcher-unlock-');
  const root = join(home, 'state');
  mkdirSync(root, { recursive: true });
  const configFile = join(home, 'sync-launcher.json');
  writeFileSync(configFile, JSON.stringify({ schema_version: 1, state_dir: root, projects: [{ name: 'a', cwd: home, node: process.execPath, runtime: join(home, 'runtime.mjs') }] }));
  const lock = join(root, 'launcher.lock');
  const unlock = async token => {
    const out = [], err = [];
    const code = await syncLauncherCommand(['unlock', '--token', token, '--config', configFile], { out: line => out.push(line), err: line => err.push(line), env: { ...process.env, LOCALAPPDATA: home, APPDATA: home, KORDRUN_REQUIRE_OVERRIDES: '1' } });
    return { code, text: out.join('\n') + err.join('\n') };
  };
  const foreign = { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND }), pid: 987654, token: 'foreign-token', machine: { platform: 'plan9', host_hash: 'f'.repeat(16), boot_id: null, pid_namespace: null } };
  const live = { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND }), token: 'live-token' };
  writeFileSync(lock, JSON.stringify(live) + '\n');
  const refusedLive = await unlock('live-token');
  assert.notEqual(refusedLive.code, 0, 'a live owner is never unlocked: ' + refusedLive.text);
  assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'live-token');
  writeFileSync(lock, JSON.stringify(foreign) + '\n');
  const wrong = await unlock('another-token');
  assert.notEqual(wrong.code, 0, 'a token that does not name the instance removes nothing: ' + wrong.text);
  assert.equal(JSON.parse(readFileSync(lock, 'utf8')).token, 'foreign-token');
  const removed = await unlock('foreign-token');
  assert.equal(removed.code, 0, 'the named unverifiable instance is removed: ' + removed.text);
  assert.ok(!existsSync(lock));
  const missing = await unlock('foreign-token');
  assert.notEqual(missing.code, 0, 'nothing to remove');
  mkdirSync(lock);
  const directory = await unlock('anything');
  assert.notEqual(directory.code, 0, 'a directory is never removed: ' + directory.text);
  assert.equal(statSync(lock).isDirectory(), true);
});

test('m6 legacy tasks that sync status lists but the run did not attempt: pending 0 without a rejection is resolved, a rejection is unresolved, pending above 0 is waiting', () => {
  const entry = (task, { pending = 0, rejected = null } = {}) => ({ ...legacyEntry(task, { pending }), rejected, last_success_at: null });
  const legacy = (tasks, after = tasks) => classifyProject({ status_before: legacyStatus(tasks), status_after: legacyStatus(after), runs: [], status_error: null }, { legacy: true, nowMs: T0 });
  const resolved = legacy([entry('work/audit/a'), entry('work/audit/b')]);
  assert.equal(resolved.health, 'healthy', 'listed, nothing pending, no rejection: resolved');
  const rejected = legacy([entry('work/audit/a'), entry('work/audit/b', { rejected: { batch_seq: 3, code: 'hash-mismatch' } })]);
  assert.deepEqual([rejected.category, rejected.health], ['rejected', 'failed'], 'a recorded rejection is unresolved(rejected) even with nothing pending');
  const waiting = legacy([entry('work/audit/a'), entry('work/audit/b', { pending: 3 })]);
  assert.equal(waiting.health, 'neutral', 'pending above 0 and not attempted is waiting');
});

test('m7 a rise in journal_set_aside is shown in status as an attention item and has no effect on health', async t => {
  const rg = sceneRig(t, { tasksAt: (project, min) => [{ ...tk(A1, 'synced'), journal_set_aside: min >= 10 ? 2 : 0 }] });
  const before = await timeline(rg, at(0, 5));
  let status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual(status.status.attention, [], 'no attention before the rise');
  const after = await timeline(rg, at(10, 20));
  status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual(status.status.attention, [{ project: 'alpha', kind: 'journal-set-aside', count: 2 }]);
  assert.ok([...before, ...after].every(step => step.health === 'healthy' && step.sent.length === 0), 'attention only: no health effect and no notice');
  assert.equal(after[0].latest.projects[0].journal_set_aside, 2, 'the count is part of the project entry');
});

test('m8 status picks the newest run log by modification time, not by name', async t => {
  const rg = lockRig(t);
  await rg.run(60 * MIN);
  foreignLockText(rg);
  await rg.run(-60 * MIN);
  const logDir = join(rg.root, 'logs');
  const names = readdirSync(logDir).sort();
  assert.equal(names.length, 2);
  // names[1] is the holder run stamped 60 minutes later; make it the older file. names[0] is the blocked run: the newest by mtime.
  utimesSync(join(logDir, names[1]), new Date(Date.now() - 60000), new Date(Date.now() - 60000));
  utimesSync(join(logDir, names[0]), new Date(), new Date());
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: T0 + 61 * MIN });
  assert.equal(status.status.launcher_lock?.verdict, 'unverifiable', 'the blocked run is the newest by mtime: ' + JSON.stringify(status.status.launcher_lock));
  assert.equal(status.exitCode, 4);
});

// =====================================================================================================================
// Follow-up F001, decision 003 (repair round 1 after the independent review): jitter slack and the cadence-aware cap (R1),
// the stuck holder's .since (R2), a recovery next to a dropped project (R3), the first-sighting success and the rebuild (R4),
// the unsafe lock token (R5) and log retention on overlap runs (K1). Numbers in the test names are decision 003's regressions.
// =====================================================================================================================

/** Runs the launcher at absolute offsets from T0 (in milliseconds); records exit code, toasts and the latest summary of each run. */
async function runsAtMs(rg, offsetsMs) {
  const steps = [];
  for (const offset of offsetsMs) {
    const before = rg.calls.notifies.length;
    const result = await rg.run(T0 + offset - rg.clock.now);
    steps.push({ offset, exit: result.exitCode, latest: result.latest, sent: rg.calls.notifies.slice(before) });
  }
  return steps;
}
const sec = (minutes, seconds = 0) => (minutes * 60 + seconds) * 1000;
/** Start times (minutes and seconds after T0) of a five minute cadence that jitters by a few seconds, as real scheduled starts do. */
const JITTER = [sec(0), sec(5, 3), sec(9, 58), sec(15, 1), sec(19, 57), sec(25, 2), sec(29, 59)];
const noticeIndexes = steps => steps.flatMap((step, index) => (step.sent.length ? [index] : []));

test('R1 (regression 1) jitter: a persistently failing project with start times 0:00, 5:03, 9:58, 15:01, 19:57, 25:02 and 29:59 gets its incident notice at the seventh run', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(B1, 'unreachable')] });
  assert.equal(rg.config.interval_minutes, 5);
  const steps = await runsAtMs(rg, JITTER);
  assert.deepEqual(noticeIndexes(steps), [6], 'the notice comes at the seventh run (29:59), not at the eighth: ' + JSON.stringify(noticeIndexes(steps)));
  assert.equal(kindOf(steps[6].sent[0].title), 'incident');
  assert.equal(steps[6].latest.incident.status, 'open');
});

test('R1 (regression 2) cadence: holder runs of 6 minutes that start every 10 minutes (the scheduler skipped a trigger) send the notice at the run at minute 30, not at minute 60', async t => {
  let rg;
  const script = () => { rg.clock.now += 6 * MIN; rg.clock.mono += 6 * MIN; return { exitCode: 1, stdout: JSON.stringify(syncOut([tk(B1, 'unreachable')])) }; };
  rg = rig(t, { script });
  const steps = await runsAtMs(rg, [0, 10, 20, 30, 40, 50].map(minute => minute * MIN));
  assert.deepEqual(steps.filter(step => step.sent.length).map(step => [step.offset / MIN, kindOf(step.sent[0].title)]), [[30, 'incident']], 'one notice, at minute 30 (observed time counts the skipped trigger)');
  assert.equal(rg.read('state.json').last_run_duration_ms, 6 * MIN, 'the holder run records its own duration for the next run');
});

test('R1 (regression 3) a long gap is still capped: after a 2 hour gap the observed time grows by at most one interval plus the slack, for the incident and for the condition', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(B1, 'unreachable')] });
  const S = Math.min(rg.config.interval_minutes * MIN / 2, 60000), I = rg.config.interval_minutes * MIN;
  await runsAtMs(rg, [0, 5 * MIN, 10 * MIN]);
  const key = 'alpha\t' + B1;
  const before = { incident: rg.read('state.json').incident.observed_ms, condition: rg.read('state.json').conditions[key].observed_ms };
  const [after] = await runsAtMs(rg, [130 * MIN]);
  assert.equal(after.sent.length, 0, 'a 2 hour sleep does not open an incident by itself');
  const state = rg.read('state.json');
  for (const [what, was, now] of [['incident', before.incident, state.incident.observed_ms], ['condition', before.condition, state.conditions[key].observed_ms]]) {
    assert.ok(now - was > 0, what + ': the run still counts');
    assert.ok(now - was <= I + S, what + ': the gap counted ' + (now - was) / 1000 + ' s, at most ' + (I + S) / 1000 + ' s');
  }
});

test('R1 (regression 4) reminders: the toast of the incident notice completes 3 s after the run started, and the run starting at T + 6 h - 2 s sends the reminder (none two minutes earlier)', async t => {
  let rg;
  rg = sceneRig(t, { tasksAt: () => [tk(B1, 'unreachable')], notify: () => { rg.clock.now += 3000; rg.clock.mono += 3000; return { ok: true, code: null }; } });
  const first = await runsAtMs(rg, at(0, 30).map(minute => minute * MIN));
  assert.deepEqual(first.filter(step => step.sent.length).map(step => step.offset / MIN), [30], 'the incident notice at minute 30');
  const T = 30 * MIN;
  assert.equal(rg.read('state.json').incident.notified_at, iso(T0 + T + 3000), 'notified_at is stamped when the toast completed');
  const [early, due] = await runsAtMs(rg, [T + 6 * HOUR - 120000, T + 6 * HOUR - 2000]);
  assert.equal(early.sent.length, 0, 'two minutes before the period is up: nothing');
  assert.deepEqual(due.sent.map(item => kindOf(item.title)), ['reminder'], 'the reminder is due at T + 6 h - 2 s (the slack covers the toast time and the start jitter)');
});

test('R1 (regression 5) pre-lock: the same jitter on a blocked launcher.lock sends the pre-lock notice at the seventh run', async t => {
  const rg = lockRig(t);
  foreignLockText(rg);
  const steps = await runsAtMs(rg, JITTER);
  assert.ok(steps.every(step => step.exit === 5), 'exit codes ' + steps.map(step => step.exit));
  assert.deepEqual(noticeIndexes(steps), [6], JSON.stringify(noticeIndexes(steps)));
  assert.equal(steps[6].sent[0].title, 'Kordrun sync launcher needs attention');
});

test('R2 (regression 6) a live lock created at T0 and judged stuck from about T0 + 23 minutes gets its first notice by the run at T0 + 35 minutes, counted from the lock creation', async t => {
  const rg = lockRig(t);
  foreignLockText(rg, { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND, deps: rg.lockDeps }), created_at: iso(T0), token: 'stuck-token' });
  const steps = await lockTimeline(rg, at(0, 40));
  assert.ok(steps.slice(0, 4).every(step => step.exit === 0 && step.latest.health === 'overlap'), 'young enough: harmless overlap up to minute 15');
  assert.ok(steps.filter(step => step.min >= 25).every(step => step.exit === 5), 'exit codes ' + steps.map(step => step.exit));
  const sent = steps.filter(step => step.sent.length);
  assert.equal(sent.length, 1, 'one notice: ' + JSON.stringify(sent.map(step => step.min)));
  assert.ok(sent[0].min >= 30 && sent[0].min <= 35, 'the first notice comes at minute ' + sent[0].min + ', not 30 minutes after the first stuck run');
  assert.equal(sent[0].sent[0].title, 'Kordrun sync launcher needs attention');
  const since = alertFiles(rg).find(name => name.endsWith('.since'));
  assert.ok(since, 'a since marker exists: ' + alertFiles(rg));
  assert.ok(Math.abs(Date.parse(readFileSync(join(rg.root, 'alerts', since), 'utf8').trim()) - T0) <= 2000, 'for a stuck holder, since is the lock creation time');
});

test('R3 (regression 7) a project removed from the configuration in the same run in which the last condition of another project resolves: the notified incident gets its one recovery notice', async t => {
  const rg = sceneRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => [tk(project === 'alpha' ? A1 : B1, project === 'alpha' || min <= 30 ? 'unreachable' : 'synced')] });
  const first = await timeline(rg, at(0, 30));
  assert.deepEqual(sentOf(first), [[30, 'incident']]);
  const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'beta') };
  rg.clock.now = T0 + 35 * MIN; rg.clock.mono += 5 * MIN;
  const before = rg.calls.notifies.length;
  const result = await runLauncher({ config: reduced, deps: rg.deps });
  assert.equal(result.exitCode, 0);
  assert.deepEqual(rg.calls.notifies.slice(before).map(item => kindOf(item.title)), ['recovery'], 'the recovery of beta was observed in this run, so it is not silenced by dropping alpha');
  assert.equal(result.latest.incident.status, 'ok');
});

test('R4 (regression 8) an upgraded state (no conditions) with an open notified incident: a task whose only progress is a first-sighting success does not complete the rebuild, so there is no recovery notice in that run', async t => {
  const rg = sceneRig(t, { tasksAt: () => [tk(A1, 'synced'), tk('work/audit/x', 'busy', { success: iso(T0) })] });
  mkdirSync(rg.root, { recursive: true });
  const old = normalizeState(null);
  old.incident = { status: 'open', since: iso(T0 - HOUR), consecutive_non_healthy: 12, incident_id: iso(T0 - HOUR), notified_at: iso(T0 - 30 * MIN), last_reminder_at: null };
  old.last_run_at = iso(T0 - 5 * MIN);
  delete old.conditions;
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify(old));
  const [first] = await runsAtMs(rg, [0]);
  assert.deepEqual(first.sent.map(item => kindOf(item.title)), [], 'one acknowledged upload within the last interval at the first sighting proves nothing about the task: no recovery');
  assert.equal(first.latest.incident.status, 'open');
});

test('R5 (regression 9) a lock record with an unsafe or oversized token: the toast carries no unlock command and no token, is sent, and its .notified marker is written; a safe token still gets the unlock command', async t => {
  for (const [label, token] of [['oversized', 'x'.repeat(3000)], ['unsafe characters', 'bad token; & calc.exe']]) {
    const rg = lockRig(t);
    foreignLockText(rg, { token });
    const steps = await lockTimeline(rg, at(0, 35));
    const sent = steps.flatMap(step => step.sent);
    assert.equal(sent.length, 1, label + ': the notice is sent');
    assert.ok(!sent[0].body.includes('unlock --token'), label + ': no unlock command');
    assert.ok(!sent[0].body.includes(token.slice(0, 12)), label + ': no token text');
    assert.ok(sent[0].body.includes('Sync launcher lock'), label + ': the generic guidance is given');
    assert.ok(alertFiles(rg).some(name => name.endsWith('.notified')), label + ': the notice is recorded so that it is not retried: ' + alertFiles(rg));
  }
  const safe = lockRig(t);
  foreignLockText(safe, { token: 'foreign-token' });
  const sent = (await lockTimeline(safe, at(0, 35))).flatMap(step => step.sent);
  assert.ok(sent[0].body.includes('kordrun sync-launcher unlock --token foreign-token'), 'a token that passes the sanitizer unchanged keeps the command');
});

test('K1 (regression 10) harmless overlap applies log retention: 16 overlap runs against a live holder keep at most max_runs logs, the holder log stays, and state.json is untouched', async t => {
  const rg = lockRig(t);
  const logDir = join(rg.root, 'logs');
  mkdirSync(logDir, { recursive: true });
  foreignLockText(rg, { ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND, deps: rg.lockDeps }), created_at: iso(T0), token: 'live-token' });
  const holderLog = 'run-20261216T080000000Z-' + process.pid + '.jsonl';
  writeFileSync(join(logDir, holderLog), '{"t":"start"}\n');
  for (const stamp of ['20261216T081000000Z', '20261216T082000000Z', '20261216T083000000Z']) writeFileSync(join(logDir, 'run-' + stamp + '-1111.jsonl'), '{"t":"start"}\n');
  const steps = await lockTimeline(rg, at(0, 15, 1));
  assert.equal(steps.length, 16);
  assert.ok(steps.every(step => step.exit === 0 && step.latest.health === 'overlap' && step.sent.length === 0), 'every run exits 0, is an overlap and sends nothing');
  assert.ok(steps.every(step => step.logs <= 10), 'logs after each run: ' + steps.map(step => step.logs));
  assert.ok(existsSync(join(logDir, holderLog)), 'the live holder log is kept although it is the oldest');
  assert.ok(readdirSync(logDir).includes(steps[15].latest.run_id + '.jsonl'), 'and so is the run own log');
  for (const name of ['state.json', 'sync-latest.json', 'history.jsonl']) assert.ok(!existsSync(join(rg.root, name)), name + ' is written by the lock holder only');
  assert.deepEqual(alertFiles(rg), [], 'overlap leaves no ledger entry');
});

// =====================================================================================================================
// Follow-up F002 (decision 001, retry semantics): a notice that fails to send is retried only while it is still true.
// RS1 recovery obligation, RS2 recovery only from a healthy holder run, RS3 attention notices never stale, RS4 configuration
// close, RS5 merge, RS6 reporting. The tests assert delivered notices (minute, kind, title, body) and notification_pending.
// =====================================================================================================================

const stampOf = ms => iso(ms).replace(/\.\d{3}Z$/, 'Z');
const stampAt = minute => stampOf(T0 + minute * MIN);
/** A scene rig whose notifier records delivered and failed sends with the minute: `failIf(minute, kind, message)` makes a send fail. `lock` uses the real owner lock. */
function retryRig(t, { lock = false, failIf = () => false, tasksAt, probeAt = () => true, ...options }) {
  const delivered = [], failed = [];
  let rg;
  const notify = message => {
    const entry = { min: Math.round((rg.clock.now - T0) / MIN), kind: kindOf(message.title), title: message.title, body: message.body };
    if (failIf(entry.min, entry.kind, message)) { failed.push(entry); return { ok: false, code: 'toast-failed' }; }
    delivered.push(entry);
    return { ok: true, code: null };
  };
  rg = (lock ? sceneLock : sceneRig)(t, { tasksAt, probeAt, notify, ...options });
  rg.delivered = delivered;
  rg.failed = failed;
  return rg;
}
/** Runs at each absolute minute (`hook(minute)` first; `configAt(minute)` may swap the configuration); records exit, latest and the toasts delivered by each run. */
async function walk(rg, minutes, { hook = null, configAt = null } = {}) {
  const steps = [];
  for (const min of minutes) {
    hook?.(min);
    const before = rg.delivered.length;
    const delta = T0 + min * MIN - rg.clock.now;
    rg.clock.now += delta; rg.clock.mono += delta;
    const result = await runLauncher({ config: configAt?.(min) ?? rg.config, deps: rg.deps });
    steps.push({ min, exit: result.exitCode, latest: result.latest, delivered: rg.delivered.slice(before) });
  }
  return steps;
}
const deliveredOf = rg => rg.delivered.map(item => [item.min, item.kind]);
const failedOf = rg => rg.failed.map(item => [item.min, item.kind]);
const pendingOf = (steps, from, to) => steps.filter(step => step.min >= from && step.min <= to).map(step => step.latest?.notification_pending);
const removeLock = rg => rmSync(join(rg.root, 'launcher.lock'), { force: true });
const healthyAt = (...ranges) => min => ranges.some(([from, to = Infinity]) => min >= from && min < to);

test('F002 S1 (scenario 1, sequence 1): a failed recovery is not sent during the next outage; the new incident is notified from its own start and one recovery names it', async t => {
  const up = healthyAt([35, 40], [100]);
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  const steps = await walk(rg, at(0, 110));
  assert.deepEqual(failedOf(rg), [[35, 'recovery']], 'the recovery at minute 35 failed');
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [70, 'incident'], [100, 'recovery']], 'delivered: ' + JSON.stringify(deliveredOf(rg)) + ' (nothing from 40 to 65, no "healthy again" while unhealthy)');
  assert.ok(rg.delivered[1].body.includes(stampAt(40)), 'the second incident starts at minute 40');
  assert.ok(rg.delivered[2].body.includes(stampAt(40)), 'the recovery names the incident since minute 40: ' + rg.delivered[2].body);
  assert.ok(pendingOf(steps, 35, 65).every(value => value === true), 'a recovery owed outside an open incident is reported pending: ' + pendingOf(steps, 35, 65));
  assert.ok(pendingOf(steps, 70, 95).every(value => value === false), 'during an open, notified incident the obligation alone does not count: ' + pendingOf(steps, 70, 95));
  assert.equal(steps.find(step => step.min === 110).latest.notification_pending, false);
});

test('F002 S2 (scenario 2, sequence 2): the launcher-lock incident, a failed recovery at the holder run, then a sync failure: no recovery during the failure, one at the genuine recovery', async t => {
  const healthy = healthyAt([0, 45], [100]);
  const rg = retryRig(t, { lock: true, tasksAt: (project, min) => [tk(B1, healthy(min) ? 'synced' : 'unreachable')], probeAt: healthy, failIf: (min, kind) => min === 40 && kind === 'recovery' });
  foreignLockText(rg);
  const steps = await walk(rg, at(0, 110), { hook: min => { if (min === 40) removeLock(rg); } });
  assert.deepEqual(steps.filter(step => step.min < 40).map(step => step.exit), steps.filter(step => step.min < 40).map(() => 5), 'blocked until the lock is removed');
  assert.deepEqual(failedOf(rg), [[40, 'recovery']]);
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [75, 'incident'], [100, 'recovery']], 'delivered: ' + JSON.stringify(deliveredOf(rg)));
  assert.equal(rg.delivered[0].title, 'Kordrun sync launcher needs attention', 'the first notice is the pre-lock incident');
  assert.equal(rg.delivered[1].title, 'Kordrun audit sync needs attention');
  assert.ok(rg.delivered[2].body.includes(stampAt(45)), 'the recovery names the sync incident since minute 45: ' + rg.delivered[2].body);
});

test('F002 S3 (scenario 3, guard) a failed recovery is retried at the next healthy run and delivered once, then nothing', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min <= 30 ? 'unreachable' : 'synced')], probeAt: min => min > 30, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  const before = await walk(rg, at(0, 35));
  const retrying = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now }).status.pending_notification;
  assert.deepEqual({ ...retrying, incident_id: Date.parse(retrying.incident_id) }, { kind: 'recovery', state: 'retrying', attempts: 1, last_code: 'toast-failed', incident_id: T0 }, 'after the failed send at a healthy run the recovery is retrying');
  const steps = [...before, ...await walk(rg, at(40, 65))];
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [40, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.deepEqual(failedOf(rg), [[35, 'recovery']]);
  assert.deepEqual(pendingOf(steps, 35, 35), [true]);
  assert.ok(pendingOf(steps, 40, 65).every(value => value === false), 'nothing pending after the delivery');
});

test('F002 S4a (scenario 4) a failed recovery is held while an unresolved busy condition is open, and one recovery follows when everything resolves before a new incident opens', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min <= 30 ? 'unreachable' : min === 35 || min >= 65 ? 'synced' : 'busy')], probeAt: min => min > 30, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 85));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [65, 'recovery']], 'held from 40 to 60 while busy, then one recovery: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)), 'it names the incident that was notified (since minute 0): ' + rg.delivered[1].body);
});

test('F002 S4b (scenario 4) a failed recovery is held while a blocked-document condition is open; the new incident is notified from its own start and the one recovery names it', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [min <= 30 ? tk(B1, 'unreachable') : tk(B1, 'synced', { blocked: min >= 40 && min < 100 ? 1 : 0 })], probeAt: min => min > 30, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 110));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [70, 'incident'], [100, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes('blocked'), 'the second incident reports the blocked condition');
  assert.ok(rg.delivered[2].body.includes(stampAt(40)), rg.delivered[2].body);
});

test('F002 S4c (scenario 4) a held recovery under an upgrade rebuild: an old-format state with a pending recovery and no conditions sends nothing until every listed task has been seen', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => (min < 5 ? [tk(A1, 'synced'), tk('work/audit/x', 'budget-progress'), tk(B1, 'not-reached')] : [tk(A1, 'synced'), tk('work/audit/x', 'synced'), tk(B1, 'synced')]) });
  mkdirSync(rg.root, { recursive: true });
  const old = normalizeState(null);
  old.pending_notification = { kind: 'recovery', incident_id: iso(T0 - HOUR), substate: null, attempts: 1, first_attempt_at: iso(T0 - 5 * MIN), last_code: 'toast-failed' };
  old.last_run_at = iso(T0 - 5 * MIN);
  delete old.conditions;
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify(old));
  const steps = await walk(rg, [0, 5, 10]);
  assert.deepEqual(deliveredOf(rg), [[5, 'recovery']], 'no recovery while the rebuild is incomplete (minute 0), one when it completes: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[0].body.includes(stampOf(T0 - HOUR)), 'it names the owed incident');
  assert.equal(steps[0].latest.notification_pending, true, 'held');
});

test('F002 S4d (scenario 4, compatibility) an old-format pending recovery is held while the state is unhealthy and delivered once at the next healthy run, keeping its incident', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min < 10 ? 'unreachable' : 'synced')], probeAt: min => min >= 10 });
  mkdirSync(rg.root, { recursive: true });
  const old = normalizeState(null);
  old.pending_notification = { kind: 'recovery', incident_id: iso(T0 - HOUR), substate: null, attempts: 2, first_attempt_at: iso(T0 - 10 * MIN), last_code: 'toast-failed' };
  old.last_run_at = iso(T0 - 5 * MIN);
  writeFileSync(join(rg.root, 'state.json'), JSON.stringify(old));
  await walk(rg, at(0, 25));
  assert.deepEqual(deliveredOf(rg), [[10, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[0].body.includes(stampOf(T0 - HOUR)));
});

test('F002 S5 (scenario 5, sequence 6): every send fails from 35 to 70; exactly one recovery is delivered at 75, naming the first incident, and a held recovery is reported as notification_pending', async t => {
  const up = healthyAt([35, 40], [75]);
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up, failIf: min => min >= 35 && min <= 70 });
  const steps = await walk(rg, at(0, 100));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [75, 'recovery']], 'delivered: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)), 'the recovery names the first incident (minute 0): ' + rg.delivered[1].body);
  assert.ok(pendingOf(steps, 35, 70).every(value => value === true), 'pending while the recovery is held or an incident is undelivered: ' + pendingOf(steps, 35, 70));
  assert.ok(pendingOf(steps, 75, 100).every(value => value === false), 'nothing pending after the delivery');
  const status = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.equal(status.status.notification_pending, false);
});

test('F002 S5b (scenario 5) status reports a held recovery outside an open incident as notification_pending with exit 4', async t => {
  const up = healthyAt([35, 40]);
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 50));
  const status = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.equal(status.status.notification_pending, true, 'the recovery is owed and held');
  assert.equal(status.exitCode, 4);
  const held = status.status.pending_notification;
  assert.deepEqual({ ...held, incident_id: Date.parse(held.incident_id) }, { kind: 'recovery', state: 'held', attempts: 1, last_code: 'toast-failed', incident_id: T0 }, 'status shows the recovery as held, naming the incident since minute 0');
  const owed = status.status.recovery_owed;
  assert.equal(Date.parse(owed.incident_id), T0, 'recovery_owed names the same incident');
  assert.deepEqual(deliveredOf(rg), [[30, 'incident']], 'and none was delivered during the second outage: ' + JSON.stringify(deliveredOf(rg)));
});

test('F002 S6 (scenario 6, guard) a genuine recovery after a renewed outage with its incident notice delivered: exactly one recovery with the right incident, none at the next healthy runs', async t => {
  const up = healthyAt([35, 40], [100]);
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up });
  await walk(rg, at(0, 130));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [35, 'recovery'], [70, 'incident'], [100, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[3].body.includes(stampAt(40)), rg.delivered[3].body);
});

test('F002 S7 (scenario 7, guard) a failed reminder is retried while the incident stays open; the reminder schedule and the later recovery are correct', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min < 760 ? 'unreachable' : 'synced')], probeAt: min => min >= 760, failIf: (min, kind) => min === 390 && kind === 'reminder' });
  await walk(rg, at(0, 770));
  assert.deepEqual(failedOf(rg), [[390, 'reminder']], 'the reminder due at 390 failed');
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [395, 'reminder'], [755, 'reminder'], [760, 'recovery']], 'retried at 395, then six hours after that, then the recovery: ' + JSON.stringify(deliveredOf(rg)));
  assert.equal(rg.delivered[3].title, 'Kordrun audit sync recovered');
});

test('F002 S8 (scenario 8, sequence 4) a retried incident notice is built from the current run: busy conditions and no WSL steps after the service came back', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min <= 30 ? 'unreachable' : 'busy')], probeAt: min => min >= 35, failIf: (min, kind) => min === 30 && kind === 'incident' });
  await walk(rg, at(0, 40));
  assert.ok(rg.failed[0].body.includes('Safe manual recovery'), 'the notice that failed at 30 carried the WSL steps (the service was down)');
  assert.deepEqual(deliveredOf(rg), [[35, 'incident']], JSON.stringify(deliveredOf(rg)));
  const body = rg.delivered[0].body;
  assert.ok(/1 busy/.test(body), 'the retried body shows the current condition: ' + body);
  assert.ok(!body.includes('Safe manual recovery') && !/service-unreachable/.test(body), 'and none of the stale substate or conditions: ' + body);
});

test('F002 S9 (scenario 9, sequence 3) a held recovery while a merged pre-lock incident is open: only "lock cleared" is sent in the merge run, no recovery while the incident is open, one recovery at the end', async t => {
  const up = healthyAt([35, 40], [120]);
  const rg = retryRig(t, { lock: true, tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  const steps = await walk(rg, at(0, 130), { hook: min => { if (min === 40) foreignLockText(rg); if (min === 80) removeLock(rg); } });
  assert.deepEqual(steps.find(step => step.min === 80).delivered.map(item => item.kind), ['lock-cleared'], 'the merge run sends only "lock cleared"');
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [70, 'incident'], [80, 'lock-cleared'], [120, 'recovery']], 'delivered: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[3].body.includes(stampAt(40)), 'the recovery names the merged incident (since minute 40): ' + rg.delivered[3].body);
});

test('F002 S10 (scenario 10, sequence 5) a retained, undelivered incident plus a merge: the merge run delivers "lock cleared" and not the stale incident, and the reminder time is not shifted', async t => {
  const rg = retryRig(t, { lock: true, tasksAt: () => [tk(B1, 'unreachable')], probeAt: () => false, failIf: (min, kind) => kind === 'incident' && min <= 30 });
  const steps = await walk(rg, at(0, 440), { hook: min => { if (min === 35) foreignLockText(rg); if (min === 75) removeLock(rg); } });
  assert.deepEqual(failedOf(rg), [[30, 'incident']]);
  assert.deepEqual(steps.find(step => step.min === 75).delivered.map(item => item.kind), ['lock-cleared'], 'the stale incident is dropped (RS5)');
  assert.deepEqual(deliveredOf(rg), [[65, 'incident'], [75, 'lock-cleared'], [425, 'reminder']], 'the reminder comes six hours after the merged notice (minute 65), not after a late incident: ' + JSON.stringify(deliveredOf(rg)));
});

test('F002 S11a (scenario 11, guard) an open, notified incident closed by removing its project is silent: no recovery, then or later', async t => {
  const rg = retryRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [tk(A1, 'synced')] : [tk(B1, 'unreachable')]) });
  const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'alpha') };
  const steps = await walk(rg, at(0, 60), { configAt: min => (min >= 35 ? reduced : rg.config) });
  assert.deepEqual(deliveredOf(rg), [[30, 'incident']], JSON.stringify(deliveredOf(rg)));
  assert.equal(steps.at(-1).latest.incident.status, 'ok');
  assert.equal(steps.at(-1).latest.notification_pending, false);
});

test('F002 S11b (scenario 11) a held recovery for an earlier incident survives a degraded configuration close and is sent in that healthy run', async t => {
  const rg = retryRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [tk(A1, 'synced')] : [tk(B1, min <= 30 || (min >= 40 && min < 45) ? 'unreachable' : 'synced')]), failIf: (min, kind) => min === 35 && kind === 'recovery' });
  const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'alpha') };
  await walk(rg, at(0, 60), { configAt: min => (min >= 45 ? reduced : rg.config) });
  assert.deepEqual(failedOf(rg), [[35, 'recovery']]);
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [45, 'recovery']], 'held while beta failed again (minute 40), sent in the healthy run that dropped it: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)), 'it names the earlier incident');
});

test('F002 S12a (scenario 12) boot grace with a held recovery: held while unhealthy during the grace, and one recovery when sync heals within the grace', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, min <= 30 || min === 40 ? 'unreachable' : 'synced')], probeAt: min => min !== 40 && min > 30,
    uptimeAt: min => (min < 40 ? 3 * HOUR : (min - 38) * MIN), failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 60));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [45, 'recovery']], 'nothing at 40 (reboot, unhealthy), one recovery at 45 (still inside the 10 minute grace): ' + JSON.stringify(deliveredOf(rg)));
});

test('F002 S12b (scenario 12) a failure that outlasts the boot grace: the recovery stays held, the new incident opens from its own start, and one recovery follows', async t => {
  const up = healthyAt([35, 40], [75]);
  const rg = retryRig(t, { tasksAt: (project, min) => [tk(B1, up(min) ? 'synced' : 'unreachable')], probeAt: up, uptimeAt: min => (min < 40 ? 3 * HOUR : (min - 38) * MIN), failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 90));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [70, 'incident'], [75, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[2].body.includes(stampAt(40)), rg.delivered[2].body);
});

test('F002 S13 (scenario 13, guard) lock-blocked runs leave a held recovery untouched: no send, no attempt, state unchanged; the next healthy holder run sends it', async t => {
  const rg = retryRig(t, { lock: true, tasksAt: (project, min) => [tk(B1, min <= 30 ? 'unreachable' : 'synced')], probeAt: min => min > 30, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  let held = null;
  const steps = await walk(rg, at(0, 80), { hook: min => {
    if (min === 40) { held = readFileSync(join(rg.root, 'state.json'), 'utf8'); foreignLockText(rg); }
    if (min === 65) { assert.equal(readFileSync(join(rg.root, 'state.json'), 'utf8'), held, 'blocked runs never touch state.json'); removeLock(rg); }
  } });
  assert.deepEqual(steps.filter(step => step.min >= 40 && step.min < 65).map(step => step.exit), [5, 5, 5, 5, 5], 'blocked runs exit 5');
  assert.deepEqual(failedOf(rg), [[35, 'recovery']], 'and make no send attempt');
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [65, 'recovery']], JSON.stringify(deliveredOf(rg)));
});

// ---------------------------------------------------------------------------------------------------------------------
// F002 repair round 1 (decision 002): M1 lock incident cleared next to a configuration close, M3 an open incident closed by
// configuration while an obligation names an earlier incident, N9a and N9b merge runs.

test('F002 M1 a lock incident that clears in the same holder run as a configuration close is not a silent close: exactly one recovery, naming the merged incident, and nothing afterwards', async t => {
  const rg = retryRig(t, { lock: true, projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' || min < 5 ? [tk(A1, 'synced')] : [tk(B1, 'unreachable')]) });
  const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'alpha') };
  const steps = await walk(rg, at(0, 70), { hook: min => { if (min === 10) foreignLockText(rg); if (min === 45) removeLock(rg); }, configAt: min => (min >= 45 ? reduced : rg.config) });
  assert.deepEqual(steps.filter(step => step.min >= 10 && step.min < 45).map(step => step.exit), steps.filter(step => step.min >= 10 && step.min < 45).map(() => 5), 'blocked from 10 to 40');
  assert.equal(rg.delivered[0].title, 'Kordrun sync launcher needs attention', 'the pre-lock incident is delivered at its threshold');
  assert.deepEqual(deliveredOf(rg), [[40, 'incident'], [45, 'recovery']], 'the lock is free and beta is gone: the user is told it resolved, once: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(5)), 'the recovery names the merged incident since minute 5: ' + rg.delivered[1].body);
  assert.equal(steps.find(step => step.min === 45).latest.incident.status, 'ok');
  assert.ok(pendingOf(steps, 45, 70).every(value => value === false), 'nothing pending afterwards');
});

test('F002 M3 an open incident closed by configuration while an obligation names an earlier incident: exactly one recovery, naming that earlier incident', async t => {
  const rg = retryRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [tk(A1, 'synced')] : [tk(B1, min <= 30 || (min >= 40 && min <= 70) ? 'unreachable' : 'synced')]),
    failIf: (min, kind) => (min === 35 && kind === 'recovery') || (min === 70 && kind === 'incident') });
  const reduced = { ...rg.config, projects: rg.config.projects.filter(item => item.name === 'alpha') };
  const steps = await walk(rg, at(0, 95), { configAt: min => (min >= 75 ? reduced : rg.config) });
  assert.deepEqual(failedOf(rg), [[35, 'recovery'], [70, 'incident']]);
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [75, 'recovery']], 'the second incident closes silently, the earlier one is recovered once: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)) && !rg.delivered[1].body.includes(stampAt(40)), 'it names the incident since minute 0: ' + rg.delivered[1].body);
  assert.ok(pendingOf(steps, 75, 95).every(value => value === false));
});

test('F002 N9a a due reminder in a merge run is sent before "lock cleared", and both carry the current conditions', async t => {
  const rg = retryRig(t, { lock: true, tasksAt: (project, min) => [tk(B1, min <= 375 ? 'unreachable' : 'busy')], probeAt: min => min > 375 });
  const steps = await walk(rg, at(0, 420), { hook: min => { if (min === 380) foreignLockText(rg); if (min === 415) removeLock(rg); } });
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [410, 'incident'], [415, 'reminder'], [415, 'lock-cleared']], 'delivered: ' + JSON.stringify(deliveredOf(rg)));
  assert.deepEqual(steps.find(step => step.min === 415).delivered.map(item => item.kind), ['reminder', 'lock-cleared'], 'the reminder first');
  for (const item of rg.delivered.slice(2)) {
    assert.ok(/1 busy/.test(item.body), item.kind + ' shows the current condition: ' + item.body);
    assert.ok(!item.body.includes('Safe manual recovery') && !/service-unreachable/.test(item.body), item.kind + ' carries nothing of the earlier outage: ' + item.body);
  }
});

test('F002 N9b a failed recovery in a merge run is retried by the next healthy run, with no later incident to supply the obligation', async t => {
  const rg = retryRig(t, { lock: true, tasksAt: () => [tk(B1, 'synced')], failIf: (min, kind) => min === 40 && kind === 'recovery' });
  foreignLockText(rg);
  const steps = await walk(rg, at(0, 40), { hook: min => { if (min === 40) removeLock(rg); } });
  assert.equal(rg.delivered[0].title, 'Kordrun sync launcher needs attention');
  assert.deepEqual(failedOf(rg), [[40, 'recovery']], 'the merge run is healthy and its recovery fails');
  const status = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.equal(status.status.notification_pending, true);
  assert.equal(status.status.pending_notification.state, 'retrying', 'a healthy run failed to send it, so it is retrying, not held');
  assert.ok(steps.at(-1).latest.notification_pending);
  await walk(rg, at(45, 70));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [45, 'recovery']], 'exactly one recovery at the next healthy run: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)), 'it names the merged incident (since minute 0): ' + rg.delivered[1].body);
});

// =====================================================================================================================
// Follow-up F003 (decision 001): this run's evidence versus progress between runs. Section A drives the launcher with the
// REAL audit-sync runtime (syncMain for the launcher's `sync --all`, autoSync for background uploads) against an isolated
// central store and a loopback service whose health and upload answers the test controls. Only Date is simulated (the
// launcher clock, last_success_at, acked_at and backoff agree); timers stay real; the notifier is injected. Every user
// location is redirected into a temporary folder and KORDRUN_REQUIRE_OVERRIDES is set: nothing of this machine is read or written.
// =====================================================================================================================

/** Loopback service: `health` answers GET /v1/health; `upload(projectId, okSoFarThisRun)` returns 'ok', a status code or 'refuse' (connection reset). */
async function f3Service(t) {
  const s = { health: 200, upload: () => 'ok', posts: [], accepted: 0, okThisRun: {}, revisions: new Map() };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', chunk => chunks.push(chunk));
    req.on('end', () => {
      const path = req.url.split('?')[0];
      if (req.method === 'GET' && path.endsWith('/v1/health')) { res.writeHead(s.health, { 'content-type': 'application/json' }); res.end(s.health === 200 ? '{"status":"ok"}' : '{"error":"unavailable"}'); return; }
      if (req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(path.includes('/request-keys') ? '{"source_keys":[],"next_after":null}' : '{"documents":[]}'); return; }
      const project = decodeURIComponent(path.split('/')[3] ?? '');
      const mode = s.upload(project, s.okThisRun[project] ?? 0);
      if (mode === 'refuse') { req.socket.destroy(); return; }
      if (mode !== 'ok') { res.writeHead(Number(mode), { 'content-type': 'application/json' }); res.end('{"error":"unavailable"}'); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      s.posts.push({ project, docs: body.documents.map(doc => doc.path) });
      s.okThisRun[project] = (s.okThisRun[project] ?? 0) + 1; s.accepted += 1;
      const documents = body.documents.map(doc => { const key = project + ':' + doc.path; const revision = (s.revisions.get(key) ?? 0) + 1; s.revisions.set(key, revision); return { path: doc.path, sha256: doc.sha256, revision, new: true }; });
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ batch_id: 'batch-' + s.accepted, status: 'accepted', documents, records: [], requests: { inserted: body.requests.length, existing: 0 } }));
    });
  });
  await new Promise(done => server.listen(0, '127.0.0.1', done));
  server.unref();
  t.after(() => new Promise(done => { server.closeAllConnections?.(); server.close(() => done()); }));
  s.url = 'http://127.0.0.1:' + server.address().port;
  s.resetRun = project => { if (project) s.okThisRun[project] = 0; else s.okThisRun = {}; };
  return s;
}

/**
 * The real-runtime rig. `projects` = [{ name, id }] (one fixture repository and one started task each), `notify(message, kind, minute)` ->
 * { ok, code }, `launcherConfig` (extra launcher configuration), `realLock` (the real owner lock on launcher.lock with the simulated clock).
 * Returns { service, projects, moveTo(minute), run(minute), autoSync(name), foreignLock(), clearLock(), captured, ... }.
 */
async function f3Rig(t, { projects = [{ name: 'alpha', id: 'rt-alpha' }], notify = () => ({ ok: true, code: null }), launcherConfig = {}, realLock = false } = {}) {
  const dir = tempDir(t, 'kordrun-f003-');
  const service = await f3Service(t);
  const syncDir = join(dir, 'sync store'), credDir = join(dir, 'credentials'), home = join(dir, 'home');
  for (const folder of [credDir, home]) mkdirSync(folder, { recursive: true });
  const central = join(dir, 'audit-central.json');
  writeFileSync(central, JSON.stringify({ schema_version: 1, sync_dir: syncDir, credential_dir: credDir, service_url: service.url }));
  const list = [];
  for (const spec of projects) {
    const config = { ...defaultConfig(), project: { id: spec.id, name: spec.name }, schema_version: 3, audit: { storage: 'central', summary: true } };
    const project = createProject(t, { config, name: spec.name });
    const credential = join(credDir, spec.id + '.json');
    writeFileSync(credential, JSON.stringify({ schema_version: 1, kind: 'kordrun-audit-credential', project: spec.id, credential: 'kordrun-ak1.0123456789abcdef.' + 'x'.repeat(43) }), { mode: 0o600 });
    if (process.platform !== 'win32') chmodSync(credential, 0o600);
    // The environment of every runtime call: the fixture's, without any KORDRUN_ or DAYFLOW_ value of this machine, every user location redirected.
    const env = Object.fromEntries(Object.entries(project.env).filter(([name]) => !/^(KORDRUN|DAYFLOW)_/i.test(name)));
    Object.assign(env, { HOME: home, USERPROFILE: home, APPDATA: join(home, 'AppData'), LOCALAPPDATA: join(home, 'Local'), XDG_DATA_HOME: join(home, 'xdg-data'), XDG_CONFIG_HOME: join(home, 'xdg-config'),
      KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: central });
    // Real time: create the task with the real runtime (its own autoSync uploads the initial documents).
    const started = await runChildProcess([RUNTIME, 'start', 'sync-task', '--prompt-file', project.prompt], { cwd: project.root, env });
    assert.equal(started.status, 0, started.stdout + started.stderr);
    const taskPath = JSON.parse(started.stdout).taskPath;
    const files = auditSync.centralTaskFiles(project.root, { id: spec.id, tasksRoot: config.tasks.root, repositorySlug: config.repository.slug, summary: true }, { env });
    const tree = join(syncDir, 'projects', spec.id, 'tree', ...taskPath.split('/'));
    let n = 0;
    list.push({ name: spec.name, id: spec.id, root: project.root, env, files, taskPath, tree,
      writeDoc(label = 'doc') { n += 1; const file = join(tree, label + '-' + n + '.md'); writeFileSync(file, '# ' + label + ' ' + n + '\n'); return file; } });
  }
  // Simulated time from here on: the first whole hour at least a day after the real setup, so that every real timestamp of the setup is older.
  const base = Math.ceil((Date.now() + 24 * HOUR) / HOUR) * HOUR;
  t.mock.timers.enable({ apis: ['Date'], now: base });
  let mono = 1000;
  const root = join(dir, 'launcher-state');
  mkdirSync(root, { recursive: true });
  const parsed = parseLauncherConfig(JSON.stringify({ schema_version: 1, distro: 'TestDistro', uid: 1000, ...launcherConfig,
    projects: list.map(p => ({ name: p.name, cwd: p.root, node: process.execPath, runtime: RUNTIME })) }));
  assert.ok(parsed.config, JSON.stringify(parsed.problems));
  const config = parsed.config;
  const byCwd = new Map(list.map(p => [p.root, p]));
  const notifies = [], captured = [];
  let pid = 7000;
  const lockDeps = ownerLockDeps({ now: () => Date.now(), monotonic: () => mono });
  const minuteNow = () => Math.round((Date.now() - base) / MIN);
  const deps = {
    root, now: () => Date.now(), monotonic: () => mono, pid: 4242, uptimeMs: () => 3 * HOUR, timer: () => () => {}, killTree: () => {},
    probeHealth: launcher.createHealthProbe({ url: service.url }),
    wslExec: async () => ({ status: 0, stdout: 'ActiveState=active\nSubState=running\nNRestarts=0\n', stderr: '' }),
    notify: async message => {
      const kind = /lock cleared/i.test(message.title) ? 'lock-cleared' : /recover/i.test(message.title) ? 'recovery' : /still failing/i.test(message.title) ? 'reminder' : /needs attention/i.test(message.title) ? 'incident' : 'other';
      const sent = notify(message, kind, minuteNow());
      notifies.push({ minute: minuteNow(), kind, ok: sent.ok, code: sent.code, title: message.title, body: message.body });
      return sent;
    },
    // The launcher's spawn of `runtime sync --all --deadline-seconds D`, shimmed in-process onto the real syncMain.
    spawn: (argv, { cwd }) => {
      const p = byCwd.get(cwd);
      const done = (async () => {
        service.resetRun(p.id);
        const r = await auditSync.syncMain(argv[2], argv.slice(3), { files: p.files, env: p.env, requireTask: taskPath => auditSync.requireLocalTask(p.files, taskPath) });
        captured.push({ minute: minuteNow(), project: p.name, exitCode: r.exitCode, output: r.output });
        return { exitCode: r.exitCode, stdout: JSON.stringify(r.output), stderr: '', error: null };
      })();
      return { pid: pid++, done };
    },
    ...(realLock ? { lockDeps } : { acquireLock: () => ({ held: true, token: 'fake', release() {} }) }),
  };
  const readJson = name => { try { return JSON.parse(readFileSync(join(root, name), 'utf8')); } catch { return null; } };
  const moveTo = minute => { t.mock.timers.setTime(base + minute * MIN); mono = 1000 + minute * MIN; };
  const minuteOf = value => (typeof value === 'string' ? Math.round((Date.parse(value) - base) / MIN * 100) / 100 : null);
  const condLabel = key => { if (key === '*') return '*'; const [project, task] = key.split('\t'); return project + '/' + (task === '*' ? '*' : 'task'); };
  /** One launcher run at `minute`: everything an assertion needs, read back from the files the launcher saved. */
  async function run(minute) {
    moveTo(minute);
    const before = readJson('state.json');
    const firstNotify = notifies.length, firstCapture = captured.length;
    const result = await runLauncher({ config, deps });
    const after = readJson('state.json');
    const latest = result.latest;
    const status = readLauncherStatus({ root, config, nowMs: Date.now() });
    const sent = notifies.slice(firstNotify);
    const syncs = captured.slice(firstCapture).map(c => {
      const prev = normalizeState(before).projects?.[c.project] ?? {};
      const cls = classifyProject(c.output, { exitCode: c.exitCode, previous: prev, nowMs: Date.parse(latest?.started_at ?? new Date().toISOString()), intervalMinutes: config.interval_minutes, reminderHours: config.reminder_hours });
      return { project: c.project, exit: c.exitCode, tasks: (c.output.tasks ?? []).map(task => ({ status: task.status, category: task.category, batches: task.progress?.batches ?? 0, pending: task.pending?.documents ?? null })),
        outcomes: cls.tasks.map(item => item.outcome), kinds: cls.tasks.map(item => item.kind ?? null), project_health: cls.health, acknowledged: cls.acknowledged };
    });
    return {
      minute, exit: result.exitCode, health: latest?.health ?? null, serviceHealthy: latest?.service?.healthy ?? null, syncs,
      projects: (latest?.projects ?? []).map(p => ({ name: p.name, category: p.category, health: p.health, exit: p.exit_code, batches: p.progress?.batches ?? 0 })),
      conditions: Object.fromEntries(Object.entries(after?.conditions ?? {}).map(([key, value]) => [condLabel(key), { kind: value.kind, runs: value.runs, observed_ms: value.observed_ms, since: minuteOf(value.since) }])),
      incident: after?.incident ? { status: after.incident.status, since: minuteOf(after.incident.since), id: minuteOf(after.incident.incident_id) } : null,
      owed: after?.recovery_owed ? { id: minuteOf(after.recovery_owed.incident_id), attempts: after.recovery_owed.attempts } : null,
      delivered: sent.filter(item => item.ok).map(item => item.kind), failed: sent.filter(item => !item.ok).map(item => item.kind),
      titles: sent.filter(item => item.ok).map(item => item.title), bodies: sent.filter(item => item.ok).map(item => item.body),
      pending: latest?.notification_pending ?? null, statusExit: status.exitCode, statusPending: status.status.pending_notification?.state ?? null,
      statusLastCode: status.status.pending_notification?.last_code ?? null,
    };
  }
  /** autoSync of one project's task at the current simulated time (the record and hook path of the runtime), with the fixture environment. */
  async function autoSync(name) {
    const p = list.find(item => item.name === name) ?? list[0];
    service.resetRun(p.id);
    const r = await auditSync.autoSync(p.files, p.taskPath, { env: p.env });
    return { status: r.status, category: r.category, batches: r.progress?.batches ?? 0 };
  }
  const foreignLock = () => writeFileSync(join(root, 'launcher.lock'), JSON.stringify({ ...ownerRecord({ kind: launcher.LAUNCHER_LOCK_KIND, deps: lockDeps }), pid: 987654, token: 'foreign-token',
    machine: { platform: 'plan9', host_hash: 'f'.repeat(16), boot_id: null, pid_namespace: null } }) + '\n');
  const clearLock = () => rmSync(join(root, 'launcher.lock'), { force: true });
  return { base, dir, root, config, service, projects: list, moveTo, run, autoSync, foreignLock, clearLock, notifies, captured, minuteOf };
}

const f3Outage = rig => { rig.service.health = 503; rig.service.upload = () => 503; };
const f3Healthy = rig => { rig.service.health = 200; rig.service.upload = () => 'ok'; };
const f3FirstRecoveryFails = () => { let failed = false; return (message, kind) => (kind === 'recovery' && !failed ? (failed = true, { ok: false, code: 'toast-failed' }) : { ok: true, code: null }); };
/** Asserts the fields present in `expected` against one run record. `conditions` maps label to kind; `owed` and `incident` compare minutes. */
function f3Expect(r, expected, label) {
  const say = what => label + ', minute ' + r.minute + ': ' + what;
  const same = (field, value, actual) => assert.deepEqual(actual, value, say(field + ' ' + JSON.stringify(actual) + ', expected ' + JSON.stringify(value)));
  if ('exit' in expected) same('exit', expected.exit, r.exit);
  if ('health' in expected) same('run health', expected.health, r.health);
  if ('conditions' in expected) same('conditions', expected.conditions, Object.fromEntries(Object.entries(r.conditions).map(([key, value]) => [key, value.kind])));
  if ('incident' in expected) same('incident', expected.incident, Object.fromEntries(Object.keys(expected.incident).map(key => [key, r.incident?.[key]])));
  if ('owed' in expected) same('recovery_owed', expected.owed, expected.owed === null || r.owed === null ? r.owed : Object.fromEntries(Object.keys(expected.owed).map(key => [key, r.owed[key]])));
  if ('delivered' in expected) same('delivered notices', expected.delivered, r.delivered);
  if ('failed' in expected) same('failed sends', expected.failed, r.failed);
  if ('pending' in expected) same('notification_pending', expected.pending, r.pending);
  if ('statusExit' in expected) same('status exit', expected.statusExit, r.statusExit);
  if ('statusPending' in expected) same('status pending_notification.state', expected.statusPending, r.statusPending);
}

/** The outage 0-30 (503 on both endpoints), the incident delivered at 30; every condition shape is asserted at every run. */
async function f3Outage030(rig, label, { star }) {
  const [alpha] = rig.projects;
  const conditions = { 'alpha/task': 'http-5xx', ...(star ? { '*': 'service' } : {}) };
  rig.moveTo(0); alpha.writeDoc('outage');
  if (star) f3Outage(rig); else rig.service.upload = () => 503;
  const runs = [];
  for (const minute of at(0, 30)) {
    const r = await rig.run(minute);
    runs.push(r);
    f3Expect(r, minute < 30
      ? { exit: 0, health: 'failed', conditions, incident: { status: 'degraded', since: 0 }, owed: null, delivered: [], pending: false, statusExit: 0 }
      : { exit: 0, health: 'failed', conditions, incident: { status: 'open', id: 0 }, owed: { id: 0, attempts: 0 }, delivered: ['incident'], pending: false, statusExit: 4 }, label);
  }
  assert.deepEqual(runs[6].titles, ['Kordrun audit sync needs attention']);
  return runs;
}

test('F003 case 1 (main sequence, real runtime): an upload by another process at minute 37 does not mask the renewed outage at 40 and 45: the incident restarts at 40, the recovery stays owed and held, and exactly one recovery is delivered at 50', { timeout: 240000 }, async t => {
  const rig = await f3Rig(t, { notify: f3FirstRecoveryFails() });
  const [alpha] = rig.projects;
  const conditions = { 'alpha/task': 'http-5xx', '*': 'service' };
  await f3Outage030(rig, 'main', { star: true });
  f3Healthy(rig);
  const r35 = await rig.run(35);
  f3Expect(r35, { exit: 0, health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: { id: 0, attempts: 1 }, delivered: [], failed: ['recovery'], pending: true, statusExit: 4, statusPending: 'retrying' }, 'main');
  assert.equal(r35.statusLastCode, 'toast-failed');
  rig.moveTo(36); alpha.writeDoc('between');
  rig.moveTo(37);
  const auto = await rig.autoSync('alpha');
  assert.deepEqual([auto.status, auto.batches], ['synced', 1], 'the automatic upload at minute 37 succeeded: ' + JSON.stringify(auto));
  rig.moveTo(40); alpha.writeDoc('again'); f3Outage(rig);
  const r40 = await rig.run(40);
  assert.equal(r40.syncs[0].tasks[0].category, 'http-5xx', 'the runtime reports the 503: ' + JSON.stringify(r40.syncs));
  assert.equal(r40.syncs[0].tasks[0].batches, 0, 'and nothing was acknowledged in this run');
  const held = { exit: 0, health: 'failed', conditions, incident: { status: 'degraded', since: 40 }, owed: { id: 0, attempts: 1 }, delivered: [], failed: [], pending: true, statusExit: 4, statusPending: 'held' };
  f3Expect(r40, held, 'main');
  assert.deepEqual([r40.conditions['alpha/task'].runs, r40.conditions['*'].runs], [1, 1], 'both conditions are observed (timed) from minute 40');
  assert.equal(r40.projects[0].health, 'failed', 'the project is failed, not progressing');
  const r45 = await rig.run(45);
  f3Expect(r45, held, 'main');
  assert.deepEqual([r45.conditions['alpha/task'].runs, r45.conditions['*'].runs], [2, 2]);
  f3Healthy(rig);
  const r50 = await rig.run(50);
  f3Expect(r50, { exit: 0, health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: ['recovery'], pending: false, statusExit: 0 }, 'main');
  assert.equal(r50.titles[0], 'Kordrun audit sync recovered');
  assert.ok(r50.bodies[0].includes(stampOf(rig.base)), 'the recovery names the incident of minute 0: ' + r50.bodies[0]);
  const r55 = await rig.run(55);
  f3Expect(r55, { exit: 0, health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: [], pending: false, statusExit: 0 }, 'main');
});

test('F003 case 1 control (guard): the same sequence without the upload at minute 37 is correct on the old code: held at 40 and 45, one recovery at 50, none at 55', { timeout: 240000 }, async t => {
  const rig = await f3Rig(t, { notify: f3FirstRecoveryFails() });
  const [alpha] = rig.projects;
  await f3Outage030(rig, 'control', { star: true });
  f3Healthy(rig);
  f3Expect(await rig.run(35), { health: 'healthy', owed: { id: 0, attempts: 1 }, failed: ['recovery'], pending: true, statusPending: 'retrying' }, 'control');
  rig.moveTo(40); alpha.writeDoc('again'); f3Outage(rig);
  const held = { health: 'failed', conditions: { 'alpha/task': 'http-5xx', '*': 'service' }, incident: { status: 'degraded', since: 40 }, owed: { id: 0, attempts: 1 }, delivered: [], pending: true, statusExit: 4, statusPending: 'held' };
  f3Expect(await rig.run(40), held, 'control');
  f3Expect(await rig.run(45), held, 'control');
  f3Healthy(rig);
  const r50 = await rig.run(50);
  f3Expect(r50, { health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: ['recovery'], pending: false, statusExit: 0 }, 'control');
  f3Expect(await rig.run(55), { delivered: [], owed: null, pending: false }, 'control');
});

test('F003 case 2 (variant A, real runtime): health answers 200 throughout and only the upload returns 503: the same expectations without the service condition', { timeout: 240000 }, async t => {
  const rig = await f3Rig(t, { notify: f3FirstRecoveryFails() });
  const [alpha] = rig.projects;
  await f3Outage030(rig, 'variant A', { star: false });
  rig.service.upload = () => 'ok';
  f3Expect(await rig.run(35), { health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: { id: 0, attempts: 1 }, delivered: [], failed: ['recovery'], pending: true, statusExit: 4, statusPending: 'retrying' }, 'variant A');
  rig.moveTo(36); alpha.writeDoc('between');
  rig.moveTo(37);
  assert.equal((await rig.autoSync('alpha')).status, 'synced');
  rig.moveTo(40); alpha.writeDoc('again'); rig.service.upload = () => 503;
  const held = { exit: 0, health: 'failed', conditions: { 'alpha/task': 'http-5xx' }, incident: { status: 'degraded', since: 40 }, owed: { id: 0, attempts: 1 }, delivered: [], failed: [], pending: true, statusExit: 4, statusPending: 'held' };
  const r40 = await rig.run(40);
  f3Expect(r40, held, 'variant A');
  assert.equal(r40.serviceHealthy, true, 'the probe is healthy');
  assert.equal(r40.projects[0].health, 'failed');
  f3Expect(await rig.run(45), held, 'variant A');
  rig.service.upload = () => 'ok';
  f3Expect(await rig.run(50), { health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: ['recovery'], pending: false, statusExit: 0 }, 'variant A');
  f3Expect(await rig.run(55), { delivered: [], pending: false }, 'variant A');
});

/** Variant B: the launcher.lock is blocked 0-30 (pre-lock notice at 30), another process uploads at 32, the lock is cleared and the outage returns at 35. */
async function f3VariantB(t, { holderAtMinus5 }) {
  const rig = await f3Rig(t, { realLock: true, launcherConfig: { retention: { days: 14, max_runs: 10 } } });
  const [alpha] = rig.projects;
  f3Healthy(rig);
  if (holderAtMinus5) f3Expect(await rig.run(-5), { exit: 0, health: 'healthy', delivered: [] }, 'variant B');
  rig.moveTo(0); rig.foreignLock();
  const blocked = [];
  for (const minute of at(0, 30)) blocked.push(await rig.run(minute));
  assert.ok(blocked.every(r => r.exit === 5), 'blocked runs exit 5: ' + blocked.map(r => r.exit));
  assert.deepEqual(blocked.map(r => r.delivered), [[], [], [], [], [], [], ['incident']], 'only the pre-lock notice at 30: ' + JSON.stringify(blocked.map(r => r.delivered)));
  assert.equal(blocked[6].titles[0], 'Kordrun sync launcher needs attention');
  rig.moveTo(31); alpha.writeDoc('during-lock');
  rig.moveTo(32);
  assert.equal((await rig.autoSync('alpha')).status, 'synced', 'the automatic upload at minute 32 succeeded');
  rig.moveTo(34); rig.clearLock(); alpha.writeDoc('after-lock'); f3Outage(rig);
  return rig;
}

test('F003 case 3 (variant B, real runtime and real launcher lock): the upload at 32 does not close the merged incident at 35; "lock cleared" is sent, no recovery; open at 40 and 45; one recovery at 50', { timeout: 240000 }, async t => {
  const rig = await f3VariantB(t, { holderAtMinus5: true });
  const open = { exit: 0, health: 'failed', conditions: { 'alpha/task': 'http-5xx', '*': 'service' }, incident: { status: 'open', id: 0 }, owed: { id: 0 }, pending: false, statusExit: 4 };
  const r35 = await rig.run(35);
  f3Expect(r35, { ...open, delivered: ['lock-cleared'] }, 'variant B');
  assert.equal(r35.titles[0], 'Kordrun sync launcher lock cleared');
  f3Expect(await rig.run(40), { ...open, delivered: [] }, 'variant B');
  f3Expect(await rig.run(45), { ...open, delivered: [] }, 'variant B');
  f3Healthy(rig);
  const r50 = await rig.run(50);
  f3Expect(r50, { health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: ['recovery'], pending: false, statusExit: 0 }, 'variant B');
  assert.ok(r50.bodies[0].includes(stampOf(rig.base)), 'the recovery names the merged incident (since minute 0): ' + r50.bodies[0]);
  f3Expect(await rig.run(55), { delivered: [], pending: false }, 'variant B');
});

test('F003 case 3 X1 (variant B first sighting, real runtime): with no holder run before the lock, the upload at 32 is a first sighting at 35 and still does not mask the outage', { timeout: 240000 }, async t => {
  const rig = await f3VariantB(t, { holderAtMinus5: false });
  const open = { exit: 0, health: 'failed', conditions: { 'alpha/task': 'http-5xx', '*': 'service' }, incident: { status: 'open', id: 0 }, pending: false, statusExit: 4 };
  f3Expect(await rig.run(35), { ...open, delivered: ['lock-cleared'] }, 'variant B first sighting');
  f3Expect(await rig.run(40), { ...open, delivered: [] }, 'variant B first sighting');
  f3Healthy(rig);
  f3Expect(await rig.run(50), { health: 'healthy', conditions: {}, incident: { status: 'ok' }, owed: null, delivered: ['recovery'], pending: false, statusExit: 0 }, 'variant B first sighting');
  f3Expect(await rig.run(55), { delivered: [] }, 'variant B first sighting');
});

test('F003 case 4 X2 (real runtime): an upload by another process, then a connection reset with a failed probe at 40 and 45: the failure is observed with its own kind and timed', { timeout: 240000 }, async t => {
  const rig = await f3Rig(t, { notify: f3FirstRecoveryFails() });
  const [alpha] = rig.projects;
  await f3Outage030(rig, 'X2', { star: true });
  f3Healthy(rig);
  await rig.run(35);
  rig.moveTo(36); alpha.writeDoc('between');
  rig.moveTo(37);
  assert.equal((await rig.autoSync('alpha')).status, 'synced');
  rig.moveTo(40); alpha.writeDoc('again'); rig.service.health = 503; rig.service.upload = () => 'refuse';
  const r40 = await rig.run(40);
  const kind = r40.syncs[0].tasks[0].category;
  assert.notEqual(kind, 'synced', 'the runtime reports a failure category: ' + JSON.stringify(r40.syncs));
  f3Expect(r40, { health: 'failed', conditions: { 'alpha/task': kind, '*': 'service' }, incident: { status: 'degraded', since: 40 }, delivered: [], pending: true, statusExit: 4, statusPending: 'held' }, 'X2');
  assert.deepEqual([r40.conditions['alpha/task'].runs, r40.conditions['*'].runs], [1, 1], 'observed at 40');
  const r45 = await rig.run(45);
  assert.deepEqual([r45.conditions['alpha/task'].runs, r45.conditions['alpha/task'].observed_ms], [2, 5 * MIN], 'and timed: five minutes of observed time at 45');
});

test('F003 case 5 X3 (real runtime): one batch is acknowledged in the run and then the upload fails, with no earlier condition: a failure condition exists, task and project are failed, nothing is timed and nothing is notified', { timeout: 240000 }, async t => {
  const rig = await f3Rig(t);
  const [alpha] = rig.projects;
  f3Healthy(rig);
  f3Expect(await rig.run(-5), { health: 'healthy', conditions: {} }, 'X3');
  // Two revisions of one path give two batches: the first stays in the outbox after a failed autoSync, the second is journaled by the next one.
  rig.service.upload = () => 503;
  rig.moveTo(1); const file = alpha.writeDoc('two-revisions'); await rig.autoSync('alpha');
  rig.moveTo(2); writeFileSync(file, '# changed\n'); await rig.autoSync('alpha');
  rig.service.upload = (project, okSoFar) => (okSoFar >= 1 ? 503 : 'ok');
  const r5 = await rig.run(5);
  assert.equal(r5.syncs[0].tasks[0].category, 'http-5xx', JSON.stringify(r5.syncs));
  assert.equal(r5.syncs[0].tasks[0].batches, 1, 'one batch was acknowledged before the failure');
  f3Expect(r5, { exit: 0, health: 'failed', conditions: { 'alpha/task': 'http-5xx' }, delivered: [], failed: [], pending: false }, 'X3');
  assert.deepEqual(r5.syncs[0].outcomes, ['held'], 'the task is held, not progressing');
  assert.equal(r5.syncs[0].project_health, 'failed');
  assert.equal(r5.projects[0].health, 'failed', 'the project is failed');
  const condition = r5.conditions['alpha/task'];
  assert.deepEqual([condition.runs, condition.observed_ms, condition.since], [0, 0, 5], 'a held-created condition is not timed and starts now: ' + JSON.stringify(condition));
  assert.notEqual(r5.incident.status, 'open');
  f3Healthy(rig);
  f3Expect(await rig.run(10), { health: 'healthy', conditions: {}, delivered: [], pending: false }, 'X3');
});

test('F003 case 5 X4 (real runtime, two projects): alpha recovers while beta uploads a batch and then gets 503: no recovery while beta fails, one when beta clears', { timeout: 300000 }, async t => {
  const rig = await f3Rig(t, { projects: [{ name: 'alpha', id: 'rt-alpha' }, { name: 'beta', id: 'rt-beta' }], launcherConfig: { parallel: false } });
  const [alpha, beta] = rig.projects;
  rig.moveTo(0); alpha.writeDoc('outage'); f3Outage(rig);
  for (const minute of at(0, 30)) await rig.run(minute);
  rig.moveTo(33); const file = beta.writeDoc('two-revisions'); await rig.autoSync('beta');
  rig.moveTo(34); writeFileSync(file, '# changed\n'); await rig.autoSync('beta');
  rig.service.health = 200; rig.service.upload = (project, okSoFar) => (project === 'rt-beta' && okSoFar >= 1 ? 503 : 'ok');
  const r35 = await rig.run(35);
  assert.equal(r35.syncs.find(item => item.project === 'beta').tasks[0].batches, 1, 'beta acknowledged one batch');
  assert.equal(r35.syncs.find(item => item.project === 'beta').exit, 1, 'and then failed');
  f3Expect(r35, { health: 'failed', conditions: { 'beta/task': 'http-5xx' }, incident: { status: 'open', id: 0 }, delivered: [], pending: false, statusExit: 4 }, 'X4');
  assert.deepEqual([r35.conditions['beta/task'].runs, r35.conditions['beta/task'].observed_ms], [0, 0], 'held-created: not timed');
  assert.equal(r35.projects.find(item => item.name === 'beta').health, 'failed');
  f3Healthy(rig);
  const r40 = await rig.run(40);
  f3Expect(r40, { health: 'healthy', conditions: {}, incident: { status: 'ok' }, delivered: ['recovery'], owed: null, pending: false, statusExit: 0 }, 'X4');
  assert.ok(r40.bodies[0].includes(stampOf(rig.base)));
});

// ---------------------------------------------------------------------------------------------------------------------
// F003 section B: scripted runtime output. H is progress between runs (a last_success_at newer than the task memory, or a
// first sighting), C is this run's own acknowledged uploads (a progress count above 0; in legacy mode the invocation window).

/** One scripted task result: `success` is its last_success_at, `progress` the batches this run acknowledged. */
function f3Task(category, { task = B1, status = null, success = null, progress = 0, pending = 12 } = {}) {
  const statuses = { busy: 'busy', 'journal-busy': 'pending', budget: 'pending', backoff: 'backoff', rejected: 'rejected' };
  return syncTask({ task, status: status ?? statuses[category] ?? 'offline', category, reason: category, pending: docs(pending), pending_before: docs(pending),
    progress: { batches: progress, documents: progress, revisions: 0, requests: 0 }, ...(success ? { last_success_at: success } : {}) });
}
const outsideAt = minute => iso(T0 + minute * MIN);
const conditionsOf = rg => rg.read('state.json')?.conditions ?? {};
const taskKey = (project = 'alpha', task = B1) => project + '\t' + task;

test('F003 case 4 (scripted): historical progress before network, timeout and http-5xx failures never delays the incident: it opens 30 minutes after the first failing run, with an outside success between every failing run', async t => {
  for (const category of ['network', 'timeout', 'http-5xx']) {
    const rg = sceneRig(t, { tasksAt: (project, min) => [f3Task(category, { success: outsideAt(min - 2) })] });
    const steps = await timeline(rg, at(0, 40));
    assert.deepEqual(toasts(steps), [[30, 'incident']], category + ': ' + JSON.stringify(toasts(steps)));
    assert.ok(steps.every(step => step.latest.projects[0].health === 'failed' && step.health === 'failed'), category + ': project and run health are failed at every run: ' + steps.map(step => step.latest.projects[0].health));
    const condition = conditionsOf(rg)[taskKey()];
    assert.deepEqual([condition?.kind, condition?.runs], [category, 9], category + ': the condition is observed at every run: ' + JSON.stringify(condition));
  }
});

test('F003 case 6 (scripted): busy and journal-busy with progress between runs are progressing and clear; with nothing new they are unresolved from the first sighting again', async t => {
  for (const category of ['busy', 'journal-busy']) {
    const rg = sceneRig(t, { tasksAt: (project, min) => [f3Task(category, { success: min >= 5 ? outsideAt(3) : null })] });
    const [zero] = await timeline(rg, [0]);
    assert.equal(conditionsOf(rg)[taskKey()]?.kind, category, category + ': nothing new is unresolved from the first run');
    assert.equal(zero.latest.projects[0].health, 'stalled');
    const [five] = await timeline(rg, [5]);
    assert.equal(five.latest.projects[0].health, 'progressing', category + ': progress between runs is progressing');
    assert.equal(conditionsOf(rg)[taskKey()], undefined, category + ': and the condition is cleared');
    const [ten] = await timeline(rg, [10]);
    assert.equal(ten.latest.projects[0].health, 'stalled', category + ': the same success again is nothing new');
    assert.equal(conditionsOf(rg)[taskKey()]?.kind, category);
  }
});

test('F003 case 6 (scripted): busy or journal-busy with progress between runs and a failed probe: the service condition is observed and the run is failed', async t => {
  for (const category of ['busy', 'journal-busy']) {
    const rg = sceneRig(t, { tasksAt: (project, min) => [f3Task(category, { success: min >= 5 ? outsideAt(3) : null })], probeAt: min => min !== 5 });
    const steps = await timeline(rg, [0, 5]);
    assert.equal(steps[1].health, 'failed', category + ': the run is failed');
    assert.equal(conditionsOf(rg)['*']?.kind, 'service', category + ': the failed probe is observed: ' + JSON.stringify(conditionsOf(rg)));
    assert.equal(conditionsOf(rg)['*']?.runs, 1);
    assert.equal(conditionsOf(rg)[taskKey()], undefined, category + ': the task itself is progressing and cleared');
  }
});

test('F003 case 6 (scripted): a recovery is held while a task progresses on progress between runs alone (busy, journal-busy, budget), and is sent once a run has current evidence', async t => {
  for (const category of ['busy', 'journal-busy', 'budget']) {
    const rg = retryRig(t, { tasksAt: (project, min) => [min <= 30 ? tk(B1, 'unreachable') : min === 35 ? f3Task(category, { success: outsideAt(33) }) : tk(B1, 'synced')], probeAt: min => min > 30 });
    const first = await walk(rg, at(0, 35));
    assert.deepEqual(deliveredOf(rg), [[30, 'incident']], category + ': no recovery at 35: ' + JSON.stringify(deliveredOf(rg)));
    assert.equal(first.at(-1).latest.notification_pending, true, category + ': the held recovery is pending');
    const status = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
    assert.deepEqual([status.exitCode, status.status.pending_notification?.state], [4, 'held'], category + ': status shows it as held with exit 4');
    await walk(rg, at(40, 55));
    assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [40, 'recovery']], category + ': one recovery once a run is synced: ' + JSON.stringify(deliveredOf(rg)));
    assert.ok(rg.delivered[1].body.includes(stampAt(0)), category + ': it names the incident of minute 0');
  }
});

test('F003 case 7 (scripted): progress in one project or task never hides the failure of another: two projects, two tasks, and a failed probe next to progress between runs', async t => {
  const alphaBusy = min => f3Task('busy', { task: A1, success: outsideAt(min - 2) });
  const two = sceneRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [alphaBusy(min)] : [f3Task('network', { success: outsideAt(min - 2) })]) });
  const steps = await timeline(two, at(0, 40));
  assert.deepEqual(toasts(steps), [[30, 'incident']], 'alpha progresses between runs, beta fails: ' + JSON.stringify(toasts(steps)));
  assert.equal(conditionsOf(two)[taskKey('beta')]?.kind, 'network');
  assert.equal(conditionsOf(two)[taskKey('alpha', A1)], undefined, 'and alpha is cleared');
  const tasks = sceneRig(t, { tasksAt: (project, min) => [tk(A1, 'budget-progress'), f3Task('http-5xx', { success: outsideAt(min - 2) })] });
  assert.deepEqual(toasts(await timeline(tasks, at(0, 40))), [[30, 'incident']], 'one task drains with acknowledged uploads, the other fails with progress between runs');
  assert.equal(conditionsOf(tasks)[taskKey()]?.kind, 'http-5xx');
  const probe = sceneRig(t, { projects: ['alpha', 'beta'], tasksAt: (project, min) => (project === 'alpha' ? [alphaBusy(min)] : [tk(B1, 'synced')]), probeAt: () => false });
  const down = await timeline(probe, at(0, 40));
  assert.deepEqual(toasts(down), [[30, 'incident']], 'a failed probe is not hidden by progress between runs in one project: ' + JSON.stringify(toasts(down)));
  assert.equal(conditionsOf(probe)['*']?.kind, 'service');
});

// Legacy mode (a runtime that refuses --deadline-seconds): classifyProject over fabricated status and task output.
const f3LegacyEntry = (success, pending = 1) => ({ task: A1, pending_documents: Array.from({ length: pending }, (_, index) => 'doc-' + index), pending_revisions: 0, pending_requests: 0, outbox_batches: 0, last_success_at: success, rejected: null });
function f3Legacy({ before, after, run, memory = null }) {
  return classifyProject({ status_before: legacyStatus(before), status_after: legacyStatus(after), runs: run ? [{ task: A1, exitCode: 1, watchdogKilled: false, spawnError: null, attempted_at: iso(T0), ...run }] : [], status_error: null },
    { legacy: true, previous: memory ? { tasks: { [A1]: memory } } : {}, nowMs: T0 });
}
const f3OldMemory = { seen_at: iso(T0 - 5 * MIN), last_success_at: iso(T0 - 10 * MIN), synced_at: iso(T0 - 5 * MIN), first_seen_at: iso(T0 - 60 * MIN), pending: 1, blocked: 0 };
const offline = (error, success) => ({ output: { status: 'offline', last_error: error, last_success_at: success } });

test('F003 case 8 (legacy): progress that rests on the task memory alone (no status_before entry) is not acknowledgement: offline, timeout and a watchdog kill stay unresolved failures', () => {
  const outside = iso(T0 - 3 * MIN);
  const memoryOnly = f3Legacy({ before: [], after: [f3LegacyEntry(outside)], run: offline('http-503', outside), memory: f3OldMemory });
  assert.deepEqual([memoryOnly.tasks[0].outcome, memoryOnly.tasks[0].kind, memoryOnly.health], ['unresolved', 'network', 'failed'], 'offline: ' + JSON.stringify(memoryOnly.tasks[0]));
  const timeout = f3Legacy({ before: [], after: [f3LegacyEntry(outside)], run: offline('timeout', outside), memory: f3OldMemory });
  assert.deepEqual([timeout.tasks[0].outcome, timeout.tasks[0].kind], ['unresolved', 'network'], 'a timeout with only memory H is a network failure, not budget: ' + JSON.stringify(timeout.tasks[0]));
  const watchdog = f3Legacy({ before: [], after: [f3LegacyEntry(outside)], run: { output: null, exitCode: null, watchdogKilled: true }, memory: f3OldMemory });
  assert.deepEqual([watchdog.tasks[0].outcome, watchdog.tasks[0].kind], ['unresolved', 'watchdog-killed'], 'a watchdog kill with only memory H stays a failure: ' + JSON.stringify(watchdog.tasks[0]));
});

test('F003 case 8 (legacy, guard): a success that is already in status_before (an upload between runs) is unresolved, and a timeout or watchdog kill after progress inside the window stays budget and is progressing', () => {
  const outside = iso(T0 - 3 * MIN), inside = iso(T0 - 6000), older = iso(T0 - 10 * MIN);
  const between = f3Legacy({ before: [f3LegacyEntry(outside)], after: [f3LegacyEntry(outside)], run: offline('http-503', outside), memory: f3OldMemory });
  assert.deepEqual([between.tasks[0].outcome, between.tasks[0].kind], ['unresolved', 'network'], 'the baseline already holds the success: ' + JSON.stringify(between.tasks[0]));
  const timeout = f3Legacy({ before: [f3LegacyEntry(older)], after: [f3LegacyEntry(inside, 0)], run: offline('timeout', inside), memory: f3OldMemory });
  assert.deepEqual([timeout.tasks[0].outcome, timeout.tasks[0].kind, timeout.health], ['progressing', 'budget', 'progressing'], 'F001 rule kept for the invocation window: ' + JSON.stringify(timeout.tasks[0]));
  const watchdog = f3Legacy({ before: [f3LegacyEntry(older)], after: [f3LegacyEntry(inside, 0)], run: { output: null, exitCode: null, watchdogKilled: true }, memory: f3OldMemory });
  assert.deepEqual([watchdog.tasks[0].outcome, watchdog.tasks[0].kind], ['progressing', 'budget'], JSON.stringify(watchdog.tasks[0]));
});

test('F003 case 8 (legacy): an acknowledgement inside the invocation window followed by a failure is a held task with failed health, not progressing', () => {
  const inside = iso(T0 - 6000), older = iso(T0 - 10 * MIN);
  const held = f3Legacy({ before: [f3LegacyEntry(older, 2)], after: [f3LegacyEntry(inside, 1)], run: offline('http-503', inside), memory: f3OldMemory });
  assert.deepEqual([held.tasks[0].outcome, held.tasks[0].kind, held.health], ['held', 'network', 'failed'], JSON.stringify(held.tasks[0]));
  assert.equal(held.acknowledged, true, 'the window acknowledgement is current-run evidence');
});

test('F003 case 8 (legacy whole run): a window acknowledgement followed by a failure creates the held condition (not timed); the same failure without new progress is then observed and timed', async t => {
  const plan = { before: null, after: null, calls: 0, sync: null };
  const script = argv => {
    if (argv.includes('--deadline-seconds')) return USAGE_REFUSAL();
    if (argv[3] === 'status') { plan.calls += 1; return { exitCode: 0, stdout: JSON.stringify(legacyStatus([plan.calls === 1 ? plan.before : plan.after])) }; }
    return { exitCode: 1, stdout: JSON.stringify(plan.sync) };
  };
  const failure = success => ({ kind: 'kordrun-audit-sync', task: A1, status: 'offline', last_error: 'http-503', last_success_at: success, pending: { ...SYNCED, documents: 1 } });
  const rg = rig(t, { script });
  const inside5 = iso(T0 + 5 * MIN - 6000);
  Object.assign(plan, { before: f3LegacyEntry(iso(T0 - 10 * MIN), 2), after: f3LegacyEntry(inside5, 1), sync: failure(inside5), calls: 0 });
  const first = await rg.run(5 * MIN);
  const created = rg.read('state.json').conditions[taskKey('alpha', A1)];
  assert.ok(created, 'the held condition exists after the run: ' + JSON.stringify(rg.read('state.json').conditions));
  assert.deepEqual([created.kind, created.runs, created.observed_ms], ['network', 0, 0], 'created with this run kind and not timed: ' + JSON.stringify(created));
  assert.equal(first.latest.projects[0].health, 'failed');
  assert.equal(first.latest.health, 'failed');
  assert.deepEqual(rg.calls.notifies, []);
  Object.assign(plan, { before: f3LegacyEntry(inside5, 1), after: f3LegacyEntry(inside5, 1), sync: failure(inside5), calls: 0 });
  const second = await rg.run(5 * MIN);
  const timed = rg.read('state.json').conditions[taskKey('alpha', A1)];
  assert.equal(timed?.runs, 1, 'the next run, with nothing acknowledged in its window, observes and times it: ' + JSON.stringify(timed));
  assert.equal(second.latest.projects[0].health, 'failed');
});

test('F003 case 9 (scripted): a failed recovery send, then an outage masked by an outside upload, then the genuine recovery: exactly one recovery, at the genuine recovery', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [min <= 30 ? tk(B1, 'unreachable') : min === 35 ? tk(B1, 'synced') : min < 50 ? f3Task('http-5xx', { success: outsideAt(37) }) : tk(B1, 'synced')],
    probeAt: min => min > 30 && min < 40 || min >= 50, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  const steps = await walk(rg, at(0, 60));
  assert.deepEqual(failedOf(rg), [[35, 'recovery']]);
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [50, 'recovery']], 'nothing during the masked outage 40-45: ' + JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(0)));
  assert.ok(pendingOf(steps, 40, 45).every(value => value === true), 'held recovery is pending during the outage');
});

test('F003 case 9 (scripted): a renewed outage masked by an outside upload that lasts long enough to open a new incident: the recovery names the new incident', async t => {
  const rg = retryRig(t, { tasksAt: (project, min) => [min <= 30 ? tk(B1, 'unreachable') : min === 35 ? tk(B1, 'synced') : min < 100 ? f3Task('http-5xx', { success: outsideAt(37) }) : tk(B1, 'synced')],
    probeAt: min => min > 30 && min < 40 || min >= 100, failIf: (min, kind) => min === 35 && kind === 'recovery' });
  await walk(rg, at(0, 110));
  assert.deepEqual(deliveredOf(rg), [[30, 'incident'], [70, 'incident'], [100, 'recovery']], JSON.stringify(deliveredOf(rg)));
  assert.ok(rg.delivered[1].body.includes(stampAt(40)), 'the new incident starts at 40, not later: ' + rg.delivered[1].body);
  assert.ok(rg.delivered[2].body.includes(stampAt(40)), 'the recovery names the new incident: ' + rg.delivered[2].body);
});

// ---------------------------------------------------------------------------------------------------------------------
// F003 section C: table-driven invariants through runLauncher with scripted spawn output. One launcher run per combination of
// category group x evidence x probe x prior state, written into a state.json as the previous version of the launcher saves it.
// I1 failed or stalled health leaves conditions. I2 a delivered recovery needs a healthy run, no conditions, an ok incident and no
// task progressing on progress between runs alone. I3 an explicit failure is observed with its kind (no C) or exists after the run
// (C). I4 a failed probe with no current-run acknowledgement observes the service condition. I5 an owed recovery outside an open
// incident is pending with status exit 4. I6 progress between runs never changes the result of a failure category.
// I7 the service condition and the run health use the same current-run evidence.

const MATRIX_NOW = T0 + 24 * HOUR;
const MATRIX_GROUPS = ['synced', 'busy', 'journal-busy', 'budget', 'http-5xx', 'network', 'rejected'];
const MATRIX_FAILURES = ['http-5xx', 'network'];
const MATRIX_EVIDENCE = ['none', 'H', 'H-first', 'C', 'C+H'];
const MATRIX_PROBES = ['ok', 'failed', 'null'];
const MATRIX_PRIORS = ['ok', 'degraded-same', 'ok-owed', 'open-same'];
const matrixMemoryAt = iso(MATRIX_NOW - 60 * MIN);

/** The scripted runtime result of the task under test for one group and evidence. */
function matrixTask(group, evidence) {
  const success = evidence === 'H' || evidence === 'H-first' || evidence === 'C+H' ? iso(MATRIX_NOW - 3 * MIN) : matrixMemoryAt;
  const batches = evidence === 'C' || evidence === 'C+H' ? 1 : 0;
  const shape = {
    synced: { status: 'synced', category: 'synced', pending: 0 }, busy: { status: 'busy', category: 'busy', pending: 2, lock: { token: 'tok', verdict: 'live' } },
    'journal-busy': { status: 'pending', category: 'journal-busy', pending: 2 }, budget: { status: 'pending', category: 'budget', pending: 2 },
    'http-5xx': { status: 'offline', category: 'http-5xx', pending: 2 }, network: { status: 'offline', category: 'network', pending: 2 }, rejected: { status: 'rejected', category: 'rejected', pending: 2 },
  }[group];
  const { pending, ...fields } = shape;
  return syncTask({ task: B1, ...fields, reason: group, pending: docs(pending), pending_before: docs(pending + 1), last_success_at: success,
    progress: { batches, documents: batches, revisions: 0, requests: 0 } });
}
/** state.json as the launcher saves it: the task memory (absent for a first sighting), the earlier condition and the incident. */
function matrixState(group, evidence, prior) {
  const state = normalizeState(null);
  state.last_run_at = iso(MATRIX_NOW - 5 * MIN);
  state.last_run_duration_ms = 0;
  if (evidence !== 'H-first') {
    state.projects = { alpha: { tasks: { [B1]: { seen_at: iso(MATRIX_NOW - 5 * MIN), last_success_at: matrixMemoryAt, synced_at: iso(MATRIX_NOW - 5 * MIN), first_seen_at: iso(MATRIX_NOW - 2 * HOUR), pending: 2, blocked: 0 } } } };
  }
  const kind = group === 'synced' ? 'network' : group;
  const earlier = { kind, since: iso(MATRIX_NOW - 10 * MIN), last_seen: iso(MATRIX_NOW - 5 * MIN), runs: 3, observed_ms: 10 * MIN };
  if (prior === 'degraded-same') {
    state.conditions = { [taskKey()]: earlier };
    state.incident = { status: 'degraded', since: iso(MATRIX_NOW - 10 * MIN), consecutive_non_healthy: 3, observed_ms: 10 * MIN, last_observed_at: iso(MATRIX_NOW - 5 * MIN), incident_id: null, notified_at: null, last_reminder_at: null };
  } else if (prior === 'open-same') {
    state.conditions = { [taskKey()]: earlier };
    state.incident = { status: 'open', since: iso(MATRIX_NOW - 60 * MIN), consecutive_non_healthy: 12, observed_ms: 40 * MIN, last_observed_at: iso(MATRIX_NOW - 5 * MIN), incident_id: iso(MATRIX_NOW - 60 * MIN), notified_at: iso(MATRIX_NOW - 30 * MIN), last_reminder_at: null };
  } else if (prior === 'ok-owed') {
    state.recovery_owed = { incident_id: iso(MATRIX_NOW - 90 * MIN), attempts: 1, first_attempt_at: iso(MATRIX_NOW - 85 * MIN), last_code: 'toast-failed' };
  }
  return state;
}

let matrixCache = null;
/** Runs every combination once (a fresh state each time on one rig) and caches the observations for the invariant tests. */
async function runMatrix(t) {
  if (matrixCache) return matrixCache;
  let current = null, probe = UP, index = 0;
  const rg = rig(t, { script: () => ({ exitCode: current.status === 'synced' ? 0 : 1, stdout: JSON.stringify(syncOut([current])) }), probe: () => probe() });
  mkdirSync(rg.root, { recursive: true });
  const rows = [];
  for (const group of MATRIX_GROUPS) for (const evidence of MATRIX_EVIDENCE) for (const probeMode of MATRIX_PROBES) for (const prior of MATRIX_PRIORS) {
    current = matrixTask(group, evidence);
    probe = probeMode === 'ok' ? UP : probeMode === 'failed' ? DOWN : () => ({ ok: null, status: null, code: 'no-service-url' });
    writeFileSync(join(rg.root, 'state.json'), JSON.stringify(matrixState(group, evidence, prior)));
    rg.clock.now = MATRIX_NOW; rg.clock.mono = 1000 + index * 10 * MIN;
    rg.deps.pid = 10000 + index; index += 1;
    const before = rg.calls.notifies.length;
    const result = await runLauncher({ config: rg.config, deps: rg.deps });
    const state = rg.read('state.json');
    const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: MATRIX_NOW });
    const sent = rg.calls.notifies.slice(before).map(message => kindOf(message.title));
    rows.push({ group, evidence, probe: probeMode, prior, label: [group, evidence, 'probe ' + probeMode, 'prior ' + prior].join(' / '),
      exit: result.exitCode, health: result.latest?.health, projectHealth: result.latest?.projects?.[0]?.health, conditions: state?.conditions ?? {},
      incident: state?.incident?.status, owed: state?.recovery_owed ?? null, delivered: sent, pending: result.latest?.notification_pending, statusExit: status.exitCode,
      statusPending: status.status.pending_notification?.state ?? null });
  }
  matrixCache = rows;
  return rows;
}
const matrixReport = (violations, total) => violations.length + ' of ' + total + ' combinations violate it, for example: ' + violations.slice(0, 6).join(' | ');
const isFailureGroup = group => MATRIX_FAILURES.includes(group);
const isCurrentRunEvidence = evidence => evidence === 'C' || evidence === 'C+H';
const isHistoricalAlone = row => ['busy', 'journal-busy', 'budget'].includes(row.group) && (row.evidence === 'H' || row.evidence === 'H-first');

test('F003 invariants I1: a run whose health is failed or stalled leaves a non-empty condition set', async t => {
  const rows = await runMatrix(t);
  assert.equal(rows.length, MATRIX_GROUPS.length * MATRIX_EVIDENCE.length * MATRIX_PROBES.length * MATRIX_PRIORS.length);
  assert.ok(rows.every(row => row.exit === 0), 'every run completes');
  const violations = rows.filter(row => ['failed', 'stalled'].includes(row.health) && Object.keys(row.conditions).length === 0).map(row => row.label + ' (health ' + row.health + ')');
  assert.deepEqual(violations, [], 'I1: ' + matrixReport(violations, rows.length));
});

test('F003 invariants I2: a delivered recovery means a healthy, progressing or neutral run, an empty condition set, an ok incident, and no task progressing on progress between runs alone', async t => {
  const rows = await runMatrix(t);
  const violations = rows.filter(row => row.delivered.includes('recovery') && !(['healthy', 'progressing', 'neutral'].includes(row.health) && Object.keys(row.conditions).length === 0 && row.incident === 'ok' && !isHistoricalAlone(row)))
    .map(row => row.label + ' (health ' + row.health + ', conditions ' + Object.keys(row.conditions).length + ', incident ' + row.incident + ')');
  assert.deepEqual(violations, [], 'I2: ' + matrixReport(violations, rows.length));
  assert.ok(rows.some(row => row.delivered.includes('recovery')), 'the table does contain genuine recoveries');
  assert.ok(rows.filter(row => row.delivered.length > 1 || row.delivered.some(kind => kind !== 'recovery')).length === 0, 'no combination sends anything but at most one recovery');
});

test('F003 invariants I3: an explicit failure without current-run evidence is observed in that run with its kind; with current-run evidence a condition with its kind exists after the run', async t => {
  const rows = (await runMatrix(t)).filter(row => isFailureGroup(row.group));
  const violations = rows.filter(row => {
    const condition = row.conditions[taskKey()];
    const earlier = row.prior === 'degraded-same' || row.prior === 'open-same';
    if (isCurrentRunEvidence(row.evidence)) return !(condition?.kind === row.group && condition.runs === (earlier ? 3 : 0));
    return !(condition?.kind === row.group && condition.runs === (earlier ? 4 : 1));
  }).map(row => row.label + ' (condition ' + JSON.stringify(row.conditions[taskKey()] ?? null) + ')');
  assert.deepEqual(violations, [], 'I3: ' + matrixReport(violations, rows.length));
});

test('F003 invariants I4 and I7: a failed probe with no current-run acknowledgement in any task observes the service condition; with one the service condition is carried, not created, and run health agrees', async t => {
  const rows = (await runMatrix(t)).filter(row => row.probe === 'failed');
  const violations = rows.filter(row => {
    const service = row.conditions['*'];
    if (isCurrentRunEvidence(row.evidence)) return service !== undefined;
    return !(service?.kind === 'service' && service.runs === 1 && row.health === 'failed');
  }).map(row => row.label + ' (service condition ' + JSON.stringify(row.conditions['*'] ?? null) + ', health ' + row.health + ')');
  assert.deepEqual(violations, [], 'I4/I7: ' + matrixReport(violations, rows.length));
  const quiet = (await runMatrix(t)).filter(row => row.probe !== 'failed' && row.conditions['*'] !== undefined).map(row => row.label);
  assert.deepEqual(quiet, [], 'a healthy or unknown probe never creates the service condition');
});

test('F003 invariants I5: a recovery that is owed but not delivered outside an open incident is notification_pending with status exit 4', async t => {
  const rows = await runMatrix(t);
  const owedOutside = rows.filter(row => row.owed !== null && row.incident !== 'open');
  assert.ok(owedOutside.length > 0, 'the table has held recoveries');
  const violations = owedOutside.filter(row => !(row.pending === true && row.statusExit === 4)).map(row => row.label + ' (pending ' + row.pending + ', exit ' + row.statusExit + ')');
  assert.deepEqual(violations, [], 'I5: ' + matrixReport(violations, owedOutside.length));
  const held = owedOutside.filter(row => row.statusPending !== 'held' && row.statusPending !== 'retrying');
  assert.deepEqual(held.map(row => row.label), [], 'status labels them held or retrying');
});

test('F003 invariants I6: for failure categories, progress between runs never changes the result of a run: with and without it (or on a first sighting) conditions, incident, health, notices and pending are identical', async t => {
  const rows = await runMatrix(t);
  const signature = row => JSON.stringify({ health: row.health, project: row.projectHealth, incident: row.incident, delivered: row.delivered, pending: row.pending, statusExit: row.statusExit, owed: row.owed !== null,
    conditions: Object.fromEntries(Object.entries(row.conditions).map(([key, value]) => [key, [value.kind, value.runs, value.observed_ms]])) });
  const find = (group, evidence, probe, prior) => rows.find(row => row.group === group && row.evidence === evidence && row.probe === probe && row.prior === prior);
  const violations = [];
  let pairs = 0;
  for (const group of MATRIX_FAILURES) for (const probe of MATRIX_PROBES) for (const prior of MATRIX_PRIORS) {
    for (const [plain, withH] of [['none', 'H'], ['none', 'H-first'], ['C', 'C+H']]) {
      pairs += 1;
      if (signature(find(group, plain, probe, prior)) !== signature(find(group, withH, probe, prior))) violations.push(group + ' / ' + plain + ' vs ' + withH + ' / probe ' + probe + ' / prior ' + prior);
    }
  }
  assert.ok(pairs > 0);
  assert.deepEqual(violations, [], 'I6: ' + matrixReport(violations, pairs));
});

// ---------------------------------------------------------------------------------------------------------------------
// F003 repair round 1 (decision 002): R1 a legacy timeout or watchdog pass after window progress never proves recovery
// (hold reason `interrupted`), R3 the matrix pins the status label, R4 a pre-lock merge with a recovery held for H alone.

/** A legacy runtime (it refuses --deadline-seconds) whose `sync status` and `sync <task>` answers are set per run through `plan`. */
function f3LegacyRig(t, { probe = () => UP(), lock = false } = {}) {
  const plan = { before: null, after: null, calls: 0, sync: null, hang: false };
  const script = argv => {
    if (argv.includes('--deadline-seconds')) return USAGE_REFUSAL();
    if (argv[3] === 'status') { plan.calls += 1; return { exitCode: 0, stdout: JSON.stringify(legacyStatus([plan.calls === 1 ? plan.before : plan.after])) }; }
    if (plan.hang) return { hang: true };
    return { exitCode: plan.sync.status === 'synced' ? 0 : 1, stdout: JSON.stringify(plan.sync) };
  };
  const rg = (lock ? lockRig : rig)(t, { script, probe: () => probe(rg) });
  const minute = () => Math.round((rg.clock.now - T0) / MIN);
  const output = (status, error, success, pending) => ({ kind: 'kordrun-audit-sync', task: A1, status, last_error: error, last_success_at: success, pending: { ...SYNCED, documents: pending } });
  rg.minute = minute;
  rg.plan = plan;
  rg.output = output;
  /** One run at an absolute minute; `set` fills the plan first. Returns the run result with the notices it sent and the saved state. */
  rg.runAtMinute = async (min, set, { afterSpawn = null } = {}) => {
    Object.assign(plan, { before: null, after: null, sync: null, hang: false, calls: 0 }, set);
    const sent = rg.calls.notifies.length;
    const delta = T0 + min * MIN - rg.clock.now;
    const running = rg.run(delta);
    if (afterSpawn) await afterSpawn();
    const result = await running;
    return { result, notices: rg.calls.notifies.slice(sent).map(message => kindOf(message.title)), bodies: rg.calls.notifies.slice(sent).map(message => message.body), state: rg.read('state.json') };
  };
  return rg;
}

/** The reviewer's scenario up to minute 30: unresolved network failures with nothing new in the window, the incident notice at 30. */
async function f3LegacyOutage(rg) {
  const old = iso(T0 - 60 * MIN);
  const kinds = [];
  for (const min of at(0, 30)) {
    const run = await rg.runAtMinute(min, { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(old, 2), sync: rg.output('offline', 'http-503', old, 1) });
    kinds.push(run.notices);
  }
  assert.deepEqual(kinds, [[], [], [], [], [], [], ['incident']], 'the incident notice is delivered at 30: ' + JSON.stringify(kinds));
  return old;
}

/** Minute 35: a pass that ended in a failure after a window acknowledgement and was converted to budget (progressing). Asserts the repaired behaviour. */
async function f3LegacyAssertHeld(rg, run, label) {
  const state = run.state;
  assert.equal(state.conditions[taskKey('alpha', A1)], undefined, label + ': the F001 rule stays, the converted task is progressing and its condition is cleared: ' + JSON.stringify(state.conditions));
  assert.equal(run.result.latest.projects[0].category, 'budget', label + ': the task is budget');
  assert.equal(run.result.latest.projects[0].health, 'progressing', label + ': and progressing');
  assert.deepEqual(run.notices, [], label + ': no recovery is delivered at 35: ' + JSON.stringify(run.notices));
  assert.equal(state.incident.status, 'ok');
  assert.equal(Date.parse(state.recovery_owed?.incident_id), T0, label + ': the recovery stays owed for the minute-0 incident: ' + JSON.stringify(state.recovery_owed));
  assert.equal(state.recovery_owed?.held_reason, 'interrupted', label + ': held because the pass was interrupted');
  assert.equal(run.result.latest.notification_pending, true, label + ': the held recovery is pending');
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state, status.status.recovery_owed?.held_reason], [4, 'held', 'interrupted'], label + ': status shows it as held');
}
async function f3LegacyGenuine(rg, label) {
  const inside35 = iso(T0 + 35 * MIN - 6000), inside40 = iso(T0 + 40 * MIN - 6000);
  const forty = await rg.runAtMinute(40, { before: f3LegacyEntry(inside35, 2), after: f3LegacyEntry(inside40, 0), sync: rg.output('synced', null, inside40, 0) });
  assert.deepEqual(forty.notices, ['recovery'], label + ': a genuine synced run delivers exactly one recovery: ' + JSON.stringify(forty.notices));
  assert.ok(forty.bodies[0].includes(stampAt(0)), label + ': it names the minute-0 incident: ' + forty.bodies[0]);
  assert.equal(forty.state.recovery_owed, null);
  const fortyFive = await rg.runAtMinute(45, { before: f3LegacyEntry(inside40, 0), after: f3LegacyEntry(inside40, 0), sync: null });
  assert.deepEqual(fortyFive.notices, [], label + ': none at 45');
}

test('F003 R1 (legacy, timeout): a pass that ends in a timeout after a success inside the window is progressing budget and clears its condition, but never proves recovery: the recovery is held as interrupted, then delivered once at the genuine recovery', async t => {
  const rg = f3LegacyRig(t);
  const old = await f3LegacyOutage(rg);
  const inside35 = iso(T0 + 35 * MIN - 6000);
  const run = await rg.runAtMinute(35, { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(inside35, 1), sync: rg.output('offline', 'timeout', inside35, 1) });
  await f3LegacyAssertHeld(rg, run, 'timeout');
  await f3LegacyGenuine(rg, 'timeout');
});

test('F003 R1 (legacy, watchdog kill): a pass killed by the watchdog after a success inside the window is progressing budget but never proves recovery', async t => {
  const rg = f3LegacyRig(t);
  const old = await f3LegacyOutage(rg);
  const inside35 = iso(T0 + 35 * MIN - 6000);
  const before = rg.calls.spawns.length;
  const run = await rg.runAtMinute(35, { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(inside35, 1), hang: true }, { afterSpawn: async () => {
    await rg.spawned(before + 2);
    const watchdog = rg.calls.timers.filter(timer => timer.ms === (120 + 60) * 1000 && !timer.cancelled).at(-1);
    assert.ok(watchdog, 'the per-task watchdog of 180 s is armed: ' + rg.calls.timers.map(timer => timer.ms));
    watchdog.fn();
  } });
  assert.equal(rg.calls.kills.length, 1, 'the watchdog killed the task run');
  await f3LegacyAssertHeld(rg, run, 'watchdog');
  await f3LegacyGenuine(rg, 'watchdog');
});

test('F003 R1 (legacy, failed probe): the outage started while the probe was healthy, so no service condition exists; at 35 the probe fails too and the converted pass still does not prove recovery (the acknowledgement suppresses the service condition)', async t => {
  const rg = f3LegacyRig(t, { probe: rig35 => (rig35.minute() === 35 ? DOWN() : UP()) });
  const old = await f3LegacyOutage(rg);
  assert.equal(rg.read('state.json').conditions['*'], undefined, 'no service condition before 35');
  const inside35 = iso(T0 + 35 * MIN - 6000);
  const run = await rg.runAtMinute(35, { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(inside35, 1), sync: rg.output('offline', 'timeout', inside35, 1) });
  assert.equal(run.state.conditions['*'], undefined, 'the acknowledgement in the window is current-run evidence: no service condition');
  await f3LegacyAssertHeld(rg, run, 'failed probe');
  await f3LegacyGenuine(rg, 'failed probe');
});

test('F003 R3 (matrix, status label): every recovery held outside an open incident (conditions, a non-ok incident, run health, progress between runs alone) is labelled held by status, never retrying', async t => {
  const rows = (await runMatrix(t)).filter(row => row.owed !== null && row.incident !== 'open');
  assert.ok(rows.length > 0);
  const wrong = rows.filter(row => row.statusPending !== 'held').map(row => row.label + ' (label ' + row.statusPending + ', conditions ' + Object.keys(row.conditions).length + ', incident ' + row.incident + ', health ' + row.health + ')');
  assert.deepEqual(wrong, [], 'R3: ' + matrixReport(wrong, rows.length));
  const reasons = new Set(rows.map(row => (Object.keys(row.conditions).length > 0 ? 'conditions' : row.incident !== 'ok' ? 'incident' : ['failed', 'stalled'].includes(row.health) ? 'run-health' : isHistoricalAlone(row) ? 'historical' : 'other')));
  assert.ok(reasons.has('conditions') && reasons.has('historical'), 'the held rows include conditions and progress between runs alone: ' + [...reasons]);
});

test('F003 R3 (matrix, status label): a recovery whose send fails in an otherwise healthy run is labelled retrying, pending, with status exit 4', async t => {
  let current = null;
  const rg = rig(t, { script: () => ({ exitCode: current.status === 'synced' ? 0 : 1, stdout: JSON.stringify(syncOut([current])) }), probe: () => UP(), notify: () => ({ ok: false, code: 'toast-failed' }) });
  mkdirSync(rg.root, { recursive: true });
  const rows = [];
  let index = 0;
  for (const evidence of ['none', 'H', 'C']) for (const prior of ['ok-owed', 'open-same']) {
    current = matrixTask('synced', evidence);
    writeFileSync(join(rg.root, 'state.json'), JSON.stringify(matrixState('synced', evidence, prior)));
    rg.clock.now = MATRIX_NOW; rg.clock.mono = 1000 + index * 10 * MIN;
    rg.deps.pid = 20000 + index; index += 1;
    const result = await runLauncher({ config: rg.config, deps: rg.deps });
    const state = rg.read('state.json');
    const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: MATRIX_NOW });
    rows.push({ label: 'synced / ' + evidence + ' / prior ' + prior, attempts: state.recovery_owed?.attempts, held: state.recovery_owed?.held_reason ?? null, pending: result.latest.notification_pending,
      label2: status.status.pending_notification?.state, exit: status.exitCode, incident: state.incident.status });
  }
  assert.equal(rows.length, 6);
  const wrong = rows.filter(row => !(row.attempts >= 1 && row.held === null && row.incident === 'ok' && row.label2 === 'retrying' && row.pending === true && row.exit === 4)).map(row => JSON.stringify(row));
  assert.deepEqual(wrong, [], 'R3: the failed send is retrying, not held: ' + wrong.join(' | '));
});

test('F003 R4 (guard): a pre-lock incident delivered at 30, then a holder run at 35 with a busy task that progressed on H alone: incident ok, no "lock cleared", no recovery, held as historical, alerts empty; one recovery at 40, a clean synced run with no historical or interrupted marker', async t => {
  const rg = retryRig(t, { lock: true, tasksAt: (project, min) => [min === 35 ? f3Task('busy', { success: outsideAt(33) }) : tk(B1, 'synced')] });
  foreignLockText(rg);
  await walk(rg, at(0, 30));
  assert.equal(rg.delivered[0].title, 'Kordrun sync launcher needs attention', 'the pre-lock incident is delivered at 30');
  assert.ok(alertFiles(rg).some(name => name.startsWith('prelock-') && name.endsWith('.notified')), 'and recorded in the ledger: ' + alertFiles(rg));
  const [r35] = await walk(rg, [35], { hook: () => removeLock(rg) });
  assert.deepEqual(r35.delivered.map(item => item.kind), [], 'nothing is delivered at 35: no "lock cleared", no recovery');
  const state = rg.read('state.json');
  assert.equal(state.incident.status, 'ok');
  assert.equal(state.recovery_owed?.held_reason, 'historical', JSON.stringify(state.recovery_owed));
  assert.equal(Date.parse(state.recovery_owed?.incident_id), T0, 'the obligation names the merged incident (since minute 0)');
  assert.deepEqual(alertFiles(rg), [], 'the ledger is cleared after the merge');
  assert.equal(r35.latest.notification_pending, true);
  const status = launcher.readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state], [4, 'held']);
  const later = await walk(rg, at(40, 50));
  assert.deepEqual(later.map(step => step.delivered.map(item => item.kind)), [['recovery'], [], []], 'exactly one recovery at 40, a clean synced run');
  assert.ok(rg.delivered.at(-1).body.includes(stampAt(0)), 'it names the merged incident: ' + rg.delivered.at(-1).body);
});

// ---------------------------------------------------------------------------------------------------------------------
// F003 repair round 2 (decision 003): N4 hold-reason precedence (state, then run-health, historical, interrupted) across two
// projects, and an interrupted legacy pass in a pre-lock merge run. Guards for behaviour that already exists.

const BETA_C = 'work/audit/c';
/** Two projects through runLauncher: alpha is a legacy runtime (it refuses --deadline-seconds), beta a new one; `plan` holds the answers of the next run. */
function f3MixedRig(t) {
  const plan = { alpha: { before: null, after: null, calls: 0, sync: null }, beta: [] };
  const script = (argv, { cwd }) => {
    if (basename(cwd) === 'beta') return { exitCode: plan.beta.every(item => item.status === 'synced') ? 0 : 1, stdout: JSON.stringify(syncOut(plan.beta)) };
    if (argv.includes('--deadline-seconds')) return USAGE_REFUSAL();
    if (argv[3] === 'status') { plan.alpha.calls += 1; return { exitCode: 0, stdout: JSON.stringify(legacyStatus([plan.alpha.calls === 1 ? plan.alpha.before : plan.alpha.after])) }; }
    return { exitCode: plan.alpha.sync.status === 'synced' ? 0 : 1, stdout: JSON.stringify(plan.alpha.sync) };
  };
  const rg = rig(t, { projects: ['alpha', 'beta'], script });
  const output = (status, error, success, pending) => ({ kind: 'kordrun-audit-sync', task: A1, status, last_error: error, last_success_at: success, pending: { ...SYNCED, documents: pending } });
  rg.step = async (min, { alpha, beta }) => {
    Object.assign(plan.alpha, { before: null, after: null, sync: null, calls: 0 }, alpha);
    plan.beta = beta;
    const sent = rg.calls.notifies.length;
    const result = await rg.run(T0 + min * MIN - rg.clock.now);
    return { result, notices: rg.calls.notifies.slice(sent).map(message => kindOf(message.title)), state: rg.read('state.json') };
  };
  /** Alpha: a network failure with nothing new; beta: a failing task with an older success. Both unresolved from 0, the incident is notified at 30. */
  rg.outage = async () => {
    const old = iso(T0 - 60 * MIN), notices = [];
    for (const min of at(0, 30)) notices.push((await rg.step(min, { alpha: { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(old, 2), sync: output('offline', 'http-503', old, 1) }, beta: [f3Task('http-5xx', { success: old })] })).notices);
    assert.deepEqual(notices, [[], [], [], [], [], [], ['incident']], 'the incident is notified at 30: ' + JSON.stringify(notices));
    assert.equal(rg.read('state.json').incident.status, 'open');
    assert.deepEqual(Object.keys(rg.read('state.json').conditions).sort(), [taskKey('alpha', A1), taskKey('beta', B1)]);
    return old;
  };
  /** Alpha's interrupted pass at `min`: a success inside the invocation window, then a timeout. */
  rg.interrupted = (min, previous) => { const inside = iso(T0 + min * MIN - 6000); return { before: f3LegacyEntry(previous, 2), after: f3LegacyEntry(inside, 1), sync: output('offline', 'timeout', inside, 1) }; };
  return rg;
}
const projectOf = (run, name) => run.result.latest.projects.find(project => project.name === name);

test('F003 N4 precedence: an interrupted legacy pass (alpha) and a busy task that progressed on between-runs evidence alone (beta) hold the recovery as historical, not interrupted', async t => {
  const rg = f3MixedRig(t);
  const old = await rg.outage();
  const run = await rg.step(35, { alpha: rg.interrupted(35, old), beta: [f3Task('busy', { success: outsideAt(33) })] });
  assert.deepEqual([projectOf(run, 'alpha').category, projectOf(run, 'alpha').health, projectOf(run, 'beta').category, projectOf(run, 'beta').health], ['budget', 'progressing', 'busy', 'progressing'], JSON.stringify(run.result.latest.projects));
  assert.deepEqual(run.state.conditions, {}, 'no condition remains');
  assert.equal(run.state.incident.status, 'ok');
  assert.deepEqual(run.notices, [], 'no recovery: ' + JSON.stringify(run.notices));
  assert.equal(Date.parse(run.state.recovery_owed?.incident_id), T0, JSON.stringify(run.state.recovery_owed));
  assert.equal(run.state.recovery_owed?.held_reason, 'historical', 'both markers are present and the earlier reason wins: ' + JSON.stringify(run.state.recovery_owed));
  assert.equal(run.result.latest.notification_pending, true);
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state, status.status.recovery_owed?.held_reason], [4, 'held', 'historical']);
});

test('F003 N4 precedence: once a condition exists (another beta task fails with no evidence) the same two markers hold the recovery as state', async t => {
  const rg = f3MixedRig(t);
  const old = await rg.outage();
  const first = await rg.step(35, { alpha: rg.interrupted(35, old), beta: [f3Task('busy', { success: outsideAt(33) })] });
  assert.equal(first.state.recovery_owed?.held_reason, 'historical', 'the setup holds the recovery at 35');
  const inside35 = iso(T0 + 35 * MIN - 6000);
  const run = await rg.step(40, { alpha: rg.interrupted(40, inside35), beta: [f3Task('busy', { success: outsideAt(38) }), f3Task('http-5xx', { task: BETA_C, success: iso(T0 - 60 * MIN) })] });
  assert.deepEqual([projectOf(run, 'alpha').health, projectOf(run, 'beta').health], ['progressing', 'failed'], JSON.stringify(run.result.latest.projects));
  assert.deepEqual(Object.keys(run.state.conditions), [taskKey('beta', BETA_C)], 'the failing task is a condition: ' + JSON.stringify(run.state.conditions));
  assert.notEqual(run.state.incident.status, 'ok');
  assert.deepEqual(run.notices, [], 'nothing is delivered: ' + JSON.stringify(run.notices));
  assert.equal(Date.parse(run.state.recovery_owed?.incident_id), T0, 'the obligation is kept: ' + JSON.stringify(run.state.recovery_owed));
  assert.equal(run.state.recovery_owed?.held_reason, 'state', 'a condition outranks historical and interrupted: ' + JSON.stringify(run.state.recovery_owed));
  assert.equal(run.result.latest.notification_pending, true);
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state, status.status.recovery_owed?.held_reason], [4, 'held', 'state']);
});

test('F003 N4 precedence: an interrupted legacy pass alone (alpha, beta synced, no between-runs evidence) holds the recovery as interrupted', async t => {
  const rg = f3MixedRig(t);
  const old = await rg.outage();
  const run = await rg.step(35, { alpha: rg.interrupted(35, old), beta: [tk(B1, 'synced')] });
  assert.deepEqual([projectOf(run, 'alpha').category, projectOf(run, 'alpha').health, projectOf(run, 'beta').health], ['budget', 'progressing', 'healthy'], JSON.stringify(run.result.latest.projects));
  assert.deepEqual(run.state.conditions, {});
  assert.equal(run.state.incident.status, 'ok');
  assert.deepEqual(run.notices, [], 'no recovery: ' + JSON.stringify(run.notices));
  assert.equal(run.state.recovery_owed?.held_reason, 'interrupted', JSON.stringify(run.state.recovery_owed));
  assert.equal(run.result.latest.notification_pending, true);
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state, status.status.recovery_owed?.held_reason], [4, 'held', 'interrupted']);
});

test('F003 N4 merge: a pre-lock incident delivered at 30, then a holder run at 35 whose only task is a legacy pass interrupted after a window success: incident ok, no "lock cleared", no recovery, held as interrupted, alerts empty; one recovery at the next clean synced run', async t => {
  const rg = f3LegacyRig(t, { lock: true });
  foreignLockText(rg);
  const old = iso(T0 - 60 * MIN);
  const blocked = [];
  for (const min of at(0, 30)) blocked.push(await rg.runAtMinute(min, {}));
  assert.deepEqual(blocked.map(run => run.result.exitCode), blocked.map(() => 5), 'blocked until the lock is removed');
  assert.deepEqual(blocked.map(run => run.notices), [[], [], [], [], [], [], ['incident']], 'the pre-lock incident is delivered at 30');
  assert.equal(rg.calls.notifies.at(-1).title, 'Kordrun sync launcher needs attention');
  assert.ok(alertFiles(rg).some(name => name.startsWith('prelock-') && name.endsWith('.notified')), 'and recorded in the ledger: ' + alertFiles(rg));
  removeLock(rg);
  const inside35 = iso(T0 + 35 * MIN - 6000);
  const run = await rg.runAtMinute(35, { before: f3LegacyEntry(old, 2), after: f3LegacyEntry(inside35, 1), sync: rg.output('offline', 'timeout', inside35, 1) });
  assert.deepEqual([run.result.latest.projects[0].category, run.result.latest.projects[0].health], ['budget', 'progressing'], JSON.stringify(run.result.latest.projects));
  assert.equal(run.state.incident.status, 'ok');
  assert.deepEqual(run.state.conditions, {});
  assert.deepEqual(run.notices, [], 'no "lock cleared" and no recovery: ' + JSON.stringify(run.notices));
  assert.equal(run.state.recovery_owed?.held_reason, 'interrupted', JSON.stringify(run.state.recovery_owed));
  assert.equal(Date.parse(run.state.recovery_owed?.incident_id), T0, 'the obligation names the merged incident (since minute 0)');
  assert.deepEqual(alertFiles(rg), [], 'the ledger is cleared after the merge');
  assert.equal(run.result.latest.notification_pending, true);
  const status = readLauncherStatus({ root: rg.root, config: rg.config, nowMs: rg.clock.now });
  assert.deepEqual([status.exitCode, status.status.pending_notification?.state, status.status.recovery_owed?.held_reason], [4, 'held', 'interrupted']);
  await f3LegacyGenuine(rg, 'merge');
});
