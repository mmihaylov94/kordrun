// Trusted client manager. Keep npm's launchers fixed and replace only the
// dependency-free package directory. The caller owns the locks and journal.
import { execFileSync } from 'node:child_process';
import {
  chmodSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, readlinkSync, rmSync, writeFileSync,
} from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { renameWithRetry } from '../../scripts/plugin-package.mjs';
import { authenticateBundle, extractClient } from '../../scripts/release-bundle.mjs';
import { nativeAbsolute } from '../workflow/machine-local.mjs';
import { fail, KordrunError } from './errors.mjs';
import { guardPath } from './lifecycle.mjs';
import { sha256, verifyPackage } from './release.mjs';
import { checkTarball } from './tar.mjs';

const windows = process.platform === 'win32';
const stat = path => lstatSync(path, { throwIfNoEntry: false });
const entry = 'bin/kordrun.mjs';
const unmanaged = () => fail('not-managed', 'Expected a standard global npm installation with original launchers. Check --prefix, links and local changes.', 'cli');
const conflict = () => fail('install-collision', 'The CLI switch folders changed. Preserve them and inspect the interrupted client installation.', 'cli');

function authenticate({ bundle, bundleHash, tarball, releaseHash }) {
  if (bundle !== undefined) {
    if (tarball !== undefined || releaseHash !== undefined || !/^[a-f0-9]{64}$/i.test(bundleHash)) {
      fail('usage', 'Supply a bundle manifest and its independently trusted bundle hash.');
    }
    try { return authenticateBundle(bundle, bundleHash.toLowerCase()).packed; }
    catch (error) {
      if (error instanceof KordrunError) throw error;
      fail('bundle-invalid', 'Check the trusted bundle hash, manifest, both archives and any client sidecar.');
    }
  }
  if (!tarball || bundleHash !== undefined || !/^[a-f0-9]{64}$/i.test(releaseHash)) {
    fail('usage', 'Supply a client tarball and its independently trusted release hash.');
  }
  return checkTarball(tarball, { strict: true, expectReleaseHash: releaseHash });
}

// No second read of any transfer file. All consumers, including the rollback
// store, receive a private copy of the exact bytes that passed verification.
export async function withArchive(input, fn) {
  const packed = authenticate(input);
  const pkg = JSON.parse(packed.entries.get('package.json').toString('utf8'));
  if (!packed.entries.has(entry) || pkg.private !== true || pkg.bin?.kordrun !== entry ||
      ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies', 'bundleDependencies', 'bundledDependencies']
        .some(field => Object.hasOwn(pkg, field)) ||
      ['preinstall', 'install', 'postinstall', 'prepare'].some(hook => Object.hasOwn(pkg.scripts ?? {}, hook))) {
    fail('release-manifest-invalid', 'Expected a private, dependency-free Kordrun release with the standard CLI entry point.');
  }
  const temp = mkdtempSync(join(tmpdir(), 'kordrun-verified-'));
  try {
    const tarball = join(temp, 'client.tgz');
    const pkgRoot = join(temp, 'package');
    writeFileSync(tarball, packed.bytes, { flag: 'wx', mode: 0o600 });
    mkdirSync(pkgRoot);
    extractClient(pkgRoot, packed);
    return await fn({ manifest: packed.manifest, pkgRoot, tarball, sha256: packed.sha256 });
  } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 5 }); }
}

function directory(path) {
  const info = stat(path);
  if (!info?.isDirectory() || info.isSymbolicLink()) unmanaged();
}

function ancestors(path) {
  for (let dir = path; dirname(dir) !== dir; dir = dirname(dir)) directory(dir);
}

const prefixOf = root => resolve(root, windows ? '../..' : '../../..');
const rootOf = prefix => join(prefix, windows ? '' : 'lib', 'node_modules', 'kordrun');

// Only execute the standard npm CMD shim for #!/usr/bin/env node and this bin.
// Pin the complete LF-normalized script, not a substring that could be a comment.
const cmdShim = '32ec4fdc23d26edc48a685794ab5a39f485c1d0b3b17a51b8ae59e594c812582';
function checkLauncher(root) {
  const prefix = prefixOf(root);
  if (!windows) {
    const bin = join(prefix, 'bin');
    directory(bin);
    const launcher = join(bin, 'kordrun');
    if (!stat(launcher)?.isSymbolicLink()) unmanaged();
    const target = join(root, entry);
    if (![target, relative(bin, target)].includes(readlinkSync(launcher))) unmanaged();
    return launcher;
  }
  const launcher = join(prefix, 'kordrun.cmd');
  const info = stat(launcher);
  if (!info?.isFile() || info.nlink !== 1 || info.size > 4096 ||
      sha256(readFileSync(launcher, 'utf8').replaceAll('\r\n', '\n')) !== cmdShim) unmanaged();
  // npm's SET dp0=... is unquoted. Do not execute it from a shell-sensitive path
  // or allow the shim to pick up a foreign interpreter from the prefix.
  const node = join(prefix, 'node.exe');
  if (!/^[A-Za-z]:\\/.test(prefix) || /[&|<>^%!\r\n]/.test(prefix) ||
      (stat(node) && relative(process.execPath, node) !== '')) unmanaged();
  return launcher;
}

