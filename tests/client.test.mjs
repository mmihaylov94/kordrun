import test from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { main } from '../tools/cli/main.mjs';
import { dataDirId } from '../tools/workflow/collector.mjs';
import { freePort, readJson } from './kordrun-fixtures.mjs';
import { A, B, input, install, selection, result } from './client-fixtures.mjs';

for (const providers of ['codex', 'claude', 'both']) {
  test('global client keeps ' + providers + ' through plan, apply, repeat and rollback', t => {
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
    assert.deepEqual(f.client('doctor').details.selection, chosen);
  });
}

test('both providers and a managed collector switch together using a simulated scheduler', async t => {
  const f = install(t);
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
  async function client(...args) {
    let output;
    const status = await main(['client', ...args, '--json'], {
      env: f.env, cwd: f.dir, platform: 'win32', pkgRoot: f.pkg,
      scheduler, waitMs: 250, stopWaitMs: 0, out: line => { output = line; },
      probe: async requested => { assert.equal(requested, port); return health; },
      exec: () => { throw new Error('No external collector command allowed'); },
    });
    return result({ status, stdout: output });
  }
  await client('apply', '--providers', 'both', '--collector', '--task-name', task, '--port', String(port), ...input(A));
  f.active(A, 'both', true);
  assert.deepEqual((await client('plan', ...input(B))).details.selection, selection('both', true));
  assert.deepEqual(started, [A.info.collector_version]);
  await client('apply', ...input(B));
  f.active(B, 'both', true);
  assert.equal(health.collector_version, B.info.collector_version);
  assert.deepEqual((await client('apply', ...input(B))).changed, []);
  assert.deepEqual((await client('doctor')).details.selection, selection('both', true));
  await client('rollback');
  f.active(A, 'both', true);
  assert.deepEqual(started, [A.info.collector_version, B.info.collector_version, A.info.collector_version]);
  assert.equal(tasks.size, 1);
});
