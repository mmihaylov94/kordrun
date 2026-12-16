// The scheduled sync launcher (task 2026-12-16-sync-resilience, plan revisions 002 and 003 section 3.9, decisions 002 and 003):
// configuration, the service policy (AC12), single instance and the watchdog (AC13), the incident and notification state machine
// (AC14), classification and the legacy-runtime fallback (AC16, AC21), the scheduled-task XML (AC18), status and stale (AC23),
// the pinned import closure (AC24) and a probe failure that still runs projects (AC31). Fake runtime, fake service probe, fake
// WSL, fake notifier and a fake clock: nothing real is spawned, probed or shown. State folders are isolated temporary folders.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './config-fixtures.mjs';
import { lockProcessSpace } from '../tools/workflow/task-record.mjs';
import * as launcher from '../tools/workflow/sync-launcher.mjs';
import { PIN_WARNING, isPinnedEntry, syncLauncherCommand } from '../tools/cli/sync-launcher-cli.mjs';

const {
  parseLauncherConfig, classifyProject, classifyRun, serviceAction, advanceIncident, recordNotification, legacyPlan, renderTaskXml, runLauncher, readLauncherStatus,
  wslStartArgv, wslShowArgv, normalizeState, parseMaintenance,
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
  assert.equal(one({ status: 'pending', category: 'budget', reason: 'deadline', progress: { batches: 2, documents: 3, revisions: 0, requests: 0 } }).health, 'healthy', 'a budget pass with progress is a healthy drain');
  assert.equal(one({ status: 'pending', category: 'budget', reason: 'deadline' }).health, 'stalled', 'a budget pass with no progress is stalled');
  for (const category of ['lock-unverifiable', 'lock-error', 'service-unreachable', 'connect-timeout', 'request-timeout', 'network', 'tls-failed', 'http-5xx', 'rejected', 'not-configured', 'error']) {
    assert.equal(one({ status: 'offline', category, reason: category }).health, 'failed', category);
  }
  assert.equal(one({ status: 'busy', category: 'busy', reason: 'lock-held', lock: { token: 'T' } }).health, 'neutral', 'a live owner is not a failure at first');
  assert.equal(one({ status: 'pending', category: 'journal-busy', reason: 'journal-busy', lock: { token: 'T' } }).health, 'neutral');
  assert.equal(classifyProject(null, { exitCode: 1 }).category, 'invalid-output');
  assert.equal(classifyProject(null, { exitCode: null, watchdogKilled: true }).category, 'watchdog-killed');
  assert.equal(classifyProject(null, { spawnError: 'ENOENT' }).category, 'spawn-failed');
  assert.equal(classifyProject({ code: 'audit-central-not-enabled' }, { exitCode: 3 }).category, 'not-configured');
  assert.equal(classifyProject(syncOut(), { exitCode: 9 }).health, 'failed');
  const mixed = classifyProject(syncOut([syncTask(), syncTask({ task: 'work/audit/b', status: 'offline', category: 'http-5xx' })]), { exitCode: 1 });
  assert.equal(mixed.health, 'failed', 'the worst task decides');
});

test('classifyRun: failed beats stalled beats healthy beats neutral; an unhealthy probe fails the run unless a project made progress; a busy lock is overlap', () => {
  const entry = (health, progressBatches = 0) => ({ health, progress: { batches: progressBatches, documents: 0, revisions: 0, requests: 0 } });
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('neutral'), entry('healthy'), entry('stalled')] }).health, 'stalled');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy'), entry('failed')] }).health, 'failed');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('neutral'), entry('neutral')] }).health, 'neutral');
  assert.equal(classifyRun({ service: { healthy: true }, projects: [entry('healthy')] }).health, 'healthy');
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

test('AC14: a backlog drain (a budget pass with progress, healthy) and neutral runs never open an incident', () => {
  const draining = classifyProject(syncOut([syncTask({ status: 'pending', category: 'budget', reason: 'deadline', progress: { batches: 3, documents: 9, revisions: 0, requests: 0 } })]), { exitCode: 1, nowMs: T0 });
  assert.equal(draining.health, 'healthy');
  const run = drive(Array.from({ length: 200 }, (_, index) => ({ min: index * 5, health: draining.health })));
  assert.ok(run.log.every(step => step.status === 'ok' && step.sent.length === 0));
  const neutral = drive(Array.from({ length: 100 }, (_, index) => ({ min: index * 5, health: index % 2 ? 'neutral' : 'overlap' })));
  assert.ok(neutral.log.every(step => step.status === 'ok' && step.sent.length === 0), 'neutral and overlap runs change nothing');
  const between = drive([{ min: 0, health: 'failed' }, { min: 5, health: 'neutral' }, { min: 10, health: 'overlap' }, { min: 15, health: 'failed' }]);
  assert.equal(between.log[3].count, 2, 'neutral and overlap runs do not count');
});

