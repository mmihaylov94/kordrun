// Store and service rename compatibility (checklist rows 8 and 10, C2, M2, M3, Minor 3): the project store rule shared by the
// hook and the runtime (the legacy .dayflow/agent-audit wins while it exists, .kordrun/agent-audit otherwise, both present is a
// coded error, nothing is copied or migrated), coded errors propagate through the hook so that nothing is written, the user
// store tiers, the collector install refusals with an injected scheduler (no real schtasks, services or ports of ours) and both
// service identities. Isolated temporary repositories and stores only; both test guards on.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import { createProject, readTree } from './runtime-fixtures.mjs';
import { isolate, canaryPath, codesOf, attempt, textOf, legacyProject } from './step5-fixtures.mjs';
import * as audit from '../tools/workflow/agent-audit.mjs';
import * as collector from '../tools/workflow/collector.mjs';
import * as windows from '../tools/workflow/collector-windows.mjs';

const LEGACY = '.dayflow/agent-audit', CANONICAL = '.kordrun/agent-audit';
const HOOK_STDERR = 'Kordrun audit: metadata was not captured; inspect coverage.';
const eventFor = (root, session = 'rename-session') => audit.normalizeHook(root, { hook_event_name: 'SessionStart', session_id: session });
const listing = (root, ...stores) => Object.fromEntries(stores.map(store => [store, Object.keys(readTree(join(root, ...store.split('/'))))]));
const hookPayload = (p, session, agent = 'agent-1') => JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: session, agent_id: agent, agent_type: 'kordrun:planner' });

function repository(t) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  isolate(p);
  return p;
}

// ---------------------------------------------------------------------------------------------------------------
// Project store rule

test('RC-01 / C2 the project store is the legacy directory while it exists, the Kordrun directory otherwise; nothing is copied or created by resolution', t => {
  const p = repository(t);
  assert.equal(audit.LEGACY_PROJECT_STORE, LEGACY);
  assert.equal(audit.PROJECT_STORE, CANONICAL);
  assert.deepEqual(audit.projectStoreDir(p.root), { dir: CANONICAL, label: 'canonical' });
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'resolving never creates the directory');
  const first = audit.writeEvent(p.root, eventFor(p.root));
  assert.ok(existsSync(join(p.root, ...CANONICAL.split('/'), 'events', first.event_id + '.json')));
  assert.equal(existsSync(join(p.root, '.dayflow')), false, 'a fresh project never creates the legacy store');
  assert.equal(audit.readEvents(p.root).length, 1);

  const q = repository(t);
  mkdirSync(join(q.root, ...LEGACY.split('/')), { recursive: true });
  assert.deepEqual(audit.projectStoreDir(q.root), { dir: LEGACY, label: 'legacy' });
  const written = audit.writeEvent(q.root, eventFor(q.root));
  assert.ok(existsSync(join(q.root, ...LEGACY.split('/'), 'events', written.event_id + '.json')), 'new events go to the legacy store while it exists');
  assert.equal(existsSync(join(q.root, '.kordrun')), false, 'nothing is copied or migrated to the canonical store');
  assert.deepEqual(audit.readEvents(q.root).map(event => event.event_id), [written.event_id]);
});

test('RC-02 / M2 both project stores present is ERR_KORDRUN_STORE_CONFLICT for every operation, and nothing is read or written', t => {
  const p = repository(t);
  const first = audit.writeEvent(p.root, eventFor(p.root, 'before'));
  mkdirSync(join(p.root, ...LEGACY.split('/')), { recursive: true });
  const before = listing(p.root, '.dayflow', '.kordrun');
  for (const [label, run] of [
    ['projectStoreDir', () => audit.projectStoreDir(p.root)],
    ['writeEvent', () => audit.writeEvent(p.root, eventFor(p.root, 'after'))],
    ['readEvents', () => audit.readEvents(p.root)],
    ['readBindings', () => audit.readBindings(p.root)]
  ]) {
    const result = attempt(run);
    assert.equal(result.error?.code, 'ERR_KORDRUN_STORE_CONFLICT', label);
    assert.match(result.error.message, /migrate|two|both/i, label);
  }
  assert.deepEqual(listing(p.root, '.dayflow', '.kordrun'), before, 'nothing was written');
  assert.ok(first.event_id);
  // An explicit store directory is honoured without consulting the rule (the collector and tests name one).
  const explicit = audit.writeEvent(p.root, eventFor(p.root, 'explicit'), { storeDir: CANONICAL });
  assert.ok(existsSync(join(p.root, ...CANONICAL.split('/'), 'events', explicit.event_id + '.json')));
  for (const storeDir of ['../escape', '/absolute', 'a\\b', 'C:/drive', '.', '']) {
    assert.ok(attempt(() => audit.writeEvent(p.root, eventFor(p.root, 'bad'), { storeDir })).error, JSON.stringify(storeDir));
  }
});

