// Step 8 (engine level, criteria 3-10 and the dispositions B1, M2, M3, M6, m2-m5, m7): tools/cli/permissions-settings.mjs against
// temporary directories only. No Claude session, no real settings file, no real registry, no network: the managed root and the
// registry are injected (a temporary folder and a stubbed `exec`).
//
// The engine under test (interfaces of the implementer brief D006): loadProfile, validateRule, readTarget, planApply, planRemove,
// planHash, applyPermissions, removePermissions, readManagedPolicy, recordPathFor. Crash and race cases use the `hooks`
// seams (afterPending, beforeRename) with an error code that is never retried, not EPERM.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import {
  chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import { REPO, importProduct, snapshotTree } from './kordrun-fixtures.mjs';

const engine = await importProduct('tools/cli/permissions-settings.mjs');
const profileShipped = await engine.loadProfile(REPO);
const WINDOWS = process.platform === 'win32';
const sha = text => createHash('sha256').update(text).digest('hex');
const SECRET = 'SECRETMARK-4f9a1c';
const MANAGED_ABSENT = Object.freeze({ status: 'absent', rules_only: false, notes: [], sources: [], digest: null });
const DUMMY_HASH = 'f'.repeat(64);

// A small synthetic profile keeps the cases readable; the shipped profile is used where its size matters.
const rule = (list, text, group = 'g') => ({ list, rule: text, group });
const tiny = Object.freeze({
  version: 't1', sha256: sha('tiny profile t1'),
  rules: Object.freeze([rule('allow', 'Bash'), rule('allow', 'PowerShell'), rule('deny', 'Bash(ssh)'), rule('deny', 'Bash(ssh *)'), rule('ask', 'Bash(rm -r*)')]),
});
const olderThanTiny = Object.freeze({
  version: 't0', sha256: sha('tiny profile t0'),
  rules: Object.freeze([rule('allow', 'Bash'), rule('deny', 'Bash(ssh)'), rule('deny', 'Bash(obsolete *)'), rule('ask', 'Bash(rm -r*)')]),
});

const crash = () => Object.assign(new Error('injected crash'), { code: 'ETESTCRASH' });
const isCrash = error => (error?.code ?? error?.cause?.code) === 'ETESTCRASH';
const key = item => (typeof item === 'string' ? item : item.list + ':' + item.rule);
const keys = items => (items ?? []).map(key);
const expectedKeys = rules => rules.map(item => item.list + ':' + item.rule);

function sandbox(t) {
  const root = tempDir(t, 'kordrun-permset-');
  const box = { root, configDir: join(root, 'config'), home: join(root, 'home') };
  mkdirSync(box.configDir);
  mkdirSync(box.home);
  box.settings = join(box.configDir, 'settings.json');
  box.recordPath = engine.recordPathFor(box.home, box.settings);
  box.write = (value, { bom = false, newline = '\n', indent = 2 } = {}) => {
    const text = typeof value === 'string' ? value : JSON.stringify(value, null, indent).replaceAll('\n', newline) + newline;
    writeFileSync(box.settings, (bom ? '﻿' : '') + text);
    return text;
  };
  box.raw = () => readFileSync(box.settings, 'utf8');
  box.bytes = () => (existsSync(box.settings) ? readFileSync(box.settings) : null);
  box.json = () => JSON.parse(box.raw().replace(/^﻿/, ''));
  box.record = () => (existsSync(box.recordPath) ? JSON.parse(readFileSync(box.recordPath, 'utf8')) : null);
  box.recordBytes = () => (existsSync(box.recordPath) ? readFileSync(box.recordPath) : null);
  // The preview's plan hash for the current state (previewPermissions is the read-only plan of the CLI preview).
  box.hash = (profile = tiny, { managed = MANAGED_ABSENT, operation = 'apply' } = {}) => engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: operation === 'apply' ? profile : null, managed, operation }).plan_hash;
  // apply with the preview's hash. When the preview itself refuses (invalid settings, managed policy, ...) a dummy hash is passed
  // so that applyPermissions raises the refusal on its own.
  box.apply = async (profile = tiny, extra = {}) => {
    let expectedHash = extra.expectedHash;
    if (expectedHash === undefined) { try { expectedHash = box.hash(profile, { managed: extra.managed ?? MANAGED_ABSENT }); } catch { expectedHash = DUMMY_HASH; } }
    return engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile, managed: MANAGED_ABSENT, ...extra, expectedHash });
  };
  box.remove = async (extra = {}) => engine.removePermissions(box.settings, { recordPath: box.recordPath, ...extra });
  box.leftovers = () => [...readdirSync(box.configDir), ...(existsSync(join(box.home, 'permissions')) ? readdirSync(join(box.home, 'permissions')) : [])]
    .filter(name => /\.tmp$/i.test(name) || /^\.[0-9a-f-]{8,}/.test(name));
  return box;
}
/**
 * Simulates a process killed right after the pending record was written: since repair round 1 an error thrown in-process before
 * the settings rename restores the previous record, so the pending record that a hard kill would leave is captured at
 * hooks.afterPending and written back after the (restoring) failure.
 */
async function killedAtPending(box, run) {
  let captured = null;
  await assert.rejects(async () => run({ afterPending: () => { captured = readFileSync(box.recordPath); throw crash(); } }), isCrash);
  assert.ok(captured, 'the pending record existed at afterPending');
  mkdirSync(join(box.home, 'permissions'), { recursive: true });
  writeFileSync(box.recordPath, captured);
}
const listOf = (settings, list) => settings?.permissions?.[list];
const profileRulesOf = profile => profile.rules.map(item => item.list + ':' + item.rule);
function allPresent(settings, profile) {
  for (const item of profile.rules) assert.equal((listOf(settings, item.list) ?? []).filter(text => text === item.rule).length, 1, item.list + ':' + item.rule + ' must be present exactly once');
}

// ---------------------------------------------------------------------------------------------------
// recordPathFor (B1) and planHash
// ---------------------------------------------------------------------------------------------------
test('B1: recordPathFor gives <home>/permissions/<16 hex>.json and does not change when the settings file is created', t => {
  const box = sandbox(t);
  const before = engine.recordPathFor(box.home, box.settings);
  assert.match(before, /[\\/]permissions[\\/][0-9a-f]{16}\.json$/);
  assert.equal(join(before, '..'), join(box.home, 'permissions'));
  writeFileSync(box.settings, '{}\n');
  assert.equal(engine.recordPathFor(box.home, box.settings), before, 'creating the file must not change the record key');
  assert.notEqual(engine.recordPathFor(box.home, join(box.configDir, 'other.json')), before, 'another file in the same folder has another record');
  const elsewhere = join(box.root, 'config2');
  mkdirSync(elsewhere);
  assert.notEqual(engine.recordPathFor(box.home, join(elsewhere, 'settings.json')), before, 'another folder has another record');
});

test('B1: a config home reached through a junction (win32) or symlink (posix) keys the same record before and after apply creates the file', async t => {
  const box = sandbox(t);
  const real = join(box.root, 'real-config'), link = join(box.root, 'link-config');
  mkdirSync(real);
  try { symlinkSync(real, link, WINDOWS ? 'junction' : 'dir'); } catch (error) { t.skip('cannot create a ' + (WINDOWS ? 'junction' : 'symlink') + ' here: ' + error.code); return; }
  const viaLink = join(link, 'settings.json'), viaReal = join(real, 'settings.json');
  const keyBefore = engine.recordPathFor(box.home, viaLink);
  assert.equal(keyBefore, engine.recordPathFor(box.home, viaReal), 'the folder is canonicalised, so both spellings share a record');
  const linkHash = engine.previewPermissions(viaLink, { recordPath: keyBefore, profile: tiny, managed: MANAGED_ABSENT }).plan_hash;
  await engine.applyPermissions(viaLink, { recordPath: keyBefore, profile: tiny, managed: MANAGED_ABSENT, expectedHash: linkHash });
  assert.ok(existsSync(viaReal), 'apply created the settings file');
  assert.equal(engine.recordPathFor(box.home, viaLink), keyBefore, 'the key is unchanged after the file exists');
  assert.equal(engine.recordPathFor(box.home, viaReal), keyBefore);
  assert.ok(existsSync(keyBefore), 'the record is where status and remove look');
  // Remove through the other spelling finds the record and restores the absent state.
  await engine.removePermissions(viaReal, { recordPath: engine.recordPathFor(box.home, viaReal) });
  assert.equal(existsSync(viaReal), false, 'the file Kordrun created is deleted when it ends up empty');
  assert.equal(existsSync(keyBefore), false, 'the record is deleted');
});

test('B1: on Windows the record key ignores the case of the file name and folder', { skip: WINDOWS ? false : 'case-insensitive keys apply to Windows only' }, t => {
  const box = sandbox(t);
  assert.equal(engine.recordPathFor(box.home, join(box.configDir, 'SETTINGS.JSON')), box.recordPath);
  assert.equal(engine.recordPathFor(box.home, join(box.configDir.toUpperCase(), 'Settings.json')), box.recordPath);
});

test('B1: on POSIX file names that differ in case have different records', { skip: WINDOWS ? 'POSIX file names are case-sensitive; Windows is covered above' : false }, t => {
  const box = sandbox(t);
  assert.notEqual(engine.recordPathFor(box.home, join(box.configDir, 'Settings.json')), box.recordPath);
});

test('m4: planHash is a 64-hex digest, ignores key order and changes with every input (operation, target, settings, record, profile, changes, managed)', () => {
  const base = {
    operation: 'apply', target: 'C:/x/settings.json', settings_sha256: sha('s'), record_sha256: 'absent', profile_sha256: sha('p'),
    changes: [{ list: 'deny', rule: 'Bash(ssh)', action: 'add' }], managed: sha('m'),
  };
  const hash = engine.planHash(base);
  assert.match(hash, /^[0-9a-f]{64}$/);
  assert.equal(engine.planHash(structuredClone(base)), hash, 'stable for equal inputs');
  assert.equal(engine.planHash(Object.fromEntries(Object.entries(base).reverse())), hash, 'independent of key order');
  const variants = {
    operation: 'remove', target: 'C:/x/other.json', settings_sha256: sha('s2'), record_sha256: sha('r'), profile_sha256: sha('p2'),
    changes: [{ list: 'deny', rule: 'Bash(ssh *)', action: 'add' }], managed: sha('m2'),
  };
  for (const [name, value] of Object.entries(variants)) assert.notEqual(engine.planHash({ ...base, [name]: value }), hash, 'changing ' + name + ' must change the hash');
  assert.notEqual(engine.planHash({ ...base, changes: [] }), hash, 'an empty change list differs');
});

