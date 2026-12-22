// Kordrun release identity, package verification and the per-home release store.
// Dependency-free (node: built-ins only). Errors are KordrunError {reason, component, message}; messages never
// contain absolute paths.
//
// Release identity (plan revision 2, D5): the source map holds every packed file except claude-plugin/** and
// kordrun-release.json, read as strict UTF-8 with the BOM stripped and CRLF turned into LF, with package.json
// replaced by its canonical projection at the base version, plus one synthetic entry ':release-identity' holding the
// stable JSON of {collector_version, compat} (review m1: binds the manifest's compat and collector version; the plugin
// cannot be bound this way because its version embeds the release hash, so it is bound by a rebuild instead).
// release_hash = canonicalDigest(source map), the step 6 digest of scripts/plugin-package.mjs. The package version is
// `<base>.r<release_hash[0..12]>`. The synthetic name contains ':', which no packed file name can (isSafeName).
import { createHash, randomUUID } from 'node:crypto';
import { copyFileSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildPlugin, canonicalDigest, renameWithRetry, verifyPlugin } from '../../scripts/plugin-package.mjs';
import { COLLECTOR_APP_FILES, COLLECTOR_BASE_VERSION, collectorVersion } from '../workflow/collector.mjs';
import { COMPAT } from './compat.mjs';
import { KordrunError, fail, fromPluginError } from './errors.mjs';
import { checkTarball } from './tar.mjs';

export const MANIFEST_NAME = 'kordrun-release.json';
export const PLUGIN_DIR = 'claude-plugin';
export const STORE_RECORD = 'release.json';
export const DIGEST_ALGORITHM = 'canonical-lf-v1';
export const MAX_FILE_BYTES = 2 * 1024 * 1024;
const MAX_MANIFEST_BYTES = 4 * 1024 * 1024;
const HEX64 = /^[a-f0-9]{64}$/;
const VERSION = /^[0-9A-Za-z.+-]{1,64}$/;
const RELEASE_SUFFIX = /\.r[0-9a-f]{12}$/;
const COLLECTOR_VERSION = /^\d{1,4}\.\d{1,4}\.\d{1,4}\+[0-9a-f]{12}$/;
const COLLECTOR_FILE = /^[A-Za-z0-9_.-]{1,80}\.mjs$/;
const MANIFEST_KEYS = ['base_version', 'collector', 'compat', 'digest_algorithm', 'files', 'kind', 'name', 'plugin', 'release_hash', 'schema_version', 'source_files', 'version'];
const STORE_KEYS = [...MANIFEST_KEYS, 'staged_at', 'tarball'].sort();
const PLUGIN_KEYS = 'dir,install_record_sha256,source_hash,version';
const BOM = 0xfeff;
const OWN_ROOT = fileURLToPath(new URL('../../', import.meta.url));

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const serialize = value => JSON.stringify(value, null, 2) + '\n';

export const sha256 = data => createHash('sha256').update(data).digest('hex');
export const sha256File = path => sha256(readFileSync(path));

// Values echoed in messages pass these sanitizers.
const safeVersion = value => (typeof value === 'string' && VERSION.test(value) ? value : '<invalid>');
/** A relative file name: '/'-separated segments of [A-Za-z0-9_.@+-], none empty, '.' or '..'. */
export function isSafeName(value) {
  if (typeof value !== 'string' || value.length === 0 || value.length > 240) return false;
  return value.split('/').every(segment => /^[A-Za-z0-9_.@+-]+$/.test(segment) && segment !== '.' && segment !== '..');
}
const shownName = value => (isSafeName(value) ? value : '<invalid>');
function listNames(names) {
  const shown = names.slice(0, 5).map(shownName).join(', ');
  return names.length > 5 ? shown + ' (+' + (names.length - 5) + ' more)' : shown;
}
const isVersionString = value => typeof value === 'string' && VERSION.test(value) && value !== '.' && value !== '..';

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

