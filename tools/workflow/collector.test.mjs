// Simulated (CI-safe) tests for the background token collector. Written against the settled
// interfaces in docs/tasks/2026-12-04-background-token-collector/plans/003-critique-corrections.md §5.
//
// Safety rules for this file (plan 003 S2/I8/O3):
//  - every spawned CLI/hook process gets temporary USERPROFILE, HOME, LOCALAPPDATA, XDG_DATA_HOME,
//    DAYFLOW_AUDIT_HOME, DAYFLOW_COLLECTOR_HOME and DAYFLOW_REQUIRE_OVERRIDES=1 (see cliEnv); inherited KORDRUN_*
//    variables are removed, so the guard (KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES) always applies;
//  - hook-routing tests spawn COPIES of agent-audit.mjs/audit-store.mjs inside temporary git fixtures;
//  - session IDs are prefixed "dayflow-test-"; the last test asserts none reached this checkout's store;
//  - ports come from the shared test-port claim (outside the OS ephemeral ranges) and are never 4319/4320; task names never leave the DayflowTest- prefix.
//
// Interface assumptions beyond §5 are marked "ASSUMPTION" below and listed in the hand-off report.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync,
  unlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import fs from 'node:fs';
import { createServer as createHttpServer } from 'node:http';
import { syncBuiltinESMExports } from 'node:module';
import { createServer as createTcpServer } from 'node:net';
import { homedir, tmpdir, userInfo } from 'node:os';
import { basename, dirname, join, relative, resolve, sep, win32 } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  bindTask, normalizeOtlp, readBindings, readEvents, sanitizeEvent, startServer, telemetryEnv, writeEvent,
} from './agent-audit.mjs';
import {
  LAYOUT_VERSION, canonicalPath, defaultDataDir, gitCommonDir, listWorktrees, openStore, pathKey,
  routingSupport,
} from './audit-store.mjs';
import { collectSources, exportReport, exportSaved } from './audit-report.mjs';
import {
  MANAGED_KEYS, applyRevert, applySetup, planRevert, planSetup, telemetryStatus,
} from './claude-settings.mjs';
import { LEGACY_TASK_NAMES, candidateTaskNames, createScheduler, hiddenLauncher, taskXml } from './collector-windows.mjs';
import {
  EXIT, acquireLock, collectorVersion, dataDirId, hookDataDir, install as collectorInstall, main as collectorMain, mentionsPath,
  probeHealth, restartDelay, status as collectorStatus, stopInstance, verifySupervisor,
} from './collector.mjs';

// R8: the guard applies to this test process as well, so in-process main()/install()/uninstall() calls
// can never fall back to a default install, data or settings location (or to a live port or task name).
process.env.DAYFLOW_REQUIRE_OVERRIDES = '1';
for (const name of Object.keys(process.env)) if (/^KORDRUN_/i.test(name)) delete process.env[name];

// ---------------------------------------------------------------------------------------------
// Constants and shared helpers
// ---------------------------------------------------------------------------------------------
const WF = dirname(fileURLToPath(import.meta.url));
const projectRoot = resolve(WF, '../..');
const storeUrl = pathToFileURL(join(WF, 'audit-store.mjs')).href;
const canonicalTmp = realpathSync.native(tmpdir());
const realCheckoutStore = join(projectRoot, '.dayflow/agent-audit');
const realCanonicalCheckoutStore = join(projectRoot, '.kordrun/agent-audit');
const taskPath = 'docs/tasks/2026-12-04-collector-test';
const timestamp = '2026-12-03T10:00:00.000Z';
const at = seconds => new Date(Date.parse(timestamp) + seconds * 1000).toISOString();
const sha = value => createHash('sha256').update(value).digest('hex');
const sleep = ms => new Promise(accept => setTimeout(accept, ms));
const testSession = () => 'dayflow-test-' + randomUUID();
const SETTINGS_PORT = 51234;

// State that must be identical before and after this whole file (S2).
const realLocalDayflow = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Dayflow') : null;
const realXdgDayflow = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'dayflow');
const realLocalKordrun = process.env.LOCALAPPDATA ? join(process.env.LOCALAPPDATA, 'Kordrun') : null;
const realXdgKordrun = join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'kordrun');
const realSettingsPath = join(homedir(), '.claude', 'settings.json');
const fileHash = path => existsSync(path) ? sha(readFileSync(path)) : null;
const baseline = {
  dirs: Object.fromEntries([realLocalDayflow, realXdgDayflow, realLocalKordrun, realXdgKordrun].filter(Boolean).map(dir => [dir, existsSync(dir)])),
  settings: fileHash(realSettingsPath),
};

function put(root, path, value) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof value === 'string' || Buffer.isBuffer(value) ? value : JSON.stringify(value));
}

function cleanup(sb) {
  const target = resolve(sb.dir);
  const rel = relative(canonicalTmp, target);
  assert.ok(rel.startsWith('dayflow-collector-test-') && !rel.includes(sep) && !rel.includes('..'), 'unsafe cleanup ' + target);
  if (sb.spawned && process.platform === 'win32') killProcessesUnder(target);
  rmSync(target, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
}

// Best effort: stop anything a failing test left running from inside its own temporary directory.
function killProcessesUnder(dir) {
  try {
    spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command',
      "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine.IndexOf($env:DAYFLOW_KILL_UNDER, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and $_.ProcessId -ne $PID } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"],
    { env: { ...process.env, DAYFLOW_KILL_UNDER: dir }, windowsHide: true, stdio: 'ignore', timeout: 30000 });
  } catch { /* nothing to stop */ }
}

// A temporary world: fake home, fake LOCALAPPDATA and the two Dayflow override directories (not created).
function sandbox(t) {
  const dir = mkdtempSync(join(canonicalTmp, 'dayflow-collector-test-'));
  const sb = {
    dir, home: join(dir, 'home'), local: join(dir, 'local'),
    audit: join(dir, 'audit-home'), collector: join(dir, 'collector-home'),
  };
  mkdirSync(sb.home);
  mkdirSync(sb.local);
  writeFileSync(join(sb.home, '.gitconfig'),
    '[user]\n\tname = Dayflow Test\n\temail = test@example.invalid\n[init]\n\tdefaultBranch = main\n[commit]\n\tgpgsign = false\n');
  t.after(() => cleanup(sb));
  return sb;
}

function cliEnv(sb, extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(OTEL_|CLAUDE|DAYFLOW_|KORDRUN_|NODE_TEST_|ANTHROPIC_|XDG_)/i.test(key)) continue;
    env[key] = value;
  }
  Object.assign(env, {
    USERPROFILE: sb.home, HOME: sb.home, LOCALAPPDATA: sb.local, APPDATA: join(sb.home, 'AppData', 'Roaming'),
    XDG_DATA_HOME: join(sb.home, '.local', 'share'), XDG_CONFIG_HOME: join(sb.home, '.config'),
    DAYFLOW_AUDIT_HOME: sb.audit, DAYFLOW_COLLECTOR_HOME: sb.collector, DAYFLOW_REQUIRE_OVERRIDES: '1',
    GIT_CONFIG_GLOBAL: join(sb.home, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1',
  }, extra);
  for (const [key, value] of Object.entries(extra)) if (value === undefined) delete env[key];
  return env;
}

function git(sb, cwd, ...args) {
  return execFileSync('git', args, {
    cwd, env: cliEnv(sb), encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true,
  }).trim();
}

// A git project that contains COPIES of the hook, the store module and the checked-in hook settings.
// Layout: commit 1 has no audit-store.mjs, commit 2 adds it. Optional detached worktree "old" sits at
// commit 1, so it has the routing-aware hook but no store module (an older worktree).
function makeProject(sb, name, { hooks = true, oldWorktree = false, linked = ['wt-a'] } = {}) {
  const root = join(sb.dir, name);
  mkdirSync(root, { recursive: true });
  git(sb, root, 'init', '--initial-branch=feat/audit');
  // agent-audit.mjs statically imports machine-local.mjs (and through it config-json.mjs); they ship together.
  for (const file of ['agent-audit.mjs', 'machine-local.mjs', 'config-json.mjs']) put(root, 'tools/workflow/' + file, readFileSync(join(WF, file), 'utf8'));
  if (hooks) put(root, '.claude/settings.json', readFileSync(join(projectRoot, 'templates/dayflow/.claude/settings.json'), 'utf8'));
  put(root, '.claude/agents/dayflow-planner.md', '---\nname: dayflow-planner\nmodel: opus\neffort: high\n---\nPlanner.\n');
  put(root, taskPath + '/task.json', { id: basename(taskPath), branch: 'feat/audit' });
  git(sb, root, 'add', '-A');
  git(sb, root, 'commit', '-m', 'first');
  const worktrees = {};
  if (oldWorktree) {
    const path = join(sb.dir, name + '-old');
    git(sb, root, 'worktree', 'add', '--detach', path);
    worktrees.old = canonicalPath(path);
  }
  put(root, 'tools/workflow/audit-store.mjs', readFileSync(join(WF, 'audit-store.mjs'), 'utf8'));
  git(sb, root, 'add', '-A');
  git(sb, root, 'commit', '-m', 'second');
  for (const label of linked) {
    const path = join(sb.dir, name + '-' + label);
    git(sb, root, 'worktree', 'add', '-b', label + '-branch', path);
    worktrees[label] = canonicalPath(path);
  }
  return { root: canonicalPath(root), worktrees };
}

function runHook(sb, worktree, payload, { input, env = {} } = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, [join(worktree, 'tools/workflow/agent-audit.mjs'), 'hook'], {
      cwd: worktree, env: cliEnv(sb, { CLAUDE_PROJECT_DIR: worktree, ...env }),
      windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    const timer = setTimeout(() => child.kill(), 30000);
    child.once('error', reject);
    child.once('close', code => { clearTimeout(timer); accept({ code, stdout, stderr }); });
    child.stdin.end(input ?? JSON.stringify(payload));
  });
}

const startPayload = (session, worktree, agent = 'agent-1') => ({
  hook_event_name: 'SubagentStart', session_id: session, agent_id: agent, agent_type: 'dayflow-planner', cwd: worktree,
});

function runAudit(sb, cwd, args, { env = {} } = {}) {
  const result = spawnSync(process.execPath, [join(cwd, 'tools/workflow/agent-audit.mjs'), ...args], {
    cwd, env: cliEnv(sb, env), encoding: 'utf8', windowsHide: true, timeout: 30000,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr };
}

function runCollector(sb, args, { env = {}, cwd = sb.dir, timeout = 60000 } = {}) {
  const result = spawnSync(process.execPath, [join(WF, 'collector.mjs'), ...args], {
    cwd, env: cliEnv(sb, env), encoding: 'utf8', windowsHide: true, timeout,
  });
  return { status: result.status, stdout: result.stdout, stderr: result.stderr, text: result.stdout + result.stderr };
}

function launch(t, sb, args, env = {}) {
  sb.spawned = true;
  const child = spawn(process.execPath, [join(WF, 'collector.mjs'), ...args], {
    cwd: sb.dir, env: cliEnv(sb, env), windowsHide: true, detached: process.platform !== 'win32',
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  const out = { stdout: '', stderr: '' };
  child.stdout.on('data', chunk => { out.stdout += chunk; });
  child.stderr.on('data', chunk => { out.stderr += chunk; });
  const exited = new Promise(accept => child.once('exit', (code, signal) => accept({ code, signal })));
  t.after(() => killTree(child));
  return { child, out, exited };
}

function killTree(child) {
  if (!child.pid || child.exitCode !== null || child.signalCode) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
  } else {
    try { process.kill(-child.pid, 'SIGKILL'); } catch { try { child.kill('SIGKILL'); } catch { /* gone */ } }
  }
}

async function waitFor(check, { timeoutMs = 30000, intervalMs = 100, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what);
    await sleep(intervalMs);
  }
}

async function withTimeout(promise, ms, what) {
  let timer;
  try {
    return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out: ' + what)), ms); })]);
  } finally { clearTimeout(timer); }
}

// Ports come from the shared cross-process claim in tests/kordrun-fixtures.mjs (F001 F2): a fixed range outside the
// OS ephemeral ranges, claimed by exclusive file creation, never 4319/4320, released at process exit.
async function freePort() {
  const { freePort: claimTestPort } = await import(new URL('../../tests/kordrun-fixtures.mjs', import.meta.url).href);
  return claimTestPort();
}

async function getHealth(port) {
  try {
    const response = await fetch('http://127.0.0.1:' + port + '/health', { signal: AbortSignal.timeout(1000) });
    return response.ok ? await response.json() : null;
  } catch { return null; }
}

async function postLogs(port, payload) {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload), signal: AbortSignal.timeout(5000),
  });
  return response.status;
}

function otlp(values = {}, { resource = [], body = 'claude_code.api_request' } = {}) {
  const attrs = {
    'session.id': 'dayflow-test-otlp', 'event.name': 'api_request', 'event.timestamp': timestamp,
    agent_id: 'agent-1', model: 'claude-opus-5-5', effort: 'high', request_id: 'request-1',
    input_tokens: 10, output_tokens: 3, cache_read_tokens: 4, cache_creation_tokens: 2, duration_ms: 100, ...values,
  };
  return { resourceLogs: [{ resource: { attributes: resource }, scopeLogs: [{ logRecords: [{
    body: { stringValue: body },
    attributes: Object.entries(attrs).filter(([, value]) => value !== undefined).map(([key, value]) => ({
      key, value: typeof value === 'number' ? { doubleValue: value } : { stringValue: value },
    })),
  }] }] }] };
}

function api(session, seconds, fields = {}) {
  return {
    kind: 'api_request', event: 'api_request', session_id: session, agent_id: 'agent-1',
    timestamp: at(seconds), request_id: session + '-request-' + seconds,
    observed_model: 'claude-opus-5-5', observed_effort: 'high',
    input_tokens: 10, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 0, duration_ms: 1000, ...fields,
  };
}

function walk(dir) {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry => {
    const full = join(dir, entry.name);
    return entry.isDirectory() ? walk(full) : [full];
  });
}

const sessionDir = (dataDir, session) => join(dataDir, 'sessions', sha(session));
const eventFiles = (dataDir, session) => {
  const folder = join(sessionDir(dataDir, session), 'events');
  return existsSync(folder) ? readdirSync(folder).filter(name => name.endsWith('.json')).sort().map(name => join(folder, name)) : [];
};
const hashes = (dataDir, session) => Object.fromEntries(eventFiles(dataDir, session).map(file => [basename(file), sha(readFileSync(file))]));
const open = dir => openStore(dir, { create: false });
const create = dir => openStore(dir, { create: true });
const sameRoot = (a, b) => pathKey(a) === pathKey(b);
const size = value => value == null ? 0 : Array.isArray(value) ? value.length : Object.keys(value).length;
const everything = value => (value instanceof Error ? value.message + JSON.stringify(value) : '') + JSON.stringify(value ?? null);

async function attempt(fn) {
  try { return { result: await fn() }; } catch (error) { return { error }; }
}

// ---------------------------------------------------------------------------------------------
// Static contract checks: live-session safety (S1, I7) and "branch is never identity" (A8)
// ---------------------------------------------------------------------------------------------
test('[S1][I7] every shipped module parses and agent-audit.mjs never statically imports the store modules', () => {
  for (const file of ['agent-audit.mjs', 'audit-store.mjs', 'audit-report.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'machine-local.mjs', 'config-json.mjs']) {
    const check = spawnSync(process.execPath, ['--check', join(WF, file)], { encoding: 'utf8', windowsHide: true });
    assert.equal(check.status, 0, file + ': ' + check.stderr);
  }
  const importsOf = file => [...readFileSync(join(WF, file), 'utf8').matchAll(/^\s*import\s[^;]*?from\s+['"]([^'"]+)['"]/gms)].map(match => match[1]);
  // The only static local imports on the hook path are machine-local.mjs and its config-json.mjs, which are
  // added in the same commit, shipped in the plugin artifact and copied by install (APP_FILES); both import
  // nothing else, so the hook stays light. The user-store route stays a dynamic import.
  const allowed = { 'agent-audit.mjs': ['./machine-local.mjs'], 'machine-local.mjs': ['./config-json.mjs'], 'config-json.mjs': [] };
  for (const [file, local] of Object.entries(allowed)) {
    for (const specifier of importsOf(file)) {
      assert.ok(specifier.startsWith('node:') || local.includes(specifier), file + ' statically imports ' + specifier);
    }
  }
  assert.match(readFileSync(join(WF, 'agent-audit.mjs'), 'utf8'), /import\(/, 'the user-store route must be a dynamic import');
});

test('[A15][M6][A8] audit-store.mjs carries the layout marker on its first line, imports only agent-audit.mjs and never spawns git', () => {
  const source = readFileSync(join(WF, 'audit-store.mjs'), 'utf8');
  assert.equal(source.split(/\r?\n/)[0], '// dayflow-audit-layout: 1');
  assert.equal(LAYOUT_VERSION, 1);
  const relative = [...source.matchAll(/^\s*import\s[^;]*?from\s+['"](\.[^'"]+)['"]/gms)].map(match => match[1]);
  assert.deepEqual([...new Set(relative)], ['./agent-audit.mjs']);
  assert.ok(!/child_process/.test(source), 'the hook-loaded store module must not spawn processes (reads .git directly)');
  assert.ok(!/show-current|abbrev-ref|symbolic-ref/.test(source), 'no code path may read the branch for identity');
});

test('exit codes follow the documented process contract', () => {
  assert.equal(EXIT.OK, 0);
  assert.equal(EXIT.ERROR, 1);
  assert.equal(EXIT.NOT_INSTALLED, 2);
  assert.equal(EXIT.STOPPED_OR_UNHEALTHY, 3);
  assert.equal(EXIT.PORT_CONFLICT, 3);
  assert.equal(EXIT.LAYOUT_MISMATCH, 4);
});

// ---------------------------------------------------------------------------------------------
// Paths and layout
// ---------------------------------------------------------------------------------------------
test('defaultDataDir is pure: platform defaults are computed without creating anything', t => {
  const sb = sandbox(t);
  const before = readdirSync(sb.dir).sort();
  const win = defaultDataDir({ env: { LOCALAPPDATA: 'C:\\Users\\x\\AppData\\Local' }, platform: 'win32', home: 'C:\\Users\\x' });
  assert.equal(win.replaceAll('\\', '/'), 'C:/Users/x/AppData/Local/Dayflow/agent-audit');
  const xdg = defaultDataDir({ env: { XDG_DATA_HOME: '/data/xdg' }, platform: 'linux', home: '/home/x' });
  assert.equal(xdg.replaceAll('\\', '/'), '/data/xdg/dayflow/agent-audit');
  const fallback = defaultDataDir({ env: {}, platform: 'linux', home: '/home/x' });
  assert.equal(fallback.replaceAll('\\', '/'), '/home/x/.local/share/dayflow/agent-audit');
  defaultDataDir({ env: { LOCALAPPDATA: sb.local }, platform: 'win32', home: sb.home });
  assert.deepEqual(readdirSync(sb.dir).sort(), before);
  assert.deepEqual(readdirSync(sb.local), []);
});

test('[M5] canonicalPath resolves to the real path and pathKey is the case-folded form on win32 only', t => {
  const sb = sandbox(t);
  mkdirSync(join(sb.dir, 'MixedCase'));
  const canonical = canonicalPath(join(sb.dir, 'MixedCase'));
  assert.equal(canonical, realpathSync.native(join(sb.dir, 'MixedCase')));
  assert.equal(pathKey(canonical), process.platform === 'win32' ? canonical.toLowerCase() : canonical);
});

test('[A15][M6] openStore never creates a missing directory unless asked, stamps the layout, and refuses other versions', t => {
  const sb = sandbox(t);
  assert.equal(open(sb.audit), null);
  assert.equal(existsSync(sb.audit), false);
  assert.ok(create(sb.audit));
  assert.equal(JSON.parse(readFileSync(join(sb.audit, 'layout.json'), 'utf8')).layout_version, 1);
  assert.ok(open(sb.audit), 'an existing store reopens without create');
  const other = join(sb.dir, 'other-layout');
  mkdirSync(other);
  writeFileSync(join(other, 'layout.json'), JSON.stringify({ layout_version: 99 }));
  assert.throws(() => open(other), error => error.code === 'LAYOUT_MISMATCH');
  attemptSync(() => openStore(other, { create: true }));
  assert.equal(JSON.parse(readFileSync(join(other, 'layout.json'), 'utf8')).layout_version, 99, 'a foreign layout is never overwritten');
  const unmarked = join(sb.dir, 'unmarked');
  mkdirSync(unmarked);
  assert.throws(() => open(unmarked), error => error.code === 'LAYOUT_MISMATCH');
});
function attemptSync(fn) { try { return fn(); } catch { return undefined; } }

// ---------------------------------------------------------------------------------------------
// Worktrees and routing support (I4)
// ---------------------------------------------------------------------------------------------
test('[A7][I4] gitCommonDir and listWorktrees cover the main and linked worktrees and flag those without routing support', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { oldWorktree: true });
  const commonDir = gitCommonDir(project.root);
  assert.ok(commonDir);
  assert.ok(sameRoot(commonDir, join(project.root, '.git')));
  assert.ok(sameRoot(gitCommonDir(project.worktrees['wt-a']), commonDir), 'a linked worktree resolves to the main common directory');
  assert.equal(gitCommonDir(sb.home), null);
  const listed = listWorktrees(commonDir);
  const byKey = new Map(listed.map(entry => [pathKey(entry.root), entry.routing]));
  assert.equal(listed.length, 3);
  assert.equal(byKey.get(pathKey(project.root)), true);
  assert.equal(byKey.get(pathKey(project.worktrees['wt-a'])), true);
  assert.equal(byKey.get(pathKey(project.worktrees.old)), false, 'the older worktree has no audit-store.mjs');
});

test('[I4] routingSupport reads the marker as text and never executes the file', t => {
  const sb = sandbox(t);
  const sentinel = join(sb.dir, 'executed.txt');
  const make = (name, body) => {
    const root = join(sb.dir, name);
    put(root, 'tools/workflow/audit-store.mjs', body);
    return root;
  };
  const marker = '// dayflow-audit-layout: 1\n';
  const code = 'import { writeFileSync } from "node:fs";\nwriteFileSync(' + JSON.stringify(sentinel) + ', "ran");\n';
  assert.equal(routingSupport(make('with-marker', marker + code)), true);
  assert.equal(routingSupport(make('no-marker', '// something else\n' + code)), false);
  assert.equal(routingSupport(join(sb.dir, 'no-file')), false);
  assert.equal(existsSync(sentinel), false, 'the marker check must not import or run the module');
});

// ---------------------------------------------------------------------------------------------
// Store: registration, sessions, events, retention
// ---------------------------------------------------------------------------------------------
test('[A7][C1] projects are registered by git common directory, so every worktree resolves to the same project', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const other = makeProject(sb, 'other', { linked: [] });
  const store = create(sb.audit);
  assert.equal(store.projectFor(project.root), null);
  store.registerProject(project.root);
  store.registerProject(project.worktrees['wt-a']);
  const main = store.projectFor(project.root);
  assert.ok(main);
  assert.deepEqual(store.projectFor(project.worktrees['wt-a']), main);
  assert.equal(store.projectFor(other.root), null);
  assert.equal(store.listProjects().length, 1, 'registering two worktrees of one repository is one project');
  store.unregisterProject(project.worktrees['wt-a']);
  assert.equal(store.projectFor(project.root), null);
  assert.equal(store.listProjects().length, 0);
});

test('[A7][R3] sessions record their exact worktree root, are idempotent, immutable and never reassigned', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const session = testSession();
  assert.equal(store.sessionRecord(session), null);
  store.registerSession({ sessionId: session, worktreeRoot: project.root, source: 'hook' });
  const first = store.sessionRecord(session);
  assert.equal(first.session_id, session);
  assert.equal(first.worktree_root, project.root);
  assert.equal(first.source, 'hook');
  assert.equal(first.project_id, sha(pathKey(gitCommonDir(project.root))).slice(0, 20));
  assert.ok(Number.isFinite(Date.parse(first.first_seen_at)));
  store.registerSession({ sessionId: session, worktreeRoot: project.root, source: 'bind' });
  assert.deepEqual(store.sessionRecord(session), first, 'a repeat registration changes nothing, including the source');
  assert.throws(() => store.registerSession({ sessionId: session, worktreeRoot: project.worktrees['wt-a'], source: 'hook' }),
    error => error.code === 'SESSION_CONFLICT');
  assert.deepEqual(store.sessionRecord(session), first, 'a conflicting root is never assigned');
});

