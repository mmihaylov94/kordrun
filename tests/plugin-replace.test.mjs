// AC-17 (step 7): scripts/plugin-package.mjs replacePlugin, removePlugin and restorePlugin (R1 2.8, R2 D9).
// installPlugin keeps refusing every different version (tests/plugin-install.test.mjs is unchanged); these functions act only
// on a verified skills/kordrun whose source_hash is the one the caller recorded, and always leave a recoverable state.
import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import { copyPackageFiles, importProduct, REPO, seedForeignClaude, snapshotTree } from './kordrun-fixtures.mjs';

const plugin = await importProduct('scripts/plugin-package.mjs');
const { buildPlugin, installPlugin, replacePlugin, removePlugin, restorePlugin, verifyPlugin } = plugin;

const retiredName = () => '.kordrun-retired-' + randomUUID();
const refused = (reason, run) => assert.throws(run, error => { assert.equal(error.reason, reason, error.message); assert.ok(!/[A-Za-z]:\\|\/tmp\//.test(error.message) || reason === 'usage', 'no absolute path: ' + error.message); return true; });

let cache = null;
/** Two valid artifacts with different source hashes: the checkout's plugin (A) and the same with one edited plugin file (B). */
function artifacts() {
  if (!cache) {
    const root = copyPackageFiles('plugin-b');
    appendFileSync(join(root, 'plugin', 'README.md'), '\nA second plugin version for replacement tests.\n');
    const out = join(root, 'artifacts');
    cache = { a: buildPlugin({ root: REPO, output: join(out, 'a') }), b: buildPlugin({ root, output: join(out, 'b') }) };
    assert.notEqual(cache.a.source_hash, cache.b.source_hash);
  }
  return cache;
}

function scenario(t, { install = 'a' } = {}) {
  const dir = tempDir(t, 'kordrun-plugin-replace-');
  const configHome = join(dir, 'claude');
  mkdirSync(configHome, { recursive: true });
  const foreign = seedForeignClaude({ configHome, settings: join(configHome, 'settings.json') });
  const art = artifacts();
  if (install) installPlugin(art[install].destination, configHome);
  const target = join(configHome, 'skills', 'kordrun');
  return { dir, configHome, foreign, art, target, snapshot: () => snapshotTree(configHome), leftovers: () => readdirSync(configHome).filter(name => name.startsWith('.kordrun-')) };
}

test('replacePlugin swaps the verified recorded copy for the candidate and removes the retired copy; foreign files are untouched', t => {
  const s = scenario(t);
  const foreignBefore = snapshotTree(s.foreign.other);
  const settingsBefore = readFileSync(s.foreign.settings, 'utf8');
  const steps = [];
  const result = replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName(), onStep: step => steps.push(step) });
  assert.equal(result.version, s.art.b.version);
  assert.equal(result.source_hash, s.art.b.source_hash);
  assert.equal(result.previous_source_hash, s.art.a.source_hash);
  assert.equal(result.unchanged, false);
  assert.equal(result.retired_deleted, true);
  assert.deepEqual(result.leftover_staging, []);
  assert.equal(readFileSync(join(result.target, 'kordrun-install.json'), 'utf8').includes(s.art.b.source_hash), true);
  assert.equal(verifyPlugin(s.target).source_hash, s.art.b.source_hash);
  assert.deepEqual(steps, ['plugin-retired', 'plugin-published']);
  assert.deepEqual(s.leftovers(), [], 'no retired or staging folder remains');
  assert.deepEqual(snapshotTree(s.foreign.other), foreignBefore);
  assert.equal(readFileSync(s.foreign.settings, 'utf8'), settingsBefore);
});

test('replacePlugin with the identical candidate changes nothing (unchanged)', t => {
  const s = scenario(t);
  const before = s.snapshot();
  const result = replacePlugin(s.art.a.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() });
  assert.equal(result.unchanged, true);
  assert.equal(result.previous_source_hash, s.art.a.source_hash);
  assert.deepEqual(s.snapshot(), before);
});