/** Regular files below root as '/'-separated names (links are never followed); links and special entries separately. */
export function walkFiles(root, prefix = '') {
  const files = [], irregular = [];
  for (const name of readdirSync(prefix ? join(root, prefix) : root).sort(byCodePoint)) {
    const path = prefix ? prefix + '/' + name : name;
    const stat = lstatSync(join(root, path));
    if (stat.isSymbolicLink()) irregular.push(path);
    else if (stat.isDirectory()) { const nested = walkFiles(root, path); files.push(...nested.files); irregular.push(...nested.irregular); }
    else if (stat.isFile()) files.push(path);
    else irregular.push(path);
  }
  return { files, irregular };
}

/** Canonical text: strict UTF-8, leading BOM removed, CRLF turned into LF; NUL is refused. Returns null when not text. */
export function canonicalText(bytes) {
  let text;
  try { text = utf8.decode(bytes); } catch { return null; }
  if (text.charCodeAt(0) === BOM) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n');
  return text.includes('\0') ? null : text;
}

/** `<base>` from `<base>.r<12hex>`; any other version is returned unchanged. */
export const stripReleaseSuffix = version => (typeof version === 'string' && RELEASE_SUFFIX.test(version) ? version.slice(0, -14) : version);
export const releaseVersion = (baseVersion, hash) => baseVersion + '.r' + hash.slice(0, 12);

function sortKeys(value) {
  if (Array.isArray(value)) return value.map(sortKeys);
  if (isPlainObject(value)) return Object.fromEntries(Object.keys(value).sort(byCodePoint).map(key => [key, sortKeys(value[key])]));
  return value;
}

/** package.json projection used in the source map: the whole object with `version` set to the base version, keys sorted. */
export function canonicalPackageJson(text, baseVersion) {
  let pkg;
  try { pkg = JSON.parse(text); } catch { fail('content-changed', 'package.json is not valid JSON.'); }
  if (!isPlainObject(pkg) || typeof pkg.version !== 'string') fail('content-changed', 'package.json has no version.');
  const base = baseVersion ?? stripReleaseSuffix(pkg.version);
  if (!isVersionString(base)) fail('release-manifest-invalid', 'The base version is not a valid version string.');
  return serialize(sortKeys({ ...pkg, version: base }));
}

const inSourceMap = name => name !== MANIFEST_NAME && name !== PLUGIN_DIR && !name.startsWith(PLUGIN_DIR + '/');

export const IDENTITY_ENTRY = ':release-identity';

/** The {compat, collector_version} pair bound into release_hash, taken from a manifest. */
export const releaseIdentity = manifest => ({ compat: manifest.compat, collector_version: manifest.collector.version });

/** Text of the synthetic identity entry: stable JSON (keys sorted at every level) of {collector_version, compat}. */
export function identityText({ compat, collector_version: collectorVersionValue }) {
  if (!isPlainObject(compat) || typeof collectorVersionValue !== 'string') throw new TypeError('identity needs a compat object and a collector_version string.');
  return JSON.stringify(sortKeys({ collector_version: collectorVersionValue, compat })) + '\n';
}

// F-05 canonical bytes: strict UTF-8 text with the BOM stripped and CRLF turned into LF; other bytes stay raw.
function collectorCanonicalBytes(bytes) {
  let text;
  try { text = utf8.decode(bytes); } catch { return bytes; }
  if (text.charCodeAt(0) === BOM) text = text.slice(1);
  return Buffer.from(text.replace(/\r\n/g, '\n'), 'utf8');
}

/**
 * The F-05 collector identity recomputed from bytes (`readBytes(name) -> Buffer|null`) of COLLECTOR_APP_FILES, in that
 * order: `<COLLECTOR_BASE_VERSION>+<hash12>` over `name NUL canonical-bytes NUL`. Same algorithm as
 * collectorVersion() in collector.mjs (release-pack asserts both agree). Missing files throw missing-files.
 */
export function collectorVersionFromBytes(readBytes) {
  const digest = createHash('sha256');
  const missing = [];
  for (const name of COLLECTOR_APP_FILES) {
    const bytes = readBytes(name);
    if (bytes === null || bytes === undefined) { missing.push(name); continue; }
    digest.update(name + '\0').update(collectorCanonicalBytes(bytes)).update('\0');
  }
  if (missing.length) fail('missing-files', 'Collector files are missing: ' + listNames(missing) + '.');
  return COLLECTOR_BASE_VERSION + '+' + digest.digest('hex').slice(0, 12);
}

