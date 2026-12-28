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
  const [refusal] = result(concurrent, false).refusals;
  assert.equal(refusal.reason, 'kordrun-locked');
  assert.equal(refusal.lock.scope, 'management-home');
  assert.equal(refusal.lock.operation, 'codex-setup');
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

// Run all fault injection in the disposable bootstrap child. Both cases use
// the real abandoned lock and leave the normal recovery path available.
function blockedRecovery(f, trusted, fault) {
  const file = join(f.env.CODEX_HOME, 'kordrun', 'install.lock');
  const owner = readJson(file);
  const script = `
    import fs from 'node:fs';
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    import { main } from ${JSON.stringify(pathToFileURL(join(trusted, 'tools/cli/main.mjs')).href)};
    const file = ${JSON.stringify(file)};
    const owner = JSON.parse(fs.readFileSync(file, 'utf8'));
    const denied = () => { throw Object.assign(new Error('private-fault ' + file), { code: 'EPERM' }); };
    const { linkSync, openSync, readFileSync } = fs;
    const kill = process.kill;
    if (${JSON.stringify(fault)} === 'denied') {
      // Model the exited owner of the enclosing locks, even if its PID has already been recycled.
      process.kill = (pid, signal) => {
        if (pid === owner.pid && signal === 0) throw Object.assign(new Error('Gone'), { code: 'ESRCH' });
        return kill(pid, signal);
      };
      fs.linkSync = (src, dest) => dest === file ? denied() : linkSync(src, dest);
      fs.openSync = (path, flags, ...rest) => path === file && flags === 'wx' ? denied() : openSync(path, flags, ...rest);
    } else {
      // Never let PID reuse send the protected owner down the own-process path.
      // Only this child's view of install.lock changes. The disk record stays intact.
      const protectedPid = Math.max(process.pid, owner.pid) + 1;
      process.kill = (pid, signal) => pid === protectedPid && signal === 0 ? denied() : kill(pid, signal);
      const { execFileSync } = cp;
      cp.execFileSync = (exe, ...args) => {
        if (exe.endsWith('powershell.exe')) return 'start-cim ' + new Date(owner.owner_start_ms + 5000).toISOString();
        if (exe === 'ps') return new Date(owner.owner_start_ms).toISOString();
        return execFileSync(exe, ...args);
      };
      fs.readFileSync = (path, ...args) => {
        if (path === file) return JSON.stringify({ ...owner, pid: protectedPid });
        if (path === '/proc/' + protectedPid + '/stat') {
          return protectedPid + ' (fixture) ' + [...Array(19).fill(0), owner.owner_start_ticks].join(' ');
        }
        return readFileSync(path, ...args);
      };
    }
    syncBuiltinESMExports();
    process.exitCode = await main(process.argv.slice(1));
  `;
  const run = spawnSync(process.execPath, ['--input-type=module', '-e', script,
    'client', 'recover', '--prefix', f.prefix, '--json'], f.options);
  const value = result(run, false);
  assert.equal(value.exit, 6);
  assert.equal(value.details.recovery, 'cli');
  assert.deepEqual(value.changed, []);
  assert.ok(value.next.some(line => line.includes('client recover')));
  const [refusal] = value.refusals;
  assert.equal(refusal.component, 'state');
  assert.equal(refusal.reason, 'kordrun-locked');
  assert.ok(!existsSync(f.pkg));
  assert.deepEqual(readJson(file), owner);
  for (const secret of ['private-fault', owner.token, owner.machine.host_hash, 'kr-client-'].filter(Boolean)) {
    assert.ok(!(run.stdout + run.stderr).includes(secret));
  }
  return refusal;
}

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
  const journal = () => [readJson(join(f.env.KORDRUN_HOME, 'client-pending.json')),
    readJson(join(f.pkg, '..', '.kordrun-pending.json'))];
  const pending = journal();
  const denial = blockedRecovery(f, trusted, 'denied');
  const denied = denial.lock;
  assert.deepEqual(journal(), pending);
  const before = f.snapshot();
  const protectedOwner = blockedRecovery(f, trusted, 'protected');
  const held = protectedOwner.lock;
  assert.deepEqual(f.snapshot(), before);
  assert.deepEqual(journal(), pending);
  for (const lock of [denied, held]) {
    assert.equal(lock?.scope, 'codex-install');
    assert.equal(lock.operation, 'client-recover');
    assert.equal(lock.publication, 1);
    assert.equal(lock.recovery_attempted, false);
  }
  assert.deepEqual([denied.stage, denied.verdict, denied.code, denied.open_attempts],
    ['exclusive-create', null, 'EPERM', process.platform === 'win32' ? 3 : 1]);
  assert.deepEqual([held.stage, held.verdict, held.reason, held.code], ['owner-check', 'live', 'owner-alive', null]);
  assert.match(denial.message, /EPERM/);
  assert.match(denial.message, /permissions/i);
  assert.match(protectedOwner.message, /wait/i);
  assert.doesNotMatch(protectedOwner.message, /EPERM|permissions/i);
  const recover = () => result(f.launch(trusted, ['client', 'recover', '--prefix', f.prefix]));
  assert.equal(recover().outcome, 'recovered');
  f.active(B, 'both');
  const recovered = f.snapshot();
  assert.deepEqual(recover().changed, []);
  assert.deepEqual(f.snapshot(), recovered);
  f.client('rollback', '--to', A.version);
  f.active(A, 'both');
});
