import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { main } from '../tools/cli/main.mjs';
import { dataDirId } from '../tools/workflow/collector.mjs';
import { freePort, readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, selection, result } from './client-fixtures.mjs';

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
