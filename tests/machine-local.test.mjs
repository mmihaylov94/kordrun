// Machine-local resolution (checklist rows 9 and 10, AT-09, M-01..M-04, A-03): flag > environment > machine file > default,
// KORDRUN_* before DAYFLOW_*, the C2 default rule, the split guard, labels with <redacted> values and canaries that must never
// reach a diagnostic, stdout, stderr or an evidence file. Pure functions run against temporary directories only; the runtime
// cases use isolated temporary repositories with both test guards on. Machine values are built from parts at run time.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join, win32, posix } from 'node:path';
import { REPO, tempDir, put, json, minimal, fakeGit } from './config-fixtures.mjs';
import { createProject, assertNoneIn, readTree } from './runtime-fixtures.mjs';
import { isolate, canaryPath, canaryText, codesOf, attempt, textOf, MACHINE_VARIABLES } from './step5-fixtures.mjs';
import * as machine from '../tools/workflow/machine-local.mjs';
import { loadConfig, platformFromNode } from '../tools/workflow/config-loader.mjs';

const PLATFORM = process.platform;
const AUDIT = '/machine/audit_data_dir', COLLECTOR = '/machine/collector_install_dir', CLAUDE = '/machine/claude_executable';
const REDACTED = '<redacted>';

function world(t) {
  const home = tempDir(t, 'kordrun-machine-');
  const data = join(home, 'data');
  mkdirSync(data, { recursive: true });
  const env = PLATFORM === 'win32' ? { LOCALAPPDATA: data } : { XDG_DATA_HOME: data };
  const legacy = PLATFORM === 'win32' ? join(data, 'Dayflow', 'agent-audit') : join(data, 'dayflow', 'agent-audit');
  const canonical = PLATFORM === 'win32' ? join(data, 'Kordrun', 'agent-audit') : join(data, 'kordrun', 'agent-audit');
  const repositoryRoot = join(home, 'repository');
  mkdirSync(repositoryRoot);
  const file = (content, name = 'machine.json') => { const path = join(home, name); writeFileSync(path, typeof content === 'string' ? content : JSON.stringify(content)); return path; };
  return { home, data, env, legacy, canonical, repositoryRoot, file, platform: PLATFORM };
}
const inputs = (w, extra = {}) => ({ platform: w.platform, home: w.home, repositoryRoot: w.repositoryRoot, ...extra, env: { ...w.env, ...(extra.env ?? {}) } });
const resolveAll = (w, extra) => machine.resolveMachineLocal(inputs(w, extra));
const diagnosticCodes = result => result.diagnostics.map(item => item.code);
const assertNoLeak = (label, subject, values) => { const text = textOf(subject); for (const value of values) assert.ok(!text.includes(value), `${label} leaks a machine value`); };

// ---------------------------------------------------------------------------------------------------------------
// Fixed names and the guard

test('ML-01 the pointers, the environment names (canonical first) and the module boundary are as designed', () => {
  assert.deepEqual(machine.POINTERS, [AUDIT, COLLECTOR, CLAUDE]);
  assert.deepEqual(machine.ENV_NAMES, {
    [AUDIT]: ['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME'],
    [COLLECTOR]: ['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME'],
    [CLAUDE]: ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN']
  });
  const source = readFileSync(join(REPO, 'tools/workflow/machine-local.mjs'), 'utf8');
  const specifiers = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm)].map(match => match[1]);
  assert.ok(specifiers.length > 0);
  for (const specifier of specifiers) assert.ok(specifier.startsWith('node:') || specifier === './config-json.mjs', `machine-local.mjs must not import ${specifier} (never the loader, never a process spawner)`);
  assert.doesNotMatch(source, /child_process/);
  const audit = readFileSync(join(REPO, 'tools/workflow/agent-audit.mjs'), 'utf8');
  for (const match of audit.matchAll(/^\s*import\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gm)) {
    assert.ok(match[1].startsWith('node:') || match[1] === './machine-local.mjs', `the hook module statically imports ${match[1]}; the hook path must not load the loader`);
  }
});

test('ML-02 the test guard is a logical OR of KORDRUN_REQUIRE_OVERRIDES and DAYFLOW_REQUIRE_OVERRIDES set to exactly 1', () => {
  assert.equal(machine.requireOverridesGuard({}), false);
  assert.equal(machine.requireOverridesGuard({ KORDRUN_REQUIRE_OVERRIDES: '1' }), true);
  assert.equal(machine.requireOverridesGuard({ DAYFLOW_REQUIRE_OVERRIDES: '1' }), true);
  assert.equal(machine.requireOverridesGuard({ KORDRUN_REQUIRE_OVERRIDES: '1', DAYFLOW_REQUIRE_OVERRIDES: '0' }), true);
  for (const value of ['0', 'true', 'yes', '', '2']) assert.equal(machine.requireOverridesGuard({ KORDRUN_REQUIRE_OVERRIDES: value, DAYFLOW_REQUIRE_OVERRIDES: value }), false, JSON.stringify(value));
});

