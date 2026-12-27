#!/usr/bin/env node
// Static Windows CI shards for the Kordrun test list (follow-up F001 F7).
//
// The hosted Windows job ran every test file in one `npm run check` (about 18 minutes; Linux about 5). The Windows
// tests now run as parallel shard jobs with this fixed, balanced assignment, and a final job named
// "Workflow tooling checks (Windows)" passes only when every shard succeeded and their result files cover package.json's
// test list exactly once. Locally, `npm test` runs the whole list together. `npm run check` runs structural
// files first and starts the rest only if they pass.
//
// Commands (exit 0 on success, 1 on a failed check or failed tests, 2 on invalid usage):
//   node scripts/test-shards.mjs check                          package.json's list and the assignment agree exactly
//   npm run check                                              validate and run the complete list via run-ordered
//   npm run check:local                                        validate and run the Windows pre-commit selection
//   node scripts/test-shards.mjs list <shard>                   the files of one shard, one per line
//   npm run test:shard -- <shard> --result <file>               validate (when assigned) and run the shard's files with
//                                                               node --test, then write the shard result file (npm is
//                                                               required: tests/package.test.mjs needs npm_execpath)
//   node scripts/test-shards.mjs mark-packaging --result <file> --bundle <hash>  record that this shard's packaging steps succeeded
//   node scripts/test-shards.mjs aggregate --dir <dir> --bundle <hash>           verify the downloaded result files of every shard
//
// Weights are the measured Windows per-file sums of top-level test durations in seconds from hosted run 48299003164
// (head 16fdc9a; docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping/follow-ups/F001/evidence/
// 001-ci-baseline-timings.md). Two are estimates: tests/kordrun-repair.test.mjs (no matched titles in that log) and
// tests/verify-run-race.test.mjs (new); the six routing test files of task 2026-12-09-project-skills-agents-testing are estimates too (never run on CI yet). The weights of tests/audit-sync.test.mjs, tests/owner-lock.test.mjs
// and tests/sync-launcher.test.mjs (task 2026-12-16-sync-resilience) are local Windows measurements scaled by 0.68, the ratio
// of the same main tests on hosted shard 1 of PR #25, pending a hosted measurement. Tests inside one file run sequentially, so a shard's wall time is at least its
// longest file; node --test runs about three files at a time on a 4-vCPU runner, so it is also about sum / 3.
import { spawnSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, existsSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const RESULT_KIND = 'kordrun-test-shard-result';
const TEST_FILE = /^(?:tests|tools\/workflow)\/[A-Za-z0-9._-]+\.test\.mjs$/;

// Real-PostgreSQL files: they need `npm ci --prefix service` and PostgreSQL binaries, which the Windows workflow installs
// and locates on shards 2-4 only. `check` fails when one of them is assigned to shard 1.
export const SERVICE_FILES = Object.freeze(new Set(['tests/audit-schema.test.mjs', 'tests/audit-service.test.mjs',
  'tests/audit-e2e-feature.test.mjs', 'tests/audit-e2e-bug.test.mjs', 'tests/audit-search.test.mjs', 'tests/dashboard.test.mjs',
  'tests/release-bundle.test.mjs']));

// [file, weight in seconds]; `estimated` marks a weight that was not measured.
export const SHARDS = Object.freeze([
  { id: 1, validate: false, packaging: false, files: [
    ['tests/client-recovery.test.mjs', 260, 'estimated'],
    ['tests/package.test.mjs', 11.5], ['tests/plugin.test.mjs', 28.5], ['tests/config-runtime.test.mjs', 376.8],
    ['tests/delivery-context.test.mjs', 59.4], ['tests/legacy-capture.test.mjs', 23.1], ['tests/plugin-replace.test.mjs', 4.8],
    ['tests/collector-version.test.mjs', 2.4], ['tests/collector-upgrade.test.mjs', 32.2], ['tests/kordrun-repair.test.mjs', 120, 'estimated'],
    ['tests/kordrun-stall.test.mjs', 12.3], ['tests/progress-classifier.test.mjs', 0.1], ['tests/progress-runtime.test.mjs', 57.2],
    ['tests/route-record.test.mjs', 48.8], ['tests/routing-skills.test.mjs', 79.6], ['tests/routing-agents.test.mjs', 155.2],
    ['tests/audit-sync.test.mjs', 476, 'estimated'], ['tests/audit-config.test.mjs', 5, 'estimated'],
    ['tests/audit-invariants.test.mjs', 20, 'estimated'], ['tests/audit-service-unit.test.mjs', 5, 'estimated'], ['tests/audit-review.test.mjs', 3, 'estimated'],
    ['tests/audit-search-unit.test.mjs', 10, 'estimated'], ['tests/repair-rounds.test.mjs', 30, 'estimated'], ['tests/review-coverage.test.mjs', 20, 'estimated'],
    ['tests/check-order.test.mjs', 5, 'estimated'], ['tests/monitor.test.mjs', 3, 'estimated'],
  ] },
  { id: 2, validate: false, packaging: false, files: [
    ['tests/client-adoption.test.mjs', 205, 'estimated'],
    ['tools/workflow/agent-audit.test.mjs', 5.4], ['tools/workflow/collector.test.mjs', 108.5], ['tests/outcome-record.test.mjs', 1.1],
    ['tests/config-json.test.mjs', 0], ['tests/config-loader.test.mjs', 10], ['tests/config-contract.test.mjs', 0.2],
    ['tests/command-render.test.mjs', 0], ['tests/shell-probe.test.mjs', 0], ['tests/legacy-cli.test.mjs', 51.7],
    ['tests/override-runtime.test.mjs', 318.9], ['tests/dayflow-live.test.mjs', 0], ['tests/kordrun-cli.test.mjs', 56.8],
    ['tests/kordrun-collector-ownership.test.mjs', 22.5], ['tests/permissions-settings.test.mjs', 14.3], ['tests/config-v2.test.mjs', 0.5],
    ['tests/device-scope.test.mjs', 28.3], ['tests/verify-run-race.test.mjs', 30, 'estimated'], ['tests/bookkeeping-replay.test.mjs', 128.8],
    ['tests/config-specialists.test.mjs', 0.5], ['tests/test-writer-routing.test.mjs', 53.7],
    ['tests/audit-e2e-feature.test.mjs', 420, 'estimated'], ['tests/verify-focused.test.mjs', 60, 'estimated'],
    ['tests/resource-lock-race.test.mjs', 20, 'estimated'], ['tests/owner-lock.test.mjs', 4, 'estimated'],
    ['tests/verify-diagnostics.test.mjs', 150, 'estimated'], ['tests/audit-search.test.mjs', 300, 'estimated'],
  ] },
  { id: 3, validate: false, packaging: false, files: [
    ['tests/client-guards.test.mjs', 220, 'estimated'],
    ['tools/workflow/workflow.test.mjs', 54], ['tests/ci-readiness.test.mjs', 141.8], ['tests/profile-record.test.mjs', 278.1],
    ['tests/validator-profiles.test.mjs', 1.9], ['tests/ci-inventory.test.mjs', 26.6], ['tests/machine-local.test.mjs', 21.5],
    ['tests/dayflow-equality.test.mjs', 0.5], ['tests/historical-resume.test.mjs', 9.4], ['tests/plugin-install.test.mjs', 11.6],
    ['tests/kordrun-recovery.test.mjs', 28.9], ['tests/kordrun-permissions.test.mjs', 57.9], ['tests/verification-dayflow-shape.test.mjs', 34.5],
    ['tests/ci-wait.test.mjs', 110.5], ['tests/routing-record.test.mjs', 229.6],
    ['tests/audit-service.test.mjs', 240, 'estimated'], ['tests/audit-schema.test.mjs', 90, 'estimated'], ['tests/dashboard.test.mjs', 20, 'estimated'],
    ['tests/verify-coordination-race.test.mjs', 150, 'estimated'], ['tests/verify-coordination-sync.test.mjs', 60, 'estimated'],
    ['tests/sync-launcher.test.mjs', 3.4, 'estimated'],
  ] },
  // The lightest critical path (longest file 210.5 s): it also runs the validator and the packaging steps.
  { id: 4, validate: true, packaging: true, files: [
    ['tests/codex-profile.test.mjs', 1, 'estimated'], ['tests/codex-install.test.mjs', 10, 'estimated'],
    ['tests/client.test.mjs', 335, 'estimated'],
    ['tests/codex-runtime.test.mjs', 60, 'estimated'], ['tests/release-bundle.test.mjs', 90, 'estimated'],
    ['tests/release-automation.test.mjs', 15, 'estimated'],
    ['tests/verification.test.mjs', 56], ['tests/dispatch-profile.test.mjs', 149.5], ['tests/profile-report.test.mjs', 126.5],
    ['tests/rename-compat.test.mjs', 20.8], ['tests/release.test.mjs', 24.8], ['tests/tar-reader.test.mjs', 4.1],
    ['tests/compat.test.mjs', 0.1], ['tests/collector-marker.test.mjs', 0.1], ['tests/kordrun-plugin-only.test.mjs', 11.3],
    ['tests/kordrun-guard.test.mjs', 28.8], ['tests/permission-profile.test.mjs', 1.7], ['tests/verification-route.test.mjs', 98.1],
    ['tests/batch-record.test.mjs', 44.7], ['tests/verify-run.test.mjs', 210.5], ['tests/routing-replay.test.mjs', 58.6],
    ['tests/audit-e2e-bug.test.mjs', 300, 'estimated'], ['tests/verify-coordination.test.mjs', 120, 'estimated'], ['tests/probe-stall.test.mjs', 60, 'estimated'],
    ['tests/audit-optout.test.mjs', 90, 'estimated'],
  ] },
].map(shard => Object.freeze({ ...shard, files: Object.freeze(shard.files.map(item => Object.freeze(item))) })));

const fail = message => Object.assign(new Error(message), { exitCode: 1 });
const usage = message => Object.assign(new Error(message), { exitCode: 2 });
const shardFiles = shard => shard.files.map(([file]) => file);

/** The test files of package.json's `test` script, which must be exactly `node --test <files>`. */
export function packageTestFiles(root = ROOT) {
  const script = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).scripts?.test;
  if (typeof script !== 'string') throw fail('package.json has no test script.');
  const tokens = script.trim().split(/\s+/);
  if (tokens[0] !== 'node' || tokens[1] !== '--test' || tokens.length < 3) throw fail('package.json\'s test script must be exactly "node --test <test files>".');
  const files = tokens.slice(2);
  const bad = files.filter(file => !TEST_FILE.test(file));
  if (bad.length) throw fail('package.json\'s test script names something other than a test file: ' + bad.join(', '));
  return files;
}

