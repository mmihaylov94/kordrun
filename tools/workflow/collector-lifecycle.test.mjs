// Real, opt-in checks for the background token collector (plan 003 §9). NOT part of CI.
//
//   DAYFLOW_REAL_LIFECYCLE=1 node --test tools/workflow/collector-lifecycle.test.mjs        (win32 only)
//   DAYFLOW_REAL_LIFECYCLE_SLOW=1 adds the supervisor-kill and long no-relaunch waits
//   DAYFLOW_REAL_CLAUDE=1 adds the real `claude -p` check (costs a few tokens)
//
// Safety: every scheduled task is named DayflowTest-<id>[-a|-b]; every path, port and settings file is
// temporary; the real %LOCALAPPDATA%\Dayflow, ~/.claude/settings.json, ports 4319/4320 and the default
// task names are never used or modified (4319 is only read with GET /health in the Claude check).
// A single runner owns these tests: do not run two of them, or an implementer's spike, at once.
//
// The two helpers isolatedClaudeEnv and visibleWindowSnapshot (plan 003 §5) live in this file.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync, cpSync,
} from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bindTask, readEvents, telemetryEnv } from './agent-audit.mjs';
import { canonicalPath, openStore, pathKey } from './audit-store.mjs';
import { exportReport } from './audit-report.mjs';
import { applySetup } from './claude-settings.mjs';

const WF = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(WF, '../..');
const canonicalTmp = realpathSync.native(tmpdir());
const REAL = process.platform === 'win32' && process.env.DAYFLOW_REAL_LIFECYCLE === '1';
const SLOW = process.env.DAYFLOW_REAL_LIFECYCLE_SLOW === '1';
const CLAUDE = process.env.DAYFLOW_REAL_CLAUDE === '1';
const taskPath = 'docs/tasks/2026-12-04-lifecycle-test';
const timestamp = '2026-12-03T10:00:00.000Z';
const at = seconds => new Date(Date.parse(timestamp) + seconds * 1000).toISOString();
const sha = value => createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(accept => setTimeout(accept, ms));
const HOUR = 3600 * 1000;

// ---------------------------------------------------------------------------------------------
// Test-only helper 1: the child environment for a real Claude run (plan 003 I5, O2)
// ---------------------------------------------------------------------------------------------
const SCRUBBED_EXACT = new Set(['CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_ENTRYPOINT', 'CLAUDE_CODE_ENABLE_TELEMETRY']);

// Removes the nested-session markers and every inherited OTEL/telemetry variable (including a 4319 endpoint),
// keeps everything else (real USERPROFILE/HOME for credentials, other CLAUDE_CODE_* such as the Git Bash
// path), then points the child at the isolated collector. `telemetry: false` omits telemetryEnv so the
// `--settings` file written by setup is the only telemetry configuration (attempt 1).
function isolatedClaudeEnv(baseEnv, { port, dataDir, telemetry = true }) {
  const env = {};
  for (const [key, value] of Object.entries(baseEnv)) {
    const name = key.toUpperCase();
    if (SCRUBBED_EXACT.has(name) || name.startsWith('OTEL_')) continue;
    env[key] = value;
  }
  if (telemetry) Object.assign(env, telemetryEnv(port));
  env.DAYFLOW_AUDIT_HOME = dataDir;
  return env;
}

test('isolatedClaudeEnv removes nested-session and telemetry variables, keeps credentials, and targets only the isolated collector', () => {
  const base = {
    CLAUDECODE: '1', CLAUDE_CODE_SSE_PORT: '5555', CLAUDE_CODE_ENTRYPOINT: 'cli', claudecode_lower: 'x',
    CLAUDE_CODE_GIT_BASH_PATH: 'C:\\Program Files\\Git\\bin\\bash.exe', CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://127.0.0.1:4319/v1/logs', otel_logs_exporter: 'console',
    OTEL_LOG_USER_PROMPTS: '1', ANTHROPIC_API_KEY: 'keep-me', USERPROFILE: 'C:\\Users\\real', HOME: 'C:\\Users\\real',
    PATH: 'C:\\bin',
  };
  const snapshot = JSON.stringify(base);
  const withTelemetry = isolatedClaudeEnv(base, { port: 52001, dataDir: 'C:\\tmp\\store' });
  assert.equal(JSON.stringify(base), snapshot, 'the input environment is not mutated');
  for (const key of ['CLAUDECODE', 'CLAUDE_CODE_SSE_PORT', 'CLAUDE_CODE_ENTRYPOINT', 'otel_logs_exporter']) {
    assert.ok(!(key in withTelemetry), key + ' must be removed');
  }
  // telemetryEnv itself pins prompt logging off, so the inherited '1' must be replaced by that value.
  assert.equal(withTelemetry.OTEL_LOG_USER_PROMPTS, telemetryEnv(52001).OTEL_LOG_USER_PROMPTS);
  assert.notEqual(withTelemetry.OTEL_LOG_USER_PROMPTS, '1');
  assert.equal(withTelemetry.claudecode_lower, 'x', 'only the documented nested-session markers are removed by name');
  assert.equal(withTelemetry.CLAUDE_CODE_GIT_BASH_PATH, base.CLAUDE_CODE_GIT_BASH_PATH);
  assert.equal(withTelemetry.ANTHROPIC_API_KEY, 'keep-me');
  assert.equal(withTelemetry.USERPROFILE, 'C:\\Users\\real');
  assert.equal(withTelemetry.HOME, 'C:\\Users\\real');
  assert.equal(withTelemetry.PATH, 'C:\\bin');
  assert.equal(withTelemetry.DAYFLOW_AUDIT_HOME, 'C:\\tmp\\store');
  assert.equal(withTelemetry.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, 'http://127.0.0.1:52001/v1/logs');
  assert.equal(withTelemetry.CLAUDE_CODE_ENABLE_TELEMETRY, '1');
  assert.ok(!Object.values(withTelemetry).some(value => String(value).includes(':4319')), 'no inherited 4319 endpoint survives');
  const settingsOnly = isolatedClaudeEnv(base, { port: 52001, dataDir: 'C:\\tmp\\store', telemetry: false });
  assert.ok(!Object.keys(settingsOnly).some(key => /^OTEL_/i.test(key) || key === 'CLAUDE_CODE_ENABLE_TELEMETRY'));
  assert.ok(!('OTEL_LOG_USER_PROMPTS' in settingsOnly));
  assert.equal(settingsOnly.DAYFLOW_AUDIT_HOME, 'C:\\tmp\\store');
});

