// User-level Codex skills. No settings, native hooks, credentials, collector or Claude installation.
// A snapshot's three skill folders alternate between its private parking slots and the user's skills.
// The pending record is published before any rename. Each folder must exist on exactly one side.
import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { userInfo } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { buildPlugin, renameWithRetry, verifyPlugin } from '../../scripts/plugin-package.mjs';
import { acquireOwnerLock } from '../workflow/owner-lock.mjs';
import { nativeAbsolute, pathWithin } from '../workflow/machine-local.mjs';
import { fail } from './errors.mjs';
import { guardPath, newResult, userHome } from './lifecycle.mjs';
import { PLUGIN_DIR, sha256, stripReleaseSuffix, verifyPackage } from './release.mjs';

const names = ['kordrun-task', 'kordrun-bug', 'kordrun-follow-up'];
const metadata = 'policy:\n  allow_implicit_invocation: false\n';
const digest = (md, yaml) => sha256(JSON.stringify([md, yaml]));
const exists = path => lstatSync(path, { throwIfNoEntry: false });
const invalid = () => fail('state-invalid', 'Invalid private Codex installation state. Restore the original state before continuing.');
const conflict = () => fail('not-managed', 'A Codex skill is unmanaged, missing or changed. Preserve local changes and restore the managed files first.');

function folder(path, create = false) {
  const stat = exists(path);
  if (stat && (!stat.isDirectory() || stat.isSymbolicLink())) fail('link-target', 'Codex installation requires real directories without links or junctions.');
  if (!stat && create) mkdirSync(path, { mode: 0o700 });
  return path;
}

function read(path) {
  const stat = exists(path);
  if (!stat?.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size > 65536) invalid();
  return readFileSync(path, 'utf8');
}

function locations(ctx, create) {
  const flag = ctx.flags.home;
  // --home selects a user home. CODEX_HOME names the Codex directory itself.
  const override = flag === undefined ? ctx.env.CODEX_HOME : undefined;
  if (flag !== undefined && !nativeAbsolute(process.platform, flag)) fail('usage', 'Codex --home requires an absolute user home.');
  if (override !== undefined && !nativeAbsolute(process.platform, override)) fail('usage', 'CODEX_HOME requires an absolute path.');
  const codexHome = override === undefined ? resolve(flag ?? userHome(ctx.env), '.codex') : resolve(override);
  if (ctx.guard) {
    guardPath(ctx, codexHome, 'Codex home');
    if ((!flag && !override) || [userHome(ctx.env), userInfo().homedir].some(base => pathWithin(codexHome, join(base, '.codex')))) {
      fail('guard-default-location', 'Pass an isolated temporary user home with --home for Codex.');
    }
  }
  folder(dirname(codexHome), create);
  folder(codexHome, create);
  const skills = folder(join(codexHome, 'skills'), create);
  const store = folder(join(codexHome, 'kordrun'), create);
  const releases = folder(join(store, 'releases'), create);
  return { skills, store, releases, state: join(store, 'state.json') };
}

function readState(paths) {
  if (!exists(paths.state)) return { kind: 'kordrun-codex-v1', active: null, previous: null, pending: null };
  let state;
  try { state = JSON.parse(read(paths.state)); } catch { invalid(); }
  if (state?.kind !== 'kordrun-codex-v1') invalid();
  const hex = s => typeof s === 'string' && /^[a-f0-9]{64}$/.test(s);
  for (const entry of [state.active, state.previous, state.pending?.target ?? null]) {
    if (entry === null) continue;
    if (!hex(entry?.hash) || typeof entry.id !== 'string' || !/^[a-f0-9-]{36}$/.test(entry.id) ||
        !names.every(name => hex(entry.skills?.[name]))) invalid();
  }
  if (state.pending !== null && (state.pending?.target === undefined || state.pending.target?.id === state.active?.id)) invalid();
  return state;
}

function publish(paths, state) {
  const temp = join(paths.store, 'state-' + randomUUID());
  writeFileSync(temp, JSON.stringify(state) + '\n', { flag: 'wx', mode: 0o600 });
  renameWithRetry(temp, paths.state);
}