/** Problems between package.json's list and the shard assignment (empty when they agree exactly). */
export function assignmentProblems(root = ROOT, listed = packageTestFiles(root)) {
  const problems = [];
  const counts = new Map();
  for (const shard of SHARDS) for (const file of shardFiles(shard)) counts.set(file, (counts.get(file) ?? 0) + 1);
  const seen = new Set();
  for (const file of listed) {
    if (seen.has(file)) problems.push('package.json lists ' + file + ' twice');
    seen.add(file);
    if (!counts.has(file)) problems.push(file + ' is in package.json but in no shard; add it to scripts/test-shards.mjs');
    if (!existsSync(join(root, file))) problems.push(file + ' is listed but does not exist');
  }
  for (const [file, count] of counts) {
    if (count > 1) problems.push(file + ' is assigned to ' + count + ' shards');
    if (!seen.has(file)) problems.push(file + ' is in a shard but not in package.json\'s test list');
  }
  for (const file of shardFiles(SHARDS[0])) if (SERVICE_FILES.has(file)) problems.push(file + ' needs PostgreSQL and the service dependencies, which shard 1 does not install; assign it to shard 2-4');
  if (SHARDS.filter(shard => shard.validate).length !== 1) problems.push('exactly one shard must run the validator');
  if (SHARDS.filter(shard => shard.packaging).length !== 1) problems.push('exactly one shard must run the packaging steps');
  SHARDS.forEach((shard, index) => { if (shard.id !== index + 1) problems.push('shard IDs must be 1..' + SHARDS.length + ' in order'); });
  return problems;
}

