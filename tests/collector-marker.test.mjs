// Step 7 repair round 2 (decision 007 n1, D029): a switch marker path that is not a regular file is refused BEFORE any change, with exit code 1
// and outcome 'refused' (reason marker-not-file), when the collector module is called directly. The CLI side is covered in
// kordrun-repair.test.mjs. Everything runs in temporary directories with a scheduler that fails every change.
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { REPO, createDenyScheduler, freePort, importProduct, readCalls, snapshotTree, workspace } from './kordrun-fixtures.mjs';

const MARKER = 'install.previous.json';

async function setup() {
  const dir = mkdtempSync(join(workspace(), 'marker-')); // the workspace of this process is removed at exit
  const installDir = join(dir, 'install'), dataDir = join(dir, 'data'), stateDir = join(dir, 'state');
  mkdirSync(join(installDir, MARKER), { recursive: true }); // a FOLDER in the marker's place
  return { dir, installDir, dataDir, scheduler: createDenyScheduler({ dir: stateDir }), stateDir };
}

test('restoreInterruptedSwitch refuses a marker folder with code 1, outcome refused and reason marker-not-file, and changes nothing', async t => {
  const { restoreInterruptedSwitch } = await importProduct('tools/workflow/collector.mjs');
  const { installDir, scheduler, stateDir } = await setup();
  const before = snapshotTree(installDir);
  const result = await restoreInterruptedSwitch(installDir, { scheduler, platform: 'win32', warn: () => {}, probe: async () => null, exec: () => { throw new Error('no process may be touched'); } });
  assert.equal(result.code, 1);
  assert.equal(result.outcome, 'refused');
  assert.equal(result.reason, 'marker-not-file');
  assert.equal(typeof result.message, 'string');
  assert.ok(result.message.length > 0);
  assert.deepEqual(snapshotTree(installDir), before);
  assert.equal(existsSync(join(installDir, MARKER)), true, 'the folder is untouched');
  assert.deepEqual(readCalls(stateDir).filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change');
});

test('installCollector refuses a marker folder with code 1 before any change (no stop, no task, no app swap)', async t => {
  const { installCollector } = await importProduct('tools/workflow/collector.mjs');
  const { installDir, dataDir, scheduler, stateDir } = await setup();
  const before = snapshotTree(installDir);
  const run = await installCollector({
    installDir, dataDir, port: await freePort(), settingsPath: null, candidates: ['DayflowTest-marker'], legacyCandidates: [], managed: false, requireService: false,
  }, {
    scheduler, platform: 'win32', sourceDir: join(REPO, 'tools', 'workflow'), warn: () => {}, out: () => {}, probe: async () => null,
    exec: () => { throw new Error('no process may be touched'); }, env: { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: dataDir }, waitMs: 1000,
  });
  assert.equal(run.code, 1);
  assert.equal(run.outcome, 'refused');
  assert.equal(run.reason, 'marker-not-file');
  assert.deepEqual(snapshotTree(installDir), before);
  assert.deepEqual(readdirSync(installDir), [MARKER], 'nothing was staged or swapped');
  assert.deepEqual(readCalls(stateDir).filter(call => !['query', 'list'].includes(call.op)), [], 'no scheduler change');
});
