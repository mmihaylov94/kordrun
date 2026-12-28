import test from 'node:test';
import assert from 'node:assert/strict';
import { tempDir } from './config-fixtures.mjs';
import { syncBuiltinESMExports } from 'node:module';
import fs, { mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../tools/cli/main.mjs';
import { dataDirId } from '../tools/workflow/collector.mjs';
import { freePort, readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, selection, result } from './client-fixtures.mjs';

test('lock diagnostics discard untrusted report fields and represent missing facts explicitly', async () => {
  const { lockError, toRefusal } = await import('../tools/cli/errors.mjs');
  const secret = 'PRIVATE_FIXTURE_CODE';
  for (const data of [null, {}, { stage: secret, reason: secret, code: secret, verdict: secret,
    token: secret, identity: secret, label: secret, guidance: secret, open_attempts: -2,
    waited_ms: Number.MAX_SAFE_INTEGER, recovery_attempted: 'true', stack: secret }]) {
    const refusal = toRefusal(lockError(secret, secret, data));
    assert.equal(refusal.reason, 'kordrun-locked');
    assert.ok(!JSON.stringify(refusal).includes(secret));
    for (const field of ['scope', 'operation', 'stage', 'reason', 'code', 'verdict', 'open_attempts', 'waited_ms', 'recovery_attempted']) {
      assert.equal(refusal.lock[field], null, field);
    }
    assert.doesNotMatch(refusal.message, /is running|is held by/);
  }
});

test('guarded takeover of a dead home owner reports a conflicting claim without removing it', async t => {
  const { withHomeLock } = await import('../tools/cli/state.mjs');
  const home = tempDir(t, 'kr-claim-');
  const path = join(home, 'kordrun.lock');
  let owner;
  await withHomeLock(home, 'update', () => { owner = readJson(path); });
  const pid = process.pid + 1;
  t.mock.method(process, 'kill', (target, signal) => {
    assert.deepEqual([target, signal], [pid, 0]);
    throw Object.assign(new Error('gone'), { code: 'ESRCH' });
  });
  writeFileSync(path, JSON.stringify({ ...owner, pid, command: 'secret command' }));
  writeFileSync(path + '.takeover', 'private claim');
  await assert.rejects(withHomeLock(home, 'rollback', () => assert.fail('must refuse')), error => {
    assert.equal(error.reason, 'kordrun-locked');
    assert.equal(error.lock.stage, 'home-takeover');
    assert.equal(error.lock.blocked, true);
    assert.equal(error.lock.recovery_attempted, true);
    assert.doesNotMatch(JSON.stringify(error) + error.message, /secret command|private claim/);
    return true;
  });
  assert.equal(readJson(path).token, owner.token);
  assert.equal(readFileSync(path + '.takeover', 'utf8'), 'private claim');
});

test('home process denial protects the lock without suggesting filesystem failure', async t => {
  const { withHomeLock } = await import('../tools/cli/state.mjs');
  const home = tempDir(t, 'kr-live-');
  await withHomeLock(home, 'update', async () => {
    const path = join(home, 'kordrun.lock');
    const before = readFileSync(path);
    const probe = t.mock.method(process, 'kill', (pid, signal) => {
      assert.deepEqual([pid, signal], [process.pid, 0]);
      throw Object.assign(new Error('private probe'), { code: 'EPERM' });
    });
    await assert.rejects(withHomeLock(home, 'remove', () => assert.fail('must refuse')), error => {
      assert.equal(error.reason, 'kordrun-locked');
      assert.equal(error.lock.reason, 'process-denied');
      assert.equal(error.lock.code, null);
      assert.equal(error.lock.recovery_attempted, false);
      assert.doesNotMatch(error.message, /permissions|private probe|EPERM/);
      return true;
    });
    assert.equal(probe.mock.callCount(), 1);
    assert.deepEqual(readFileSync(path), before);
  });
});

test('Codex lock preflight sanitizes the stat error for standalone and client commands', async t => {
  const f = install(t);
  const target = join(f.env.CODEX_HOME, 'kordrun', 'install.lock');
  const stat = fs.lstatSync;
  let code;
  try {
    fs.lstatSync = (path, ...args) => {
      if (path === target) throw Object.assign(new Error('private preflight ' + target), { code });
      return stat(path, ...args);
    };
    syncBuiltinESMExports();
    for (const [args, reason, fault] of [
      [['codex', 'setup'], 'unexpected', 'EACCES'],
      [['client', 'apply', '--providers', 'codex', ...input(A)], 'client-failed', 'PRIVATE_CODE'],
    ]) {
      code = fault;
      let output;
      const exit = await main([...args, '--json'], { pkgRoot: f.pkg, env: f.env, out: line => { output = line; } });
      assert.equal(exit, 1);
      const refusal = JSON.parse(output).refusals[0];
      assert.equal(refusal.reason, reason);
      assert.doesNotMatch(output, /PRIVATE_CODE|private preflight|kr-client-/);
      const lock = refusal.lock;
      assert.equal(lock.scope, 'codex-install');
      assert.equal(lock.operation, args.slice(0, 2).join('-'));
      assert.deepEqual([lock.stage, lock.code, lock.publication, lock.open_attempts],
        ['owner-stat', fault === 'EACCES' ? fault : null, null, 0]);
    }
  } finally {
    fs.lstatSync = stat;
    syncBuiltinESMExports();
  }
});

test('management home I/O failures keep each command contract without exposing exceptions', async t => {
  const f = install(t);
  const home = f.env.KORDRUN_HOME;
  mkdirSync(home);
  const write = fs.writeFileSync;
  const secret = 'PRIVATE_FIXTURE_CODE';
  try {
    fs.writeFileSync = (path, ...args) => {
      if (path === join(home, 'kordrun.lock')) throw Object.assign(new Error('secret stack ' + home), { code: secret });
      return write(path, ...args);
    };
    syncBuiltinESMExports();
    for (const [command, action, reason] of [
      ['client', 'recover', 'client-failed'], ['codex', 'recover', 'unexpected'], ['permissions', 'remove', 'permissions-io-failed'],
    ]) {
      let output;
      const exit = await main([command, action, '--json'], {
        pkgRoot: f.pkg, env: f.env, managedRoot: join(home, 'policy'), out: line => { output = line; },
      });
      assert.equal(exit, 1);
      const refusal = JSON.parse(output).refusals[0];
      assert.equal(refusal.reason, reason);
      assert.doesNotMatch(output, /PRIVATE_FIXTURE_CODE|secret stack/);
      assert.equal(refusal.lock.scope, 'management-home');
      assert.equal(refusal.lock.operation, command + '-' + action);
      assert.equal(refusal.lock.stage, 'exclusive-create');
      assert.equal(refusal.lock.code, null);
    }
  } finally {
    fs.writeFileSync = write;
    syncBuiltinESMExports();
  }
});

for (const [providers, added] of [['codex', 'Claude'], ['claude', 'Codex'], ['both', 'collector']]) {
  test('global client keeps ' + providers + ' through plan, apply, repeat and rollback', async t => {
    t.diagnostic('Packaged A ' + A.version + ' and B ' + B.version);
    const f = install(t);
    const chosen = selection(providers);
    f.client('apply', '--providers', providers, ...input(A));
    f.active(A, providers);
    const before = f.snapshot();
    const plan = f.client('plan', ...input(B));
    assert.deepEqual(plan.details.selection, chosen);
    assert.deepEqual(plan.details.targets, {
      cli: B.release_hash, codex: chosen.codex ? B.info.plugin_source_hash : null,
      claude: chosen.claude ? B.info.plugin_source_hash : null, collector: null,
    });
    assert.equal(plan.details.remote_compatibility, 'unknown');
    assert.equal(plan.details.client_discovery, 'unknown');
    assert.deepEqual(f.snapshot(), before, 'plan must be read-only');
    f.client('apply', ...input(B));
    f.active(B, providers);
    const updated = f.snapshot();
    assert.deepEqual(f.client('apply', ...input(B)).changed, []);
    for (const action of ['status', 'doctor']) {
      const check = f.client(action);
      assert.deepEqual(check.details.selection, chosen);
      assert.equal(check.cli.release_hash, B.release_hash);
      assert.deepEqual(check.details.rollback, [A.version]);
    }
    assert.deepEqual(f.snapshot(), updated, 'repeating B and inspecting it leave rollback history intact');
    f.client('rollback', ...(providers === 'both' ? ['--to', A.version] : []));
    f.active(A, providers);
    const restored = f.client('doctor').details;
    assert.deepEqual(restored.selection, chosen);
    assert.deepEqual(restored.rollback, [B.version]);

    // Reuse the real rollback target while history still reflects the old selection.
    await t.test('missing record after independently adding ' + added, async t => {
      await independentAddition(t, f, added);
    });
  });
}

async function independentAddition(t, f, added) {
  const codex = added === 'Codex';
  const collector = added === 'collector' ? await simulatedCollector(f) : null;
  const file = codex ? join(f.env.CODEX_HOME, 'kordrun/state.json') : join(f.env.KORDRUN_HOME, 'installation.json');
  // A collector shares installation.json with Claude. Restore the plugin-only
  // record to lose just the collector entry while the Claude plugin stays valid.
  const pluginOnly = collector && readFileSync(file);
  if (collector) await collector.init();
  else if (codex) f.cli('codex', 'setup');
  else f.cli('init', '--no-collector');
  f.active(A, 'both', !!collector);
  const bytes = readFileSync(file);
  if (collector) {
    assert.equal(readJson(file).collector.install_dir, f.env.KORDRUN_COLLECTOR_HOME);
    writeFileSync(file, pluginOnly);
  } else unlinkSync(file);

  const before = f.snapshot();
  const refuse = collector?.refuse ?? f.refuse;
  for (const [action, ...flags] of [
    ['status'], ['doctor'], ['plan', ...input(B)], ['apply', ...input(B)], ['rollback', '--to', B.version],
  ]) {
    await t.test(action, async () => {
      const failure = await refuse(action, ...flags);
      const { reason, message } = failure.refusals[0];
      assert.equal(reason, 'not-managed', message);
      assert.match(message, new RegExp(added, 'i'));
      assert.ok(message.includes(codex ? 'state.json' : 'installation.json'), message);
      assert.match(message, /restore/i);
      assert.deepEqual(f.snapshot(), before);
      if (collector) assert.deepEqual(collector.started, [A.info.collector_version]);
    });
  }

  writeFileSync(file, bytes);
  const client = collector?.client ?? f.client;
  const upgraded = await client('apply', ...input(B));
  assert.deepEqual(upgraded.details.selection, selection('both', !!collector));
  assert.deepEqual(upgraded.details.rollback, [A.version]);
  f.active(B, 'both', !!collector);
  if (collector) {
    assert.deepEqual(collector.started, [A.info.collector_version, B.info.collector_version]);
    assert.equal(collector.health().collector_version, B.info.collector_version);
  }
}

async function simulatedCollector(f) {
  const port = await freePort();
  const dir = f.env.KORDRUN_COLLECTOR_HOME;
  const task = 'DayflowTest-client';
  const tasks = new Map(), started = [];
  let health = null;
  const scheduler = {
    query(name) {
      assert.match(name, /^DayflowTest-client-[ab]$/);
      return tasks.get(name) ?? { exists: false };
    },
    create(name) {
      assert.match(name, /^DayflowTest-client-[ab]$/);
      tasks.set(name, { exists: true, enabled: false, actionCommand: dir });
    },
    enable(name) { tasks.get(name).enabled = true; },
    disable(name) { tasks.get(name).enabled = false; health = null; },
    remove(name) { tasks.delete(name); },
    run(name) {
      assert.ok(tasks.get(name).enabled);
      const config = readJson(join(dir, 'install.json'));
      assert.equal(config.task_name, name);
      assert.equal(config.port, port);
      assert.equal(config.data_dir, f.env.KORDRUN_AUDIT_HOME);
      started.push(config.version);
      health = {
        service: 'kordrun-agent-audit', collector_version: config.version, port,
        data_dir_id: dataDirId(config.data_dir), instance_id: 'fixture-' + started.length,
        started_at: new Date().toISOString(),
      };
    },
  };
  async function run(ok, ...args) {
    let output;
    const status = await main([...args, '--json'], {
      env: f.env, cwd: f.dir, platform: 'win32', pkgRoot: f.pkg,
      scheduler, waitMs: 250, stopWaitMs: 0, out: line => { output = line; },
      probe: async requested => { assert.equal(requested, port); return health; },
      exec: () => { throw new Error('No external collector command allowed'); },
    });
    return result({ status, stdout: output }, ok);
  }
  const flags = ['--task-name', task, '--port', String(port)];
  return {
    tasks, started, flags, health: () => health,
    init: () => run(true, 'init', ...flags),
    client: (...args) => run(true, 'client', ...args),
    refuse: (...args) => run(false, 'client', ...args),
  };
}

test('both providers and a managed collector switch together using a simulated scheduler', async t => {
  const f = install(t);
  const { client, started, tasks, flags, health } = await simulatedCollector(f);
  await client('apply', '--providers', 'both', '--collector', ...flags, ...input(A));
  f.active(A, 'both', true);
  assert.deepEqual((await client('plan', ...input(B))).details.selection, selection('both', true));
  assert.deepEqual(started, [A.info.collector_version]);
  await client('apply', ...input(B));
  f.active(B, 'both', true);
  assert.equal(health().collector_version, B.info.collector_version);
  assert.deepEqual((await client('apply', ...input(B))).changed, []);
  assert.deepEqual((await client('doctor')).details.selection, selection('both', true));
  await client('rollback');
  f.active(A, 'both', true);
  assert.deepEqual(started, [A.info.collector_version, B.info.collector_version, A.info.collector_version]);
  assert.equal(tasks.size, 1);
});