/**
 * Refuses a manifest whose collector file set is not COLLECTOR_APP_FILES or whose collector.version differs from the
 * version recomputed from the packed tools/workflow files (`readBytes(relativeName)`).
 */
export function checkCollectorIdentity(manifest, readBytes) {
  const listed = Object.keys(manifest.collector.files).sort(byCodePoint);
  const expected = [...COLLECTOR_APP_FILES].sort(byCodePoint);
  if (listed.length !== expected.length || listed.some((name, i) => name !== expected[i])) invalid('collector.files is not the collector app file set of this CLI');
  const version = collectorVersionFromBytes(name => readBytes('tools/workflow/' + name));
  if (version !== manifest.collector.version) invalid('collector.version ' + manifest.collector.version + ' differs from the packaged collector files (' + version + ')');
}

function sourceMapFrom(fileList, readBytes, { baseVersion, identity } = {}) {
  if (!Array.isArray(fileList)) throw new TypeError('fileList must be an array of relative names.');
  const map = new Map();
  for (const name of [...new Set(fileList)].sort(byCodePoint)) {
    if (!inSourceMap(name)) continue;
    if (!isSafeName(name)) fail('release-manifest-invalid', 'The file list has an invalid name.');
    const bytes = readBytes(name);
    if (bytes === null) fail('missing-files', 'A release source file is missing: ' + shownName(name) + '.');
    if (bytes.length > MAX_FILE_BYTES) fail('content-changed', 'A release source file is larger than 2 MiB: ' + shownName(name) + '.');
    const text = canonicalText(bytes);
    if (text === null) fail('content-changed', 'A release source file is not UTF-8 text without NUL: ' + shownName(name) + '.');
    map.set(name, name === 'package.json' ? canonicalPackageJson(text, baseVersion) : text);
  }
  if (!map.has('package.json')) fail('release-manifest-invalid', 'The release source map has no package.json.');
  if (identity !== undefined && identity !== null) map.set(IDENTITY_ENTRY, identityText(identity));
  return map;
}

/**
 * Source map read from files below root. Names outside the source map (claude-plugin/**, the manifest) are skipped.
 * Options: `baseVersion` (package.json projection) and `identity` ({compat, collector_version}; adds the synthetic
 * ':release-identity' entry). release_hash is the digest of the map WITH the identity entry.
 */
export function computeSourceMap(root, fileList, options = {}) {
  return sourceMapFrom(fileList, name => {
    const stat = lstatOrNull(join(root, name));
    if (!stat || !stat.isFile()) return null;
    return readFileSync(join(root, name));
  }, options);
}

/** Source map from in-memory entries (Map<name, Buffer>), as read from a tarball. */
export function computeSourceMapFromBuffers(entries, fileList, options = {}) {
  return sourceMapFrom(fileList, name => (entries.has(name) ? entries.get(name) : null), options);
}

export const releaseHash = map => canonicalDigest(map);
export const sourceNames = fileNames => fileNames.filter(inSourceMap).sort(byCodePoint);

function invalid(detail, reason = 'release-manifest-invalid', where = 'kordrun-release.json') {
  fail(reason, where + ' is invalid (' + detail + ').');
}

/**
 * Parses and validates a release manifest text. `{ store: true }` accepts the store record (release.json), which adds
 * `staged_at` and `tarball`. Throws release-manifest-invalid (or `reason` when given).
 */
