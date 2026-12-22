import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, previous } from './client-fixtures.mjs';

test('existing independent installs require the matching previous archive before a coordinated update', t => {
  const f = install(t);
  f.cli('codex', 'setup');
  f.cli('init', '--no-collector');
  f.active(A, 'both');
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