// ---------------------------------------------------------------------------------------------------
// readTarget
// ---------------------------------------------------------------------------------------------------
test('readTarget reports an absent file, then BOM, CRLF and the parsed object of an existing one', async t => {
  const box = sandbox(t);
  const absent = await engine.readTarget(box.settings);
  assert.equal(absent.exists, false);
  assert.ok(absent.settings === null || absent.settings === undefined);
  box.write({ theme: 'dark', permissions: { allow: ['Bash'] } }, { bom: true, newline: '\r\n' });
  const found = await engine.readTarget(box.settings);
  assert.equal(found.exists, true);
  assert.equal(found.bom, true);
  assert.equal(found.newline, '\r\n');
  assert.equal(found.settings.theme, 'dark');
  assert.deepEqual([...found.settings.permissions.allow], ['Bash']);
  box.write({ a: 1 });
  const plain = await engine.readTarget(box.settings);
  assert.equal(plain.bom, false);
  assert.equal(plain.newline, '\n');
});

test('m2: a "__proto__" key in the settings is kept as own data and never changes a prototype', async t => {
  const box = sandbox(t);
  const text = '{\n  "__proto__": { "polluted": true },\n  "permissions": { "allow": ["Read"] }\n}\n';
  writeFileSync(box.settings, text);
  const found = await engine.readTarget(box.settings);
  const proto = Object.getPrototypeOf(found.settings);
  assert.ok(proto === Object.prototype || proto === null, 'the settings object keeps a normal prototype');
  assert.equal({}.polluted, undefined, 'Object.prototype is not polluted');
  assert.equal(Object.hasOwn(found.settings, '__proto__'), true, 'the key is own data');
  await box.apply();
  assert.equal({}.polluted, undefined);
  const after = box.raw();
  assert.match(after, /"__proto__"\s*:\s*\{\s*"polluted"\s*:\s*true\s*\}/, 'the foreign key survives the rewrite');
  assert.ok(JSON.parse(after).permissions.allow.includes('Bash'));
});

// ---------------------------------------------------------------------------------------------------
// planApply / planRemove (pure)
// ---------------------------------------------------------------------------------------------------
test('criterion 3/4: planApply on an absent file lists every profile rule in profile order as an addition and records a created file', async () => {
  const plan = await engine.planApply({ settings: null, record: null, profile: tiny });
  assert.deepEqual(keys(plan.add), expectedKeys(tiny.rules));
  assert.deepEqual(keys(plan.present), []);
  assert.deepEqual(keys(plan.remove), []);
  assert.deepEqual(plan.nextRecord.entries.map(item => item.list + ':' + item.rule + ':' + item.before), tiny.rules.map(item => item.list + ':' + item.rule + ':absent'));
  assert.equal(plan.nextRecord.created.file, true);
  assert.equal(plan.nextRecord.created.permissions, true);
  assert.deepEqual(plan.nextRecord.created.lists, { allow: true, deny: true, ask: true });
  assert.equal(plan.nextRecord.profile_version, tiny.version);
  assert.equal(plan.nextRecord.profile_sha256, tiny.sha256);
  assert.equal(plan.nextRecord.pending ?? null, null, 'the planned final record has no pending part');
});

test('criterion 4: planApply records an identical existing rule as present and never plans a duplicate', async () => {
  const settings = { permissions: { allow: ['Bash', 'Bash'], deny: ['Bash(ssh)'] } };
  const plan = await engine.planApply({ settings, record: null, profile: tiny });
  assert.deepEqual(keys(plan.present).sort(), ['allow:Bash', 'deny:Bash(ssh)']);
  assert.deepEqual(keys(plan.add).sort(), ['allow:PowerShell', 'ask:Bash(rm -r*)', 'deny:Bash(ssh *)']);
  const byRule = Object.fromEntries(plan.nextRecord.entries.map(item => [item.list + ':' + item.rule, item.before]));
  assert.equal(byRule['allow:Bash'], 'present');
  assert.equal(byRule['deny:Bash(ssh)'], 'present');
  assert.equal(byRule['allow:PowerShell'], 'absent');
  assert.equal(plan.nextRecord.created.file, false);
  assert.equal(plan.nextRecord.created.permissions, false);
  assert.equal(plan.nextRecord.created.lists.allow, false);
  assert.equal(plan.nextRecord.created.lists.deny, false);
  assert.equal(plan.nextRecord.created.lists.ask, true, 'only the missing list is Kordrun\'s');
});

test('M6: presence is per (list, rule): the same text in another list does not count as present', async () => {
  const settings = { permissions: { deny: ['Bash'], ask: ['Bash(ssh)'] } };
  const plan = await engine.planApply({ settings, record: null, profile: tiny });
  assert.ok(keys(plan.add).includes('allow:Bash'), 'allow Bash is still to add while Bash is only denied');
  assert.ok(keys(plan.add).includes('deny:Bash(ssh)'), 'deny Bash(ssh) is still to add while it is only asked');
  assert.deepEqual(keys(plan.present), []);
});

test('criterion 4: re-planning after the first apply is empty (a second apply changes nothing)', async () => {
  const first = await engine.planApply({ settings: null, record: null, profile: tiny });
  const settings = { permissions: { allow: ['Bash', 'PowerShell'], deny: ['Bash(ssh)', 'Bash(ssh *)'], ask: ['Bash(rm -r*)'] } };
  const second = await engine.planApply({ settings, record: first.nextRecord, profile: tiny });
  assert.deepEqual(keys(second.add), []);
  assert.deepEqual(keys(second.remove), []);
  assert.deepEqual(second.nextRecord.entries, first.nextRecord.entries, 'ownership is kept');
});

test('criterion 9: planApply with a newer profile adds new rules and removes owned obsolete rules that are still present', async () => {
  const settings = { permissions: { allow: ['Bash', 'Read(mine)'], deny: ['Bash(ssh)', 'Bash(obsolete *)'], ask: ['Bash(rm -r*)'] } };
  const owned = (await engine.planApply({ settings: null, record: null, profile: olderThanTiny })).nextRecord;
  const plan = await engine.planApply({ settings, record: owned, profile: tiny });
  assert.deepEqual(keys(plan.remove), ['deny:Bash(obsolete *)']);
  assert.deepEqual(keys(plan.add).sort(), ['allow:PowerShell', 'deny:Bash(ssh *)']);
  assert.equal(plan.nextRecord.profile_version, tiny.version);
  assert.ok(!plan.nextRecord.entries.some(item => item.rule === 'Bash(obsolete *)'), 'the obsolete rule leaves the record');
});

const cleanRecord = entries => ({
  kind: 'kordrun-permissions-record', schema_version: 1, profile_version: 't1', profile_sha256: tiny.sha256,
  created: { file: false, permissions: false, lists: { allow: false, deny: false, ask: false } }, entries, pending: null,
});

test('criterion 7: planRemove removes owned still-present entries, keeps pre-existing ones and reports edited or moved entries as drifted', async () => {
  const record = cleanRecord([
    { list: 'allow', rule: 'Bash', before: 'present' },
    { list: 'allow', rule: 'PowerShell', before: 'absent' },
    { list: 'deny', rule: 'Bash(ssh)', before: 'absent' },
    { list: 'deny', rule: 'Bash(ssh *)', before: 'absent' },
    { list: 'ask', rule: 'Bash(rm -r*)', before: 'absent' },
  ]);
  // PowerShell is still there, ssh was edited, "ssh *" is gone from deny (moved to ask), rm stays.
  const settings = { permissions: { allow: ['Bash', 'PowerShell'], deny: ['Bash(ssh -v)'], ask: ['Bash(ssh *)', 'Bash(rm -r*)'] } };
  const plan = await engine.planRemove({ settings, record });
  assert.deepEqual(keys(plan.remove).sort(), ['allow:PowerShell', 'ask:Bash(rm -r*)']);
  assert.deepEqual(keys(plan.drifted).sort(), ['deny:Bash(ssh *)', 'deny:Bash(ssh)']);
  const clean = await engine.planRemove({ settings: { permissions: { allow: ['Bash', 'PowerShell'], deny: ['Bash(ssh)', 'Bash(ssh *)'], ask: ['Bash(rm -r*)'] } }, record });
  assert.deepEqual(keys(clean.drifted), []);
  assert.equal(clean.nextRecord, null, 'nothing drifted: the record can be deleted');
  assert.equal(keys(clean.remove).includes('allow:Bash'), false, 'a pre-existing rule is never removed');
});

test('m7: at remove an owned rule that occurs more than once in its list is drifted, and all copies are kept', async () => {
  const record = cleanRecord([{ list: 'deny', rule: 'Bash(ssh)', before: 'absent' }]);
  const plan = await engine.planRemove({ settings: { permissions: { deny: ['Bash(ssh)', 'Bash(ssh)'] } }, record });
  assert.deepEqual(keys(plan.remove), []);
  assert.deepEqual(keys(plan.drifted), ['deny:Bash(ssh)']);
});

// ---------------------------------------------------------------------------------------------------
// apply
// ---------------------------------------------------------------------------------------------------
test('criterion 4: apply creates a missing file with only the permission lists, in profile order, and a final record', async t => {
  const box = sandbox(t);
  await box.apply();
  assert.deepEqual(box.json(), { permissions: { allow: ['Bash', 'PowerShell'], deny: ['Bash(ssh)', 'Bash(ssh *)'], ask: ['Bash(rm -r*)'] } });
  const record = box.record();
  assert.equal(record.kind, 'kordrun-permissions-record');
  assert.equal(record.schema_version, 1);
  assert.equal(record.pending ?? null, null);
  assert.equal(record.created.file, true);
  assert.equal(record.created.permissions, true);
  assert.equal(record.profile_version, tiny.version);
  assert.equal(record.profile_sha256, tiny.sha256);
  assert.deepEqual(record.entries.map(item => item.list + ':' + item.rule + ':' + item.before), tiny.rules.map(item => item.list + ':' + item.rule + ':absent'));
  assert.equal(typeof record.target, 'string');
  assert.equal(typeof record.target_key, 'string');
  assert.deepEqual(box.leftovers(), [], 'no temporary files remain');
});