export function parseManifest(text, { store = false, reason = 'release-manifest-invalid' } = {}) {
  const where = store ? 'release.json' : 'kordrun-release.json';
  const bad = detail => invalid(detail, reason, where);
  if (typeof text !== 'string') bad('not text');
  let m;
  try { m = JSON.parse(text); } catch { bad('not valid JSON'); }
  if (!isPlainObject(m)) bad('not a JSON object');
  const keys = Object.keys(m).sort().join(',');
  if (keys !== (store ? STORE_KEYS : MANIFEST_KEYS).join(',')) bad('unexpected or missing fields');
  if (m.schema_version !== 1) bad('unsupported schema_version');
  if (m.kind !== 'kordrun-release' || m.name !== 'kordrun') bad('not a Kordrun release');
  if (!isVersionString(m.base_version) || RELEASE_SUFFIX.test(m.base_version)) bad('base_version');
  if (typeof m.release_hash !== 'string' || !HEX64.test(m.release_hash)) bad('release_hash is not a sha256 hex digest');
  if (m.version !== releaseVersion(m.base_version, m.release_hash)) bad('version is not <base_version>.r<release_hash prefix>');
  if (m.digest_algorithm !== DIGEST_ALGORITHM) bad('unsupported digest_algorithm');
  if (!isPlainObject(m.files) || Object.keys(m.files).length === 0) bad('files is not a non-empty object');
  const names = Object.keys(m.files);
  if (!names.every(isSafeName)) bad('files has an invalid name');
  if (Object.hasOwn(m.files, MANIFEST_NAME)) bad('files lists kordrun-release.json itself');
  if (!Object.hasOwn(m.files, 'package.json')) bad('files does not list package.json');
  if (!Object.values(m.files).every(value => typeof value === 'string' && HEX64.test(value))) bad('a file hash is not a sha256 hex digest');
  const expectedSources = sourceNames(names);
  if (!Array.isArray(m.source_files) || m.source_files.length !== expectedSources.length || m.source_files.some((name, i) => name !== expectedSources[i])) {
    bad('source_files does not equal the sorted packed files outside claude-plugin/');
  }
  if (!isPlainObject(m.compat) || !Number.isInteger(m.compat.management_schema) || !Array.isArray(m.compat.audit_layouts) || !Number.isInteger(m.compat.node_min)) bad('compat');
  const p = m.plugin;
  if (!isPlainObject(p) || Object.keys(p).sort().join(',') !== PLUGIN_KEYS || p.dir !== PLUGIN_DIR || !isVersionString(p.version)
    || !HEX64.test(String(p.source_hash)) || !HEX64.test(String(p.install_record_sha256))) bad('plugin');
  if (m.files[PLUGIN_DIR + '/kordrun-install.json'] !== p.install_record_sha256) bad('plugin.install_record_sha256 differs from the packed install record');
  const c = m.collector;
  if (!isPlainObject(c) || Object.keys(c).sort().join(',') !== 'files,version' || typeof c.version !== 'string' || !COLLECTOR_VERSION.test(c.version)
    || !isPlainObject(c.files) || Object.keys(c.files).length === 0) bad('collector');
  for (const [name, value] of Object.entries(c.files)) {
    if (!COLLECTOR_FILE.test(name) || typeof value !== 'string' || !HEX64.test(value)) bad('collector.files');
    if (m.files['tools/workflow/' + name] !== value) bad('collector.files differs from the packed tools/workflow files');
  }
  if (store) {
    if (typeof m.staged_at !== 'string' || Number.isNaN(Date.parse(m.staged_at))) bad('staged_at');
    if (m.tarball !== null) {
      const t = m.tarball;
      if (!isPlainObject(t) || Object.keys(t).sort().join(',') !== 'file,sha256' || t.file !== tarballName(m.version) || !HEX64.test(String(t.sha256))) bad('tarball');
    }
  }
  return m;
}

export const tarballName = version => 'kordrun-' + version + '.tgz';

/** The package's kordrun-release.json, validated; null when the package has none (a checkout or a pack:local archive). */
export function readManifest(pkgRoot) {
  const path = join(resolve(pkgRoot), MANIFEST_NAME);
  const stat = lstatOrNull(path);
  if (!stat) return null;
  if (stat.isSymbolicLink() || !stat.isFile()) invalid('not a regular file');
  if (stat.size > MAX_MANIFEST_BYTES) invalid('larger than 4 MiB');
  const text = canonicalText(readFileSync(path));
  if (text === null) invalid('not UTF-8 text');
  return parseManifest(text);
}

const stableJson = value => JSON.stringify(sortKeys(value));

function samePath(a, b) {
  try { return realpathSync(a) === realpathSync(b); } catch { return false; }
}

function pluginCall(fn, prefix) {
  try { return fn(); } catch (error) { throw fromPluginError(error, prefix); }
}