test('[A7] racing registrations of one session from several processes publish exactly one root', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const session = testSession();
  const script = [
    'import { openStore } from ' + JSON.stringify(storeUrl) + ';',
    'const [dir, session, root] = process.argv.slice(1);',
    'try { openStore(dir, { create: false }).registerSession({ sessionId: session, worktreeRoot: root, source: "hook" }); console.log(JSON.stringify({ root, outcome: "ok" })); }',
    'catch (error) { console.log(JSON.stringify({ root, outcome: error.code ?? error.message })); }',
  ].join('\n');
  const roots = [project.root, project.worktrees['wt-a']];
  const outcomes = await Promise.all(Array.from({ length: 8 }, (_, index) => new Promise((accept, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, sb.audit, session, roots[index % 2]], {
      env: cliEnv(sb), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => code === 0 ? accept(JSON.parse(stdout)) : reject(new Error(stderr)));
  })));
  const winners = new Set(outcomes.filter(entry => entry.outcome === 'ok').map(entry => entry.root));
  assert.equal(winners.size, 1, JSON.stringify(outcomes));
  const [winner] = winners;
  for (const entry of outcomes) {
    assert.equal(entry.outcome, entry.root === winner ? 'ok' : 'SESSION_CONFLICT');
  }
  assert.equal(store.sessionRecord(session).worktree_root, winner);
  assert.deepEqual(readdirSync(sessionDir(sb.audit, session)).filter(name => name.endsWith('.tmp')), []);
});

test('[A7] telemetry that arrives before the hook is kept and attributed once the session registers', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const session = testSession();
  store.writeEvent(api(session, 1));
  assert.equal(store.sessionRecord(session), null, 'an unregistered session is unknown');
  assert.equal(store.readSessionEvents(session).length, 1);
  store.registerSession({ sessionId: session, worktreeRoot: project.root, source: 'hook' });
  store.writeEvent(api(session, 2));
  assert.deepEqual(store.readSessionEvents(session).map(event => event.request_id).sort(),
    [session + '-request-1', session + '-request-2']);
  assert.equal(store.sessionRecord(session).worktree_root, project.root);
});

test('[A11][R6] stored events keep only allowlisted keys; email, account, cost, prompts and responses never reach disk', t => {
  const sb = sandbox(t);
  const store = create(sb.audit);
  const session = testSession();
  store.writeEvent({
    ...api(session, 1), 'user.email': 'secret-marker', email: 'secret-marker', account_uuid: 'secret-marker',
    'organization.id': 'secret-marker', cost_usd: 12, credits: 3, prompt: 'secret-marker', response: 'secret-marker',
    usage: { input_tokens: 9999 }, totalTokens: 9999,
  });
  const [saved] = store.readSessionEvents(session);
  for (const key of ['user.email', 'email', 'account_uuid', 'organization.id', 'cost_usd', 'credits', 'prompt', 'response', 'usage', 'totalTokens']) {
    assert.ok(!Object.hasOwn(saved, key), key + ' leaked into the stored event');
  }
  assert.equal(saved.input_tokens, 10);
  assert.equal(saved.schema_version, 1);
  assert.ok(saved.event_id && saved.recorded_at);
  for (const file of walk(sb.audit)) assert.ok(!readFileSync(file, 'utf8').includes('secret-marker'), file);
  assert.throws(() => store.writeEvent({ kind: 'unknown', session_id: session, timestamp }));
  assert.throws(() => store.writeEvent({ ...api(session, 2), session_id: '' }));
});

test('[A11] sanitizeEvent is the single allowlist: it matches what the legacy writer persists', t => {
  const sb = sandbox(t);
  const [normalized] = normalizeOtlp(otlp({ 'user.email': 'secret-marker', cost_usd: '4', prompt: 'secret-marker' }));
  const noisy = { ...normalized, 'user.email': 'secret-marker', cost_usd: 4, prompt: 'secret-marker', usage: { x: 1 } };
  const clean = sanitizeEvent(noisy);
  const { schema_version: version, event_id: eventId, recorded_at: recordedAt, ...fields } = clean;
  assert.equal(version, 1);
  assert.ok(eventId && Number.isFinite(Date.parse(recordedAt)), 'sanitizeEvent returns the whole v1 record');
  assert.deepEqual(fields, normalized, 'extras are dropped and every allowlisted field, including nulls, is preserved');
  const repo = join(sb.dir, 'legacy');
  mkdirSync(repo);
  const saved = writeEvent(repo, noisy);
  assert.deepEqual(Object.keys(saved).sort(), Object.keys(clean).sort(), 'the legacy writer persists exactly the sanitized shape');
  const { schema_version: v2, event_id: i2, recorded_at: r2, ...savedFields } = saved;
  assert.deepEqual(savedFields, normalized);
});

// Retention helpers: both the file mtime and recorded_at are set so the test does not depend on which
// signal the sweep reads as "last activity".
function seedSession(store, dataDir, session, agesMs, now, { register } = {}) {
  const folder = join(sessionDir(dataDir, session), 'events');
  if (register) store.registerSession({ sessionId: session, worktreeRoot: register, source: 'hook' });
  agesMs.forEach((age, index) => {
    const known = new Set(existsSync(folder) ? readdirSync(folder) : []);
    const when = new Date(now - age);
    store.writeEvent(api(session, index, { timestamp: when.toISOString() }));
    const added = readdirSync(folder).find(name => !known.has(name));
    const path = join(folder, added);
    const body = JSON.parse(readFileSync(path, 'utf8'));
    body.recorded_at = when.toISOString();
    writeFileSync(path, JSON.stringify(body) + '\n');
    utimesSync(path, when, when);
  });
  // Sweep counts the session directory's own mtime as activity; age it to the oldest event.
  const oldest = new Date(now - Math.max(...agesMs));
  utimesSync(sessionDir(dataDir, session), oldest, oldest);
}
const HOUR = 3600 * 1000;
const bytesOf = (dataDir, session) => eventFiles(dataDir, session).reduce((sum, file) => sum + statSync(file).size, 0);

test('[A7][C3] sweep removes unknown sessions by last activity, keeps registered ones and reports counts only', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const [old, stretched, fresh, registered] = [testSession(), testSession(), testSession(), testSession()];
  seedSession(store, sb.audit, old, [26 * HOUR, 25 * HOUR], now);
  seedSession(store, sb.audit, stretched, [40 * HOUR, HOUR], now);
  seedSession(store, sb.audit, fresh, [23 * HOUR], now);
  seedSession(store, sb.audit, registered, [100 * HOUR], now, { register: project.root });
  const oldBytes = bytesOf(sb.audit, old);
  const result = store.sweep({ now });
  assert.equal(result.removed_sessions, 1);
  assert.equal(result.removed_events, 2);
  assert.ok(result.removed_bytes >= oldBytes && result.removed_bytes > 0, JSON.stringify(result));
  assert.equal(store.readSessionEvents(old).length, 0);
  assert.equal(store.readSessionEvents(stretched).length, 2, 'TTL is measured from the last activity, not the first event');
  assert.equal(store.readSessionEvents(fresh).length, 1);
  assert.equal(store.readSessionEvents(registered).length, 1, 'registered sessions are never swept');
  for (const id of [old, stretched, fresh, registered]) assert.ok(!JSON.stringify(result).includes(id), 'sweep records counts only');
  assert.deepEqual(store.sweep({ now }), { removed_sessions: 0, removed_events: 0, removed_bytes: 0 });
});

test('[A7][C3] a session that registers before the sweep keeps its earlier events', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const session = testSession();
  seedSession(store, sb.audit, session, [30 * HOUR], now);
  store.registerSession({ sessionId: session, worktreeRoot: project.root, source: 'bind' });
  assert.equal(store.sweep({ now }).removed_sessions, 0);
  assert.equal(store.readSessionEvents(session).length, 1);
});

test('[A7][C3] event and byte caps delete the oldest unknown sessions first and ignore registered data', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const [u1, u2, u3, registered] = [testSession(), testSession(), testSession(), testSession()];
  seedSession(store, sb.audit, u1, [5 * HOUR, 5 * HOUR, 5 * HOUR, 5 * HOUR], now);
  seedSession(store, sb.audit, u2, [3 * HOUR, 3 * HOUR, 3 * HOUR, 3 * HOUR], now);
  seedSession(store, sb.audit, u3, [HOUR, HOUR, HOUR, HOUR], now);
  seedSession(store, sb.audit, registered, Array.from({ length: 30 }, () => 6 * HOUR), now, { register: project.root });
  const events = store.sweep({ now, maxUnknownEvents: 10 });
  assert.equal(events.removed_sessions, 1, 'registered events do not count toward the unknown cap');
  assert.equal(events.removed_events, 4);
  assert.equal(store.readSessionEvents(u1).length, 0, 'the oldest unknown session goes first');
  assert.equal(store.readSessionEvents(u2).length, 4);
  assert.equal(store.readSessionEvents(u3).length, 4);
  assert.equal(store.readSessionEvents(registered).length, 30);
  const total = bytesOf(sb.audit, u2) + bytesOf(sb.audit, u3);
  const bytes = store.sweep({ now, maxUnknownBytes: total - 1 });
  assert.equal(bytes.removed_sessions, 1);
  assert.equal(store.readSessionEvents(u2).length, 0);
  assert.equal(store.readSessionEvents(u3).length, 4);
  assert.ok(bytes.removed_bytes > 0);
});

test('[A11] store diagnostics expose counts, never session identifiers', t => {
  const sb = sandbox(t);
  const store = create(sb.audit);
  const session = testSession();
  store.writeEvent(api(session, 1));
  const diagnostics = store.diagnostics();
  assert.equal(typeof diagnostics, 'object');
  assert.ok(!JSON.stringify(diagnostics).includes(session));
});

test('[A11][R2] diagnostics count registered sessions and the unknown ones exactly, without requiring registered event counts', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const [known, unknown] = [testSession(), testSession()];
  seedSession(store, sb.audit, known, [HOUR, HOUR, HOUR], now, { register: project.root });
  seedSession(store, sb.audit, unknown, [HOUR, HOUR], now);
  const diagnostics = store.diagnostics();
  assert.equal(diagnostics.registered_sessions, 1);
  assert.equal(diagnostics.unknown_sessions, 1);
  assert.equal(diagnostics.unknown_events, 2);
  assert.ok(diagnostics.unknown_bytes > 0);
  assert.equal(diagnostics.projects, 1);
  assert.equal(diagnostics.registered_events, null, 'registered event counts are not computed unless requested');
  assert.equal(store.diagnostics({ registeredEvents: true }).registered_events, 3, 'an explicit request counts them');
  // A swept store must not depend on those counts either.
  assert.deepEqual(store.sweep({ now: now + 1000 }), { removed_sessions: 0, removed_events: 0, removed_bytes: 0 });
  assert.equal(store.readSessionEvents(known).length, 3);
});

const tombstones = dataDir => {
  const sessions = join(dataDir, 'sessions');
  return existsSync(sessions) ? readdirSync(sessions).filter(name => name.startsWith('.sweep-')) : [];
};

test('[A7][C3][R4] a sweep leaves no tombstone behind and a tombstone is never counted as a session', t => {
  const sb = sandbox(t);
  const store = create(sb.audit);
  const now = Date.now();
  const [expired, fresh] = [testSession(), testSession()];
  seedSession(store, sb.audit, expired, [30 * HOUR], now);
  seedSession(store, sb.audit, fresh, [HOUR], now);
  const result = store.sweep({ now });
  assert.equal(result.removed_sessions, 1);
  assert.deepEqual(tombstones(sb.audit), [], 'the removed session left no .sweep-* directory');
  assert.equal(store.readSessionEvents(fresh).length, 1);
  // Seam: a tombstone is named .sweep-<session directory hash>.<uuid>; a crashed sweep can leave one behind.
  const lost = testSession();
  seedSession(store, sb.audit, lost, [30 * HOUR], now);
  const stale = join(sb.audit, 'sessions', '.sweep-' + sha(lost) + '.' + randomUUID());
  renameSync(sessionDir(sb.audit, lost), stale);
  const diagnostics = store.diagnostics();
  assert.equal(diagnostics.unknown_sessions, 1, 'only the fresh session; the tombstone is not a session');
  assert.equal(diagnostics.registered_sessions, 0);
  assert.equal(store.readSessionEvents(lost).length, 0, 'while it is a tombstone the session has no events');
  const again = store.sweep({ now });
  assert.equal(again.removed_sessions, 0, 'a tombstone is never reported as a removed session');
  assert.equal(store.readSessionEvents(fresh).length, 1);
  for (let sweeps = 0; sweeps < 2 && tombstones(sb.audit).length; sweeps += 1) store.sweep({ now });
  assert.deepEqual(tombstones(sb.audit), [], 'a leftover tombstone without session.json is deleted by a later sweep');
  assert.equal(store.readSessionEvents(lost).length, 0);
});

test('[A7][C3][R4] a leftover tombstone that holds session.json is restored, and merged when the session directory came back', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const [plain, merged] = [testSession(), testSession()];
  for (const session of [plain, merged]) {
    seedSession(store, sb.audit, session, [30 * HOUR, 29 * HOUR], now, { register: project.root });
    renameSync(sessionDir(sb.audit, session), join(sb.audit, 'sessions', '.sweep-' + sha(session) + '.' + randomUUID()));
  }
  assert.equal(store.sessionRecord(plain), null, 'a tombstone is invisible as a session');
  assert.equal(store.diagnostics().registered_sessions, 0);
  // The session's directory reappears (a new event) before the restoring sweep runs.
  store.writeEvent(api(merged, 9));
  assert.equal(store.readSessionEvents(merged).length, 1);
  store.sweep({ now });
  assert.deepEqual(tombstones(sb.audit), [], 'restored tombstones are gone');
  assert.ok(store.sessionRecord(plain), 'the registered session survived the interrupted sweep');
  assert.equal(store.readSessionEvents(plain).length, 2, 'its events came back with it');
  assert.ok(store.sessionRecord(merged));
  assert.equal(store.readSessionEvents(merged).length, 3, 'the restored events are merged with the newer one');
  assert.equal(store.diagnostics().registered_sessions, 2);
});

test('[A7][C3][R4] registering sessions while a sweeper runs never loses a registration', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const ids = Array.from({ length: 40 }, () => testSession());
  for (const id of ids) seedSession(store, sb.audit, id, [30 * HOUR], now);
  const stopFile = join(sb.dir, 'sweeper.stop');
  sb.spawned = true;
  const sweeper = spawn(process.execPath, ['--input-type=module', '-e', [
    "import { existsSync } from 'node:fs';",
    'const [url, dataDir, stopFile] = process.argv.slice(1);',
    'const { openStore } = await import(url);',
    'const store = openStore(dataDir, { create: false });',
    'process.stdout.write("READY\\n");',
    'while (!existsSync(stopFile)) { try { store.sweep(); } catch {} await new Promise(done => setTimeout(done, 1)); }',
  ].join('\n'), storeUrl, sb.audit, stopFile], { cwd: sb.dir, env: cliEnv(sb), windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
  t.after(() => killTree(sweeper));
  const exited = new Promise(accept => sweeper.once('exit', accept));
  await new Promise((accept, reject) => {
    sweeper.stdout.on('data', chunk => { if (/READY/.test(chunk)) accept(); });
    sweeper.once('exit', () => reject(new Error('the sweeper exited early')));
  });
  const registered = [];
  for (const id of ids) {
    const outcome = await attempt(async () => store.registerSession({ sessionId: id, worktreeRoot: project.root, source: 'hook' }));
    if (!outcome.error) registered.push(id);
    await sleep(2);
  }
  writeFileSync(stopFile, 'stop');
  await withTimeout(exited, 30000, 'sweeper exit');
  assert.ok(registered.length >= ids.length / 2, 'most registrations succeed: ' + registered.length);
  for (const id of registered) {
    assert.ok(store.sessionRecord(id), 'a registered session must keep its session record through concurrent sweeps');
  }
});

// ---------------------------------------------------------------------------------------------
// startServer sink/health (collector worker building blocks)
// ---------------------------------------------------------------------------------------------
test('[A11] startServer with a sink delivers sanitized events, needs no root and merges extra health fields', async t => {
  const delivered = [];
  const eventsBefore = existsSync(join(realCheckoutStore, 'events')) ? readdirSync(join(realCheckoutStore, 'events')).length : 0;
  const receiver = await startServer({ port: 0, sink: event => delivered.push(event), health: () => ({ instance_id: 'instance-1', stored_events: 7 }) });
  t.after(() => receiver.close());
  assert.equal(receiver.server.address().address, '127.0.0.1');
  const endpoint = 'http://127.0.0.1:' + receiver.port;
  const health = await (await fetch(endpoint + '/health')).json();
  assert.equal(health.instance_id, 'instance-1');
  assert.equal(health.stored_events, 7);
  assert.ok(health.service && health.schema_version !== undefined, 'the base health fields remain');
  const payload = otlp({
    'user.email': 'secret-marker', 'user.account_uuid': 'secret-marker', 'organization.id': 'secret-marker',
    cost_usd: '2.5', prompt: 'secret-marker', cache_creation_tokens: undefined,
  });
  payload.resourceLogs[0].scopeLogs[0].logRecords.push(payload.resourceLogs[0].scopeLogs[0].logRecords[0]);
  assert.equal(await postLogs(receiver.port, payload), 200);
  assert.equal(delivered.length, 2);
  assert.equal(delivered[0].session_id, 'dayflow-test-otlp');
  assert.equal(delivered[0].input_tokens, 10);
  assert.equal(delivered[0].cache_creation_tokens, null, 'a missing field stays null rather than 0');
  assert.ok(!JSON.stringify(delivered).includes('secret-marker'));
  for (const key of ['user.email', 'user.account_uuid', 'organization.id', 'cost_usd', 'prompt']) assert.ok(!Object.hasOwn(delivered[0], key));
  const eventsAfter = existsSync(join(realCheckoutStore, 'events')) ? readdirSync(join(realCheckoutStore, 'events')).length : 0;
  assert.equal(eventsAfter, eventsBefore, 'with a sink the receiver never touches a checkout store');
});

test('a throwing sink is reported as a server error without stopping the receiver', async t => {
  let calls = 0;
  const receiver = await startServer({ port: 0, sink: () => { calls += 1; throw new Error('disk full'); } });
  t.after(() => receiver.close());
  assert.equal(await postLogs(receiver.port, otlp()), 500);
  assert.equal(calls, 1);
  assert.equal((await fetch('http://127.0.0.1:' + receiver.port + '/health')).status, 200);
  assert.equal(await postLogs(receiver.port, '{'), 400);
});

// ---------------------------------------------------------------------------------------------
// Hook routing (S1, A7, A8, A15, I8): copies of the hook run inside temporary git fixtures
// ---------------------------------------------------------------------------------------------
const legacyOf = root => readEvents(root);
const userOf = (sb, session) => (open(sb.audit)?.readSessionEvents(session) ?? []);
const totalFor = (sb, session, ...roots) => roots.reduce((sum, root) => sum + legacyOf(root).filter(event => event.session_id === session).length, 0) + userOf(sb, session).length;

test('[S1] with no user store the hook writes exactly one legacy event and creates no data directory', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const session = testSession();
  const result = await runHook(sb, project.root, startPayload(session, project.root));
  assert.equal(result.code, 0, result.stderr);
  const legacy = legacyOf(project.root);
  assert.equal(legacy.length, 1);
  assert.equal(legacy[0].session_id, session);
  assert.equal(legacy[0].event, 'SubagentStart');
  assert.equal(legacy[0].agent_id, 'agent-1');
  assert.equal(existsSync(sb.audit), false, 'the hook must not create the data directory');
  assert.equal(existsSync(sb.collector), false);
  assert.deepEqual(readdirSync(sb.local), []);
});

test('[S1] an invalid payload still exits 0 and records nothing anywhere', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  create(sb.audit).registerProject(project.root);
  const result = await runHook(sb, project.root, null, { input: 'this is not json' });
  assert.equal(result.code, 0);
  assert.equal(legacyOf(project.root).length, 0);
  assert.equal(walk(join(sb.audit, 'sessions')).length, 0);
});

test('[A7] an unregistered project keeps using the legacy store even when a user store exists', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  create(sb.audit);
  const session = testSession();
  assert.equal((await runHook(sb, project.root, startPayload(session, project.root))).code, 0);
  assert.equal(legacyOf(project.root).length, 1);
  assert.equal(open(sb.audit).sessionRecord(session), null);
  assert.equal(totalFor(sb, session, project.root), 1);
});

test('[A7][R3] two registered worktrees and one unregistered project at once are attributed to each exact root', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const other = makeProject(sb, 'unregistered', { linked: [] });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const [main, linked, stray] = [testSession(), testSession(), testSession()];
  const wt = project.worktrees['wt-a'];
  const results = await Promise.all([
    runHook(sb, project.root, startPayload(main, project.root)),
    runHook(sb, wt, startPayload(linked, wt)),
    runHook(sb, other.root, startPayload(stray, other.root)),
    runHook(sb, project.root, startPayload(main, project.root, 'agent-2')),
  ]);
  for (const result of results) assert.equal(result.code, 0, result.stderr);
  assert.equal(store.sessionRecord(main).worktree_root, project.root);
  assert.equal(store.sessionRecord(main).source, 'hook');
  assert.equal(store.sessionRecord(linked).worktree_root, wt);
  assert.equal(store.sessionRecord(stray), null);
  assert.equal(store.readSessionEvents(main).length, 2);
  assert.deepEqual(store.readSessionEvents(main).map(event => event.agent_id).sort(), ['agent-1', 'agent-2']);
  assert.equal(store.readSessionEvents(linked).length, 1);
  assert.equal(legacyOf(project.root).length + legacyOf(wt).length, 0, 'registered sessions never also land in the checkout stores');
  assert.equal(legacyOf(other.root).length, 1);
  assert.equal(legacyOf(other.root)[0].session_id, stray);
});

test('[A7][R3] a session already registered to another root is never reassigned; the hook falls back to exactly one legacy event', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const session = testSession();
  store.registerSession({ sessionId: session, worktreeRoot: project.root, source: 'hook' });
  const before = store.sessionRecord(session);
  const wt = project.worktrees['wt-a'];
  const result = await runHook(sb, wt, startPayload(session, wt));
  assert.equal(result.code, 0, result.stderr);
  assert.deepEqual(store.sessionRecord(session), before);
  assert.equal(store.readSessionEvents(session).length, 0);
  assert.equal(legacyOf(wt).length, 1);
  assert.equal(totalFor(sb, session, project.root, wt), 1);
});

test('[A8] routing does not depend on the branch: a detached HEAD in a linked worktree is attributed normally', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const wt = project.worktrees['wt-a'];
  git(sb, wt, 'checkout', '--detach');
  const session = testSession();
  assert.equal((await runHook(sb, wt, startPayload(session, wt))).code, 0);
  assert.equal(store.sessionRecord(session).worktree_root, wt);
  assert.equal(store.readSessionEvents(session).length, 1);
  assert.equal(legacyOf(wt).length, 0);
});

test('[A15][M6] a layout mismatch or a missing layout file makes the hook fall back to legacy and exit 0', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  create(sb.audit).registerProject(project.root);
  writeFileSync(join(sb.audit, 'layout.json'), JSON.stringify({ layout_version: 99 }));
  const mismatched = testSession();
  const first = await runHook(sb, project.root, startPayload(mismatched, project.root));
  assert.equal(first.code, 0);
  assert.equal(legacyOf(project.root).filter(event => event.session_id === mismatched).length, 1);
  rmSync(join(sb.audit, 'layout.json'));
  const unmarked = testSession();
  assert.equal((await runHook(sb, project.root, startPayload(unmarked, project.root))).code, 0);
  assert.equal(legacyOf(project.root).filter(event => event.session_id === unmarked).length, 1);
  assert.equal(walk(join(sb.audit, 'sessions')).length, 0, 'nothing was written under the foreign layout');
});

test('[S1] a failing, broken or absent store module falls back to exactly one legacy event', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { oldWorktree: true });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const absent = testSession();
  assert.equal((await runHook(sb, project.worktrees.old, startPayload(absent, project.worktrees.old))).code, 0);
  assert.equal(legacyOf(project.worktrees.old).length, 1, 'an older worktree without audit-store.mjs keeps the legacy behaviour');
  const wt = project.worktrees['wt-a'];
  for (const [label, body] of [['throwing', 'throw new Error("forced import failure");\n'], ['syntax', 'export const = ;\n']]) {
    writeFileSync(join(wt, 'tools/workflow/audit-store.mjs'), body);
    const session = testSession();
    const result = await runHook(sb, wt, startPayload(session, wt));
    assert.equal(result.code, 0, label);
    assert.equal(legacyOf(wt).filter(event => event.session_id === session).length, 1, label);
    assert.equal(store.readSessionEvents(session).length, 0, label);
    assert.equal(totalFor(sb, session, wt), 1, label);
  }
});

test('[S1][R3] bind registers the session root after validating it, and refuses a different root before writing anything', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const wt = project.worktrees['wt-a'];
  const store = create(sb.audit);
  store.registerProject(project.root);
  const session = testSession();
  const bound = runAudit(sb, project.root, ['bind', taskPath, '--session', session]);
  assert.equal(bound.status, 0, bound.stderr);
  assert.equal(readBindings(project.root).filter(binding => binding.session_id === session).length, 1);
  assert.equal(store.sessionRecord(session).source, 'bind');
  assert.equal(store.sessionRecord(session).worktree_root, project.root);
  const conflicted = testSession();
  store.registerSession({ sessionId: conflicted, worktreeRoot: wt, source: 'hook' });
  const refused = runAudit(sb, project.root, ['bind', taskPath, '--session', conflicted]);
  assert.notEqual(refused.status, 0);
  assert.equal(readBindings(project.root).filter(binding => binding.session_id === conflicted).length, 0, 'no binding is written for a foreign-root session');
  assert.equal(store.sessionRecord(conflicted).worktree_root, wt);
  const hooked = testSession();
  store.registerSession({ sessionId: hooked, worktreeRoot: project.root, source: 'hook' });
  assert.equal(runAudit(sb, project.root, ['bind', taskPath, '--session', hooked]).status, 0);
  assert.equal(store.sessionRecord(hooked).source, 'hook', 'the earlier hook registration is retained');
});