test('criterion 4: a created settings file is mode 0600 and an existing file keeps its mode bits (POSIX)', { skip: WINDOWS ? 'POSIX mode bits do not exist on Windows' : false }, async t => {
  const created = sandbox(t);
  await created.apply();
  assert.equal(statSync(created.settings).mode & 0o777, 0o600);
  const existing = sandbox(t);
  existing.write({ theme: 'dark' });
  chmodSync(existing.settings, 0o640);
  await existing.apply();
  assert.equal(statSync(existing.settings).mode & 0o777, 0o640, 'the replacement keeps the original mode');
});

test('criterion 4: apply adds only the listed rules and keeps foreign keys, their order, foreign rules and non-string items', async t => {
  const box = sandbox(t);
  const original = {
    theme: 'dark', env: { FOO: SECRET }, apiKeyHelper: 'echo ' + SECRET,
    permissions: { allow: ['Read(mine)', 7, null, { weird: true }], additionalDirectories: ['/some/where'], defaultMode: 'default', ask: [] },
    hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [] }] }, 'zzz-last': [1, 2, 3],
  };
  box.write(original);
  await box.apply();
  const after = box.json();
  assert.deepEqual(Object.keys(after), Object.keys(original), 'top-level key order is kept');
  assert.deepEqual(Object.keys(after.permissions).slice(0, 4), ['allow', 'additionalDirectories', 'defaultMode', 'ask'], 'existing permission keys keep their order');
  assert.deepEqual(after.env, original.env);
  assert.equal(after.apiKeyHelper, original.apiKeyHelper);
  assert.deepEqual(after.hooks, original.hooks);
  assert.deepEqual(after['zzz-last'], [1, 2, 3]);
  assert.deepEqual(after.permissions.additionalDirectories, ['/some/where']);
  assert.equal(after.permissions.defaultMode, 'default');
  assert.deepEqual(after.permissions.allow, ['Read(mine)', 7, null, { weird: true }, 'Bash', 'PowerShell'], 'foreign entries first, then Kordrun\'s in profile order');
  assert.deepEqual(after.permissions.ask, ['Bash(rm -r*)']);
  assert.deepEqual(after.permissions.deny, ['Bash(ssh)', 'Bash(ssh *)']);
  const record = box.record();
  assert.equal(JSON.stringify(record).includes(SECRET), false, 'the record holds only Kordrun\'s rule strings');
  assert.equal(record.created.file, false);
  assert.equal(record.created.permissions, false);
  assert.deepEqual(record.created.lists, { allow: false, deny: true, ask: false });
});

test('criterion 4: BOM and CRLF are kept on apply, output uses 2-space indentation, and remove restores the original bytes', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark', permissions: { allow: ['Read'] } }, { bom: true, newline: '\r\n' });
  await box.apply();
  const raw = box.raw();
  assert.equal(raw.charCodeAt(0), 0xfeff, 'the BOM is kept');
  assert.ok(raw.includes('\r\n'));
  assert.equal(/(?<!\r)\n/.test(raw), false, 'no bare LF in a CRLF file');
  assert.match(raw, /\r\n {2}"theme"/, '2-space indentation');
  allPresent(JSON.parse(raw.slice(1)), tiny);
  await box.remove();
  const restored = box.raw();
  assert.equal(restored.charCodeAt(0), 0xfeff);
  assert.equal(restored, '﻿' + JSON.stringify({ theme: 'dark', permissions: { allow: ['Read'] } }, null, 2).replaceAll('\n', '\r\n') + '\r\n', 'remove restores the original bytes');
});

test('criterion 4: a settings file that already holds every profile rule is not rewritten, and its record is all present', async t => {
  const box = sandbox(t);
  const permissions = { allow: [], deny: [], ask: [] };
  for (const item of profileShipped.rules) permissions[item.list].push(item.rule);
  // Deliberately non-canonical formatting: tabs, a foreign key before permissions and no final newline.
  const text = '{\t"theme" : "dark",\n\t"permissions":' + JSON.stringify(permissions, null, '\t') + '}';
  box.write(text);
  const before = box.bytes();
  await box.apply(profileShipped);
  assert.deepEqual(box.bytes(), before, 'no byte change');
  const record = box.record();
  assert.equal(record.entries.length, profileShipped.rules.length);
  assert.ok(record.entries.every(item => item.before === 'present'), 'every entry is recorded as present');
  assert.equal(record.created.file, false);
  assert.equal(box.leftovers().length, 0);
  await box.remove();
  assert.deepEqual(box.bytes(), before, 'remove changes no byte of such a file');
  assert.equal(existsSync(box.recordPath), false, 'and deletes the record');
});

test('criterion 4: a second apply is unchanged for the settings bytes and the record bytes', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await box.apply();
  const settingsBytes = box.bytes(), recordBytes = box.recordBytes();
  await box.apply();
  assert.deepEqual(box.bytes(), settingsBytes);
  assert.deepEqual(box.recordBytes(), recordBytes);
  allPresent(box.json(), tiny);
});

test('criterion 4: with the shipped profile apply adds 153 rules once each, and remove restores a canonical original byte for byte', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Bash(echo:*)'] }, env: { FOO: 'bar' } });
  await box.apply(profileShipped);
  const settings = box.json();
  allPresent(settings, profileShipped);
  assert.ok(settings.permissions.allow.includes('Bash(echo:*)'));
  assert.equal(profileRulesOf(profileShipped).length, 153);
  await box.remove();
  assert.equal(box.raw(), original);
  assert.equal(existsSync(box.recordPath), false);
});

test('M6/m7: apply never adds a duplicate when the rule is already there more than once', async t => {
  const box = sandbox(t);
  box.write({ permissions: { allow: ['Bash', 'Bash'], deny: ['Bash(ssh)'] } });
  await box.apply();
  assert.equal(box.json().permissions.allow.filter(text => text === 'Bash').length, 2, 'the foreign duplicate is untouched, nothing was added');
  assert.equal(box.json().permissions.deny.filter(text => text === 'Bash(ssh)').length, 1);
});

// ---------------------------------------------------------------------------------------------------
// malformed input (criterion 6)
// ---------------------------------------------------------------------------------------------------
const MALFORMED = {
  'invalid JSON': '{ "env": { "K": "' + SECRET + '"',
  'a line comment': '{\n  // a comment\n  "env": { "K": "' + SECRET + '" }\n}\n',
  'a block comment': '{ /* c */ "env": { "K": "' + SECRET + '" } }\n',
  'duplicate keys': '{ "env": { "K": "' + SECRET + '" }, "env": {} }\n',
  'duplicate keys inside permissions': '{ "permissions": { "allow": [], "allow": ["' + SECRET + '"] } }\n',
  'an array as the root': '[ "' + SECRET + '" ]\n',
  'a string as the root': '"' + SECRET + '"\n',
  'null as the root': 'null\n',
  'permissions as an array': '{ "permissions": [ "' + SECRET + '" ] }\n',
  'permissions as a string': '{ "permissions": "' + SECRET + '" }\n',
  'a list that is a string': '{ "permissions": { "allow": "' + SECRET + '" } }\n',
  'a list that is an object': '{ "permissions": { "deny": { "k": "' + SECRET + '" } } }\n',
  'an empty file': '',
};

