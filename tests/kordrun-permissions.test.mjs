// Step 8 (CLI level, criteria 3-13 and dispositions M2, M4, M5, M6, m6): `kordrun permissions preview|apply|status|remove`
// through main(argv, deps) against isolated worlds (temporary Kordrun home, Claude directory and a redirected user profile, the
// file-backed fake scheduler, KORDRUN_REQUIRE_OVERRIDES=1). Managed policy is injected through deps.managedRoot and a throwing
// `exec`. Nothing here touches a real settings file, a real Claude session, a service or the network.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import {
  CLI_EXIT, HEX64, REPO, assertRefused, copyPackage, createWorld, importProduct, packageRoot, readJson, runCli, sha256, snapshotTree, suiteOf,
} from './kordrun-fixtures.mjs';

const { test, flush } = suiteOf('kordrun permissions', { prebuild: ['base'] });
const WINDOWS = process.platform === 'win32';
const SECRET = 'SECRETMARK-7d21b3';
const engine = await importProduct('tools/cli/permissions-settings.mjs');
const state = await importProduct('tools/cli/state.mjs');
const shipped = await engine.loadProfile(REPO);
const RULE_COUNT = 153;
const norm = path => { const full = resolve(path); return WINDOWS ? full.toLowerCase() : full; };

// ---------------------------------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------------------------------
const permissionsDeps = world => ({
  managedRoot: join(world.dir, 'managed-root'), platform: 'linux',
  exec: () => { throw new Error('exec must not be reached: the managed registry is only read on Windows'); },
});
const perm = (world, pkg, args, options = {}) => runCli(world, pkg, ['permissions', ...args], { ...options, deps: { ...permissionsDeps(world), ...(options.deps ?? {}) } });
const detail = run => run.result?.details?.permissions;
const hashOf = run => { assert.ok(detail(run)?.plan_hash, 'no plan_hash in ' + run.text); return detail(run).plan_hash; };
const canonical = value => JSON.stringify(value, null, 2) + '\n';
const withoutEnvKey = (env, name) => { const copy = { ...env }; delete copy[name]; return copy; };

// D025: the output of a run without the one field that shows the settings path by design (details.permissions.target), plus any
// non-JSON output and stderr the runner captured. A value is tested raw and JSON-escaped (a Windows path is escaped in JSON output).
function outputWithoutTarget(run) {
  const parts = [];
  if (run.result) {
    const copy = JSON.parse(JSON.stringify(run.result));
    if (copy.details?.permissions) delete copy.details.permissions.target;
    parts.push(JSON.stringify(copy));
  } else parts.push(...(run.out ?? []));
  parts.push(...(run.err ?? []));
  if (run.stderr) parts.push(run.stderr);
  return parts.join('\n');
}
const showsValue = (output, value) => output.includes(value) || output.includes(JSON.stringify(value).slice(1, -1));
function assertNoValues(run, values, label) {
  const output = outputWithoutTarget(run);
  for (const value of values) assert.equal(showsValue(output, value), false, label + ': no ' + value);
}
/** The intended exposure is pinned: the permissions target is the settings file. */
function assertTargetIsSettings(run, world) {
  const target = run.result?.details?.permissions?.target;
  if (target !== undefined) assert.equal(norm(target), norm(world.settings));
}

const secretSettings = () => ({
  theme: 'dark', env: { API_TOKEN: SECRET }, apiKeyHelper: 'echo ' + SECRET,
  permissions: { allow: ['Bash(echo:*)', 'Bash', 'Read(' + SECRET + ')'], additionalDirectories: ['/some/where'] }, hooks: { Stop: [] },
});

function seed(world, value = secretSettings()) {
  mkdirSync(world.configHome, { recursive: true });
  const text = typeof value === 'string' ? value : canonical(value);
  writeFileSync(world.settings, text);
  return text;
}

/** An installed world (init --no-collector) with seeded user settings. */
async function installed(t, { settings = secretSettings() } = {}) {
  const world = await createWorld(t);
  const text = settings === null ? null : seed(world, settings);
  const pkg = await packageRoot('base');
  const init = await runCli(world, pkg, world.initArgs('--no-collector'));
  assert.equal(init.code, CLI_EXIT.OK, init.text);
  return { world, pkg, text };
}

async function previewApply(world, pkg, extra = []) {
  const preview = await perm(world, pkg, ['preview', ...extra]);
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview), ...extra]);
  assert.equal(applied.code, CLI_EXIT.OK, applied.text);
  return { preview, applied };
}

const recordFiles = world => (existsSync(join(world.home, 'permissions')) ? readdirSync(join(world.home, 'permissions')).filter(name => /^[0-9a-f]{16}\.json$/.test(name)) : []);
const recordOf = world => { const files = recordFiles(world); assert.equal(files.length, 1, 'one record expected, found ' + files.join(', ')); return readJson(join(world.home, 'permissions', files[0])); };
const settingsOf = world => readJson(world.settings);
const countRules = settings => ['allow', 'deny', 'ask'].reduce((sum, list) => sum + (settings.permissions?.[list] ?? []).filter(item => typeof item === 'string').length, 0);

function assertShipped(settings) {
  for (const item of shipped.rules) assert.equal(settings.permissions[item.list].filter(text => text === item.rule).length, 1, item.list + ':' + item.rule + ' exactly once');
}

function assertResultShape(run, { command = 'permissions', outcome, exit = 0 } = {}) {
  const result = run.result;
  assert.ok(result, 'no JSON result: ' + run.text);
  assert.equal(result.kind, 'kordrun-result');
  assert.equal(result.schema_version, 1);
  assert.equal(result.command, command);
  assert.equal(result.exit, exit);
  assert.equal(result.ok, exit === 0);
  if (outcome) assert.equal(result.outcome, outcome);
  for (const name of ['refusals', 'warnings', 'next', 'changed']) assert.ok(Array.isArray(result[name]), name + ' is an array');
  return result;
}

// ---------------------------------------------------------------------------------------------------
// usage and wiring (criterion 13, m6)
// ---------------------------------------------------------------------------------------------------
test('criterion 13: usage errors exit 2 and change nothing (unknown action, extra positionals, flags that do not belong)', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const before = world.snapshot();
  const cases = [
    [['permissions'], 'no action'],
    [['permissions', 'frobnicate'], 'unknown action'],
    [['permissions', 'preview', 'extra'], 'extra positional'],
    [['permissions', 'status', 'extra'], 'extra positional on status'],
    [['permissions', 'preview', '--plan-hash', 'a'.repeat(64)], '--plan-hash on preview'],
    [['permissions', 'status', '--plan-hash', 'a'.repeat(64)], '--plan-hash on status'],
    [['permissions', 'apply', '--remove', '--plan-hash', 'a'.repeat(64)], '--remove on apply'],
    [['permissions', 'status', '--remove'], '--remove on status'],
    [['permissions', 'remove', '--remove'], '--remove on remove'],
    [['permissions', 'preview', '--port', '4000'], 'flag the command does not accept'],
    [['permissions', 'preview', '--telemetry'], '--telemetry'],
    [['permissions', 'preview', '--no-collector'], '--no-collector'],
    [['permissions', 'apply', '--plan-hash'], 'a flag without its value'],
    [['status', '--plan-hash', 'a'.repeat(64)], '--plan-hash is not a status flag'],
    [['init', '--remove'], '--remove is not an init flag'],
  ];
  for (const [args, what] of cases) {
    const run = await runCli(world, pkg, args);
    assert.equal(run.code, CLI_EXIT.USAGE, what + ': ' + run.text);
    assert.equal(run.result.ok, false, what);
    assert.ok(run.result.refusals.some(item => item.reason === 'usage'), what + ': ' + JSON.stringify(run.result.refusals));
  }
  assert.deepEqual(world.snapshot(), before);
});

test('criterion 11/13: apply without --plan-hash is exit 2 plan-hash-required and writes nothing', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const before = world.snapshot();
  const run = await perm(world, pkg, ['apply']);
  assertRefused(run, 'plan-hash-required', { exit: CLI_EXIT.USAGE });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(readFileSync(world.settings, 'utf8'), text);
  assert.deepEqual(recordFiles(world), []);
});

test('criterion 13: --help lists the permissions command and its four actions', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  for (const args of [['--help'], ['permissions', '--help'], ['help']]) {
    const run = await runCli(world, pkg, args);
    assert.equal(run.code, CLI_EXIT.OK, run.text);
    const usage = (run.result.details?.usage ?? []).join('\n');
    assert.match(usage, /permissions/);
    for (const action of ['preview', 'apply', 'status', 'remove']) assert.match(usage, new RegExp('permissions[^\\n]*' + action + '|' + action + '[^\\n]*permissions'), action);
    assert.match(usage, /--plan-hash/);
  }
});