test('replacePlugin refuses a copy that is not the recorded one (plugin-unmanaged-version), an absent copy and bad arguments, changing nothing', t => {
  const s = scenario(t);
  const before = s.snapshot();
  refused('plugin-unmanaged-version', () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.b.source_hash, retiredName: retiredName() }));
  refused('usage', () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: 'not-a-hash', retiredName: retiredName() }));
  refused('usage', () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: 'retired' }));
  refused('config-home-relative', () => replacePlugin(s.art.b.destination, 'relative/claude', { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
  refused('artifact-invalid', () => replacePlugin(join(s.dir, 'no-such-artifact'), s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
  assert.deepEqual(s.snapshot(), before);
  const empty = scenario(t, { install: null });
  refused('not-managed', () => replacePlugin(s.art.b.destination, empty.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
});

test('replacePlugin keeps the step 6 refusals for an edited, partial, foreign, legacy or linked skills/kordrun, changing nothing', t => {
  const cases = {
    'content-changed': target => appendFileSync(join(target, 'README.md'), 'edited\n'),
    'unowned-files': target => writeFileSync(join(target, 'skills', 'extra.md'), 'extra\n'),
    'missing-files': target => rmSync(join(target, 'README.md')),
    'metadata-invalid': target => writeFileSync(join(target, 'kordrun-install.json'), 'not json'),
    'not-managed': target => rmSync(join(target, 'kordrun-install.json')),
    // The owner's step 6 personal install (schema 1) is a different version, not an unmanaged valid copy (R2 D9).
    'different-version': target => {
      const record = JSON.parse(readFileSync(join(target, 'kordrun-install.json'), 'utf8'));
      writeFileSync(join(target, 'kordrun-install.json'), JSON.stringify({ ...record, schema_version: 1 }, null, 2) + '\n');
    },
  };
  for (const [reason, damage] of Object.entries(cases)) {
    const s = scenario(t);
    mkdirSync(join(s.target, 'skills'), { recursive: true });
    if (reason === 'content-changed' || reason === 'missing-files') assert.ok(existsSync(join(s.target, 'README.md')), 'fixture: README.md is part of the plugin');
    damage(s.target);
    const before = s.snapshot();
    refused(reason, () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
    assert.deepEqual(s.snapshot(), before, reason + ': nothing changed');
  }
});

test('replacePlugin refuses a link at skills/kordrun (link-target) and an existing retired name (install-collision)', t => {
  const s = scenario(t);
  const other = join(s.dir, 'elsewhere');
  mkdirSync(other);
  renameSync(s.target, join(other, 'kordrun'));
  try { symlinkSync(join(other, 'kordrun'), s.target, process.platform === 'win32' ? 'junction' : 'dir'); } catch { t.diagnostic('cannot create a link here; link-target not exercised'); return; }
  refused('link-target', () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
  rmSync(s.target, { recursive: true, force: true });
  renameSync(join(other, 'kordrun'), s.target);
  const name = retiredName();
  mkdirSync(join(s.configHome, name));
  const before = s.snapshot();
  refused('install-collision', () => replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: name }));
  assert.deepEqual(s.snapshot(), before);
});

test('installPlugin still refuses a different installed version (step 6 behavior is unchanged)', t => {
  const s = scenario(t);
  refused('different-version', () => installPlugin(s.art.b.destination, s.configHome));
  assert.equal(verifyPlugin(s.target).source_hash, s.art.a.source_hash);
});

test('a failed publish puts the previous copy back (the pending record can then be cleared) and leaves a verified staging folder', t => {
  const s = scenario(t);
  const fail = Object.assign(new Error('injected publish failure'), { code: 'EIO' });
  assert.throws(() => replacePlugin(s.art.b.destination, s.configHome, {
    expectedSourceHash: s.art.a.source_hash, retiredName: retiredName(), publishOps: { renameSync() { throw fail; } },
  }), error => error === fail);
  assert.equal(verifyPlugin(s.target).source_hash, s.art.a.source_hash, 'the previous copy is back');
  assert.ok(!s.leftovers().some(name => name.startsWith('.kordrun-retired-')), 'the retired copy was renamed back');
});

test('removePlugin removes the recorded copy and nothing else; an edited or foreign copy refuses the removal', t => {
  const s = scenario(t);
  const other = snapshotTree(s.foreign.other);
  const result = removePlugin(s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() });
  assert.equal(result.removed, true);
  assert.equal(existsSync(s.target), false);
  assert.deepEqual(s.leftovers(), []);
  assert.deepEqual(snapshotTree(s.foreign.other), other);
  assert.ok(existsSync(s.foreign.settings));
  // Absent: a no-op.
  assert.equal(removePlugin(s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() }).removed, true);
  // Edited: refused, nothing changed.
  const edited = scenario(t);
  appendFileSync(join(edited.target, 'README.md'), 'edited\n');
  const before = edited.snapshot();
  refused('content-changed', () => removePlugin(edited.configHome, { expectedSourceHash: edited.art.a.source_hash, retiredName: retiredName() }));
  assert.deepEqual(edited.snapshot(), before);
  // Not the recorded copy: refused.
  const unmanaged = scenario(t);
  refused('plugin-unmanaged-version', () => removePlugin(unmanaged.configHome, { expectedSourceHash: unmanaged.art.b.source_hash, retiredName: retiredName() }));
  // A foreign skills/kordrun is never removed.
  const foreign = scenario(t, { install: null });
  seedForeignClaude({ configHome: foreign.configHome, settings: foreign.foreign.settings }, { foreignKordrun: true });
  const kept = snapshotTree(foreign.target);
  refused('not-managed', () => removePlugin(foreign.configHome, { expectedSourceHash: unmanaged.art.a.source_hash, retiredName: retiredName() }));
  assert.deepEqual(snapshotTree(foreign.target), kept);
});

test('removePlugin completes an interrupted removal: a retired copy that still verifies at the recorded hash is deleted', t => {
  const s = scenario(t);
  const name = retiredName();
  renameSync(s.target, join(s.configHome, name));
  const result = removePlugin(s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: name });
  assert.equal(result.removed, true);
  assert.deepEqual(s.leftovers(), []);
});

test('restorePlugin: after a crash between retire and publish the retired copy comes back; after a crash after publish the previous copy replaces the new one', t => {
  const crash = Object.assign(new Error('crash'), { code: 'EIO' });
  // Crash after the previous copy was retired: skills/kordrun is absent.
  const first = scenario(t);
  const name = retiredName();
  assert.throws(() => replacePlugin(first.art.b.destination, first.configHome, { expectedSourceHash: first.art.a.source_hash, retiredName: name, onStep: step => { if (step === 'plugin-retired') throw crash; } }), error => error === crash);
  assert.equal(existsSync(first.target), false);
  const restored = restorePlugin(first.configHome, { targetSourceHash: first.art.a.source_hash, retiredName: name });
  assert.equal(restored.restored_source_hash, first.art.a.source_hash);
  assert.equal(restored.unchanged, false);
  assert.equal(verifyPlugin(first.target).source_hash, first.art.a.source_hash);
  assert.ok(!existsSync(join(first.configHome, name)));
  // Crash after publish: the new copy is in place and the retired copy still exists.
  const second = scenario(t);
  const retired = retiredName();
  assert.throws(() => replacePlugin(second.art.b.destination, second.configHome, { expectedSourceHash: second.art.a.source_hash, retiredName: retired, onStep: step => { if (step === 'plugin-published') throw crash; } }), error => error === crash);
  assert.equal(verifyPlugin(second.target).source_hash, second.art.b.source_hash);
  assert.ok(existsSync(join(second.configHome, retired)));
  restorePlugin(second.configHome, { targetSourceHash: second.art.a.source_hash, retiredName: retired });
  assert.equal(verifyPlugin(second.target).source_hash, second.art.a.source_hash);
  assert.ok(!existsSync(join(second.configHome, retired)));
  assert.deepEqual(second.leftovers().filter(item => item.startsWith('.kordrun-retired-')), []);
});

test('restorePlugin: unchanged when the copy is already at the target, the fallback artifact is used when the retired copy is gone, no source refuses', t => {
  const s = scenario(t);
  const before = s.snapshot();
  const noop = restorePlugin(s.configHome, { targetSourceHash: s.art.a.source_hash, retiredName: retiredName() });
  assert.equal(noop.unchanged, true);
  assert.deepEqual(s.snapshot(), before);
  // B is installed (after a completed replace); restoring A needs a source: none -> refused, nothing changed.
  replacePlugin(s.art.b.destination, s.configHome, { expectedSourceHash: s.art.a.source_hash, retiredName: retiredName() });
  const atB = s.snapshot();
  refused('artifact-invalid', () => restorePlugin(s.configHome, { targetSourceHash: s.art.a.source_hash, retiredName: retiredName() }));
  assert.deepEqual(s.snapshot(), atB);
  const viaFallback = restorePlugin(s.configHome, { targetSourceHash: s.art.a.source_hash, retiredName: retiredName(), fallbackArtifact: s.art.a.destination });
  assert.equal(viaFallback.restored_source_hash, s.art.a.source_hash);
  assert.equal(verifyPlugin(s.target).source_hash, s.art.a.source_hash);
  assert.deepEqual(s.leftovers(), []);
});

test('restorePlugin with a null target removes the plugin (restore of an install that began without one); an edited current copy refuses', t => {
  const s = scenario(t);
  const removed = restorePlugin(s.configHome, { targetSourceHash: null, retiredName: retiredName() });
  assert.equal(removed.restored_source_hash, null);
  assert.equal(existsSync(s.target), false);
  const edited = scenario(t);
  appendFileSync(join(edited.target, 'README.md'), 'edited\n');
  const before = edited.snapshot();
  refused('content-changed', () => restorePlugin(edited.configHome, { targetSourceHash: null, retiredName: retiredName() }));
  assert.deepEqual(edited.snapshot(), before);
});