for (const [name, content] of Object.entries(MALFORMED)) {
  test('criterion 6: ' + name + ' is refused as settings-invalid, writes nothing and creates no record (and never echoes file content)', async t => {
    const box = sandbox(t);
    writeFileSync(box.settings, content);
    const bytes = box.bytes(), homeBefore = snapshotTree(box.home), dirBefore = snapshotTree(box.configDir);
    await assert.rejects(box.apply(), error => {
      assert.equal(error.reason, 'settings-invalid', 'got ' + error.reason + ': ' + error.message);
      assert.equal(String(error.message).includes(SECRET), false, 'the message must not quote the file');
      assert.doesNotMatch(String(error.message), /[A-Za-z]:\\|\/tmp\/|\/var\//, 'no absolute path in the message');
      return true;
    });
    assert.deepEqual(box.bytes(), bytes);
    assert.deepEqual(snapshotTree(box.home), homeBefore, 'no record or folder was created in the home');
    assert.deepEqual(snapshotTree(box.configDir), dirBefore);
    assert.equal(existsSync(box.recordPath), false);
  });
}

test('criterion 6: a file that is not valid UTF-8 is refused and unchanged', async t => {
  const box = sandbox(t);
  writeFileSync(box.settings, Buffer.concat([Buffer.from('{ "k": "'), Buffer.from([0xc3, 0x28]), Buffer.from('" }\n')]));
  const bytes = box.bytes(), homeBefore = snapshotTree(box.home);
  await assert.rejects(box.apply(), error => error.reason === 'settings-invalid');
  assert.deepEqual(box.bytes(), bytes);
  assert.deepEqual(snapshotTree(box.home), homeBefore);
});

test('criterion 6: a settings file larger than 1 MiB is refused and unchanged', async t => {
  const box = sandbox(t);
  writeFileSync(box.settings, '{ "pad": "' + 'a'.repeat(1024 * 1024 + 16) + '" }\n');
  const bytes = box.bytes(), homeBefore = snapshotTree(box.home);
  await assert.rejects(box.apply(), error => typeof error.reason === 'string' && error.reason !== 'unexpected', 'a coded refusal');
  assert.deepEqual(box.bytes(), bytes);
  assert.deepEqual(snapshotTree(box.home), homeBefore);
});

test('criterion 6: a settings path that is a symbolic link is refused and nothing is written through it', async t => {
  const box = sandbox(t);
  const real = join(box.root, 'real-settings.json');
  writeFileSync(real, '{ "theme": "dark" }\n');
  try { symlinkSync(real, box.settings, 'file'); } catch (error) { t.skip('cannot create a file symlink here: ' + error.code); return; }
  const bytes = readFileSync(real), homeBefore = snapshotTree(box.home);
  await assert.rejects(box.apply(), error => typeof error.reason === 'string' && error.reason !== 'unexpected', 'a coded refusal');
  assert.deepEqual(readFileSync(real), bytes);
  assert.deepEqual(snapshotTree(box.home), homeBefore);
});

test('criterion 6: a settings path that is a folder is refused', async t => {
  const box = sandbox(t);
  mkdirSync(box.settings);
  const homeBefore = snapshotTree(box.home);
  await assert.rejects(box.apply(), error => typeof error.reason === 'string' && error.reason !== 'unexpected');
  assert.deepEqual(snapshotTree(box.home), homeBefore);
});

test('criterion 6: a missing config folder is refused as settings-dir-missing and nothing is created', async t => {
  const box = sandbox(t);
  const target = join(box.root, 'no-such-folder', 'settings.json');
  const homeBefore = snapshotTree(box.home);
  assert.throws(() => engine.recordPathFor(box.home, target), error => error.reason === 'settings-dir-missing');
  const recordPath = join(box.home, 'permissions', '0'.repeat(16) + '.json');
  await assert.rejects(async () => engine.applyPermissions(target, { recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash: DUMMY_HASH }), error => error.reason === 'settings-dir-missing');
  assert.equal(existsSync(join(box.root, 'no-such-folder')), false, 'the folder is not created');
  assert.deepEqual(snapshotTree(box.home), homeBefore);
});

test('criterion 6: a malformed record is record-invalid for apply and remove, and a record of another target is record-mismatch', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  const bytes = box.bytes();
  mkdirSync(join(box.home, 'permissions'));
  for (const garbage of ['{ not json', '[]', '{"kind":"something-else","schema_version":1}', '{"kind":"kordrun-permissions-record","schema_version":99}']) {
    writeFileSync(box.recordPath, garbage);
    await assert.rejects(box.apply(), error => error.reason === 'record-invalid', 'apply: ' + garbage);
    await assert.rejects(box.remove(), error => error.reason === 'record-invalid', 'remove: ' + garbage);
    assert.deepEqual(box.bytes(), bytes);
    assert.equal(readFileSync(box.recordPath, 'utf8'), garbage, 'the bad record is left alone');
  }
  rmSync(box.recordPath, { force: true });
  await box.apply();
  const record = box.record();
  record.target = join(box.root, 'someone-else', 'settings.json');
  record.target_key = sha('someone else');
  writeFileSync(box.recordPath, JSON.stringify(record, null, 2) + '\n');
  const before = box.bytes();
  await assert.rejects(box.apply(), error => error.reason === 'record-mismatch');
  await assert.rejects(box.remove(), error => error.reason === 'record-mismatch');
  assert.deepEqual(box.bytes(), before);
});

// ---------------------------------------------------------------------------------------------------
// remove (criterion 7)
// ---------------------------------------------------------------------------------------------------
test('criterion 7: remove deletes only owned rules, keeps pre-existing ones and deletes the containers and the file Kordrun created', async t => {
  const created = sandbox(t);
  await created.apply();
  await created.remove();
  assert.equal(existsSync(created.settings), false, 'a file Kordrun created is deleted when it ends up {}');
  assert.equal(existsSync(created.recordPath), false);

  const shared = sandbox(t);
  shared.write({ theme: 'dark', permissions: { allow: ['Bash'], deny: ['Bash(ssh)'] } });
  await shared.apply();
  await shared.remove();
  assert.deepEqual(shared.json(), { theme: 'dark', permissions: { allow: ['Bash'], deny: ['Bash(ssh)'] } }, 'pre-existing rules stay, created lists (ask) are gone');

  const noPermissions = sandbox(t);
  noPermissions.write({ theme: 'dark' });
  await noPermissions.apply();
  await noPermissions.remove();
  assert.deepEqual(noPermissions.json(), { theme: 'dark' }, 'the permissions object Kordrun created is deleted');
});

test('criterion 7: a created file is kept when it holds something else by the time of remove', async t => {
  const box = sandbox(t);
  await box.apply();
  const settings = box.json();
  settings.theme = 'dark';
  box.write(settings);
  await box.remove();
  assert.deepEqual(box.json(), { theme: 'dark' }, 'the file stays, without Kordrun\'s containers');
});

test('criterion 7: a created list that now also holds the user\'s own rule is kept with only that rule', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply();
  const settings = box.json();
  settings.permissions.deny.push('Bash(my-own-deny)');
  box.write(settings);
  await box.remove();
  assert.deepEqual(box.json(), { theme: 'dark', permissions: { deny: ['Bash(my-own-deny)'] } });
});

test('criterion 7: edited and moved entries are kept and reported, and a second remove is a no-op', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark', permissions: { allow: ['Bash'] } });
  await box.apply();
  const settings = box.json();
  settings.permissions.deny = settings.permissions.deny.map(text => (text === 'Bash(ssh)' ? 'Bash(ssh -v)' : text)); // edited
  settings.permissions.ask = []; // Bash(rm -r*) moved to allow
  settings.permissions.allow.push('Bash(rm -r*)');
  box.write(settings);
  const result = await box.remove();
  const after = box.json();
  assert.ok(after.permissions.deny.includes('Bash(ssh -v)'), 'the edited rule is kept');
  assert.ok(after.permissions.allow.includes('Bash(rm -r*)'), 'the moved rule is kept where the user put it');
  assert.equal(after.permissions.deny.includes('Bash(ssh *)'), false, 'the untouched owned rule is removed');
  assert.equal(after.permissions.allow.includes('PowerShell'), false);
  assert.deepEqual(keys(result.plan.drifted).sort(), ['ask:Bash(rm -r*)', 'deny:Bash(ssh)'], 'the result reports the edited and the moved rule as drifted');
  const settingsBytes = box.bytes(), recordBytes = box.recordBytes();
  await box.remove();
  assert.deepEqual(box.bytes(), settingsBytes, 'a second remove changes nothing');
  assert.deepEqual(box.recordBytes(), recordBytes);
});

test('criterion 7: remove without a record is a no-op, and a repeated remove after a clean remove is a no-op', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark' });
  await box.remove();
  assert.equal(box.raw(), original);
  await box.apply();
  await box.remove();
  await box.remove();
  assert.equal(box.raw(), original);
  assert.equal(existsSync(box.recordPath), false);
  assert.equal(existsSync(join(box.home, 'permissions')) ? readdirSync(join(box.home, 'permissions')).length : 0, 0, 'no record file is left behind');
});

test('m7: at remove an owned rule that appears twice is kept (both copies) and the record keeps it', async t => {
  const box = sandbox(t);
  await box.apply();
  const settings = box.json();
  settings.permissions.deny.push('Bash(ssh)');
  box.write(settings);
  await box.remove();
  assert.equal(box.json().permissions.deny.filter(text => text === 'Bash(ssh)').length, 2);
  assert.ok(box.record().entries.some(item => item.rule === 'Bash(ssh)'));
});

// ---------------------------------------------------------------------------------------------------
// races and crashes (criteria 5 and 8; m5)
// ---------------------------------------------------------------------------------------------------
test('criterion 5: settings changed before the rename are settings-changed, nothing is overwritten and a retry succeeds', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  const changed = JSON.stringify({ theme: 'light', added: 'by another program' }, null, 2) + '\n';
  await assert.rejects(box.apply(tiny, { hooks: { beforeRename: () => writeFileSync(box.settings, changed) } }), error => error.reason === 'settings-changed');
  assert.equal(box.raw(), changed, 'the other program\'s change was not overwritten');
  assert.deepEqual(box.leftovers(), [], 'the temporary file was removed');
  await box.apply();
  const after = box.json();
  assert.equal(after.theme, 'light');
  assert.equal(after.added, 'by another program');
  allPresent(after, tiny);
});

test('criterion 5: remove also refuses when the settings change before its rename', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply();
  const changed = JSON.stringify({ ...box.json(), extra: 1 }, null, 2) + '\n';
  await assert.rejects(box.remove({ hooks: { beforeRename: () => writeFileSync(box.settings, changed) } }), error => error.reason === 'settings-changed');
  assert.equal(box.raw(), changed);
  assert.deepEqual(box.leftovers(), []);
  await box.remove();
  assert.deepEqual(box.json(), { theme: 'dark', extra: 1 });
});

for (const seam of ['beforePending', 'afterPending', 'beforeRename']) {
  test('criterion 8: a failure at hooks.' + seam + ' leaves the settings unchanged, no temporary file, and a rerun of apply converges without duplicates', async t => {
    const box = sandbox(t);
    box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
    const bytes = box.bytes();
    await assert.rejects(box.apply(tiny, { hooks: { [seam]: () => { throw crash(); } } }), isCrash);
    assert.deepEqual(box.bytes(), bytes, 'the settings are unchanged');
    assert.deepEqual(box.leftovers(), [], 'no temporary file is left');
    await box.apply();
    allPresent(box.json(), tiny);
    const record = box.record();
    assert.equal(record.pending ?? null, null, 'the record is final');
    assert.ok(record.entries.every(item => item.before === 'absent'), 'every added rule is owned');
    assert.equal(record.entries.length, tiny.rules.length);
    await box.apply();
    allPresent(box.json(), tiny);
    await box.remove();
    assert.deepEqual(box.json(), { theme: 'dark', permissions: { allow: ['Read'] } });
  });
}

test('criterion 8: a crash at afterPending when the file did not exist still lets remove delete the file that apply creates on the rerun', async t => {
  const box = sandbox(t);
  await killedAtPending(box, hooks => box.apply(tiny, { hooks }));
  assert.equal(existsSync(box.settings), false);
  assert.ok(box.record()?.pending, 'a pending record was written before the rename');
  await box.apply();
  assert.ok(existsSync(box.settings));
  await box.remove();
  assert.equal(existsSync(box.settings), false, 'the created file is removed again');
  assert.equal(existsSync(box.recordPath), false);
});