// ---------------------------------------------------------------------------------------------------
// no installation (criterion 11, M4)
// ---------------------------------------------------------------------------------------------------
test('criterion 11: preview and apply without an installation are exit 3 not-installed and create nothing', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  seed(world);
  const pkg = await packageRoot('base');
  const before = world.snapshot();
  const preview = await perm(world, pkg, ['preview']);
  assertRefused(preview, 'not-installed', { exit: CLI_EXIT.NOT_INSTALLED });
  const apply = await perm(world, pkg, ['apply', '--plan-hash', 'a'.repeat(64)]);
  assertRefused(apply, 'not-installed', { exit: CLI_EXIT.NOT_INSTALLED });
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(world.home), false, 'the home is not created');
});

test('M4: status and remove need only the home, so they work without installation.json', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const text = seed(world);
  mkdirSync(world.home, { recursive: true });
  const pkg = await packageRoot('base');
  const status = await perm(world, pkg, ['status']);
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assertResultShape(status, { outcome: 'checked' });
  assert.equal(detail(status).record.state, 'absent');
  const remove = await perm(world, pkg, ['remove']);
  assert.equal(remove.code, CLI_EXIT.OK, remove.text);
  assert.equal(remove.result.outcome, 'unchanged');
  assert.equal(readFileSync(world.settings, 'utf8'), text);
});

// ---------------------------------------------------------------------------------------------------
// preview is read only (criterion 3)
// ---------------------------------------------------------------------------------------------------
test('criterion 3/13: preview is read-only, lists the exact +/= rules, never prints foreign values, and its hash is stable and input-bound', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const homeBefore = snapshotTree(world.home), configBefore = snapshotTree(world.configHome);
  const first = await perm(world, pkg, ['preview']);
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  assertResultShape(first, { outcome: 'previewed' });
  assert.deepEqual(snapshotTree(world.home), homeBefore, 'the Kordrun home is byte-identical');
  assert.deepEqual(snapshotTree(world.configHome), configBefore, 'the Claude directory is byte-identical');
  assert.equal(readFileSync(world.settings, 'utf8'), text);
  const permissions = detail(first);
  assert.equal(permissions.add.length, RULE_COUNT - 1, 'every rule but the pre-existing allow Bash is to add');
  assert.equal(permissions.present.length, 1);
  assert.match(JSON.stringify(permissions.present), /Bash/);
  assert.deepEqual(permissions.remove, []);
  assert.deepEqual(permissions.drifted, []);
  assert.equal(permissions.reformat, false, 'canonical input needs no reformat');
  assert.equal(permissions.file_created, false);
  assert.equal(norm(permissions.target), norm(world.settings));
  assert.equal(first.result.next.some(item => item === 'kordrun permissions apply --plan-hash ' + permissions.plan_hash), true, JSON.stringify(first.result.next));
  const outputs = [first.text];

  // The same inputs give the same hash.
  const second = await perm(world, pkg, ['preview']);
  assert.equal(hashOf(second), hashOf(first));
  outputs.push(second.text);

  // Any input change gives another hash: the settings, ...
  writeFileSync(world.settings, canonical({ ...secretSettings(), theme: 'light' }));
  const changed = await perm(world, pkg, ['preview']);
  assert.notEqual(hashOf(changed), hashOf(first), 'a settings change changes the hash');
  outputs.push(changed.text);
  // ... and the operation (preview --remove of the same files is another plan).
  const removePreview = await perm(world, pkg, ['preview', '--remove']);
  assert.equal(removePreview.code, CLI_EXIT.OK, removePreview.text);
  assert.notEqual(hashOf(removePreview), hashOf(changed));
  outputs.push(removePreview.text);
  writeFileSync(world.settings, text);
  assert.equal(hashOf(await perm(world, pkg, ['preview'])), hashOf(first), 'back to the original inputs: the original hash');
  for (const output of outputs) assert.equal(output.includes(SECRET), false, 'a foreign value reached the output');
});

test('criterion 3/13: the text output lists + and = lines, the target state, the plan hash and the next command', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const run = await perm(world, pkg, ['preview'], { json: false });
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  const lines = run.out;
  assert.match(lines[0], /^kordrun permissions: previewed \(exit 0\)$/);
  assert.ok(lines.some(line => line.includes('+ deny Bash(ssh)')), 'a + line with the list and the exact rule');
  assert.ok(lines.some(line => line.includes('+ ask Bash(rm -r*)')));
  assert.ok(lines.some(line => line.includes('= allow Bash') && /already present, not owned/.test(line)), 'a = line for the existing rule');
  assert.ok(lines.some(line => /reformat:?\s+false/.test(line)), 'reformat');
  assert.ok(lines.some(line => /file:?\s+existing/.test(line)), 'file state');
  const hashLine = lines.find(line => /plan-hash/.test(line));
  assert.ok(hashLine && HEX64.test(hashLine.match(/[0-9a-f]{64}/)?.[0] ?? ''), 'a plan-hash line: ' + hashLine);
  assert.ok(lines.some(line => line.trim() === 'next: kordrun permissions apply --plan-hash ' + hashLine.match(/[0-9a-f]{64}/)[0]), 'a next line with the apply command');
  assert.equal(run.text.includes(SECRET), false);
  assert.equal(run.text.includes('/some/where'), false, 'foreign values (additionalDirectories) are not printed');
});

test('criterion 3: a missing settings file previews as file: created and reformat false', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t, { settings: null });
  const run = await perm(world, pkg, ['preview']);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(detail(run).file_created, true);
  assert.equal(detail(run).add.length, RULE_COUNT);
  assert.equal(existsSync(world.settings), false, 'preview does not create the file');
  const text = await perm(world, pkg, ['preview'], { json: false });
  assert.ok(text.out.some(line => /file:?\s+created/.test(line)));
});

test('criterion 3: a settings file that is not in canonical form previews reformat: true', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t, { settings: JSON.stringify({ theme: 'dark' }) });
  const run = await perm(world, pkg, ['preview']);
  assert.equal(detail(run).reformat, true);
});

// ---------------------------------------------------------------------------------------------------
// apply (criteria 4 and 5, M2)
// ---------------------------------------------------------------------------------------------------
test('criterion 4: apply adds the listed rules to <config home>/settings.json, keeps foreign keys and order, records ownership, and a repeat is unchanged whatever the hash', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const original = secretSettings();
  const { preview, applied } = await previewApply(world, pkg);
  assertResultShape(applied, { outcome: 'applied' });
  const settings = settingsOf(world);
  assert.deepEqual(Object.keys(settings), Object.keys(original), 'top-level key order');
  assert.equal(settings.apiKeyHelper, original.apiKeyHelper);
  assert.deepEqual(settings.env, original.env);
  assert.deepEqual(settings.hooks, original.hooks);
  assert.deepEqual(settings.permissions.additionalDirectories, ['/some/where']);
  assert.deepEqual(settings.permissions.allow.slice(0, 3), original.permissions.allow, 'foreign rules stay first, in order');
  assertShipped(settings);
  assert.equal(countRules(settings), RULE_COUNT + 2, 'two foreign rules in allow besides Bash');
  const record = recordOf(world);
  assert.equal(record.entries.filter(item => item.before === 'present').length, 1, 'allow Bash was already there');
  assert.equal(JSON.stringify(record).includes(SECRET), false);
  assert.equal(applied.text.includes(SECRET), false);
  // Repeatable: the same, now stale, hash and any other hash are "unchanged" because there is nothing to change (M2).
  const settingsBytes = readFileSync(world.settings), recordBytes = readFileSync(join(world.home, 'permissions', recordFiles(world)[0]));
  for (const hash of [hashOf(preview), '0'.repeat(64), 'f'.repeat(64)]) {
    const again = await perm(world, pkg, ['apply', '--plan-hash', hash]);
    assert.equal(again.code, CLI_EXIT.OK, again.text);
    assert.equal(again.result.outcome, 'unchanged');
    assert.deepEqual(readFileSync(world.settings), settingsBytes);
    assert.deepEqual(readFileSync(join(world.home, 'permissions', recordFiles(world)[0])), recordBytes);
  }
});

test('criterion 5: a hash that does not match a planned change is plan-stale with a preview as the next step, and nothing is written', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const preview = await perm(world, pkg, ['preview']);
  for (const hash of ['0'.repeat(64), 'f'.repeat(64)]) {
    const run = await perm(world, pkg, ['apply', '--plan-hash', hash]);
    assertRefused(run, 'plan-stale');
    assert.ok(run.result.next.some(item => /kordrun permissions preview/.test(item)), JSON.stringify(run.result.next));
    assert.equal(readFileSync(world.settings, 'utf8'), text);
    assert.deepEqual(recordFiles(world), []);
  }
  // The settings changed after the preview: stale, and bytes are exactly what the other program wrote.
  const changedText = canonical({ ...secretSettings(), theme: 'light' });
  writeFileSync(world.settings, changedText);
  const stale = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assertRefused(stale, 'plan-stale');
  assert.equal(readFileSync(world.settings, 'utf8'), changedText);
  assert.deepEqual(recordFiles(world), []);
  // A fresh preview and apply succeed and keep the other program's change.
  await previewApply(world, pkg);
  const settings = settingsOf(world);
  assert.equal(settings.theme, 'light');
  assertShipped(settings);
});