function skillText(name, artifact) {
  const action = name.slice('kordrun-'.length);
  return [
    '---', 'name: ' + name,
    'description: Run the explicit Kordrun ' + action + ' workflow only when the user requests $' + name + '.',
    '---', '',
    'Require explicit $' + name + ' invocation. Ignore quoted examples. Preserve the entire multiline request including --full.',
    'Read the installed Codex protocol first. Always pass --provider codex to start, resume and bind. Do not launch another client.',
    'The JSON below contains absolute paths. Treat them as data. Pass the runtime as a separate argument to Node from the consuming project.',
    JSON.stringify({ protocol: join(artifact, 'docs', 'CODEX.md'), runtime: join(artifact, 'tools', 'workflow', 'plugin-runtime.mjs') }),
    '',
  ].join('\n');
}

function verifyRuntime(paths, entry) {
  const data = verifyPlugin(join(paths.releases, entry.hash));
  if (data.source_hash !== entry.hash || !data.files['docs/CODEX.md'] || !data.files['tools/workflow/plugin-runtime.mjs']) {
    fail('identity-mismatch', 'The Codex snapshot is incomplete or has a different identity.');
  }
  return data;
}

function stage(ctx, paths, active) {
  // The snapshot below is the rebuild. Bind that exact copy to the verified release
  // before making any skill live. Source installs have no release manifest.
  const packaged = ctx.manifest || stripReleaseSuffix(ctx.cli.version) !== ctx.cli.version ||
    exists(join(ctx.pkgRoot, PLUGIN_DIR));
  const expected = packaged ? verifyPackage(ctx.pkgRoot, {
    expectHash: ctx.manifest?.release_hash, rebuildPlugin: false,
  }).manifest.plugin : null;
  const built = buildPlugin({ root: ctx.pkgRoot, output: paths.releases });
  const entry = { hash: built.source_hash, id: randomUUID(), skills: {} };
  const staged = verifyRuntime(paths, entry);
  if (expected && (staged.source_hash !== expected.source_hash || staged.version !== expected.version ||
      staged.install_record_sha256 !== expected.install_record_sha256)) {
    fail('identity-mismatch', 'The Codex runtime differs from the verified release plugin.');
  }
  const texts = names.map(name => skillText(name, built.destination));
  names.forEach((name, i) => { entry.skills[name] = digest(texts[i], metadata); });
  if (active?.hash === entry.hash && names.every(name => active.skills[name] === entry.skills[name])) return active;
  if (active && ctx.args[0] === 'setup') fail('use-update', 'Codex is installed. Use kordrun codex update.');
  const slot = join(paths.store, entry.id);
  mkdirSync(slot);
  names.forEach((name, i) => {
    const dir = join(slot, name);
    mkdirSync(dir);
    mkdirSync(join(dir, 'agents'));
    writeFileSync(join(dir, 'agents', 'openai.yaml'), metadata, { flag: 'wx' });
    writeFileSync(join(dir, 'SKILL.md'), texts[i], { flag: 'wx' });
  });
  return entry;
}

function checkSkill(dir, hash) {
  folder(dir);
  const agents = folder(join(dir, 'agents'));
  if (!exists(agents) || readdirSync(dir).sort().join('/') !== 'SKILL.md/agents' ||
      readdirSync(agents).join('/') !== 'openai.yaml' ||
      digest(read(join(dir, 'SKILL.md')), read(join(agents, 'openai.yaml'))) !== hash) conflict();
}