test('criterion 8: a failure at the hooks during remove leaves the settings unchanged, and a rerun of remove converges', async t => {
  for (const seam of ['beforePending', 'afterPending', 'beforeRename']) {
    const box = sandbox(t);
    const original = box.write({ theme: 'dark' });
    await box.apply();
    const applied = box.bytes();
    await assert.rejects(box.remove({ hooks: { [seam]: () => { throw crash(); } } }), isCrash);
    assert.deepEqual(box.bytes(), applied, seam + ': the settings are unchanged');
    assert.deepEqual(box.leftovers(), [], seam + ': no temporary file');
    await box.remove();
    assert.equal(box.raw(), original, seam + ': the rerun restores the original');
    assert.equal(existsSync(box.recordPath), false);
  }
});

test('M3: a crash during apply (record pending, settings not yet written) followed by remove removes nothing, drifts nothing and deletes the record', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await killedAtPending(box, hooks => box.apply(tiny, { hooks }));
  const pending = box.record();
  assert.ok(pending?.pending?.add?.length, 'pending.add lists the rules');
  const result = await box.remove();
  assert.equal(box.raw(), original, 'pending.add absent from the settings means nothing to remove');
  assert.equal(existsSync(box.recordPath), false);
  assert.deepEqual(keys(result.plan.drifted), [], 'not reported as drift: ' + JSON.stringify(result.plan));
});

test('M3: a crash during apply after the settings were written (record still pending) followed by remove owns and removes the pending additions', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await killedAtPending(box, hooks => box.apply(tiny, { hooks }));
  // Simulate that the rename went through just before the process died: the rules are in the file, the record is still pending.
  const settings = JSON.parse(original);
  for (const item of tiny.rules) (settings.permissions[item.list] ??= []).push(item.rule);
  box.write(settings);
  assert.ok(box.record().pending, 'still pending');
  await box.remove();
  assert.equal(box.raw(), original, 'pending.add present in the settings means owned: all removed');
  assert.equal(existsSync(box.recordPath), false);
});

test('M3: a crash during remove (settings unchanged) followed by apply keeps every rule exactly once and owned, so a later remove removes them', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await box.apply();
  await killedAtPending(box, hooks => box.remove({ hooks }));
  assert.ok(box.record()?.pending?.remove?.length, 'pending.remove lists the rules');
  await box.apply();
  allPresent(box.json(), tiny);
  const record = box.record();
  assert.equal(record.pending ?? null, null);
  assert.ok(record.entries.every(item => item.before === 'absent'), 'ownership is not lost');
  await box.remove();
  assert.equal(box.raw(), original);
});

test('M3: a crash during remove after the settings were written (record still pending) followed by apply re-adds the rules as owned, followed by remove drifts nothing', async t => {
  for (const next of ['apply', 'remove']) {
    const box = sandbox(t);
    const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
    await box.apply();
    await killedAtPending(box, hooks => box.remove({ hooks }));
    box.write(original); // the rename went through just before the process died: the rules are gone, the record is pending
    assert.ok(box.record().pending);
    if (next === 'apply') {
      await box.apply();
      allPresent(box.json(), tiny);
      assert.ok(box.record().entries.every(item => item.before === 'absent'));
      await box.remove();
      assert.equal(box.raw(), original);
    } else {
      const bytes = box.bytes();
      const result = await box.remove();
      assert.deepEqual(box.bytes(), bytes, 'pending.remove absent from the settings: dropped from the entries');
      assert.deepEqual(keys(result.plan.drifted), [], 'dropped, not drifted');
      assert.equal(existsSync(box.recordPath), false, 'nothing drifted, so the record is deleted');
    }
  }
});

// ---------------------------------------------------------------------------------------------------
// profile update (criterion 9)
// ---------------------------------------------------------------------------------------------------
test('criterion 9: applying a newer profile adds new rules, removes owned obsolete ones and keeps a drifted one', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply(olderThanTiny);
  assert.equal(box.record().profile_version, 't0');
  assert.ok(box.json().permissions.deny.includes('Bash(obsolete *)'));
  await box.apply(tiny);
  const after = box.json();
  assert.equal(after.permissions.deny.includes('Bash(obsolete *)'), false, 'the owned obsolete rule is removed');
  allPresent(after, tiny);
  assert.equal(box.record().profile_version, 't1');
  assert.equal(box.record().profile_sha256, tiny.sha256);

  // The same with the user having edited the obsolete rule: it stays.
  const edited = sandbox(t);
  edited.write({ theme: 'dark' });
  await edited.apply(olderThanTiny);
  const settings = edited.json();
  settings.permissions.deny = settings.permissions.deny.map(text => (text === 'Bash(obsolete *)' ? 'Bash(obsolete -x)' : text));
  edited.write(settings);
  await edited.apply(tiny);
  assert.ok(edited.json().permissions.deny.includes('Bash(obsolete -x)'), 'the edited rule is not Kordrun\'s any more and is kept');
  allPresent(edited.json(), tiny);
});

test('criterion 9: a profile identical in content leaves the record and the settings untouched', async t => {
  const box = sandbox(t);
  await box.apply(tiny);
  const settingsBytes = box.bytes(), recordBytes = box.recordBytes();
  await box.apply({ ...tiny });
  assert.deepEqual(box.bytes(), settingsBytes);
  assert.deepEqual(box.recordBytes(), recordBytes);
});

// ---------------------------------------------------------------------------------------------------
// managed policy (criterion 10, M8)
// ---------------------------------------------------------------------------------------------------
// The registry reader runs powershell.exe -NoProfile -NonInteractive -Command <script> through `exec` once. The script prints the
// marker, then per hive HKLM / HKCU either `<hive>:absent`, `<hive>:error` or `<hive>:value:<base64 of the UTF-8 Settings value>`
// (M8: no code-page parsing). The stub answers in exactly that shape; a value of undefined means "absent".
function registryExec({ hklm, hkcu, fail, raw } = {}) {
  const calls = [];
  const line = (hive, value) => hive + ':' + (value === undefined ? 'absent' : 'value:' + Buffer.from(value, 'utf8').toString('base64'));
  const stub = (file, args = []) => {
    calls.push([file, ...args].join(' '));
    if (fail) throw Object.assign(new Error('registry query failed'), { status: 1 });
    if (raw !== undefined) return raw;
    return [engine.REGISTRY_MARKER, line('HKLM', hklm), line('HKCU', hkcu)].join('\r\n') + '\r\n';
  };
  stub.calls = calls;
  return stub;
}
const noExec = () => { throw new Error('exec must not be called on this platform'); };
function managedRoot(t, files = {}) {
  const root = tempDir(t, 'kordrun-managed-');
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(join(root, name, '..'), { recursive: true });
    writeFileSync(join(root, name), typeof content === 'string' ? content : JSON.stringify(content, null, 2));
  }
  return root;
}
const summary = result => JSON.stringify(result);

test('criterion 10: with no managed source the status is absent, not rules-only, with no notes', async t => {
  const root = managedRoot(t);
  const linux = await engine.readManagedPolicy({ platform: 'linux', managedRoot: root, exec: noExec });
  assert.equal(linux.status, 'absent');
  assert.equal(linux.rules_only, false);
  assert.deepEqual([...linux.notes], []);
  const windows = await engine.readManagedPolicy({ platform: 'win32', managedRoot: root, exec: registryExec() });
  assert.equal(windows.status, 'absent');
  assert.equal(windows.rules_only, false);
});

test('criterion 10: a valid managed-settings.json is present; allowManagedPermissionRulesOnly makes rules_only true', async t => {
  const plain = managedRoot(t, { 'managed-settings.json': { env: { TOKEN: SECRET }, permissions: { allow: ['Read'] } } });
  const present = await engine.readManagedPolicy({ platform: 'linux', managedRoot: plain, exec: noExec });
  assert.equal(present.status, 'present');
  assert.equal(present.rules_only, false);
  assert.equal(summary(present).includes(SECRET), false, 'managed values are never part of the result');
  const only = managedRoot(t, { 'managed-settings.json': { allowManagedPermissionRulesOnly: true } });
  const rules = await engine.readManagedPolicy({ platform: 'linux', managedRoot: only, exec: noExec });
  assert.equal(rules.status, 'present');
  assert.equal(rules.rules_only, true);
});

test('criterion 10: a managed deny or ask of a bare tool the profile allows is a note that names the rule only', async t => {
  const root = managedRoot(t, { 'managed-settings.json': { env: { TOKEN: SECRET }, permissions: { deny: ['Bash', 'Read(~/secrets)'], ask: ['PowerShell'], defaultMode: 'plan' } } });
  const result = await engine.readManagedPolicy({ platform: 'linux', managedRoot: root, exec: noExec });
  const text = summary(result);
  assert.ok(result.notes.length >= 1);
  assert.ok(/Bash/.test(text), 'the bare Bash deny is named');
  assert.ok(/PowerShell/.test(text), 'the bare PowerShell ask is named');
  assert.equal(text.includes(SECRET), false);
  assert.equal(text.includes('~/secrets'), false, 'unrelated managed rule text is not repeated');
});

test('criterion 10: drop-ins are read from managed-settings.d in alphabetical order; hidden and non-.json files are ignored', async t => {
  const root = managedRoot(t, {
    'managed-settings.d/20-second.json': { permissions: { deny: ['PowerShell'] } },
    'managed-settings.d/10-first.json': { permissions: { deny: ['Bash'] } },
    'managed-settings.d/.hidden.json': { allowManagedPermissionRulesOnly: true },
    'managed-settings.d/notes.txt': 'allowManagedPermissionRulesOnly',
    'managed-settings.d/30-not-json.txt': '{ broken',
  });
  const result = await engine.readManagedPolicy({ platform: 'linux', managedRoot: root, exec: noExec });
  assert.equal(result.status, 'present');
  assert.equal(result.rules_only, false, 'hidden and non-.json files are ignored');
  const text = summary(result.notes);
  assert.ok(text.indexOf('Bash') >= 0 && text.indexOf('PowerShell') >= 0, 'both drop-ins are read: ' + text);
  assert.ok(text.indexOf('Bash') < text.indexOf('PowerShell'), 'drop-in 10-first.json is reported before 20-second.json');
});

