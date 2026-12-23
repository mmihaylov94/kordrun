import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { main } from '../tools/cli/main.mjs';
import { packageRoot, readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, result } from './client-fixtures.mjs';

test('a Claude-only switch excludes Codex setup through cleanup and survives a cleanup failure', async t => {
  const f = install(t);
  f.client('apply', '--providers', 'claude', ...input(A));
  let output, concurrent, pending;
  const status = await main(['client', 'apply', ...input(B), '--json'], {
    env: f.env, cwd: f.dir, pkgRoot: f.pkg, out: line => { output = line; },
    checkpoint(step) {
      if (step !== 'client-cleanup') return;
      pending = [join(f.env.KORDRUN_HOME, 'client-pending.json'), join(f.pkg, '..', '.kordrun-pending.json')].filter(existsSync);
      concurrent = f.launch(f.pkg, ['codex', 'setup']);
      throw new Error('injected cleanup failure');
    },
  });
  const applied = result({ status, stdout: output });
  assert.deepEqual(pending, [], 'both journals must be cleared before cleanup');
  assert.equal(result(concurrent, false).refusals[0].reason, 'kordrun-locked');
  assert.ok(applied.warnings.some(item => item.reason === 'client-cleanup'));
  assert.equal(applied.details.recovery, null);
  f.active(B, 'claude');
  const before = f.snapshot();
  assert.deepEqual(f.client('recover').changed, []);
  assert.deepEqual(f.snapshot(), before);
  f.cli('codex', 'setup');
  f.active(B, 'both');
});

test('a failed Codex move after Claude switches blocks independent writes until recovery', async t => {
  const f = install(t);
  f.client('apply', '--providers', 'both', ...input(A));
  let output, interrupted = false;
  const status = await main(['client', 'apply', ...input(B), '--json'], {
    env: f.env, cwd: f.dir, pkgRoot: f.pkg, out: line => { output = line; },
    checkpoint(step) {
      if (step === 'codex-skill-moved') {
        interrupted = true;
        throw new Error('injected move failure');
      }
    },
  });
  assert.ok(interrupted, output);
  const failure = result({ status, stdout: output }, false);
  assert.equal(failure.details.recovery, 'providers');
  assert.equal(readJson(join(f.env.KORDRUN_HOME, 'installation.json')).current, B.version);
  assert.equal(f.cli('version').cli.version, A.version);
  const pending = f.snapshot();
  for (const args of [['codex', 'recover'], ['remove'], ['client', 'rollback']]) {
    const blocked = result(f.launch(f.pkg, args), false);
    assert.equal(blocked.refusals[0].reason, 'pending-recovery');
  }
  assert.deepEqual(f.snapshot(), pending);
  assert.equal(f.client('recover').outcome, 'recovered');
  f.active(B, 'both');
  f.client('rollback');
  f.active(A, 'both');
});

test('a hard exit while the npm command is parked permits idempotent recovery from a separate CLI', async t => {
  const f = install(t);
  f.client('apply', '--providers', 'both', ...input(A));
  const trusted = await packageRoot('base');
  const module = pathToFileURL(join(f.pkg, 'tools/cli/main.mjs')).href;
  const script = `
    import { main } from ${JSON.stringify(module)};
    process.exitCode = await main(process.argv.slice(1), {
      checkpoint(step) { if (step === 'client-cli-parked') process.exit(89); }
    });
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script, 'client', 'apply', ...input(B), '--json'], f.options);
  assert.ifError(run.error);
  assert.equal(run.status, 89, run.stderr + run.stdout);
  assert.ok(!existsSync(f.pkg));
  const recover = () => result(f.launch(trusted, ['client', 'recover', '--prefix', f.prefix]));
  assert.equal(recover().outcome, 'recovered');
  f.active(B, 'both');
  const recovered = f.snapshot();
  assert.deepEqual(recover().changed, []);
  assert.deepEqual(f.snapshot(), recovered);
  f.client('rollback', '--to', A.version);
  f.active(A, 'both');
});