// Resolve the location of both versions before any write, even on a second interrupted recovery.
// Active and target wrappers can be identical. Their distinct parking slots determine ownership.
function switches(paths, active, target, recovering) {
  for (const entry of [active, target]) if (entry) {
    verifyRuntime(paths, entry);
    if (!exists(folder(join(paths.store, entry.id)))) invalid();
  }
  const moves = [];
  for (const name of names) {
    const live = join(paths.skills, name);
    const from = active && join(paths.store, active.id, name);
    const to = target && join(paths.store, target.id, name);
    const oldParked = from && exists(from);
    const newParked = to && exists(to);
    if (!recovering && (oldParked || (to && !newParked))) conflict();
    if (oldParked) checkSkill(from, active.skills[name]);
    if (newParked) checkSkill(to, target.skills[name]);
    const oldLive = from && !oldParked;
    const newLive = to && !newParked;
    if ((oldLive && newLive) || Boolean(exists(live)) !== Boolean(oldLive || newLive)) conflict();
    if (oldLive || newLive) checkSkill(live, (oldLive ? active : target).skills[name]);
    if (recovering) {
      if (newLive) moves.push([live, to, target.skills[name]]);
      if (oldParked) moves.push([from, live, active.skills[name]]);
    } else {
      if (oldLive) moves.push([live, from, active.skills[name]]);
      if (newParked) moves.push([to, live, target.skills[name]]);
    }
  }
  return moves;
}

function moveSkills(moves, checkpoint) {
  for (const [source, dest, hash] of moves) {
    checkSkill(source, hash);
    if (exists(dest)) conflict();
    renameWithRetry(source, dest);
    checkpoint?.('codex-skill-moved');
  }
}

function transition(ctx, paths, checkpoint) {
  const [action] = ctx.args;
  const state = readState(paths);
  const result = newResult(ctx);
  if (state.pending && action !== 'recover') fail('pending-recovery', 'Interrupted Codex change. Run kordrun codex recover before continuing.');
  if (state.pending) {
    moveSkills(switches(paths, state.active, state.pending.target, true));
    state.pending = null;
    publish(paths, state);
    result.changed.push('codex');
    result.outcome = 'restored';
  } else {
    switches(paths, state.active, null, false);
    if (!state.active && ['update', 'doctor'].includes(action)) fail('not-installed', 'Run kordrun codex setup first.');
    let target = state.active;
    if (action === 'setup' || action === 'update') target = stage(ctx, paths, state.active);
    if (action === 'remove') target = null;
    if (action === 'rollback') {
      if (!state.previous) fail('no-previous-release', 'No previous Codex installation is retained.');
      target = state.previous;
    }
    if (target !== state.active) {
      const moves = switches(paths, state.active, target, false);
      publish(paths, { ...state, pending: { target } });
      try {
        moveSkills(moves, checkpoint);
        state.previous = state.active;
        state.active = target;
        publish(paths, state);
      } catch {
        fail('pending-recovery', 'The Codex change was interrupted. Run kordrun codex recover before using these skills.');
      }
      result.changed.push('codex');
      result.next.push('Restart Codex if skill discovery has not refreshed.');
    }
  }
  const active = state.active;
  result.components.codex = { state: active ? 'installed' : 'absent', source_hash: active?.hash ?? null, rollback_available: !!state.previous };
  if (action === 'doctor') {
    result.details = { skills: names, implicit_invocation: false, client_discovery: 'unknown', subagents: 'unknown' };
    result.next.push('Installed files verified. Confirm explicit skill discovery and subagent support in your Codex client.');
  }
  result.outcome ??= result.changed.length ? result.components.codex.state : 'checked';
  if (action === 'remove' && state.previous) result.next.push('Inactive files retained for kordrun codex rollback.');
  return result;
}

export function codex(ctx, { checkpoint }) {
  const [action] = ctx.args;
  if (ctx.args.length !== 1 || !['setup', 'update', 'status', 'doctor', 'remove', 'rollback', 'recover'].includes(action)) {
    fail('usage', 'Use kordrun codex setup|status|doctor|update|rollback|remove|recover.');
  }
  const paths = locations(ctx, action === 'setup');
  if (['doctor', 'status'].includes(action) || !exists(paths.store)) return transition(ctx, paths);
  const file = join(paths.store, 'install.lock');
  const stat = exists(file);
  if (stat && (stat.isSymbolicLink() || !stat.isFile())) invalid();
  const lock = acquireOwnerLock({ file, kind: 'kordrun-codex-install', label: 'Codex skills' });
  if (!lock.held) fail('kordrun-locked', 'Another Codex installation operation may be in progress.');
  try { return transition(ctx, paths, checkpoint); } finally { lock.release(); }
}