test('criterion 10: a malformed managed file or drop-in is unreadable (never silently ignored) and nothing of it is echoed', async t => {
  for (const files of [
    { 'managed-settings.json': '{ "allowManagedPermissionRulesOnly": tru, "k": "' + SECRET + '"' },
    { 'managed-settings.json': '["' + SECRET + '"]' },
    { 'managed-settings.d/10-bad.json': '{ broken "' + SECRET + '"' },
    { 'managed-settings.json': { permissions: {} }, 'managed-settings.d/10-bad.json': '{ /* a comment */ "a": "' + SECRET + '" }' },
  ]) {
    const root = managedRoot(t, files);
    const result = await engine.readManagedPolicy({ platform: 'linux', managedRoot: root, exec: noExec });
    assert.equal(result.status, 'unreadable', JSON.stringify(Object.keys(files)));
    assert.equal(summary(result).includes(SECRET), false, 'no excerpt of the file is returned');
  }
});

test('criterion 10 (M8): registry shapes through the injected exec: absent, valid, multi-line JSON, invalid, rules-only', async t => {
  const root = managedRoot(t);
  const read = hklm => engine.readManagedPolicy({ platform: 'win32', managedRoot: root, exec: registryExec({ hklm }) });
  assert.equal((await read(undefined)).status, 'absent', 'absent key or value');
  const valid = await read(JSON.stringify({ permissions: { deny: ['Bash'] }, env: { TOKEN: SECRET } }));
  assert.equal(valid.status, 'present');
  assert.equal(valid.rules_only, false);
  assert.equal(summary(valid).includes(SECRET), false);
  const multi = await read('{\r\n  "allowManagedPermissionRulesOnly": false,\r\n  "permissions": {\r\n    "deny": ["PowerShell"]\r\n  }\r\n}\r\n');
  assert.equal(multi.status, 'present');
  assert.ok(/PowerShell/.test(summary(multi.notes)));
  const invalid = await read('{ not json ' + SECRET);
  assert.equal(invalid.status, 'unreadable');
  assert.equal(summary(invalid).includes(SECRET), false);
  assert.equal((await read('[1,2]')).status, 'unreadable', 'a value that is not a JSON object');
  const only = await read(JSON.stringify({ allowManagedPermissionRulesOnly: true }));
  assert.equal(only.status, 'present');
  assert.equal(only.rules_only, true);
});

test('criterion 10 (M8): the registry is read on win32 only, through exec with powershell -NoProfile -NonInteractive -Command', async t => {
  const root = managedRoot(t);
  const exec = registryExec();
  await engine.readManagedPolicy({ platform: 'win32', managedRoot: root, exec });
  assert.equal(exec.calls.length, 1, 'the registry is queried once');
  assert.ok(exec.calls.every(call => /powershell/i.test(call) && /-NoProfile/.test(call) && /-NonInteractive/.test(call) && /-Command/.test(call)), exec.calls.join(' | '));
  assert.ok(/HKLM/.test(exec.calls[0]) && /HKCU/.test(exec.calls[0]) && /SOFTWARE.*Policies.*ClaudeCode/.test(exec.calls[0]), 'both hives of SOFTWARE\Policies\ClaudeCode');
  const linuxExec = registryExec();
  await engine.readManagedPolicy({ platform: 'linux', managedRoot: root, exec: linuxExec });
  assert.deepEqual(linuxExec.calls, []);
});

test('criterion 10 (M8): a registry value in HKCU alone counts as a managed source, and rules-only there refuses like any other', async t => {
  const root = managedRoot(t);
  const result = await engine.readManagedPolicy({ platform: 'win32', managedRoot: root, exec: registryExec({ hkcu: JSON.stringify({ allowManagedPermissionRulesOnly: true }) }) });
  assert.equal(result.status, 'present');
  assert.equal(result.rules_only, true);
});

test('criterion 10 (M8): the conservative union: rules-only in any one readable source (drop-in, HKLM) wins', async t => {
  const rulesOnly = JSON.stringify({ allowManagedPermissionRulesOnly: true });
  const viaDropIn = await engine.readManagedPolicy({ platform: 'win32', managedRoot: managedRoot(t, { 'managed-settings.json': {}, 'managed-settings.d/50.json': { allowManagedPermissionRulesOnly: true } }), exec: registryExec() });
  assert.equal(viaDropIn.rules_only, true);
  const viaRegistry = await engine.readManagedPolicy({ platform: 'win32', managedRoot: managedRoot(t, { 'managed-settings.json': { permissions: {} } }), exec: registryExec({ hklm: rulesOnly }) });
  assert.equal(viaRegistry.rules_only, true);
});

test('criterion 10: a registry query that fails is not treated as absent', async t => {
  const result = await engine.readManagedPolicy({ platform: 'win32', managedRoot: managedRoot(t), exec: registryExec({ fail: true }) });
  assert.notEqual(result.status, 'absent', 'a failing query must not look like an unmanaged machine');
  assert.equal(result.status, 'unreadable');
});

test('criterion 10: apply refuses managed-rules-only and managed-unreadable before touching anything, and passes a note-only policy', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  const bytes = box.bytes(), homeBefore = snapshotTree(box.home);
  await assert.rejects(box.apply(tiny, { managed: { status: 'present', rules_only: true, notes: [] } }), error => error.reason === 'managed-rules-only');
  assert.deepEqual(box.bytes(), bytes);
  assert.deepEqual(snapshotTree(box.home), homeBefore);
  await assert.rejects(box.apply(tiny, { managed: { status: 'unreadable', rules_only: false, notes: [] } }), error => error.reason === 'managed-unreadable');
  assert.deepEqual(box.bytes(), bytes);
  assert.deepEqual(snapshotTree(box.home), homeBefore);
  await box.apply(tiny, { managed: { status: 'present', rules_only: false, notes: ['a managed deny of Bash makes the allow of Bash ineffective'] } });
  allPresent(box.json(), tiny);
});

// ---------------------------------------------------------------------------------------------------
// coexistence with telemetry setup (criterion 12, engine level)
// ---------------------------------------------------------------------------------------------------
test('criterion 12: telemetry setup and permissions apply, reverted in either order, leave each other\'s keys intact', async t => {
  const { applyRevert, applySetup } = await importProduct('tools/workflow/claude-settings.mjs');
  const original = { theme: 'dark', permissions: { allow: ['Read(mine)'] }, env: { FOO: 'bar' } };
  for (const order of ['telemetry-first', 'permissions-first']) {
    const box = sandbox(t);
    const dataDir = join(box.root, 'data');
    mkdirSync(dataDir);
    const telemetryRecord = join(dataDir, 'telemetry-setup.json');
    box.write(original);
    const setup = () => applySetup(box.settings, { port: 54321, recordPath: telemetryRecord });
    const revert = () => applyRevert(box.settings, { recordPath: telemetryRecord });
    if (order === 'telemetry-first') { await setup(); await box.apply(); } else { await box.apply(); await setup(); }
    const both = box.json();
    allPresent(both, tiny);
    assert.ok(both.permissions.allow.includes('Read(mine)'));
    assert.ok(Object.keys(both.env).some(name => name.startsWith('OTEL_')), 'telemetry keys are present');
    assert.equal(both.env.FOO, 'bar');
    if (order === 'telemetry-first') {
      await revert();
      allPresent(box.json(), tiny);
      await box.remove();
    } else {
      await box.remove();
      assert.ok(Object.keys(box.json().env).some(name => name.startsWith('OTEL_')), 'removing permissions keeps the telemetry keys');
      await revert();
    }
    assert.deepEqual(box.json(), original, order + ': back to the original content');
    assert.deepEqual(Object.keys(box.json()), Object.keys(original), order + ': key order');
    assert.equal(existsSync(box.recordPath), false);
    assert.equal(existsSync(telemetryRecord), false);
  }
});

// ---------------------------------------------------------------------------------------------------
// preview, plan hash and stale plans at the engine level (criteria 3 and 5, M2)
// ---------------------------------------------------------------------------------------------------
test('criterion 3: previewPermissions is read-only, stable for unchanged inputs and bound to settings, record, profile, managed policy and operation', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark', env: { TOKEN: SECRET }, permissions: { allow: ['Read'] } });
  const homeBefore = snapshotTree(box.home), configBefore = snapshotTree(box.configDir);
  const first = engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT });
  assert.deepEqual(snapshotTree(box.home), homeBefore, 'the home is unchanged');
  assert.deepEqual(snapshotTree(box.configDir), configBefore, 'the settings folder is unchanged');
  assert.match(first.plan_hash, /^[0-9a-f]{64}$/);
  assert.deepEqual(keys(first.plan.add), expectedKeys(tiny.rules));
  assert.equal(JSON.stringify({ ...first, plan: { ...first.plan, nextSettings: undefined } }).includes(SECRET), false, 'foreign values are not part of the preview summary (nextSettings is internal and never printed)');
  const again = engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT });
  assert.equal(again.plan_hash, first.plan_hash, 'stable');
  const hashes = new Set([first.plan_hash]);
  const note = (what, hash) => { assert.ok(!hashes.has(hash), what + ' must change the plan hash'); hashes.add(hash); };
  note('a different profile', engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: olderThanTiny, managed: MANAGED_ABSENT }).plan_hash);
  note('another profile hash with the same rules', engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: { ...tiny, sha256: sha('same rules, other bytes') }, managed: MANAGED_ABSENT }).plan_hash);
  note('another managed policy digest', engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: { ...MANAGED_ABSENT, status: 'present', digest: sha('managed') } }).plan_hash);
  note('the remove operation', engine.previewPermissions(box.settings, { recordPath: box.recordPath, operation: 'remove' }).plan_hash);
  box.write({ theme: 'light', env: { TOKEN: SECRET }, permissions: { allow: ['Read'] } });
  note('a settings change', engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT }).plan_hash);
  box.write({ theme: 'dark', env: { TOKEN: SECRET }, permissions: { allow: ['Read'] } });
  assert.equal(engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT }).plan_hash, first.plan_hash, 'back to the first inputs: the first hash');
  // A record change (another preview of the same settings with a record present) changes the hash too.
  await box.apply();
  const reformatted = JSON.stringify(box.record(), null, 4) + '\n';
  const recordHash = engine.previewPermissions(box.settings, { recordPath: box.recordPath, operation: 'remove' }).plan_hash;
  writeFileSync(box.recordPath, reformatted);
  assert.notEqual(engine.previewPermissions(box.settings, { recordPath: box.recordPath, operation: 'remove' }).plan_hash, recordHash, 'the record bytes are bound');
});