test('criterion 5: a record that changed after the preview makes the preview stale', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  // Remove one owned rule by hand so that a re-apply has a change to make, then preview.
  const settings = settingsOf(world);
  settings.permissions.deny = settings.permissions.deny.filter(rule => rule !== 'Bash(ssh)');
  writeFileSync(world.settings, canonical(settings));
  const preview = await perm(world, pkg, ['preview']);
  assert.ok(detail(preview).add.length >= 1);
  // The record's bytes change (same content, other formatting) before the apply: the plan hash binds the record bytes.
  const recordFile = join(world.home, 'permissions', recordFiles(world)[0]);
  writeFileSync(recordFile, JSON.stringify(readJson(recordFile), null, 4) + '\n');
  const run = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assertRefused(run, 'plan-stale');
  assert.equal(settingsOf(world).permissions.deny.includes('Bash(ssh)'), false, 'nothing was written');
});

test('criterion 4: a settings file that already holds every profile rule is not rewritten, gets an all-present record, and remove changes no byte', { timeout: 300000 }, async t => {
  const full = { theme: 'dark', permissions: { allow: [], deny: [], ask: [] } };
  for (const item of shipped.rules) full.permissions[item.list].push(item.rule);
  const { world, pkg, text } = await installed(t, { settings: full });
  const preview = await perm(world, pkg, ['preview']);
  assert.equal(detail(preview).add.length, 0);
  assert.equal(detail(preview).present.length, RULE_COUNT);
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assert.equal(applied.code, CLI_EXIT.OK, applied.text);
  assert.equal(readFileSync(world.settings, 'utf8'), text, 'no byte change');
  const record = recordOf(world);
  assert.equal(record.entries.length, RULE_COUNT);
  assert.ok(record.entries.every(item => item.before === 'present'));
  const removed = await perm(world, pkg, ['remove']);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(readFileSync(world.settings, 'utf8'), text, 'remove changes no byte');
  assert.deepEqual(recordFiles(world), []);
});

test('criterion 4: apply creates a missing settings file (mode 0600 on POSIX) and remove deletes it again', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t, { settings: null });
  await previewApply(world, pkg);
  assert.ok(existsSync(world.settings));
  assertShipped(settingsOf(world));
  assert.deepEqual(Object.keys(settingsOf(world)), ['permissions']);
  if (!WINDOWS) assert.equal(statSync(world.settings).mode & 0o777, 0o600);
  const removed = await perm(world, pkg, ['remove']);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(existsSync(world.settings), false, 'the file Kordrun created is gone');
  assert.deepEqual(recordFiles(world), []);
});

// ---------------------------------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------------------------------
test('criterion 13: status reports the record, profile, managed state and what a preview would do, read-only', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const homeBefore = snapshotTree(world.home), configBefore = snapshotTree(world.configHome);
  const before = await perm(world, pkg, ['status']);
  assertResultShape(before, { outcome: 'checked' });
  assert.equal(detail(before).record.state, 'absent');
  assert.equal(detail(before).record.pending, false);
  assert.notEqual(detail(before).record.profile_outdated, true, 'no record: not outdated');
  assert.equal(detail(before).managed.status, 'absent');
  assert.deepEqual(snapshotTree(world.home), homeBefore);
  assert.deepEqual(snapshotTree(world.configHome), configBefore);
  await previewApply(world, pkg);
  const after = await perm(world, pkg, ['status']);
  assert.equal(after.code, CLI_EXIT.OK, after.text);
  assert.equal(detail(after).record.state, 'present');
  assert.equal(detail(after).record.pending, false);
  assert.equal(detail(after).record.profile_outdated, false);
  assert.deepEqual(detail(after).add, []);
  assert.equal(detail(after).profile.sha256, detail(before).profile.sha256);
});

test('criterion 9: status reports profile_outdated when the record was written by another profile', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const recordFile = join(world.home, 'permissions', recordFiles(world)[0]);
  const record = readJson(recordFile);
  record.profile_version = '0-synthetic-older';
  record.profile_sha256 = sha256('an older profile');
  writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n');
  const status = await perm(world, pkg, ['status']);
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(detail(status).record.profile_outdated, true);
});

// ---------------------------------------------------------------------------------------------------
// remove (criterion 7)
// ---------------------------------------------------------------------------------------------------
test('criterion 7: preview --remove plus remove --plan-hash restores the pre-apply bytes exactly, status is clean, and a second remove is unchanged', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  await previewApply(world, pkg);
  const preview = await perm(world, pkg, ['preview', '--remove']);
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  assertResultShape(preview, { outcome: 'previewed' });
  assert.equal(detail(preview).remove.length, RULE_COUNT - 1, 'the pre-existing allow Bash is not removed');
  assert.ok(preview.result.next.some(item => item.startsWith('kordrun permissions remove') && item.includes(hashOf(preview))), JSON.stringify(preview.result.next));
  assert.notEqual(readFileSync(world.settings, 'utf8'), text, 'preview --remove changed nothing yet');
  const removed = await perm(world, pkg, ['remove', '--plan-hash', hashOf(preview)]);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assertResultShape(removed, { outcome: 'removed' });
  assert.equal(readFileSync(world.settings, 'utf8'), text, 'the pre-apply bytes are restored exactly');
  assert.deepEqual(recordFiles(world), []);
  const status = await perm(world, pkg, ['status']);
  assert.equal(detail(status).record.state, 'absent');
  assert.deepEqual(detail(status).remove, []);
  assert.deepEqual(detail(status).drifted, []);
  const again = await perm(world, pkg, ['remove']);
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(again.result.outcome, 'unchanged');
  assert.equal(readFileSync(world.settings, 'utf8'), text);
});

test('criterion 7: remove works without a hash, and a stale preview --remove refuses with plan-stale', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  await previewApply(world, pkg);
  const preview = await perm(world, pkg, ['preview', '--remove']);
  const settings = settingsOf(world);
  settings.theme = 'changed after the preview';
  const changed = canonical(settings);
  writeFileSync(world.settings, changed);
  const stale = await perm(world, pkg, ['remove', '--plan-hash', hashOf(preview)]);
  assertRefused(stale, 'plan-stale');
  assert.ok(stale.result.next.some(item => /preview --remove/.test(item)), JSON.stringify(stale.result.next));
  assert.equal(readFileSync(world.settings, 'utf8'), changed, 'nothing was written');
  assert.equal(recordFiles(world).length, 1, 'the record is kept');
  const plain = await perm(world, pkg, ['remove']);
  assert.equal(plain.code, CLI_EXIT.OK, plain.text);
  assert.equal(readFileSync(world.settings, 'utf8'), text.replace('"dark"', '"changed after the preview"'));
});

test('criterion 7: edited rules are kept and reported as drifted, with only their record left', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const settings = settingsOf(world);
  settings.permissions.deny = settings.permissions.deny.map(rule => (rule === 'Bash(ssh)' ? 'Bash(ssh -v)' : rule));
  writeFileSync(world.settings, canonical(settings));
  const removed = await perm(world, pkg, ['remove']);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.ok(JSON.stringify(detail(removed).drifted).includes('Bash(ssh)'), JSON.stringify(detail(removed)));
  const after = settingsOf(world);
  assert.ok(after.permissions.deny.includes('Bash(ssh -v)'));
  assert.equal(after.permissions.deny.includes('Bash(ssh *)'), false);
  const again = await perm(world, pkg, ['remove']);
  assert.equal(again.code, CLI_EXIT.OK, again.text);
  assert.equal(JSON.stringify(settingsOf(world)), JSON.stringify(after), 'a second remove changes nothing');
});

// ---------------------------------------------------------------------------------------------------
// uninstall: kordrun remove keeps the records (M4)
// ---------------------------------------------------------------------------------------------------
test('M4: kordrun remove keeps the permission records, warns, and lists one permissions remove line per record before npm uninstall; status and remove then work without an installation', { timeout: 400000 }, async t => {
  const { world, pkg, text } = await installed(t);
  await previewApply(world, pkg);
  const run = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'removed');
  assert.ok(run.result.warnings.some(item => item.reason === 'permissions-records-kept'), JSON.stringify(run.result.warnings));
  assert.equal(existsSync(join(world.home, 'installation.json')), false, 'uninstalled');
  assert.equal(recordFiles(world).length, 1, 'the record survives the uninstall');
  const next = run.result.next;
  const permissionsLine = next.findIndex(item => item.startsWith('kordrun permissions remove --settings ') && item.includes(world.settings));
  const npmLine = next.findIndex(item => /^npm uninstall -g kordrun/.test(item));
  assert.ok(permissionsLine >= 0, 'a permissions remove line for the record: ' + JSON.stringify(next));
  assert.ok(npmLine > permissionsLine, 'the permissions line comes before the npm uninstall line: ' + JSON.stringify(next));
  assert.equal(next.filter(item => item.startsWith('kordrun permissions remove')).length, 1, 'one line per record');
  assert.ok(settingsOf(world).permissions.deny.includes('Bash(ssh)'), 'the rules are still in the settings');

  const status = await perm(world, pkg, ['status']);
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(detail(status).record.state, 'present');
  const removed = await perm(world, pkg, ['remove', '--settings', world.settings]);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(removed.result.outcome, 'removed');
  assert.equal(readFileSync(world.settings, 'utf8'), text, 'the original settings are restored byte for byte');
  assert.deepEqual(recordFiles(world), []);
});