test('RC-03 a project store that is a link is refused', t => {
  const p = repository(t);
  const target = tempDir(t, 'kordrun-link-target-');
  mkdirSync(join(p.root, '.kordrun'));
  try { symlinkSync(target, join(p.root, ...CANONICAL.split('/')), 'junction'); } catch (error) {
    if (error.code === 'EPERM') return t.skip('links need privileges on this machine');
    throw error;
  }
  const result = attempt(() => audit.writeEvent(p.root, eventFor(p.root)));
  assert.ok(result.error, 'a linked store directory must be refused');
  assert.deepEqual(readdirSync(target), [], 'nothing was written through the link');
});

// ---------------------------------------------------------------------------------------------------------------
// The hook (runtime hook) and bind use the same rule; coded errors propagate and nothing is written

test('RC-04 / M2 the plugin hook with two project stores writes nothing, prints the existing stderr line and exits 0', t => {
  const fixture = legacyProject(t, { session: 'two-stores' });
  const { p } = fixture;
  mkdirSync(join(p.root, ...CANONICAL.split('/'), 'bindings'), { recursive: true });
  const before = listing(p.root, '.dayflow', '.kordrun');
  const hook = p.run(['hook'], { input: hookPayload(p, 'two-stores') });
  assert.equal(hook.status, 0, hook.out);
  assert.ok(hook.stderr.includes(HOOK_STDERR), hook.out);
  assert.deepEqual(listing(p.root, '.dayflow', '.kordrun'), before, 'no event in either store');
  assert.ok(!hook.out.includes(p.root));
  assert.deepEqual(listing(p.root, '.dayflow', '.kordrun'), before);
  // bind of a runtime task refuses too (a configured project holding both stores).
  const q = createProject(t);
  isolate(q);
  const task = q.start('two-stores-bind');
  for (const store of [LEGACY, CANONICAL]) mkdirSync(join(q.root, ...store.split('/')), { recursive: true });
  const bind = q.run(['bind', task.taskPath, '--session', 'another-session']);
  assert.notEqual(bind.status, 0, bind.out);
  assert.match(bind.out, /two project audit stores|ERR_KORDRUN_STORE_CONFLICT|migrate/i);
  assert.deepEqual(Object.keys(readTree(join(q.root, '.dayflow'))).concat(Object.keys(readTree(join(q.root, '.kordrun')))), [], 'bind wrote nothing');
});

test('RC-05 / M2 a coded user-store failure (machine.env-conflict) propagates through the hook: no event is written to the project store', t => {
  const fixture = legacyProject(t, { session: 'env-conflict' });
  const { p } = fixture;
  const a = canaryPath(t, 'a'), b = canaryPath(t, 'b');
  const before = listing(p.root, '.dayflow', '.kordrun');
  const hook = p.run(['hook'], { input: hookPayload(p, 'env-conflict'), env: { KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: b } });
  assert.equal(hook.status, 0, hook.out);
  assert.ok(hook.stderr.includes(HOOK_STDERR), hook.out);
  assert.deepEqual(listing(p.root, '.dayflow', '.kordrun'), before, 'nothing was written');
  assert.ok(!hook.out.includes(a) && !hook.out.includes(b), 'no value in the output');
});

test('RC-06 a configured task bound while only the legacy store exists keeps using it: bind, hook events and nothing in the Kordrun store', t => {
  const p = createProject(t);
  isolate(p);
  mkdirSync(join(p.root, ...LEGACY.split('/')), { recursive: true });
  const task = p.start('legacy-store');
  p.ok(['bind', task.taskPath, '--session', 'legacy-store-session']);
  assert.equal(audit.readBindings(p.root).length, 1);
  assert.equal(readdirSync(join(p.root, ...LEGACY.split('/'), 'bindings')).length, 1);
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'the Kordrun store was not created');
  const hook = p.ok(['hook'], { input: hookPayload(p, 'legacy-store-session') });
  assert.equal(hook.stderr.includes(HOOK_STDERR), false, hook.out);
  assert.equal(readdirSync(join(p.root, ...LEGACY.split('/'), 'events')).length, 1, 'the event is in the legacy store');
  assert.equal(existsSync(join(p.root, '.kordrun')), false);
});