test('criterion 5: a wrong or stale expectedHash is plan-stale and writes nothing; no hash is plan-hash-required (component usage)', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark' });
  const hash = box.hash();
  await assert.rejects(async () => engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash: DUMMY_HASH }), error => error.reason === 'plan-stale');
  await assert.rejects(async () => engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT }), error => error.reason === 'plan-hash-required' && error.component === 'usage');
  assert.equal(box.raw(), original);
  assert.equal(existsSync(box.recordPath), false);
  // The settings change after the preview.
  const changed = box.write({ theme: 'light' });
  await assert.rejects(async () => engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash: hash }), error => error.reason === 'plan-stale');
  assert.equal(box.raw(), changed);
  assert.equal(existsSync(box.recordPath), false);
  // A fresh preview and apply succeed.
  await box.apply();
  allPresent(box.json(), tiny);
  assert.equal(box.json().theme, 'light');
});

test('criterion 5: remove with a wrong expectedHash is plan-stale; without one it proceeds', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark' });
  await box.apply();
  const applied = box.bytes();
  await assert.rejects(async () => box.remove({ expectedHash: DUMMY_HASH }), error => error.reason === 'plan-stale');
  assert.deepEqual(box.bytes(), applied);
  const hash = box.hash(tiny, { operation: 'remove' });
  await box.remove({ expectedHash: hash });
  assert.equal(box.raw(), original);
});

test('M2: apply and remove report unchanged without a matching hash when there is nothing to change, and the final record is not rewritten', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply();
  const settingsBytes = box.bytes(), recordBytes = box.recordBytes();
  for (const expectedHash of [undefined, DUMMY_HASH]) {
    const result = await engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash });
    assert.equal(result.outcome, 'unchanged');
    assert.deepEqual(box.bytes(), settingsBytes);
    assert.deepEqual(box.recordBytes(), recordBytes);
  }
  await box.remove();
  const gone = await box.remove({ expectedHash: DUMMY_HASH });
  assert.equal(gone.outcome, 'unchanged', 'a second remove is unchanged whatever the hash');
});

test('M2: a pending record is never "unchanged": apply and remove finish it, and only through a fresh preview', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await killedAtPending(box, hooks => box.apply(tiny, { hooks }));
  const hash = box.hash();
  const stale = DUMMY_HASH;
  await assert.rejects(async () => engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash: stale }), error => error.reason === 'plan-stale');
  const done = await engine.applyPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT, expectedHash: hash });
  assert.equal(done.outcome, 'applied');
  assert.equal(box.record().pending ?? null, null);
  allPresent(box.json(), tiny);
});

// ---------------------------------------------------------------------------------------------------
// criterion 8: a failure while finalizing the record (hooks.beforeFinalize, an additional seam of the implementation)
// ---------------------------------------------------------------------------------------------------
test('criterion 8: a failed finalize after the settings rename is record-not-finalized; a rerun of apply finishes the record and keeps the rules owned', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await assert.rejects(box.apply(tiny, { hooks: { beforeFinalize: () => { throw crash(); } } }), error => error.reason === 'record-not-finalized' && isCrash(error));
  allPresent(box.json(), tiny);
  assert.ok(box.record()?.pending, 'the record is still pending');
  assert.deepEqual(box.leftovers(), []);
  await box.apply();
  allPresent(box.json(), tiny);
  const record = box.record();
  assert.equal(record.pending ?? null, null, 'the record is final');
  assert.ok(record.entries.every(item => item.before === 'absent'), 'the rules stay owned');
  await box.remove();
  assert.equal(box.raw(), original);
  assert.equal(existsSync(box.recordPath), false);
});

test('criterion 8: a failed finalize after the settings rename of a remove is record-not-finalized; a rerun of remove finishes it', async t => {
  const box = sandbox(t);
  const original = box.write({ theme: 'dark', permissions: { allow: ['Read'] } });
  await box.apply();
  await assert.rejects(box.remove({ hooks: { beforeFinalize: () => { throw crash(); } } }), error => error.reason === 'record-not-finalized' && isCrash(error));
  assert.equal(box.raw(), original, 'the settings were already restored');
  assert.ok(box.record()?.pending, 'the record is still pending');
  await box.remove();
  assert.equal(box.raw(), original);
  assert.equal(existsSync(box.recordPath), false, 'the record is deleted');
  assert.deepEqual(box.leftovers(), []);
});

// ===================================================================================================
// Repair round 1 (review D012): tests for the findings and their fixes
// ===================================================================================================
const BIG = '12345678901234567890';
const mkdirp = path => mkdirSync(path, { recursive: true });
const NUMBER_FILES = {
  'an integer beyond 2^53': '{"big":' + BIG + ',"theme":"dark"}\n',
  'a number with a trailing .0': '{ "ratio": 1.0, "theme": "dark" }\n',
  'an exponent number': '{"count":1e3,"theme":"dark"}',
  'a number in a nested object': '{"theme":"dark","nested":{"list":[1,2.50,3]}}\n',
};

// ---------------------------------------------------------------------------------------------------
// Finding 1: numeric fidelity on reformat
// ---------------------------------------------------------------------------------------------------
for (const [name, content] of Object.entries(NUMBER_FILES)) {
  test('repair 1: ' + name + ' that a re-render would change is refused as settings-invalid (number-not-preserved) by preview, apply and remove; nothing is written and the number is never printed', async t => {
    const box = sandbox(t);
    writeFileSync(box.settings, content);
    const bytes = box.bytes(), homeBefore = snapshotTree(box.home), dirBefore = snapshotTree(box.configDir);
    const refused = error => {
      assert.equal(error.reason, 'settings-invalid', 'got ' + error.reason + ': ' + error.message);
      assert.match(error.message, /number/i);
      assert.equal(error.message.includes(BIG), false, 'the number is never printed');
      assert.doesNotMatch(error.message, /[A-Za-z]:\\|\/tmp\/|\/var\//);
      return true;
    };
    assert.throws(() => engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT }), refused);
    await assert.rejects(box.apply(), refused);
    assert.deepEqual(box.bytes(), bytes);
    assert.deepEqual(snapshotTree(box.home), homeBefore, 'no record or folder was created');
    assert.deepEqual(snapshotTree(box.configDir), dirBefore);
  });
}

test('repair 1: remove refuses when its re-render would change a number, and nothing is written', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply();
  const withNumber = box.raw().replace('{\n', '{\n  "big": ' + BIG + ',\n');
  assert.ok(withNumber.includes(BIG));
  writeFileSync(box.settings, withNumber);
  const recordBytes = box.recordBytes();
  await assert.rejects(box.remove(), error => error.reason === 'settings-invalid' && /number/i.test(error.message) && !error.message.includes(BIG));
  assert.equal(box.raw(), withNumber);
  assert.deepEqual(box.recordBytes(), recordBytes);
});

test('repair 1: a canonical file with numbers that re-render exactly (and number-like text inside strings) still applies and restores byte for byte', async t => {
  const box = sandbox(t);
  const original = box.write({ n1: 1000, n2: 0.5, n3: -3, n4: 9007199254740991, list: [1, 2, 3.25], text: '1e3 12345678901234567890 1.0' });
  const preview = engine.previewPermissions(box.settings, { recordPath: box.recordPath, profile: tiny, managed: MANAGED_ABSENT });
  assert.equal(preview.reformat, false);
  await box.apply();
  const after = box.json();
  assert.equal(after.n4, 9007199254740991);
  assert.equal(after.text, '1e3 12345678901234567890 1.0');
  allPresent(after, tiny);
  await box.remove();
  assert.equal(box.raw(), original);
  // A non-canonical file whose numbers all re-render exactly is not refused either (only the formatting changes).
  const loose = '{"a":1000,"b":0.5,"s":"1e3","permissions":{"allow":["Read"]}}';
  writeFileSync(box.settings, loose);
  await box.apply();
  assert.equal(box.json().a, 1000);
  allPresent(box.json(), tiny);
});

test('repair 1: a file that needs no re-render is never refused for a number (everything already present: record only)', async t => {
  const box = sandbox(t);
  const permissions = { allow: [], deny: [], ask: [] };
  for (const item of tiny.rules) permissions[item.list].push(item.rule);
  const text = '{"big":' + BIG + ',"ratio":1.0,"permissions":' + JSON.stringify(permissions) + '}';
  writeFileSync(box.settings, text);
  const before = box.bytes();
  await box.apply();
  assert.deepEqual(box.bytes(), before, 'no byte change');
  assert.equal(box.record().entries.length, tiny.rules.length);
  await box.remove();
  assert.deepEqual(box.bytes(), before);
});

// ---------------------------------------------------------------------------------------------------
// Finding 2: managed sources use JSON.parse semantics
// ---------------------------------------------------------------------------------------------------
test('repair 2: a managed file with a duplicate key is readable (the last value wins); invalid JSON, comments and a non-object root are managed-unreadable', async t => {
  const read = files => engine.readManagedPolicy({ platform: 'linux', managedRoot: managedRoot(t, files), exec: noExec });
  const lastTrue = await read({ 'managed-settings.json': '{ "allowManagedPermissionRulesOnly": false, "allowManagedPermissionRulesOnly": true }' });
  assert.equal(lastTrue.status, 'present');
  assert.equal(lastTrue.rules_only, true, 'the last duplicate wins (true)');
  const lastFalse = await read({ 'managed-settings.json': '{ "allowManagedPermissionRulesOnly": true, "allowManagedPermissionRulesOnly": false }' });
  assert.equal(lastFalse.status, 'present');
  assert.equal(lastFalse.rules_only, false, 'the last duplicate wins (false)');
  const dropIn = await read({ 'managed-settings.d/10-dup.json': '{ "permissions": { "deny": ["PowerShell"] }, "permissions": { "deny": ["Bash"] } }' });
  assert.equal(dropIn.status, 'present');
  assert.ok(/Bash/.test(summary(dropIn.notes)) && !/PowerShell/.test(summary(dropIn.notes)), 'only the last permissions object counts: ' + summary(dropIn.notes));
  for (const [what, files] of Object.entries({
    'invalid JSON': { 'managed-settings.json': '{ "a": ' },
    'a comment': { 'managed-settings.json': '{ /* c */ "a": 1 }' },
    'an array root': { 'managed-settings.json': '[]' },
    'an invalid drop-in': { 'managed-settings.d/10-bad.json': '{ nope' },
  })) assert.equal((await read(files)).status, 'unreadable', what);
  // The refusal reaches apply.
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  const managed = await read({ 'managed-settings.json': '{ "a": ' });
  await assert.rejects(box.apply(tiny, { managed }), error => error.reason === 'managed-unreadable');
  const dup = await read({ 'managed-settings.json': '{ "a": 1, "a": 2 }' });
  await box.apply(tiny, { managed: dup });
  allPresent(box.json(), tiny);
});