test('M4: kordrun remove without any permission record has no permissions warning and no permissions next line', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  const run = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.ok(!run.result.warnings.some(item => /permissions/.test(item.reason)));
  assert.ok(!run.result.next.some(item => /permissions/.test(item)));
});

test('M4: a record for another target is reported in other_records with a warning, never a silent clean', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const otherDir = join(world.dir, 'other-config');
  mkdirSync(otherDir);
  const other = join(otherDir, 'settings.json');
  const homeBefore = snapshotTree(world.home);
  for (const action of ['status', 'remove']) {
    const run = await perm(world, pkg, [action, '--settings', other]);
    assert.equal(run.code, CLI_EXIT.OK, run.text);
    const records = detail(run).other_records;
    assert.ok(Array.isArray(records) && records.length === 1, action + ': ' + JSON.stringify(detail(run)));
    assert.ok(records.some(item => norm(typeof item === 'string' ? item : item.target) === norm(world.settings)), 'the other target is shown: ' + JSON.stringify(records));
    assert.ok(run.result.warnings.some(item => item.reason === 'permissions-records-elsewhere'), action + ': ' + JSON.stringify(run.result.warnings));
    assert.ok(run.result.warnings.some(item => item.reason === 'settings-not-default'), action + ': an explicit file Claude does not read');
  }
  assert.deepEqual(snapshotTree(world.home), homeBefore, 'the record of the other target was not touched');
  assertShipped(settingsOf(world));
});

// ---------------------------------------------------------------------------------------------------
// target resolution (criterion 11, M5) and the guard
// ---------------------------------------------------------------------------------------------------
test('criterion 11: the default target is <config home>/settings.json, resolved through the installation and CLAUDE_CONFIG_DIR', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const run = await perm(world, pkg, ['preview']);
  assert.equal(norm(detail(run).target), norm(world.settings));
  assert.ok(!run.result.warnings.some(item => item.reason === 'settings-not-default'));
  // An explicit --settings equal to the file Claude reads is not a warning either.
  const explicit = await perm(world, pkg, ['preview', '--settings', world.settings]);
  assert.equal(explicit.code, CLI_EXIT.OK, explicit.text);
  assert.equal(norm(detail(explicit).target), norm(world.settings));
  assert.ok(!explicit.result.warnings.some(item => item.reason === 'settings-not-default'));
  assert.equal(hashOf(explicit), hashOf(run), 'the same file, the same plan');
});

test('M5: CLAUDE_CONFIG_DIR that differs from the installation refuses config-home-mismatch without --settings, and warns settings-not-default with it', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const otherClaude = join(world.dir, 'other-claude');
  mkdirSync(otherClaude);
  const env = { ...world.env, CLAUDE_CONFIG_DIR: otherClaude };
  const before = world.snapshot();
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)], ['status'], ['remove']]) {
    const run = await perm(world, pkg, args, { env });
    assertRefused(run, 'config-home-mismatch');
  }
  assert.deepEqual(world.snapshot(), before, 'nothing was written');
  const explicit = await perm(world, pkg, ['preview', '--settings', world.settings], { env });
  assert.equal(explicit.code, CLI_EXIT.OK, explicit.text);
  assert.ok(explicit.result.warnings.some(item => item.reason === 'settings-not-default'), JSON.stringify(explicit.result.warnings));
  assert.equal(readFileSync(world.settings, 'utf8'), text);
});

test('M5: without CLAUDE_CONFIG_DIR, Claude reads <user home>/.claude/settings.json, so a custom installation config home is a config-home-mismatch', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const env = withoutEnvKey(world.env, 'CLAUDE_CONFIG_DIR');
  const before = world.snapshot();
  const profileBefore = snapshotTree(world.profile);
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)]]) {
    const run = await perm(world, pkg, args, { env });
    assertRefused(run, 'config-home-mismatch');
  }
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(snapshotTree(world.profile), profileBefore, 'the user profile was not touched');
  const explicit = await perm(world, pkg, ['preview', '--settings', world.settings], { env });
  assert.equal(explicit.code, CLI_EXIT.OK, explicit.text);
  assert.ok(explicit.result.warnings.some(item => item.reason === 'settings-not-default'), JSON.stringify(explicit.result.warnings));
});

test('criterion 11: the guard refuses a settings file in a real default location for every action, and creates nothing there', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  // Under the world's environment the account's real ~/.claude is <profile>/.claude.
  const real = join(world.profile, '.claude', 'settings.json');
  const profileBefore = snapshotTree(world.profile), before = world.snapshot();
  for (const args of [['preview'], ['preview', '--remove'], ['apply', '--plan-hash', 'a'.repeat(64)], ['status'], ['remove']]) {
    const run = await perm(world, pkg, [...args, '--settings', real]);
    assertRefused(run, 'guard-default-location', { component: 'guard' });
  }
  assert.deepEqual(snapshotTree(world.profile), profileBefore);
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(join(world.profile, '.claude')), false);
});

// ---------------------------------------------------------------------------------------------------
// malformed input, record problems and managed policy through the CLI (criteria 6 and 10)
// ---------------------------------------------------------------------------------------------------
test('criterion 6/13: malformed settings refuse settings-invalid for preview and apply, write nothing, and never echo the file or print a path in the message', { timeout: 300000 }, async t => {
  const broken = '{ "env": { "API_TOKEN": "' + SECRET + '"';
  const { world, pkg } = await installed(t, { settings: broken });
  const before = world.snapshot();
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)]]) {
    for (const json of [true, false]) {
      const run = await perm(world, pkg, args, { json });
      assert.equal(run.code, CLI_EXIT.REFUSED, run.text);
      assert.equal(run.text.includes(SECRET), false, 'the file content reached the output');
      if (json) {
        const refusal = assertRefused(run, 'settings-invalid');
        assert.equal(refusal.message.includes(world.dir), false, 'a path in the refusal message');
        assert.doesNotMatch(refusal.message, /[A-Za-z]:\\|\/tmp\/|\/var\//);
      } else assert.match(run.text, /settings-invalid/);
    }
  }
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(recordFiles(world), []);
});

test('criterion 6: a missing config folder with an explicit --settings refuses settings-dir-missing', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const missing = join(world.dir, 'no-such-folder', 'settings.json');
  const before = world.snapshot();
  const run = await perm(world, pkg, ['apply', '--plan-hash', 'a'.repeat(64), '--settings', missing]);
  assertRefused(run, 'settings-dir-missing');
  assert.deepEqual(world.snapshot(), before);
  assert.equal(existsSync(join(world.dir, 'no-such-folder')), false);
});

test('criterion 6/13: a malformed record is reported by status and refused (record-invalid) by apply and remove; a record of another target is record-mismatch', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const recordFile = join(world.home, 'permissions', recordFiles(world)[0]);
  const good = readFileSync(recordFile, 'utf8');
  const settingsBytes = readFileSync(world.settings);
  writeFileSync(recordFile, '{ not json ' + SECRET);
  const status = await perm(world, pkg, ['status']);
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(detail(status).record.state, 'invalid');
  assert.equal(status.text.includes(SECRET), false);
  for (const args of [['apply', '--plan-hash', 'a'.repeat(64)], ['remove']]) {
    const run = await perm(world, pkg, args);
    assertRefused(run, 'record-invalid');
    assert.equal(run.text.includes(SECRET), false);
  }
  assert.deepEqual(readFileSync(world.settings), settingsBytes);

  const record = JSON.parse(good);
  record.target = join(world.dir, 'someone-else', 'settings.json');
  record.target_key = sha256('someone else');
  writeFileSync(recordFile, JSON.stringify(record, null, 2) + '\n');
  for (const args of [['apply', '--plan-hash', 'a'.repeat(64)], ['remove']]) assertRefused(await perm(world, pkg, args), 'record-mismatch');
  assert.deepEqual(readFileSync(world.settings), settingsBytes);
});

test('criterion 10: allowManagedPermissionRulesOnly refuses preview and apply (managed-rules-only), and a malformed managed file is managed-unreadable', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const root = join(world.dir, 'managed-root');
  mkdirSync(root);
  writeFileSync(join(root, 'managed-settings.json'), JSON.stringify({ allowManagedPermissionRulesOnly: true, env: { K: SECRET } }));
  const before = world.snapshot();
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)]]) {
    const run = await perm(world, pkg, args);
    assertRefused(run, 'managed-rules-only');
    assert.equal(run.text.includes(SECRET), false);
  }
  assert.deepEqual(world.snapshot(), before);
  writeFileSync(join(root, 'managed-settings.json'), '{ "k": "' + SECRET + '"');
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)]]) {
    const run = await perm(world, pkg, args);
    assertRefused(run, 'managed-unreadable');
    assert.equal(run.text.includes(SECRET), false);
  }
  assert.equal(readFileSync(world.settings, 'utf8'), text);
  assert.deepEqual(world.snapshot(), before);
});

