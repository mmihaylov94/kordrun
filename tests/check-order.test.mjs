import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { put, tempDir } from './config-fixtures.mjs';
import { aggregateProblems, localTestFiles, main, packageTestFiles, runOrdered, SHARDS } from '../scripts/test-shards.mjs';
import { createOutputDiagnostics } from '../tools/workflow/output-diagnostics.mjs';

const script = new URL('../scripts/test-shards.mjs', import.meta.url).href;
test('Windows packaging requires a verified identity matching Linux as well as exact shard coverage', t => {
  const dir = tempDir(t, 'kordrun-bundle-gate-');
  const hash = 'a'.repeat(64);
  const source = 'c'.repeat(40) + ':23';
  for (const shard of SHARDS) {
    put(dir, shard.id + '.json', JSON.stringify({
      source, schema_version: 1, kind: 'kordrun-test-shard-result', shard: shard.id, shards: SHARDS.length,
      platform: 'win32', files: shard.files.map(([file]) => file), exit_code: 0,
      tests: { tests: 1, pass: 1, fail: 0, cancelled: 0 },
      validate: shard.validate ? 'passed' : 'not-assigned',
      packaging: shard.packaging ? 'pending' : 'not-assigned',
    }));
  }
  const name = SHARDS.find(s => s.packaging).id + '.json';
  const path = join(dir, name);
  const mark = value => main(['mark-packaging', '--result', path, '--bundle', value]);
  const problems = value => aggregateProblems(dir, undefined, value);
  assert.throws(() => mark('bad'), /verified bundle hash/);
  assert.match(problems(hash).join(), /bundle identities/);
  assert.equal(mark(hash), 0);
  assert.deepEqual(problems(hash), []);
  assert.deepEqual(aggregateProblems(dir, undefined, hash, source), []);
  assert.equal(aggregateProblems(dir, undefined, hash, source + '1').length, SHARDS.length);
  assert.throws(() => main(['aggregate', '--dir', dir, '--bundle', hash, '--source', 'bad']), /SHA:RUN_ID/);
  for (const value of [undefined, '', 'b'.repeat(64)]) assert.match(problems(value).join(), /bundle identities/);
  const incomplete = JSON.parse(readFileSync(path));
  delete incomplete.source;
  put(dir, name, JSON.stringify(incomplete));
  assert.match(aggregateProblems(dir, undefined, hash, source).join(), /stale source/);
  incomplete.files.pop();
  put(dir, name, JSON.stringify(incomplete));
  assert.match(problems(hash).join(), /file list differs/);
});

const marked = '// @structural\r\n';
const ordinary = '// ordinary\n// @structural\n';

