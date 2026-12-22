#!/usr/bin/env node
// Builds the private Kordrun release tarball: dist/kordrun-<version>.tgz plus the sidecar dist/kordrun-<version>.tgz.json,
// and prints one JSON line. Run through npm (npm run release:pack); it never publishes and never contacts a registry.
// Steps (plan revision 2, D5): stage the packed file set normalized to LF without BOM; read the file list with
// npm pack --dry-run; compute release_hash over the source map plus the {compat, collector_version} identity entry
// (review m1); set the version to <base>.r<hash12>; build the plugin
// inside the stage and store it as claude-plugin/; write kordrun-release.json; check the dry-run list equals the
// manifest; npm pack; verify the tarball.
import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as collector from '../tools/workflow/collector.mjs';
import { buildPlugin, renameWithRetry, verifyPlugin } from './plugin-package.mjs';
import { COMPAT } from '../tools/cli/compat.mjs';
import { KordrunError, fromPluginError } from '../tools/cli/errors.mjs';
import {
  MANIFEST_NAME, MAX_FILE_BYTES, PLUGIN_DIR, buildManifest, canonicalPackageJson, canonicalText, collectorVersionFromBytes, computeSourceMap,
  identityText, releaseHash, releaseIdentity, releaseVersion, serializeManifest, sha256, sha256File, verifyPackage, walkFiles,
} from '../tools/cli/release.mjs';
import { checkTarball } from '../tools/cli/tar.mjs';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const LIFECYCLE = ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack', 'preversion', 'version', 'postversion'];
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

class PackError extends Error {
  constructor(reason, message) { super(message); this.reason = reason; }
}
const refuse = (reason, message) => { throw new PackError(reason, message); };

// npm runs with an empty user config, a private cache and an unreachable registry, offline and without scripts.
function npmEnv(work) {
  const overrides = {
    npm_config_userconfig: join(work, 'empty.npmrc'), npm_config_globalconfig: join(work, 'empty-global.npmrc'), npm_config_cache: join(work, 'npm-cache'), npm_config_registry: 'http://127.0.0.1:1',
    npm_config_offline: 'true', npm_config_ignore_scripts: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
  };
  const lower = new Set(Object.keys(overrides));
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !lower.has(key.toLowerCase())));
  return { ...env, ...overrides };
}

function npm(args, cwd, env) {
  const result = spawnSync(process.execPath, [process.env.npm_execpath, ...args], { cwd, env, encoding: 'utf8', timeout: 180000, maxBuffer: 64 * 1024 * 1024 });
  if (result.error) throw result.error;
  if (result.status !== 0) refuse('npm-failed', 'npm ' + args.join(' ') + ' failed (exit ' + result.status + '): ' + (result.stderr || '').trim().split('\n').slice(-5).join(' | '));
  return result.stdout;
}

function packList(cwd, env) {
  const [packed] = JSON.parse(npm(['pack', '--dry-run', '--json', '--ignore-scripts', '--offline'], cwd, env));
  return packed.files.map(item => item.path.replace(/\\/g, '/')).sort(byCodePoint);
}

const sameList = (a, b) => a.length === b.length && a.every((name, i) => name === b[i]);
function difference(a, b) {
  const set = new Set(b);
  return a.filter(name => !set.has(name));
}

function readBase(root) {
  const text = canonicalText(readFileSync(join(root, 'package.json')));
  if (text === null) refuse('package-invalid', 'package.json is not UTF-8 text.');
  const pkg = JSON.parse(text);
  if (pkg.name !== 'kordrun' || pkg.private !== true) refuse('package-invalid', 'package.json must name kordrun and stay private: true.');
  if (typeof pkg.version !== 'string' || !/^[0-9A-Za-z.+-]{1,48}$/.test(pkg.version) || /\.r[0-9a-f]{12}$/.test(pkg.version)) {
    refuse('package-invalid', 'package.json version must be a plain base version (no .r<hash> suffix).');
  }
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies', 'bundledDependencies']) {
    if (pkg[field] !== undefined) refuse('package-invalid', 'package.json must not declare ' + field + '.');
  }
  for (const hook of LIFECYCLE) if (pkg.scripts?.[hook] !== undefined) refuse('package-invalid', 'package.json must not declare the lifecycle script ' + hook + '.');
  return pkg.version;
}