test('RC-07 a fresh project binds into the Kordrun store, and prepare excludes both store directories locally', t => {
  const p = createProject(t);
  isolate(p);
  p.ok(['prepare']);
  const exclude = p.read('.git/info/exclude') ?? '';
  assert.match(exclude, /^\/\.kordrun\/$/m);
  assert.match(exclude, /^\/\.dayflow\/$/m);
  const task = p.start('canonical-store');
  p.ok(['bind', task.taskPath, '--session', 'canonical-session']);
  assert.equal(readdirSync(join(p.root, ...CANONICAL.split('/'), 'bindings')).length, 1);
  assert.equal(existsSync(join(p.root, '.dayflow')), false, 'no legacy store is created');
  assert.equal(p.git('status', '--porcelain', '--', '.kordrun', '.dayflow'), '', 'neither store shows up as a change');
});

// ---------------------------------------------------------------------------------------------------------------
// User store tiers (userStoreDir) as the hook and the collector see them

function home(t) {
  const dir = tempDir(t, 'kordrun-userstore-');
  const data = join(dir, 'data');
  mkdirSync(data, { recursive: true });
  const win = process.platform === 'win32';
  return {
    dir, env: win ? { LOCALAPPDATA: data } : { XDG_DATA_HOME: data }, home: dir,
    legacy: win ? join(data, 'Dayflow', 'agent-audit') : join(data, 'dayflow', 'agent-audit'),
    canonical: win ? join(data, 'Kordrun', 'agent-audit') : join(data, 'kordrun', 'agent-audit')
  };
}

test('RC-08 / C2 userStoreDir: the Kordrun name wins, the old name is still read, legacy default is used while only it exists, both defaults conflict', t => {
  const w = home(t);
  const options = { platform: process.platform, home: w.home };
  const kordrun = canaryPath(t, 'kordrun'), dayflow = canaryPath(t, 'dayflow');
  assert.equal(audit.userStoreDir({ ...w.env, KORDRUN_AUDIT_HOME: kordrun }, options), kordrun);
  assert.equal(audit.userStoreDir({ ...w.env, DAYFLOW_AUDIT_HOME: dayflow }, options), dayflow);
  assert.equal(audit.userStoreDir({ ...w.env, KORDRUN_AUDIT_HOME: kordrun, DAYFLOW_AUDIT_HOME: kordrun }, options), kordrun);
  const conflict = attempt(() => audit.userStoreDir({ ...w.env, KORDRUN_AUDIT_HOME: kordrun, DAYFLOW_AUDIT_HOME: dayflow }, options));
  assert.ok(codesOf(conflict.error).includes('machine.env-conflict'), codesOf(conflict.error).join());
  assert.ok(!textOf(conflict.error).includes(kordrun) && !textOf(conflict.error).includes(dayflow));
  assert.equal(audit.userStoreDir({ ...w.env }, options), w.canonical, 'neither default exists: the Kordrun default');
  mkdirSync(w.legacy, { recursive: true });
  assert.equal(audit.userStoreDir({ ...w.env }, options), w.legacy, 'only the legacy default exists: it is used');
  mkdirSync(w.canonical, { recursive: true });
  assert.equal(attempt(() => audit.userStoreDir({ ...w.env }, options)).error?.code, 'ERR_KORDRUN_STORE_CONFLICT');
  assert.equal(audit.userStoreDir({ ...w.env, KORDRUN_REQUIRE_OVERRIDES: '1' }, options), null, 'under the guard the default is not consulted');
  assert.equal(audit.userStoreDir({ ...w.env, DAYFLOW_REQUIRE_OVERRIDES: '1' }, options), null);
  assert.equal(audit.userStoreDir({ ...w.env, DAYFLOW_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: kordrun }, options), kordrun);
});