// ---------------------------------------------------------------------------------------------
// Test-only helper 2: visible top-level window detection (plan 003 I6)
// ---------------------------------------------------------------------------------------------
const WINDOW_SCRIPT = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.Collections.Generic;
using System.Runtime.InteropServices;
public static class DayflowWindows {
  private delegate bool EnumProc(IntPtr hWnd, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool EnumWindows(EnumProc proc, IntPtr lParam);
  [DllImport("user32.dll")] private static extern bool IsWindowVisible(IntPtr hWnd);
  [DllImport("user32.dll")] private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint processId);
  public static string[] Visible() {
    List<string> found = new List<string>();
    EnumWindows(delegate (IntPtr hWnd, IntPtr lParam) {
      if (IsWindowVisible(hWnd)) {
        uint pid;
        GetWindowThreadProcessId(hWnd, out pid);
        found.Add(hWnd.ToInt64().ToString() + ":" + pid.ToString());
      }
      return true;
    }, IntPtr.Zero);
    return found.ToArray();
  }
}
'@
$names = @{}
function Get-Windows {
  $rows = @()
  foreach ($entry in [DayflowWindows]::Visible()) {
    $parts = $entry.Split(':')
    $rows += [pscustomobject]@{ handle = $parts[0]; owner = [int]$parts[1] }
  }
  return $rows
}
function Resolve-Owner($id) {
  if (-not $names.ContainsKey($id)) {
    $process = Get-Process -Id $id -ErrorAction SilentlyContinue
    if ($process) { $names[$id] = $process.ProcessName } else { $names[$id] = 'unknown' }
  }
  return $names[$id]
}
$ms = [int]$env:DAYFLOW_WATCH_MS
$interval = [int]$env:DAYFLOW_WATCH_INTERVAL
if ($ms -le 0) {
  $out = @(@(Get-Windows) | ForEach-Object { [pscustomobject]@{ handle = $_.handle; processName = (Resolve-Owner $_.owner) } })
  Write-Output ('RESULT ' + (ConvertTo-Json -Compress -InputObject $out))
  exit 0
}
$baseline = @{}
foreach ($window in @(Get-Windows)) { $baseline[$window.handle] = $true }
Write-Output 'READY'
$seen = @{}
$end = [DateTime]::UtcNow.AddMilliseconds($ms)
do {
  foreach ($window in @(Get-Windows)) {
    if (-not $baseline.ContainsKey($window.handle) -and -not $seen.ContainsKey($window.handle)) {
      $seen[$window.handle] = [pscustomobject]@{ handle = $window.handle; processName = (Resolve-Owner $window.owner) }
    }
  }
  Start-Sleep -Milliseconds $interval
} while ([DateTime]::UtcNow -lt $end)
Write-Output ('RESULT ' + (ConvertTo-Json -Compress -InputObject @($seen.Values)))
`;

function windowProcess(durationMs, intervalMs) {
  return spawn('powershell.exe', [
    '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass',
    '-EncodedCommand', Buffer.from(WINDOW_SCRIPT, 'utf16le').toString('base64'),
  ], {
    env: { ...process.env, DAYFLOW_WATCH_MS: String(durationMs), DAYFLOW_WATCH_INTERVAL: String(intervalMs) },
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
const parseResult = text => {
  const line = text.split(/\r?\n/).find(entry => entry.startsWith('RESULT '));
  if (!line) throw new Error('window script produced no result: ' + text.slice(0, 300));
  const parsed = JSON.parse(line.slice('RESULT '.length));
  return Array.isArray(parsed) ? parsed : [parsed];
};

// Every visible top-level window right now: [{ handle, processName }]. No titles are read or returned.
function visibleWindowSnapshot() {
  return new Promise((accept, reject) => {
    const child = windowProcess(0, 200);
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => { child.kill(); reject(new Error('window snapshot timed out')); }, 60000);
    child.once('error', reject);
    child.once('close', () => {
      clearTimeout(timer);
      try { accept(parseResult(stdout)); } catch (error) { reject(new Error(error.message + ' ' + stderr.slice(0, 300))); }
    });
  });
}

// Takes a baseline, resolves `ready`, then polls every intervalMs for durationMs and resolves `done` with the
// windows that were not in the baseline. One PowerShell process does all polling, so 200 ms is achievable.
function watchNewWindows({ durationMs, intervalMs = 200 }) {
  const child = windowProcess(durationMs, intervalMs);
  let stdout = '', stderr = '';
  let markReady, markFailed;
  const ready = new Promise((accept, reject) => { markReady = accept; markFailed = reject; });
  const done = new Promise((accept, reject) => {
    child.stdout.on('data', chunk => { stdout += chunk; if (/^READY\r?$/m.test(stdout)) markReady(); });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', error => { markFailed(error); reject(error); });
    child.once('close', () => {
      try { accept(parseResult(stdout)); } catch (error) { const failure = new Error(error.message + ' ' + stderr.slice(0, 300)); markFailed(failure); reject(failure); }
    });
  });
  done.catch(() => {});
  ready.catch(() => {});
  return { ready, done, stop: () => child.kill() };
}

const HOST_PROCESSES = /^(node|conhost|openconsole|windowsterminal|wscript)$/i;

// ---------------------------------------------------------------------------------------------
// Shared real-run helpers
// ---------------------------------------------------------------------------------------------
const realLocalDayflow = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Dayflow') : null;
const realSettingsPath = join(homedir(), '.claude', 'settings.json');
const fileHash = path => existsSync(path) ? sha(readFileSync(path)) : null;

function put(root, path, value) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof value === 'string' ? value : JSON.stringify(value));
}

// The caller must call sb.remove() AFTER it has deleted tasks and killed processes (hooks may run in
// registration order), so removal is explicit rather than a separate t.after.
function sandbox() {
  const dir = mkdtempSync(join(canonicalTmp, 'dayflow-lifecycle-test-'));
  const sb = {
    dir, home: join(dir, 'home'), local: join(dir, 'local'), audit: join(dir, 'data'), collector: join(dir, 'install'),
    remove() {
      const rel = relative(canonicalTmp, resolve(dir));
      assert.ok(rel.startsWith('dayflow-lifecycle-test-') && !rel.includes(sep) && !rel.includes('..'), 'unsafe cleanup');
      rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    },
  };
  mkdirSync(sb.home);
  mkdirSync(sb.local);
  writeFileSync(join(sb.home, '.gitconfig'),
    '[user]\n\tname = Dayflow Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  return sb;
}

function cliEnv(sb, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(OTEL_|CLAUDE|DAYFLOW_|NODE_TEST_|ANTHROPIC_)/i.test(key)) continue;
    env[key] = value;
  }
  return Object.assign(env, {
    USERPROFILE: sb.home, HOME: sb.home, LOCALAPPDATA: sb.local, APPDATA: join(sb.home, 'AppData', 'Roaming'),
    DAYFLOW_AUDIT_HOME: sb.audit, DAYFLOW_COLLECTOR_HOME: sb.collector, DAYFLOW_REQUIRE_OVERRIDES: '1',
    GIT_CONFIG_GLOBAL: join(sb.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  }, extra);
}

function git(sb, cwd, ...args) {
  const result = spawnSync('git', args, { cwd, env: cliEnv(sb), encoding: 'utf8', windowsHide: true });
  assert.equal(result.status, 0, 'git ' + args.join(' ') + ': ' + result.stderr);
  return result.stdout.trim();
}

// A throwaway checkout containing only the collector sources, committed in a temporary git repository.
function copyCheckout(sb, name) {
  const root = join(sb.dir, name);
  mkdirSync(join(root, 'tools', 'workflow'), { recursive: true });
  for (const file of readdirSync(WF)) {
    if (file.endsWith('.mjs') && !file.endsWith('.test.mjs')) cpSync(join(WF, file), join(root, 'tools', 'workflow', file));
  }
  git(sb, root, 'init', '--initial-branch=main');
  git(sb, root, 'add', '-A');
  git(sb, root, 'commit', '-m', 'sources');
  return { root: canonicalPath(root), script: join(canonicalPath(root), 'tools', 'workflow', 'collector.mjs') };
}

function cli(sb, script, args, { timeout = 180000, env = {} } = {}) {
  const result = spawnSync(process.execPath, [script, ...args], {
    cwd: sb.dir, env: cliEnv(sb, env), encoding: 'utf8', windowsHide: true, timeout,
  });
  return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '', text: (result.stdout ?? '') + (result.stderr ?? '') };
}

async function freePort() {
  const { createServer } = await import('node:net');
  for (;;) {
    const server = createServer();
    await new Promise((accept, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', accept); });
    const { port } = server.address();
    await new Promise(accept => server.close(accept));
    if (port !== 4319 && port !== 4320) return port;
  }
}

async function getHealth(port) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(1000) });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

async function postLogs(port, payload) {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(payload), signal: AbortSignal.timeout(5000),
  });
  return response.status;
}

function otlp(values = {}) {
  const attrs = {
    'event.name': 'api_request', 'event.timestamp': timestamp, agent_id: 'agent-1', model: 'claude-opus-5-5',
    effort: 'high', input_tokens: 10, output_tokens: 3, cache_read_tokens: 4, cache_creation_tokens: 2, duration_ms: 100, ...values,
  };
  return { resourceLogs: [{ resource: { attributes: [] }, scopeLogs: [{ logRecords: [{
    body: { stringValue: 'claude_code.api_request' },
    attributes: Object.entries(attrs).filter(([, value]) => value !== undefined).map(([key, value]) => ({
      key, value: typeof value === 'number' ? { doubleValue: value } : { stringValue: value },
    })),
  }] }] }] };
}

async function waitFor(check, { timeoutMs = 30000, intervalMs = 200, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what);
    await sleep(intervalMs);
  }
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
}

function powershell(script, env = {}) {
  const result = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    env: { ...process.env, ...env }, encoding: 'utf8', windowsHide: true, timeout: 60000,
  });
  return result.stdout.trim();
}

const isElevated = () => powershell(
  '([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)',
) === 'True';

// node.exe processes whose command line mentions `fragment`: [{ pid, ppid, name }]
function nodeProcesses(fragment) {
  const text = powershell([
    '$f = $env:DAYFLOW_FRAGMENT',
    '$rows = @(Get-CimInstance Win32_Process | Where-Object { $_.Name -eq "node.exe" -and $_.CommandLine -and $_.CommandLine.IndexOf($f, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.ProcessId -ne $PID } | ForEach-Object { [pscustomobject]@{ pid = [int]$_.ProcessId; ppid = [int]$_.ParentProcessId; name = [string]$_.Name } })',
    'ConvertTo-Json -Compress -InputObject $rows',
  ].join('\n'), { DAYFLOW_FRAGMENT: fragment });
  const parsed = text ? JSON.parse(text) : [];
  return Array.isArray(parsed) ? parsed : [parsed];
}

const schtasks = (...args) => spawnSync('schtasks', args, { encoding: 'utf8', windowsHide: true, timeout: 60000 });

// Only DayflowTest- names, root-level, are ever listed or deleted by this file.
function listTestTasks(prefix = 'DayflowTest-') {
  const result = schtasks('/Query', '/FO', 'CSV', '/NH');
  return (result.stdout ?? '').split(/\r?\n/)
    .map(line => line.match(/^"([^"]*)"/)?.[1])
    .filter(name => name && name.startsWith('\\' + prefix) && !name.slice(1).includes('\\'))
    .map(name => name.slice(1))
    // schtasks prints one CSV row per trigger, so a task with two triggers appears twice.
    .filter((name, index, all) => all.indexOf(name) === index);
}
function deleteTestTask(name) {
  assert.ok(name.startsWith('DayflowTest-') && !name.includes('\\'), 'refusing to delete ' + name);
  return schtasks('/Delete', '/TN', name, '/F');
}
function sweepTestTasks() {
  for (const name of listTestTasks()) deleteTestTask(name);
  return listTestTasks();
}
function taskState(name) {
  assert.ok(name.startsWith('DayflowTest-'));
  const result = schtasks('/Query', '/TN', name, '/XML');
  if (result.status !== 0) return { exists: false };
  const xml = result.stdout;
  const enabled = xml.match(/<Settings>[\s\S]*?<Enabled>(true|false)<\/Enabled>/)?.[1];
  return { exists: true, xml, enabled: enabled !== 'false' };
}

const readLock = dataDir => {
  try { return JSON.parse(readFileSync(join(dataDir, 'collector', 'instance.lock'), 'utf8')); } catch { return null; }
};
const eventFiles = (dataDir, session) => {
  const folder = join(dataDir, 'sessions', sha(session), 'events');
  return existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort().map(name => join(folder, name)) : [];
};
const hashes = (dataDir, session) => Object.fromEntries(eventFiles(dataDir, session).map(file => [basename(file), sha(readFileSync(file))]));

// Runs named steps in order; once one fails the rest are skipped, so one defect gives one clear failure.
async function steps(t, list) {
  let failed = false;
  for (const [name, fn, skipReason] of list) {
    await t.test(name, { skip: failed ? 'an earlier step failed' : (skipReason ?? false) }, async subtest => {
      try { await fn(subtest); } catch (error) { failed = true; throw error; }
    });
  }
}

// ---------------------------------------------------------------------------------------------
// The real lifecycle (A2, A3, A4, A5, A6, A11, A16, A17; S2 real)
// ---------------------------------------------------------------------------------------------
test('real Windows lifecycle: install, restart, stop/start, telemetry, relocation, uninstall', {
  skip: REAL ? false : 'set DAYFLOW_REAL_LIFECYCLE=1 on win32 to run the real scheduled-task lifecycle',
  timeout: SLOW ? 30 * 60 * 1000 : 12 * 60 * 1000,
}, async t => {
  const id = randomUUID().slice(0, 8);
  const base = 'DayflowTest-' + id;
  const sb = sandbox();
  const port = await freePort();
  const baselineState = { local: realLocalDayflow ? existsSync(realLocalDayflow) : null, settings: fileHash(realSettingsPath) };
  const src = copyCheckout(sb, 'src');
  const cliCopy = copyCheckout(sb, 'cli');
  const checkout = join(sb.dir, 'export-checkout');
  const settingsPath = join(sb.home, 'test-claude', 'settings.json');
  const recordPath = join(sb.audit, 'collector', 'telemetry-setup.json');
  const originalSettings = { theme: 'dark', env: { ZZ_UNRELATED: '1', ANTHROPIC_AUTH_TOKEN: 'secret-marker' } };
  const ctx = {};
  const mine = () => listTestTasks(base);
  const installed = () => nodeProcesses(sb.collector);
  const pair = () => {
    const procs = installed();
    const supervisor = readLock(sb.audit)?.pid;
    return { procs, supervisor, workers: procs.filter(entry => entry.ppid === supervisor), supervisors: procs.filter(entry => entry.pid === supervisor) };
  };
  const healthy = async () => (await getHealth(port));
  const expectOneOfEach = label => {
    const state = pair();
    assert.equal(state.supervisors.length, 1, label + ': exactly one supervisor ' + JSON.stringify(state.procs));
    assert.equal(state.workers.length, 1, label + ': exactly one worker ' + JSON.stringify(state.procs));
    assert.equal(state.procs.length, 2, label + ': no stray node processes ' + JSON.stringify(state.procs));
    return state;
  };

  // Cleanup always runs, in this order: tasks first (so nothing is relaunched), then processes, then files.
  t.after(() => {
    try {
      for (const name of listTestTasks(base)) deleteTestTask(name);
      for (const entry of nodeProcesses(sb.dir)) spawnSync('taskkill', ['/PID', String(entry.pid), '/F'], { windowsHide: true, stdio: 'ignore' });
    } finally { sb.remove(); }
  });

  await steps(t, [
    ['record elevation and sweep stale DayflowTest-* tasks (I2, M7)', async st => {
      ctx.elevated = isElevated();
      st.diagnostic('elevated=' + ctx.elevated + (ctx.elevated ? ' (NOT representative of a normal non-admin user)' : ''));
      assert.deepEqual(sweepTestTasks(), [], 'stale test tasks could not be removed');
    }],

    ['window detection control: a deliberately visible console is seen (I6)', async st => {
      const watch = watchNewWindows({ durationMs: 4000 });
      try {
        await watch.ready;
        const visible = spawn('cmd.exe', ['/c', 'ping -n 4 127.0.0.1 >nul'], { detached: true, stdio: 'ignore', windowsHide: false });
        visible.unref();
        const seen = await watch.done;
        ctx.windowsReliable = seen.length > 0;
        st.diagnostic('window control: ' + (ctx.windowsReliable ? 'detected ' + seen.map(entry => entry.processName).join(',') : 'NOT detected; A2(a) becomes a manual observation'));
        const snapshot = await visibleWindowSnapshot();
        assert.ok(Array.isArray(snapshot) && snapshot.every(entry => 'handle' in entry && 'processName' in entry && !('title' in entry)));
      } catch (error) {
        ctx.windowsReliable = false;
        st.diagnostic('window detection unavailable (' + error.message + '); A2(a) becomes a manual observation');
      }
    }],

    ['install under a DayflowTest- name starts a collector with no visible window (A2a, A16, A17)', async st => {
      const watch = watchNewWindows({ durationMs: 25000 });
      if (ctx.windowsReliable) await watch.ready;
      const result = cli(sb, src.script, ['install', '--port', String(port), '--task-name', base, '--install-dir', sb.collector, '--data-dir', sb.audit]);
      assert.equal(result.status, 0, result.text);
      await waitFor(healthy, { timeoutMs: 20000, what: 'collector health after install' });
      if (ctx.windowsReliable) {
        const seen = (await watch.done).filter(entry => HOST_PROCESSES.test(entry.processName));
        assert.deepEqual(seen, [], 'visible windows owned by node/console hosts appeared during install and /Run');
      } else {
        watch.stop();
        st.diagnostic('MANUAL OBSERVATION REQUIRED (A2a): confirm no window flashed during install.');
      }
      const names = mine();
      assert.equal(names.length, 1, 'both candidate names are ours, so install keeps exactly one: ' + names);
      ctx.taskName = names[0];
      const state = taskState(ctx.taskName);
      assert.ok(state.exists && state.enabled);
      const boundaries = [...state.xml.matchAll(/<EndBoundary>([^<]+)<\/EndBoundary>/g)].map(match => Date.parse(match[1]));
      assert.equal(boundaries.length, 2, 'a test task needs an EndBoundary on both the logon and the time trigger');
      for (const end of boundaries) assert.ok(end - Date.now() <= 2 * HOUR + 5 * 60 * 1000, 'EndBoundary later than now+2h');
      assert.match(state.xml, /<DeleteExpiredTaskAfter>[^<]+<\/DeleteExpiredTaskAfter>/);
      assert.equal((state.xml.match(/<RestartOnFailure>/g) ?? []).length, 0, 'RestartOnFailure is not used (decision J0)');
      assert.equal((state.xml.match(/<Repetition>/g) ?? []).length, 1, 'exactly one restart mechanism: the 5 minute repetition');
      assert.equal((state.xml.match(/<LogonTrigger>/g) ?? []).length, 1);
      assert.equal((state.xml.match(/<TimeTrigger>/g) ?? []).length, 1);
      assert.ok(ctx.taskName.endsWith('-b'), 'install registers the -b candidate: ' + ctx.taskName);
      assert.match(state.xml, /<MultipleInstancesPolicy>IgnoreNew<\/MultipleInstancesPolicy>/);
      assert.ok(state.xml.toLowerCase().includes(sb.collector.toLowerCase()), 'the task runs the installed copy, not the checkout');
      assert.ok(!state.xml.toLowerCase().includes(src.root.toLowerCase()), 'the task must not reference the source checkout');
    }],

    ['the installed collector is healthy: one supervisor and one worker, and install repeats as a no-op (A2d, A4)', async st => {
      const health = await healthy();
      assert.ok(health && health.stored_events === 0 && (health.last_event_at ?? null) === null);
      ctx.first = expectOneOfEach('after install');
      assert.equal(cli(sb, src.script, ['status']).status, 0);
      const again = cli(sb, src.script, ['install', '--port', String(port), '--task-name', base, '--install-dir', sb.collector, '--data-dir', sb.audit]);
      assert.equal(again.status, 0, again.text);
      assert.deepEqual(mine(), [ctx.taskName]);
      const after = expectOneOfEach('after the second install');
      assert.equal(after.supervisor, ctx.first.supervisor, 'a same-version install must not restart the collector');
      const manual = cli(sb, join(sb.collector, 'app', 'collector.mjs'), ['run', '--config', join(sb.collector, 'install.json')], { timeout: 90000 });
      assert.equal(manual.status, 0, 'a second launch reports "already running" with exit 0: ' + manual.text);
      schtasks('/Run', '/TN', ctx.taskName);
      await sleep(5000);
      assert.equal(expectOneOfEach('after a second launch').supervisor, ctx.first.supervisor);
    }],

    ['a killed worker is replaced within 10 s; stored events are byte-identical and replays count once (A2b, A2e, M3)', async st => {
      mkdirSync(checkout, { recursive: true });
      git(sb, checkout, 'init', '--initial-branch=feat/audit');
      put(checkout, taskPath + '/task.json', { id: basename(taskPath), branch: 'feat/audit' });
      git(sb, checkout, 'add', '-A');
      git(sb, checkout, 'commit', '-m', 'task');
      ctx.checkout = canonicalPath(checkout);
      const registered = cli(sb, cliCopy.script, ['register', ctx.checkout]);
      assert.equal(registered.status, 0, registered.text);
      ctx.session = 'dayflow-test-' + randomUUID();
      bindTask(ctx.checkout, taskPath, ctx.session);
      const store = openStore(sb.audit, { create: false });
      store.registerSession({ sessionId: ctx.session, worktreeRoot: ctx.checkout, source: 'bind' });
      const batch1 = otlp({ 'session.id': ctx.session, request_id: 'request-1' });
      assert.equal(await postLogs(port, batch1), 200);
      assert.equal(Object.keys(hashes(sb.audit, ctx.session)).length, 1);
      ctx.before = hashes(sb.audit, ctx.session);
      const oldWorker = pair().workers[0].pid;
      spawnSync('taskkill', ['/PID', String(oldWorker), '/F'], { windowsHide: true, stdio: 'ignore' });
      const replaced = await waitFor(async () => {
        const state = pair();
        return state.workers.length === 1 && state.workers[0].pid !== oldWorker && state.supervisor === ctx.first.supervisor && (await healthy()) ? state : null;
      }, { timeoutMs: 10000, intervalMs: 250, what: 'worker replacement within 10 s' });
      assert.equal(replaced.procs.length, 2);
      assert.deepEqual(hashes(sb.audit, ctx.session), ctx.before, 'event files written before the kill must be unchanged');
      assert.equal(await postLogs(port, otlp({ 'session.id': ctx.session, request_id: 'request-2', input_tokens: 7 })), 200);
      assert.equal(await postLogs(port, batch1), 200, 'the exporter re-sends the batch it could not confirm');
      const after = hashes(sb.audit, ctx.session);
      for (const [name, hash] of Object.entries(ctx.before)) assert.equal(after[name], hash);
      assert.equal(Object.keys(after).length, 3, 'post-restart events are stored exactly once each');
      const { report } = exportReport(ctx.checkout, taskPath, { now: at(60), dataDir: sb.audit });
      assert.equal(report.summary.api_request_count, 2);
      assert.equal(report.summary.duplicate_requests_discarded, 1);
      assert.equal(report.summary.tokens.input_tokens, 17);
    }],

    ['a killed supervisor leaves no orphan worker and the scheduler relaunches exactly one pair (A2c)', async st => {
      const { supervisor, workers } = pair();
      const oldWorker = workers[0].pid;
      spawnSync('taskkill', ['/PID', String(supervisor), '/F'], { windowsHide: true, stdio: 'ignore' });
      await waitFor(() => !nodeProcesses(sb.collector).some(entry => entry.pid === oldWorker),
        { timeoutMs: 10000, intervalMs: 250, what: 'orphan worker exit within 10 s' });
      const relaunched = await waitFor(async () => {
        const lock = readLock(sb.audit);
        return lock && lock.pid !== supervisor && (await healthy()) ? lock : null;
      }, { timeoutMs: 8 * 60 * 1000, intervalMs: 2000, what: 'scheduler relaunch of the supervisor' });
      st.diagnostic('supervisor relaunched with pid ' + relaunched.pid);
      expectOneOfEach('after the relaunch');
      for (const [name, hash] of Object.entries(ctx.before)) assert.equal(hashes(sb.audit, ctx.session)[name], hash);
    }, SLOW ? false : 'set DAYFLOW_REAL_LIFECYCLE_SLOW=1 to kill the supervisor and wait for the scheduler'],

    ['stop disables the task, leaves no process and nothing relaunches it (A3, A4)', async st => {
      const stopped = cli(sb, src.script, ['stop']);
      assert.equal(stopped.status, 0, stopped.text);
      assert.equal(taskState(ctx.taskName).enabled, false, 'stop must disable the task');
      await waitFor(() => installed().length === 0, { timeoutMs: 20000, what: 'collector processes to exit' });
      assert.equal(await healthy(), null);
      schtasks('/Run', '/TN', ctx.taskName);
      await sleep(SLOW ? 6.5 * 60 * 1000 : 15000);
      assert.equal(installed().length, 0, 'a disabled task must not relaunch the collector');
      assert.equal(await healthy(), null);
      assert.equal(cli(sb, src.script, ['status']).status, 3, 'installed but stopped');
      assert.equal(cli(sb, src.script, ['stop']).status, 0, 'stop is idempotent');
      assert.equal(taskState(ctx.taskName).enabled, false);
    }],

    ['start re-enables the task and the collector becomes healthy again (A3, A4)', async st => {
      const started = cli(sb, src.script, ['start']);
      assert.equal(started.status, 0, started.text);
      assert.equal(taskState(ctx.taskName).enabled, true);
      await waitFor(healthy, { timeoutMs: 30000, what: 'health after start' });
      const state = expectOneOfEach('after start');
      assert.equal(cli(sb, src.script, ['start']).status, 0, 'start is idempotent');
      assert.equal(expectOneOfEach('after the second start').supervisor, state.supervisor);
      assert.equal(cli(sb, src.script, ['status']).status, 0);
      assert.equal(Object.keys(hashes(sb.audit, ctx.session)).length, 3, 'stored data survives stop/start');
    }],

    ['telemetry setup and revert operate on the temporary settings file only (A6, A10, S2)', async st => {
      mkdirSync(dirname(settingsPath), { recursive: true });
      writeFileSync(settingsPath, JSON.stringify(originalSettings, null, 2) + '\n');
      const setup = cli(sb, src.script, ['telemetry', 'setup', '--settings', settingsPath, '--port', String(port)]);
      assert.equal(setup.status, 0, setup.text);
      assert.ok(!setup.text.includes('secret-marker'));
      const configured = JSON.parse(readFileSync(settingsPath, 'utf8'));
      assert.equal(configured.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, 'http://127.0.0.1:' + port + '/v1/logs');
      assert.equal(configured.env.ZZ_UNRELATED, '1');
      assert.ok(existsSync(recordPath));
      assert.ok(!readFileSync(recordPath, 'utf8').includes('secret-marker'));
      const revert = cli(sb, src.script, ['telemetry', 'revert', '--settings', settingsPath]);
      assert.equal(revert.status, 0, revert.text);
      assert.deepEqual(JSON.parse(readFileSync(settingsPath, 'utf8')), originalSettings);
      assert.equal(existsSync(recordPath), false);
      assert.equal(cli(sb, src.script, ['telemetry', 'setup', '--settings', settingsPath, '--port', String(port)]).status, 0);
      assert.ok(JSON.parse(readFileSync(settingsPath, 'utf8')).env.CLAUDE_CODE_ENABLE_TELEMETRY, 'left applied so uninstall can revert it');
    }],

    ['the installed copy keeps running after the source checkout is deleted (A5)', async st => {
      assert.ok(src.root.startsWith(sb.dir));
      rmSync(src.root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
      assert.equal(existsSync(src.root), false);
      assert.ok(existsSync(join(sb.collector, 'app', 'collector.mjs')));
      await sleep(3000);
      assert.ok(await healthy());
      assert.equal(await postLogs(port, otlp({ 'session.id': 'dayflow-test-' + randomUUID() })), 200);
      assert.equal(cli(sb, cliCopy.script, ['status']).status, 0);
    }],

    ['uninstall keeps data, reverts only setup\'s keys and is repeatable; --delete-data --yes removes the data (A4, A6)', async st => {
      const removed = cli(sb, cliCopy.script, ['uninstall']);
      assert.equal(removed.status, 0, removed.text);
      assert.deepEqual(mine(), [], 'no DayflowTest task remains for this run');
      await waitFor(() => installed().length === 0, { timeoutMs: 20000, what: 'collector processes to exit' });
      assert.equal(await healthy(), null);
      assert.equal(existsSync(sb.collector), false, 'the install directory is removed');
      assert.ok(existsSync(sb.audit), 'data is kept by default');
      assert.ok(Object.keys(hashes(sb.audit, ctx.session)).length >= 3);
      assert.deepEqual(JSON.parse(readFileSync(settingsPath, 'utf8')), originalSettings, 'uninstall reverts the keys setup wrote');
      assert.equal(existsSync(recordPath), false);
      assert.equal(cli(sb, cliCopy.script, ['uninstall']).status, 0, 'uninstall is idempotent');
      assert.equal(cli(sb, cliCopy.script, ['status']).status, 2, 'not installed');
      const wiped = cli(sb, cliCopy.script, ['uninstall', '--delete-data', '--yes']);
      assert.equal(wiped.status, 0, wiped.text);
      assert.equal(existsSync(sb.audit), false);
    }],

    ['final evidence: no DayflowTest task for this run and the real state is unchanged (A17, S2)', async st => {
      const query = schtasks('/Query', '/FO', 'CSV', '/NH');
      const leftovers = (query.stdout ?? '').split(/\r?\n/).filter(line => /DayflowTest-/i.test(line));
      st.diagnostic('schtasks /Query /FO CSV /NH, DayflowTest-* lines: ' + (leftovers.length ? leftovers.join(' | ') : 'none'));
      assert.deepEqual(leftovers.filter(line => line.includes(base)), []);
      if (realLocalDayflow) assert.equal(existsSync(realLocalDayflow), baselineState.local, 'the real %LOCALAPPDATA%\\Dayflow changed');
      assert.equal(fileHash(realSettingsPath), baselineState.settings, 'the real ~/.claude/settings.json changed');
    }],
  ]);
});

// ---------------------------------------------------------------------------------------------
// The real Claude check (A12, plan 003 §9)
// ---------------------------------------------------------------------------------------------
const ALLOWED_EVENT_KEYS = new Set([
  'schema_version', 'event_id', 'recorded_at', 'kind', 'event', 'session_id', 'timestamp', 'timestamp_source', 'agent_id',
  'agent_type', 'parent_agent_id', 'tool_use_id', 'configured_model', 'configured_effort', 'requested_model',
  'requested_effort', 'observed_model', 'observed_effort', 'models_used', 'runtime_duration_ms', 'tool_count',
  'result_status', 'request_id', 'client_request_id', 'query_source', 'input_tokens', 'output_tokens',
  'cache_read_tokens', 'cache_creation_tokens', 'duration_ms',
]);

function storedApiRequests(dataDir) {
  const root = join(dataDir, 'sessions');
  if (!existsSync(root)) return [];
  return readdirSync(root).flatMap(digest => {
    const folder = join(root, digest, 'events');
    if (!existsSync(folder)) return [];
    const record = existsSync(join(root, digest, 'session.json')) ? JSON.parse(readFileSync(join(root, digest, 'session.json'), 'utf8')) : null;
    return readdirSync(folder).filter(name => name.endsWith('.json')).map(name => ({
      event: JSON.parse(readFileSync(join(folder, name), 'utf8')), record,
    })).filter(entry => entry.event.kind === 'api_request');
  });
}

test('real Claude check: a real claude -p session is stored, attributed to this checkout and never reaches 4319 or the legacy store', {
  skip: CLAUDE ? false : 'set DAYFLOW_REAL_CLAUDE=1 to run the real Claude check (costs a few tokens)',
  timeout: 10 * 60 * 1000,
}, async t => {
  // Preconditions (F2): the real user settings must have no env, otherwise they would override the child environment.
  let realSettings = {};
  if (existsSync(realSettingsPath)) {
    try { realSettings = JSON.parse(readFileSync(realSettingsPath, 'utf8')); } catch { realSettings = { env: 'unreadable' }; }
  }
  if (realSettings.env) { t.skip('A12 not verified: the real user settings define env, which would override the child environment'); return; }
  t.diagnostic('managed settings: unknown (no officially verified path is checked)');
  const settingsHashBefore = fileHash(realSettingsPath);
  const before4319 = await getHealth(4319);
  t.diagnostic('4319 health before: ' + (before4319 ? 'answering' : 'not running'));

  const sb = sandbox();
  let collector;
  t.after(() => {
    try { if (collector) killTree(collector); } finally { sb.remove(); }
  });
  const port = await freePort();
  const script = join(WF, 'collector.mjs');
  const registered = cli(sb, script, ['register', projectRoot]);
  assert.equal(registered.status, 0, registered.text);
  collector = spawn(process.execPath, [script, 'run', '--data-dir', sb.audit, '--port', String(port)], {
    cwd: sb.dir, env: cliEnv(sb), windowsHide: true, stdio: ['ignore', 'ignore', 'ignore'],
  });
  await waitFor(() => getHealth(port), { timeoutMs: 45000, what: 'isolated collector health' });

  const claudeBin = process.env.DAYFLOW_CLAUDE_BIN || (process.platform === 'win32' ? 'claude.exe' : 'claude');
  const runClaude = (args, env) => spawnSync(claudeBin, ['-p', 'Reply with the single word: ok', ...args], {
    cwd: projectRoot, env, encoding: 'utf8', windowsHide: true, timeout: 240000,
  });
  const outcome = (label, result) => {
    const detail = result.error ? result.error.code ?? result.error.message : 'exit ' + result.status + ' ' + String(result.stderr ?? '').slice(0, 200).replace(/\s+/g, ' ');
    t.diagnostic(label + ': ' + detail);
    return !result.error && result.status === 0;
  };

  const settingsFile = join(sb.dir, 'claude-attempt-1.json');
  mkdirSync(join(sb.audit, 'collector'), { recursive: true });
  await applySetup(settingsFile, { port, recordPath: join(sb.audit, 'collector', 'telemetry-setup.json'), environment: {}, managedPath: undefined });
  const first = runClaude(['--settings', settingsFile], isolatedClaudeEnv(process.env, { port, dataDir: sb.audit, telemetry: false }));
  if (!outcome('attempt 1 (--settings written by setup)', first)) {
    t.skip('A12 not verified: claude could not be run from this environment (' + (first.error?.code ?? 'exit ' + first.status) + ')');
    return;
  }
  await sleep(5000);
  let stored = storedApiRequests(sb.audit);
  t.diagnostic('attempt 1 stored ' + stored.length + ' api_request event(s)');
  let producedBy = stored.length ? 'attempt 1: --settings' : null;
  if (!stored.length) {
    const second = runClaude([], isolatedClaudeEnv(process.env, { port, dataDir: sb.audit }));
    outcome('attempt 2 (environment variables)', second);
    await sleep(5000);
    stored = storedApiRequests(sb.audit);
    t.diagnostic('attempt 2 stored ' + stored.length + ' api_request event(s)');
    if (stored.length) producedBy = 'attempt 2: environment variables';
  }
  t.diagnostic('events produced by: ' + (producedBy ?? 'neither attempt'));

  assert.ok(stored.length >= 1, 'no api_request reached the isolated collector');
  for (const { event, record } of stored) {
    assert.ok(record, 'the session was stored but not attributed (hook did not register it): ' + event.session_id);
    assert.ok(pathKey(record.worktree_root) === pathKey(projectRoot), 'attributed to the wrong root: ' + record.worktree_root);
    for (const key of Object.keys(event)) assert.ok(ALLOWED_EVENT_KEYS.has(key), 'non-allowlisted key stored: ' + key);
  }
  const withTokens = stored.filter(({ event }) => Number.isInteger(event.input_tokens) && Number.isInteger(event.output_tokens) && event.observed_model);
  assert.ok(withTokens.length >= 1, 'no stored api_request carries token counts and a model');
  const sessions = new Set(stored.map(({ event }) => event.session_id));
  const legacy = readEvents(projectRoot).filter(event => sessions.has(event.session_id));
  assert.deepEqual(legacy, [], 'the child session leaked into this checkout\'s legacy store');
  const after4319 = await getHealth(4319);
  assert.equal(Boolean(after4319), Boolean(before4319), 'the manual 4319 receiver changed state');
  assert.equal(fileHash(realSettingsPath), settingsHashBefore, 'the real settings changed');
  // The child session is intentionally never bound to this task (plan 003 §9, step 6).
  const bindingsDir = join(projectRoot, '.dayflow', 'agent-audit', 'bindings');
  if (existsSync(bindingsDir)) {
    for (const name of readdirSync(bindingsDir).filter(file => file.endsWith('.json'))) {
      assert.ok(!sessions.has(JSON.parse(readFileSync(join(bindingsDir, name), 'utf8')).session_id), 'the child session must not be bound');
    }
  }
});