test('ML-03 the machine file location: KORDRUN_MACHINE_FILE, then %APPDATA%\\Kordrun or $XDG_CONFIG_HOME/kordrun', () => {
  assert.equal(machine.machineFileLocation({ platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, home: 'C:\\Users\\u' }), 'C:\\Users\\u\\AppData\\Roaming\\Kordrun\\machine.json');
  assert.equal(machine.machineFileLocation({ platform: 'win32', env: {}, home: 'C:\\Users\\u' }), win32.join('C:\\Users\\u', 'AppData', 'Roaming', 'Kordrun', 'machine.json'));
  assert.equal(machine.machineFileLocation({ platform: 'linux', env: { XDG_CONFIG_HOME: '/srv/cfg' }, home: '/home/u' }), '/srv/cfg/kordrun/machine.json');
  assert.equal(machine.machineFileLocation({ platform: 'linux', env: {}, home: '/home/u' }), posix.join('/home/u', '.config', 'kordrun', 'machine.json'));
  assert.equal(machine.machineFileLocation({ platform: 'linux', env: { KORDRUN_MACHINE_FILE: '/srv/m.json', XDG_CONFIG_HOME: '/srv/cfg' }, home: '/home/u' }), '/srv/m.json');
  assert.equal(machine.machineFileLocation({ platform: 'win32', env: { KORDRUN_MACHINE_FILE: 'D:\\m\\machine.json' }, home: 'C:\\Users\\u' }), 'D:\\m\\machine.json');
  const relative = canaryText('relative-file');
  const failure = attempt(() => machine.machineFileLocation({ platform: 'linux', env: { KORDRUN_MACHINE_FILE: relative }, home: '/home/u' }));
  assert.ok(failure.error, 'a relative KORDRUN_MACHINE_FILE is refused');
  assert.ok(codesOf(failure.error).includes('machine.not-absolute'), codesOf(failure.error).join());
  assertNoLeak('machineFileLocation', failure.error, [relative]);
});

// ---------------------------------------------------------------------------------------------------------------
// The machine file (strict, file-format cases of VALIDATION_CASES section 7)

test('ML-04 the machine file is strict: absent is fine, valid entries map to pointers, every other form is a coded diagnostic without values', t => {
  const w = world(t);
  const valid = { schema_version: 1, audit_data_dir: canaryPath(t, 'audit'), collector_install_dir: canaryPath(t, 'collector'), claude_executable: canaryPath(t, 'claude') };
  const missing = machine.readMachineFile(join(w.home, 'absent.json'), { repositoryRoot: w.repositoryRoot });
  assert.deepEqual({ present: missing.present, entries: missing.entries, diagnostics: missing.diagnostics }, { present: false, entries: [], diagnostics: [] });
  const ok = machine.readMachineFile(w.file(valid), { repositoryRoot: w.repositoryRoot, platform: PLATFORM });
  assert.equal(ok.present, true);
  assert.deepEqual(ok.diagnostics, []);
  assert.deepEqual(ok.entries.map(item => [item.pointer, item.value]).sort(), [[AUDIT, valid.audit_data_dir], [CLAUDE, valid.claude_executable], [COLLECTOR, valid.collector_install_dir]].sort());

  const relative = canaryText('relative'), tilde = '~/' + canaryText('tilde');
  const abs = canaryPath(t, 'plain');
  const cases = [
    ['relative path', { schema_version: 1, audit_data_dir: relative }, 'machine.not-absolute'],
    ['~ path', { schema_version: 1, audit_data_dir: tilde }, 'machine.not-absolute'],
    ['null value', { schema_version: 1, audit_data_dir: null }, 'machine.malformed'],
    ['non-string value', { schema_version: 1, audit_data_dir: 7 }, 'machine.malformed'],
    ['unknown key', { schema_version: 1, audit_data_dirs: abs }, 'machine.unknown-key'],
    ['project key', { schema_version: 1, project: { id: 'x' } }, 'machine.layer-forbidden'],
    ['missing schema_version', { audit_data_dir: abs }, 'machine.malformed'],
    ['unsupported schema_version', { schema_version: 2, audit_data_dir: abs }, 'machine.malformed'],
    ['not an object', [1], 'machine.malformed']
  ];
  for (const [label, content, code] of cases) {
    const result = machine.readMachineFile(w.file(content), { repositoryRoot: w.repositoryRoot, platform: PLATFORM });
    assert.ok(diagnosticCodes(result).includes(code), `${label}: ${JSON.stringify(result.diagnostics)}`);
    assertNoLeak(label, result.diagnostics, [relative, tilde, abs]);
  }
  const duplicate = machine.readMachineFile(w.file(`{"schema_version":1,"audit_data_dir":${JSON.stringify(abs)},"audit_data_dir":${JSON.stringify(abs)}}`), { repositoryRoot: w.repositoryRoot });
  assert.ok(diagnosticCodes(duplicate).includes('machine.duplicate'), JSON.stringify(duplicate.diagnostics));
  assert.ok(diagnosticCodes(machine.readMachineFile(w.file('{not json'), { repositoryRoot: w.repositoryRoot })).includes('machine.malformed'));
  const inside = machine.readMachineFile(join(w.repositoryRoot, 'machine.json'), { repositoryRoot: w.repositoryRoot, platform: PLATFORM });
  assert.deepEqual(inside.present ? diagnosticCodes(inside) : [], inside.present ? ['machine.file-in-repository'] : [], 'a file path inside the repository root is refused even before reading');
  writeFileSync(join(w.repositoryRoot, 'machine.json'), JSON.stringify({ schema_version: 1, audit_data_dir: abs }));
  const real = machine.readMachineFile(join(w.repositoryRoot, 'machine.json'), { repositoryRoot: w.repositoryRoot, platform: PLATFORM });
  assert.ok(diagnosticCodes(real).includes('machine.file-in-repository'), JSON.stringify(real.diagnostics));
  assert.deepEqual(real.entries, []);
});

// ---------------------------------------------------------------------------------------------------------------
// AT-09 precedence matrix