/**
 * verifyPackage(pkgRoot, { expectHash?, rebuildPlugin = true }) -> { manifest, file_count }
 * Checks the installed package against its manifest: exact file set, per-file sha256, the recomputed release_hash
 * (sources plus the {compat, collector_version} identity entry), the collector version recomputed from the packaged
 * app files, the prebuilt plugin (verifyPlugin plus a rebuild from the package's own sources) and, for this CLI's own
 * package, compat equal to COMPAT. `expectHash` must equal the release_hash (release-mismatch).
 */
export function verifyPackage(pkgRoot, { expectHash, rebuildPlugin = true } = {}) {
  if (expectHash !== undefined && (typeof expectHash !== 'string' || !HEX64.test(expectHash.toLowerCase()))) {
    fail('usage', 'The expected release hash must be 64 hexadecimal characters.');
  }
  const root = resolve(pkgRoot);
  const manifest = readManifest(root);
  if (!manifest) fail('release-manifest-missing', 'This package has no kordrun-release.json; it is a checkout or a pack:local archive, not a Kordrun release. Build one with npm run release:pack.');
  const { files: actual, irregular } = walkFiles(root);
  if (irregular.length) fail('unowned-files', 'The package contains links or special files that a release never has: ' + listNames(irregular) + '.');
  const listed = Object.keys(manifest.files).sort(byCodePoint);
  const listedSet = new Set(listed);
  const present = new Set(actual.filter(name => name !== MANIFEST_NAME));
  const missing = listed.filter(name => !present.has(name));
  if (missing.length) fail('missing-files', 'The package is missing files that kordrun-release.json lists: ' + listNames(missing) + '.');
  const unowned = [...present].filter(name => !listedSet.has(name)).sort(byCodePoint);
  if (unowned.length) fail('unowned-files', 'The package has files that kordrun-release.json does not list: ' + listNames(unowned) + '.');
  const changed = listed.filter(name => sha256File(join(root, name)) !== manifest.files[name]);
  if (changed.length) fail('content-changed', 'The package has content changed since the release was built: ' + listNames(changed) + '.');

  let pkg;
  try { pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')); } catch { invalid('package.json is not valid JSON'); }
  if (!isPlainObject(pkg) || pkg.name !== 'kordrun' || pkg.version !== manifest.version) invalid('package.json name or version differs from the manifest');
  const recomputed = releaseHash(computeSourceMap(root, manifest.source_files, { baseVersion: manifest.base_version, identity: releaseIdentity(manifest) }));
  if (recomputed !== manifest.release_hash) fail('release-mismatch', 'The package sources, compat and collector version hash to a different release_hash than kordrun-release.json states.');
  checkCollectorIdentity(manifest, name => readFileSync(join(root, name)));

  const plugin = pluginCall(() => verifyPlugin(join(root, PLUGIN_DIR)), 'Prebuilt plugin: ');
  if (plugin.source_hash !== manifest.plugin.source_hash || plugin.version !== manifest.plugin.version || plugin.install_record_sha256 !== manifest.plugin.install_record_sha256) {
    fail('identity-mismatch', 'The prebuilt plugin differs from the identity in kordrun-release.json.', 'plugin');
  }
  if (rebuildPlugin) {
    const temp = mkdtempSync(join(tmpdir(), 'kordrun-verify-'));
    try {
      const built = pluginCall(() => buildPlugin({ root, output: join(temp, 'artifact') }), 'Plugin rebuild from the package: ');
      if (built.source_hash !== manifest.plugin.source_hash || built.version !== manifest.plugin.version) {
        fail('identity-mismatch', 'A plugin rebuilt from the package sources differs from the prebuilt plugin in the release.', 'plugin');
      }
    } finally { rmSync(temp, { recursive: true, force: true, maxRetries: 5 }); }
  }
  if (samePath(root, OWN_ROOT)) {
    if (stableJson(manifest.compat) !== stableJson(COMPAT)) invalid('compat differs from this package\'s compatibility matrix');
    let version;
    try { version = collectorVersion(join(root, 'tools', 'workflow')); } catch { invalid('the collector files cannot be identified'); }
    if (version !== manifest.collector.version) invalid('collector.version differs from the packaged collector files');
  }
  if (expectHash !== undefined && expectHash.toLowerCase() !== manifest.release_hash) {
    fail('release-mismatch', 'The package is release ' + manifest.release_hash + ', not the expected ' + expectHash.toLowerCase() + '.');
  }
  return { manifest, file_count: listed.length + 1 };
}

const releasesDir = home => join(home, 'releases');

function requireHome(home) {
  if (typeof home !== 'string' || home === '' || !isAbsolute(home)) fail('usage', 'The Kordrun home must be an absolute path.');
  return resolve(home);
}

function readStoreRecord(dir) {
  const path = join(dir, STORE_RECORD);
  const stat = lstatOrNull(path);
  if (!stat || stat.isSymbolicLink() || !stat.isFile()) fail('release-store-invalid', 'A retained release has no release.json, so it was not written by Kordrun.');
  if (stat.size > MAX_MANIFEST_BYTES) fail('release-store-invalid', 'A retained release.json is larger than 4 MiB.');
  const text = canonicalText(readFileSync(path));
  if (text === null) fail('release-store-invalid', 'A retained release.json is not UTF-8 text.');
  return parseManifest(text, { store: true, reason: 'release-store-invalid' });
}

/** Store directory of `version`, refusing unsafe version strings (release-not-retained) and links (release-store-invalid). */
function releaseDir(home, version) {
  if (!isVersionString(version)) fail('release-not-retained', 'The release version is not a valid version string.');
  const dir = join(releasesDir(home), version);
  const stat = lstatOrNull(dir);
  if (!stat) fail('release-not-retained', 'Release ' + version + ' is not retained in the Kordrun home.');
  if (stat.isSymbolicLink() || !stat.isDirectory()) fail('release-store-invalid', 'Retained release ' + version + ' is not a real folder.');
  return dir;
}

/**
 * readRelease(home, version) -> { dir, manifest }
 * Verifies a retained release: release.json, the stored plugin (verifyPlugin plus identity), the collector files and,
 * when recorded, the retained tarball. `manifest` is the store record (the release manifest plus staged_at and tarball).
 */
export function readRelease(home, version, { allowMissingTarball = false } = {}) {
  const base = requireHome(home);
  const dir = releaseDir(base, version);
  const record = readStoreRecord(dir);
  const broken = detail => fail('release-store-invalid', 'Retained release ' + version + ' failed verification (' + detail + ').');
  if (record.version !== version) broken('release.json names a different version');
  // The tarball name is always tolerated: an interrupted tarball addition leaves it unrecorded (and unverified) until
  // the next stageRelease with that tarball replaces it.
  const allowed = new Set(['plugin', 'collector', STORE_RECORD, tarballName(version)]);
  const extra = readdirSync(dir).filter(name => !allowed.has(name));
  if (extra.length) broken('unexpected entries: ' + listNames(extra.sort(byCodePoint)));
  let plugin;
  try { plugin = verifyPlugin(join(dir, 'plugin')); } catch (error) {
    const converted = fromPluginError(error);
    broken('plugin: ' + (converted instanceof KordrunError ? converted.reason : 'unreadable'));
  }
  if (plugin.source_hash !== record.plugin.source_hash || plugin.version !== record.plugin.version || plugin.install_record_sha256 !== record.plugin.install_record_sha256) {
    broken('the stored plugin differs from the release identity');
  }
  const collectorDir = join(dir, 'collector');
  const cstat = lstatOrNull(collectorDir);
  if (!cstat || cstat.isSymbolicLink() || !cstat.isDirectory()) broken('collector folder missing');
  const { files, irregular } = walkFiles(collectorDir);
  const expected = Object.keys(record.collector.files).sort(byCodePoint);
  if (irregular.length || files.length !== expected.length || files.some((name, i) => name !== expected[i])) broken('the collector file set differs');
  const changedFiles = expected.filter(name => sha256File(join(collectorDir, name)) !== record.collector.files[name]);
  if (changedFiles.length) broken('collector content changed: ' + listNames(changedFiles));
  if (record.tarball) {
    const tstat = lstatOrNull(join(dir, record.tarball.file));
    // Unified preflight may accept an absent archive for repair. Never relax checks on existing bytes.
    if (!tstat && allowMissingTarball) return { dir, manifest: { ...record, tarball: null } };
    if (!tstat || tstat.isSymbolicLink() || !tstat.isFile() || sha256File(join(dir, record.tarball.file)) !== record.tarball.sha256) broken('the retained tarball differs');
  }
  return { dir, manifest: record };
}

/** [{ version, release_hash, has_tarball }] for retained releases whose release.json parses; others are skipped. */
export function listReleases(home) {
  const base = requireHome(home);
  let names;
  try { names = readdirSync(releasesDir(base)); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return []; throw error; }
  const result = [];
  for (const name of names.sort(byCodePoint)) {
    if (name.startsWith('.') || !isVersionString(name)) continue;
    const stat = lstatOrNull(join(releasesDir(base), name));
    if (!stat || stat.isSymbolicLink() || !stat.isDirectory()) continue;
    try {
      const record = readStoreRecord(join(releasesDir(base), name));
      if (record.version === name) result.push({ version: name, release_hash: record.release_hash, has_tarball: record.tarball !== null });
    } catch (error) { if (!(error instanceof KordrunError)) throw error; }
  }
  return result;
}

/** Deletes a retained release folder; only a real folder containing release.json is deleted. */
export function deleteRelease(home, version) {
  const base = requireHome(home);
  const dir = releaseDir(base, version);
  readStoreRecord(dir);
  rmSync(dir, { recursive: true, force: false, maxRetries: 5 });
  return { deleted: true, version };
}

function copyVerified(from, to) {
  copyFileSync(from, to);
  return sha256File(to);
}

function writeStoreRecord(dir, record, flag) {
  writeFileSync(join(dir, STORE_RECORD), serialize(record), { flag });
}

/**
 * stageRelease(pkgRoot, home, { tarball?, now? }) -> { version, dir, manifest, unchanged }
 * Verifies the package, then writes <home>/releases/<version>/{plugin/, collector/, kordrun-<v>.tgz?, release.json}
 * through releases/.staging-<uuid> and one rename; release.json is written last. An existing copy is verified
 * (release-store-invalid otherwise) and reused; a tarball given for an existing copy without one is added.
 * A tarball must pass checkTarball and carry the same release_hash (tarball-release-differs).
 */
export function stageRelease(pkgRoot, home, { tarball, now = Date.now, repairArchive = false } = {}) {
  const base = requireHome(home);
  const root = resolve(pkgRoot);
  const { manifest } = verifyPackage(root);
  let tarballSha = null;
  if (tarball !== undefined && tarball !== null) {
    if (typeof tarball !== 'string' || tarball === '') fail('usage', 'The tarball must be a file path.');
    const checked = checkTarball(resolve(tarball));
    if (checked.manifest.release_hash !== manifest.release_hash) {
      fail('tarball-release-differs', 'The tarball is release ' + checked.manifest.version + ', but this CLI is release ' + manifest.version + '.');
    }
    tarballSha = checked.sha256;
  }
  const releases = releasesDir(base);
  const dir = join(releases, manifest.version);
  const name = tarballName(manifest.version);

  if (lstatOrNull(dir)) {
    const existing = readRelease(base, manifest.version, { allowMissingTarball: repairArchive && tarballSha !== null });
    if (existing.manifest.release_hash !== manifest.release_hash || stableJson(existing.manifest.files) !== stableJson(manifest.files)) {
      fail('release-store-invalid', 'Retained release ' + manifest.version + ' differs from this package.');
    }
    if (tarballSha === null || existing.manifest.tarball !== null) return { version: manifest.version, dir, manifest: existing.manifest, unchanged: true };
    // An unrecorded file of that name is a leftover of an interrupted addition; the rename below replaces it.
    const leftover = lstatOrNull(join(dir, name));
    if (leftover && (leftover.isSymbolicLink() || !leftover.isFile() || (repairArchive && sha256File(join(dir, name)) !== tarballSha))) fail('release-store-invalid', 'Retained release ' + manifest.version + ' has an unexpected tarball entry.');
    // When the recorded archive vanished, clear its obsolete digest first.
    // Interruption at either rename now leaves a recoverable unrecorded addition.
    if (repairArchive && readStoreRecord(dir).tarball) {
      const cleared = join(releases, '.staging-' + randomUUID() + '.json');
      writeFileSync(cleared, serialize(existing.manifest), { flag: 'wx' });
      renameWithRetry(cleared, join(dir, STORE_RECORD));
    }
    // Add the verified tarball: copy next to the store, verify, rename in, then replace release.json.
    const partial = join(releases, '.staging-' + randomUUID() + '.tgz');
    try {
      if (copyVerified(resolve(tarball), partial) !== tarballSha) fail('tarball-sha256-mismatch', 'The tarball changed while it was copied into the Kordrun home.');
      renameWithRetry(partial, join(dir, name));
    } catch (error) { rmSync(partial, { force: true }); throw error; }
    const record = { ...existing.manifest, tarball: { file: name, sha256: tarballSha } };
    const temp = join(releases, '.staging-' + randomUUID() + '.json');
    writeFileSync(temp, serialize(record), { flag: 'wx' });
    renameWithRetry(temp, join(dir, STORE_RECORD));
    return { version: manifest.version, dir, manifest: readRelease(base, manifest.version).manifest, unchanged: false };
  }

  mkdirSync(releases, { recursive: true });
  const staging = join(releases, '.staging-' + randomUUID());
  mkdirSync(staging);
  try {
    const pluginSource = join(root, PLUGIN_DIR);
    const plugin = pluginCall(() => verifyPlugin(pluginSource), 'Prebuilt plugin: ');
    for (const file of [...Object.keys(plugin.files), 'kordrun-install.json']) {
      const target = join(staging, 'plugin', file);
      mkdirSync(join(target, '..'), { recursive: true });
      copyFileSync(join(pluginSource, file), target);
    }
    const stored = pluginCall(() => verifyPlugin(join(staging, 'plugin')), 'Staged plugin: ');
    if (stored.install_record_sha256 !== manifest.plugin.install_record_sha256) fail('identity-mismatch', 'The plugin changed while it was copied into the Kordrun home.', 'plugin');
    mkdirSync(join(staging, 'collector'));
    for (const [file, digest] of Object.entries(manifest.collector.files)) {
      if (copyVerified(join(root, 'tools', 'workflow', file), join(staging, 'collector', file)) !== digest) {
        fail('content-changed', 'The collector file ' + file + ' changed while it was copied into the Kordrun home.');
      }
    }
    if (tarballSha !== null && copyVerified(resolve(tarball), join(staging, name)) !== tarballSha) {
      fail('tarball-sha256-mismatch', 'The tarball changed while it was copied into the Kordrun home.');
    }
    const record = { ...manifest, staged_at: new Date(now()).toISOString(), tarball: tarballSha === null ? null : { file: name, sha256: tarballSha } };
    writeStoreRecord(staging, record, 'wx');
    renameWithRetry(staging, dir);
  } catch (error) {
    rmSync(staging, { recursive: true, force: true, maxRetries: 5 });
    throw error;
  }
  return { version: manifest.version, dir, manifest: readRelease(base, manifest.version).manifest, unchanged: false };
}

/** Builds the kordrun-release.json object for a staged package (used by scripts/release-pack.mjs). */
export function buildManifest({ version, baseVersion, hash, files, plugin, collector, compat = COMPAT }) {
  const names = Object.keys(files).filter(name => name !== MANIFEST_NAME).sort(byCodePoint);
  const manifest = {
    schema_version: 1, kind: 'kordrun-release', name: 'kordrun', version, base_version: baseVersion, release_hash: hash, digest_algorithm: DIGEST_ALGORITHM,
    source_files: sourceNames(names),
    files: Object.fromEntries(names.map(name => [name, files[name]])),
    compat: sortKeys({ ...compat, audit_layouts: [...compat.audit_layouts] }),
    plugin: { dir: PLUGIN_DIR, version: plugin.version, source_hash: plugin.source_hash, install_record_sha256: plugin.install_record_sha256 },
    collector: { version: collector.version, files: Object.fromEntries(Object.keys(collector.files).sort(byCodePoint).map(name => [name, collector.files[name]])) },
  };
  parseManifest(serialize(manifest));
  return manifest;
}

export const serializeManifest = serialize;