test('RC-09 / M3 userStoreDir refuses a store that differs from an existing legacy store (split), naming labels and never values', t => {
  const w = home(t);
  mkdirSync(w.legacy, { recursive: true });
  const elsewhere = canaryPath(t, 'elsewhere');
  const result = attempt(() => audit.userStoreDir({ ...w.env, KORDRUN_AUDIT_HOME: elsewhere }, { platform: process.platform, home: w.home }));
  assert.equal(result.error?.code, 'ERR_KORDRUN_STORE_SPLIT');
  assert.match(result.error.message, /env:KORDRUN_AUDIT_HOME/);
  assert.ok(!textOf(result.error).includes(elsewhere) && !textOf(result.error).includes(w.legacy));
  assert.equal(audit.userStoreDir({ ...w.env, KORDRUN_AUDIT_HOME: w.legacy }, { platform: process.platform, home: w.home }), w.legacy);
});

// ---------------------------------------------------------------------------------------------------------------
// Collector: hookDataDir, install refusals (injected scheduler), service identities

function fakeScheduler(existing = []) {
  const calls = [];
  const exists = new Set(existing);
  const record = name => (...args) => { calls.push([name, ...args]); return undefined; };
  return {
    calls,
    query: name => { calls.push(['query', name]); return { exists: exists.has(name), actionCommand: '' }; },
    create: record('create'), enable: record('enable'), disable: record('disable'), remove: record('remove'), run: record('run')
  };
}
function installOptions(t, extra = {}) {
  const base = tempDir(t, 'kordrun-collector-');
  return { installDir: join(base, 'install'), dataDir: join(base, 'data'), port: 47891, settingsPath: null, candidates: windows.candidateTaskNames('RenameTest'), ...extra };
}
function installDeps(t, scheduler, env, extra = {}) {
  const warnings = [], lines = [];
  return { deps: { scheduler, platform: 'win32', env, out: line => lines.push(line), warn: line => warnings.push(line), waitMs: 1, probe: async () => null, ...extra }, warnings, lines };
}

test('RC-10 / Minor 3 the collector refuses to install over a legacy-named scheduled task, through an injected scheduler, creating nothing', async t => {
  const options = installOptions(t, { legacyCandidates: ['Dayflow\\TokenCollector', 'DayflowTokenCollector'] });
  const dataDir = options.dataDir;
  const env = { KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: dataDir };
  for (const name of windows.LEGACY_TASK_NAMES) {
    const scheduler = fakeScheduler([name]);
    const { deps, warnings } = installDeps(t, scheduler, env);
    const code = await collector.install(options, deps);
    assert.equal(code, collector.EXIT.ERROR, name);
    assert.ok(warnings.some(line => line.includes(name) && /Refusing to install/.test(line)), warnings.join('\n'));
    assert.deepEqual(scheduler.calls.filter(call => ['create', 'enable', 'run', 'remove', 'disable'].includes(call[0])), [], 'the scheduler was only queried');
    assert.equal(existsSync(options.installDir), false, 'nothing was installed');
    assert.equal(existsSync(dataDir), false, 'no data directory was created');
  }
  // Under the guard the real legacy names are never queried unless the caller names them.
  const scheduler = fakeScheduler(windows.LEGACY_TASK_NAMES);
  const { deps } = installDeps(t, scheduler, env);
  const guarded = installOptions(t);
  const result = await collector.install({ ...guarded }, { ...deps, env: { ...env, KORDRUN_AUDIT_HOME: guarded.dataDir } });
  assert.deepEqual(scheduler.calls.filter(call => call[0] === 'query' && windows.LEGACY_TASK_NAMES.includes(call[1])), [], 'under the guard no real legacy task name is queried');
  assert.ok([collector.EXIT.OK, collector.EXIT.STOPPED_OR_UNHEALTHY].includes(result), 'the control install proceeds: ' + result);
});

