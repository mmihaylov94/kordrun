import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { put } from './config-fixtures.mjs';
import { readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, previous, selection } from './client-fixtures.mjs';

function independentInstalls(t) {
  const f = install(t);
  f.cli('codex', 'setup');
  f.cli('init', '--no-collector');
  f.active(A, 'both');
  assert.ok(!existsSync(join(f.env.KORDRUN_HOME, 'client.json')));
  return f;
}

async function expectUnmanaged(t, f, provider) {
  const before = f.snapshot();
  for (const action of ['status', 'doctor', 'plan', 'apply']) {
    await t.test(action, () => {
      const flags = ['plan', 'apply'].includes(action) ? [...input(B), ...previous(A)] : [];
      const failure = f.refuse(action, ...flags);
      assert.equal(failure.refusals[0].reason, 'not-managed');
      assert.match(failure.refusals[0].message, provider);
      assert.match(failure.refusals[0].message, /restore/i);
      assert.deepEqual(f.snapshot(), before);
    });
  }
}

test('before adoption, live Codex skills without state.json block the entire client operation', async t => {
  const f = independentInstalls(t);
  unlinkSync(join(f.env.CODEX_HOME, 'kordrun/state.json'));
  await expectUnmanaged(t, f, /codex/i);
});

test('before adoption, a live Claude plugin without installation.json blocks the entire client operation', async t => {
  const f = independentInstalls(t);
  unlinkSync(join(f.env.KORDRUN_HOME, 'installation.json'));
  await expectUnmanaged(t, f, /claude/i);
});

test('before adoption, residual collector code blocks updates even when the Claude plugin is absent', async t => {
  const f = independentInstalls(t);
  f.cli('remove');
  f.active(A, 'codex');
  put(f.env.KORDRUN_COLLECTOR_HOME, 'app/collector.mjs', readFileSync(join(f.pkg, 'tools/workflow/collector.mjs')));
  await expectUnmanaged(t, f, /collector/i);
});

test('first adoption respects independent Codex removal, parked skills and unrelated user files', t => {
  const f = independentInstalls(t);
  f.cli('codex', 'remove');
  f.active(A, 'claude');
  const before = f.snapshot();
  assert.deepEqual(f.client('plan', ...input(B), ...previous(A)).details.selection, selection('claude'));
  assert.deepEqual(f.snapshot(), before);
  f.client('apply', ...input(B), ...previous(A));
  f.active(B, 'claude');
});

test('existing independent installs require the matching previous archive before a coordinated update', t => {
  const f = independentInstalls(t);
  const before = f.snapshot();
  assert.equal(f.refuse('apply', ...input(B)).refusals[0].reason, 'no-retained-tarball');
  assert.equal(f.refuse('apply', ...input(B), ...previous(B)).refusals[0].reason, 'release-mismatch');
  assert.deepEqual(f.snapshot(), before);
  f.client('apply', ...input(B), ...previous(A));
  f.active(B, 'both');
  f.client('rollback');
  f.active(A, 'both');
});

test('adopting the active Claude release imports its verified rollback archive', t => {
  const f = install(t);
  f.cli('init', '--no-collector', '--tarball', A.tgz);
  f.installCli(B);
  f.cli('update', '--tarball', B.tgz);
  f.active(B, 'claude');
  assert.deepEqual(f.client('status').details.rollback, [A.version]);
  f.client('apply', ...input(B));
  assert.deepEqual(f.client('status').details.rollback, [A.version]);
  f.client('rollback', '--to', A.version);
  f.active(A, 'claude');
});

test('legacy Codex provenance requires explicit confirmation', t => {
  const f = install(t);
  f.cli('codex', 'setup');
  mkdirSync(f.env.KORDRUN_HOME, { recursive: true });
  const file = join(f.env.CODEX_HOME, 'kordrun/state.json');
  const state = readJson(file);
  delete state.active.release_hash;
  writeFileSync(file, JSON.stringify(state));
  const before = f.snapshot();
  assert.equal(f.refuse('apply', ...input(B), ...previous(A)).refusals[0].reason, 'codex-origin-unknown');
  assert.deepEqual(f.snapshot(), before);
  f.client('apply', ...input(B), ...previous(A), '--confirm-codex');
  f.active(B, 'codex');
});
