// Step 7 repair round 1 (D021/D022): regression tests for a stall of the CLI process while it waits for a collector.
//
// The bug: waitHealthy decided on wall-clock time only. When the process stalled (a synchronous build of the test process, a slow disk)
// while a health probe was in flight, the probe timed out, the deadline had passed when the event loop resumed, and the wait reported
// "not healthy" without asking again. The switch then restored the previous collector, and the restore sent an authenticated
// /control/stop to the healthy new collector. The wait now makes one last probe after the deadline, and status retries a missed probe once.
//
// These tests block the process on purpose (Atomics.wait), so they live in their own file and run one at a time: nothing else in the
// process may be waiting for a collector meanwhile. Everything runs in an isolated world (temporary directories, a DayflowTest-* task name,
// a free port, the file-backed fake scheduler); the real collector supervisor of the packed release runs on that port.
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { CLI_EXIT, buildRelease, createWorld, importProduct, packageRoot, readJson, runCli, tarballEntries, waitFor } from './kordrun-fixtures.mjs';

// Builds happen before any test starts, never while a CLI operation is in flight.
buildRelease('base');
buildRelease('t2');

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const collectorVersionOf = async name => JSON.parse((await tarballEntries(name)).get('kordrun-release.json').toString('utf8')).collector.version;
const collectorLog = world => { try { return readFileSync(join(world.dataDir, 'collector', 'collector.log'), 'utf8'); } catch { return ''; } };
const stopRequests = world => collectorLog(world).split('\n').filter(line => line.includes('stop requested')).length;

async function installed(t) {
  const world = await createWorld(t);
  const first = await runCli(world, await packageRoot('base'), world.initArgs());
  assert.equal(first.code, CLI_EXIT.OK, first.text);
  const health = await waitFor(() => world.health(), { what: 'the first collector' });
  return { world, health };
}

test('a stall of the CLI process during the health wait after an upgrade does not stop the healthy new collector', { timeout: 300000 }, async t => {
  const { world, health: before } = await installed(t);
  const { probeHealth } = await importProduct('tools/workflow/collector.mjs');
  const runs = () => world.calls().filter(call => call.op === 'run').length;
  world.clearCalls();
  let stalls = 0, probes = 0;
  // The first probe after the scheduler started the new task is in flight while the process is blocked for longer than --wait-seconds.
  const probe = async (port, options) => {
    probes += 1;
    if (stalls === 0 && runs() >= 1) {
      stalls += 1;
      const pending = probeHealth(port, options);
      sleepSync(7000);
      return pending;
    }
    return probeHealth(port, options);
  };
  const run = await runCli(world, await packageRoot('t2'), ['update', '--home', world.home, '--wait-seconds', '5'], { deps: { probe } });
  assert.equal(stalls, 1, 'the stall was injected exactly once');
  assert.ok(probes > 1);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.outcome, 'upgraded');
  assert.equal(run.result.components.collector.state, 'upgraded');
  assert.equal(run.result.components.collector.healthy, true);
  assert.equal(world.stateFile().pending ?? null, null);
  // The new instance still runs: it was not stopped by a restore.
  const after = await waitFor(() => world.health(), { what: 'the new collector' });
  assert.equal(after.collector_version, await collectorVersionOf('t2'));
  assert.notEqual(after.collector_version, before.collector_version);
  assert.notEqual(after.instance_id, before.instance_id);
  assert.equal(after.instance_id, run.result.components.collector.instance_id, 'the instance the update reported is the one that runs');
  assert.equal(world.installJson().version, after.collector_version);
  assert.equal(existsSync(join(world.installDir, 'install.previous.json')), false, 'no switch marker');
  // Only the planned stop of the old instance: one stop request in the log, and no tree kill through the exec stub.
  assert.equal(stopRequests(world), 1, 'only the old instance was asked to stop:\n' + collectorLog(world));
  assert.deepEqual(world.exec.calls.filter(call => /^taskkill/.test(call[0])), []);
  assert.equal(world.taskNames().length, 1);
});

test('status retries a single missed probe: a running collector is not reported as stopped', { timeout: 300000 }, async t => {
  const { world, health } = await installed(t);
  const { probeHealth } = await importProduct('tools/workflow/collector.mjs');
  const pkg = await packageRoot('base');
  let misses = 0, probes = 0;
  const probe = async (port, options) => {
    probes += 1;
    if (misses === 0) { misses += 1; return null; } // one missed probe, as after a stall
    return probeHealth(port, options);
  };
  const run = await runCli(world, pkg, ['status', '--home', world.home], { deps: { probe } });
  assert.equal(misses, 1);
  assert.ok(probes >= 2, 'the probe was repeated: ' + probes);
  assert.equal(run.code, CLI_EXIT.OK, run.text);
  assert.equal(run.result.components.collector.healthy, true);
  assert.notEqual(run.result.components.collector.state, 'stopped');
  assert.equal(run.result.components.collector.instance_id, health.instance_id);
  assert.equal(readJson(join(world.home, 'installation.json')).pending ?? null, null);
});

test('status still reports a collector as stopped when every probe misses (the retry does not hide a stopped collector)', { timeout: 300000 }, async t => {
  const { world } = await installed(t);
  const pkg = await packageRoot('base');
  let probes = 0;
  const run = await runCli(world, pkg, ['status', '--home', world.home], { deps: { probe: async () => { probes += 1; return null; } } });
  assert.ok(probes >= 2, 'a missed probe is repeated before the verdict: ' + probes);
  assert.equal(run.code, CLI_EXIT.UNHEALTHY, run.text);
  assert.equal(run.result.components.collector.state, 'stopped');
  assert.equal(run.result.components.collector.healthy, false);
});