// The required Windows pre-commit selection. The complete lists for CI, releases
// and npm run check are independent of this subset. A rename must not silently
// remove a required local file.
const LOCAL_FILES = Object.freeze([
  'tests/audit-config.test.mjs',
  'tests/audit-invariants.test.mjs',
  'tests/audit-search-unit.test.mjs',
  'tests/audit-service-unit.test.mjs',
  'tests/check-order.test.mjs',
  'tests/command-render.test.mjs',
  'tests/config-contract.test.mjs',
  'tests/config-json.test.mjs',
  'tests/config-loader.test.mjs',
  'tests/config-specialists.test.mjs',
  'tests/config-v2.test.mjs',
  'tests/owner-lock.test.mjs',
  'tests/permission-profile.test.mjs',
  'tests/progress-classifier.test.mjs',
  'tests/validator-profiles.test.mjs',
]);

export function localTestFiles(files, root = ROOT) {
  const required = new Set(LOCAL_FILES);
  for (const file of required) {
    if (!files.includes(file)) throw fail('Missing required local test in the full inventory: ' + file);
  }
  return files.filter(file => required.has(file) || structuralFile(root, file));
}

function structuralFile(root, file) {
  return /^\/\/ @structural(?:\r?\n|$)/.test(readFileSync(join(root, file), 'utf8'));
}