test('[S1] bind without a user store, or in an unregistered repository, behaves as before and registers nothing', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const session = testSession();
  const without = runAudit(sb, project.root, ['bind', taskPath, '--session', session]);
  assert.equal(without.status, 0, without.stderr);
  assert.equal(readBindings(project.root).length, 1);
  assert.equal(existsSync(sb.audit), false, 'bind must not create the data directory');
  const store = create(sb.audit);
  const other = testSession();
  assert.equal(runAudit(sb, project.root, ['bind', taskPath, '--session', other]).status, 0);
  assert.equal(store.sessionRecord(other), null, 'an unregistered repository is not registered by bind');
});

test('[S1][R10] bind keeps a persisted binding and exits 0 with a warning when the later registration fails for a non-conflict reason', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  create(sb.audit).registerProject(project.root);
  // The spawned bind uses the fixture's own copy of audit-store.mjs; make only its registerSession fail.
  const copy = join(project.root, 'tools', 'workflow', 'audit-store.mjs');
  const text = readFileSync(copy, 'utf8');
  const broken = text.replace(/registerSession,(\s*)sessionRecord/, "registerSession: () => { throw Object.assign(new Error('simulated disk failure'), { code: 'EIO' }); },$1sessionRecord");
  assert.notEqual(broken, text, 'the fixture copy must be patched: the store module no longer exports registerSession next to sessionRecord');
  writeFileSync(copy, broken);
  const session = testSession();
  const bound = runAudit(sb, project.root, ['bind', taskPath, '--session', session]);
  assert.equal(bound.status, 0, 'a persisted binding is not reported as a failure: ' + bound.stderr);
  assert.equal(readBindings(project.root).filter(binding => binding.session_id === session).length, 1, 'the binding was written');
  assert.equal(JSON.parse(bound.stdout.trim().split('\n').pop()).session_id, session, 'the binding is still printed');
  assert.match(bound.stderr, /Kordrun audit/, 'a warning is printed');
  assert.match(bound.stderr, /regist/i, 'the warning says the session registration failed');
  assert.doesNotMatch(bound.stderr, /\n\s+at .*\.mjs:\d+/, 'no stack trace');
  assert.equal(open(sb.audit).sessionRecord(session), null, 'nothing was registered');
});

test('[S1][R10] bind with an unreadable user store binds in the checkout only, warns and exits 0', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  create(sb.audit).registerProject(project.root);
  writeFileSync(join(sb.audit, 'layout.json'), JSON.stringify({ layout_version: 99 }));
  const session = testSession();
  const bound = runAudit(sb, project.root, ['bind', taskPath, '--session', session]);
  assert.equal(bound.status, 0, bound.stderr);
  assert.equal(readBindings(project.root).filter(binding => binding.session_id === session).length, 1);
  assert.match(bound.stderr, /Kordrun audit/, 'a warning is printed');
  assert.doesNotMatch(bound.stderr, /\n\s+at .*\.mjs:\d+/, 'no stack trace');
  assert.equal(readFileSync(join(sb.audit, 'layout.json'), 'utf8'), JSON.stringify({ layout_version: 99 }), 'the store was not touched');
});

// ---------------------------------------------------------------------------------------------
// Export across the legacy and user stores (A9)
// ---------------------------------------------------------------------------------------------
function exportFixture(t) {
  const sb = sandbox(t);
  const project = makeProject(sb, 'checkout');
  const store = create(sb.audit);
  store.registerProject(project.root);
  return { sb, project, root: project.root, store, dataDir: sb.audit };
}
const bindAndRegister = (f, session, worktreeRoot = f.root) => {
  bindTask(f.root, taskPath, session);
  f.store.registerSession({ sessionId: session, worktreeRoot, source: 'bind' });
};
const agentRows = report => report.agents.map(row => ({
  session_id: row.session_id, agent_id: row.agent_id, scope: row.scope, api_request_count: row.api_request_count,
  total_tokens: row.total_tokens, tokens: row.tokens,
})).sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));
const metricsOf = root => Object.fromEntries(['agents.json', 'agents.csv', 'summary.md'].map(name => [name, readFileSync(join(root, taskPath, 'metrics', name), 'utf8')]));

test('[A9][C4] a combined legacy plus user-store export equals a single-store export of the same events', t => {
  const split = exportFixture(t);
  const single = exportFixture(t);
  const session = testSession();
  bindAndRegister(split, session);
  bindTask(single.root, taskPath, session);
  const events = [api(session, 1), api(session, 2, { input_tokens: 7 }), api(session, 3, { agent_id: 'agent-2' }), api(session, 4, { output_tokens: 0 })];
  writeEvent(split.root, events[0]);
  writeEvent(split.root, events[1]);
  split.store.writeEvent(events[2]);
  split.store.writeEvent(events[3]);
  for (const event of events) writeEvent(single.root, event);
  const combined = exportReport(split.root, taskPath, { now: at(100), dataDir: split.dataDir });
  const reference = exportReport(single.root, taskPath, { now: at(100) });
  assert.equal(combined.report.summary.api_request_count, 4);
  assert.deepEqual(combined.report.summary, reference.report.summary);
  assert.deepEqual(agentRows(combined.report), agentRows(reference.report));
  const sources = collectSources(split.root, { dataDir: split.dataDir });
  assert.equal(sources.events.filter(event => event.session_id === session).length, 4);
  assert.equal(sources.bindings.length, 1);
});

test('[A9] the same request recorded in both stores is counted once', t => {
  const f = exportFixture(t);
  const session = testSession();
  bindAndRegister(f, session);
  writeEvent(f.root, api(session, 1));
  f.store.writeEvent(api(session, 1));
  const { report } = exportReport(f.root, taskPath, { now: at(50), dataDir: f.dataDir });
  assert.equal(report.summary.api_request_count, 1);
  assert.equal(report.summary.duplicate_requests_discarded, 1);
  assert.equal(report.summary.total_tokens, 15);
});

test('[A9] without a dataDir the export is legacy-only, exactly as before', t => {
  const f = exportFixture(t);
  const session = testSession();
  bindAndRegister(f, session);
  writeEvent(f.root, api(session, 1));
  f.store.writeEvent(api(session, 2));
  const { report } = exportReport(f.root, taskPath, { now: at(50) });
  assert.equal(report.summary.api_request_count, 1);
});

test('[A9][A7] unbound, unregistered and foreign-root user-store sessions never leak into a task export', t => {
  const f = exportFixture(t);
  const project = f.project;
  const [mine, unbound, unregistered, foreign] = [testSession(), testSession(), testSession(), testSession()];
  bindAndRegister(f, mine);
  f.store.registerSession({ sessionId: unbound, worktreeRoot: f.root, source: 'hook' });
  bindTask(f.root, taskPath, unregistered);
  bindTask(f.root, taskPath, foreign);
  f.store.registerSession({ sessionId: foreign, worktreeRoot: project.worktrees['wt-a'], source: 'hook' });
  f.store.writeEvent(api(mine, 1));
  f.store.writeEvent(api(unbound, 2, { input_tokens: 1000 }));
  f.store.writeEvent(api(unregistered, 3, { input_tokens: 2000 }));
  f.store.writeEvent(api(foreign, 4, { input_tokens: 4000 }));
  writeEvent(f.root, api(unregistered, 5, { input_tokens: 1 }));
  const sources = collectSources(f.root, { dataDir: f.dataDir });
  const seen = new Set(sources.events.map(event => event.session_id));
  assert.ok(seen.has(mine));
  assert.ok(!seen.has(unbound) && !seen.has(foreign), 'only bound sessions with this checkout as their root are read');
  assert.equal(sources.events.filter(event => event.session_id === unregistered).length, 1, 'an unregistered bound session contributes legacy events only');
  assert.match(JSON.stringify(sources.excluded), /foreign/i);
  const { report } = exportReport(f.root, taskPath, { now: at(60), dataDir: f.dataDir });
  assert.equal(report.summary.api_request_count, 2);
  assert.equal(report.summary.tokens.input_tokens, 11);
  assert.match(JSON.stringify(report.coverage), /foreign_root_sessions/);
});

test('[A9] --all includes user-store events of bound sessions and the saved export is unchanged', t => {
  const f = exportFixture(t);
  const session = testSession();
  bindAndRegister(f, session);
  const unbound = testSession();
  f.store.registerSession({ sessionId: unbound, worktreeRoot: f.root, source: 'hook' });
  writeEvent(f.root, api(session, 1));
  f.store.writeEvent(api(session, 2));
  f.store.writeEvent(api(unbound, 3, { input_tokens: 999 }));
  const all = exportReport(f.root, undefined, { all: true, now: at(50), dataDir: f.dataDir });
  assert.equal(all.output, join(f.root, '.kordrun/agent-audit/reports'));
  assert.equal(all.report.summary.api_request_count, 2);
  assert.equal(all.report.summary.tokens.input_tokens, 20);
  assert.throws(() => exportReport(f.root, taskPath, { all: true, dataDir: f.dataDir }), /not both/);
  const task = exportReport(f.root, taskPath, { now: at(60), dataDir: f.dataDir });
  const saved = exportSaved(f.root, { now: at(70) });
  assert.equal(saved.report.scope.mode, 'saved_snapshots');
  assert.equal(saved.report.summary.api_request_count, task.report.summary.api_request_count);
  assert.equal(saved.report.summary.total_tokens, task.report.summary.total_tokens);
});

test('[A9] snapshot refresh does not double count and a lost user-store event still refuses the refresh', t => {
  const f = exportFixture(t);
  const session = testSession();
  bindAndRegister(f, session);
  f.store.writeEvent(api(session, 1));
  f.store.writeEvent(api(session, 2, { input_tokens: 7 }));
  const first = exportReport(f.root, taskPath, { now: at(10), dataDir: f.dataDir });
  const again = exportReport(f.root, taskPath, { now: at(20), dataDir: f.dataDir });
  assert.equal(again.report.summary.api_request_count, first.report.summary.api_request_count);
  assert.equal(again.report.summary.tokens.input_tokens, 17);
  const before = metricsOf(f.root);
  const lost = f.store.readSessionEvents(session)[0];
  rmSync(join(sessionDir(f.dataDir, session), 'events', lost.event_id + '.json'));
  assert.throws(() => exportReport(f.root, taskPath, { now: at(30), dataDir: f.dataDir }));
  assert.deepEqual(metricsOf(f.root), before, 'a refused refresh leaves the saved snapshot untouched');
});

// ---------------------------------------------------------------------------------------------
// Telemetry settings (A6, A10, I3, M4)
// ---------------------------------------------------------------------------------------------
function settingsFixture(t, original) {
  const sb = sandbox(t);
  const settingsPath = join(sb.home, '.claude', 'settings.json');
  const recordPath = join(sb.audit, 'collector', 'telemetry-setup.json');
  mkdirSync(dirname(settingsPath), { recursive: true });
  mkdirSync(dirname(recordPath), { recursive: true });
  if (original !== undefined) writeFileSync(settingsPath, typeof original === 'string' ? original : JSON.stringify(original, null, 2) + '\n');
  return {
    sb, settingsPath, recordPath,
    raw: () => readFileSync(settingsPath, 'utf8'),
    read: () => JSON.parse(readFileSync(settingsPath, 'utf8')),
    record: () => JSON.parse(readFileSync(recordPath, 'utf8')),
    options: (extra = {}) => ({ port: SETTINGS_PORT, recordPath, environment: {}, managedPath: undefined, ...extra }),
  };
}
const original = () => ({
  model: 'opus', permissions: { allow: ['Bash(git status)'] },
  env: { ZZ_UNRELATED: '1', ANTHROPIC_AUTH_TOKEN: 'secret-marker' }, theme: 'dark',
});

test('the managed key set covers everything telemetryEnv writes', () => {
  for (const key of Object.keys(telemetryEnv(SETTINGS_PORT))) assert.ok(MANAGED_KEYS.includes(key), key);
});

test('[A10][I3] setup merges only its keys in place, keeps unrelated keys and order, and records no secrets or settings copy', async t => {
  const f = settingsFixture(t, original());
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options()));
  assert.equal(outcome.error, undefined, String(outcome.error));
  const settings = f.read();
  assert.deepEqual(Object.keys(settings), ['model', 'permissions', 'env', 'theme']);
  assert.deepEqual(settings.permissions, original().permissions);
  assert.deepEqual(Object.keys(settings.env).slice(0, 2), ['ZZ_UNRELATED', 'ANTHROPIC_AUTH_TOKEN']);
  assert.equal(settings.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  const expected = telemetryEnv(SETTINGS_PORT);
  for (const key of MANAGED_KEYS) assert.equal(settings.env[key], expected[key], key);
  const record = f.record();
  assert.equal(record.schema, 1);
  assert.equal(record.port, SETTINGS_PORT);
  assert.ok(sameRoot(record.settings_path, f.settingsPath));
  for (const key of MANAGED_KEYS) assert.deepEqual(record.keys[key], { before: 'absent', written: expected[key] }, key);
  for (const file of walk(f.sb.dir).filter(path => !path.endsWith('.gitconfig') && path !== f.settingsPath)) {
    assert.ok(!readFileSync(file, 'utf8').includes('secret-marker'), 'secret copied to ' + file);
  }
  assert.deepEqual(readdirSync(dirname(f.recordPath)), [basename(f.recordPath)], 'the data directory holds no settings backup');
  assert.deepEqual(readdirSync(dirname(f.settingsPath)), ['settings.json'], 'no temporary file is left behind');
});

test('[A10] running setup again is a no-op, and a new port updates only values setup wrote', async t => {
  const f = settingsFixture(t, original());
  await applySetup(f.settingsPath, f.options());
  const settingsBytes = f.raw();
  const recordBytes = readFileSync(f.recordPath, 'utf8');
  await applySetup(f.settingsPath, f.options());
  assert.equal(f.raw(), settingsBytes);
  assert.equal(readFileSync(f.recordPath, 'utf8'), recordBytes);
  await applySetup(f.settingsPath, f.options({ port: SETTINGS_PORT + 1 }));
  const settings = f.read();
  assert.equal(settings.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, 'http://127.0.0.1:' + (SETTINGS_PORT + 1) + '/v1/logs');
  assert.equal(settings.env.ZZ_UNRELATED, '1');
  assert.equal(f.record().port, SETTINGS_PORT + 1);
  assert.equal(f.record().keys.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT.written, settings.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT);
  assert.equal(f.record().keys.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT.before, 'absent');
});

// X1 fault injection: make the NEXT rename whose destination is `targetPath` fail with EPERM, once. Other renames
// (the key record's, temporary files') are untouched. claude-settings.mjs imports renameSync as a named binding of
// node:fs, so the patch is applied to the CommonJS object and re-synced into the ESM named exports; it works the same
// on Windows and Linux and is always undone (t.after, plus the returned restore for early cleanup).
// `skip` lets that many renames to the target succeed first (e.g. 1 = fail the second write of the record).
function failNextRenameTo(t, targetPath, { skip = 0 } = {}) {
  const real = fs.renameSync;
  const state = { armed: true, failures: 0, seen: 0 };
  fs.renameSync = function patchedRename(from, to, ...rest) {
    if (state.armed && pathKey(String(to)) === pathKey(targetPath) && state.seen++ >= skip) {
      state.armed = false;
      state.failures += 1;
      throw Object.assign(new Error("EPERM: operation not permitted, rename '" + from + "' -> '" + to + "'"), {
        code: 'EPERM', errno: -4048, syscall: 'rename', path: String(from), dest: String(to),
      });
    }
    return real.call(this, from, to, ...rest);
  };
  syncBuiltinESMExports();
  const restore = () => { fs.renameSync = real; syncBuiltinESMExports(); };
  t.after(restore);
  return { state, restore };
}

const leftoversIn = dir => readdirSync(dir).filter(name => name.endsWith('.tmp'));
const PORT_A = SETTINGS_PORT, PORT_B = SETTINGS_PORT + 1;

// The failed call below is also the "crash between the record rename and the settings rename" case: the injection
// fails the settings rename, which on the current implementation happens after the record was already replaced.
// (A fix may order the writes differently; the assertions only describe behaviour, never the order of the writes.)
async function configureThenFailUpdate(t, f) {
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_A }))).applied, true);
  const before = f.raw();
  const injection = failNextRenameTo(t, f.settingsPath);
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options({ port: PORT_B })));
  injection.restore();
  assert.equal(injection.state.failures, 1, 'the injected EPERM fired on the settings rename');
  assert.equal(outcome.error?.code, 'EPERM', 'the failure is surfaced, not swallowed: ' + JSON.stringify(outcome.result ?? outcome.error?.message));
  assert.equal(f.raw(), before, 'a failed replacement leaves the settings bytes unchanged (still the first port)');
  assert.equal(JSON.parse(before).env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, 'http://127.0.0.1:' + PORT_A + '/v1/logs');
  assert.deepEqual(leftoversIn(dirname(f.settingsPath)), [], 'no temporary file left next to the settings');
  assert.deepEqual(leftoversIn(dirname(f.recordPath)), [], 'no temporary file left next to the record');
  return before;
}

test('[A10][X1] after an EPERM on the settings replacement (also the crash-after-record-write state) a retry of the update succeeds and revert restores the original', async t => {
  const f = settingsFixture(t, original());
  await configureThenFailUpdate(t, f);
  const retry = await applySetup(f.settingsPath, f.options({ port: PORT_B }));
  assert.equal(retry.applied, true, 'the retry is not blocked by a conflict: ' + JSON.stringify(retry.conflicts));
  assert.deepEqual(retry.conflicts, []);
  const configured = f.read();
  for (const key of MANAGED_KEYS) assert.equal(configured.env[key], telemetryEnv(PORT_B)[key], key);
  assert.equal(configured.env.ZZ_UNRELATED, '1');
  assert.equal(configured.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker', 'unrelated values are preserved exactly');
  assert.deepEqual(Object.keys(configured).slice(0, Object.keys(original()).length), Object.keys(original()), 'top-level key order is preserved');
  assert.deepEqual(Object.keys(configured.env).slice(0, 2), Object.keys(original().env), 'unrelated env keys keep their order');
  assert.equal(configured.theme, 'dark');
  assert.equal(telemetryStatus(f.settingsPath, { port: PORT_B, recordPath: f.recordPath, environment: {} }).configured, true);
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, [], 'every setup-owned value is recognised as setup\'s own');
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort(), 'all managed keys are removed');
  assert.deepEqual(f.read(), original(), 'the original settings are restored exactly');
  assert.equal(existsSync(f.recordPath), false, 'the record is gone after a complete revert');
});

test('[A10][X1] reverting right after a failed settings replacement removes the values that are in the file and keeps unrelated settings', async t => {
  const f = settingsFixture(t, original());
  await configureThenFailUpdate(t, f);
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, [], 'the first port\'s values still in the file are not reported as drift');
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort(), 'all managed keys are removed');
  const after = f.read();
  assert.deepEqual(after, original(), 'only setup-owned values were removed; everything else is as it was');
  assert.equal(after.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  for (const key of MANAGED_KEYS) assert.ok(!Object.hasOwn(after.env, key), key + ' was removed');
  assert.equal(existsSync(f.recordPath), false, 'nothing is left recorded');
  assert.equal(applyRevert(f.settingsPath, { recordPath: f.recordPath }).removed.length, 0, 'a second revert is a no-op');
});

test('[A10][X1] a successful update of the port keeps working: 51234 to 51235 to 51236, then revert restores the original', async t => {
  const f = settingsFixture(t, original());
  for (const port of [PORT_A, PORT_B, PORT_B + 1]) {
    const result = await applySetup(f.settingsPath, f.options({ port }));
    assert.equal(result.applied, true, 'port ' + port + ': ' + JSON.stringify(result.conflicts));
    assert.deepEqual(result.conflicts, []);
    for (const key of MANAGED_KEYS) assert.equal(f.read().env[key], telemetryEnv(port)[key], port + ' ' + key);
    assert.equal(f.read().env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
    assert.deepEqual(leftoversIn(dirname(f.settingsPath)), []);
  }
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, []);
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort());
  assert.deepEqual(f.read(), original());
  assert.equal(existsSync(f.recordPath), false);
});

test('[A10][X1] status reports a pending record after a failed settings replacement, and not once the retry has finished', async t => {
  const f = settingsFixture(t, original());
  const status = () => telemetryStatus(f.settingsPath, { port: PORT_B, recordPath: f.recordPath, environment: {} });
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_A }))).applied, true);
  assert.equal(telemetryStatus(f.settingsPath, { port: PORT_A, recordPath: f.recordPath, environment: {} }).record_pending, false, 'a plain setup leaves a clean record');
  await configureThenFailUpdate(t, f);
  const pending = status();
  assert.equal(pending.record_pending, true);
  assert.ok(pending.warnings.some(warning => /did not complete/i.test(warning)), JSON.stringify(pending.warnings));
  assert.equal(pending.configured, false, 'the file still holds the first port, so the new port is not configured');
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_B }))).applied, true);
  const done = status();
  assert.equal(done.record_pending, false);
  assert.equal(done.configured, true);
  assert.ok(!done.warnings.some(warning => /did not complete/i.test(warning)));
});

test('[A10][X1] an interruption after the settings replacement (record not finalized) is reported, rerunning setup finalizes it, and revert restores the original', async t => {
  const f = settingsFixture(t, original());
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_A }))).applied, true);
  // The update writes the record twice (before and after the settings rename); fail the second write.
  const injection = failNextRenameTo(t, f.recordPath, { skip: 1 });
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options({ port: PORT_B })));
  injection.restore();
  assert.equal(injection.state.failures, 1, 'the injected EPERM fired on the final record write');
  assert.deepEqual(leftoversIn(dirname(f.recordPath)), [], 'O3: the failed record write leaves no temporary file next to the record');
  assert.deepEqual(leftoversIn(dirname(f.settingsPath)), [], 'O3: and none next to the settings');
  assert.equal(outcome.error?.code, 'RECORD_NOT_FINALIZED', String(outcome.error?.message ?? JSON.stringify(outcome.result)));
  assert.doesNotMatch(outcome.error.message, /nothing was changed/i, 'the settings WERE changed, and the message must not claim otherwise');
  assert.match(outcome.error.message, /rerun/i, 'the message tells the user what to do');
  for (const key of MANAGED_KEYS) assert.equal(f.read().env[key], telemetryEnv(PORT_B)[key], 'the settings hold the new values: ' + key);
  assert.equal(f.read().env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  const status = () => telemetryStatus(f.settingsPath, { port: PORT_B, recordPath: f.recordPath, environment: {} });
  const pending = status();
  assert.equal(pending.record_pending, true);
  assert.ok(pending.warnings.some(warning => /did not complete/i.test(warning)), JSON.stringify(pending.warnings));
  assert.equal(pending.configured, true, 'the new port is in effect');
  // Rerunning setup finalizes the record without touching the settings content.
  const settingsBefore = f.raw();
  const rerun = await applySetup(f.settingsPath, f.options({ port: PORT_B }));
  assert.equal(rerun.applied, true, JSON.stringify(rerun.conflicts));
  assert.equal(f.raw(), settingsBefore, 'the settings bytes are unchanged by the finalizing rerun');
  const done = status();
  assert.equal(done.record_pending, false);
  assert.equal(done.configured, true);
  assert.ok(!done.warnings.some(warning => /did not complete/i.test(warning)));
  // A further rerun writes nothing at all.
  const recordBytes = readFileSync(f.recordPath, 'utf8');
  const again = await applySetup(f.settingsPath, f.options({ port: PORT_B }));
  assert.equal(again.applied, true);
  assert.equal(again.changed, false);
  assert.equal(readFileSync(f.recordPath, 'utf8'), recordBytes, 'the record is not rewritten');
  assert.equal(f.raw(), settingsBefore, 'the settings are not rewritten');
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, []);
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort());
  assert.deepEqual(f.read(), original());
  assert.equal(existsSync(f.recordPath), false);
});

test('[A10][X1] reverting while the record is still not finalized removes the new values and restores the original', async t => {
  const f = settingsFixture(t, original());
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_A }))).applied, true);
  const injection = failNextRenameTo(t, f.recordPath, { skip: 1 });
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options({ port: PORT_B })));
  injection.restore();
  assert.equal(outcome.error?.code, 'RECORD_NOT_FINALIZED');
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, []);
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort());
  assert.deepEqual(f.read(), original());
  assert.equal(existsSync(f.recordPath), false);
});