test('AC14: a persistent live busy owner is neutral first and becomes stalled after three runs and the incident threshold with the same token', () => {
  const busy = token => syncOut([syncTask({ status: 'busy', category: 'busy', reason: 'lock-held', lock: { token, verdict: 'live' }, pending: { ...SYNCED, documents: 2 } })]);
  let previous = {};
  const healths = [];
  for (const minute of [0, 15, 30, 45]) {
    const result = classifyProject(busy('T-1'), { exitCode: 1, previous, nowMs: T0 + minute * MIN });
    healths.push(result.health);
    previous = { busy_token: result.busy_token, busy_since: result.busy_since, busy_count: result.busy_count };
  }
  assert.deepEqual(healths, ['neutral', 'neutral', 'stalled', 'stalled']);
  const changed = classifyProject(busy('T-2'), { exitCode: 1, previous, nowMs: T0 + 60 * MIN });
  assert.equal(changed.health, 'neutral', 'another lock instance starts a new count');
  assert.equal(changed.busy_count, 1);
  const stalledRun = drive(Array.from({ length: 8 }, (_, index) => ({ min: index * 5, health: 'stalled' })));
  assert.equal(stalledRun.log.at(-1).status, 'open', 'a stalled run counts toward an incident');
});

test('AC14: pre-reboot degraded then a gap of more than three intervals is rebased; the first post-boot run does not open an incident', () => {
  const before = drive(failedRuns(0, 15));
  assert.equal(before.state.incident.status, 'degraded');
  const after = drive([{ min: 195, health: 'failed', uptimeMin: 2 }, { min: 200, health: 'failed', uptimeMin: 7 }, { min: 205, health: 'failed', uptimeMin: 12 }], { state: before.state });
  assert.ok(after.log[0].events.includes('gap_rebased'), 'the gap rebased since');
  assert.deepEqual(after.log.map(step => step.status), ['degraded', 'degraded', 'degraded']);
  assert.equal(after.log[0].count, 1, 'the counter restarted at the first post-boot run');
  const noGap = drive(failedRuns(0, 15).concat([{ min: 20, health: 'failed' }]));
  assert.ok(!noGap.log.some(step => step.events.includes('gap_rebased')), 'regular runs are never rebased');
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
  const entry = (task, pending) => ({ task, pending_documents: Array.from({ length: pending }, (_, index) => 'd' + index), pending_revisions: 0, pending_requests: 0, outbox_batches: 0 });
  const status = items => ({ kind: 'kordrun-audit-sync-status', tasks: items.map(([task, pending]) => entry(task, pending)) });
  const legacyOf = (before, after, runs, options = {}) => classifyProject({ status_before: status(before), status_after: after ? status(after) : null, runs, status_error: null }, { legacy: true, nowMs: T0, ...options });
  const run = (task, output, exitCode = 0, extra = {}) => ({ task, output, exitCode, watchdogKilled: false, spawnError: null, attempted_at: iso(T0), ...extra });
  const T = 'work/audit/a';
  assert.deepEqual(legacyOf([[T, 2]], [[T, 0]], [run(T, { status: 'synced' })]).health, 'healthy');
  const budgetDown = legacyOf([[T, 5]], [[T, 3]], [run(T, { status: 'pending', reason: 'deadline' }, 1)]);
  assert.deepEqual([budgetDown.category, budgetDown.health], ['budget', 'healthy'], 'pending fell: a healthy drain');
  const budgetFlat = legacyOf([[T, 5]], [[T, 5]], [run(T, { status: 'pending', reason: 'deadline' }, 1)]);
  assert.deepEqual([budgetFlat.category, budgetFlat.health], ['budget', 'stalled']);
  const timeoutDown = legacyOf([[T, 5]], [[T, 4]], [run(T, { status: 'offline', last_error: 'timeout' }, 1)]);
  assert.deepEqual([timeoutDown.category, timeoutDown.health], ['budget', 'healthy'], 'offline with a timeout and falling pending counts as budget');
  const offline = legacyOf([[T, 5]], [[T, 5]], [run(T, { status: 'offline', last_error: 'network' }, 1)]);
  assert.deepEqual([offline.category, offline.health], ['network', 'failed']);
  const killedProgress = legacyOf([[T, 5]], [[T, 2]], [run(T, null, null, { watchdogKilled: true })]);
  assert.deepEqual([killedProgress.category, killedProgress.health], ['budget', 'healthy']);
  const killedFlat = legacyOf([[T, 5]], [[T, 5]], [run(T, null, null, { watchdogKilled: true })]);
  assert.deepEqual([killedFlat.category, killedFlat.health], ['watchdog-killed', 'failed']);
  for (const [output, code, category] of [[{ status: 'rejected' }, 1, 'rejected'], [{ status: 'not-configured' }, 1, 'not-configured'], [null, 1, 'invalid-output'], [{ status: 'synced' }, 9, 'error']]) {
    assert.equal(legacyOf([[T, 1]], [[T, 1]], [run(T, output, code)]).category, category, category);
  }
  // busy without a reason: neutral, stalled after three consecutive runs and the incident threshold
  let previous = {};
  const healths = [];
  for (const minute of [0, 15, 30, 45]) {
    const result = legacyOf([[T, 2]], [[T, 2]], [run(T, { status: 'busy' }, 1)], { previous, nowMs: T0 + minute * MIN });
    healths.push(result.health);
    previous = { tasks: result.task_states };
  }
  assert.deepEqual(healths, ['neutral', 'neutral', 'stalled', 'stalled']);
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