// All groups share a plan, so a stopped run still names files that never started.
// Diagnostics are optional. Never retry a group or change its result to recover them.
function progressOptions(root, files) {
  try {
    const preload = new URL('./test-progress.mjs', import.meta.url);
    if (!lstatSync(preload).isFile() || !files.every(file => TEST_FILE.test(file))) return [];
    const dist = join(root, 'dist');
    mkdirSync(dist, { recursive: true });
    if (!lstatSync(dist).isDirectory()) return []; // Reject links and junctions.
    const dir = mkdtempSync(join(dist, 'check-'));
    writeFileSync(join(dir, 'plan.json'), JSON.stringify({ files }) + '\n', { flag: 'wx' });
    preload.searchParams.set('dir', basename(dir));
    console.error('Test progress: dist/' + basename(dir));
    return ['--import', preload.href];
  } catch {
    console.error('Test progress unavailable. Continuing without timing records.');
    return [];
  }
}

/** Run one validated package list. A marker changes ordering only, never membership. */
export function runOrdered(files, root = ROOT, env = process.env, platform = process.platform, { local = false } = {}) {
  if (!files.length || new Set(files).size !== files.length) throw fail('Expected a nonempty list of distinct test files.');
  // Node can report success without starting any files when invoked from another test worker.
  if (env.NODE_TEST_CONTEXT !== undefined) throw fail('Cannot run the full check inside a Node test worker.');
  const options = ['--test'];
  const run = group => {
    const child = spawnSync(process.execPath, [...options, ...group], { cwd: root, env, stdio: 'inherit' });
    if (child.error) console.error(child.error.message);
    if (child.signal) console.error('Test runner terminated by ' + child.signal);
    return child.error || child.signal ? 1 : (child.status ?? 1);
  };
  // Two processes could overwrite one reporter destination or change the semantics of other inherited options.
  if (env.NODE_OPTIONS) {
    console.log('NODE_OPTIONS set. Running all test files together.');
    return run(files);
  }
  const structural = [], isolated = [], remaining = [];
  for (const file of files) {
    if (structuralFile(root, file)) structural.push(file);
    // The injected worker's job deadline includes starting a replacement worker.
    // In the Windows selection, keep that suite clear of competing subprocesses.
    else if (local && platform === 'win32' && file === 'tests/audit-search-unit.test.mjs') isolated.push(file);
    else remaining.push(file);
  }
  if (platform === 'win32') {
    // Each concurrent file can itself spawn Git, Node and shell processes.
    const concurrency = Math.max(1, Math.min(3, availableParallelism() - 1));
    options.push('--test-concurrency=' + concurrency, ...progressOptions(root, files));
  }
  if (structural.length) {
    console.log('Structural tests: ' + structural.join(', '));
    const status = run(structural);
    if (status !== 0) {
      const unrun = [...isolated, ...remaining];
      if (unrun.length) console.error('Structural tests failed. Not run (' + unrun.length + ' files): ' + unrun.join(', '));
      return status;
    }
  }
  if (isolated.length) {
    console.log('Isolated local suite: ' + isolated.join(', '));
    const status = run(isolated);
    if (status !== 0) {
      if (remaining.length) console.error('Isolated suite failed. Not run (' + remaining.length + ' files): ' + remaining.join(', '));
      return status;
    }
  }
  return remaining.length ? run(remaining) : 0;
}