export function packageRoot(ctx) {
  const explicit = ctx.flags.prefix;
  if (explicit !== undefined && !nativeAbsolute(process.platform, explicit)) fail('usage', 'Use an absolute npm --prefix.');
  const root = explicit === undefined ? resolve(ctx.pkgRoot) : rootOf(resolve(explicit));
  const prefix = prefixOf(root);
  if (relative(rootOf(prefix), root) !== '') unmanaged();
  guardPath(ctx, prefix, 'npm prefix');
  if (ctx.guard && (relative(prefix, windows ? dirname(process.execPath) : resolve(process.execPath, '../..')) === '' ||
      (windows && relative(prefix, join(userInfo().homedir, 'AppData', 'Roaming', 'npm')) === ''))) {
    fail('guard-default-location', 'Use an isolated temporary npm prefix for a guarded trial.');
  }
  ancestors(dirname(root));
  if (stat(root)) checkTree(root); // May be absent between the two journaled renames.
  checkLauncher(root);
  return root;
}

// Verify the whole directory before moving or discarding it. The release
// verifier checks contents and rejects links, but ignores empty directories.
function checkTree(path) {
  directory(path);
  const names = readdirSync(path);
  if (!names.length) unmanaged();
  for (const name of names) {
    const full = join(path, name);
    const info = lstatSync(full);
    if (info.isDirectory()) checkTree(full);
    else if (!info.isFile() || info.nlink !== 1) unmanaged();
  }
}

function owned(path, manifest) {
  checkTree(path);
  const actual = verifyPackage(path, { expectHash: manifest.release_hash, rebuildPlugin: false });
  if (!isDeepStrictEqual(actual.manifest, manifest)) unmanaged();
}

function folders(root, id) {
  if (!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(id)) conflict();
  return { staged: root + '.next-' + id, parked: root + '.old-' + id };
}

export function stagePackage(root, id, from, to) {
  owned(root, from.manifest);
  if (from.manifest.release_hash === to.manifest.release_hash) return;
  const { staged, parked } = folders(root, id);
  if (stat(staged) || stat(parked)) conflict();
  const packed = checkTarball(to.tarball, { strict: true, expectSha256: to.sha256, expectReleaseHash: to.manifest.release_hash });
  mkdirSync(staged, { mode: 0o700 });
  extractClient(staged, packed);
  chmodSync(join(staged, entry), 0o755);
  owned(staged, to.manifest);
}

function move(src, dest) {
  if (stat(dest)) conflict();
  renameWithRetry(src, dest, undefined, () => { if (stat(dest)) conflict(); });
}

// All JS dependencies are already in memory. Do not lazy-load modules during
// the swap. A trusted bootstrap can resume even when the npm link is dangling.
export function switchPackage(root, id, from, to, deps) {
  const { staged, parked } = folders(root, id);
  checkLauncher(root);
  if (!stat(staged)) {
    owned(root, to.manifest);
    return;
  }
  owned(staged, to.manifest);
  if (!stat(parked)) {
    owned(root, from.manifest);
    move(root, parked);
    deps.checkpoint?.('client-cli-parked');
  }
  owned(parked, from.manifest);
  move(staged, root);
}

export function verifyCommand(root, manifest, env = process.env) {
  owned(root, manifest);
  const launcher = checkLauncher(root);
  const cmd = windows ? join(process.env.SystemRoot, 'System32', 'cmd.exe') : launcher;
  const args = windows ? ['/d', '/v:off', '/c', '.\\kordrun.cmd', 'version', '--json'] : ['version', '--json'];
  try {
    const output = execFileSync(cmd, args, {
      cwd: prefixOf(root), windowsHide: true, encoding: 'utf8', stdio: 'pipe', timeout: 30000,
      env: windows ? { ...env, COMSPEC: cmd, PATHEXT: '.EXE' } : env,
    });
    const result = JSON.parse(output);
    if (result.ok && result.cli?.release_hash === manifest.release_hash && result.cli.version === manifest.version) return;
  } catch { /* Do not echo paths or child output. */ }
  fail('identity-mismatch', 'The npm launcher did not report the expected CLI. Check Node and the npm prefix.', 'cli');
}

export function finishPackage(root, id, from, to) {
  if (from.manifest.release_hash === to.manifest.release_hash) return;
  const { parked } = folders(root, id);
  if (!stat(parked)) return;
  owned(root, to.manifest);
  owned(parked, from.manifest);
  rmSync(parked, { recursive: true, maxRetries: 5 });
}