test('repair 2: the user settings parser stays strict: duplicate keys in the user settings are still settings-invalid', async t => {
  const box = sandbox(t);
  writeFileSync(box.settings, '{ "theme": "dark", "theme": "light" }\n');
  await assert.rejects(box.apply(), error => error.reason === 'settings-invalid');
});

// ---------------------------------------------------------------------------------------------------
// Finding 3: the empty permissions folder goes with the last record
// ---------------------------------------------------------------------------------------------------
test('repair 3: the permissions folder is deleted with the last record, and kept while another record or file is in it', async t => {
  const box = sandbox(t);
  const dir = join(box.home, 'permissions');
  await box.apply();
  assert.ok(existsSync(dir));
  await box.remove();
  assert.equal(existsSync(dir), false, 'the empty permissions folder is gone after the last remove');
  assert.deepEqual(readdirSync(box.home), [], 'the home is empty again');
  // The same when a record of nothing-to-do (all present) is deleted.
  const full = sandbox(t);
  full.write({ permissions: { allow: ['Bash', 'PowerShell'], deny: ['Bash(ssh)', 'Bash(ssh *)'], ask: ['Bash(rm -r*)'] } });
  await full.apply();
  assert.ok(existsSync(join(full.home, 'permissions')));
  await full.remove();
  assert.equal(existsSync(join(full.home, 'permissions')), false);
  // Another record keeps the folder.
  const other = sandbox(t);
  await other.apply();
  const stranger = join(other.home, 'permissions', 'abcdef0123456789.json');
  writeFileSync(stranger, '{}\n');
  await other.remove();
  assert.equal(existsSync(other.recordPath), false);
  assert.ok(existsSync(stranger), 'the other record is untouched');
  assert.ok(existsSync(join(other.home, 'permissions')), 'the folder stays while it is not empty');
});

test('repair 3: a kept (duplicate) record keeps the folder', async t => {
  const box = sandbox(t);
  await box.apply();
  const settings = box.json();
  settings.permissions.deny.push('Bash(ssh)');
  box.write(settings);
  await box.remove();
  assert.ok(existsSync(box.recordPath), 'the record of the duplicated rule stays');
  assert.ok(existsSync(join(box.home, 'permissions')));
});

// ---------------------------------------------------------------------------------------------------
// Finding 4: any error before the rename restores the previous record
// ---------------------------------------------------------------------------------------------------
for (const seam of ['afterPending', 'beforeRename']) {
  test('repair 4: a non-Kordrun error at hooks.' + seam + ' restores the previous record bytes (none before: none after), keeps the settings, and rethrows', async t => {
    const box = sandbox(t);
    box.write({ theme: 'dark' });
    const settingsBytes = box.bytes();
    await assert.rejects(box.apply(tiny, { hooks: { [seam]: () => { throw crash(); } } }), isCrash);
    assert.equal(existsSync(box.recordPath), false, 'no previous record: the pending one is deleted');
    assert.deepEqual(box.bytes(), settingsBytes);
    assert.deepEqual(box.leftovers(), []);
    // With a previous record: an apply of another profile fails and the first record is back, byte for byte.
    await box.apply(olderThanTiny);
    const recordBytes = box.recordBytes(), appliedBytes = box.bytes();
    await assert.rejects(box.apply(tiny, { hooks: { [seam]: () => { throw crash(); } } }), isCrash);
    assert.deepEqual(box.recordBytes(), recordBytes, 'the previous record is restored');
    assert.deepEqual(box.bytes(), appliedBytes);
    assert.equal(box.record().pending ?? null, null);
    // The same for remove.
    await assert.rejects(box.remove({ hooks: { [seam]: () => { throw crash(); } } }), isCrash);
    assert.deepEqual(box.recordBytes(), recordBytes, 'remove: the previous record is restored');
    assert.deepEqual(box.bytes(), appliedBytes);
    // And everything still converges afterwards.
    await box.apply(tiny);
    allPresent(box.json(), tiny);
    await box.remove();
    assert.deepEqual(box.json(), { theme: 'dark' });
  });
}

// ---------------------------------------------------------------------------------------------------
// Finding 5: a misplaced record is listed
// ---------------------------------------------------------------------------------------------------
test('repair 5: listRecords marks a valid record under the wrong file name as misplaced, also when its target key is the current one', async t => {
  const box = sandbox(t);
  await box.apply();
  const moved = join(box.home, 'permissions', 'abcdef0123456789.json');
  writeFileSync(moved, readFileSync(box.recordPath));
  rmSync(box.recordPath);
  const records = engine.listRecords(box.home);
  assert.equal(records.length, 1);
  assert.equal(records[0].state, 'misplaced');
  assert.equal(records[0].file, 'abcdef0123456789.json');
  assert.equal(engine.targetKey(box.settings), records[0].record.target_key, 'its key is the current key');
  // It is never adopted or deleted: apply plans from scratch and leaves the file alone.
  const bytes = readFileSync(moved);
  await box.remove();
  assert.deepEqual(readFileSync(moved), bytes);
});

// ---------------------------------------------------------------------------------------------------
// Finding 7: stale temporary files
// ---------------------------------------------------------------------------------------------------
function stageTemporaries(box) {
  const old = new Date(Date.now() - 11 * 60 * 1000), fresh = new Date(Date.now() - 60 * 1000);
  mkdirp(join(box.home, 'permissions'));
  const made = { oldMatching: [], freshMatching: [], nonMatching: [] };
  for (const dir of [box.configDir, join(box.home, 'permissions')]) {
    const files = {
      oldMatching: '.kordrun-permissions-11111111-1111-4111-8111-111111111111.tmp',
      freshMatching: '.kordrun-permissions-22222222-2222-4222-8222-222222222222.tmp',
    };
    for (const [kind, name] of Object.entries(files)) {
      const path = join(dir, name);
      writeFileSync(path, 'left by a killed process');
      utimesSync(path, kind === 'oldMatching' ? old : fresh, kind === 'oldMatching' ? old : fresh);
      made[kind].push(path);
    }
    for (const name of ['.kordrun-permissions-old-note.txt', 'settings.json.tmp', '.other-33333333-3333-4333-8333-333333333333.tmp', 'kordrun-permissions-44444444.tmp']) {
      const path = join(dir, name);
      writeFileSync(path, 'not ours');
      utimesSync(path, old, old);
      made.nonMatching.push(path);
    }
  }
  return made;
}

for (const operation of ['apply', 'remove']) {
  test('repair 7: ' + operation + ' deletes .kordrun-permissions-*.tmp files older than 10 minutes in the settings folder and the records folder, and keeps fresh ones and other names', async t => {
    const box = sandbox(t);
    box.write({ theme: 'dark' });
    if (operation === 'remove') await box.apply();
    const made = stageTemporaries(box);
    if (operation === 'apply') await box.apply(); else await box.remove();
    for (const path of made.oldMatching) assert.equal(existsSync(path), false, 'an old temporary file is removed: ' + path);
    for (const path of made.freshMatching) assert.equal(existsSync(path), true, 'a fresh temporary file is kept: ' + path);
    for (const path of made.nonMatching) assert.equal(existsSync(path), true, 'a file with another name is kept: ' + path);
  });
}

test('repair 7: an old matching temporary file that is a folder is left alone and the command still works', async t => {
  const box = sandbox(t);
  const trap = join(box.configDir, '.kordrun-permissions-55555555-5555-4555-8555-555555555555.tmp');
  mkdirSync(trap);
  utimesSync(trap, new Date(Date.now() - 3600000), new Date(Date.now() - 3600000));
  await box.apply();
  allPresent(box.json(), tiny);
  assert.ok(existsSync(trap));
});

// ===================================================================================================
// Repair round 2 (review D015): a failing restore of the record
// ===================================================================================================
/** A hook that makes the record path a non-empty folder (neither deleting nor replacing it works on any platform), then crashes. */
const breakRecordThenCrash = box => () => {
  rmSync(box.recordPath, { force: true });
  mkdirSync(box.recordPath);
  writeFileSync(join(box.recordPath, 'blocker'), 'x');
  throw crash();
};

for (const seam of ['afterPending', 'beforeRename']) {
  for (const previous of [false, true]) {
    test('repair round 2: when the restore of the record also fails (' + seam + ', ' + (previous ? 'a previous record' : 'no previous record') + ') the original error is still thrown and the settings bytes are unchanged', async t => {
      const box = sandbox(t);
      box.write({ theme: 'dark' });
      if (previous) await box.apply(olderThanTiny);
      const settingsBytes = box.bytes();
      await assert.rejects(box.apply(tiny, { hooks: { [seam]: breakRecordThenCrash(box) } }), isCrash, 'the injected error, not the restore error');
      assert.deepEqual(box.bytes(), settingsBytes, 'the settings file is unchanged');
      assert.ok(statSync(box.recordPath).isDirectory(), 'the restore could not replace the blocked record');
      assert.deepEqual(box.leftovers(), [], 'no temporary file is left behind');
    });
  }
}

test('repair round 2: when the restore of the record also fails on remove, the original error is still thrown and the settings bytes are unchanged', async t => {
  const box = sandbox(t);
  box.write({ theme: 'dark' });
  await box.apply();
  const settingsBytes = box.bytes();
  await assert.rejects(box.remove({ hooks: { afterPending: breakRecordThenCrash(box) } }), isCrash);
  assert.deepEqual(box.bytes(), settingsBytes);
  assert.ok(statSync(box.recordPath).isDirectory());
});