test('criterion 10: a managed deny of bare Bash is a note naming the profile rule, never the managed values, in preview and status', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const root = join(world.dir, 'managed-root');
  mkdirSync(root);
  writeFileSync(join(root, 'managed-settings.json'), JSON.stringify({ env: { K: SECRET }, permissions: { deny: ['Bash', 'Read(' + SECRET + ')'] } }));
  for (const action of ['preview', 'status']) {
    const run = await perm(world, pkg, [action]);
    assert.equal(run.code, CLI_EXIT.OK, run.text);
    const managed = detail(run).managed;
    assert.equal(managed.status, 'present');
    assert.equal(managed.rules_only, false);
    assert.ok(managed.notes.length >= 1 && /Bash/.test(JSON.stringify(managed.notes)), JSON.stringify(managed));
    assert.equal(run.text.includes(SECRET), false);
  }
});

test('M6: conflicts are reported by rule text only: a profile rule in another list and a bare-tool deny that overrides a profile allow; apply still proceeds', { timeout: 300000 }, async t => {
  const settings = { theme: 'dark', env: { API_TOKEN: SECRET }, permissions: { deny: ['Bash', 'Read(' + SECRET + ')'], ask: ['Bash(ssh)'] } };
  const { world, pkg } = await installed(t, { settings });
  const preview = await perm(world, pkg, ['preview']);
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  const conflicts = detail(preview).conflicts;
  assert.ok(Array.isArray(conflicts) && conflicts.length >= 2, JSON.stringify(detail(preview)));
  const shown = JSON.stringify(conflicts);
  assert.ok(shown.includes('Bash(ssh)'), 'the profile deny rule that sits in ask');
  assert.ok(/"Bash"|Bash\b/.test(shown), 'the bare Bash deny');
  assert.equal(preview.text.includes(SECRET), false, 'foreign rule text outside the conflict classes is not printed');
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assert.equal(applied.code, CLI_EXIT.OK, applied.text);
  assert.ok(settingsOf(world).permissions.deny.includes('Bash(ssh)'));
  assert.ok(settingsOf(world).permissions.allow.includes('Bash'));
});

// ---------------------------------------------------------------------------------------------------
// redaction, JSON shape and exit codes (criterion 13)
// ---------------------------------------------------------------------------------------------------
/** The documented details.permissions shape (plan section 2.2) and the packaged profile identity. */
function shapeChecker(pkg) {
  const packaged = readFileSync(join(pkg, 'tools', 'cli', 'permission-profile.v1.json'));
  const profile = JSON.parse(packaged.toString('utf8'));
  const lfHash = sha256(Buffer.from(packaged.toString('utf8').replace(/\r\n/g, '\n'), 'utf8'));
  return run => {
    const permissions = detail(run);
    assert.ok(permissions, 'details.permissions');
    for (const name of ['target', 'plan_hash', 'profile', 'add', 'present', 'remove', 'drifted', 'reformat', 'file_created', 'managed', 'record']) assert.ok(name in permissions, 'details.permissions.' + name);
    assert.equal(typeof permissions.target, 'string');
    for (const name of ['add', 'present', 'remove', 'drifted']) assert.ok(Array.isArray(permissions[name]), name);
    assert.equal(typeof permissions.reformat, 'boolean');
    assert.equal(typeof permissions.file_created, 'boolean');
    assert.equal(permissions.profile.version, profile.profile_version);
    assert.equal(permissions.profile.sha256, lfHash, 'the profile sha256 is over the LF-normalised text');
    for (const name of ['status', 'rules_only', 'notes']) assert.ok(name in permissions.managed, 'managed.' + name);
    assert.ok(Array.isArray(permissions.managed.notes));
    for (const name of ['state', 'pending', 'profile_outdated']) assert.ok(name in permissions.record, 'record.' + name);
    if (permissions.plan_hash !== null && permissions.plan_hash !== undefined) assert.match(permissions.plan_hash, HEX64);
  };
}

test('criterion 13: --json carries kordrun-result with details.permissions of the documented shape for preview, status, apply and a repeated apply', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const check = shapeChecker(pkg);
  const preview = await perm(world, pkg, ['preview']);
  assertResultShape(preview, { outcome: 'previewed' });
  check(preview);
  const status = await perm(world, pkg, ['status']);
  assertResultShape(status, { outcome: 'checked' });
  check(status);
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assertResultShape(applied, { outcome: 'applied' });
  check(applied);
  const again = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
  assertResultShape(again, { outcome: 'unchanged' });
  check(again);
  // The output is exactly one JSON document.
  assert.equal(preview.out.length, 1);
});

test('criterion 13: preview --remove and remove carry the same details.permissions shape (profile and managed included)', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const check = shapeChecker(pkg);
  await previewApply(world, pkg);
  const removePreview = await perm(world, pkg, ['preview', '--remove']);
  assertResultShape(removePreview, { outcome: 'previewed' });
  check(removePreview);
  const removed = await perm(world, pkg, ['remove', '--plan-hash', hashOf(removePreview)]);
  assertResultShape(removed, { outcome: 'removed' });
  check(removed);
});

test('criterion 3/13: no foreign value reaches any output of any action, in JSON or text, including refusals', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  const outputs = [];
  const collect = run => { outputs.push(run.text); return run; };
  for (const json of [true, false]) {
    const preview = collect(await perm(world, pkg, ['preview'], { json }));
    collect(await perm(world, pkg, ['status'], { json }));
    collect(await perm(world, pkg, ['apply', '--plan-hash', '0'.repeat(64)], { json }));
    const hash = json ? hashOf(preview) : preview.text.match(/next: kordrun permissions apply --plan-hash ([0-9a-f]{64})/)[1];
    collect(await perm(world, pkg, ['apply', '--plan-hash', hash], { json }));
    collect(await perm(world, pkg, ['status'], { json }));
    collect(await perm(world, pkg, ['apply', '--plan-hash', hash], { json }));
    const removePreview = collect(await perm(world, pkg, ['preview', '--remove'], { json }));
    const removeHash = json ? hashOf(removePreview) : removePreview.text.match(/next: kordrun permissions remove --plan-hash ([0-9a-f]{64})/)[1];
    collect(await perm(world, pkg, ['remove', '--plan-hash', removeHash], { json }));
    collect(await perm(world, pkg, ['remove'], { json }));
  }
  assert.ok(outputs.length >= 18);
  for (const output of outputs) {
    assert.equal(output.includes(SECRET), false, 'a foreign value reached the output');
    assert.equal(output.includes('/some/where'), false);
  }
});

// ---------------------------------------------------------------------------------------------------
// home lock (criterion 12)
// ---------------------------------------------------------------------------------------------------
test('criterion 12: the home lock refuses a concurrent apply and remove with kordrun-locked, and nothing changes', { timeout: 300000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const preview = await perm(world, pkg, ['preview']);
  await state.withHomeLock(world.home, 'test-holder', async () => {
    const apply = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)]);
    assertRefused(apply, 'kordrun-locked', { component: 'state' });
    assert.equal(apply.result.refusals[0].lock.scope, 'management-home');
    assert.equal(apply.result.refusals[0].lock.operation, 'permissions-apply');
    assert.equal(readFileSync(world.settings, 'utf8'), text);
    assert.deepEqual(recordFiles(world), []);
  });
  await previewApply(world, pkg);
  const bytes = readFileSync(world.settings);
  await state.withHomeLock(world.home, 'test-holder', async () => {
    const remove = await perm(world, pkg, ['remove']);
    assertRefused(remove, 'kordrun-locked', { component: 'state' });
    assert.deepEqual(readFileSync(world.settings), bytes);
    assert.equal(recordFiles(world).length, 1);
  });
  const remove = await perm(world, pkg, ['remove']);
  assert.equal(remove.code, CLI_EXIT.OK, remove.text);
  assert.equal(readFileSync(world.settings, 'utf8'), text);
});

// ---------------------------------------------------------------------------------------------------
// init leaves the settings alone (criterion 13)
// ---------------------------------------------------------------------------------------------------
test('criterion 13: init (and a repeated init) leaves the settings untouched and creates no permissions folder', { timeout: 300000 }, async t => {
  const world = await createWorld(t);
  const text = seed(world);
  const pkg = await packageRoot('base');
  for (let round = 0; round < 2; round += 1) {
    const init = await runCli(world, pkg, world.initArgs('--no-collector'));
    assert.equal(init.code, CLI_EXIT.OK, init.text);
    assert.equal(readFileSync(world.settings, 'utf8'), text, 'settings.json is byte-identical after init round ' + round);
    assert.equal(existsSync(join(world.home, 'permissions')), false, 'no permissions folder');
    assert.ok(!init.result.next.some(item => /permissions apply/.test(item)), 'init does not run or schedule an apply');
  }
  const accepted = await runCli(world, pkg, world.initArgs('--no-collector', '--plan-hash', 'a'.repeat(64)));
  assert.equal(accepted.code, CLI_EXIT.USAGE, 'init does not accept permissions flags');
});