// Each check starts in a fresh process against the same disposable workspace. Keep a separate
// append-only count per test file so concurrent workers in the flat control cannot race.
function fixture(t, ...extraNames) {
  const root = tempDir(t, 'kordrun-check-order-');
  const files = ['other', 'guard', ...extraNames].map(name => 'tests/' + name + '.test.mjs');
  const write = (name, header, body = '') => put(root, 'tests/' + name + '.test.mjs', header + `
    import test from 'node:test';
    import assert from 'node:assert/strict';
    import { appendFileSync, readFileSync } from 'node:fs';
    test('${name}', () => {
      appendFileSync('${name}.runs', 'x');
      assert.equal(process.env.npm_execpath, 'fixture-npm');
      ${body}
    });
  `);
  const counts = () => ['guard', 'other', ...extraNames].map(name => {
    const path = join(root, name + '.runs');
    return existsSync(path) ? readFileSync(path).length : 0;
  });
  // Do not leak the outer harness's NODE_TEST_CONTEXT, reporter settings or machine environment.
  function check(status, runs, { options = '', platform = 'win32', cpus = 8, local = false } = {}) {
    const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
      import { runOrdered } from ${JSON.stringify(script)};
      import processes from 'node:child_process';
      import os from 'node:os';
      import { syncBuiltinESMExports } from 'node:module';
      import { writeFileSync } from 'node:fs';
      // Observe the actual runner arguments without substituting a fake test result.
      const spawn = processes.spawnSync, calls = [];
      processes.spawnSync = (exe, args, opts) => { calls.push(args); return spawn(exe, args, opts); };
      os.availableParallelism = () => ${cpus};
      syncBuiltinESMExports();
      process.exitCode = runOrdered(${JSON.stringify(files)}, process.cwd(), {
        ...process.env, npm_execpath: 'fixture-npm', NODE_OPTIONS: ${JSON.stringify(options)}
      }, ${JSON.stringify(platform)}${local ? ', { local: true }' : ''});
      writeFileSync('calls.json', JSON.stringify(calls));
    `], { cwd: root, env: { SystemRoot: process.env.SystemRoot }, timeout: 60000 });
    assert.ifError(child.error);
    const output = child.stdout + '\n' + child.stderr;
    assert.equal(child.status, status, output);
    assert.deepEqual(counts(), runs, output);
    const calls = JSON.parse(readFileSync(join(root, 'calls.json')));
    assert.ok(calls.length);
    if (platform === 'win32' && !options) {
      const expected = { 1: 1, 3: 2, 8: 3 }[cpus];
      for (const args of calls) assert.deepEqual(args.filter(arg => arg.startsWith('--test-concurrency')), ['--test-concurrency=' + expected]);
    } else {
      for (const args of calls) assert.deepEqual(args.filter(arg => arg.startsWith('--')), ['--test']);
      assert.equal(existsSync(join(root, 'dist')), false);
    }
    const digest = createOutputDiagnostics({ root });
    digest.push('stdout', child.stdout);
    digest.push('stderr', child.stderr);
    const groups = calls.map(args => args.filter(arg => arg.endsWith('.test.mjs')));
    return { output, groups, ...digest.finish() };
  }
  // Indices follow the package list (other, guard), even when the guard runs first.
  function progress(result, codes) {
    const dir = /Test progress: (dist\/check-\w+)/.exec(result.output)?.[1];
    assert.ok(dir, result.output);
    const read = name => JSON.parse(readFileSync(join(root, dir, name)));
    assert.deepEqual(read('plan.json').files, files);
    files.forEach((file, i) => {
      for (const event of ['start', 'exit']) {
        const name = i + '.' + event + '.json';
        if (codes[i] === null) {
          assert.equal(existsSync(join(root, dir, name)), false, name);
          continue;
        }
        const record = read(name);
        assert.equal(record.file, file);
        assert.ok(Number.isFinite(Date.parse(record.timestamp)));
        if (event === 'start') {
          assert.ok(!('code' in record) && !('duration_ms' in record));
        } else {
          assert.equal(record.code, codes[i]);
          assert.ok(Number.isFinite(record.duration_ms) && record.duration_ms >= 0);
        }
      }
    });
    return dir;
  }
  return { root, write, check, progress };
}

test('clean check, same-workspace follow-up and review repair run both groups once each', t => {
  const { write, check } = fixture(t);
  write('guard', marked);
  const order = "assert.equal(readFileSync('guard.runs').length, readFileSync('other.runs').length);";
  write('other', ordinary, order);
  const clean = check(0, [1, 1], { platform: 'linux' });
  assert.equal(clean.summaries, 2);
  assert.deepEqual(clean.counts, { tests: 2, passed: 2, failed: 0, cancelled: 0, skipped: 0, todo: 0 });

  write('other', ordinary, "assert.fail('follow-up regression');");
  const followUp = check(1, [2, 2]);
  assert.match(followUp.output, /follow-up regression/);
  assert.doesNotMatch(followUp.output, /Not run/);
  assert.equal(followUp.summaries, 2);
  assert.equal(followUp.counts.passed, 1);
  assert.equal(followUp.counts.failed, 1);

  write('other', ordinary, order);
  assert.equal(check(0, [3, 3]).counts.passed, 2);
});

test('a structural failure names deferred files, and repairing it exposes an independent failure', t => {
  const { write, check, progress } = fixture(t);
  write('guard', marked, "assert.fail('broken guard');");
  write('other', ordinary, "assert.fail('later failure');");
  const early = check(1, [1, 0], { cpus: 1 });
  progress(early, [null, 1]);
  assert.match(early.output, /broken guard/);
  assert.match(early.output, /Structural tests failed\. Not run \(1 files?\): tests\/other\.test\.mjs/);
  assert.doesNotMatch(early.output, /later failure/);
  assert.equal(early.summaries, 1);
  assert.equal(early.counts.failed, 1);

  write('guard', marked);
  const later = check(1, [2, 1]);
  assert.match(later.output, /later failure/);
  assert.equal(later.summaries, 2);
  assert.equal(later.counts.failed, 1);
});

test('after an interrupted second group the next check starts again at the structural group', t => {
  const { write, check, progress } = fixture(t);
  write('guard', marked);
  write('other', ordinary, 'process.exit(83);');
  const interrupted = check(1, [1, 1], { cpus: 3 });
  const first = progress(interrupted, [83, 0]);
  write('other', ordinary);
  const next = check(0, [2, 2]);
  assert.equal(next.counts.passed, 2);
  assert.notEqual(progress(next, [0, 0]), first);
  progress(interrupted, [83, 0]);
});

test('Windows runs both groups once when progress storage is unavailable', t => {
  const { root, write, check } = fixture(t);
  put(root, 'dist', 'occupied');
  write('guard', marked);
  write('other', ordinary);
  const result = check(0, [1, 1]);
  assert.equal(result.summaries, 2);
  assert.equal(readFileSync(join(root, 'dist'), 'utf8'), 'occupied');
});

for (const [label, header, options] of [
  ['unmarked controls', '// @structural-extra\n', ''],
  ['NODE_OPTIONS with a marked file', marked, '--no-warnings'],
]) {
  test(label + ' run together and still report both failures', t => {
    const { write, check } = fixture(t);
    write('guard', header, "assert.fail('guard failure');");
    write('other', ordinary, "assert.fail('ordinary failure');");
    const result = check(1, [1, 1], { options });
    assert.equal(result.summaries, 1);
    assert.equal(result.counts.failed, 2);
    assert.match(result.output, /guard failure/);
    assert.match(result.output, /ordinary failure/);
    assert.doesNotMatch(result.output, /Not run/);
  });
}

test('the Windows pre-commit selection is separate from the complete Linux and Windows checks', () => {
  const pkg = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
  const config = JSON.parse(readFileSync(new URL('../kordrun.config.json', import.meta.url), 'utf8'));
  const { windows, linux } = config.commands['workflow-checks'].platforms;
  assert.deepEqual(windows.argv, ['npm.cmd', 'run', 'check:local']);
  assert.deepEqual(linux.argv, ['npm', 'run', 'check']);
  assert.equal(pkg.scripts['check:local'], 'npm run validate && npm run test:shards && node scripts/test-shards.mjs run-local');
  assert.equal(pkg.scripts.check, 'npm run validate && npm run test:shards && node scripts/test-shards.mjs run-ordered');
});

test('local checks include structural files and fail on missing selections without changing the full inventory', t => {
  const full = packageTestFiles();
  const selected = localTestFiles(full);
  assert.ok(selected.length > 0 && selected.length < full.length);
  assert.deepEqual(selected, full.filter(file => selected.includes(file)));
  assert.deepEqual(full, packageTestFiles());
  for (const name of ['audit-invariants', 'config-contract', 'check-order', 'owner-lock', 'config-loader']) {
    assert.ok(selected.includes('tests/' + name + '.test.mjs'));
  }
  assert.throws(() => localTestFiles(full.filter(file => file !== 'tests/owner-lock.test.mjs')), /Missing required/);
  const root = tempDir(t, 'kordrun-local-selection-');
  // Pin the required names independently of any structural markers in the checkout.
  const required = [
    'audit-config', 'audit-invariants', 'audit-search-unit', 'audit-service-unit', 'check-order',
    'command-render', 'config-contract', 'config-json', 'config-loader', 'config-specialists',
    'config-v2', 'owner-lock', 'permission-profile', 'progress-classifier', 'validator-profiles',
  ].map(name => 'tests/' + name + '.test.mjs');
  for (const file of full) put(root, file, '// ordinary\n');
  const unmarked = localTestFiles(full, root);
  assert.equal(unmarked.length, 15);
  assert.deepEqual(unmarked, full.filter(file => required.includes(file)));
  const extra = ['tests/guard.test.mjs', 'tests/unmarked.test.mjs'];
  put(root, extra[0], '// @structural\r\n');
  put(root, extra[1], '// @structural-extra\n');
  assert.deepEqual(localTestFiles([...full, ...extra], root), [...unmarked, extra[0]]);
  assert.throws(() => main(['run-local', 'ignored']), /without arguments/);
});

test('Windows local checks isolate search after structural tests and defer ordinary files on failure', t => {
  const { write, check, progress } = fixture(t, 'audit-search-unit');
  const guard = 'tests/guard.test.mjs', other = 'tests/other.test.mjs', search = 'tests/audit-search-unit.test.mjs';
  write('guard', marked);
  write('other', ordinary);
  write('audit-search-unit', ordinary, "assert.fail('search failed');");
  const failed = check(1, [1, 0, 1], { local: true });
  assert.deepEqual(failed.groups, [[guard], [search]]);
  assert.match(failed.output, /Not run \(1 files?\): tests\/other\.test\.mjs/);
  progress(failed, [null, 0, 1]);

  write('audit-search-unit', ordinary);
  const repaired = check(0, [2, 1, 2], { local: true });
  assert.deepEqual(repaired.groups, [[guard], [search], [other]]);
  progress(repaired, [0, 0, 0]);
  const full = check(0, [3, 2, 3], { cpus: 1 });
  assert.deepEqual(full.groups, [[guard], [other, search]]);
});

test('empty and repeated file lists fail before starting a runner', t => {
  const root = tempDir(t, 'kordrun-check-lists-');
  assert.throws(() => runOrdered([], root, {}), /nonempty/);
  assert.throws(() => runOrdered(['tests/a.test.mjs', 'tests/a.test.mjs'], root, {}), /distinct/);
});

test('a nested Node runner cannot report success without executing its files', t => {
  const root = tempDir(t, 'kordrun-nested-check-');
  put(root, 'tests/nested.test.mjs', marked + "throw Error('must never pass');");
  for (const NODE_OPTIONS of ['', '--no-warnings']) {
    assert.throws(() => runOrdered(['tests/nested.test.mjs'], root, {
      NODE_TEST_CONTEXT: 'child-v8', NODE_OPTIONS
    }), /inside a Node test worker/);
  }
});
