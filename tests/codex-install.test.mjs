import test from 'node:test';
import { execFileSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownerRecord } from '../tools/workflow/owner-lock.mjs';
import { main } from '../tools/cli/main.mjs';
import { REPO, put, tempDir } from './config-fixtures.mjs';

const read = path => readFileSync(path, 'utf8');

function fixture(t) {
  const root = tempDir(t, 'kr-cdx-');
  const home = join(root, 'skill test home');
  const skills = join(home, '.codex', 'skills');
  const store = join(home, '.codex', 'kordrun');
  const env = { KORDRUN_REQUIRE_OVERRIDES: '1', HOME: root, USERPROFILE: root };
  const run = async (action, expected = 0, overrides = {}, flags = ['--home', home]) => {
    let output;
    const exit = await main(['codex', action, ...flags, '--json'], {
      env, out: line => { output = line; }, ...overrides,
    });
    const parsed = JSON.parse(output);
    assert.equal(exit, expected, output);
    assert.equal(parsed.exit, expected);
    assert.ok(!output.includes('skill test home'), 'machine path leaked');
    return parsed;
  };
  return { root, home, skills, store, run };
}

function candidate(root) {
  const pkgRoot = join(root, 'candidate');
  for (const path of ['plugin', 'tools/workflow', 'docs/workflow-config', 'package.json']) {
    cpSync(join(REPO, path), join(pkgRoot, path), { recursive: true });
  }
  put(pkgRoot, 'plugin/README.md', 'changed\n');
  return pkgRoot;
}

test('standalone Codex reports the lock verdict without exposing owner data or mutating skills', async t => {
  const { root, home, store, run } = fixture(t);
  await run('setup');
  const state = read(join(store, 'state.json'));
  const file = join(store, 'install.lock');
  const marker = 'private-holder';
  const owner = ownerRecord({ kind: 'kordrun-codex-install', token: marker });
  owner.process_space = { host: 'private-machine-name' };
  const foreign = { ...owner, machine: { ...owner.machine, host_hash: marker }, created_at: marker };
  for (const [action, bytes, verdict, reason] of [
    ['setup', JSON.stringify(owner), 'live', 'own-process'],
    ['update', JSON.stringify(foreign), 'unverifiable', 'another-machine-or-os'],
    ['recover', '{' + marker, 'invalid-young', 'invalid-record'],
  ]) {
    writeFileSync(file, bytes);
    const failure = await run(action, 1);
    const [{ component, reason: refusal, lock }] = failure.refusals;
    assert.equal(component, 'state');
    assert.equal(refusal, 'kordrun-locked');
    assert.equal(lock.scope, 'codex-install');
    assert.equal(lock.operation, 'codex-' + action);
    assert.equal(lock.stage, 'owner-check');
    assert.equal(lock.verdict, verdict);
    assert.equal(lock.reason, reason);
    assert.equal(lock.recovery_attempted, false);
    assert.deepEqual(failure.changed, []);
    const lines = [];
    const capture = line => lines.push(line);
    assert.equal(await main(['codex', action, '--home', home], {
      env: { KORDRUN_REQUIRE_OVERRIDES: '1', HOME: root, USERPROFILE: root }, out: capture, err: capture,
    }), 1);
    const text = lines.join('\n');
    assert.match(text, /Codex installation/i);
    assert.match(text, /owner-check/);
    assert.match(text, /wait|retry/i);
    for (const secret of [marker, 'skill test home', owner.machine.host_hash, owner.process_space?.host].filter(Boolean)) {
      assert.ok(!(text + JSON.stringify(failure)).includes(secret), 'private lock metadata leaked');
    }
    assert.equal(read(file), bytes);
    assert.equal(read(join(store, 'state.json')), state);
  }
});

test('Codex-only explicit skills use one verified runtime and no collector or other provider setup', async t => {
  const { home, skills, run } = fixture(t);
  assert.equal((await run('status')).components.codex.state, 'absent');
  await run('doctor', 3);
  assert.ok(!existsSync(home));
  const setup = await run('setup');
  assert.deepEqual(readdirSync(home), ['.codex']);
  const names = ['kordrun-bug', 'kordrun-follow-up', 'kordrun-task'];
  assert.deepEqual(readdirSync(skills).sort(), names);
  for (const name of names) {
    const md = read(join(skills, name, 'SKILL.md'));
    assert.ok(md.includes('name: ' + name) && md.includes('$' + name) && md.includes('--full'));
    assert.match(read(join(skills, name, 'agents/openai.yaml')), /policy:\s+allow_implicit_invocation: false/);
    const { protocol, runtime } = JSON.parse(md.trim().split('\n').at(-1));
    assert.ok(runtime.includes(setup.components.codex.source_hash));
    assert.ok(existsSync(protocol) && existsSync(runtime));
    assert.match(md, /--provider codex/);
    if (name === 'kordrun-task') {
      const help = execFileSync(process.execPath, [runtime, '--help'], {
        cwd: home, encoding: 'utf8', env: { HOME: home, USERPROFILE: home, KORDRUN_REQUIRE_OVERRIDES: '1' },
      });
      assert.match(help, /Kordrun runtime/);
    }
  }
  assert.deepEqual((await run('setup')).changed, []);
  assert.deepEqual((await run('update')).changed, []);
  assert.equal((await run('doctor')).components.codex.source_hash, setup.components.codex.source_hash);
  await run('rollback', 1);
});