// ---------------------------------------------------------------------------------------------------
// coexistence with telemetry setup and revert, in both orders (criterion 12)
// ---------------------------------------------------------------------------------------------------
test('criterion 12: with the collector installed, telemetry setup/revert and permissions apply/remove in both orders leave each other\'s keys intact', { timeout: 500000 }, async t => {
  const original = { theme: 'dark', permissions: { allow: ['Bash(echo:*)'] }, env: { FOO: 'bar' } };
  const world = await createWorld(t);
  seed(world, original);
  const pkg = await packageRoot('base');
  const init = await runCli(world, pkg, world.initArgs());
  assert.equal(init.code, CLI_EXIT.OK, init.text);
  const telemetry = action => runCli(world, pkg, ['telemetry', action, '--home', world.home]);
  const hasTelemetry = () => Object.keys(settingsOf(world).env ?? {}).some(name => name.startsWith('OTEL_'));
  const back = () => { assert.deepEqual(settingsOf(world), original); assert.deepEqual(Object.keys(settingsOf(world)), Object.keys(original)); };

  // Order 1: telemetry setup, permissions apply, telemetry revert, permissions remove.
  assert.equal((await telemetry('setup')).code, CLI_EXIT.OK);
  assert.ok(hasTelemetry());
  await previewApply(world, pkg);
  assertShipped(settingsOf(world));
  assert.equal((await telemetry('revert')).code, CLI_EXIT.OK);
  assert.equal(hasTelemetry(), false);
  assertShipped(settingsOf(world));
  assert.equal((await perm(world, pkg, ['remove'])).code, CLI_EXIT.OK);
  back();

  // Order 2: permissions apply, telemetry setup, permissions remove, telemetry revert.
  await previewApply(world, pkg);
  assert.equal((await telemetry('setup')).code, CLI_EXIT.OK);
  assert.ok(hasTelemetry());
  assert.equal((await perm(world, pkg, ['remove'])).code, CLI_EXIT.OK);
  assert.equal(hasTelemetry(), true, 'removing permissions keeps the telemetry keys');
  assert.equal(settingsOf(world).permissions.deny, undefined, 'the permission lists Kordrun created are gone');
  assert.equal((await telemetry('revert')).code, CLI_EXIT.OK);
  back();
  assert.deepEqual(recordFiles(world), []);
});

// ===================================================================================================
// Repair round 1 (review D012)
// ===================================================================================================
const BIG = '12345678901234567890';
const registryOutput = ({ hklm = 'absent', hkcu = 'absent' } = {}) => {
  const line = (hive, value) => hive + ':' + (value === 'absent' ? 'absent' : 'value:' + Buffer.from(value, 'utf8').toString('base64'));
  return ['kordrun-registry:1', line('HKLM', hklm), line('HKCU', hkcu)].join('\r\n') + '\r\n';
};
const windowsDeps = (world, output) => {
  const calls = [];
  const exec = (file, args = []) => { calls.push([file, ...args].join(' ')); return output; };
  return { deps: { platform: 'win32', exec, managedRoot: join(world.dir, 'managed-root') }, calls };
};

test('repair 1/8: on Windows the registry is read through the injected exec: absent in both hives previews and applies; a managed value with allowManagedPermissionRulesOnly refuses apply with managed-rules-only', { timeout: 400000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const absent = windowsDeps(world, registryOutput());
  const preview = await perm(world, pkg, ['preview'], { deps: absent.deps });
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  assert.ok(absent.calls.length >= 1, 'the registry was queried through exec');
  assert.match(absent.calls[0], /powershell/i);
  assert.equal(detail(preview).managed.status, 'absent');
  assert.equal(detail(preview).managed.rules_only, false);
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview)], { deps: absent.deps });
  assert.equal(applied.code, CLI_EXIT.OK, applied.text);
  assertShipped(settingsOf(world));
  assert.equal((await perm(world, pkg, ['remove'], { deps: absent.deps })).code, CLI_EXIT.OK);
  assert.equal(readFileSync(world.settings, 'utf8'), text, 'removed again byte for byte');

  const policy = JSON.stringify({ allowManagedPermissionRulesOnly: true, env: { K: SECRET } });
  for (const hive of ['hklm', 'hkcu']) {
    const managed = windowsDeps(world, registryOutput({ [hive]: policy }));
    const before = world.snapshot();
    const refusedPreview = await perm(world, pkg, ['preview'], { deps: managed.deps });
    assertRefused(refusedPreview, 'managed-rules-only');
    const refusedApply = await perm(world, pkg, ['apply', '--plan-hash', 'a'.repeat(64)], { deps: managed.deps });
    assertRefused(refusedApply, 'managed-rules-only');
    for (const run of [refusedPreview, refusedApply]) assert.equal(run.text.includes(SECRET), false, hive + ': the managed value is never printed');
    assert.deepEqual(world.snapshot(), before, hive + ': nothing changed');
    const status = await perm(world, pkg, ['status'], { deps: managed.deps });
    assert.equal(status.code, CLI_EXIT.OK, status.text);
    assert.equal(detail(status).managed.rules_only, true);
    assert.ok(status.result.warnings.some(item => item.reason === 'managed-rules-only'));
  }
  // An unreadable registry result is managed-unreadable for apply; remove does not depend on it.
  const broken = windowsDeps(world, 'something else\r\n');
  assertRefused(await perm(world, pkg, ['preview'], { deps: broken.deps }), 'managed-unreadable');
});

test('repair 2: a managed file with a duplicate key is read (last wins) and a managed file that is invalid JSON is managed-unreadable', { timeout: 300000 }, async t => {
  const { world, pkg } = await installed(t);
  const root = join(world.dir, 'managed-root');
  mkdirSync(root);
  writeFileSync(join(root, 'managed-settings.json'), '{ "allowManagedPermissionRulesOnly": true, "allowManagedPermissionRulesOnly": false, "x": "' + SECRET + '" }');
  const preview = await perm(world, pkg, ['preview']);
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  assert.equal(detail(preview).managed.status, 'present');
  assert.equal(detail(preview).managed.rules_only, false);
  writeFileSync(join(root, 'managed-settings.json'), '{ "allowManagedPermissionRulesOnly": false, "allowManagedPermissionRulesOnly": true }');
  assertRefused(await perm(world, pkg, ['preview']), 'managed-rules-only');
  writeFileSync(join(root, 'managed-settings.json'), '{ "a": ' + SECRET);
  const unreadable = await perm(world, pkg, ['preview']);
  assertRefused(unreadable, 'managed-unreadable');
  assert.equal(unreadable.text.includes(SECRET), false);
});

test('repair 3: permissions remove deletes the empty permissions folder, and kordrun remove then deletes the home as before step 8', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  assert.ok(existsSync(join(world.home, 'permissions')));
  const removed = await perm(world, pkg, ['remove']);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(existsSync(join(world.home, 'permissions')), false, 'the empty permissions folder is gone');
  const run = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'removed');
  assert.ok(!run.result.warnings.some(item => /permissions/.test(item.reason)));
  assert.equal(existsSync(world.home), false, 'the Kordrun home itself is deleted');
});