test('ML-05 / M-01 flag > KORDRUN env > DAYFLOW env > machine file > default, with the documented labels, for every pointer', t => {
  const w = world(t);
  const flag = canaryPath(t, 'flag'), kordrun = canaryPath(t, 'kordrun'), dayflow = canaryPath(t, 'dayflow'), file = canaryPath(t, 'file'), fallback = canaryPath(t, 'default');
  const machineFile = w.file({ schema_version: 1, audit_data_dir: file, collector_install_dir: file + '-collector', claude_executable: file + '-claude' });
  const withFile = { env: { KORDRUN_MACHINE_FILE: machineFile } };
  const defaults = { [AUDIT]: fallback, [COLLECTOR]: fallback + '-collector' };

  const rows = [
    ['flag over env, file and default', { flags: { '--data-dir': flag, '--install-dir': flag + '-collector' }, env: { ...withFile.env, KORDRUN_AUDIT_HOME: kordrun, KORDRUN_COLLECTOR_HOME: kordrun + '-collector' } },
      { [AUDIT]: [flag, 'flag:--data-dir'], [COLLECTOR]: [flag + '-collector', 'flag:--install-dir'], [CLAUDE]: [file + '-claude', 'machine-local-file'] }],
    ['KORDRUN env over file and default', { env: { ...withFile.env, KORDRUN_AUDIT_HOME: kordrun, KORDRUN_COLLECTOR_HOME: kordrun + '-collector', KORDRUN_CLAUDE_EXECUTABLE: kordrun + '-claude' } },
      { [AUDIT]: [kordrun, 'env:KORDRUN_AUDIT_HOME'], [COLLECTOR]: [kordrun + '-collector', 'env:KORDRUN_COLLECTOR_HOME'], [CLAUDE]: [kordrun + '-claude', 'env:KORDRUN_CLAUDE_EXECUTABLE'] }],
    ['DAYFLOW env (old names still read) over file and default', { env: { ...withFile.env, DAYFLOW_AUDIT_HOME: dayflow, DAYFLOW_COLLECTOR_HOME: dayflow + '-collector', DAYFLOW_CLAUDE_BIN: dayflow + '-claude' } },
      { [AUDIT]: [dayflow, 'env:DAYFLOW_AUDIT_HOME'], [COLLECTOR]: [dayflow + '-collector', 'env:DAYFLOW_COLLECTOR_HOME'], [CLAUDE]: [dayflow + '-claude', 'env:DAYFLOW_CLAUDE_BIN'] }],
    ['machine file over default', { env: withFile.env }, { [AUDIT]: [file, 'machine-local-file'], [COLLECTOR]: [file + '-collector', 'machine-local-file'], [CLAUDE]: [file + '-claude', 'machine-local-file'] }],
    ['default only', { env: {} }, { [AUDIT]: [fallback, 'default'], [COLLECTOR]: [fallback + '-collector', 'default'], [CLAUDE]: [null, null] }]
  ];
  for (const [label, extra, expected] of rows) {
    const result = resolveAll(w, { defaults, ...extra });
    assert.deepEqual(result.diagnostics, [], label);
    for (const pointer of machine.POINTERS) {
      const [value, source] = expected[pointer] ?? [null, null];
      assert.equal(result.values[pointer], value, `${label}: ${pointer} value`);
      assert.equal(result.sources[pointer], source, `${label}: ${pointer} source`);
    }
    assertNoLeak(label + ' (diagnostics, warnings, sources)', { d: result.diagnostics, w: result.warnings, s: result.sources }, [flag, kordrun, dayflow, file, fallback]);
  }
});