async function failUpdateTo(t, f, port) {
  const before = f.raw();
  const injection = failNextRenameTo(t, f.settingsPath);
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options({ port })));
  injection.restore();
  assert.equal(injection.state.failures, 1, 'the injected EPERM fired on the settings rename (port ' + port + ')');
  assert.equal(outcome.error?.code, 'EPERM', 'the failure is surfaced (port ' + port + '): ' + JSON.stringify(outcome.result ?? outcome.error?.message));
  assert.equal(f.raw(), before, 'a failed replacement leaves the settings bytes unchanged (port ' + port + ')');
  assert.deepEqual(leftoversIn(dirname(f.settingsPath)), [], 'no temporary file next to the settings');
  assert.deepEqual(leftoversIn(dirname(f.recordPath)), [], 'no temporary file next to the record');
}

test('[A10][X1][O1] a drifted key after a failed update is kept and reported, and the leftover record no longer claims a pending update', async t => {
  const f = settingsFixture(t, original());
  await configureThenFailUpdate(t, f); // 51234 configured, 51235 failed: the record is pending
  const driftKey = 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT'; // a key whose value carries the port, so it is the one with a previous value
  const edited = f.read();
  edited.env[driftKey] = 'http://foreign.invalid/v1/logs';
  writeFileSync(f.settingsPath, JSON.stringify(edited, null, 2) + '\n');
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, [driftKey], 'the key the user changed is reported');
  assert.deepEqual([...reverted.removed].sort(), MANAGED_KEYS.filter(key => key !== driftKey).sort(), 'every other setup-owned key is removed');
  const after = f.read();
  assert.equal(after.env[driftKey], 'http://foreign.invalid/v1/logs', 'the user\'s value is kept');
  assert.equal(after.env.ZZ_UNRELATED, '1');
  assert.equal(after.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  assert.equal(after.theme, 'dark');
  for (const key of MANAGED_KEYS.filter(key => key !== driftKey)) assert.ok(!Object.hasOwn(after.env, key), key + ' was removed');
  const record = f.record();
  assert.deepEqual(Object.keys(record.keys), [driftKey], 'only the drifted key stays recorded, so a later revert can retry');
  assert.ok(!('previous' in record.keys[driftKey]), 'the remaining entry carries no previous values');
  const status = telemetryStatus(f.settingsPath, { port: PORT_B, recordPath: f.recordPath, environment: {} });
  assert.equal(status.record_pending, false, 'a record that only tracks a drifted key is not a pending update');
  assert.ok(!status.warnings.some(warning => /did not complete/i.test(warning)), JSON.stringify(status.warnings));
});

test('[A10][X1][O4] repeated failures to different ports: the retry of the last port succeeds and revert restores the original', async t => {
  const f = settingsFixture(t, original());
  const [first, second, third] = [PORT_A, PORT_B, PORT_B + 1];
  assert.equal((await applySetup(f.settingsPath, f.options({ port: first }))).applied, true);
  await failUpdateTo(t, f, second);
  await failUpdateTo(t, f, third);
  for (const key of MANAGED_KEYS) assert.equal(f.read().env[key], telemetryEnv(first)[key], 'the file still holds the first port: ' + key);
  const retry = await applySetup(f.settingsPath, f.options({ port: third }));
  assert.equal(retry.applied, true, 'the retry is not blocked by a conflict: ' + JSON.stringify(retry.conflicts));
  assert.deepEqual(retry.conflicts, []);
  const configured = f.read();
  for (const key of MANAGED_KEYS) assert.equal(configured.env[key], telemetryEnv(third)[key], key);
  assert.equal(configured.env.ZZ_UNRELATED, '1');
  assert.equal(configured.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  assert.deepEqual(Object.keys(configured).slice(0, Object.keys(original()).length), Object.keys(original()), 'top-level key order is preserved');
  const status = telemetryStatus(f.settingsPath, { port: third, recordPath: f.recordPath, environment: {} });
  assert.equal(status.record_pending, false);
  assert.equal(status.configured, true);
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, []);
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort());
  assert.deepEqual(f.read(), original());
  assert.equal(existsSync(f.recordPath), false);
});

test('[A10][X1][O4] after two failed updates to different ports, revert removes the first port\'s values with no drift and keeps unrelated settings', async t => {
  const f = settingsFixture(t, original());
  assert.equal((await applySetup(f.settingsPath, f.options({ port: PORT_A }))).applied, true);
  await failUpdateTo(t, f, PORT_B);
  await failUpdateTo(t, f, PORT_B + 1);
  const status = telemetryStatus(f.settingsPath, { port: PORT_B + 1, recordPath: f.recordPath, environment: {} });
  assert.equal(status.record_pending, true, 'the update did not complete');
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(reverted.drifted, [], 'the first port\'s values are still recognised as setup\'s own');
  assert.deepEqual([...reverted.removed].sort(), [...MANAGED_KEYS].sort());
  const after = f.read();
  assert.deepEqual(after, original(), 'only setup-owned values were removed');
  assert.equal(after.env.ANTHROPIC_AUTH_TOKEN, 'secret-marker');
  assert.equal(existsSync(f.recordPath), false, 'nothing is left recorded');
  assert.equal(applyRevert(f.settingsPath, { recordPath: f.recordPath }).removed.length, 0, 'a second revert is a no-op');
});

test('[A10][F2] setup refuses conflicting settings without printing their values and leaves the file untouched', async t => {
  const cases = [
    ['a different OTLP endpoint', { env: { OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://secret-marker.invalid/v1/logs' } }, 'OTEL_EXPORTER_OTLP_LOGS_ENDPOINT'],
    ['an OTLP header secret', { env: { OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=secret-marker' } }, 'OTEL_EXPORTER_OTLP_HEADERS'],
    ['a different exporter', { env: { OTEL_LOGS_EXPORTER: 'console' } }, 'OTEL_LOGS_EXPORTER'],
    ['a disabled telemetry switch', { env: { CLAUDE_CODE_ENABLE_TELEMETRY: '0' } }, 'CLAUDE_CODE_ENABLE_TELEMETRY'],
    ['a headers helper', { otelHeadersHelper: 'secret-marker-helper' }, 'otelHeadersHelper'],
  ];
  for (const [label, settings, key] of cases) {
    const f = settingsFixture(t, settings);
    const before = f.raw();
    const outcome = await attempt(() => applySetup(f.settingsPath, f.options()));
    const refused = outcome.error !== undefined || size(outcome.result?.conflicts) > 0;
    assert.ok(refused, label + ' must be refused');
    const text = everything(outcome.error ?? outcome.result);
    assert.ok(text.includes(key), label + ': the conflicting key name is reported');
    assert.ok(!text.includes('secret-marker'), label + ': values are never printed');
    assert.equal(f.raw(), before, label + ': the file is untouched');
    assert.equal(existsSync(f.recordPath), false, label + ': no record is written');
  }
});

test('[A10] invalid JSON is refused and the file is not modified', async t => {
  const f = settingsFixture(t, '{ "env": { broken');
  const before = f.raw();
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options()));
  assert.ok(outcome.error !== undefined || size(outcome.result?.conflicts) > 0);
  assert.equal(f.raw(), before);
  assert.equal(existsSync(f.recordPath), false);
});

test('[A10][R6] setup with a missing settings directory throws SETTINGS_DIR_MISSING and writes nothing', async t => {
  const f = settingsFixture(t, { theme: 'dark' });
  const missing = join(f.sb.home, 'never-started-claude', 'settings.json');
  const outcome = await attempt(() => applySetup(missing, f.options()));
  assert.equal(outcome.error?.code, 'SETTINGS_DIR_MISSING', String(outcome.error?.message));
  assert.match(outcome.error.message, /--settings/);
  assert.match(outcome.error.message, /start claude once/i);
  assert.ok(outcome.error.message.includes('never-started-claude'), 'the message names the missing folder');
  assert.equal(existsSync(dirname(missing)), false, 'the directory was not created');
  assert.equal(existsSync(missing), false);
  assert.equal(existsSync(f.recordPath), false, 'no key record was written');
});

test('[A10][R7] a record that names another settings file blocks setup (RECORD_MISMATCH) until it is reverted', async t => {
  const f = settingsFixture(t, original());
  const other = join(f.sb.home, 'other-claude', 'settings.json');
  mkdirSync(dirname(other), { recursive: true });
  writeFileSync(other, JSON.stringify({ theme: 'light', env: { ZZ_OTHER: '1' } }, null, 2) + '\n');
  assert.equal((await applySetup(f.settingsPath, f.options())).applied, true);
  const recordBefore = readFileSync(f.recordPath, 'utf8');
  const firstFile = f.raw();
  const otherBefore = readFileSync(other, 'utf8');
  const outcome = await attempt(() => applySetup(other, f.options()));
  assert.equal(outcome.error?.code, 'RECORD_MISMATCH', String(outcome.error?.message ?? JSON.stringify(outcome.result)));
  assert.match(outcome.error.message, /telemetry revert --settings/);
  assert.ok(outcome.error.message.toLowerCase().includes(f.settingsPath.toLowerCase()), 'the message names the file that must be reverted first');
  assert.equal(readFileSync(other, 'utf8'), otherBefore, 'the other settings file is untouched');
  assert.equal(readFileSync(f.recordPath, 'utf8'), recordBefore, 'the record is untouched');
  assert.equal(f.raw(), firstFile, 'the recorded settings file is untouched');
  const reverted = applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.ok(reverted.removed.length > 0);
  const now = await applySetup(other, f.options());
  assert.equal(now.applied, true, 'after the revert the other file can be configured');
  assert.equal(JSON.parse(readFileSync(other, 'utf8')).env.ZZ_OTHER, '1');
  assert.equal(JSON.parse(readFileSync(f.recordPath, 'utf8')).settings_path.toLowerCase(), resolve(other).toLowerCase());
});

test('[A10][R10] a set CLAUDE_CONFIG_DIR is warned about by plan and status, and absent otherwise', async t => {
  const f = settingsFixture(t, { theme: 'dark' });
  const plain = planSetup({ theme: 'dark' }, { port: SETTINGS_PORT, environment: {} });
  assert.ok(!plain.warnings.some(warning => warning.includes('CLAUDE_CONFIG_DIR')));
  const configDir = join(f.sb.home, 'custom-claude-config');
  const planned = planSetup({ theme: 'dark' }, { port: SETTINGS_PORT, environment: { CLAUDE_CONFIG_DIR: configDir } });
  assert.ok(planned.warnings.some(warning => warning.includes('CLAUDE_CONFIG_DIR')), JSON.stringify(planned.warnings));
  assert.deepEqual(planned.conflicts, [], 'it is a warning only; it does not block setup');
  const applied = await applySetup(f.settingsPath, f.options({ environment: { CLAUDE_CONFIG_DIR: configDir } }));
  assert.equal(applied.applied, true);
  assert.ok(applied.warnings.some(warning => warning.includes('CLAUDE_CONFIG_DIR')));
  assert.ok(![...planned.warnings, ...applied.warnings].some(warning => warning.includes(configDir)), "the variable's value is never printed");
  const withVariable = telemetryStatus(f.settingsPath, { port: SETTINGS_PORT, recordPath: f.recordPath, environment: { CLAUDE_CONFIG_DIR: configDir } });
  assert.ok(withVariable.warnings.some(warning => warning.includes('CLAUDE_CONFIG_DIR')), JSON.stringify(withVariable.warnings));
  const without = telemetryStatus(f.settingsPath, { port: SETTINGS_PORT, recordPath: f.recordPath, environment: {} });
  assert.ok(!without.warnings.some(warning => warning.includes('CLAUDE_CONFIG_DIR')));
});

test('[A10] a managed settings file that sets OTEL keys blocks setup', async t => {
  const f = settingsFixture(t, { theme: 'dark' });
  const managedPath = join(f.sb.dir, 'managed-settings.json');
  writeFileSync(managedPath, JSON.stringify({ env: { OTEL_LOGS_EXPORTER: 'secret-marker' } }));
  const before = f.raw();
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options({ managedPath })));
  assert.ok(outcome.error !== undefined || size(outcome.result?.conflicts) > 0);
  const text = everything(outcome.error ?? outcome.result);
  assert.ok(text.includes('OTEL_LOGS_EXPORTER') && !text.includes('secret-marker'));
  assert.equal(f.raw(), before);
});

test('[A10][F2] environment overrides and unknown managed settings only warn, and never print values', () => {
  const plan = planSetup({ theme: 'dark' }, {
    port: SETTINGS_PORT, record: null,
    environment: { OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=secret-marker', OTEL_LOGS_EXPORTER: 'console', PATH: 'x' },
    managed: undefined,
  });
  assert.equal(size(plan.conflicts), 0, JSON.stringify(plan.conflicts));
  assert.ok(size(plan.changes) > 0);
  const warnings = JSON.stringify(plan.warnings);
  assert.match(warnings, /OTEL_LOGS_EXPORTER/);
  assert.match(warnings, /managed/i);
  assert.ok(!warnings.includes('secret-marker'));
  assert.ok(!warnings.includes('PATH'), 'only telemetry variables are mentioned');
});

test('[A10] planSetup is deterministic: an already-applied configuration has no further changes', () => {
  const first = planSetup({ env: { ZZ: '1' } }, { port: SETTINGS_PORT, record: null, environment: {}, managed: undefined });
  assert.ok(size(first.changes) > 0);
  assert.equal(first.nextRecord.port, SETTINGS_PORT);
  const applied = { env: { ZZ: '1', ...telemetryEnv(SETTINGS_PORT) } };
  const second = planSetup(applied, { port: SETTINGS_PORT, record: first.nextRecord, environment: {}, managed: undefined });
  assert.equal(size(second.changes), 0);
  assert.equal(size(second.conflicts), 0);
});

test('[A6][U2] revert removes only unchanged keys, reports drift, retains a drift-only record and can be retried', async t => {
  const f = settingsFixture(t, { theme: 'dark', env: { ZZ_UNRELATED: '1' } });
  await applySetup(f.settingsPath, f.options());
  const settings = f.read();
  settings.env.OTEL_METRICS_EXPORTER = 'prometheus';
  settings.env.ADDED_LATER = 'keep-me';
  writeFileSync(f.settingsPath, JSON.stringify(settings, null, 2) + '\n');
  const reverted = await applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.match(JSON.stringify(reverted.drifted), /OTEL_METRICS_EXPORTER/);
  assert.ok(!/OTEL_METRICS_EXPORTER/.test(JSON.stringify(reverted.removed)));
  const after = f.read();
  assert.deepEqual(after.env, { ZZ_UNRELATED: '1', OTEL_METRICS_EXPORTER: 'prometheus', ADDED_LATER: 'keep-me' });
  assert.equal(after.theme, 'dark');
  assert.deepEqual(Object.keys(f.record().keys), ['OTEL_METRICS_EXPORTER'], 'the record keeps only what could not be reverted');
  after.env.OTEL_METRICS_EXPORTER = telemetryEnv(SETTINGS_PORT).OTEL_METRICS_EXPORTER;
  writeFileSync(f.settingsPath, JSON.stringify(after, null, 2) + '\n');
  const retried = await applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.equal(size(retried.drifted), 0);
  assert.deepEqual(f.read().env, { ZZ_UNRELATED: '1', ADDED_LATER: 'keep-me' });
  assert.equal(existsSync(f.recordPath), false, 'the record is deleted once nothing remains');
});

test('[A6] revert restores the original file when setup created the env object, and is a no-op without a record', async t => {
  const f = settingsFixture(t, { theme: 'dark' });
  const pristine = JSON.stringify(f.read());
  assert.equal(size((await applyRevert(f.settingsPath, { recordPath: f.recordPath })).drifted), 0);
  assert.equal(JSON.stringify(f.read()), pristine);
  await applySetup(f.settingsPath, f.options());
  assert.ok(f.read().env);
  await applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.equal(JSON.stringify(f.read()), pristine, 'the env object setup created is removed');
  assert.equal(existsSync(f.recordPath), false);
});

test('[A6] keys that already held the exact value setup writes are recorded as "same" and left in place by revert', async t => {
  const wanted = telemetryEnv(SETTINGS_PORT);
  const f = settingsFixture(t, { env: { OTEL_LOGS_EXPORTER: wanted.OTEL_LOGS_EXPORTER, ZZ: '1' } });
  const outcome = await attempt(() => applySetup(f.settingsPath, f.options()));
  assert.equal(outcome.error, undefined, String(outcome.error));
  assert.equal(f.record().keys.OTEL_LOGS_EXPORTER.before, 'same');
  await applyRevert(f.settingsPath, { recordPath: f.recordPath });
  assert.deepEqual(f.read().env, { OTEL_LOGS_EXPORTER: wanted.OTEL_LOGS_EXPORTER, ZZ: '1' });
});

test('[A6] planRevert computes removals and drift from the record alone', async () => {
  const plan = planSetup({}, { port: SETTINGS_PORT, record: null, environment: {}, managed: undefined });
  const written = { env: { ...telemetryEnv(SETTINGS_PORT) } };
  const clean = planRevert(written, plan.nextRecord);
  assert.equal(size(clean.drifted), 0);
  assert.equal(size(clean.remove), MANAGED_KEYS.length);
  assert.equal(clean.nextRecord, null);
  written.env.OTEL_LOGS_EXPORTER = 'console';
  const drifted = planRevert(written, plan.nextRecord);
  assert.match(JSON.stringify(drifted.drifted), /OTEL_LOGS_EXPORTER/);
  assert.deepEqual(Object.keys(drifted.nextRecord.keys), ['OTEL_LOGS_EXPORTER']);
});

test('[M4][A10] telemetry setup exits 2 with an install hint when nothing is installed, and writes nothing', t => {
  const sb = sandbox(t);
  const settingsPath = join(sb.home, 'chosen-settings.json');
  const result = runCollector(sb, ['telemetry', 'setup', '--settings', settingsPath, '--port', String(SETTINGS_PORT)]);
  assert.equal(result.status, 2, result.text);
  assert.match(result.text, /install/i);
  assert.equal(existsSync(settingsPath), false);
  assert.equal(existsSync(sb.audit), false);
});

// ---------------------------------------------------------------------------------------------
// CLI guard and registration (S2, A7)
// ---------------------------------------------------------------------------------------------
test('[S2] with DAYFLOW_REQUIRE_OVERRIDES=1 the CLI refuses default data and settings paths and creates nothing', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const noOverrides = { DAYFLOW_AUDIT_HOME: undefined, DAYFLOW_COLLECTOR_HOME: undefined };
  const registered = runCollector(sb, ['register', project.root], { env: noOverrides });
  assert.notEqual(registered.status, 0, 'register must not fall back to the default data directory');
  assert.equal(existsSync(join(sb.local, 'Dayflow')), false);
  assert.equal(existsSync(join(sb.home, '.local', 'share', 'dayflow')), false);
  const settings = runCollector(sb, ['telemetry', 'setup', '--port', String(SETTINGS_PORT)], { env: noOverrides });
  assert.notEqual(settings.status, 0, 'telemetry setup must not touch the default settings path');
  assert.equal(existsSync(join(sb.home, '.claude', 'settings.json')), false);
  assert.equal(existsSync(join(sb.local, 'Dayflow')), false);
  const control = runCollector(sb, ['register', project.root]);
  assert.equal(control.status, 0, 'with explicit overrides the same command succeeds: ' + control.text);
  assert.ok(open(sb.audit).projectFor(project.root));
});

test('[S2][I2] the scheduler refuses any task name outside the DayflowTest- prefix when guarded and never calls the OS', () => {
  const calls = [];
  const exec = (...args) => { calls.push(args); return ''; };
  const guarded = createScheduler({ exec, requirePrefix: 'DayflowTest-' });
  const xml = '<Task/>';
  for (const name of ['DayflowTokenCollector', 'Dayflow\\TokenCollector', 'XDayflowTest-abc', '']) {
    for (const action of [
      () => guarded.create(name, xml), () => guarded.run(name), () => guarded.end(name), () => guarded.enable(name),
      () => guarded.disable(name), () => guarded.remove(name), () => guarded.query(name),
    ]) assert.throws(action, undefined, JSON.stringify(name));
  }
  assert.equal(calls.length, 0);
  guarded.create('DayflowTest-abc-a', xml);
  assert.equal(calls.length, 1);
  const unguarded = createScheduler({ exec });
  unguarded.create('DayflowTokenCollector', xml);
  assert.equal(calls.length, 2, 'the guard is opt-in so production names still work');
});

test('[A7][I4] register records the repository, lists every worktree and warns about worktrees without routing support', t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { oldWorktree: true });
  const result = runCollector(sb, ['register', project.root]);
  assert.equal(result.status, 0, result.text);
  const text = result.text.toLowerCase();
  for (const root of [project.root, project.worktrees['wt-a'], project.worktrees.old]) {
    assert.ok(text.includes(root.toLowerCase()), 'worktree not listed: ' + root);
  }
  assert.match(result.text, /unknown[^.]*deleted[^.]*24\s*h/i, 'the unrouted worktree warning is shown');
  const projects = runCollector(sb, ['projects']);
  assert.equal(projects.status, 0, projects.text);
  assert.ok(projects.text.toLowerCase().includes(project.root.toLowerCase()));
  const unregistered = runCollector(sb, ['unregister', project.root]);
  assert.equal(unregistered.status, 0, unregistered.text);
  assert.equal(open(sb.audit).listProjects().length, 0);
});

test('[A7][I4] no routing warning when every worktree supports routing; hook-less repositories are warned about; non-git paths are refused', t => {
  const sb = sandbox(t);
  const routed = makeProject(sb, 'routed');
  const clean = runCollector(sb, ['register', routed.root]);
  assert.equal(clean.status, 0, clean.text);
  assert.ok(!/deleted[^.]*24\s*h/i.test(clean.text), 'a fully routable repository gets no deletion warning: ' + clean.text);
  const bare = makeProject(sb, 'bare', { hooks: false, linked: [] });
  const warned = runCollector(sb, ['register', bare.root]);
  assert.equal(warned.status, 0, warned.text);
  assert.match(warned.text, /hook/i, 'a repository without the checked-in Dayflow hook is warned about');
  const plain = join(sb.dir, 'plain-folder');
  mkdirSync(plain);
  const refused = runCollector(sb, ['register', plain]);
  assert.notEqual(refused.status, 0);
  assert.equal(open(sb.audit).listProjects().length, 2);
});