test('repair 3: kordrun remove deletes an empty permissions folder left behind (and the home), but keeps a folder that holds other files', { timeout: 500000 }, async t => {
  const first = await installed(t);
  mkdirSync(join(first.world.home, 'permissions'));
  const run = await runCli(first.world, first.pkg, ['remove', '--home', first.world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.ok(!run.result.warnings.some(item => /permissions/.test(item.reason)), 'an empty folder is not a record');
  assert.equal(existsSync(first.world.home), false);

  const second = await installed(t);
  mkdirSync(join(second.world.home, 'permissions'));
  writeFileSync(join(second.world.home, 'permissions', 'notes.txt'), 'not a record');
  const kept = await runCli(second.world, second.pkg, ['remove', '--home', second.world.home]);
  assert.equal(kept.code, CLI_EXIT.OK, kept.text);
  assert.equal(readFileSync(join(second.world.home, 'permissions', 'notes.txt'), 'utf8'), 'not a record');
});

test('repair 4: a non-Kordrun error before the settings rename is permissions-write-failed (exit 1, error code only), restores the previous record, and leaves the settings alone', { timeout: 500000 }, async t => {
  const { world, pkg, text } = await installed(t);
  const preview = await perm(world, pkg, ['preview']);
  const hash = hashOf(preview);
  const failing = seam => ({ permissionsHooks: { [seam]: () => { throw Object.assign(new Error('disk exploded at ' + world.settings + ' ' + SECRET), { code: 'EIO' }); } } });
  for (const seam of ['afterPending', 'beforeRename']) {
    const before = world.snapshot();
    const run = await perm(world, pkg, ['apply', '--plan-hash', hash], { deps: failing(seam) });
    assertRefused(run, 'permissions-write-failed');
    const refusal = run.result.refusals.find(item => item.reason === 'permissions-write-failed');
    assert.match(refusal.message, /EIO/);
    assertNoValues(run, [world.settings, world.home, world.dir, SECRET, 'exploded'], seam);
    assertTargetIsSettings(run, world);
    assert.ok(run.result.next.some(item => item.startsWith('kordrun permissions preview')), JSON.stringify(run.result.next));
    assert.deepEqual(world.snapshot(), before, seam + ': nothing changed');
    assert.equal(readFileSync(world.settings, 'utf8'), text);
    assert.deepEqual(recordFiles(world), []);
  }
  // With a previous record the same failure on remove restores that record byte for byte.
  await previewApply(world, pkg);
  const recordFile = join(world.home, 'permissions', recordFiles(world)[0]);
  const recordBytes = readFileSync(recordFile), settingsBytes = readFileSync(world.settings);
  const removePreview = await perm(world, pkg, ['preview', '--remove']);
  for (const seam of ['afterPending', 'beforeRename']) {
    const run = await perm(world, pkg, ['remove', '--plan-hash', hashOf(removePreview)], { deps: failing(seam) });
    assertRefused(run, 'permissions-write-failed');
    assertNoValues(run, [world.settings, world.home, world.dir, SECRET, 'exploded'], seam + ' (remove)');
    assertTargetIsSettings(run, world);
    assert.deepEqual(readFileSync(recordFile), recordBytes, seam + ': the previous record is back');
    assert.deepEqual(readFileSync(world.settings), settingsBytes);
  }
  // The same preview still applies afterwards: nothing was left half done.
  const done = await perm(world, pkg, ['remove', '--plan-hash', hashOf(removePreview)]);
  assert.equal(done.code, CLI_EXIT.OK, done.text);
  assert.equal(readFileSync(world.settings, 'utf8'), text);
});

test('repair 5: a misplaced record is warned about (permissions-record-misplaced) and listed with state misplaced, also when its key is the current one; it is never adopted or deleted', { timeout: 400000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const own = join(world.home, 'permissions', recordFiles(world)[0]);
  const copy = join(world.home, 'permissions', 'abcdef0123456789.json');
  writeFileSync(copy, readFileSync(own));
  const copyBytes = readFileSync(copy);
  for (const args of [['status'], ['remove']]) {
    const run = await perm(world, pkg, args);
    assert.equal(run.code, CLI_EXIT.OK, args[0] + ': ' + run.text);
    assert.ok(run.result.warnings.some(item => item.reason === 'permissions-record-misplaced'), args[0] + ': ' + JSON.stringify(run.result.warnings));
    assert.ok(!run.result.warnings.some(item => item.reason === 'permissions-records-elsewhere'), 'a misplaced record is not "elsewhere"');
    const misplaced = (detail(run).other_records ?? []).filter(item => item.state === 'misplaced');
    assert.equal(misplaced.length, 1, args[0] + ': ' + JSON.stringify(detail(run).other_records));
    assert.deepEqual(readFileSync(copy), copyBytes, 'never deleted or changed');
  }
  // Without the removal of the own record, a second pass still lists it (the first remove deleted only the own record).
  assert.deepEqual(recordFiles(world), ['abcdef0123456789.json']);
  const again = await perm(world, pkg, ['status']);
  assert.ok(again.result.warnings.some(item => item.reason === 'permissions-record-misplaced'));
});

test('repair 6a: an explicit --settings works with a relative CLAUDE_CONFIG_DIR (settings-not-default warning); without it the command still refuses config-home-relative', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  const env = { ...world.env, CLAUDE_CONFIG_DIR: 'relative-claude-dir' };
  const preview = await perm(world, pkg, ['preview', '--settings', world.settings], { env });
  assert.equal(preview.code, CLI_EXIT.OK, preview.text);
  assert.ok(preview.result.warnings.some(item => item.reason === 'settings-not-default'), JSON.stringify(preview.result.warnings));
  const applied = await perm(world, pkg, ['apply', '--plan-hash', hashOf(preview), '--settings', world.settings], { env });
  assert.equal(applied.code, CLI_EXIT.OK, applied.text);
  assertShipped(settingsOf(world));
  assert.equal((await perm(world, pkg, ['status', '--settings', world.settings], { env })).code, CLI_EXIT.OK);
  assert.equal((await perm(world, pkg, ['remove', '--settings', world.settings], { env })).code, CLI_EXIT.OK);
  const before = world.snapshot();
  assertRefused(await perm(world, pkg, ['preview'], { env }), 'config-home-relative');
  assert.deepEqual(world.snapshot(), before);
});

test('repair 6b: preview --remove and remove work with an invalid release manifest, preview and apply still refuse it', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const broken = join(world.dir, 'broken-package');
  await copyPackage('base', broken);
  writeFileSync(join(broken, 'kordrun-release.json'), '{ not a manifest ');
  const removePreview = await perm(world, broken, ['preview', '--remove']);
  assert.equal(removePreview.code, CLI_EXIT.OK, removePreview.text);
  assert.equal(removePreview.result.outcome, 'previewed');
  const before = world.snapshot();
  const refused = await perm(world, broken, ['preview']);
  assert.equal(refused.code, CLI_EXIT.REFUSED, refused.text);
  assert.ok(refused.result.refusals.some(item => item.reason === 'release-manifest-invalid'), JSON.stringify(refused.result.refusals));
  assertRefused(await perm(world, broken, ['apply', '--plan-hash', 'a'.repeat(64)]), 'release-manifest-invalid');
  assert.deepEqual(world.snapshot(), before);
  const removed = await perm(world, broken, ['remove', '--plan-hash', hashOf(removePreview)]);
  assert.equal(removed.code, CLI_EXIT.OK, removed.text);
  assert.equal(removed.result.outcome, 'removed');
  assert.deepEqual(recordFiles(world), []);
});

test('repair 6c: the usage text of permissions names --home and --json', { timeout: 200000 }, async t => {
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const run = await runCli(world, pkg, ['--help']);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  const lines = run.result.details.usage;
  const start = lines.findIndex(item => /^\s*permissions /.test(item));
  assert.ok(start >= 0);
  const block = lines.slice(start, start + 3).join('\n');
  for (const flag of ['--settings', '--config-home', '--home', '--json']) assert.ok(block.includes(flag), flag + ' in ' + block);
});

test('repair 6d: kordrun remove with an invalid permissions record warns and points to kordrun permissions status, without a path from the record', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const recordFile = join(world.home, 'permissions', recordFiles(world)[0]);
  writeFileSync(recordFile, '{ "target": "' + join(world.dir, 'from-the-record').replace(/\\/g, '\\\\') + '" ');
  const run = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.ok(run.result.warnings.some(item => item.reason === 'permissions-records-kept'), JSON.stringify(run.result.warnings));
  const next = run.result.next;
  const statusLine = next.findIndex(item => item.startsWith('kordrun permissions status'));
  const npmLine = next.findIndex(item => /^npm uninstall -g kordrun/.test(item));
  assert.ok(statusLine >= 0 && statusLine < npmLine, JSON.stringify(next));
  assert.ok(next[statusLine].includes('--home'), 'the home is repeated: ' + next[statusLine]);
  assert.equal(run.text.includes('from-the-record'), false);
  assert.ok(existsSync(recordFile), 'the record is kept');
});

test('repair 1: a settings file with a number Kordrun cannot rewrite exactly is refused by preview, apply and remove (settings-invalid, number-not-preserved); the number is never printed; status still works', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t, { settings: '{"big":' + BIG + ',"theme":"dark"}\n' });
  const bytes = readFileSync(world.settings);
  const before = world.snapshot();
  for (const args of [['preview'], ['apply', '--plan-hash', 'a'.repeat(64)]]) {
    const run = await perm(world, pkg, args);
    assertRefused(run, 'settings-invalid');
    const refusal = run.result.refusals.find(item => item.reason === 'settings-invalid');
    assert.equal(refusal.detail, 'number-not-preserved');
    assert.equal(run.text.includes(BIG), false, 'the number is never printed');
    assert.ok(run.result.next.some(item => /edit the number|reformat/i.test(item)), JSON.stringify(run.result.next));
  }
  assert.deepEqual(world.snapshot(), before);
  assert.deepEqual(readFileSync(world.settings), bytes);
  const status = await perm(world, pkg, ['status']);
  assert.equal(status.code, CLI_EXIT.OK, status.text);
  assert.equal(status.text.includes(BIG), false);
});