test('ML-06 / AT-09 the resolved loaderInput feeds the loader, which records the same labels with <redacted> values and a null evidence', t => {
  const w = world(t);
  const root = tempDir(t, 'kordrun-machine-loader-');
  put(root, 'kordrun.config.json', json(minimal()));
  const flag = canaryPath(t, 'flag'), env = canaryPath(t, 'env'), file = canaryPath(t, 'file'), fallback = canaryPath(t, 'default');
  const machineFile = w.file({ schema_version: 1, audit_data_dir: file });
  const load = machineLocal => loadConfig({ repositoryRoot: root, platform: platformFromNode(PLATFORM), git: fakeGit({ toplevel: root }), machineLocal });
  const rows = [
    ['flag', { flags: { '--data-dir': flag }, env: { KORDRUN_AUDIT_HOME: env, KORDRUN_MACHINE_FILE: machineFile } }, flag, 'flag:--data-dir'],
    ['env', { env: { KORDRUN_AUDIT_HOME: env, KORDRUN_MACHINE_FILE: machineFile } }, env, 'env:KORDRUN_AUDIT_HOME'],
    ['old env name', { env: { DAYFLOW_AUDIT_HOME: env, KORDRUN_MACHINE_FILE: machineFile } }, env, 'env:DAYFLOW_AUDIT_HOME'],
    ['file', { env: { KORDRUN_MACHINE_FILE: machineFile } }, file, 'machine-local-file'],
    ['default', { env: {}, defaults: { [AUDIT]: fallback } }, fallback, 'default']
  ];
  for (const [label, extra, value, source] of rows) {
    const resolved = resolveAll(w, extra);
    assert.deepEqual(resolved.diagnostics, [], label);
    assert.equal(resolved.values[AUDIT], value, label);
    assert.equal(resolved.sources[AUDIT], source, label);
    const result = load(resolved.loaderInput);
    assert.equal(result.ok, true, label + ': ' + JSON.stringify(result.diagnostics));
    const applied = result.resolution.applied_overrides.filter(entry => entry.layer === 'machine-local');
    // A built-in default is a source, not an applied override (nothing was overridden).
    assert.deepEqual(applied, source === 'default' ? [] : [{ layer: 'machine-local', pointer: AUDIT, value: REDACTED, source, evidence: null }], label);
    assert.ok(result.resolution.sources.some(item => item.layer === 'machine-local' && item.label === source), label);
    assert.equal(result.resolution.effective.machine.audit_data_dir, REDACTED);
    assert.equal(result.config.machine.audit_data_dir, value, label + ': the live config carries the value, the audit resolution never does');
    assertNoLeak(label + ' resolution', result.resolution, [flag, env, file, fallback]);
  }
  // The loader reads the old names itself, with the same conflict rule (shared vectors).
  assert.equal(load({ env: { DAYFLOW_CLAUDE_BIN: file } }).resolution.applied_overrides[0].source, 'env:DAYFLOW_CLAUDE_BIN');
  assert.equal(load({ env: { KORDRUN_CLAUDE_EXECUTABLE: file } }).resolution.applied_overrides[0].pointer, CLAUDE);
  const conflict = load({ env: { KORDRUN_AUDIT_HOME: flag, DAYFLOW_AUDIT_HOME: env } });
  assert.equal(conflict.ok, false);
  assert.ok(conflict.diagnostics.some(item => item.code === 'machine.env-conflict'), JSON.stringify(conflict.diagnostics.map(item => item.code)));
  assertNoLeak('loader env-conflict', conflict.diagnostics, [flag, env]);
  assert.ok(conflict.diagnostics.map(item => item.message).join('\n').includes('KORDRUN_AUDIT_HOME'));
  assert.ok(conflict.diagnostics.map(item => item.message).join('\n').includes('DAYFLOW_AUDIT_HOME'));
});

test('ML-07 / M-02 KORDRUN and DAYFLOW names: equal paths use KORDRUN with a warning naming both variables, different paths are an error naming only the variables', t => {
  const w = world(t);
  const same = canaryPath(t, 'same'), other = canaryPath(t, 'other');
  const equal = resolveAll(w, { env: { KORDRUN_AUDIT_HOME: same, DAYFLOW_AUDIT_HOME: same } });
  assert.deepEqual(equal.diagnostics, []);
  assert.equal(equal.values[AUDIT], same);
  assert.equal(equal.sources[AUDIT], 'env:KORDRUN_AUDIT_HOME');
  assert.ok(equal.warnings.length >= 1);
  const warning = equal.warnings.map(item => (typeof item === 'string' ? item : item.message)).join('\n');
  assert.match(warning, /KORDRUN_AUDIT_HOME/);
  assert.match(warning, /DAYFLOW_AUDIT_HOME/);
  assertNoLeak('equal-variables warning', equal.warnings, [same]);
  if (process.platform === 'win32') {
    const folded = resolveAll(w, { env: { KORDRUN_AUDIT_HOME: same, DAYFLOW_AUDIT_HOME: same.toUpperCase() } });
    assert.deepEqual(folded.diagnostics, [], 'paths are compared by path key (case-insensitive on Windows)');
  }
  const differ = resolveAll(w, { env: { KORDRUN_AUDIT_HOME: same, DAYFLOW_AUDIT_HOME: other } });
  assert.ok(diagnosticCodes(differ).includes('machine.env-conflict'), JSON.stringify(differ.diagnostics));
  const message = differ.diagnostics.map(item => item.message).join('\n');
  assert.match(message, /KORDRUN_AUDIT_HOME/);
  assert.match(message, /DAYFLOW_AUDIT_HOME/);
  assertNoLeak('env-conflict diagnostics', differ.diagnostics, [same, other]);
  const thrown = attempt(() => machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_AUDIT_HOME: same, DAYFLOW_AUDIT_HOME: other } })));
  assert.ok(thrown.error && codesOf(thrown.error).includes('machine.env-conflict'), 'resolveAuditDataDir throws the coded conflict');
  assertNoLeak('thrown env-conflict', thrown.error, [same, other]);
});

test('ML-08 / M-02 a relative or ~ value in a flag or variable is an error, never a silent fallback, and is not echoed', t => {
  const w = world(t);
  const file = canaryPath(t, 'file');
  const machineFile = w.file({ schema_version: 1, audit_data_dir: file });
  const relative = canaryText('relative'), tilde = '~/' + canaryText('tilde');
  for (const [label, extra] of [
    ['relative KORDRUN variable', { env: { KORDRUN_AUDIT_HOME: relative, KORDRUN_MACHINE_FILE: machineFile } }],
    ['relative DAYFLOW variable', { env: { DAYFLOW_AUDIT_HOME: relative, KORDRUN_MACHINE_FILE: machineFile } }],
    ['~ variable', { env: { KORDRUN_AUDIT_HOME: tilde, KORDRUN_MACHINE_FILE: machineFile } }],
    ['relative flag', { flags: { '--data-dir': relative }, env: { KORDRUN_MACHINE_FILE: machineFile } }],
    ['~ flag', { flags: { '--data-dir': tilde }, env: { KORDRUN_MACHINE_FILE: machineFile } }]
  ]) {
    const result = resolveAll(w, extra);
    assert.ok(diagnosticCodes(result).includes('machine.not-absolute'), `${label}: ${JSON.stringify(result.diagnostics)}`);
    assertNoLeak(label, result.diagnostics, [relative, tilde]);
    const thrown = attempt(() => machine.resolveAuditDataDir(inputs(w, extra)));
    assert.ok(thrown.error, `${label}: resolveAuditDataDir refuses instead of falling back to the file`);
    assert.ok(codesOf(thrown.error).includes('machine.not-absolute'), label);
    assertNoLeak(label + ' (thrown)', thrown.error, [relative, tilde, file]);
  }
});

