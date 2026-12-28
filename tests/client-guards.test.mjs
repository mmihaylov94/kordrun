import test from 'node:test';
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { acquireOwnerLock } from '../tools/workflow/owner-lock.mjs';
import { withHomeLock } from '../tools/cli/state.mjs';
import { put } from './config-fixtures.mjs';
import { sha256 } from './kordrun-fixtures.mjs';
import { A, B, input, install, previous } from './client-fixtures.mjs';

test('missing records cannot silently deselect a provider with live files', t => {
  const f = install(t);
  f.client('apply', '--providers', 'both', ...input(A));
  for (const file of [join(f.env.CODEX_HOME, 'kordrun/state.json'), join(f.env.KORDRUN_HOME, 'installation.json')]) {
    const bytes = readFileSync(file);
    unlinkSync(file);
    const before = f.snapshot();
    assert.equal(f.refuse('doctor').refusals[0].reason, 'not-managed');
    assert.equal(f.refuse('apply', ...input(B)).refusals[0].reason, 'not-managed');
    assert.deepEqual(f.snapshot(), before);
    writeFileSync(file, bytes);
  }
  f.active(A, 'both');
  f.cli('remove');
  f.client('apply', ...input(B));
  f.active(B, 'codex');
});

test('tampering, changed selection, incompatible stores and active locks block updates without writes', async t => {
  const f = install(t);
  f.client('apply', '--providers', 'both', ...input(A));
  function refused(reason, ...args) {
    const before = f.snapshot();
    const failure = f.refuse('apply', ...args);
    assert.equal(failure.refusals[0].reason, reason, JSON.stringify(failure));
    assert.deepEqual(f.snapshot(), before);
    if (reason !== 'kordrun-locked') assert.ok(!('lock' in failure.refusals[0]));
    return failure;
  }
  refused('usage', '--tarball', B.tgz);
  refused('release-mismatch', '--tarball', B.tgz, '--release-hash', A.release_hash);
  refused('selection-changed', '--providers', 'claude', ...input(B));
  function locked(scope) {
    const failure = refused('kordrun-locked', ...input(B));
    const [{ component, lock }] = failure.refusals;
    assert.equal(failure.exit, 1);
    assert.equal(component, 'state');
    assert.equal(lock.scope, scope);
    assert.equal(lock.operation, 'client-apply');
    assert.equal(lock.recovery_attempted, false);
    assert.ok(['live', 'unverifiable'].includes(lock.verdict));
    assert.deepEqual(failure.changed, []);
    return failure;
  }
  await withHomeLock(f.env.KORDRUN_HOME, 'test', () => locked('management-home'));
  for (const [file, kind] of [
    [join(f.pkg, '..', '.kordrun-client.lock'), 'kordrun-client'],
    [join(f.env.CODEX_HOME, 'kordrun/install.lock'), 'kordrun-codex-install'],
  ]) {
    const lock = acquireOwnerLock({ file, kind, label: 'test' });
    assert.ok(lock.held);
    try {
      const scope = kind === 'kordrun-client' ? 'cli-prefix' : 'codex-install';
      const failure = locked(scope);
      assert.equal(failure.refusals[0].lock.stage, 'owner-check');
      assert.ok(!JSON.stringify(failure).includes(lock.token));
      if (scope === 'cli-prefix') {
        const before = f.snapshot();
        const rollback = f.refuse('rollback');
        assert.equal(rollback.exit, 1);
        assert.equal(rollback.refusals[0].reason, 'kordrun-locked');
        assert.equal(rollback.refusals[0].lock.operation, 'client-rollback');
        assert.equal(rollback.refusals[0].lock.scope, scope);
        assert.deepEqual(f.snapshot(), before);
      }
    } finally { lock.release(); }
  }
  const layout = put(f.env.KORDRUN_AUDIT_HOME, 'layout.json', '{"layout_version":99}');
  refused('incompatible-audit-layout', ...input(B));
  unlinkSync(layout);
  for (const [file, reason] of [
    [join(f.env.CODEX_HOME, 'skills/kordrun-task/SKILL.md'), 'not-managed'],
    [join(f.env.CLAUDE_CONFIG_DIR, 'skills/kordrun/README.md'), 'content-changed'],
    [join(f.pkg, 'README.md'), 'content-changed'],
    [join(f.env.KORDRUN_HOME, 'client-packages', A.tarball_sha256 + '.tgz'), 'release-store-invalid'],
  ]) {
    const bytes = readFileSync(file);
    appendFileSync(file, 'local edit');
    refused(reason, ...input(B));
    writeFileSync(file, bytes);
  }
  f.active(A, 'both');
});

test('missing retained archive must be replaced with independently verified bytes', t => {
  const f = install(t);
  f.client('apply', '--providers', 'codex', ...input(A));
  const path = join(f.env.KORDRUN_HOME, 'client-packages', A.tarball_sha256 + '.tgz');
  unlinkSync(path);
  const before = f.snapshot();
  assert.equal(f.refuse('apply', ...input(B)).refusals[0].reason, 'no-retained-tarball');
  assert.deepEqual(f.snapshot(), before);
  f.client('apply', ...input(B), ...previous(A));
  assert.equal(sha256(readFileSync(path)), A.tarball_sha256);
  f.client('rollback');
  f.active(A, 'codex');
});