test('default user home, CODEX_HOME and explicit --home select separate installations', async t => {
  const { root, home, skills, store, run } = fixture(t);
  const env = { HOME: root, USERPROFILE: root };
  const custom = join(root, 'custom codex');
  const inherited = { env: { ...env, CODEX_HOME: custom, KORDRUN_REQUIRE_OVERRIDES: '1' } };
  const config = put(custom, 'config.toml', 'unchanged');
  const relative = { env: { ...env, CODEX_HOME: 'relative' } };
  assert.equal((await run('setup', 2, relative, [])).refusals[0].reason, 'usage');
  await run('setup', 0, inherited);
  assert.deepEqual(readdirSync(custom), ['config.toml']);
  assert.ok(existsSync(join(skills, 'kordrun-task', 'SKILL.md')));
  assert.ok(existsSync(join(store, 'state.json')));
  await run('doctor', 0, relative);
  await run('setup', 0, inherited, []);
  assert.ok(existsSync(join(custom, 'skills', 'kordrun-task', 'SKILL.md')));
  assert.ok(existsSync(join(custom, 'kordrun', 'state.json')));
  assert.ok(!existsSync(join(root, '.codex')));
  await run('setup', 0, { env }, []);
  assert.ok(existsSync(join(root, '.codex', 'skills', 'kordrun-bug', 'SKILL.md')));
  await run('remove', 0, inherited, []);
  assert.deepEqual(readdirSync(join(custom, 'skills')), []);
  assert.equal(read(config), 'unchanged');
  await run('doctor', 0, { env }, []);
  await run('doctor', 0, inherited, ['--home', home]);
});

test('update and rollback preserve unrelated user settings, skills and a side-by-side installation', async t => {
  const { root, home, skills, run } = fixture(t);
  const untouched = ['.claude/settings.json', '.claude/skills/kordrun/README.md', '.codex/config.toml',
    '.codex/skills/other/SKILL.md', '.agents/skills/other/SKILL.md']
    .map(name => put(home, name, 'unrelated'));
  const original = (await run('setup')).components.codex;
  const pkgRoot = candidate(root);
  await run('setup', 1, { pkgRoot });
  const changed = (await run('update', 0, { pkgRoot })).components.codex;
  assert.notEqual(changed.source_hash, original.source_hash);
  assert.equal((await run('rollback')).components.codex.source_hash, original.source_hash);
  await run('remove');
  assert.deepEqual(readdirSync(skills), ['other']);
  assert.equal((await run('rollback')).components.codex.source_hash, original.source_hash);
  assert.equal((await run('doctor')).components.codex.state, 'installed');
  for (const path of untouched) assert.equal(read(path), 'unrelated');
});

test('refuse unmanaged targets, extra files, local changes, altered snapshots and implicit real homes', async t => {
  const { skills, store, run } = fixture(t);
  assert.equal((await run('setup', 1, {}, [])).refusals[0].reason, 'guard-default-location');
  await run('setup', 2, {}, ['--home', 'relative']);
  const foreign = put(skills, 'kordrun-task/notes.md', 'keep');
  await run('setup', 1);
  assert.equal(read(foreign), 'keep');
  assert.deepEqual(readdirSync(skills), ['kordrun-task']);
  const isolated = fixture(t);
  const { source_hash } = (await isolated.run('setup')).components.codex;
  const runtime = join(isolated.store, 'releases', source_hash, 'tools/workflow/plugin-runtime.mjs');
  writeFileSync(runtime, 'changed');
  await isolated.run('doctor', 1);
  await isolated.run('update', 1);
  assert.equal(read(runtime), 'changed');
  assert.ok(!existsSync(join(store, 'state.json')));
  const other = fixture(t);
  await other.run('setup');
  const path = put(other.skills, 'kordrun-bug/notes.md', 'extra');
  await other.run('remove', 1);
  assert.equal(read(path), 'extra');
  assert.equal(readdirSync(other.skills).length, 3);
  const edited = put(other.skills, 'kordrun-task/SKILL.md', 'edited');
  await other.run('status', 1);
  assert.equal(read(edited), 'edited');
});

test('reject links without traversing the skills root or overwriting the target', async t => {
  const { root, home, run } = fixture(t);
  mkdirSync(join(home, '.codex'), { recursive: true });
  const target = join(root, 'outside');
  mkdirSync(target);
  symlinkSync(target, join(home, '.codex', 'skills'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal((await run('setup', 1)).refusals[0].reason, 'link-target');
  assert.deepEqual(readdirSync(target), []);
});

test('interruption journal restores mixed pre- and post-switch locations before another operation', async t => {
  const { root, skills, run } = fixture(t);
  const interrupted = { checkpoint() { throw new Error('injected stop'); } };
  assert.equal((await run('setup', 1, interrupted)).refusals[0].reason, 'pending-recovery');
  assert.equal(readdirSync(skills).length, 1);
  const live = join(skills, 'kordrun-task', 'SKILL.md');
  const original = read(live);
  writeFileSync(live, 'changed during interruption');
  await run('recover', 1);
  assert.equal(read(live), 'changed during interruption');
  writeFileSync(live, original);
  assert.equal((await run('status', 1)).refusals[0].reason, 'pending-recovery');
  await run('recover');
  assert.deepEqual(readdirSync(skills), []);
  const initial = await run('setup');
  const pkgRoot = candidate(root);
  let moved = 0;
  await run('update', 1, { pkgRoot, checkpoint() { if (++moved === 3) throw new Error('injected stop'); } });
  assert.equal(readdirSync(skills).length, 2);
  assert.equal((await run('recover')).components.codex.source_hash, initial.components.codex.source_hash);
  await run('doctor');
  await run('remove', 1, interrupted);
  await run('recover');
  assert.equal(readdirSync(skills).length, 3);
  await run('doctor');
});