test('ML-09 / M-03 canaries: no machine value appears in diagnostics, warnings, sources or thrown messages', t => {
  const w = world(t);
  const values = ['a', 'b', 'c', 'd'].map(label => canaryPath(t, label));
  const machineFile = w.file({ schema_version: 1, audit_data_dir: values[3], collector_install_dir: values[3] + '-c' });
  const cases = [
    { env: { KORDRUN_AUDIT_HOME: values[0], DAYFLOW_AUDIT_HOME: values[1], KORDRUN_MACHINE_FILE: machineFile } },
    { env: { KORDRUN_AUDIT_HOME: values[0], DAYFLOW_AUDIT_HOME: values[0], KORDRUN_MACHINE_FILE: machineFile } },
    { flags: { '--data-dir': values[2] }, env: { KORDRUN_AUDIT_HOME: values[0], KORDRUN_MACHINE_FILE: machineFile } }
  ];
  for (const extra of cases) {
    const result = resolveAll(w, extra);
    assertNoLeak('resolveMachineLocal', { d: result.diagnostics, w: result.warnings, s: result.sources }, values);
    const outcome = attempt(() => machine.resolveAuditDataDir(inputs(w, extra)));
    if (outcome.error) assertNoLeak('resolveAuditDataDir error', outcome.error, values);
    else assertNoLeak('resolveAuditDataDir warnings', outcome.value.warnings, values);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// Guard, defaults (C2) and the split guard

test('ML-10 under either guard only flags, environment and an explicitly located file count; defaults and the default file location are ignored', t => {
  const w = world(t);
  const file = canaryPath(t, 'file'), fallback = canaryPath(t, 'default'), envValue = canaryPath(t, 'env');
  // A file at the default location must be ignored under the guard.
  const location = machine.machineFileLocation({ platform: PLATFORM, env: PLATFORM === 'win32' ? { APPDATA: join(w.home, 'roaming') } : { XDG_CONFIG_HOME: join(w.home, 'cfg') }, home: w.home });
  mkdirSync(join(location, '..'), { recursive: true });
  writeFileSync(location, JSON.stringify({ schema_version: 1, audit_data_dir: file }));
  const located = PLATFORM === 'win32' ? { APPDATA: join(w.home, 'roaming') } : { XDG_CONFIG_HOME: join(w.home, 'cfg') };
  const defaults = { [AUDIT]: fallback };
  for (const guard of [{ KORDRUN_REQUIRE_OVERRIDES: '1' }, { DAYFLOW_REQUIRE_OVERRIDES: '1' }]) {
    const nothing = resolveAll(w, { defaults, env: { ...located, ...guard } });
    assert.equal(nothing.values[AUDIT], null, JSON.stringify(guard) + ': no default, no default-location file');
    assert.equal(nothing.sources[AUDIT], null);
    const viaEnv = resolveAll(w, { defaults, env: { ...located, ...guard, KORDRUN_AUDIT_HOME: envValue } });
    assert.equal(viaEnv.values[AUDIT], envValue);
    const viaFlag = resolveAll(w, { defaults, flags: { '--data-dir': fallback + '-flag' }, env: { ...located, ...guard } });
    assert.equal(viaFlag.sources[AUDIT], 'flag:--data-dir');
    const explicit = resolveAll(w, { defaults, env: { ...located, ...guard, KORDRUN_MACHINE_FILE: location } });
    assert.equal(explicit.values[AUDIT], file, 'a file named by KORDRUN_MACHINE_FILE is read under the guard');
    assert.equal(explicit.sources[AUDIT], 'machine-local-file');
  }
  const unguarded = resolveAll(w, { defaults, env: located });
  assert.equal(unguarded.values[AUDIT], file, 'without the guard the default file location is read');
  assert.equal(machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_REQUIRE_OVERRIDES: '1' } })).dir, null);
});

test('ML-11 / C2 the default tier: legacy only is used, both existing is a conflict, neither uses the Kordrun default', t => {
  const w = world(t);
  const neither = machine.resolveAuditDataDir(inputs(w));
  assert.equal(neither.dir, w.canonical);
  assert.equal(neither.source, 'default');
  assert.equal(neither.legacy.exists, false);
  assert.equal(existsSync(w.canonical), false, 'resolution never creates the directory');
  mkdirSync(w.legacy, { recursive: true });
  const legacyOnly = machine.resolveAuditDataDir(inputs(w));
  assert.equal(legacyOnly.dir, w.legacy);
  assert.equal(legacyOnly.source, 'default');
  assert.equal(legacyOnly.legacy.exists, true);
  assert.equal(existsSync(w.canonical), false, 'nothing is created, copied or moved');
  mkdirSync(w.canonical, { recursive: true });
  const both = attempt(() => machine.resolveAuditDataDir(inputs(w)));
  assert.equal(both.error?.code, 'ERR_KORDRUN_STORE_CONFLICT');
  assertNoLeak('store conflict', both.error, [w.legacy, w.canonical, w.home]);
});