// ---------------------------------------------------------------------------------------------
// Task scheduler pieces (A1, A16, A17)
// ---------------------------------------------------------------------------------------------
const decodeXml = text => text.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'")
  .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(parseInt(hex, 16)))
  .replace(/&#(\d+);/g, (_, number) => String.fromCodePoint(Number(number))).replace(/&amp;/g, '&');
const xmlTags = (xml, name) => [...xml.matchAll(new RegExp('<' + name + '(?:\\s[^>]*)?>([\\s\\S]*?)</' + name + '>', 'g'))].map(match => decodeXml(match[1].trim()));
const taskOptions = (extra = {}) => ({
  taskName: 'DayflowTokenCollector',
  userId: 'DESKTOP-X\\Test User', command: 'C:\\Program Files\\Dayflow & Co\\node.exe',
  args: ['C:\\Users\\T Q\\AppData\\Local\\Dayflow\\collector\\app\\collector.mjs', 'run', '--config', 'C:\\x & y\\install.json'],
  workingDirectory: 'C:\\Users\\T Q\\AppData\\Local\\Dayflow\\collector',
  description: 'Dayflow token collector <test> & "quotes"',
  restart: { kind: 'repetition', interval: 'PT5M' }, startBoundary: '2026-12-04T08:00:00Z', ...extra,
});

test('[A1] task XML has the documented triggers, principal, single-instance, unlimited-runtime and battery settings', () => {
  const xml = taskXml(taskOptions());
  assert.doesNotMatch(xml, /&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/, 'every ampersand is escaped');
  assert.equal(xmlTags(xml, 'LogonTrigger').length, 1, 'start at sign-in');
  assert.ok(xmlTags(xml, 'LogonTrigger')[0].includes('<UserId>'));
  assert.equal(xmlTags(xml, 'TimeTrigger').length, 1, 'periodic relaunch trigger (decision J0-2)');
  assert.deepEqual(xmlTags(xml, 'StartBoundary'), ['2026-12-04T08:00:00Z']);
  assert.equal(xmlTags(xml, 'UserId')[0], 'DESKTOP-X\\Test User');
  assert.deepEqual(xmlTags(xml, 'LogonType'), ['InteractiveToken']);
  assert.doesNotMatch(xml, /HighestAvailable/, 'the collector never needs elevation');
  assert.deepEqual(xmlTags(xml, 'MultipleInstancesPolicy'), ['IgnoreNew']);
  assert.deepEqual(xmlTags(xml, 'ExecutionTimeLimit'), ['PT0S']);
  assert.deepEqual(xmlTags(xml, 'DisallowStartIfOnBatteries'), ['false']);
  assert.deepEqual(xmlTags(xml, 'StopIfGoingOnBatteries'), ['false']);
  assert.deepEqual(xmlTags(xml, 'StartWhenAvailable'), ['true']);
  assert.deepEqual(xmlTags(xml, 'StopOnIdleEnd'), ['false']);
  assert.equal(xmlTags(xml, 'EndBoundary').length, 0, 'production tasks never expire');
  assert.equal(xmlTags(xml, 'DeleteExpiredTaskAfter').length, 0);
  assert.equal(xmlTags(xml, 'Description')[0], 'Dayflow token collector <test> & "quotes"');
});

test('[A1] task XML preserves paths with spaces and ampersands exactly, in the command, arguments and working directory', () => {
  const options = taskOptions();
  const xml = taskXml(options);
  const command = xmlTags(xml, 'Command')[0].replace(/^"(.*)"$/, '$1');
  assert.equal(command, options.command);
  const args = xmlTags(xml, 'Arguments')[0];
  for (const part of options.args.filter(value => /[ &]/.test(value))) {
    assert.ok(args.includes('"' + part + '"'), 'argument is not quoted as one value: ' + part + ' in ' + args);
  }
  assert.ok(args.includes('run') && args.includes('--config'));
  assert.equal(xmlTags(xml, 'WorkingDirectory')[0], options.workingDirectory);
});

test('[A1] exactly one restart mechanism is emitted: a repetition on the time trigger; RestartOnFailure is not supported', () => {
  const xml = taskXml(taskOptions());
  assert.equal(xmlTags(xml, 'RestartOnFailure').length, 0, 'RestartOnFailure never relaunched in the spike (J0-1)');
  assert.equal(xmlTags(xml, 'Repetition').length, 1);
  assert.match(xmlTags(xml, 'TimeTrigger')[0], /<Repetition>[\s\S]*<Interval>PT5M<\/Interval>/);
  assert.match(xmlTags(xml, 'Repetition')[0], /<StopAtDurationEnd>false<\/StopAtDurationEnd>/);
  assert.equal(xmlTags(xml, 'LogonTrigger')[0].includes('Repetition'), false);
  assert.deepEqual(xmlTags(xml, 'MultipleInstancesPolicy'), ['IgnoreNew'], 'a repetition cannot start a second instance');
  assert.match(xmlTags(taskXml(taskOptions({ restart: { kind: 'repetition', interval: 'PT10M' } })), 'Repetition')[0], /PT10M/);
  assert.throws(() => taskXml(taskOptions({ restart: { kind: 'onFailure', interval: 'PT1M' } })), /repetition/);
  assert.throws(() => taskXml(taskOptions({ restart: { kind: 'repetition', interval: 'five minutes' } })), /duration/i);
});

test('[A17][I2] test tasks carry an end boundary on both triggers and delete themselves once expired', () => {
  const start = new Date('2026-12-04T08:00:00Z');
  const end = new Date(start.getTime() + 90 * 60 * 1000);
  const xml = taskXml(taskOptions({
    taskName: 'DayflowTest-abc-b', startBoundary: start, endBoundary: end, deleteExpiredTaskAfter: 'PT0S',
  }));
  const triggers = [...xml.matchAll(/<(LogonTrigger|TimeTrigger)[\s>]/g)].length;
  assert.equal(triggers, 2);
  assert.deepEqual(xmlTags(xml, 'EndBoundary'), ['2026-12-04T09:30:00Z', '2026-12-04T09:30:00Z'], 'every trigger has its own EndBoundary');
  assert.deepEqual(xmlTags(xml, 'DeleteExpiredTaskAfter'), ['PT0S']);
  assert.ok(Date.parse(xmlTags(xml, 'EndBoundary')[0]) - start.getTime() <= 2 * 3600 * 1000);
});

test('[A17][I2] a DayflowTest- task without an end boundary, or with an end before its start, cannot be generated', () => {
  assert.throws(() => taskXml(taskOptions({ taskName: 'DayflowTest-abc-b' })), /endBoundary/);
  assert.throws(() => taskXml(taskOptions({ taskName: '\\DayflowTest-abc-b' })), /endBoundary/, 'a leading backslash does not bypass the rule');
  assert.throws(() => taskXml(taskOptions({
    taskName: 'DayflowTest-abc-b', startBoundary: '2026-12-04T08:00:00Z', endBoundary: '2026-12-04T07:00:00Z',
  })), /after startBoundary/);
  assert.throws(() => taskXml(taskOptions({ deleteExpiredTaskAfter: 'PT0S' })), /endBoundary/, 'expiry needs an end boundary');
  assert.ok(taskXml(taskOptions({ taskName: 'DayflowTokenCollector' })), 'production names need no boundary');
});

test('[A1] the launcher is hidden: conhost headless keeps arguments as separate values', () => {
  const nodePath = 'C:/Program Files/node & co/node.exe';
  const script = 'C:/Users/T Q/collector.mjs';
  const launcher = hiddenLauncher({ mode: 'conhost', nodePath, script, args: ['run', '--config', 'C:/x & y/install.json'] });
  assert.match(win32.basename(launcher.command).toLowerCase(), /^conhost(\.exe)?$/);
  assert.deepEqual(launcher.args, ['--headless', nodePath, script, 'run', '--config', 'C:/x & y/install.json']);
  assert.equal(size(launcher.files), 0);
});

test('[A1] the wscript fallback writes a launcher that runs hidden (window style 0) and waits for the process', () => {
  const nodePath = 'C:/Program Files/node & co/node.exe';
  const script = 'C:/Users/T Q/collector.mjs';
  const launcher = hiddenLauncher({ mode: 'wscript', nodePath, script, args: ['run', 'with space & amp'] });
  assert.match(win32.basename(launcher.command).toLowerCase(), /^wscript(\.exe)?$/);
  assert.ok(launcher.args.includes('//B') && launcher.args.includes('//Nologo'));
  assert.match(launcher.args.at(-1), /\.js$/i);
  assert.equal(launcher.files.length, 1);
  const text = Object.values(launcher.files[0]).filter(value => typeof value === 'string').join('\n');
  const compact = text.replace(/\s+/g, '');
  assert.match(compact, /\.Run\(.*,0,true\)/, 'Run(command, 0, true): hidden window and wait so IgnoreNew still works');
  for (const part of [nodePath, script, 'with space & amp']) assert.ok(text.includes(part), part);
});

test('[A16][M8] candidate task names come as a pair; test bases stay root-level and share the DayflowTest- prefix', () => {
  assert.deepEqual(candidateTaskNames(), ['Kordrun\\TokenCollector', 'KordrunTokenCollector']);
  assert.deepEqual([...LEGACY_TASK_NAMES], ['Dayflow\\TokenCollector', 'DayflowTokenCollector']);
  const pair = candidateTaskNames('DayflowTest-1234');
  assert.equal(pair.length, 2);
  assert.notEqual(pair[0], pair[1]);
  for (const name of pair) {
    assert.ok(name.startsWith('DayflowTest-1234'), name);
    assert.ok(!name.includes('\\'), 'tests use root-level names only');
  }
});

function fakeExec(responder = () => '') {
  const calls = [];
  const exec = (file, args, options) => {
    const call = { file, args: [...args], options };
    const index = args.findIndex(value => String(value).toLowerCase() === '/xml');
    if (index >= 0) call.xml = readFileSync(args[index + 1]);
    calls.push(call);
    return responder(file, args, options);
  };
  exec.calls = calls;
  return exec;
}
const flagValue = (args, flag) => args[args.findIndex(value => String(value).toLowerCase() === flag.toLowerCase()) + 1];
const hasFlag = (args, flag) => args.some(value => String(value).toLowerCase() === flag.toLowerCase());

test('[A1][A17] the scheduler passes schtasks argument arrays (no shell) and writes the XML as UTF-16LE with a BOM', () => {
  const exec = fakeExec();
  const scheduler = createScheduler({ exec, requirePrefix: 'DayflowTest-' });
  const name = 'DayflowTest-abc-a';
  const xml = taskXml(taskOptions({ taskName: name, endBoundary: '2030-01-01T00:00:00Z', deleteExpiredTaskAfter: 'PT0S' }));
  scheduler.create(name, xml);
  scheduler.run(name);
  scheduler.end(name);
  scheduler.disable(name);
  scheduler.enable(name);
  scheduler.remove(name);
  const [create, run, end, disable, enable, remove] = exec.calls;
  for (const call of exec.calls) {
    assert.match(call.file, /schtasks(\.exe)?$/i);
    assert.ok(Array.isArray(call.args));
    assert.equal(flagValue(call.args, '/TN').replace(/^\\/, ''), name);
  }
  assert.ok(hasFlag(create.args, '/Create') && hasFlag(create.args, '/F'));
  assert.equal(create.xml[0], 0xff);
  assert.equal(create.xml[1], 0xfe);
  assert.equal(create.xml.subarray(2).toString('utf16le').replace(/\r\n/g, '\n'), xml.replace(/\r\n/g, '\n'));
  assert.ok(hasFlag(run.args, '/Run'));
  assert.ok(hasFlag(end.args, '/End'));
  assert.ok(hasFlag(disable.args, '/Change') && hasFlag(disable.args, '/DISABLE'));
  assert.ok(hasFlag(enable.args, '/Change') && hasFlag(enable.args, '/ENABLE'));
  assert.ok(hasFlag(remove.args, '/Delete') && hasFlag(remove.args, '/F'));
});

test('[A17] list(prefix) returns only matching task names from the CSV query', () => {
  const output = '"\\DayflowTest-1-a","N/A","Ready"\r\n"\\DayflowTest-2-b","N/A","Disabled"\r\n"\\Other","N/A","Ready"\r\n"\\Dayflow\\TokenCollector","N/A","Ready"\r\n';
  const exec = fakeExec(() => output);
  const scheduler = createScheduler({ exec, requirePrefix: 'DayflowTest-' });
  const listed = JSON.stringify(scheduler.list('DayflowTest-'));
  assert.ok(listed.includes('DayflowTest-1-a') && listed.includes('DayflowTest-2-b'));
  assert.ok(!listed.includes('Other') && !listed.includes('TokenCollector'));
  assert.ok(hasFlag(exec.calls[0].args, '/Query'));
});

// ---------------------------------------------------------------------------------------------
// Supervisor pieces: restart policy, lock takeover (B1, A14), health probe
// ---------------------------------------------------------------------------------------------
test('[A2] restartDelay doubles from a one second base and gives up after more than five crashes in five minutes', () => {
  const now = Date.now();
  const crashes = count => Array.from({ length: count }, (_, index) => now - (count - 1 - index) * 1000);
  const first = restartDelay(crashes(1), now);
  assert.equal(first, 1000, 'the first delay is exactly one second, in milliseconds (R10)');
  assert.equal(restartDelay(crashes(2), now), first * 2);
  assert.equal(restartDelay(crashes(3), now), first * 4);
  assert.equal(typeof restartDelay(crashes(5), now), 'number');
  assert.equal(restartDelay(crashes(6), now), 'give-up');
  const spread = [now - 6 * 60000, ...crashes(5).slice(1)].slice(0, 5).concat(now);
  assert.equal(typeof restartDelay(spread, now), 'number', 'crashes older than five minutes no longer count');
});

test('dataDirId is the truncated hash of the canonical path key', t => {
  const sb = sandbox(t);
  mkdirSync(sb.audit);
  assert.equal(dataDirId(sb.audit), sha(pathKey(canonicalPath(sb.audit))).slice(0, 20));
  assert.notEqual(dataDirId(sb.audit), dataDirId(sb.collector.replace('collector-home', 'other')));
});

function lockFixture(t) {
  const sb = sandbox(t);
  mkdirSync(join(sb.audit, 'collector'), { recursive: true });
  const id = dataDirId(sb.audit);
  const lockPath = join(sb.audit, 'collector', 'instance.lock');
  const writeLock = (extra = {}, ageMs = 3600 * 1000, now = Date.now()) => {
    const stamp = new Date(now - ageMs).toISOString();
    writeFileSync(lockPath, JSON.stringify({
      owner: 'supervisor', pid: process.pid, instance_id: 'stale-instance', data_dir_id: id, version: '1.0.0+test',
      port: 59999, started_at: stamp, heartbeat_at: stamp, ...extra,
    }));
  };
  const readLock = () => JSON.parse(readFileSync(lockPath, 'utf8'));
  const acquire = (extra = {}) => acquireLock(sb.audit, {
    instanceId: 'new-instance', dataDirId: id, port: 59998, version: '1.0.0+test', now: Date.now(), graceMs: 15000,
    probe: async () => null, ...extra,
  });
  return { sb, id, lockPath, writeLock, readLock, acquire };
}

test('[A14] a fresh lock is acquired, heartbeats, and is released only while it is still ours', async t => {
  const f = lockFixture(t);
  const lock = await f.acquire();
  assert.equal(lock.status, 'acquired');
  const info = f.readLock();
  assert.equal(info.owner, 'supervisor');
  assert.equal(info.pid, process.pid);
  assert.equal(info.instance_id, 'new-instance');
  assert.equal(info.data_dir_id, f.id);
  assert.equal(info.port, 59998);
  await sleep(20);
  await lock.heartbeat();
  assert.ok(Date.parse(f.readLock().heartbeat_at) >= Date.parse(info.heartbeat_at));
  await lock.release();
  assert.equal(existsSync(f.lockPath), false);
});

test('[A14][B1] a stale lock with a live unrelated PID and no listener is taken over once the grace expires', async t => {
  const f = lockFixture(t);
  f.writeLock({ pid: process.pid }, 3600 * 1000);
  const ports = [];
  const result = await f.acquire({ probe: async port => { ports.push(port); return null; } });
  assert.equal(result.status, 'acquired', 'a live PID alone never keeps a lock alive');
  assert.ok(ports.includes(59999), 'the recorded port is probed');
  assert.equal(f.readLock().instance_id, 'new-instance');
  await result.release();
});

test('[A14][B1] a lock whose recorded port answers with the same instance and data directory means already running', async t => {
  const f = lockFixture(t);
  f.writeLock({}, 1000);
  const before = readFileSync(f.lockPath, 'utf8');
  const result = await f.acquire({ probe: async () => ({ instance_id: 'stale-instance', data_dir_id: f.id }) });
  assert.equal(result.status, 'held');
  assert.equal(readFileSync(f.lockPath, 'utf8'), before, 'a held lock is left untouched');
});

test('[A14][B1] a listener with another instance or another data directory does not keep the lock alive', async t => {
  for (const reply of [{ instance_id: 'someone-else', data_dir_id: undefined }, { instance_id: 'stale-instance', data_dir_id: 'other-dir' }]) {
    const f = lockFixture(t);
    f.writeLock({}, 3600 * 1000);
    reply.data_dir_id ??= f.id;
    const result = await f.acquire({ probe: async () => reply });
    assert.equal(result.status, 'acquired', JSON.stringify(reply));
    await result.release();
  }
});

test('[A14][B1] a young lock without matching health means wait, then it is taken over after the grace', async t => {
  const f = lockFixture(t);
  const now = Date.now();
  f.writeLock({ started_at: new Date(now - 1000).toISOString() }, 5000, now);
  const waiting = await f.acquire({ now });
  assert.equal(waiting.status, 'wait');
  assert.ok(waiting.retryAfterMs > 0 && waiting.retryAfterMs <= 15000, String(waiting.retryAfterMs));
  assert.equal(f.readLock().instance_id, 'stale-instance');
  const later = await f.acquire({ now: now + 16000 });
  assert.equal(later.status, 'acquired');
  await later.release();
});

test('[A14][B1] a lock released by a replaced owner never deletes the new owner\'s lock, and simultaneous starts yield one owner', async t => {
  const f = lockFixture(t);
  const t0 = Date.now();
  const first = await f.acquire({ instanceId: 'first', now: t0 });
  assert.equal(first.status, 'acquired');
  // This retry is kept deliberately and cannot hide a wrong outcome. 'wait' is the documented "retry shortly"
  // answer (a transient read or rename error on Windows, e.g. a scanner holding the lock file). The loop only
  // repeats while the answer is 'wait'; a 'held' answer or a wrong owner still fails, because the final
  // assertions require status 'acquired' and then check that the lock names the new instance. The lock is 60 s
  // old with no health, so it must be acquirable, and a persistent 'wait' fails after the last attempt.
  let second = await f.acquire({ instanceId: 'second', now: t0 + 60000 });
  for (let attempt = 0; attempt < 5 && second.status === 'wait'; attempt += 1) {
    t.diagnostic('acquire answered wait (retryAfterMs ' + second.retryAfterMs + '); retrying');
    await sleep(Math.min(second.retryAfterMs, 1000));
    second = await f.acquire({ instanceId: 'second', now: t0 + 60000 });
  }
  assert.equal(second.status, 'acquired', 'the first lock went stale (no heartbeat, no health): ' + JSON.stringify(second));
  await first.release();
  assert.equal(f.readLock().instance_id, 'second');
  await second.release();
  const racers = await Promise.all([f.acquire({ instanceId: 'a' }), f.acquire({ instanceId: 'b' })]);
  assert.equal(racers.filter(entry => entry.status === 'acquired').length, 1, JSON.stringify(racers.map(entry => entry.status)));
  assert.ok(['a', 'b'].includes(f.readLock().instance_id));
  assert.equal(f.readLock().instance_id, racers.find(entry => entry.status === 'acquired').info.instance_id, 'the lock names the winner');
});

test('[A14][R3] a lock with corrupt, empty or partial content is stale and is taken over at once', async t => {
  for (const content of ['{not json', '', '{"owner":"supervisor","pid":']) {
    const f = lockFixture(t);
    writeFileSync(f.lockPath, content); // freshly written, so only the content can make it stale
    const result = await f.acquire();
    assert.equal(result.status, 'acquired', JSON.stringify(content));
    assert.equal(f.readLock().instance_id, 'new-instance');
    await result.release();
  }
});

test('[A14][R3] a lock that already names our instance counts as acquired, even when young and unverified', async t => {
  const f = lockFixture(t);
  f.writeLock({ instance_id: 'new-instance' }, 1000);
  const result = await f.acquire({ probe: async () => null });
  assert.equal(result.status, 'acquired');
  assert.equal(f.readLock().instance_id, 'new-instance');
  assert.equal(await result.heartbeat(), true);
  await result.release();
  assert.equal(existsSync(f.lockPath), false);
});

test('[A14][R9] two acquirers racing for the same stale lock yield exactly one owner (probe yields between steps)', async t => {
  for (let round = 0; round < 8; round += 1) {
    const f = lockFixture(t);
    f.writeLock({}, 3600 * 1000);
    const yielding = async () => { await sleep(round % 3 === 0 ? 0 : 15); return null; };
    const results = await Promise.all(['racer-a', 'racer-b'].map(instanceId => f.acquire({ instanceId, probe: yielding })));
    const winners = results.filter(entry => entry.status === 'acquired');
    assert.equal(winners.length, 1, 'round ' + round + ': ' + JSON.stringify(results.map(entry => entry.status)));
    assert.equal(f.readLock().instance_id, winners[0].info.instance_id, 'the surviving lock belongs to the winner');
    for (const loser of results.filter(entry => entry.status !== 'acquired')) assert.ok(['wait', 'held'].includes(loser.status));
    await winners[0].release();
    assert.equal(existsSync(f.lockPath), false);
  }
});

test('[A14][R9] heartbeat republishes a lock that disappeared, and never overwrites another owner\'s lock', async t => {
  const f = lockFixture(t);
  const lock = await f.acquire();
  assert.equal(lock.status, 'acquired');
  unlinkSync(f.lockPath);
  assert.equal(await lock.heartbeat(), true, 'a missing lock is republished, not abandoned');
  assert.equal(f.readLock().instance_id, 'new-instance');
  assert.equal(f.readLock().data_dir_id, f.id);
  assert.equal(f.readLock().port, 59998);
  f.writeLock({ instance_id: 'someone-else' }, 0);
  const theirs = readFileSync(f.lockPath, 'utf8');
  assert.equal(await lock.heartbeat(), false, 'a replaced owner learns that it lost the lock');
  assert.equal(readFileSync(f.lockPath, 'utf8'), theirs, 'the other owner\'s lock is untouched');
  assert.equal(await lock.release(), false);
  assert.equal(readFileSync(f.lockPath, 'utf8'), theirs);
});

// A read that fails for I/O reasons (not missing, not corrupt) must never be read as "stale". On Windows a
// file opened with sharing denied makes every read fail with EBUSY/EPERM, which is exactly such an error.
function holdExclusively(path) {
  const script = [
    '$f = [System.IO.File]::Open($env:DAYFLOW_HOLD, [System.IO.FileMode]::Open, [System.IO.FileAccess]::Read, [System.IO.FileShare]::None)',
    'Write-Output "HELD"', '[Console]::Out.Flush()', 'Start-Sleep -Seconds 60', '$f.Close()',
  ].join('; ');
  const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script], {
    env: { ...process.env, DAYFLOW_HOLD: path }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const ready = new Promise((accept, reject) => {
    let text = '';
    child.stdout.on('data', chunk => { text += chunk; if (/HELD/.test(text)) accept(); });
    child.once('error', reject);
    child.once('exit', () => reject(new Error('the holder exited before holding the file')));
  });
  return { child, ready, release: () => killTree(child) };
}

test('[A14][R3] a lock that cannot be read for I/O reasons means wait (acquire) and keep (heartbeat), never takeover', {
  skip: process.platform === 'win32' ? false : 'needs an exclusive file handle (Windows sharing semantics); not portable',
  timeout: 120000,
}, async t => {
  const f = lockFixture(t);
  // 1. acquire against an unreadable stale-looking lock must answer wait and leave the file alone.
  f.writeLock({ instance_id: 'stale-owner' }, 3600 * 1000);
  const before = readFileSync(f.lockPath, 'utf8');
  let holder = holdExclusively(f.lockPath);
  t.after(() => holder.release());
  await withTimeout(holder.ready, 60000, 'exclusive holder');
  const waiting = await f.acquire();
  assert.equal(waiting.status, 'wait', 'an unreadable lock is "unknown", not stale: ' + JSON.stringify(waiting));
  assert.ok(waiting.retryAfterMs > 0 && waiting.retryAfterMs <= 1000, 'a short retry hint: ' + waiting.retryAfterMs);
  holder.release();
  await sleep(500);
  assert.equal(readFileSync(f.lockPath, 'utf8'), before, 'the unreadable lock was not replaced');
  // 2. our own heartbeat during such an error keeps the lock and reports it as still ours.
  rmSync(f.lockPath);
  const lock = await f.acquire();
  assert.equal(lock.status, 'acquired');
  holder = holdExclusively(f.lockPath);
  await withTimeout(holder.ready, 60000, 'exclusive holder');
  assert.equal(await lock.heartbeat(), true, 'a transient read error must not make the owner give up');
  holder.release();
  await sleep(500);
  assert.equal(f.readLock().instance_id, 'new-instance');
  await lock.release();
});

test('[A4] probeHealth returns our health document, and null for a closed port or a silent foreign listener', async t => {
  const receiver = await startServer({ port: 0, sink: () => {}, health: () => ({ instance_id: 'probe-me', data_dir_id: 'dir-1' }) });
  t.after(() => receiver.close());
  const health = await probeHealth(receiver.port, { timeoutMs: 1000 });
  assert.equal(health.instance_id, 'probe-me');
  assert.equal(health.data_dir_id, 'dir-1');
  const closed = await freePort();
  assert.equal(await probeHealth(closed, { timeoutMs: 500 }), null);
  const silent = createTcpServer(() => {});
  await new Promise(accept => silent.listen(0, '127.0.0.1', accept));
  t.after(() => silent.close());
  const started = Date.now();
  assert.equal(await probeHealth(silent.address().port, { timeoutMs: 300 }), null);
  assert.ok(Date.now() - started < 3000, 'the probe honours its timeout');
});

// ---------------------------------------------------------------------------------------------
// Real collector process (plain node, no scheduler): ingestion, conflicts, takeover, restart
// ---------------------------------------------------------------------------------------------
async function startCollector(t, sb, { port, dataDir = sb.audit, args = [], env = {} } = {}) {
  const run = launch(t, sb, ['run', '--data-dir', dataDir, '--port', String(port), ...args], env);
  const health = await Promise.race([
    waitFor(() => getHealth(port), { timeoutMs: 45000, what: 'collector health on ' + port }),
    run.exited.then(result => { throw new Error('collector exited early: ' + JSON.stringify(result) + run.out.stderr); }),
  ]);
  return { ...run, health, port };
}

test('[A7][A11] a running collector stores sanitized events, attributes sessions by exact root and keeps counters only in /health', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo');
  const store = create(sb.audit);
  store.registerProject(project.root);
  const port = await freePort();
  const collector = await startCollector(t, sb, { port });
  assert.equal(collector.health.stored_events, 0);
  assert.equal(collector.health.last_event_at ?? null, null, 'a healthy collector with no events says so');
  const wt = project.worktrees['wt-a'];
  const [mine, linked, stray, early] = [testSession(), testSession(), testSession(), testSession()];
  store.registerSession({ sessionId: mine, worktreeRoot: project.root, source: 'hook' });
  store.registerSession({ sessionId: linked, worktreeRoot: wt, source: 'hook' });
  const noisy = session => otlp({ 'session.id': session, 'user.email': 'secret-marker', 'user.account_uuid': 'secret-marker', cost_usd: '9', prompt: 'secret-marker' });
  const statuses = await Promise.all([mine, linked, stray, early].map(session => postLogs(port, noisy(session))));
  assert.deepEqual(statuses, [200, 200, 200, 200]);
  assert.equal(await postLogs(port, '{'), 400);
  assert.equal(store.readSessionEvents(mine).length, 1);
  assert.equal(store.sessionRecord(mine).worktree_root, project.root);
  assert.equal(store.sessionRecord(linked).worktree_root, wt);
  assert.equal(store.sessionRecord(stray), null, 'an unregistered project session stays unknown');
  assert.equal(store.readSessionEvents(stray).length, 1);
  store.registerSession({ sessionId: early, worktreeRoot: wt, source: 'hook' });
  assert.equal(store.readSessionEvents(early).length, 1, 'telemetry that arrived before the hook is attributed afterwards');
  const [saved] = store.readSessionEvents(mine);
  assert.equal(saved.input_tokens, 10);
  assert.equal(saved.observed_model, 'claude-opus-5-5');
  for (const key of ['user.email', 'user.account_uuid', 'cost_usd', 'prompt']) assert.ok(!Object.hasOwn(saved, key));
  for (const file of walk(sb.audit)) assert.ok(!readFileSync(file, 'utf8').includes('secret-marker'), file);
  const health = await getHealth(port);
  assert.equal(health.stored_events, 4);
  assert.ok([4, 5].includes(health.received_batches), 'received_batches counts accepted (4) or all (5) POSTs: ' + health.received_batches);
  assert.equal(health.rejected_batches, 1);
  // R2: unknown_sessions is the count cached at the last sweep (the store was empty at startup), not a per-request walk.
  assert.equal(health.unknown_sessions, 0);
  assert.equal(open(sb.audit).diagnostics().unknown_sessions, 1, 'the store itself holds the one unknown session');
  assert.ok(Number.isFinite(Date.parse(health.last_event_at)));
  assert.ok(health.instance_id && health.data_dir_id);
  const body = JSON.stringify(health);
  for (const id of [mine, linked, stray, early]) assert.ok(!body.includes(id), '/health never exposes session IDs');
  const swept = store.sweep({ now: Date.now() + 48 * HOUR });
  assert.equal(swept.removed_sessions, 1, 'only the unknown session expires');
  assert.equal(store.readSessionEvents(stray).length, 0);
  for (const id of [mine, linked, early]) assert.equal(store.readSessionEvents(id).length, 1);
});