test('repair 1: remove refuses a settings file whose re-render would change a number; a canonical file with exactly representable numbers applies and restores', { timeout: 500000 }, async t => {
  const exact = await installed(t, { settings: { theme: 'dark', count: 1000, ratio: 0.5, nested: { list: [1, 2.25, -3] } } });
  const original = readFileSync(exact.world.settings, 'utf8');
  await previewApply(exact.world, exact.pkg);
  assertShipped(settingsOf(exact.world));
  assert.equal((await perm(exact.world, exact.pkg, ['remove'])).code, CLI_EXIT.OK);
  assert.equal(readFileSync(exact.world.settings, 'utf8'), original);

  const { world, pkg } = await installed(t);
  await previewApply(world, pkg);
  const withNumber = readFileSync(world.settings, 'utf8').replace('{\n', '{\n  "big": ' + BIG + ',\n');
  writeFileSync(world.settings, withNumber);
  const before = world.snapshot();
  for (const args of [['preview', '--remove'], ['remove']]) {
    const run = await perm(world, pkg, args);
    assertRefused(run, 'settings-invalid');
    assert.equal(run.result.refusals.find(item => item.reason === 'settings-invalid').detail, 'number-not-preserved');
    assert.equal(run.text.includes(BIG), false);
  }
  assert.deepEqual(world.snapshot(), before);
  assert.equal(readFileSync(world.settings, 'utf8'), withNumber);
});

// ===================================================================================================
// Repair round 2 (review D015)
// ===================================================================================================
/** A hook that makes the record path a non-empty folder (so restoring it fails on every platform), then throws a foreign error. */
const breakRecord = (world, seam) => {
  const recordPath = engine.recordPathFor(world.home, world.settings);
  return { permissionsHooks: { [seam]: () => {
    rmSync(recordPath, { force: true });
    mkdirSync(recordPath);
    writeFileSync(join(recordPath, 'blocker'), 'x');
    throw Object.assign(new Error('disk exploded at ' + world.settings + ' ' + SECRET), { code: 'EIO' });
  } } };
};

for (const seam of ['afterPending', 'beforeRename']) {
  test('repair round 2: ' + seam + ' failure plus a failing record restore is permissions-write-failed saying the record may still be pending, with a status next line, no path or error text, and unchanged settings (apply and remove)', { timeout: 500000 }, async t => {
    const { world, pkg, text } = await installed(t);
    const preview = await perm(world, pkg, ['preview']);
    const hash = hashOf(preview);
    const settingsBytes = readFileSync(world.settings);
    const apply = await perm(world, pkg, ['apply', '--plan-hash', hash], { deps: breakRecord(world, seam) });
    assertRefused(apply, 'permissions-write-failed');
    const check = (run, label) => {
      const refusal = run.result.refusals.find(item => item.reason === 'permissions-write-failed');
      assert.match(refusal.message, /EIO/, label);
      assert.match(refusal.message, /pending/i, label + ': the record may still be pending');
      assert.match(refusal.message, /not (been )?changed|unchanged|left as/i, label + ': the settings file was not changed');
      assert.ok(run.result.next.some(item => item.startsWith('kordrun permissions status')), label + ': ' + JSON.stringify(run.result.next));
      assertNoValues(run, [world.settings, world.home, world.dir, SECRET, 'exploded'], label);
      assertTargetIsSettings(run, world);
      assert.deepEqual(readFileSync(world.settings), settingsBytes, label + ': settings bytes unchanged');
    };
    check(apply, 'apply');
    assert.equal(readFileSync(world.settings, 'utf8'), text);

    // Remove: first a real record, then the same double failure.
    rmSync(join(world.home, 'permissions'), { recursive: true, force: true });
    await previewApply(world, pkg);
    const appliedBytes = readFileSync(world.settings);
    const removePreview = await perm(world, pkg, ['preview', '--remove']);
    const remove = await perm(world, pkg, ['remove', '--plan-hash', hashOf(removePreview)], { deps: breakRecord(world, seam) });
    assertRefused(remove, 'permissions-write-failed');
    const refusal = remove.result.refusals.find(item => item.reason === 'permissions-write-failed');
    assert.match(refusal.message, /pending/i);
    assert.ok(remove.result.next.some(item => item.startsWith('kordrun permissions status')), JSON.stringify(remove.result.next));
    assertNoValues(remove, [world.settings, world.home, world.dir, SECRET, 'exploded'], 'remove');
    assertTargetIsSettings(remove, world);
    assert.deepEqual(readFileSync(world.settings), appliedBytes);
  });
}

test('repair round 2: a successful restore keeps the plain permissions-write-failed message (the record is not described as pending)', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  const hash = hashOf(await perm(world, pkg, ['preview']));
  const hooks = { permissionsHooks: { beforeRename: () => { throw Object.assign(new Error('disk exploded'), { code: 'EIO' }); } } };
  const run = await perm(world, pkg, ['apply', '--plan-hash', hash], { deps: hooks });
  assertRefused(run, 'permissions-write-failed');
  const message = run.result.refusals.find(item => item.reason === 'permissions-write-failed').message;
  assert.match(message, /EIO/);
  assert.doesNotMatch(message, /may still be pending/i);
  assert.ok(run.result.next.some(item => item.startsWith('kordrun permissions preview')), JSON.stringify(run.result.next));
  assert.deepEqual(recordFiles(world), []);
});

test('repair round 2: a read error in status, preview and preview --remove is permissions-io-failed (exit 1, error code only), not permissions-write-failed', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  // A settings path that the file system rejects with a non-Kordrun error (ERR_INVALID_ARG_VALUE) instead of ENOENT.
  const bad = join(world.configHome, 'nul\0byte', 'settings.json');
  const before = world.snapshot();
  for (const args of [['status'], ['preview'], ['preview', '--remove']]) {
    const run = await perm(world, pkg, [...args, '--settings', bad]);
    assertRefused(run, 'permissions-io-failed');
    assert.ok(!run.result.refusals.some(item => item.reason === 'permissions-write-failed'), args.join(' '));
    const message = run.result.refusals.find(item => item.reason === 'permissions-io-failed').message;
    assert.match(message, /ERR_INVALID_ARG_VALUE/, args.join(' ') + ': the error code is shown');
    // The refusal message names the error code only; a `next` line may repeat the --settings value the user typed.
    for (const forbidden of [world.dir, world.configHome, 'byte']) assert.equal(message.includes(forbidden), false, args.join(' ') + ': no ' + forbidden);
    assert.ok(run.result.next.some(item => item.startsWith('kordrun permissions')), JSON.stringify(run.result.next));
  }
  assert.deepEqual(world.snapshot(), before);
});

const tmpName = '.kordrun-permissions-x.tmp';
const ageFile = (path, ms) => { const when = new Date(Date.now() - ms); utimesSync(path, when, when); };

test('repair round 2: kordrun remove deletes the home when permissions/ holds only an old .kordrun-permissions-*.tmp file', { timeout: 500000 }, async t => {
  const { world, pkg } = await installed(t);
  mkdirSync(join(world.home, 'permissions'));
  const stale = join(world.home, 'permissions', tmpName);
  writeFileSync(stale, 'left by a killed process');
  ageFile(stale, 11 * 60 * 1000);
  const run = await runCli(world, pkg, ['remove', '--home', world.home]);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.ok(!run.result.warnings.some(item => /permissions/.test(item.reason)), JSON.stringify(run.result.warnings));
  assert.equal(existsSync(world.home), false, 'the stale temporary file and the folder are gone, and so is the home');
});

for (const [what, make] of Object.entries({
  'a fresh .kordrun-permissions-*.tmp file': dir => { const path = join(dir, tmpName); writeFileSync(path, 'being written'); ageFile(path, 60 * 1000); return path; },
  'an old file with another name': dir => { const path = join(dir, 'notes.txt'); writeFileSync(path, 'not ours'); ageFile(path, 3600 * 1000); return path; },
  'an old file with a similar but non-matching name': dir => { const path = join(dir, '.kordrun-permissions-x.tmp.bak'); writeFileSync(path, 'not ours'); ageFile(path, 3600 * 1000); return path; },
})) {
  test('repair round 2: kordrun remove keeps permissions/ holding ' + what + ' and warns permissions-dir-kept without a path', { timeout: 500000 }, async t => {
    const { world, pkg } = await installed(t);
    mkdirSync(join(world.home, 'permissions'));
    const kept = make(join(world.home, 'permissions'));
    const run = await runCli(world, pkg, ['remove', '--home', world.home]);
    assert.equal(run.code, CLI_EXIT.OK, run.text);
    const warning = run.result.warnings.find(item => item.reason === 'permissions-dir-kept');
    assert.ok(warning, JSON.stringify(run.result.warnings));
    for (const forbidden of [world.home, world.dir, kept]) assert.equal(warning.message.includes(forbidden), false, 'no path in the warning: ' + forbidden);
    assert.ok(run.result.next.some(item => item.includes('<kordrun-home>/permissions')), JSON.stringify(run.result.next));
    assert.ok(!run.result.warnings.some(item => item.reason === 'permissions-records-kept'), 'it is not a record');
    assert.ok(existsSync(kept), 'the file is untouched');
    assert.ok(existsSync(world.home));
  });
}

flush();