test('ML-12 / M3 split guard: a resolved directory that differs from an existing legacy store is refused, naming labels and never values', t => {
  const w = world(t);
  mkdirSync(w.legacy, { recursive: true });
  const elsewhere = canaryPath(t, 'elsewhere');
  const failure = attempt(() => machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_AUDIT_HOME: elsewhere } })));
  assert.equal(failure.error?.code, 'ERR_KORDRUN_STORE_SPLIT');
  assert.match(failure.error.message, /env:KORDRUN_AUDIT_HOME/);
  assert.match(failure.error.message, /default/);
  assertNoLeak('split error', failure.error, [elsewhere, w.legacy]);
  const viaFile = attempt(() => machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_MACHINE_FILE: w.file({ schema_version: 1, audit_data_dir: elsewhere }) } })));
  assert.equal(viaFile.error?.code, 'ERR_KORDRUN_STORE_SPLIT');
  assert.match(viaFile.error.message, /machine-local-file/);
  const viaFlag = attempt(() => machine.resolveAuditDataDir(inputs(w, { flags: { '--data-dir': elsewhere } })));
  assert.equal(viaFlag.error?.code, 'ERR_KORDRUN_STORE_SPLIT');
  assert.match(viaFlag.error.message, /flag:--data-dir/);
  // The same directory by either name, and a missing legacy store, are not a split.
  assert.equal(machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_AUDIT_HOME: w.legacy } })).dir, w.legacy);
  assert.equal(machine.resolveAuditDataDir(inputs(w, { env: { DAYFLOW_AUDIT_HOME: w.legacy } })).source, 'env:DAYFLOW_AUDIT_HOME');
  const lonely = world(t);
  assert.equal(machine.resolveAuditDataDir(inputs(lonely, { env: { KORDRUN_AUDIT_HOME: elsewhere } })).dir, elsewhere);
  // A legacy DAYFLOW_AUDIT_HOME that exists counts as the legacy store; a different KORDRUN value is the variable conflict first.
  const legacyEnv = canaryPath(t, 'legacy-env');
  mkdirSync(legacyEnv, { recursive: true });
  const conflict = attempt(() => machine.resolveAuditDataDir(inputs(lonely, { env: { DAYFLOW_AUDIT_HOME: legacyEnv, KORDRUN_AUDIT_HOME: elsewhere } })));
  assert.ok(codesOf(conflict.error).includes('machine.env-conflict'));
  // Under the guard the legacy default is never consulted, so a KORDRUN value alone cannot split.
  assert.equal(machine.resolveAuditDataDir(inputs(w, { env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: elsewhere } })).dir, elsewhere);
});

// ---------------------------------------------------------------------------------------------------------------
// A-03 in the runtime: labels in config-resolution evidence, redacted values, no machine values anywhere

function started(t, env) {
  const p = createProject(t);
  isolate(p);
  for (const name of MACHINE_VARIABLES) delete p.env[name];
  Object.assign(p.env, env);
  return p;
}
const machineEntries = evidence => evidence.resolution.applied_overrides.filter(entry => entry.layer === 'machine-local');

test('ML-13 / A-03 the runtime records the machine-local labels with <redacted> values and null evidence, and no machine value reaches stdout, stderr or any file', t => {
  const audit = canaryPath(t, 'audit'), collector = canaryPath(t, 'collector'), claude = canaryPath(t, 'claude');
  const p = started(t, { KORDRUN_AUDIT_HOME: audit, DAYFLOW_COLLECTOR_HOME: collector, KORDRUN_CLAUDE_EXECUTABLE: claude });
  const result = p.ok(['start', 'a03-labels', '--prompt-file', p.prompt]);
  const taskPath = JSON.parse(result.stdout).taskPath;
  const evidence = p.evidence(taskPath, p.records(taskPath)[0]);
  const entries = machineEntries(evidence);
  const bySource = Object.fromEntries(entries.map(entry => [entry.pointer, entry]));
  assert.deepEqual(bySource[AUDIT], { layer: 'machine-local', pointer: AUDIT, value: REDACTED, source: 'env:KORDRUN_AUDIT_HOME', evidence: null });
  assert.deepEqual(bySource[COLLECTOR], { layer: 'machine-local', pointer: COLLECTOR, value: REDACTED, source: 'env:DAYFLOW_COLLECTOR_HOME', evidence: null });
  assert.deepEqual(bySource[CLAUDE], { layer: 'machine-local', pointer: CLAUDE, value: REDACTED, source: 'env:KORDRUN_CLAUDE_EXECUTABLE', evidence: null });
  for (const label of ['env:KORDRUN_AUDIT_HOME', 'env:DAYFLOW_COLLECTOR_HOME', 'env:KORDRUN_CLAUDE_EXECUTABLE']) {
    assert.ok(evidence.resolution.sources.some(source => source.layer === 'machine-local' && source.label === label), label);
  }
  assert.deepEqual(evidence.resolution.effective.machine, { audit_data_dir: REDACTED, collector_install_dir: REDACTED, claude_executable: REDACTED });
  assertNoneIn('start', [audit, collector, claude], result.out, p.root);
  const resumed = p.ok(['resume', taskPath]);
  assertNoneIn('resume', [audit, collector, claude], resumed.out, p.root);
  assert.equal(JSON.parse(resumed.stdout).configuration.status, 'unchanged', 'the machine-local values are not a source that forces an append');
});