test('[A4][A14] a second collector on the same data directory exits 0 and leaves the first one undisturbed', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  const port = await freePort();
  const first = await startCollector(t, sb, { port });
  const samePort = launch(t, sb, ['run', '--data-dir', sb.audit, '--port', String(port)]);
  assert.equal((await withTimeout(samePort.exited, 45000, 'same-port second collector')).code, 0, samePort.out.stderr);
  const otherPort = launch(t, sb, ['run', '--data-dir', sb.audit, '--port', String(await freePort())]);
  assert.equal((await withTimeout(otherPort.exited, 45000, 'other-port second collector')).code, 0, otherPort.out.stderr);
  const health = await getHealth(port);
  assert.equal(health.instance_id, first.health.instance_id);
});

test('[A4] a foreign process holding the port is a fatal conflict (exit 3), whether it answers HTTP or stays silent', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  const http = createHttpServer((request, response) => response.end('{"hello":"world"}'));
  const silent = createTcpServer(() => {});
  for (const server of [http, silent]) {
    await new Promise(accept => server.listen(0, '127.0.0.1', accept));
    t.after(() => server.close());
  }
  for (const server of [http, silent]) {
    const run = launch(t, sb, ['run', '--data-dir', sb.audit, '--port', String(server.address().port)]);
    const result = await withTimeout(run.exited, 60000, 'port conflict exit');
    assert.equal(result.code, 3, run.out.stderr);
  }
});

test('[A4] a collector from another data directory on the same port is a conflict, not "already running"', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  const port = await freePort();
  await startCollector(t, sb, { port });
  const elsewhere = join(sb.dir, 'second-data');
  create(elsewhere);
  const run = launch(t, sb, ['run', '--data-dir', elsewhere, '--port', String(port)], { DAYFLOW_AUDIT_HOME: elsewhere });
  assert.equal((await withTimeout(run.exited, 60000, 'different data directory')).code, 3, run.out.stderr);
});

test('[A15][M6] a layout mismatch makes the collector exit 4 without touching the store', { timeout: 120000 }, async t => {
  const sb = sandbox(t);
  mkdirSync(sb.audit, { recursive: true });
  const layout = join(sb.audit, 'layout.json');
  writeFileSync(layout, JSON.stringify({ layout_version: 99 }));
  const run = launch(t, sb, ['run', '--data-dir', sb.audit, '--port', String(await freePort())]);
  assert.equal((await withTimeout(run.exited, 60000, 'layout mismatch exit')).code, 4, run.out.stderr);
  assert.equal(JSON.parse(readFileSync(layout, 'utf8')).layout_version, 99);
  for (const name of readdirSync(sb.audit)) assert.ok(['collector', 'layout.json'].includes(name), 'unexpected entry ' + name);
  assert.equal(existsSync(join(sb.audit, 'sessions')), false);
});

test('[A14] the collector takes over a stale lock left by a killed owner even though its PID is alive', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  mkdirSync(join(sb.audit, 'collector'), { recursive: true });
  const lockPath = join(sb.audit, 'collector', 'instance.lock');
  const old = new Date(Date.now() - 3600 * 1000).toISOString();
  writeFileSync(lockPath, JSON.stringify({
    owner: 'supervisor', pid: process.pid, instance_id: 'stale-instance', data_dir_id: dataDirId(sb.audit),
    version: '1.0.0+test', port: await freePort(), started_at: old, heartbeat_at: old,
  }));
  const port = await freePort();
  const collector = await startCollector(t, sb, { port });
  assert.notEqual(collector.health.instance_id, 'stale-instance');
  await waitFor(() => JSON.parse(readFileSync(lockPath, 'utf8')).instance_id === collector.health.instance_id, { what: 'lock ownership' });
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'));
  assert.equal(lock.owner, 'supervisor');
  assert.notEqual(lock.pid, process.pid);
});

test('[A2][M3] stored events survive a crash byte for byte, post-restart events are stored once, and a replayed batch is counted once at export', { timeout: 300000 }, async t => {
  const f = exportFixture(t);
  const session = testSession();
  bindAndRegister(f, session);
  const port = await freePort();
  const first = await startCollector(t, f.sb, { port, dataDir: f.dataDir });
  const batch1 = otlp({ 'session.id': session, request_id: 'request-1' });
  assert.equal(await postLogs(port, batch1), 200);
  const before = hashes(f.dataDir, session);
  assert.equal(Object.keys(before).length, 1);
  killTree(first.child);
  await first.exited;
  await waitFor(async () => (await getHealth(port)) === null, { timeoutMs: 15000, what: 'port release' });
  const second = await startCollector(t, f.sb, { port, dataDir: f.dataDir });
  assert.notEqual(second.health.instance_id, first.health.instance_id);
  assert.equal(await postLogs(port, otlp({ 'session.id': session, request_id: 'request-2', input_tokens: 7 })), 200);
  assert.equal(await postLogs(port, batch1), 200, 'a client replays the batch it could not confirm');
  const after = hashes(f.dataDir, session);
  for (const [name, hash] of Object.entries(before)) assert.equal(after[name], hash, 'a pre-crash event file changed');
  assert.equal(Object.keys(after).length, 3);
  assert.equal(f.store.readSessionEvents(session).filter(event => event.request_id === 'request-2').length, 1);
  const { report } = exportReport(f.root, taskPath, { now: at(60), dataDir: f.dataDir });
  assert.equal(report.summary.api_request_count, 2);
  assert.equal(report.summary.duplicate_requests_discarded, 1);
  assert.equal(report.summary.tokens.input_tokens, 17);
});

// ---------------------------------------------------------------------------------------------
// Guard, defaults and retention inside a running collector
// ---------------------------------------------------------------------------------------------
test('[S2] the guard refuses the live ports and non-test task names before any command acts', t => {
  const sb = sandbox(t);
  for (const port of ['4319', '4320']) {
    const refused = runCollector(sb, ['projects', '--port', port]);
    assert.equal(refused.status, 1, port);
    assert.match(refused.text, /Refusing port/);
  }
  for (const name of ['DayflowTokenCollector', 'Dayflow\\TokenCollector', 'DayflowTestX']) {
    const refused = runCollector(sb, ['projects', '--task-name', name]);
    assert.equal(refused.status, 1, name);
    assert.match(refused.text, /task name/i);
  }
  assert.equal(runCollector(sb, ['projects', '--task-name', 'DayflowTest-abc', '--port', '51999']).status, 0, 'test names and free ports pass');
  const noInstall = runCollector(sb, ['status'], { env: { DAYFLOW_COLLECTOR_HOME: undefined } });
  assert.equal(noInstall.status, 1);
  assert.match(noInstall.text, /Refusing the default install directory/);
  assert.equal(existsSync(join(sb.local, 'Dayflow')), false);
  assert.equal(existsSync(join(sb.local, 'Kordrun')), false);
});

test('[S2][R8] run --config and the worker path refuse the live ports under the guard before binding anything', { timeout: 120000 }, t => {
  const sb = sandbox(t);
  sb.spawned = true; // cleanup kills any process under the sandbox should a refusal ever be missing
  mkdirSync(sb.collector, { recursive: true });
  for (const port of [4319, 4320]) {
    const config = join(sb.collector, 'install-' + port + '.json');
    writeFileSync(config, JSON.stringify({
      schema: 1, version: '1.0.0+test', port, data_dir: sb.audit, install_dir: sb.collector, task_name: 'DayflowTest-guard', task_candidates: ['DayflowTest-guard-a', 'DayflowTest-guard-b'],
    }));
    const run = runCollector(sb, ['run', '--config', config], { timeout: 30000 });
    assert.equal(run.status, 1, 'run --config with port ' + port + ': ' + run.text);
    assert.match(run.text, /Refusing port/, String(port));
    const worker = runCollector(sb, ['worker', '--data-dir', sb.audit, '--port', String(port), '--instance', 'guard-test', '--version', '1.0.0+test', '--supervisor', String(process.pid)], { timeout: 30000 });
    assert.equal(worker.status, 1, 'worker with port ' + port + ': ' + worker.text);
    assert.match(worker.text, /Refusing port/, String(port));
  }
  assert.equal(existsSync(sb.audit), false, 'a refused start creates no data directory');
});

test('[S2][R8] explicit overrides that equal the default install, data or settings location are refused under the guard', async t => {
  const sb = sandbox(t);
  // The spawned process sees only the sandbox account, so its "defaults" are paths inside this sandbox.
  const env = { LOCALAPPDATA: sb.local, XDG_DATA_HOME: join(sb.home, '.local', 'share') };
  const data = defaultDataDir({ env, platform: process.platform, home: sb.home });
  const install = process.platform === 'win32' ? join(sb.local, 'Dayflow', 'collector') : join(env.XDG_DATA_HOME, 'dayflow', 'collector');
  // The canonical Kordrun defaults are guarded exactly like the legacy Dayflow ones.
  const kordrunData = process.platform === 'win32' ? join(sb.local, 'Kordrun', 'agent-audit') : join(env.XDG_DATA_HOME, 'kordrun', 'agent-audit');
  const kordrunInstall = process.platform === 'win32' ? join(sb.local, 'Kordrun', 'collector') : join(env.XDG_DATA_HOME, 'kordrun', 'collector');
  const settings = join(sb.home, '.claude', 'settings.json');
  for (const dir of [data, install, kordrunData, kordrunInstall, settings]) assert.ok(dir.startsWith(sb.dir), 'the computed default is inside the sandbox: ' + dir);
  const attempts = [
    ['data', ['projects', '--data-dir', data]],
    ['install', ['status', '--install-dir', install]],
    ['kordrun data', ['projects', '--data-dir', kordrunData]],
    ['kordrun install', ['status', '--install-dir', kordrunInstall]],
    ['settings', ['telemetry', 'status', '--install-dir', sb.collector, '--settings', settings]],
  ];
  for (const [label, args] of attempts) {
    const refused = runCollector(sb, args);
    assert.equal(refused.status, 1, label + ': ' + refused.text);
    assert.match(refused.text, /Refusing/, label);
  }
  assert.equal(existsSync(join(sb.local, 'Dayflow')), false, 'nothing was created at the default location');
  assert.equal(existsSync(join(sb.local, 'Kordrun')), false, 'nothing was created at the canonical default location');
  assert.equal(runCollector(sb, ['projects', '--data-dir', join(sb.dir, 'explicit-data')]).status, 0, 'a different explicit directory is fine');
  // run --config and the worker take the data directory from elsewhere, and are guarded the same way.
  sb.spawned = true;
  const port = await freePort();
  const config = join(sb.dir, 'default-data.json');
  writeFileSync(config, JSON.stringify({ schema: 1, version: '1.0.0+test', port, data_dir: data, install_dir: sb.collector, task_name: 'DayflowTest-guard', task_candidates: ['DayflowTest-guard-a', 'DayflowTest-guard-b'] }));
  const viaConfig = runCollector(sb, ['run', '--config', config], { timeout: 30000 });
  assert.equal(viaConfig.status, 1, viaConfig.text);
  assert.match(viaConfig.text, /Refusing/);
  const viaWorker = runCollector(sb, ['worker', '--data-dir', data, '--port', String(port), '--instance', 'guard-test', '--version', '1.0.0+test', '--supervisor', String(process.pid)], { timeout: 30000 });
  assert.equal(viaWorker.status, 1, viaWorker.text);
  assert.match(viaWorker.text, /Refusing/);
  assert.equal(existsSync(data), false, 'a refused run or worker creates no data directory');
});

test('[S2][R8] the account\'s real default locations are refused as explicit overrides too (read-only commands; nothing is read or created)', t => {
  const sb = sandbox(t);
  // The guard also computes defaults from the operating system's home directory, not only from the environment.
  // Every command here is read-only and is expected to be refused before it touches anything.
  const home = userInfo().homedir;
  // Derived from the home directory only, with an empty environment: the variables of this process (a CI
  // runner may set XDG_DATA_HOME or a non-standard LOCALAPPDATA) cannot make the expectation diverge from the
  // standard location under the home directory that the guard computes.
  const data = defaultDataDir({ env: {}, platform: process.platform, home });
  const install = process.platform === 'win32'
    ? join(home, 'AppData', 'Local', 'Dayflow', 'collector')
    : join(home, '.local', 'share', 'dayflow', 'collector');
  const settings = join(home, '.claude', 'settings.json');
  const existedBefore = [data, install].map(path => existsSync(path));
  for (const args of [
    ['projects', '--data-dir', data],
    ['status', '--install-dir', install],
    ['telemetry', 'status', '--install-dir', sb.collector, '--settings', settings],
  ]) {
    const refused = runCollector(sb, args);
    assert.equal(refused.status, 1, args.join(' ') + ': ' + refused.text);
    assert.match(refused.text, /Refusing/);
  }
  assert.deepEqual([data, install].map(path => existsSync(path)), existedBefore, 'the real locations are unchanged');
});

test('[J0-7][R10] mentionsPath matches a whole path only: neighbours with the same prefix are not it', () => {
  const dir = 'C:\\Users\\x\\AppData\\Local\\Dayflow\\collector';
  const script = dir + '\\app\\collector.mjs';
  assert.equal(mentionsPath('conhost.exe --headless node.exe ' + script, dir, 'win32'), true);
  assert.equal(mentionsPath('"' + script + '"', dir, 'win32'), true, 'quoted');
  assert.equal(mentionsPath('node ' + dir, dir, 'win32'), true, 'at the end of the text');
  assert.equal(mentionsPath('node ' + dir + '\\', dir, 'win32'), true, 'a trailing separator');
  assert.equal(mentionsPath('node ' + dir + '2\\app\\collector.mjs', dir, 'win32'), false, 'collector2 is not collector');
  assert.equal(mentionsPath('node ' + dir + '-old\\app\\collector.mjs', dir, 'win32'), false);
  assert.equal(mentionsPath('node ' + dir.toUpperCase() + '\\APP\\COLLECTOR.MJS', dir, 'win32'), true, 'Windows paths compare case-insensitively');
  if (process.platform !== 'win32') { // POSIX path resolution is a property of the host, so this runs on POSIX hosts only
    assert.equal(mentionsPath('node /opt/Dayflow/collector/app/collector.mjs', '/opt/dayflow/collector', 'linux'), false, 'POSIX paths are case-sensitive');
    assert.equal(mentionsPath('node /opt/dayflow/collector/app/collector.mjs', '/opt/dayflow/collector', 'linux'), true);
    assert.equal(mentionsPath('node /opt/dayflow/collector2/app/collector.mjs', '/opt/dayflow/collector', 'linux'), false);
  }
  for (const bad of [undefined, null, 42]) assert.equal(mentionsPath(bad, dir, 'win32'), false);
  assert.equal(mentionsPath('anything', '', 'win32'), false);
});

test('[A1][R1] hookDataDir mirrors what the hook resolves: KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME, else the default, and only the variables under the guard', t => {
  const sb = sandbox(t);
  const absolute = join(sb.dir, 'audit-data');
  const guard = { DAYFLOW_REQUIRE_OVERRIDES: '1' };
  assert.ok(sameRoot(hookDataDir({ ...guard, DAYFLOW_AUDIT_HOME: absolute }), absolute));
  assert.ok(sameRoot(hookDataDir({ KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: absolute }), absolute));
  assert.ok(sameRoot(hookDataDir({ ...guard, KORDRUN_AUDIT_HOME: absolute, DAYFLOW_AUDIT_HOME: absolute }), absolute), 'equal values agree');
  assert.deepEqual(hookDataDir({ ...guard, DAYFLOW_AUDIT_HOME: 'relative/audit-data' }), { error: 'ERR_KORDRUN_MACHINE_INVALID' }, 'a relative path is machine.not-absolute');
  assert.deepEqual(hookDataDir({ ...guard, KORDRUN_AUDIT_HOME: absolute, DAYFLOW_AUDIT_HOME: join(sb.dir, 'other') }), { error: 'ERR_KORDRUN_MACHINE_INVALID' }, 'different values conflict');
  assert.equal(hookDataDir(guard), null, 'under the guard there is no default');
  assert.equal(hookDataDir({ KORDRUN_REQUIRE_OVERRIDES: '1' }), null, 'either guard name applies');
  const env = { LOCALAPPDATA: sb.local, XDG_DATA_HOME: join(sb.home, '.local', 'share'), APPDATA: join(sb.home, 'roaming'), XDG_CONFIG_HOME: join(sb.home, 'config') };
  const kordrun = process.platform === 'win32' ? join(sb.local, 'Kordrun', 'agent-audit') : join(env.XDG_DATA_HOME, 'kordrun', 'agent-audit');
  assert.ok(sameRoot(hookDataDir(env), kordrun), 'without the guard and without stores the Kordrun default applies');
  mkdirSync(defaultDataDir({ env }), { recursive: true });
  assert.ok(sameRoot(hookDataDir(env), defaultDataDir({ env })), 'an existing legacy default store keeps being used');
  mkdirSync(kordrun, { recursive: true });
  assert.deepEqual(hookDataDir(env), { error: 'ERR_KORDRUN_STORE_CONFLICT' }, 'two default stores are refused');
});

test('[A15] the hook and audit-store.mjs agree on the default data directory; the guard ignores a populated default', async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const dir = defaultDataDir({
    env: { LOCALAPPDATA: sb.local, XDG_DATA_HOME: join(sb.home, '.local', 'share') }, platform: process.platform, home: sb.home,
  });
  assert.ok(dir.startsWith(sb.dir), 'the default resolves inside the temporary account: ' + dir);
  create(dir).registerProject(project.root);
  const noOverride = { DAYFLOW_AUDIT_HOME: undefined, DAYFLOW_REQUIRE_OVERRIDES: undefined };
  const routed = testSession();
  assert.equal((await runHook(sb, project.root, startPayload(routed, project.root), { env: noOverride })).code, 0);
  assert.equal(open(dir).readSessionEvents(routed).length, 1, 'the hook found the same default directory');
  assert.equal(legacyOf(project.root).length, 0);
  const guarded = testSession();
  const result = await runHook(sb, project.root, startPayload(guarded, project.root), {
    env: { DAYFLOW_AUDIT_HOME: undefined, DAYFLOW_REQUIRE_OVERRIDES: '1' },
  });
  assert.equal(result.code, 0);
  assert.equal(open(dir).readSessionEvents(guarded).length, 0, 'under the guard a default location is never consulted');
  assert.equal(legacyOf(project.root).filter(event => event.session_id === guarded).length, 1);
});

test('[A7][C3] a starting collector sweeps expired unknown sessions and reports the counts, never the sessions', { timeout: 180000 }, async t => {
  const sb = sandbox(t);
  const project = makeProject(sb, 'repo', { linked: [] });
  const store = create(sb.audit);
  store.registerProject(project.root);
  const now = Date.now();
  const [expired, fresh, registered] = [testSession(), testSession(), testSession()];
  seedSession(store, sb.audit, expired, [30 * HOUR], now);
  seedSession(store, sb.audit, fresh, [HOUR], now);
  seedSession(store, sb.audit, registered, [100 * HOUR], now, { register: project.root });
  const port = await freePort();
  await startCollector(t, sb, { port });
  const health = await waitFor(async () => {
    const document = await getHealth(port);
    return document?.last_sweep ? document : null;
  }, { timeoutMs: 30000, what: 'the startup sweep' });
  assert.equal(health.last_sweep.removed_sessions, 1);
  assert.equal(health.last_sweep.removed_events, 1);
  assert.equal(store.readSessionEvents(expired).length, 0);
  assert.equal(store.readSessionEvents(fresh).length, 1);
  assert.equal(store.readSessionEvents(registered).length, 1);
  assert.equal(health.unknown_sessions, 1);
  for (const id of [expired, fresh, registered]) assert.ok(!JSON.stringify(health).includes(id));
  // R2: /health serves the count cached at the last sweep; it is not recomputed from the disk per request.
  const afterStartup = [testSession(), testSession()];
  for (const id of afterStartup) store.writeEvent(api(id, 1));
  assert.equal(store.diagnostics().unknown_sessions, 3, 'the store itself now holds three unknown sessions');
  for (let poll = 0; poll < 4; poll += 1) {
    await sleep(300);
    const later = await getHealth(port);
    assert.equal(later.unknown_sessions, 1, 'health still reports the last sweep\'s count (poll ' + poll + ')');
    assert.deepEqual(later.last_sweep, health.last_sweep);
    assert.equal(later.store?.registered_events ?? null, null, 'registered event counts are not walked per request');
  }
});

// ---------------------------------------------------------------------------------------------
// Worker process: IPC lifecycle and control endpoint (I1, A2c, J0-5)
// ---------------------------------------------------------------------------------------------
const CONTROL_HEADER = 'x-dayflow-control-token';

function startWorker(t, sb, { port, supervisorPid, ipc = true } = {}) {
  sb.spawned = true;
  const child = spawn(process.execPath, [
    join(WF, 'collector.mjs'), 'worker', '--data-dir', sb.audit, '--port', String(port), '--instance', 'worker-test',
    '--version', '1.0.0+test', '--supervisor', String(supervisorPid),
  ], {
    cwd: sb.dir, env: cliEnv(sb), windowsHide: true, detached: process.platform !== 'win32',
    stdio: ipc ? ['ignore', 'pipe', 'pipe', 'ipc'] : ['ignore', 'pipe', 'pipe'],
  });
  const worker = { child, messages: [], stderr: '' };
  child.on('message', message => worker.messages.push(message));
  child.stderr.on('data', chunk => { worker.stderr += chunk; });
  worker.exited = new Promise(accept => child.once('exit', (code, signal) => accept({ code, signal })));
  t.after(() => killTree(child));
  return worker;
}

test('[A2] a worker started without an IPC channel refuses to run (exit 1)', { timeout: 60000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  const worker = startWorker(t, sb, { port: await freePort(), supervisorPid: process.pid, ipc: false });
  assert.equal((await withTimeout(worker.exited, 30000, 'worker exit')).code, EXIT.ERROR);
  assert.match(worker.stderr, /started by its supervisor/);
});

test('[A2][I1] a worker exits 0 when its supervisor disconnects, releasing the port and keeping stored events', { timeout: 120000 }, async t => {
  const sb = sandbox(t);
  const store = create(sb.audit);
  const port = await freePort();
  const worker = startWorker(t, sb, { port, supervisorPid: process.pid });
  const health = await waitFor(() => getHealth(port), { timeoutMs: 30000, what: 'worker health' });
  assert.equal(health.instance_id, 'worker-test');
  assert.equal(health.supervisor_pid, process.pid);
  assert.equal(health.collector_version, '1.0.0+test');
  const session = testSession();
  assert.equal(await postLogs(port, otlp({ 'session.id': session })), 200);
  assert.ok(worker.messages.some(message => message.type === 'ready' && message.port === port));
  worker.child.disconnect();
  assert.equal((await withTimeout(worker.exited, 15000, 'worker exit after disconnect')).code, EXIT.OK);
  assert.equal(await getHealth(port), null);
  assert.equal(store.readSessionEvents(session).length, 1);
});