/** Expected shard sums and lower-bound wall times (seconds) from the recorded weights. */
export function expectedTimes() {
  return SHARDS.map(shard => {
    const sum = shard.files.reduce((total, [, weight]) => total + weight, 0);
    const longest = shard.files.reduce((best, item) => (item[1] > best[1] ? item : best));
    return { shard: shard.id, files: shard.files.length, sum_s: Math.round(sum * 10) / 10, longest_file: longest[0], longest_s: longest[1],
      estimated_wall_s: Math.round(Math.max(longest[1], sum / 3)), estimated: shard.files.filter(item => item[2]).map(([file]) => file) };
  });
}

function shardById(value) {
  const shard = SHARDS.find(item => String(item.id) === String(value));
  if (!shard) throw usage('Unknown shard ' + JSON.stringify(value) + '; use 1..' + SHARDS.length + '.');
  return shard;
}
function option(args, name) {
  const index = args.indexOf(name);
  if (index < 0 || !args[index + 1] || args[index + 1].startsWith('--')) throw usage(name + ' <path> is required.');
  return args[index + 1];
}
const validHash = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const readJson = path => JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, ''));
const writeJson = (path, value) => writeFileSync(path, JSON.stringify(value, null, 2) + '\n', 'utf8');

/** TAP trailer counts (`# tests N`, `# pass N`, ...) written by node --test's tap reporter. */
export function tapCounts(text) {
  const counts = {};
  for (const key of ['tests', 'suites', 'pass', 'fail', 'cancelled', 'skipped', 'todo']) {
    const matches = [...String(text).matchAll(new RegExp('^# ' + key + ' (\\d+)$', 'gm'))];
    counts[key] = matches.length ? Number(matches.at(-1)[1]) : null;
  }
  return counts;
}

function sourceOption(args) {
  if (!args.includes('--source')) return undefined;
  const source = option(args, '--source');
  if (!/^[a-f0-9]{40}:[1-9][0-9]*$/.test(source)) throw usage('Expected --source SHA:RUN_ID.');
  return source;
}