test('ML-14 / A-03 labels for the machine file, the old variable names and the default; a file inside the repository is refused', t => {
  const file = canaryPath(t, 'file');
  const dir = tempDir(t, 'kordrun-machine-file-');
  const machineFile = join(dir, 'machine.json');
  writeFileSync(machineFile, JSON.stringify({ schema_version: 1, audit_data_dir: file }));
  const p = started(t, { KORDRUN_MACHINE_FILE: machineFile });
  const taskPath = JSON.parse(p.ok(['start', 'from-file', '--prompt-file', p.prompt]).stdout).taskPath;
  const [entry] = machineEntries(p.evidence(taskPath, p.records(taskPath)[0]));
  assert.deepEqual(entry, { layer: 'machine-local', pointer: AUDIT, value: REDACTED, source: 'machine-local-file', evidence: null });
  assertNoneIn('machine file start', [file], '', p.root);

  const legacyName = canaryPath(t, 'dayflow');
  const q = started(t, { DAYFLOW_AUDIT_HOME: legacyName });
  const qTask = JSON.parse(q.ok(['start', 'old-name', '--prompt-file', q.prompt]).stdout).taskPath;
  assert.equal(machineEntries(q.evidence(qTask, q.records(qTask)[0]))[0].source, 'env:DAYFLOW_AUDIT_HOME');

  const insideRepository = started(t, {});
  mkdirSync(join(insideRepository.root, '.scratch'), { recursive: true });
  const location = join(insideRepository.root, '.scratch', 'machine.json');
  writeFileSync(location, JSON.stringify({ schema_version: 1, audit_data_dir: file }));
  insideRepository.env.KORDRUN_MACHINE_FILE = location;
  const before = insideRepository.snapshot();
  const refused = insideRepository.startFail('refused', [/machine\.file-in-repository|inside the repository/]);
  assertNoneIn('refused start', [file], refused.out);
  assert.equal(insideRepository.git('branch', '--show-current'), before.branch, 'nothing was switched');
});

test('ML-15 / M-02 conflicting or relative variables stop startup before anything is written, naming the variables and no values', t => {
  const a = canaryPath(t, 'a'), b = canaryPath(t, 'b'), relative = canaryText('relative');
  for (const [label, env, patterns] of [
    ['different KORDRUN and DAYFLOW paths', { KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: b }, [/KORDRUN_AUDIT_HOME/, /DAYFLOW_AUDIT_HOME/]],
    ['a relative variable', { KORDRUN_AUDIT_HOME: relative }, [/KORDRUN_AUDIT_HOME|not an absolute/]]
  ]) {
    const p = started(t, env);
    const before = p.snapshot();
    const result = p.startFail('refused', patterns);
    assertNoneIn(label, [a, b, relative], result.out);
    assert.deepEqual(p.snapshot(), before, label + ': nothing changed');
    assert.equal(existsSync(join(p.root, 'work')), false, label);
  }
  const p = started(t, { KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: a });
  const taskPath = JSON.parse(p.ok(['start', 'equal-names', '--prompt-file', p.prompt]).stdout).taskPath;
  assert.equal(machineEntries(p.evidence(taskPath, p.records(taskPath)[0]))[0].source, 'env:KORDRUN_AUDIT_HOME');
});

test('ML-16 the plugin hook and the collector read no machine value into the audit evidence of a task (tree scan)', t => {
  const audit = canaryPath(t, 'audit');
  const p = started(t, { KORDRUN_AUDIT_HOME: audit });
  const taskPath = JSON.parse(p.ok(['start', 'tree-scan', '--prompt-file', p.prompt]).stdout).taskPath;
  p.ok(['resume', taskPath]);
  const tree = readTree(join(p.root, taskPath));
  assert.ok(Object.keys(tree).length > 3);
  for (const [path, bytes] of Object.entries(tree)) assert.ok(!bytes.includes(audit) && !bytes.includes(audit.replaceAll('\\', '\\\\')) && !bytes.includes(audit.replaceAll('\\', '/')), path);
});

// ---------------------------------------------------------------------------------------------------------------
// Repair round 1 (review M2, M3)