test('[A2][I1] a worker also exits 0 when the supervisor process has disappeared (ppid backstop)', { timeout: 120000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  const short = spawn(process.execPath, ['-e', '0'], { windowsHide: true, stdio: 'ignore' });
  const gone = short.pid;
  await new Promise(accept => short.once('exit', accept));
  const port = await freePort();
  const worker = startWorker(t, sb, { port, supervisorPid: gone });
  await waitFor(() => getHealth(port), { timeoutMs: 30000, what: 'worker health' });
  assert.equal((await withTimeout(worker.exited, 30000, 'worker exit after the supervisor vanished')).code, EXIT.OK);
});

test('[A3][J0-5] POST /control/stop needs the token header; a valid request stops the worker and tells the supervisor', { timeout: 120000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  mkdirSync(join(sb.audit, 'collector'));
  writeFileSync(join(sb.audit, 'collector', 'control.token'), 'secret-token-1234\n');
  const port = await freePort();
  const worker = startWorker(t, sb, { port, supervisorPid: process.pid });
  await waitFor(() => getHealth(port), { timeoutMs: 30000, what: 'worker health' });
  const control = (headers, method = 'POST') => fetch('http://127.0.0.1:' + port + '/control/stop', { method, headers, signal: AbortSignal.timeout(5000) });
  assert.equal((await control({})).status, 403);
  assert.equal((await control({ [CONTROL_HEADER]: 'wrong' })).status, 403);
  assert.equal((await control({ [CONTROL_HEADER]: 'secret-token-1234', origin: 'https://example.invalid' })).status, 403, 'browser origins are refused');
  assert.equal((await control({ [CONTROL_HEADER]: 'secret-token-1234' }, 'GET')).status, 405);
  assert.ok(await getHealth(port), 'rejected requests do not stop the worker');
  assert.equal((await fetch('http://127.0.0.1:' + port + '/control/other', { method: 'POST', headers: { [CONTROL_HEADER]: 'secret-token-1234' } })).status, 404);
  const accepted = await control({ [CONTROL_HEADER]: 'secret-token-1234' });
  assert.equal(accepted.status, 200);
  assert.equal((await withTimeout(worker.exited, 15000, 'worker exit after control stop')).code, EXIT.OK);
  assert.ok(worker.messages.some(message => message.type === 'stop'), 'the supervisor is told not to respawn');
});

// ---------------------------------------------------------------------------------------------
// Installed lifecycle with a fake scheduler and a fake collector (no OS scheduler is ever touched)
// ---------------------------------------------------------------------------------------------
const APP_FILES = ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector.mjs', 'collector-windows.mjs', 'config-json.mjs', 'machine-local.mjs'];

// A scheduler in memory and a collector that is only a real receiver with the worker's health and control
// contract. install/start/stop/status/uninstall run in-process through main(argv, deps) with explicit
// --install-dir/--data-dir/--settings, so no environment variable, default path or real task is involved.
async function fakeWorld(t) {
  const sb = sandbox(t);
  const world = {
    sb, base: 'DayflowTest-' + randomUUID().slice(0, 8), port: await freePort(), tasks: new Map(), calls: [], killed: [],
    installDir: join(sb.dir, 'install'), dataDir: sb.audit, settings: join(sb.home, 'claude', 'settings.json'),
    sourceDir: WF, version: collectorVersion(WF), lastEvent: null, receiver: null, starting: null, startedAt: null,
    token: randomUUID(), out: [], err: [], failCreate: false,
  };
  const document = () => ({
    collector_version: world.version, instance_id: 'fake-instance', data_dir_id: dataDirId(world.dataDir), port: world.port,
    pid: process.pid, supervisor_pid: process.pid, started_at: world.startedAt, received_batches: 0, stored_events: 0,
    rejected_batches: 0, last_event_at: world.lastEvent, unknown_sessions: 0,
  });
  world.startCollector = () => {
    if (world.receiver || world.starting) return;
    world.starting = (async () => {
      mkdirSync(join(world.dataDir, 'collector'), { recursive: true });
      writeFileSync(join(world.dataDir, 'collector', 'control.token'), world.token + '\n');
      world.startedAt = new Date().toISOString();
      world.receiver = await startServer({
        port: world.port, sink() {}, health: document,
        control: async ({ method, url, headers }) => {
          if (url !== '/control/stop') return null;
          if (method !== 'POST' || headers[CONTROL_HEADER] !== world.token) return { status: 403, body: {} };
          setImmediate(() => world.stopCollector());
          return { status: 200, body: { stopping: true } };
        },
      });
    })().finally(() => { world.starting = null; });
  };
  world.stopCollector = async () => {
    await world.starting;
    const receiver = world.receiver;
    world.receiver = null;
    await receiver?.close();
  };
  t.after(() => world.stopCollector());
  const field = (xml, name) => xmlTags(xml, name)[0] ?? '';
  world.scheduler = {
    create(name, xml) {
      assert.ok(name.startsWith('DayflowTest-') && !name.includes('\\'), 'the fake scheduler refuses ' + name);
      world.calls.push(['create', name]);
      if (world.failCreate) throw new Error('create failed');
      world.tasks.set(name, { xml, enabled: true });
    },
    run(name) {
      world.calls.push(['run', name]);
      const task = world.tasks.get(name);
      assert.ok(task, 'run of a missing task ' + name);
      if (task.enabled) world.startCollector();
    },
    end(name) { world.calls.push(['end', name]); },
    enable(name) { world.calls.push(['enable', name]); world.tasks.get(name).enabled = true; },
    disable(name) { world.calls.push(['disable', name]); world.tasks.get(name).enabled = false; },
    remove(name) { world.calls.push(['remove', name]); world.tasks.delete(name); },
    query(name) {
      const task = world.tasks.get(name);
      if (!task) return { exists: false };
      return { exists: true, enabled: task.enabled, actionCommand: (field(task.xml, 'Command') + ' ' + field(task.xml, 'Arguments')).trim() };
    },
    list: prefix => [...world.tasks.keys()].filter(name => name.startsWith(prefix)),
  };
  world.exec = (file, args = []) => {
    if (/taskkill/i.test(file)) world.killed.push([file, ...args]);
    if (file !== 'git' && args.includes('--version')) return process.version;
    return '';
  };
  // R1: the hook resolves the data directory from DAYFLOW_AUDIT_HOME, and install refuses a data directory
  // the hooks would not find. By default the variable equals the data directory passed with --data-dir;
  // pass { auditHome } (a path, or undefined to leave it unset) to simulate a mismatch.
  world.run = async (args, options = {}) => {
    const { locations = true } = options;
    const auditHome = 'auditHome' in options ? options.auditHome : world.dataDir;
    world.out.length = 0;
    world.err.length = 0;
    const saved = process.env.DAYFLOW_AUDIT_HOME;
    if (auditHome === undefined) delete process.env.DAYFLOW_AUDIT_HOME; else process.env.DAYFLOW_AUDIT_HOME = auditHome;
    try {
      const code = await collectorMain([...args, ...(locations ? ['--install-dir', world.installDir, '--data-dir', world.dataDir, '--settings', world.settings] : [])], {
        scheduler: world.scheduler, platform: 'win32', exec: world.exec, waitMs: 8000, sourceDir: world.sourceDir,
        out: line => world.out.push(line), err: line => world.err.push(line),
      });
      return { code, out: world.out.join('\n'), err: world.err.join('\n'), text: [...world.out, ...world.err].join('\n') };
    } finally {
      if (saved === undefined) delete process.env.DAYFLOW_AUDIT_HOME; else process.env.DAYFLOW_AUDIT_HOME = saved;
    }
  };
  world.install = () => world.run(['install', '--port', String(world.port), '--task-name', world.base]);
  world.task = () => world.tasks.get(world.base + '-b');
  world.installFile = join(world.installDir, 'install.json');
  world.config = () => JSON.parse(readFileSync(world.installFile, 'utf8'));
  world.hash = file => sha(readFileSync(join(world.installDir, 'app', file)));
  world.writeSettings = settings => {
    mkdirSync(dirname(world.settings), { recursive: true });
    writeFileSync(world.settings, JSON.stringify(settings, null, 2) + '\n');
  };
  world.readSettings = () => JSON.parse(readFileSync(world.settings, 'utf8'));
  return world;
}
const callsOf = (world, kind) => world.calls.filter(call => call[0] === kind).length;
const testTaskXml = (world, name, scriptPath) => taskXml({
  taskName: name, userId: 'X\\Y', command: 'C:\\Windows\\System32\\conhost.exe',
  args: ['--headless', 'node.exe', scriptPath], endBoundary: new Date(Date.now() + 3600 * 1000),
});
const sourceCopy = (world, suffix) => {
  const dir = join(world.sb.dir, 'source-' + suffix);
  mkdirSync(dir);
  for (const file of APP_FILES) writeFileSync(join(dir, file), readFileSync(join(WF, file)));
  writeFileSync(join(dir, 'collector.mjs'), readFileSync(join(WF, 'collector.mjs'), 'utf8') + '\n// update ' + suffix + '\n');
  return dir;
};

test('[A4][A17] install copies the app out of the checkout, registers the -b task with a bounded two-trigger XML and repeats as a no-op', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  const first = await w.install();
  assert.equal(first.code, 0, first.text);
  assert.match(first.out, /Next: register/);
  const config = w.config();
  assert.equal(config.task_name, w.base + '-b');
  assert.deepEqual(config.task_candidates, [w.base + '-a', w.base + '-b']);
  assert.equal(config.port, w.port);
  assert.ok(sameRoot(config.data_dir, w.dataDir));
  assert.equal(config.node_path, process.execPath, 'the stable invocation path is recorded (J0-7)');
  assert.equal(config.version, collectorVersion(WF));
  assert.equal(config.settings_path, w.settings);
  for (const file of APP_FILES) assert.deepEqual(readFileSync(join(w.installDir, 'app', file)), readFileSync(join(WF, file)), file);
  assert.deepEqual([...w.tasks.keys()], [w.base + '-b']);
  const xml = w.task().xml;
  assert.equal(xmlTags(xml, 'LogonTrigger').length, 1);
  assert.equal(xmlTags(xml, 'TimeTrigger').length, 1);
  assert.equal(xmlTags(xml, 'EndBoundary').length, 2);
  for (const end of xmlTags(xml, 'EndBoundary')) assert.ok(Date.parse(end) - Date.now() <= 2 * 3600 * 1000, 'EndBoundary within now+2h');
  assert.deepEqual(xmlTags(xml, 'DeleteExpiredTaskAfter'), ['PT0S']);
  assert.match(win32.basename(xmlTags(xml, 'Command')[0]).toLowerCase(), /^conhost\.exe$/);
  const args = xmlTags(xml, 'Arguments')[0];
  assert.ok(args.includes('--headless') && args.toLowerCase().includes(join(w.installDir, 'app', 'collector.mjs').toLowerCase()));
  assert.ok(!xml.toLowerCase().includes(WF.toLowerCase()), 'the task never references the source checkout');
  assert.equal((await getHealth(w.port)).collector_version, config.version);
  const before = Object.fromEntries(APP_FILES.map(file => [file, w.hash(file)]));
  const again = await w.install();
  assert.equal(again.code, 0, again.text);
  assert.match(again.out, /already installed/);
  assert.equal(callsOf(w, 'create'), 1, 'the same version creates no second task');
  assert.deepEqual([...w.tasks.keys()], [w.base + '-b']);
  assert.deepEqual(Object.fromEntries(APP_FILES.map(file => [file, w.hash(file)])), before);
});

test('[A4] a newer version is swapped in after a graceful stop; a failing swap rolls the old copy and record back', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  const original = readFileSync(w.installFile, 'utf8');
  const originalHash = w.hash('collector.mjs');
  const update = sourceCopy(w, 'one');
  w.sourceDir = update;
  w.version = collectorVersion(update);
  const updated = await w.install();
  assert.equal(updated.code, 0, updated.text);
  assert.equal(w.config().version, w.version);
  assert.notEqual(w.hash('collector.mjs'), originalHash);
  assert.deepEqual(readFileSync(join(w.installDir, 'app', 'collector.mjs')), readFileSync(join(update, 'collector.mjs')));
  assert.equal(existsSync(join(w.installDir, 'app.old')), false);
  assert.equal(existsSync(join(w.installDir, 'app.new')), false);
  assert.deepEqual(w.killed, [], 'the old collector stopped through its control endpoint, not a kill');
  assert.equal((await getHealth(w.port)).collector_version, w.version, 'the new version is running');
  const afterUpdate = readFileSync(w.installFile, 'utf8');
  assert.notEqual(afterUpdate, original);
  const failing = sourceCopy(w, 'two');
  w.sourceDir = failing;
  w.version = collectorVersion(failing);
  w.failCreate = true;
  const mark = w.calls.length;
  const failed = await installOutcome(w);
  assert.ok(failed.failed && /create failed/.test(failed.message), 'the install reports the scheduler failure: ' + JSON.stringify(failed));
  const afterFailure = w.calls.slice(mark);
  const failedAt = afterFailure.findIndex(call => call[0] === 'create');
  assert.ok(failedAt >= 0, 'the failing create was attempted');
  assert.ok(afterFailure.slice(failedAt + 1).some(call => call[0] === 'run' && call[1] === w.base + '-b'),
    'R5: the previous task is run again after the rollback: ' + JSON.stringify(afterFailure));
  assert.ok(await waitFor(() => getHealth(w.port), { timeoutMs: 10000, what: 'the previous collector running again' }), 'R5: the previous collector is back');
  assert.equal(readFileSync(w.installFile, 'utf8'), afterUpdate, 'install.json is restored');
  assert.deepEqual(readFileSync(join(w.installDir, 'app', 'collector.mjs')), readFileSync(join(update, 'collector.mjs')), 'the previous app is restored');
  for (const leftover of ['app.old', 'app.new']) assert.equal(existsSync(join(w.installDir, leftover)), false, leftover);
});

// A failed install either throws the scheduler error or reports a non-zero exit; both are failures.
async function installOutcome(world) {
  const outcome = await attempt(() => world.install());
  if (outcome.error) return { failed: true, message: outcome.error.message };
  return { failed: outcome.result.code !== 0, code: outcome.result.code, message: outcome.result.text };
}

test('[A4][R5] a failing first install leaves nothing installed: no install.json, no task, status says not installed', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  w.failCreate = true;
  const failed = await installOutcome(w);
  assert.ok(failed.failed && /create failed/.test(failed.message), JSON.stringify(failed));
  assert.equal(existsSync(w.installFile), false, 'install.json is removed by the rollback');
  assert.equal(existsSync(join(w.installDir, 'app')), false, 'the app copy is removed too');
  assert.deepEqual([...w.tasks.keys()], []);
  assert.equal(callsOf(w, 'run'), 0, 'with nothing to restore, no task is started');
  const status = await w.run(['status']);
  assert.equal(status.code, EXIT.NOT_INSTALLED, status.text);
  assert.match(status.out, /Installed: no/);
  w.failCreate = false;
  const retried = await w.install();
  assert.equal(retried.code, 0, 'a clean retry installs normally: ' + retried.text);
  assert.ok(w.task());
});

test('[A1][R1] install refuses a data directory the hooks would not find, naming DAYFLOW_AUDIT_HOME, and installs nothing', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  const elsewhere = join(w.sb.dir, 'some-other-data');
  for (const [label, auditHome] of [['a different DAYFLOW_AUDIT_HOME', elsewhere], ['an unset DAYFLOW_AUDIT_HOME under the guard', undefined]]) {
    const refused = await w.run(['install', '--port', String(w.port), '--task-name', w.base], { auditHome });
    assert.equal(refused.code, EXIT.ERROR, label + ': ' + refused.text);
    assert.match(refused.text, /DAYFLOW_AUDIT_HOME/, label);
    assert.match(refused.text, /audit hooks would not find the data/, label);
    assert.match(refused.text, /KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME/, label);
    // Review M4: the environment value is never printed (the hook side is named by its source label); the
    // --data-dir flag value the user passed is echoed back.
    assert.ok(!refused.text.includes(elsewhere), label + ': no value from the environment');
    if (auditHome) assert.match(refused.text, /resolved from env:DAYFLOW_AUDIT_HOME/, label);
    assert.ok(refused.text.includes(w.dataDir), label + ': the flag value is echoed');
    assert.match(refused.text, /Nothing was installed/, label);
    assert.equal(existsSync(w.installDir), false, label + ': the install directory was not created');
    assert.equal(existsSync(w.dataDir), false, label + ': the data directory was not created');
    assert.deepEqual([...w.tasks.keys()], [], label + ': no task');
    assert.equal(callsOf(w, 'create'), 0, label);
    assert.equal(w.receiver, null, label + ': no collector was started');
  }
  assert.equal(existsSync(elsewhere), false, 'the unrelated directory was not created either');
  const accepted = await w.run(['install', '--port', String(w.port), '--task-name', w.base], { auditHome: w.dataDir });
  assert.equal(accepted.code, 0, 'the matching variable installs: ' + accepted.text);
  assert.ok(sameRoot(w.config().data_dir, w.dataDir));
});

test('[C2][rename] install refuses while a legacy-named collector task exists (injected scheduler) and installs nothing', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  // The legacy names are injected test names; the real Dayflow names are never queried under the guard.
  const legacy = w.base + '-legacy';
  w.tasks.set(legacy, { xml: testTaskXml(w, legacy, 'C:\\elsewhere\\collector.mjs'), enabled: true });
  const warnings = [];
  const code = await collectorInstall({
    installDir: w.installDir, dataDir: w.dataDir, port: w.port, settingsPath: null,
    candidates: candidateTaskNames(w.base), legacyCandidates: [legacy],
  }, {
    scheduler: w.scheduler, platform: 'win32', exec: w.exec, waitMs: 2000, sourceDir: w.sourceDir,
    env: { DAYFLOW_REQUIRE_OVERRIDES: '1', DAYFLOW_AUDIT_HOME: w.dataDir }, out: () => {}, warn: line => warnings.push(line),
  });
  assert.equal(code, EXIT.ERROR);
  assert.match(warnings.join('\n'), /legacy collector task .* exists/);
  assert.match(warnings.join('\n'), /nothing was installed/);
  assert.equal(existsSync(w.installDir), false);
  assert.equal(existsSync(w.dataDir), false);
  assert.equal(callsOf(w, 'create') + callsOf(w, 'run') + callsOf(w, 'enable') + callsOf(w, 'disable') + callsOf(w, 'remove'), 0, 'the legacy task was only queried');
  assert.ok(w.tasks.get(legacy).enabled, 'the legacy task is untouched');
  assert.equal(w.receiver, null, 'no second collector was started');
  // Without a guard the real legacy names are the default check (queried through the injected scheduler only).
  const queried = [];
  const probeOnly = { query: name => { queried.push(name); return { exists: true }; } };
  const unguarded = await collectorInstall({ installDir: w.installDir, dataDir: w.dataDir, port: w.port, candidates: candidateTaskNames(w.base) },
    { scheduler: probeOnly, platform: 'win32', out: () => {}, warn: () => {}, env: {
      KORDRUN_AUDIT_HOME: w.dataDir, DAYFLOW_AUDIT_HOME: w.dataDir, KORDRUN_MACHINE_FILE: join(w.sb.dir, 'absent-machine.json'),
      LOCALAPPDATA: w.sb.local, APPDATA: join(w.sb.home, 'roaming'), XDG_DATA_HOME: join(w.sb.home, 'data'), XDG_CONFIG_HOME: join(w.sb.home, 'config'),
    } });
  assert.equal(unguarded, EXIT.ERROR);
  assert.deepEqual(queried, [LEGACY_TASK_NAMES[0]]);
  assert.equal(existsSync(w.installDir), false);
});

test('[C2][rename] install refuses when the hooks cannot resolve a user store (conflicting variables) and names both variables', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  const saved = process.env.KORDRUN_AUDIT_HOME;
  process.env.KORDRUN_AUDIT_HOME = join(w.sb.dir, 'canary-kordrun-home');
  try {
    const refused = await w.run(['install', '--port', String(w.port), '--task-name', w.base]);
    assert.equal(refused.code, EXIT.ERROR, refused.text);
    assert.match(refused.text, /ERR_KORDRUN_MACHINE_INVALID/);
    assert.match(refused.text, /KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME/);
    assert.match(refused.text, /Nothing was installed/);
    assert.equal(existsSync(w.installDir), false);
    assert.equal(callsOf(w, 'create'), 0);
  } finally {
    if (saved === undefined) delete process.env.KORDRUN_AUDIT_HOME; else process.env.KORDRUN_AUDIT_HOME = saved;
  }
  process.env.KORDRUN_AUDIT_HOME = w.dataDir;
  try {
    const agreeing = await w.run(['install', '--port', String(w.port), '--task-name', w.base]);
    assert.equal(agreeing.code, 0, 'equal KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME install: ' + agreeing.text);
  } finally {
    if (saved === undefined) delete process.env.KORDRUN_AUDIT_HOME; else process.env.KORDRUN_AUDIT_HOME = saved;
  }
});

test('[rename] health detection accepts both the kordrun-agent-audit and the legacy dayflow-agent-audit identity', async t => {
  for (const service of ['kordrun-agent-audit', 'dayflow-agent-audit', 'other-service']) {
    const server = createHttpServer((request, response) => {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ service, schema_version: 1, data_dir_id: 'x' }));
    });
    await new Promise(accept => server.listen(0, '127.0.0.1', accept));
    try {
      const health = await probeHealth(server.address().port);
      if (service === 'other-service') assert.equal(health, null);
      else assert.equal(health?.service, service);
    } finally { await new Promise(accept => server.close(accept)); }
  }
});

test('[A4][R1] status notes a data directory that hooks do not resolve, and is quiet when they agree', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  const agreeing = await w.run(['status']);
  assert.equal(agreeing.code, 0, agreeing.text);
  assert.ok(!/DAYFLOW_AUDIT_HOME/.test(agreeing.text), 'no note when the hook-resolved directory is the installed one');
  for (const auditHome of [join(w.sb.dir, 'another-data'), undefined]) {
    const noted = await w.run(['status'], { auditHome });
    assert.match(noted.out, /DAYFLOW_AUDIT_HOME/, String(auditHome));
    if (auditHome) assert.ok(!noted.out.includes(auditHome), 'review M4: the status note names the source, not the value');
    const json = JSON.parse((await w.run(['status', '--json'], { auditHome })).out);
    assert.equal(json.installed_version, w.version, 'the rest of the report is unaffected');
    if (auditHome) assert.ok(sameRoot(json.hook_data_dir, auditHome), 'the report names the directory the hooks resolve');
    if (auditHome) assert.equal(json.hook_data_dir_source, 'env:DAYFLOW_AUDIT_HOME');
  }
  // When the hook resolves the installed directory there is nothing to report: no field and no note.
  const agreeingJson = JSON.parse((await w.run(['status', '--json'])).out);
  assert.equal(agreeingJson.hook_data_dir, undefined);
  assert.ok(!/DAYFLOW_AUDIT_HOME/.test(JSON.stringify(agreeingJson)), 'no DAYFLOW_AUDIT_HOME note in the agreeing case');
});

test('[A6][R6] telemetry setup with no settings directory fails with a clear message and writes nothing', { timeout: 120000 }, async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  assert.equal(existsSync(dirname(w.settings)), false, 'precondition: Claude never ran, so its settings directory is absent');
  // The CLI wrapper prints an error's message and exits 1; in-process the same condition may surface as a
  // rejected promise or as exit code 1. Either way the message must name --settings and show no stack.
  const outcome = await attempt(() => w.run(['telemetry', 'setup', '--port', String(w.port)]));
  const text = outcome.error ? outcome.error.message : outcome.result.text;
  if (!outcome.error) assert.equal(outcome.result.code, EXIT.ERROR, text);
  else assert.equal(outcome.error.code, 'SETTINGS_DIR_MISSING');
  assert.match(text, /--settings/, 'the message tells the user how to point setup at the right file');
  assert.doesNotMatch(text, /\n\s+at .*\.mjs:\d+/, 'no stack trace');
  assert.equal(existsSync(dirname(w.settings)), false, 'the settings directory was not created');
  assert.equal(existsSync(w.settings), false);
  assert.equal(existsSync(join(w.dataDir, 'collector', 'telemetry-setup.json')), false, 'no key record was written');
  const status = JSON.parse((await w.run(['telemetry', 'status'])).out);
  assert.equal(status.configured, false);
});