function runShard(shard, resultPath, source) {
  const result = { schema_version: 1, kind: RESULT_KIND, shard: shard.id, shards: SHARDS.length, files: shardFiles(shard),
    validate: shard.validate ? 'failed' : 'not-assigned', tests: null, exit_code: null, packaging: shard.packaging ? 'pending' : 'not-assigned',
    platform: process.platform, node: process.version, source };
  writeJson(resultPath, result);
  if (shard.validate) {
    const validated = spawnSync(process.execPath, [join(ROOT, 'tools', 'workflow', 'validate.mjs')], { cwd: ROOT, stdio: 'inherit' });
    result.validate = validated.status === 0 ? 'passed' : 'failed';
  }
  const scratch = mkdtempSync(join(tmpdir(), 'kordrun-shard-'));
  const tap = join(scratch, 'shard.tap');
  try {
    const ran = spawnSync(process.execPath, ['--test', '--test-reporter=spec', '--test-reporter-destination=stdout',
      '--test-reporter=tap', '--test-reporter-destination=' + tap, ...result.files], { cwd: ROOT, stdio: 'inherit' });
    result.exit_code = ran.status ?? (ran.signal ? 128 : 1);
    result.tests = tapCounts(existsSync(tap) ? readFileSync(tap, 'utf8') : '');
  } finally { rmSync(scratch, { recursive: true, force: true }); }
  writeJson(resultPath, result);
  console.log('Shard ' + shard.id + ' of ' + SHARDS.length + ': ' + JSON.stringify({ validate: result.validate, exit_code: result.exit_code, tests: result.tests }));
  if (result.validate === 'failed') return 1;
  return result.exit_code === 0 ? 0 : 1;
}

function resultFiles(dir) {
  const out = [];
  const walk = (folder, depth) => {
    for (const name of readdirSync(folder)) {
      const path = join(folder, name), stat = statSync(path);
      if (stat.isDirectory() && depth < 2) walk(path, depth + 1);
      else if (stat.isFile() && name.endsWith('.json')) out.push(path);
    }
  };
  walk(dir, 0);
  return out.sort();
}

/** Problems with the downloaded shard results (empty when every shard passed and coverage is exact). */
export function aggregateProblems(dir, root = ROOT, linuxBundle, source) {
  const problems = [...assignmentProblems(root)];
  const listed = packageTestFiles(root);
  const byShard = new Map();
  for (const path of resultFiles(dir)) {
    let value;
    try { value = readJson(path); } catch { problems.push('unreadable result file ' + path); continue; }
    if (value?.kind !== RESULT_KIND || value.schema_version !== 1) { problems.push('not a shard result: ' + path); continue; }
    if (byShard.has(value.shard)) problems.push('shard ' + value.shard + ' reported more than once');
    byShard.set(value.shard, value);
  }
  const covered = [];
  for (const shard of SHARDS) {
    const result = byShard.get(shard.id);
    const label = 'shard ' + shard.id + ' of ' + SHARDS.length;
    if (!result) { problems.push(label + ': no result (failed, cancelled, skipped or missing)'); continue; }
    if (source !== undefined && result.source !== source) problems.push(label + ': missing or stale source revision or run');
    if (result.shards !== SHARDS.length) problems.push(label + ': ran with a different shard count (' + result.shards + ')');
    if (result.platform !== 'win32') problems.push(label + ': ran on ' + result.platform + ', not Windows');
    const expected = shardFiles(shard);
    if (!Array.isArray(result.files) || JSON.stringify([...result.files].sort()) !== JSON.stringify([...expected].sort())) problems.push(label + ': its file list differs from the assignment');
    if (Array.isArray(result.files)) covered.push(...result.files);
    if (result.exit_code !== 0) problems.push(label + ': node --test exited ' + result.exit_code);
    const tests = result.tests ?? {};
    if (!(tests.tests > 0) || !(tests.pass > 0)) problems.push(label + ': no passing tests were counted');
    if (tests.fail !== 0) problems.push(label + ': ' + tests.fail + ' failed tests');
    if (tests.cancelled !== 0) problems.push(label + ': ' + tests.cancelled + ' cancelled tests');
    if (result.validate !== (shard.validate ? 'passed' : 'not-assigned')) problems.push(label + ': validator ' + result.validate);
    if (result.packaging !== (shard.packaging ? 'done' : 'not-assigned')) problems.push(label + ': packaging ' + result.packaging);
    if (shard.packaging && (!validHash(linuxBundle) || result.bundle_hash !== linuxBundle)) {
      problems.push(label + ': missing or different Linux and Windows bundle identities');
    }
  }
  for (const id of byShard.keys()) if (!SHARDS.some(shard => shard.id === id)) problems.push('unknown shard ' + id + ' reported');
  const counts = new Map();
  for (const file of covered) counts.set(file, (counts.get(file) ?? 0) + 1);
  for (const file of listed) if (counts.get(file) !== 1) problems.push(file + ' was run by ' + (counts.get(file) ?? 0) + ' shards (expected exactly 1)');
  for (const file of counts.keys()) if (!listed.includes(file)) problems.push(file + ' was run but is not in package.json\'s test list');
  return problems;
}