test('RC-11 / M2 install refuses when the hooks cannot find the data (mismatch) or cannot resolve a user store (coded error), naming variables and no values', async t => {
  const a = canaryPath(t, 'a'), b = canaryPath(t, 'b');
  const guard = { KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '1' };
  const cases = [
    ['mismatch', { ...guard, KORDRUN_AUDIT_HOME: a }, /KORDRUN_AUDIT_HOME/, installOptions(t, { dataDir: b })],
    ['mismatch, data directory not from a flag', { ...guard, KORDRUN_AUDIT_HOME: a }, /env:KORDRUN_AUDIT_HOME/, installOptions(t, { dataDir: b, dataDirSource: 'install.json' })],
    ['no variable under the guard', { ...guard }, /KORDRUN_AUDIT_HOME|DAYFLOW_AUDIT_HOME/, installOptions(t)],
    ['conflicting variables', { ...guard, KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: b }, /KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME|ERR_KORDRUN|machine/, installOptions(t, { dataDir: a })]
  ];
  for (const [label, env, pattern, options] of cases) {
    const scheduler = fakeScheduler();
    const { deps, warnings } = installDeps(t, scheduler, env);
    const code = await collector.install(options, deps);
    assert.equal(code, collector.EXIT.ERROR, label);
    const text = warnings.join('\n');
    assert.match(text, /Refusing to install/, label);
    assert.match(text, pattern, label);
    assert.ok(text.includes('KORDRUN_AUDIT_HOME') && text.includes('DAYFLOW_AUDIT_HOME'), label + ': both variable names are named');
    // Review M4: a value that came from the environment (or the machine file) is never printed; the hook side is named
    // by its source label. Only a data directory the caller passed itself (no source label, or flag:--data-dir) is echoed.
    // Each forbidden value is the full label token of the canary directory (canary-<label>-x7q2). The random mkdtemp suffix
    // of the parent directory ("kordrun-canary-XXXXXX") has no '-' after its first character run, so it can never form the
    // token, while a bare 'canary-a' would match a parent directory whose suffix starts with 'a'.
    const token = name => ['canary', name, 'x7q2'].join('-');
    const forbidden = {
      mismatch: [token('a')], 'mismatch, data directory not from a flag': [token('a'), token('b')],
      'no variable under the guard': [token('a'), token('b')], 'conflicting variables': [token('b')],
    }[label];
    if (label === 'mismatch') {
      assert.match(text, /env:KORDRUN_AUDIT_HOME/, 'the hook directory is named by its source');
      assert.ok(text.includes(b), 'the data directory passed to install is echoed back');
    }
    for (const value of forbidden) assert.ok(!text.includes(value), label + ': no value in the message');
    assert.deepEqual(scheduler.calls.filter(call => call[0] !== 'query'), [], label);
    assert.equal(existsSync(options.installDir), false, label);
  }
});

test('RC-12 / M2 hookDataDir returns the directory, null, or { error: code } and never throws a store error', t => {
  const a = canaryPath(t, 'a'), b = canaryPath(t, 'b');
  assert.equal(collector.hookDataDir({ KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: a }), a);
  assert.equal(collector.hookDataDir({ DAYFLOW_REQUIRE_OVERRIDES: '1', DAYFLOW_AUDIT_HOME: a }), a);
  assert.equal(collector.hookDataDir({ KORDRUN_REQUIRE_OVERRIDES: '1' }), null);
  const conflict = collector.hookDataDir({ KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: b });
  assert.equal(typeof conflict, 'object');
  assert.equal(typeof conflict.error, 'string');
  assert.ok(!textOf(conflict).includes(a) && !textOf(conflict).includes(b));
});

test('RC-13 both service identities: this code reports kordrun-agent-audit, and a health document from an existing dayflow-agent-audit install is still recognized', async t => {
  assert.equal(audit.SERVICE, 'kordrun-agent-audit');
  assert.deepEqual([...audit.SERVICE_IDENTITIES].sort(), ['dayflow-agent-audit', 'kordrun-agent-audit']);
  assert.deepEqual(windows.candidateTaskNames(), ['Kordrun\\TokenCollector', 'KordrunTokenCollector'], 'new installs use the Kordrun task names');
  assert.deepEqual([...windows.LEGACY_TASK_NAMES].sort(), ['Dayflow\\TokenCollector', 'DayflowTokenCollector'].sort());
  const serve = async service => {
    const server = createServer((request, response) => { response.writeHead(200, { 'content-type': 'application/json' }); response.end(JSON.stringify({ service, schema_version: 1, data_dir_id: 'x', collector_version: '1' })); });
    await new Promise(accept => server.listen(0, '127.0.0.1', accept));
    t.after(() => server.close());
    return server.address().port;
  };
  for (const service of ['kordrun-agent-audit', 'dayflow-agent-audit']) {
    const health = await collector.probeHealth(await serve(service), { timeoutMs: 2000 });
    assert.equal(health?.service, service, service);
  }
  assert.equal(await collector.probeHealth(await serve('some-other-service'), { timeoutMs: 2000 }), null, 'a foreign service is not ours');
});

test('RC-14 the plugin-installed hook source does not read the loader (the hook path imports only node modules and machine-local)', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'tools', 'workflow', 'agent-audit.mjs'), 'utf8');
  assert.doesNotMatch(source, /config-loader|plugin-runtime|project-context/);
});