test('[A10][X1] plain status shows the pending-update warning exactly once while a telemetry setup update is pending, and not after setup is rerun', { timeout: 120000 }, async t => {
  const PENDING = 'A previous telemetry setup update did not complete; rerun telemetry setup or telemetry revert.';
  const count = text => text.split(PENDING).length - 1;
  // Plain status reads process.env; keep the run independent of inherited telemetry variables.
  const saved = { ...process.env };
  for (const key of Object.keys(process.env)) if (key === 'CLAUDE_CODE_ENABLE_TELEMETRY' || key === 'CLAUDE_CONFIG_DIR' || key.startsWith('OTEL_')) delete process.env[key];
  t.after(() => { for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key]; Object.assign(process.env, saved); });
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  w.writeSettings(original());
  const recordPath = join(w.dataDir, 'collector', 'telemetry-setup.json');
  const setup = port => w.run(['telemetry', 'setup', '--port', String(port)]);
  let portA = await freePort();
  while (portA === w.port) portA = await freePort();
  const first = await setup(portA);
  assert.equal(first.code, 0, first.text);
  const clean = await w.run(['status']);
  assert.equal(count(clean.out), 0, 'no pending update yet:\n' + clean.out);
  // Interrupt the update to the installed port after the settings were replaced but before the record was finalized.
  const injection = failNextRenameTo(t, recordPath, { skip: 1 });
  const outcome = await attempt(() => setup(w.port));
  injection.restore();
  assert.equal(injection.state.failures, 1, 'the injected EPERM fired on the final record write');
  assert.equal(outcome.error?.code, 'RECORD_NOT_FINALIZED', String(outcome.error?.message ?? JSON.stringify(outcome.result)));
  // Guard the state itself: the JSON report must show the pending record, with the warning once (a fix must not
  // also copy it into report.notes, which are part of the JSON).
  const pendingJson = await w.run(['status', '--json']);
  assert.equal(JSON.parse(pendingJson.out).telemetry?.record_pending, true, 'precondition: the update is pending:\n' + pendingJson.out);
  assert.equal(count(pendingJson.out), 1, 'the JSON report carries the warning exactly once:\n' + pendingJson.out);
  const pending = await w.run(['status']);
  assert.equal(count(pending.out), 1, 'plain status must show the pending-update warning exactly once:\n' + pending.out);
  assert.equal(count(pending.err), 0, 'the warning is part of the status output, not an extra error line');
  assert.equal(pending.code, clean.code, 'a pending update does not change the status exit code');
  assert.ok(!pending.text.includes('secret-marker'), 'no settings value is printed');
  const rerun = await setup(w.port);
  assert.equal(rerun.code, 0, rerun.text);
  const done = await w.run(['status']);
  assert.equal(count(done.out), 0, 'the warning is gone once setup was rerun:\n' + done.out);
  assert.equal(done.code, clean.code, 'the exit code is the same as without a pending update');
  assert.ok(!done.text.includes('secret-marker'));
});

test('[A16][R10] only a task that runs this install directory is ours: a sibling path prefix is not, and casing counts on POSIX hosts only', { timeout: 120000 }, async t => {
  const sibling = await fakeWorld(t);
  const siblingScript = join(sibling.sb.dir, 'install2', 'app', 'collector.mjs');
  sibling.scheduler.create(sibling.base + '-a', testTaskXml(sibling, sibling.base + '-a', siblingScript));
  const kept = await sibling.install();
  assert.equal(kept.code, 0, kept.text);
  assert.deepEqual([...sibling.tasks.keys()].sort(), [sibling.base + '-a', sibling.base + '-b'], 'install2 is not install: left alone');
  assert.match(kept.err, /does not run this install/);
  assert.equal((await sibling.run(['uninstall'])).code, 0);
  assert.deepEqual([...sibling.tasks.keys()], [sibling.base + '-a'], 'uninstall does not remove the neighbour either');
  const dashed = await fakeWorld(t);
  dashed.scheduler.create(dashed.base + '-a', testTaskXml(dashed, dashed.base + '-a', join(dashed.sb.dir, 'install-old', 'app', 'collector.mjs')));
  assert.equal((await dashed.install()).code, 0);
  assert.ok(dashed.tasks.has(dashed.base + '-a'), 'install-old is not install');
  const cased = await fakeWorld(t);
  const upper = join(cased.installDir, 'app', 'collector.mjs').toUpperCase();
  cased.scheduler.create(cased.base + '-a', testTaskXml(cased, cased.base + '-a', upper));
  assert.equal((await cased.install()).code, 0);
  // Ownership compares paths the way the host does: case-insensitively on Windows only. Elsewhere an
  // upper-cased path is a different path, so the task is not ours and must be left alone.
  if (process.platform === 'win32') assert.ok(!cased.tasks.has(cased.base + '-a'), 'Windows paths compare case-insensitively: this task is ours');
  else assert.ok(cased.tasks.has(cased.base + '-a'), 'POSIX paths are case-sensitive: an upper-cased path is not this install');
});

test('[A16][M8] install keeps exactly one task and removes the other candidate only when it is ours', { timeout: 120000 }, async t => {
  const ours = await fakeWorld(t);
  const script = join(ours.installDir, 'app', 'collector.mjs');
  ours.scheduler.create(ours.base + '-a', testTaskXml(ours, ours.base + '-a', script));
  const installed = await ours.install();
  assert.equal(installed.code, 0, installed.text);
  assert.deepEqual([...ours.tasks.keys()], [ours.base + '-b'], 'our other candidate is removed');
  assert.ok(ours.calls.some(call => call[0] === 'remove' && call[1] === ours.base + '-a'));
  const foreign = await fakeWorld(t);
  foreign.scheduler.create(foreign.base + '-a', testTaskXml(foreign, foreign.base + '-a', 'C:\\elsewhere\\collector.mjs'));
  const kept = await foreign.install();
  assert.equal(kept.code, 0, kept.text);
  assert.deepEqual([...foreign.tasks.keys()].sort(), [foreign.base + '-a', foreign.base + '-b']);
  assert.match(kept.err, /does not run this install/, 'a task that is not ours is reported and left alone');
  const removal = await foreign.run(['uninstall']);
  assert.equal(removal.code, 0, removal.text);
  assert.deepEqual([...foreign.tasks.keys()], [foreign.base + '-a'], 'uninstall removes only what is ours');
  assert.match(removal.out, /does not run this install; it was left unchanged/);
  const both = await fakeWorld(t);
  assert.equal((await both.install()).code, 0);
  both.scheduler.create(both.base + '-a', testTaskXml(both, both.base + '-a', join(both.installDir, 'app', 'collector.mjs')));
  assert.equal((await both.run(['uninstall'])).code, 0);
  assert.deepEqual([...both.tasks.keys()], [], 'uninstall leaves no candidate of ours behind');
});

test('[A3][A4] stop disables and stops, start re-enables, and every state has its documented status exit code and wording', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  const missing = await w.run(['status']);
  assert.equal(missing.code, EXIT.NOT_INSTALLED);
  assert.match(missing.out, /Installed: no/);
  assert.equal((await w.run(['start'])).code, EXIT.NOT_INSTALLED);
  assert.equal((await w.run(['stop'])).code, EXIT.NOT_INSTALLED);
  assert.equal((await w.install()).code, 0);
  const healthy = await w.run(['status']);
  assert.equal(healthy.code, EXIT.OK, healthy.text);
  assert.match(healthy.out, /Health: healthy/);
  assert.match(healthy.out, /No events received since start/);
  assert.match(healthy.out, /Running does not prove events are arriving/);
  const json = JSON.parse((await w.run(['status', '--json'])).out);
  assert.equal(json.exit, 0);
  assert.equal(json.healthy, true);
  assert.equal(json.task.enabled, true);
  assert.equal(json.stale_install, false);
  assert.equal(json.node.ok, true);
  assert.equal(json.installed_version, w.version);
  w.lastEvent = new Date(Date.now() - 30000).toISOString();
  assert.match((await w.run(['status'])).out, /Last event \d+ s ago\. Running does not prove events are arriving/);
  const stopped = await w.run(['stop']);
  assert.equal(stopped.code, 0, stopped.text);
  assert.match(stopped.out, /stays disabled until start/);
  assert.equal(w.task().enabled, false);
  assert.equal(w.receiver, null);
  assert.equal(await getHealth(w.port), null);
  assert.equal((await w.run(['stop'])).code, 0, 'stop is idempotent');
  const idle = await w.run(['status']);
  assert.equal(idle.code, EXIT.STOPPED_OR_UNHEALTHY, idle.text);
  assert.match(idle.out, /disabled/);
  assert.match(idle.out, /run start/);
  assert.match(idle.out, /no collector for this data directory/);
  const started = await w.run(['start']);
  assert.equal(started.code, 0, started.text);
  assert.equal(w.task().enabled, true);
  assert.ok(await getHealth(w.port));
  assert.equal((await w.run(['start'])).code, 0, 'start is idempotent');
  assert.equal((await w.run(['status'])).code, 0);
  w.tasks.clear();
  const orphaned = await w.run(['start']);
  assert.equal(orphaned.code, EXIT.STOPPED_OR_UNHEALTHY);
  assert.match(orphaned.err, /task is missing/);
  assert.match((await w.run(['status'])).out, /scheduled task is missing/);
});

test('[A4] status gives actionable notes for a missing node, a stale install, a foreign port holder, another data directory and a layout mismatch', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  await w.stopCollector();
  const original = readFileSync(w.installFile, 'utf8');
  const edit = changes => writeFileSync(w.installFile, JSON.stringify({ ...JSON.parse(original), ...changes }, null, 2) + '\n');
  edit({ node_path: join(w.sb.dir, 'missing', 'node.exe') });
  const noNode = await w.run(['status']);
  assert.match(noNode.out, /not found at .*node\.exe; reinstall/);
  assert.equal(noNode.code, EXIT.STOPPED_OR_UNHEALTHY);
  edit({ version: '1.0.0+stale0000000' });
  const stale = await w.run(['status']);
  assert.match(stale.out, /differs from this checkout; rerun install/);
  assert.equal(JSON.parse((await w.run(['status', '--json'])).out).stale_install, true);
  writeFileSync(w.installFile, original);
  const foreign = createHttpServer((request, response) => response.end('not dayflow'));
  await new Promise(accept => foreign.listen(w.port, '127.0.0.1', accept));
  try {
    const held = await w.run(['status']);
    assert.equal(held.code, EXIT.STOPPED_OR_UNHEALTHY);
    assert.match(held.out, /held by another process; reinstall with install --port/);
  } finally { await new Promise(accept => foreign.close(accept)); }
  const other = await startServer({ port: w.port, sink() {}, health: () => ({ data_dir_id: 'ffffffffffffffffffff', collector_version: 'other' }) });
  try {
    const another = await w.run(['status']);
    assert.equal(another.code, EXIT.STOPPED_OR_UNHEALTHY);
    assert.match(another.out, /Another Dayflow receiver .* answers on port .*reinstall with install --port/);
  } finally { await other.close(); }
  writeFileSync(join(w.dataDir, 'layout.json'), JSON.stringify({ layout_version: 99 }));
  const mismatch = await w.run(['status']);
  assert.match(mismatch.out, /layout is not 1; this collector refuses to start \(exit 4\)/);
  assert.equal(JSON.parse((await w.run(['status', '--json'])).out).data.layout, 'mismatch');
  assert.equal((await w.run(['projects'])).code, EXIT.LAYOUT_MISMATCH);
  const project = makeProject(w.sb, 'repo', { linked: [] });
  assert.equal((await w.run(['register', project.root])).code, EXIT.LAYOUT_MISMATCH);
  writeFileSync(join(w.dataDir, 'layout.json'), JSON.stringify({ layout_version: 1 }));
  assert.match((await w.run(['status'])).out, /No registered repositories/);
});

test('[A7][I4] register, status and telemetry setup list every worktree and flag the ones without routing support', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  w.writeSettings({ theme: 'dark' }); // Claude's settings directory exists for any account that has used it.
  const project = makeProject(w.sb, 'repo', { oldWorktree: true });
  const registered = await w.run(['register', project.root]);
  assert.equal(registered.code, 0, registered.text);
  const unrouted = /sessions in these worktrees will be unknown and deleted after 24 h until they contain the collector-aware hook code/;
  for (const command of [['register', project.root], ['status'], ['telemetry', 'setup', '--port', String(w.port)]]) {
    const result = await w.run(command);
    const lines = result.out.split('\n');
    assert.equal(result.code, 0, result.text);
    assert.ok(lines.some(line => /\[routing\]/.test(line) && line.toLowerCase().includes(project.root.toLowerCase())), command[0] + ': main worktree');
    assert.ok(lines.some(line => /\[routing\]/.test(line) && line.toLowerCase().includes(project.worktrees['wt-a'].toLowerCase())), command[0] + ': linked worktree');
    assert.ok(lines.some(line => /\[no routing\]/.test(line) && line.toLowerCase().includes(project.worktrees.old.toLowerCase())), command[0] + ': old worktree');
    assert.match(result.out, unrouted);
    assert.ok(!/No registered repositories/.test(result.out));
  }
});

test('[A3] a normal IgnoreNew refusal is not reported as a task failure, other last results are', async t => {
  const w = await fakeWorld(t);
  assert.equal((await w.install()).code, 0);
  const config = w.config();
  const base = { installed: config, installDir: w.installDir, dataDir: w.dataDir, port: w.port };
  const normal = [];
  for (const lastResult of ['0', '267009', '267011', '-2147020576']) {
    const { report } = await collectorStatus(base, {
      scheduler: { query: () => ({ exists: true, enabled: true, actionCommand: '', lastResult }) }, platform: 'win32', exec: w.exec,
    });
    normal.push(report.task.last_result_normal);
  }
  assert.deepEqual(normal, [true, true, true, true]);
  const { report } = await collectorStatus(base, {
    scheduler: { query: () => ({ exists: true, enabled: true, actionCommand: '', lastResult: '-2147024894' }) }, platform: 'win32', exec: w.exec,
  });
  assert.equal(report.task.last_result_normal, false);
});

test('[A6][A10][M4] telemetry setup needs an install, refuses conflicts by key name only, prints the documented statements and is repeatable', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  const unrelated = { theme: 'dark', env: { ZZ_UNRELATED: '1', ANTHROPIC_AUTH_TOKEN: 'secret-marker' } };
  w.writeSettings(unrelated);
  const before = readFileSync(w.settings, 'utf8');
  const early = await w.run(['telemetry', 'setup', '--port', String(w.port)]);
  assert.equal(early.code, EXIT.NOT_INSTALLED);
  assert.match(early.err, /Install the collector first/);
  assert.equal(readFileSync(w.settings, 'utf8'), before);
  assert.equal((await w.install()).code, 0);
  w.writeSettings({ ...unrelated, env: { ...unrelated.env, OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=secret-marker' } });
  const conflicted = readFileSync(w.settings, 'utf8');
  const refused = await w.run(['telemetry', 'setup', '--port', String(w.port)]);
  assert.equal(refused.code, EXIT.ERROR);
  assert.match(refused.err, /OTEL_EXPORTER_OTLP_HEADERS/);
  assert.ok(!refused.text.includes('secret-marker'), 'values are never printed');
  assert.equal(readFileSync(w.settings, 'utf8'), conflicted);
  w.writeSettings(unrelated);
  const done = await w.run(['telemetry', 'setup', '--port', String(w.port)]);
  assert.equal(done.code, 0, done.text);
  assert.ok(!done.text.includes('secret-marker'));
  assert.match(done.out, new RegExp('All Claude CLI and VS Code sessions started after a full restart under this account export token metadata to 127\\.0\\.0\\.1:' + w.port));
  assert.match(done.out, /others are deleted within 24 h, counts only/);
  assert.match(done.out, /This overrides the manual 4319/);
  assert.match(done.out, /Collector downtime may lose events/);
  assert.match(done.out, /no repository is registered/);
  assert.match(done.out, /Managed settings status is unknown/);
  const configured = w.readSettings();
  assert.equal(configured.env.ZZ_UNRELATED, '1');
  for (const key of MANAGED_KEYS) assert.equal(configured.env[key], telemetryEnv(w.port)[key], key);
  assert.match((await w.run(['telemetry', 'setup', '--port', String(w.port)])).out, /No change/);
  const otherPort = await freePort();
  const moved = await w.run(['telemetry', 'setup', '--port', String(otherPort)]);
  assert.equal(moved.code, 0, moved.text);
  assert.match(moved.out, /differs from the installed collector port/);
  assert.equal(w.readSettings().env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT, 'http://127.0.0.1:' + otherPort + '/v1/logs');
  assert.equal((await w.run(['telemetry', 'setup', '--port', String(w.port)])).code, 0);
  const status = JSON.parse((await w.run(['telemetry', 'status'])).out);
  assert.equal(status.configured, true);
  assert.equal(status.record, 'present');
  const reverted = await w.run(['telemetry', 'revert']);
  assert.equal(reverted.code, 0, reverted.text);
  assert.deepEqual(w.readSettings(), unrelated);
  assert.match((await w.run(['telemetry', 'revert'])).out, /Nothing to revert/);
});

test('[A6][U2] uninstall keeps the data, reverts only keys that still hold setup\'s values, reports drift and is repeatable', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  const unrelated = { theme: 'dark', env: { ZZ_UNRELATED: '1', ANTHROPIC_AUTH_TOKEN: 'secret-marker' } };
  w.writeSettings(unrelated);
  assert.equal((await w.install()).code, 0);
  const project = makeProject(w.sb, 'repo', { linked: [] });
  assert.equal((await w.run(['register', project.root])).code, 0);
  assert.equal((await w.run(['telemetry', 'setup', '--port', String(w.port)])).code, 0);
  const store = open(w.dataDir);
  const session = testSession();
  store.writeEvent(api(session, 1));
  const drifted = w.readSettings();
  drifted.env.OTEL_METRICS_EXPORTER = 'prometheus';
  drifted.env.ADDED_LATER = 'keep-me';
  w.writeSettings(drifted);
  const removal = await w.run(['uninstall']);
  assert.equal(removal.code, 0, removal.text);
  assert.match(removal.out, /Changed since setup and left in place \(names only\): OTEL_METRICS_EXPORTER/);
  assert.ok(!removal.text.includes('secret-marker'));
  assert.deepEqual(w.readSettings().env, {
    ZZ_UNRELATED: '1', ANTHROPIC_AUTH_TOKEN: 'secret-marker', OTEL_METRICS_EXPORTER: 'prometheus', ADDED_LATER: 'keep-me',
  });
  const record = JSON.parse(readFileSync(join(w.dataDir, 'collector', 'telemetry-setup.json'), 'utf8'));
  assert.deepEqual(Object.keys(record.keys), ['OTEL_METRICS_EXPORTER'], 'only the drifted key stays recorded so a later revert can retry');
  assert.deepEqual([...w.tasks.keys()], []);
  assert.equal(existsSync(w.installDir), false, 'the install directory is removed');
  assert.ok(existsSync(w.dataDir), 'data is kept');
  assert.equal(store.readSessionEvents(session).length, 1);
  assert.match(removal.out, /Collected data kept/);
  assert.deepEqual(w.killed, [], 'the collector stopped gracefully');
  assert.equal(w.receiver, null);
  const again = await w.run(['uninstall']);
  assert.equal(again.code, 0, again.text);
  assert.equal((await w.run(['status'])).code, EXIT.NOT_INSTALLED);
  assert.equal(open(w.dataDir).projectFor(project.root) !== null, true, 'registrations survive an uninstall');
});

test('[A6] --delete-data needs --yes; with it the telemetry revert happens first and only a Dayflow data directory is deleted', { timeout: 180000 }, async t => {
  const w = await fakeWorld(t);
  const unrelated = { theme: 'dark', env: { ZZ_UNRELATED: '1' } };
  w.writeSettings(unrelated);
  assert.equal((await w.install()).code, 0);
  assert.equal((await w.run(['telemetry', 'setup', '--port', String(w.port)])).code, 0);
  const configured = readFileSync(w.settings, 'utf8');
  const unconfirmed = await w.run(['uninstall', '--delete-data']);
  assert.equal(unconfirmed.code, EXIT.ERROR);
  assert.match(unconfirmed.err, /--yes/);
  assert.ok(w.task() && existsSync(w.installDir) && existsSync(w.dataDir), 'nothing was removed without --yes');
  assert.equal(readFileSync(w.settings, 'utf8'), configured);
  const wiped = await w.run(['uninstall', '--delete-data', '--yes']);
  assert.equal(wiped.code, 0, wiped.text);
  assert.deepEqual(w.readSettings(), unrelated, 'the keys were reverted before the data went away');
  assert.equal(existsSync(w.dataDir), false);
  assert.equal(existsSync(w.installDir), false);
  assert.match(wiped.out, /Deleted collected data/);
  const precious = join(w.sb.dir, 'precious');
  mkdirSync(precious);
  writeFileSync(join(precious, 'keep.txt'), 'keep');
  const direct = await collectorMain(['uninstall', '--delete-data', '--yes', '--install-dir', w.installDir, '--data-dir', precious, '--settings', w.settings], {
    scheduler: w.scheduler, platform: 'win32', exec: w.exec, out: () => {}, err: line => w.err.push(line),
  });
  assert.equal(direct, EXIT.ERROR);
  assert.match(w.err.join('\n'), /does not look like a Dayflow data directory/);
  assert.equal(readFileSync(join(precious, 'keep.txt'), 'utf8'), 'keep');
});

test('[A3][J0-5] a collector that ignores the control stop is killed only after its supervisor PID is verified', { timeout: 120000 }, async t => {
  const sb = sandbox(t);
  create(sb.audit);
  mkdirSync(join(sb.audit, 'collector'), { recursive: true });
  writeFileSync(join(sb.audit, 'collector', 'control.token'), 'tok\n');
  const port = await freePort();
  const pid = 2000000000;
  const id = dataDirId(sb.audit);
  const receiver = await startServer({
    port, sink() {}, control: async () => ({ status: 403, body: {} }),
    health: () => ({ collector_version: 'v', instance_id: 'inst-1', data_dir_id: id, supervisor_pid: pid }),
  });
  t.after(() => receiver.close().catch(() => {}));
  const calls = [];
  const exec = (file, args = []) => {
    calls.push([file, ...args]);
    if (/taskkill/i.test(file)) setImmediate(() => receiver.close().catch(() => {}));
    return '';
  };
  const lockPath = join(sb.audit, 'collector', 'instance.lock');
  const writeLock = extra => writeFileSync(lockPath, JSON.stringify({
    owner: 'supervisor', pid, instance_id: 'inst-1', data_dir_id: id, version: 'v', port,
    started_at: new Date().toISOString(), heartbeat_at: new Date().toISOString(), ...extra,
  }));
  const target = { dataDir: sb.audit, port, installDir: join(sb.dir, 'install') };
  const options = { exec, platform: 'win32', waitMs: 300 };
  assert.deepEqual(await stopInstance(target, options), { stopped: false, reason: 'unverified-pid' }, 'no lock: nothing is killed');
  writeLock({ instance_id: 'someone-else' });
  assert.deepEqual(await stopInstance(target, options), { stopped: false, reason: 'unverified-pid' }, 'a lock for another instance is not trusted');
  assert.ok(!calls.some(call => /taskkill/i.test(call[0])), 'no kill without verification');
  writeLock({});
  const killed = await stopInstance(target, options);
  assert.deepEqual(killed, { stopped: true, method: 'kill' });
  const kill = calls.find(call => /taskkill/i.test(call[0]));
  assert.deepEqual(kill.slice(1), ['/F', '/T', '/PID', String(pid)]);
});

test('[J0-5] verifySupervisor trusts only a matching health document or a verified installed command line', async () => {
  const lock = { pid: 4242, instance_id: 'inst-1', data_dir_id: 'dir-1', port: 1234, started_at: new Date().toISOString() };
  const exec = () => { throw new Error('must not be called'); };
  const healthy = async () => ({ instance_id: 'inst-1', data_dir_id: 'dir-1', supervisor_pid: 4242 });
  assert.equal(await verifySupervisor(lock, { probe: healthy, exec, platform: 'linux' }), true);
  for (const probe of [
    async () => null, async () => ({ ...(await healthy()), instance_id: 'other' }),
    async () => ({ ...(await healthy()), supervisor_pid: 1 }), async () => ({ ...(await healthy()), data_dir_id: 'other' }),
  ]) assert.equal(await verifySupervisor(lock, { probe, exec, platform: 'linux' }), false);
  assert.equal(await verifySupervisor(null, { probe: healthy, exec, platform: 'linux' }), false);
  assert.equal(await verifySupervisor({ ...lock, pid: 'x' }, { probe: healthy, exec, platform: 'linux' }), false);
});

// ---------------------------------------------------------------------------------------------
// Final safety assertions (S2, I8). Keep this the last test in the file.
// ---------------------------------------------------------------------------------------------
test('[S2][I8] this suite left the real data directories, the real settings and the checkout store untouched', () => {
  for (const [dir, existed] of Object.entries(baseline.dirs)) {
    assert.equal(existsSync(dir), existed, 'default data directory changed: ' + dir);
  }
  assert.equal(fileHash(realSettingsPath), baseline.settings, 'the real ~/.claude/settings.json changed');
  for (const category of ['events', 'bindings']) {
    for (const store of [realCheckoutStore, realCanonicalCheckoutStore]) {
      const folder = join(store, category);
      if (!existsSync(folder)) continue;
      for (const name of readdirSync(folder).filter(file => file.endsWith('.json'))) {
        const record = JSON.parse(readFileSync(join(folder, name), 'utf8'));
        assert.ok(!String(record.session_id).startsWith('dayflow-test-'), category + ' holds a test session: ' + name);
      }
    }
  }
});
