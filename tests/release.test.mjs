// The release pack and its verification (AC-01, AC-03 library parts, AC-17 rebuild equality, AC-25, and the AC-02 identity
// rules as far as one machine can show them): scripts/release-pack.mjs builds real tarballs from a COPY of the checkout's
// package files (the checkout's dist/ is never touched); tools/cli/release.mjs verifies and stores them.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import {
  CLI_EXIT, HEX64, REPO, assertRefused, buildRelease, copyPackage, copyPackageFiles, createWorld, extractTarball, importProduct, npmEnvironment, packageRoot,
  readJson, rebuildRelease, runCli, runNpm, sha256, snapshotTree, tarballEntries, workspace,
} from './kordrun-fixtures.mjs';

const release = await importProduct('tools/cli/release.mjs');
const plugin = await importProduct('scripts/plugin-package.mjs');
const { checkTarball } = await importProduct('tools/cli/tar.mjs');
const { COMPAT } = await importProduct('tools/cli/compat.mjs');
const { collectorVersion } = await importProduct('tools/workflow/collector.mjs');

const refused = (reason, run, component) => assert.throws(run, error => {
  assert.equal(error.reason, reason, error.message);
  if (component) assert.equal(error.component, component);
  assert.ok(!/[A-Za-z]:\\|\/tmp\/|\/home\//.test(error.message), 'no absolute path in: ' + error.message);
  return true;
});
const manifestOf = entries => JSON.parse(entries.get('kordrun-release.json').toString('utf8'));
const FORBIDDEN = /(^|\/)(?:node_modules|dist|\.git|\.dayflow|\.kordrun)(?:\/|$)|^\.claude(?:\/|$)|^docs\/tasks\/|^scripts\/acceptance\/|(^|\/)(?:\.env(?:\..*)?|settings\.local\.json|hosts\.yml|.*\.tgz)$/;

// --------------------------------------------------------------------------------------------------
// AC-01: the pack output
// --------------------------------------------------------------------------------------------------
test('release:pack prints one JSON line, writes the tarball and the sidecar, and the sidecar agrees with the line and the bytes', async () => {
  const build = buildRelease('base');
  assert.match(build.version, /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?\.r[0-9a-f]{12}$/);
  assert.match(build.release_hash, HEX64);
  assert.equal(build.version.slice(-12), build.release_hash.slice(0, 12), 'the version ends in r + the first 12 characters of release_hash');
  assert.match(build.tarball_sha256, HEX64);
  assert.ok(build.tgz.endsWith('kordrun-' + build.version + '.tgz'), build.tgz);
  assert.equal(build.sidecar, build.tgz + '.json');
  for (const key of ['version', 'release_hash', 'tarball_sha256', 'file_count']) assert.deepEqual(build.info[key], build.stdout[key], key);
  assert.equal(build.info.tarball_sha256, sha256(readFileSync(build.tgz)), 'the sidecar hash is the hash of this file');
  const entries = await tarballEntries('base');
  assert.equal(build.info.file_count, entries.size, 'file_count counts the files in the tarball');
  if (build.stdout.plugin_source_hash !== undefined) assert.match(build.stdout.plugin_source_hash, HEX64);
});

test('the packed package.json is private, has no lifecycle scripts or dependencies, and names the kordrun bin', async () => {
  const build = buildRelease('base');
  const entries = await tarballEntries('base');
  const pkg = JSON.parse(entries.get('package.json').toString('utf8'));
  assert.equal(pkg.name, 'kordrun');
  assert.equal(pkg.private, true);
  assert.equal(pkg.version, build.version);
  assert.deepEqual(pkg.bin, { kordrun: 'bin/kordrun.mjs' });
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepack', 'postpack', 'prepublish', 'prepublishOnly']) assert.equal(pkg.scripts?.[hook], undefined, hook);
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundledDependencies', 'bundleDependencies']) assert.equal(pkg[field], undefined, field);
  assert.equal(pkg.engines.node, '>=' + COMPAT.node_min);
});

test('the tarball ships the CLI, the collector, the prebuilt plugin and the manifest, and none of the excluded material', async () => {
  const entries = await tarballEntries('base');
  const names = [...entries.keys()];
  for (const required of ['kordrun-release.json', 'package.json', 'bin/kordrun.mjs', 'tools/cli/main.mjs', 'tools/cli/lifecycle.mjs', 'tools/cli/state.mjs', 'tools/cli/release.mjs',
    'tools/cli/tar.mjs', 'tools/cli/compat.mjs', 'tools/cli/errors.mjs', 'tools/workflow/collector.mjs', 'tools/workflow/agent-audit.mjs', 'scripts/plugin-package.mjs',
    'claude-plugin/kordrun-install.json', 'claude-plugin/package.json', 'claude-plugin/.claude-plugin/plugin.json', 'claude-plugin/tools/workflow/plugin-runtime.mjs',
    'plugin/.claude-plugin/plugin.json']) assert.ok(names.includes(required), required + ' is in the tarball');
  for (const name of names) assert.ok(!FORBIDDEN.test(name), 'excluded material in the tarball: ' + name);
  assert.ok(!names.some(name => name.startsWith('scripts/acceptance/')), 'the opt-in acceptance script is not packaged');
});

test('the release tarball, with its embedded plugin and collector files, has no service/ path, no node_modules and no pg import', async () => {
  const entries = await tarballEntries('base');
  const names = [...entries.keys()];
  assert.deepEqual(names.filter(name => /(^|\/)service\//.test(name) && !/^(?:tests|docs|plugin|claude-plugin)\//.test(name)), [], 'no service/ package path');
  assert.deepEqual(names.filter(name => /^service\//.test(name) || /(^|\/)node_modules(\/|$)/.test(name)), []);
  // The patterns are assembled so that this file, which ships in the tarball, does not match itself.
  const quoted = "['\"]" + 'pg' + "['\"]";
  const imports = [new RegExp('\\bfrom\\s*' + quoted), new RegExp('\\bimport\\s*\\(\\s*' + quoted), new RegExp('\\brequire\\s*\\(\\s*' + quoted)];
  const offenders = [];
  for (const [name, bytes] of entries) {
    if (!/\.(?:mjs|js|cjs)$/.test(name)) continue;
    const text = bytes.toString('utf8');
    if (imports.some(pattern => pattern.test(text))) offenders.push(name);
  }
  assert.deepEqual(offenders, [], 'a shipped file imports pg');
});

test('every text file in the tarball is stored LF-only without a BOM (AC-02 normalization)', async () => {
  const entries = await tarballEntries('base');
  for (const [name, bytes] of entries) {
    if (!/\.(?:mjs|json|md|yml|yaml)$/.test(name)) continue;
    const text = bytes.toString('utf8');
    assert.ok(!text.includes('\r'), name + ' has a CR');
    assert.ok(text.charCodeAt(0) !== 0xfeff, name + ' has a BOM');
  }
});

test('the manifest has the settled schema and matches the tarball: files, hashes, compat, plugin and collector identities', async () => {
  const build = buildRelease('base');
  const entries = await tarballEntries('base');
  const manifest = manifestOf(entries);
  assert.equal(manifest.schema_version, 1);
  assert.equal(manifest.kind, 'kordrun-release');
  assert.equal(manifest.name, 'kordrun');
  assert.equal(manifest.version, build.version);
  assert.equal(manifest.base_version, build.version.replace(/\.r[0-9a-f]{12}$/, ''));
  assert.equal(manifest.release_hash, build.release_hash);
  assert.equal(manifest.digest_algorithm, 'canonical-lf-v1');
  assert.deepEqual(JSON.parse(JSON.stringify(manifest.compat)), JSON.parse(JSON.stringify(COMPAT)));
  // files: every packed file except the manifest itself, with the sha256 of the stored bytes.
  assert.deepEqual(Object.keys(manifest.files).sort(), [...entries.keys()].filter(name => name !== 'kordrun-release.json').sort());
  for (const [name, digest] of Object.entries(manifest.files)) assert.equal(sha256(entries.get(name)), digest, name);
  // source_files: everything except claude-plugin/** and the manifest.
  assert.deepEqual(manifest.source_files, Object.keys(manifest.files).filter(name => !name.startsWith('claude-plugin/')).sort());
  // plugin: built inside the release, bound by hash and by the version embedded in it.
  assert.equal(manifest.plugin.dir, 'claude-plugin');
  assert.match(manifest.plugin.source_hash, HEX64);
  assert.ok(manifest.plugin.version.endsWith('.' + manifest.plugin.source_hash.slice(0, 12)));
  assert.equal(manifest.plugin.install_record_sha256, manifest.files['claude-plugin/kordrun-install.json']);
  assert.equal(JSON.parse(entries.get('claude-plugin/package.json').toString('utf8')).version, manifest.version, 'the plugin embeds the release version');
  if (build.stdout.plugin_source_hash !== undefined) assert.equal(build.stdout.plugin_source_hash, manifest.plugin.source_hash);
  // collector: F-05 version and per-file hashes of the packed app files.
  assert.match(manifest.collector.version, /^1\.1\.0\+[0-9a-f]{12}$/);
  assert.deepEqual(Object.keys(manifest.collector.files).sort(), ['agent-audit.mjs', 'audit-store.mjs', 'claude-settings.mjs', 'collector-windows.mjs', 'collector.mjs', 'config-json.mjs', 'machine-local.mjs']);
  for (const [name, digest] of Object.entries(manifest.collector.files)) assert.equal(digest, sha256(entries.get('tools/workflow/' + name)), name);
});

test('release_hash is the canonical digest of the LF/no-BOM source map, and the collector id is the one of the packed app files', async () => {
  const build = buildRelease('base');
  const root = await packageRoot('base');
  const manifest = readJson(join(root, 'kordrun-release.json'));
  // Decision 005 (m1): the compat record and the collector version are bound into the hash through a synthetic identity entry.
  const map = release.computeSourceMap(root, manifest.source_files, { baseVersion: manifest.base_version, identity: release.releaseIdentity(manifest) });
  assert.deepEqual([...map.keys()].filter(name => name !== release.IDENTITY_ENTRY).sort(), manifest.source_files);
  assert.ok(map.has(release.IDENTITY_ENTRY), 'the identity entry is part of the hashed map');
  assert.ok([...map.keys()].every(name => !name.startsWith('claude-plugin/') && name !== 'kordrun-release.json'));
  // Without the identity entry the hash differs: compat and collector_version are bound, not decorative.
  assert.notEqual(plugin.canonicalDigest(release.computeSourceMap(root, manifest.source_files, { baseVersion: manifest.base_version })), manifest.release_hash);
  assert.equal(plugin.canonicalDigest(map), manifest.release_hash);
  assert.equal(release.releaseHash(map), build.release_hash);
  assert.equal(collectorVersion(join(root, 'tools', 'workflow')), manifest.collector.version);
  assert.equal(build.stdout.collector_version === undefined || build.stdout.collector_version === manifest.collector.version, true);
});

test('the file map npm reports for the packed package equals the manifest (dry-run equality)', async () => {
  const root = await packageRoot('base');
  const manifest = readJson(join(root, 'kordrun-release.json'));
  const result = runNpm(['pack', '--dry-run', '--json', '--ignore-scripts', '--offline'], { cwd: root, env: npmEnvironment(join(workspace(), 'npm-dry')) });
  assert.equal(result.status, 0, result.stderr);
  const listed = JSON.parse(result.stdout)[0].files.map(item => item.path).sort();
  assert.deepEqual(listed, [...Object.keys(manifest.files), 'kordrun-release.json'].sort());
});

// --------------------------------------------------------------------------------------------------
// AC-17 / AC-02: identity
// --------------------------------------------------------------------------------------------------
test('a rebuild from the installed package reproduces the release plugin_source_hash (AC-17), and verifyPlugin accepts the packed plugin', async t => {
  const root = await packageRoot('base');
  const manifest = readJson(join(root, 'kordrun-release.json'));
  const verified = plugin.verifyPlugin(join(root, 'claude-plugin'));
  assert.equal(verified.source_hash, manifest.plugin.source_hash);
  assert.equal(verified.version, manifest.plugin.version);
  assert.equal(verified.install_record_sha256, manifest.plugin.install_record_sha256);
  const out = tempDir(t, 'kordrun-release-');
  const rebuilt = plugin.buildPlugin({ root, output: join(out, 'artifact') });
  assert.equal(rebuilt.source_hash, manifest.plugin.source_hash);
  assert.equal(rebuilt.version, manifest.plugin.version);
  assert.equal(rebuilt.file_count, verified.file_count);
});

test('building the same content again from another directory gives the same version, release_hash and plugin_source_hash', () => {
  const first = buildRelease('base');
  const second = rebuildRelease('base');
  assert.notEqual(first.root, second.root);
  assert.equal(second.version, first.version);
  assert.equal(second.release_hash, first.release_hash);
  assert.equal(second.stdout.plugin_source_hash, first.stdout.plugin_source_hash);
  assert.equal(second.stdout.collector_version, first.stdout.collector_version);
  // Tarball byte equality is recorded, not required (assumption A2): only each build's own sha256 must match its file.
  assert.equal(sha256(readFileSync(second.tgz)), second.tarball_sha256);
});

test('CRLF line endings and BOMs in the sources do not change the release identity (AC-02 on one machine)', () => {
  const base = buildRelease('base');
  const crlf = buildRelease('crlf');
  assert.equal(crlf.release_hash, base.release_hash);
  assert.equal(crlf.version, base.version);
  assert.equal(crlf.stdout.plugin_source_hash, base.stdout.plugin_source_hash);
  assert.equal(crlf.stdout.collector_version, base.stdout.collector_version);
});

test('different content gives a different identity: a changed collector file changes release_hash, plugin_source_hash and the collector id', () => {
  const base = buildRelease('base');
  const t2 = buildRelease('t2');
  assert.notEqual(t2.release_hash, base.release_hash);
  assert.notEqual(t2.version, base.version);
  assert.notEqual(t2.stdout.collector_version, base.stdout.collector_version, 'T2 changes an APP_FILES file');
  assert.notEqual(t2.stdout.plugin_source_hash, base.stdout.plugin_source_hash, 'the plugin embeds the release version');
  assert.ok(t2.version.startsWith(base.version.replace(/\.r[0-9a-f]{12}$/, '').replace(/\d+$/, n => String(Number(n) + 1))), 'T2 has the next base version');
});

// --------------------------------------------------------------------------------------------------
// AC-03 library parts: verifyPackage and readManifest on a copy of the installed package
// --------------------------------------------------------------------------------------------------
async function packageCopy(t, name = 'base') {
  const dir = tempDir(t, 'kordrun-release-');
  const root = await copyPackage(name, join(dir, 'pkg'));
  return { dir, root, manifest: () => readJson(join(root, 'kordrun-release.json')), save: manifest => writeFileSync(join(root, 'kordrun-release.json'), JSON.stringify(manifest, null, 2) + '\n') };
}

test('verifyPackage accepts the installed package, returns the manifest and file count, and enforces an expected release hash', async t => {
  const build = buildRelease('base');
  const copy = await packageCopy(t);
  const verified = release.verifyPackage(copy.root);
  assert.equal(verified.manifest.release_hash, build.release_hash);
  assert.equal(verified.file_count, build.info.file_count);
  assert.equal(release.verifyPackage(copy.root, { expectHash: build.release_hash }).manifest.version, build.version);
  assert.equal(release.verifyPackage(copy.root, { expectHash: build.release_hash.toUpperCase() }).manifest.version, build.version);
  refused('release-mismatch', () => release.verifyPackage(copy.root, { expectHash: '0'.repeat(64) }), 'release');
  refused('usage', () => release.verifyPackage(copy.root, { expectHash: 'abc' }));
});

test('verifyPackage names what changed: content-changed, missing-files, unowned-files', async t => {
  const copy = await packageCopy(t);
  const file = join(copy.root, 'tools', 'workflow', 'audit-report.mjs');
  const saved = readFileSync(file);
  appendFileSync(file, '// edited after install\n');
  refused('content-changed', () => release.verifyPackage(copy.root), 'release');
  writeFileSync(file, saved.toString('utf8').replace(/\n/g, '\r\n'));
  refused('content-changed', () => release.verifyPackage(copy.root), 'release');
  rmSync(file);
  refused('missing-files', () => release.verifyPackage(copy.root), 'release');
  writeFileSync(file, saved);
  release.verifyPackage(copy.root);
  writeFileSync(join(copy.root, 'tools', 'workflow', 'unlisted.mjs'), 'export {};\n');
  refused('unowned-files', () => release.verifyPackage(copy.root), 'release');
  rmSync(join(copy.root, 'tools', 'workflow', 'unlisted.mjs'));
  mkdirSync(join(copy.root, 'claude-plugin', 'extra'));
  writeFileSync(join(copy.root, 'claude-plugin', 'extra', 'x.md'), 'x\n');
  refused('unowned-files', () => release.verifyPackage(copy.root));
});

test('verifyPackage recomputes release_hash: a consistently edited source is release-mismatch, an edited packed plugin is a plugin refusal', async t => {
  const copy = await packageCopy(t);
  const source = join(copy.root, 'AGENTS.md');
  const edited = readFileSync(source, 'utf8') + '\nA consistent but different line.\n';
  writeFileSync(source, edited);
  const manifest = copy.manifest();
  manifest.files['AGENTS.md'] = sha256(edited);
  copy.save(manifest);
  refused('release-mismatch', () => release.verifyPackage(copy.root), 'release');
  // A fresh copy: the plugin is edited and the per-file hash updated, so only the plugin's own record catches it.
  const other = await packageCopy(t);
  const readme = join(other.root, 'claude-plugin', 'README.md');
  const text = readFileSync(readme, 'utf8') + '\nedited\n';
  writeFileSync(readme, text);
  const second = other.manifest();
  second.files['claude-plugin/README.md'] = sha256(text);
  other.save(second);
  refused('content-changed', () => release.verifyPackage(other.root), 'plugin');
});

test('readManifest: null without a manifest, a validated object with one, release-manifest-invalid otherwise; verifyPackage without a manifest is release-manifest-missing', async t => {
  assert.equal(release.readManifest(REPO), null, 'a checkout has no manifest');
  const copy = await packageCopy(t);
  assert.equal(release.readManifest(copy.root).release_hash, buildRelease('base').release_hash);
  const mutations = {
    'not JSON': () => 'not json',
    'an array': () => '[]',
    'another kind': manifest => JSON.stringify({ ...manifest, kind: 'other' }),
    'another schema': manifest => JSON.stringify({ ...manifest, schema_version: 2 }),
    'a version that is not base.r<hash>': manifest => JSON.stringify({ ...manifest, version: manifest.base_version + '.rabcdefabcdef' }),
    'an unknown field': manifest => JSON.stringify({ ...manifest, surprise: true }),
    'a missing field': manifest => JSON.stringify({ ...manifest, collector: undefined }),
    'a file hash that is not sha256': manifest => JSON.stringify({ ...manifest, files: { ...manifest.files, 'package.json': 'zz' } }),
  };
  const original = copy.manifest();
  for (const [label, change] of Object.entries(mutations)) {
    writeFileSync(join(copy.root, 'kordrun-release.json'), change(original));
    refused('release-manifest-invalid', () => release.readManifest(copy.root), 'release');
    refused('release-manifest-invalid', () => release.verifyPackage(copy.root));
    assert.ok(label);
  }
  rmSync(join(copy.root, 'kordrun-release.json'));
  assert.equal(release.readManifest(copy.root), null);
  refused('release-manifest-missing', () => release.verifyPackage(copy.root), 'release');
});

// --------------------------------------------------------------------------------------------------
// The release store: stageRelease, readRelease, listReleases, deleteRelease
// --------------------------------------------------------------------------------------------------
test('stageRelease writes <home>/releases/<version>/{plugin, collector, release.json}, verified, with no staging leftovers', async t => {
  const root = await packageRoot('base');
  const home = join(tempDir(t, 'kordrun-release-'), 'home');
  const build = buildRelease('base');
  const staged = release.stageRelease(root, home);
  assert.equal(staged.version, build.version);
  assert.equal(staged.dir, join(home, 'releases', build.version));
  assert.equal(staged.unchanged, false);
  assert.equal(staged.manifest.release_hash, build.release_hash);
  assert.equal(staged.manifest.tarball, null);
  assert.deepEqual(readdirSync(staged.dir).sort(), ['collector', 'plugin', 'release.json']);
  assert.deepEqual(readdirSync(join(home, 'releases')), [build.version], 'no .staging-* entries remain');
  const record = readJson(join(staged.dir, 'release.json'));
  assert.equal(record.release_hash, build.release_hash);
  assert.ok(Number.isFinite(Date.parse(record.staged_at)));
  const manifest = readJson(join(root, 'kordrun-release.json'));
  for (const [name, digest] of Object.entries(manifest.collector.files)) assert.equal(sha256(readFileSync(join(staged.dir, 'collector', name))), digest, name);
  const verified = plugin.verifyPlugin(join(staged.dir, 'plugin'));
  assert.equal(verified.source_hash, manifest.plugin.source_hash);
  assert.equal(release.readRelease(home, build.version).manifest.release_hash, build.release_hash);
  assert.deepEqual(release.listReleases(home), [{ version: build.version, release_hash: build.release_hash, has_tarball: false }]);
});

test('stageRelease is idempotent: a second call verifies the stored copy, changes nothing and reports unchanged', async t => {
  const root = await packageRoot('base');
  const home = join(tempDir(t, 'kordrun-release-'), 'home');
  const first = release.stageRelease(root, home);
  const before = snapshotTree(home);
  const again = release.stageRelease(root, home);
  assert.equal(again.unchanged, true);
  assert.equal(again.version, first.version);
  assert.deepEqual(snapshotTree(home), before);
});

test('stageRelease keeps a verified tarball next to the release, adds one later, and refuses a tarball of another release', async t => {
  const root = await packageRoot('base');
  const build = buildRelease('base');
  const other = buildRelease('t2');
  const dir = tempDir(t, 'kordrun-release-');
  const withTarball = release.stageRelease(root, join(dir, 'with'), { tarball: build.tgz });
  assert.equal(withTarball.manifest.tarball.file, 'kordrun-' + build.version + '.tgz');
  assert.equal(withTarball.manifest.tarball.sha256, build.tarball_sha256);
  assert.equal(sha256(readFileSync(join(withTarball.dir, withTarball.manifest.tarball.file))), build.tarball_sha256);
  assert.equal(release.listReleases(join(dir, 'with'))[0].has_tarball, true);
  const later = join(dir, 'later');
  assert.equal(release.stageRelease(root, later).manifest.tarball, null);
  const added = release.stageRelease(root, later, { tarball: build.tgz });
  assert.equal(added.unchanged, false);
  assert.equal(added.manifest.tarball.sha256, build.tarball_sha256);
  assert.equal(release.readRelease(later, build.version).manifest.tarball.sha256, build.tarball_sha256);
  const differs = join(dir, 'differs');
  refused('tarball-release-differs', () => release.stageRelease(root, differs, { tarball: other.tgz }), 'release');
  assert.ok(!existsSync(join(differs, 'releases', build.version)), 'nothing was staged');
  assert.deepEqual(existsSync(join(differs, 'releases')) ? readdirSync(join(differs, 'releases')) : [], []);
});

test('stageRelease refuses a package that fails verification and leaves no folder or staging leftover', async t => {
  const copy = await packageCopy(t);
  appendFileSync(join(copy.root, 'tools', 'workflow', 'audit-report.mjs'), '// edited\n');
  const home = join(copy.dir, 'home');
  refused('content-changed', () => release.stageRelease(copy.root, home));
  const releases = join(home, 'releases');
  assert.deepEqual(existsSync(releases) ? readdirSync(releases) : [], []);
});

test('a damaged stored release is release-store-invalid for stageRelease and readRelease; unknown versions are release-not-retained', async t => {
  const root = await packageRoot('base');
  const build = buildRelease('base');
  const home = join(tempDir(t, 'kordrun-release-'), 'home');
  const staged = release.stageRelease(root, home);
  const stored = join(staged.dir, 'collector', 'collector.mjs');
  const saved = readFileSync(stored);
  appendFileSync(stored, '// tampered\n');
  refused('release-store-invalid', () => release.readRelease(home, build.version), 'release');
  refused('release-store-invalid', () => release.stageRelease(root, home));
  writeFileSync(stored, saved);
  assert.equal(release.readRelease(home, build.version).manifest.release_hash, build.release_hash);
  refused('release-not-retained', () => release.readRelease(home, '9.9.9'), 'release');
  refused('release-not-retained', () => release.readRelease(home, '../escape'));
  rmSync(join(staged.dir, 'plugin', 'README.md'));
  refused('release-store-invalid', () => release.readRelease(home, build.version));
});

test('listReleases ignores staging folders and folders Kordrun did not write; deleteRelease removes only a folder that has release.json', async t => {
  const root = await packageRoot('base');
  const build = buildRelease('base');
  const home = join(tempDir(t, 'kordrun-release-'), 'home');
  assert.deepEqual(release.listReleases(home), [], 'no home yet');
  const staged = release.stageRelease(root, home);
  mkdirSync(join(home, 'releases', '.staging-' + '0'.repeat(8)));
  mkdirSync(join(home, 'releases', '7.7.7'));
  writeFileSync(join(home, 'releases', '7.7.7', 'note.txt'), 'not a release\n');
  assert.deepEqual(release.listReleases(home).map(item => item.version), [build.version]);
  refused('release-store-invalid', () => release.deleteRelease(home, '7.7.7'));
  assert.ok(existsSync(join(home, 'releases', '7.7.7', 'note.txt')), 'a folder without release.json is never deleted');
  refused('release-not-retained', () => release.deleteRelease(home, '8.8.8'));
  release.deleteRelease(home, build.version);
  assert.ok(!existsSync(staged.dir));
  assert.deepEqual(release.listReleases(home), []);
});

// --------------------------------------------------------------------------------------------------
// AC-25: a pack:local archive is not a release
// --------------------------------------------------------------------------------------------------
async function packLocal(t) {
  const copy = copyPackageFiles('packlocal');
  const run = spawnSync(process.execPath, [join(copy, 'scripts', 'pack.mjs')], { cwd: copy, env: npmEnvironment(join(workspace(), 'npm-local')), encoding: 'utf8', timeout: 120000, windowsHide: true });
  assert.equal(run.status, 0, run.stderr);
  const tarballs = readdirSync(join(copy, 'dist')).filter(name => name.endsWith('.tgz'));
  assert.equal(tarballs.length, 1);
  const tgz = join(copy, 'dist', tarballs[0]);
  const root = await extractTarball(tgz, join(tempDir(t, 'kordrun-release-'), 'pkg'));
  return { copy, tgz, root };
}

test('AC-25: a pack:local archive has no manifest: the library says release-manifest-missing and the CLI says released:false and refuses init and check', { timeout: 300000 }, async t => {
  const local = await packLocal(t);
  assert.equal(existsSync(join(local.root, 'kordrun-release.json')), false);
  assert.equal(release.readManifest(local.root), null);
  refused('release-manifest-missing', () => release.verifyPackage(local.root), 'release');
  refused('release-manifest-missing', () => checkTarball(local.tgz), 'release');
  const world = await createWorld(t);
  const version = await runCli(world, local.root, ['version']);
  assert.equal(version.code, CLI_EXIT.OK, version.text);
  assert.equal(version.result.cli.released, false);
  assert.equal(version.result.cli.release_hash, null);
  const before = world.snapshot();
  const init = await runCli(world, local.root, world.initArgs('--no-collector'));
  assertRefused(init, 'release-manifest-missing', { component: 'release' });
  assert.deepEqual(world.snapshot(), before, 'nothing changed, no home was created');
  assert.equal(existsSync(world.home), false);
  const check = await runCli(world, local.root, ['check', local.tgz]);
  assertRefused(check, 'release-manifest-missing', { component: 'release' });
  const verify = await runCli(world, local.root, ['verify', '--release-hash', '0'.repeat(64)]);
  assertRefused(verify, 'release-manifest-missing', { component: 'release' });
  // Read-only commands still work without a manifest.
  const status = await runCli(world, local.root, ['status', '--home', world.home]);
  assert.equal(status.code, CLI_EXIT.NOT_INSTALLED, status.text);
});