export function main(args = process.argv.slice(2)) {
  const [command, ...rest] = args;
  if (command === 'check') {
    const problems = assignmentProblems();
    if (problems.length) throw fail('The Windows shard assignment does not match package.json:\n- ' + problems.join('\n- '));
    console.log('Windows shard assignment covers package.json\'s ' + packageTestFiles().length + ' test files exactly once.');
    for (const item of expectedTimes()) {
      console.log('  shard ' + item.shard + ': ' + item.files + ' files, sum ' + item.sum_s + ' s, longest ' + item.longest_file + ' ' + item.longest_s +
        ' s, estimated wall about ' + item.estimated_wall_s + ' s' + (item.estimated.length ? ' (estimated weights: ' + item.estimated.join(', ') + ')' : ''));
    }
    return 0;
  }
  if (command === 'list') { console.log(shardFiles(shardById(rest[0])).join('\n')); return 0; }
  if (command === 'run-ordered' || command === 'run-local') {
    const local = command === 'run-local';
    if (rest.length || !process.env.npm_execpath) throw usage(local
      ? 'Run the pre-commit selection through npm run check:local without arguments.'
      : 'Run the complete check through npm run check without arguments.');
    const files = packageTestFiles();
    const problems = assignmentProblems(ROOT, files);
    if (problems.length) throw fail('The Windows shard assignment does not match package.json:\n- ' + problems.join('\n- '));
    if (!local) return runOrdered(files);
    const selected = localTestFiles(files);
    console.log('Local pre-commit selection: ' + selected.length + ' of ' + files.length + ' files. Full CI still required.');
    console.log('Selected: ' + selected.join(', '));
    return runOrdered(selected, ROOT, process.env, process.platform, { local: true });
  }
  if (command === 'run') {
    // tests/package.test.mjs requires npm's environment (npm_execpath), so shards run through `npm run test:shard`.
    if (!process.env.npm_execpath) throw usage('Run shards through npm: npm run test:shard -- <shard> --result <file>');
    const problems = assignmentProblems();
    if (problems.length) throw fail('The Windows shard assignment does not match package.json:\n- ' + problems.join('\n- '));
    return runShard(shardById(rest[0]), resolve(option(rest, '--result')), sourceOption(rest));
  }
  if (command === 'mark-packaging') {
    const path = resolve(option(rest, '--result')), result = readJson(path);
    if (result.kind !== RESULT_KIND || result.packaging !== 'pending') throw fail('This shard result has no pending packaging step.');
    result.bundle_hash = option(rest, '--bundle');
    if (!validHash(result.bundle_hash)) throw fail('Expected a verified bundle hash.');
    result.packaging = 'done';
    writeJson(path, result);
    return 0;
  }
  if (command === 'aggregate') {
    const problems = aggregateProblems(resolve(option(rest, '--dir')), ROOT, option(rest, '--bundle'), sourceOption(rest));
    if (problems.length) throw fail('Windows shards are incomplete or failed:\n- ' + problems.join('\n- '));
    console.log('All ' + SHARDS.length + ' Windows shards passed and covered package.json\'s ' + packageTestFiles().length + ' test files exactly once.');
    return 0;
  }
  throw usage('Usage: node scripts/test-shards.mjs check | run-ordered | run-local | list <shard> | run <shard> --result <file> [--source SHA:RUN_ID] | mark-packaging --result <file> --bundle <hash> | aggregate --dir <dir> --bundle <hash> [--source SHA:RUN_ID]');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { process.exitCode = main(); } catch (error) { console.error(error.message); process.exitCode = error.exitCode ?? 1; }
}