function stageFiles(root, list, stage) {
  for (const name of list) {
    const bytes = readFileSync(join(root, name));
    if (bytes.length > MAX_FILE_BYTES) refuse('source-invalid', name + ' is larger than 2 MiB; a release ships text files only.');
    const text = canonicalText(bytes);
    if (text === null) refuse('source-invalid', name + ' is not UTF-8 text without NUL; a release ships text files only.');
    mkdirSync(dirname(join(stage, name)), { recursive: true });
    writeFileSync(join(stage, name), text, { flag: 'wx' });
  }
}

export function releaseSummary({ manifest, sha256 }) {
  const { version, base_version, release_hash, plugin, collector, files } = manifest;
  return {
    schema_version: 1, kind: 'kordrun-release-tarball', file: 'kordrun-' + version + '.tgz', version, base_version, release_hash,
    plugin_version: plugin.version, plugin_source_hash: plugin.source_hash, collector_version: collector.version,
    tarball_sha256: sha256, file_count: Object.keys(files).length + 1,
  };
}

export function buildRelease(root = sourceRoot) {
  if (!process.env.npm_execpath) refuse('usage', 'Run this through npm run release:pack.');
  const baseVersion = readBase(root);
  const dist = join(root, 'dist');
  const stagingRoot = join(dist, 'release-staging');
  const work = join(stagingRoot, randomUUID());
  const stage = join(work, 'package');
  mkdirSync(stage, { recursive: true });
  try {
    writeFileSync(join(work, 'empty.npmrc'), '');
    writeFileSync(join(work, 'empty-global.npmrc'), '');
    const env = npmEnv(work);

    // 1-2. Stage the packed file set, normalized, and read the stage's own file list.
    const sourceList = packList(root, env);
    const generated = sourceList.filter(name => name === MANIFEST_NAME || name === PLUGIN_DIR || name.startsWith(PLUGIN_DIR + '/'));
    if (generated.length) refuse('source-invalid', 'The checkout already contains generated release files (' + generated.slice(0, 3).join(', ') + '); remove them.');
    stageFiles(root, sourceList, stage);
    const stageList = packList(stage, env);
    if (!sameList(stageList, sourceList)) refuse('pack-list-differs', 'The staged file list differs from the checkout file list: ' + [...difference(stageList, sourceList), ...difference(sourceList, stageList)].slice(0, 5).join(', ') + '.');

    // Collector identity (F-05) of the staged app files; both implementations of the algorithm must agree.
    const appFiles = [...collector.COLLECTOR_APP_FILES];
    const collectorDir = join(stage, 'tools', 'workflow');
    const collectorFiles = Object.fromEntries(appFiles.map(name => [name, sha256File(join(collectorDir, name))]));
    const collectorVersion = collector.collectorVersion(collectorDir);
    if (collectorVersionFromBytes(name => readFileSync(join(collectorDir, name))) !== collectorVersion) {
      refuse('internal', 'release.mjs and collector.mjs compute different collector versions; keep the F-05 algorithm identical in both.');
    }
    const identity = { compat: COMPAT, collector_version: collectorVersion };

    // 3-5. Source map (with the {compat, collector_version} identity entry), release_hash and the release version.
    const hash = releaseHash(computeSourceMap(stage, stageList, { baseVersion, identity }));
    const version = releaseVersion(baseVersion, hash);
    const pkgPath = join(stage, 'package.json');
    const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
    pkg.version = version;
    const pkgText = JSON.stringify(pkg, null, 2) + '\n';
    if (canonicalPackageJson(pkgText, baseVersion) !== computeSourceMap(stage, ['package.json'], { baseVersion }).get('package.json')) {
      refuse('internal', 'The staged package.json projection changed when the version was set.');
    }
    writeFileSync(pkgPath, pkgText);

    // 6. The plugin is built inside the stage (embedding the release version) and stored as claude-plugin/.
    let plugin;
    try {
      const built = buildPlugin({ root: stage, output: join(work, 'plugin-build') });
      renameWithRetry(built.destination, join(stage, PLUGIN_DIR));
      plugin = verifyPlugin(join(stage, PLUGIN_DIR));
    } catch (error) { throw fromPluginError(error, 'Plugin build in the release stage: '); }

    // 7. kordrun-release.json, with per-file hashes of the stored bytes and the collector identity.
    const { files: stagedFiles, irregular } = walkFiles(stage);
    if (irregular.length) refuse('source-invalid', 'The stage contains links or special files: ' + irregular.slice(0, 3).join(', ') + '.');
    const files = Object.fromEntries(stagedFiles.map(name => [name, sha256File(join(stage, name))]));
    const manifest = buildManifest({ version, baseVersion, hash, files, plugin, collector: { version: collectorVersion, files: collectorFiles }, compat: COMPAT });
    if (identityText(releaseIdentity(manifest)) !== identityText(identity)) refuse('internal', 'The manifest compat or collector version differs from the hashed identity.');
    writeFileSync(join(stage, MANIFEST_NAME), serializeManifest(manifest), { flag: 'wx' });

    // 8. The packed file list must equal the manifest (A6: npm must keep every claude-plugin/ file).
    const finalList = packList(stage, env);
    const expected = [...Object.keys(manifest.files), MANIFEST_NAME].sort(byCodePoint);
    if (!sameList(finalList, expected)) {
      refuse('pack-list-differs', 'npm would pack a different file set than kordrun-release.json lists (missing: ' + difference(expected, finalList).slice(0, 5).join(', ')
        + '; extra: ' + difference(finalList, expected).slice(0, 5).join(', ') + ').');
    }
    verifyPackage(stage);

    // 9. Pack and verify the tarball itself.
    mkdirSync(dist, { recursive: true });
    const [packed] = JSON.parse(npm(['pack', '--json', '--ignore-scripts', '--offline', '--pack-destination', dist], stage, env));
    const filename = packed.filename.replace(/^.*[\\/]/, '');
    if (filename !== 'kordrun-' + version + '.tgz') refuse('internal', 'npm named the tarball ' + filename + ' instead of kordrun-' + version + '.tgz.');
    const tarball = join(dist, filename);
    const checked = checkTarball(tarball);
    if (checked.manifest.release_hash !== hash || sha256(JSON.stringify(checked.manifest)) !== sha256(JSON.stringify(manifest))) refuse('internal', 'The packed manifest differs from the staged one.');

    const summary = releaseSummary(checked);
    writeFileSync(tarball + '.json', JSON.stringify(summary, null, 2) + '\n');
    return { ...summary, tarball: 'dist/' + filename, sidecar: 'dist/' + filename + '.json' };
  } finally {
    rmSync(work, { recursive: true, force: true, maxRetries: 5 });
    try { if (readdirSync(stagingRoot).length === 0) rmdirSync(stagingRoot); } catch { /* already gone */ }
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  try {
    process.stdout.write(JSON.stringify(buildRelease()) + '\n');
  } catch (error) {
    const converted = fromPluginError(error);
    const reason = converted instanceof KordrunError || converted instanceof PackError ? converted.reason : 'unexpected';
    const message = converted instanceof KordrunError || converted instanceof PackError ? converted.message : String(converted?.stack ?? converted);
    process.stderr.write('kordrun-release-pack: ' + reason + ': ' + message + '\n');
    process.exitCode = 1;
  }
}