test('ML-17 / review M3 one lexical same-path rule for the KORDRUN_*/DAYFLOW_* pair: machine-local and the loader agree', t => {
  const loaderRoot = tempDir(t, 'kordrun-machine-same-');
  put(loaderRoot, 'kordrun.config.json', json(minimal()));
  const viaLoader = (platform, env) => loadConfig({ repositoryRoot: loaderRoot, platform, git: fakeGit({ toplevel: loaderRoot }), machineLocal: { env } });
  // The guard keeps defaults and the default machine file out; only the variable pair is resolved.
  const viaMachine = (platform, env) => machine.resolveMachineLocal({ platform, home: loaderRoot, env: { KORDRUN_REQUIRE_OVERRIDES: '1', ...env } });
  const vectors = [
    ['linux', 'equal', '/srv/audit', '/srv/audit', true],
    ['linux', 'trailing separator and dot segment', '/srv/audit', '/srv/./audit/', true],
    ['linux', 'case-different (POSIX is case-sensitive)', '/srv/audit', '/srv/Audit', false],
    ['linux', 'different', '/srv/audit-a', '/srv/audit-b', false],
    ['windows', 'equal', 'C:\\Store\\Audit', 'C:\\Store\\Audit', true],
    ['windows', 'case-different, separators and trailing slash', 'C:\\Store\\Audit', 'c:/store/AUDIT\\', true],
    ['windows', 'different', 'C:\\Store\\Audit-a', 'C:\\Store\\Audit-b', false],
  ];
  for (const [platform, label, canonical, legacy, same] of vectors) {
    for (const [kordrun, dayflow, pointer] of [['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME', AUDIT], ['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME', COLLECTOR], ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN', CLAUDE]]) {
      const env = { [kordrun]: canonical, [dayflow]: legacy };
      const name = `${platform} ${label} ${pointer}`;
      assert.equal(machine.samePath(platform, canonical, legacy), same, name + ' (samePath)');
      const resolved = viaMachine(platform === 'windows' ? 'win32' : 'linux', env);
      const loaded = viaLoader(platform, env);
      const machineConflict = resolved.diagnostics.some(item => item.code === 'machine.env-conflict');
      const loaderConflict = loaded.diagnostics.some(item => item.code === 'machine.env-conflict');
      assert.equal(machineConflict, !same, name + ' (machine-local)');
      assert.equal(loaderConflict, !same, name + ' (loader)');
      if (same) {
        assert.equal(resolved.sources[pointer], 'env:' + kordrun, name);
        assert.equal(loaded.ok, true, name);
        assert.equal(loaded.resolution.applied_overrides.find(item => item.pointer === pointer).source, 'env:' + kordrun, name);
      }
    }
  }
});

test('ML-18 / review M3 the pair rule is lexical: an alias of the same directory is a conflict in both copies, never accepted by only one', t => {
  const base = tempDir(t, 'kordrun-machine-alias-');
  const target = join(base, 'target');
  mkdirSync(target);
  const alias = join(base, 'alias');
  try { symlinkSync(target, alias, process.platform === 'win32' ? 'junction' : 'dir'); } catch { t.skip('links are unavailable on this host'); return; }
  const platform = platformFromNode(PLATFORM);
  put(base, 'kordrun.config.json', json(minimal()));
  const env = { KORDRUN_AUDIT_HOME: target, DAYFLOW_AUDIT_HOME: alias };
  const resolved = machine.resolveMachineLocal({ platform: PLATFORM, home: base, env: { KORDRUN_REQUIRE_OVERRIDES: '1', ...env } });
  const loaded = loadConfig({ repositoryRoot: base, platform, git: fakeGit({ toplevel: base }), machineLocal: { env } });
  assert.ok(resolved.diagnostics.some(item => item.code === 'machine.env-conflict'), 'machine-local');
  assert.ok(loaded.diagnostics.some(item => item.code === 'machine.env-conflict'), 'loader');
  const thrown = attempt(() => machine.resolveAuditDataDir({ platform: PLATFORM, home: base, env: { KORDRUN_REQUIRE_OVERRIDES: '1', ...env } }));
  assert.ok(thrown.error && codesOf(thrown.error).includes('machine.env-conflict'), 'the hook path applies the same rule');
});

test('ML-19 / review M2 two default collector directories omit that default with a labels-only warning for the runtime; the collector still refuses', t => {
  const w = world(t);
  const legacyCollector = PLATFORM === 'win32' ? join(w.data, 'Dayflow', 'collector') : join(w.data, 'dayflow', 'collector');
  const canonicalCollector = PLATFORM === 'win32' ? join(w.data, 'Kordrun', 'collector') : join(w.data, 'kordrun', 'collector');
  mkdirSync(legacyCollector, { recursive: true });
  mkdirSync(canonicalCollector, { recursive: true });
  const env = { ...w.env, KORDRUN_MACHINE_FILE: join(w.home, 'absent-machine.json') };
  // Runtime side: no throw, the collector default is omitted, the audit default is kept, the warning carries labels only.
  const defaults = machine.machineDefaults({ platform: PLATFORM, env, home: w.home });
  assert.deepEqual(Object.keys(defaults), [AUDIT]);
  assert.equal(defaults[AUDIT], w.canonical);
  const resolved = machine.resolveMachineLocal({ platform: PLATFORM, env, home: w.home, repositoryRoot: w.repositoryRoot, defaults });
  assert.deepEqual(resolved.diagnostics, []);
  assert.equal(resolved.values[COLLECTOR], null);
  assert.ok(resolved.warnings.some(item => /collector_install_dir/.test(item) && /step 9/.test(item)), JSON.stringify(resolved.warnings));
  assertNoLeak('collector default warning', resolved.warnings, [legacyCollector, canonicalCollector, w.data, w.home]);
  assert.deepEqual(Object.keys(resolved.loaderInput.defaults), [AUDIT]);
  const root = tempDir(t, 'kordrun-machine-collector-');
  put(root, 'kordrun.config.json', json(minimal()));
  const loaded = loadConfig({ repositoryRoot: root, platform: platformFromNode(PLATFORM), git: fakeGit({ toplevel: root }), machineLocal: resolved.loaderInput });
  assert.equal(loaded.ok, true, JSON.stringify(loaded.diagnostics));
  assert.equal(loaded.config.machine.collector_install_dir, null);
  // Collector side: its own resolution keeps the conflict.
  const collector = attempt(() => machine.resolveMachineDir(COLLECTOR, { platform: PLATFORM, env, home: w.home }));
  assert.equal(collector.error?.code, 'ERR_KORDRUN_STORE_CONFLICT');
  // Two default audit stores still stop the runtime (it reads that store).
  mkdirSync(w.legacy, { recursive: true });
  mkdirSync(w.canonical, { recursive: true });
  assert.equal(attempt(() => machine.machineDefaults({ platform: PLATFORM, env, home: w.home })).error?.code, 'ERR_KORDRUN_STORE_CONFLICT');
  assert.ok(existsSync(legacyCollector) && existsSync(canonicalCollector), 'nothing was moved or removed');
});
