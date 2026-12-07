#!/usr/bin/env node
// Build, verify and install a normalized, content-addressed Claude plugin; installation is always an explicit command.
// Dependency-free (node: builtins only). `verify` and `install --artifact` work from a copy of this file alone.
import { createHash, randomUUID } from 'node:crypto';
import { lstatSync, statSync, readFileSync, readdirSync, mkdirSync, writeFileSync, renameSync, realpathSync, rmdirSync } from 'node:fs';
import { resolve, join, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { homedir } from 'node:os';
import { parseArgs } from 'node:util';

const sourceRoot = fileURLToPath(new URL('../', import.meta.url));
const runtimeFiles = ['start-task.mjs', 'task-record.mjs', 'fingerprint.mjs', 'agent-audit.mjs', 'audit-report.mjs', 'audit-store.mjs', 'plugin-runtime.mjs',
  'config-loader.mjs', 'config-schema.mjs', 'config-json.mjs', 'project-context.mjs', 'command-render.mjs', 'verification.mjs', 'delivery.mjs', 'ci-readiness.mjs',
  'dispatch-profile.mjs', 'machine-local.mjs', 'ci-inventory.mjs'];
// Loader assets, read through the loader's relative URLs; the artifact keeps the source layout.
const assetFiles = ['tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json'];
const MANIFEST = '.claude-plugin/plugin.json';
const METADATA = 'kordrun-install.json';
const PACKAGE = 'package.json';
const SCHEMA_VERSION = 2;
const LEGACY_SCHEMA_VERSION = 1;
const MAX_FILE_BYTES = 2 * 1024 * 1024;
const RECOVERY = 'See docs/USER_WORKFLOWS.md "Upgrade and recovery".';
const STAGING_PATTERN = /^\.kordrun-install-[0-9a-f-]{36}$/;
const HEX64 = /^[a-f0-9]{64}$/;
// Plugin sources: fixed top-level files, or .md/.json under the four content folders. No segment may start with a dot.
const PLUGIN_PATTERN = /^(?:\.claude-plugin\/plugin\.json|README\.md|(?:agents|skills|hooks|docs)(?:\/[A-Za-z0-9_][A-Za-z0-9_.-]*)+\.(?:md|json))$/;
const DENIED_BASENAMES = [/^settings(?:\.local)?\.json$/i, /\.local\.json$/i, /^\.env/i, /credential/i, /secret/i, /token/i, /telemetry/i, /\.key$/i, /\.pem$/i];
const BOM = 0xfeff;
const runtimeNames = runtimeFiles.map(name => 'tools/workflow/' + name);
const fixedArtifactNames = new Set([PACKAGE, ...runtimeNames, ...assetFiles]);
const requiredNames = [MANIFEST, PACKAGE, ...runtimeNames, ...assetFiles];
const CONFIG_HOME_SOURCES = ['flag', 'CLAUDE_CONFIG_DIR', 'default'];
const USAGE = 'Use plugin-package.mjs build | verify <artifact dir> | install [--artifact <artifact dir>] [--config-home <absolute Claude directory>].';

const hash = data => createHash('sha256').update(data).digest('hex');
const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const serialize = value => JSON.stringify(value, null, 2) + '\n';
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

class PluginError extends Error {
  constructor(reason, sentence) {
    super(reason + ': ' + sentence);
    this.name = 'KordrunPluginError';
    this.reason = reason;
    this.sentence = sentence;
  }
}
function fail(reason, sentence) { throw new PluginError(reason, sentence); }
// Metadata values are echoed only when they pass these sanitizers.
const safeVersion = value => (typeof value === 'string' && /^[0-9A-Za-z.+-]{1,64}$/.test(value) ? value : '<invalid>');
// Names: relative only (no leading slash, no drive prefix, no `..` segment).
const safeName = value => (typeof value === 'string' && /^[A-Za-z0-9_./-]{1,200}$/.test(value) && !value.startsWith('/') && !/^[A-Za-z]:/.test(value)
  && !/(?:^|\/)\.\.(?:\/|$)/.test(value) ? value : '<invalid>');
function listNames(names) {
  const shown = names.slice(0, 5).map(safeName).join(', ');
  return names.length > 5 ? shown + ' (+' + (names.length - 5) + ' more)' : shown;
}

const deniedBasename = name => DENIED_BASENAMES.some(pattern => pattern.test(name.slice(name.lastIndexOf('/') + 1)));
const allowedPluginName = name => name.length <= 200 && PLUGIN_PATTERN.test(name) && !deniedBasename(name);
const allowedArtifactName = name => fixedArtifactNames.has(name) || allowedPluginName(name);

// Canonical digest: names in code-point order, each contributing name NUL text NUL, hashed as UTF-8.
export function canonicalDigest(map) {
  const entries = map instanceof Map ? [...map] : Object.entries(map);
  for (const [name, text] of entries) if (typeof name !== 'string' || typeof text !== 'string') throw new TypeError('canonicalDigest expects string names and texts.');
  entries.sort(([a], [b]) => byCodePoint(a, b));
  const digest = createHash('sha256');
  for (const [name, text] of entries) digest.update(name + '\0' + text + '\0', 'utf8');
  return digest.digest('hex');
}

// Canonical text form shared by build and verify: no leading BOM, no CRLF and no NUL (NUL is the digest separator).
const canonicalForm = text => text.charCodeAt(0) !== BOM && !text.includes('\r\n') && !text.includes('\0');

// Stored artifact text: strict UTF-8 in canonical form. Returns null when the bytes are not in that form.
function storedText(bytes) {
  let text;
  try { text = utf8.decode(bytes); } catch { return null; }
  return canonicalForm(text) ? text : null;
}

function lstatOrNull(path) {
  try { return lstatSync(path); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

// Lists regular files below root without following links; links and special entries are returned separately.
function walk(root, prefix = '') {
  const files = [], irregular = [];
  for (const name of readdirSync(prefix ? join(root, prefix) : root).sort(byCodePoint)) {
    const path = prefix ? prefix + '/' + name : name;
    const stat = lstatSync(join(root, path));
    if (stat.isSymbolicLink()) irregular.push(path);
    else if (stat.isDirectory()) { const nested = walk(root, path); files.push(...nested.files); irregular.push(...nested.irregular); }
    else if (stat.isFile()) files.push(path);
    else irregular.push(path);
  }
  return { files, irregular };
}

function sourceText(root, name) {
  const stat = lstatOrNull(join(root, name));
  if (!stat) fail('artifact-invalid', 'Required source ' + safeName(name) + ' is missing; build runs from a Kordrun checkout or the private archive.');
  if (stat.isSymbolicLink() || !stat.isFile()) fail('unlisted-source', 'Source ' + safeName(name) + ' must be a regular file, not a link or special file.');
  if (stat.size > MAX_FILE_BYTES) fail('artifact-invalid', 'Source ' + safeName(name) + ' is larger than 2 MiB.');
  let text;
  try { text = utf8.decode(readFileSync(join(root, name))); } catch { fail('artifact-invalid', 'Source ' + safeName(name) + ' is not valid UTF-8.'); }
  if (text.charCodeAt(0) === BOM) text = text.slice(1);
  text = text.replace(/\r\n/g, '\n');
  if (text.includes('\0')) fail('artifact-invalid', 'Source ' + safeName(name) + ' contains a NUL character.');
  if (!canonicalForm(text)) fail('artifact-invalid', 'Source ' + safeName(name) + ' still has a BOM or CRLF after normalization.');
  return text;
}

// Folders above the Kordrun-owned folders belong to the user: existing ones are followed (links and junctions allowed),
// missing ones are created. A non-folder or a link to a missing folder (here or above) is refused, named by `label`
// (never an absolute path), before anything is written.
function ensureFolder(path, reason, label, tail) {
  const refuse = () => fail(reason, label + ' is not a folder (or a link to a missing folder).' + tail);
  let stat;
  try { stat = statSync(path); } catch (error) {
    if (error.code === 'ENOTDIR') refuse();
    if (error.code !== 'ENOENT') throw error;
    // statSync follows links: a link whose target is missing reports ENOENT. Never create through it.
    if (lstatOrNull(path)?.isSymbolicLink()) refuse();
    try { mkdirSync(path, { recursive: true }); } catch (inner) { if (['ENOTDIR', 'EEXIST', 'ENOENT'].includes(inner.code)) refuse(); throw inner; }
    return;
  }
  if (!stat.isDirectory()) refuse();
}

// Windows can briefly refuse a rename while a scanner holds the new files; retry a bounded number of times.
// `onFailure(error)` runs after every failed attempt and may throw to stop retrying.
function renameWithRetry(from, to, rename = renameSync, onFailure = () => {}) {
  for (let attempt = 1; ; attempt++) {
    try { rename(from, to); return; } catch (error) {
      onFailure(error);
      if (process.platform !== 'win32' || attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

const sameIdentity = (stat, claim) => stat !== null && stat.isDirectory() && !stat.isSymbolicLink() && stat.dev === claim.dev && stat.ino === claim.ino;
function lstatIdentity(path) {
  try { return lstatSync(path, { bigint: true }); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
}

// Publishes the verified staging folder as skills/kordrun without ever replacing something that appeared there.
// POSIX rename replaces an empty destination directory, so the destination is first claimed with an atomic mkdir
// (EEXIST means a collision) and only that fresh, empty claim is replaced. Windows rename never replaces a directory,
// so win32 keeps the single rename and stops retrying as soon as the destination exists.
// Residual (POSIX): a process that deletes this installer's own fresh claim and puts its own empty folder in its place
// between creating its claim and the rename could still be replaced; Node offers no no-replace rename.
function publish(staging, target, ops, collision) {
  if (process.platform === 'win32') {
    renameWithRetry(staging, target, (from, to) => ops.renameSync(from, to), () => { if (lstatOrNull(target)) collision(); });
    return;
  }
  try { ops.mkdirSync(target); } catch (error) { if (error.code === 'EEXIST') collision(); throw error; }
  const claimStat = lstatIdentity(target);
  if (!claimStat || !claimStat.isDirectory() || claimStat.isSymbolicLink()) collision();
  const claim = { dev: claimStat.dev, ino: claimStat.ino };
  const ours = () => { const stat = lstatIdentity(target); return sameIdentity(stat, claim) && readdirSync(target).length === 0; };
  if (!ours()) collision();
  try { ops.renameSync(staging, target); } catch (error) {
    // Remove only this installer's own claim, and only while it is still empty; plain node:fs, never the seam.
    if (ours()) rmdirSync(target);
    if (error.code === 'EEXIST' || error.code === 'ENOTEMPTY') collision();
    throw error;
  }
}

export function buildPlugin({ root = sourceRoot, output = join(root, 'dist', 'claude-plugin') } = {}) {
  const pluginRoot = join(root, 'plugin');
  const pluginStat = lstatOrNull(pluginRoot);
  if (!pluginStat) fail('artifact-invalid', 'The source tree has no plugin/ folder; build runs from a Kordrun checkout or the private archive (verify and install --artifact do not need one).');
  if (pluginStat.isSymbolicLink() || !pluginStat.isDirectory()) fail('unlisted-source', 'Plugin sources cannot be links: plugin/ must be a real folder.');
  const { files: pluginFiles, irregular } = walk(pluginRoot);
  if (irregular.length) fail('unlisted-source', 'Plugin sources cannot be links or special files: ' + listNames(irregular.map(name => 'plugin/' + name)) + '.');
  const denied = pluginFiles.filter(deniedBasename);
  if (denied.length) fail('unlisted-source', 'Plugin sources refused by design: ' + listNames(denied.map(name => 'plugin/' + name)) + '; names that look like settings, environment, credential, secret, token, telemetry or key files never ship, so rename or remove them.');
  const unlisted = pluginFiles.filter(name => !allowedPluginName(name));
  if (unlisted.length) fail('unlisted-source', 'Plugin sources outside the artifact allowlist: ' + listNames(unlisted.map(name => 'plugin/' + name)) + '; remove them or extend the allowlist in scripts/plugin-package.mjs.');
  if (!pluginFiles.includes(MANIFEST)) fail('artifact-invalid', 'Required source plugin/' + MANIFEST + ' is missing.');

  const contents = new Map();
  const add = (name, text) => {
    if (contents.has(name)) fail('unlisted-source', 'Plugin artifact path collision: ' + safeName(name) + '.');
    contents.set(name, text);
  };
  for (const name of pluginFiles) add(name, sourceText(pluginRoot, name));
  for (const name of runtimeNames) add(name, sourceText(root, name));
  for (const name of assetFiles) add(name, sourceText(root, name));
  // Version metadata only: the loader reads `version` for its shared:<version> label. Every module is .mjs.
  let sourcePackage;
  try { sourcePackage = JSON.parse(sourceText(root, PACKAGE)); } catch (error) { if (error instanceof PluginError) throw error; fail('artifact-invalid', 'Source package.json is not valid JSON.'); }
  if (!isPlainObject(sourcePackage) || typeof sourcePackage.version !== 'string') fail('artifact-invalid', 'Source package.json has no version.');
  add(PACKAGE, serialize({ name: 'kordrun', version: sourcePackage.version, private: true }));

  // The digest covers plugin.json canonically serialized at its base version (key order kept).
  let manifest;
  try { manifest = JSON.parse(contents.get(MANIFEST)); } catch { fail('artifact-invalid', 'Source plugin/' + MANIFEST + ' is not valid JSON.'); }
  if (!isPlainObject(manifest) || typeof manifest.version !== 'string' || manifest.version === '') fail('artifact-invalid', 'Source plugin/' + MANIFEST + ' has no version.');
  contents.set(MANIFEST, serialize(manifest));
  const digest = canonicalDigest(contents);
  manifest.version += '.' + digest.slice(0, 12);
  const stored = new Map(contents);
  stored.set(MANIFEST, serialize(manifest));
  const names = [...stored.keys()].sort(byCodePoint);
  const files = Object.fromEntries(names.map(name => [name, hash(stored.get(name))]));
  const metadata = serialize({ owner: 'kordrun', schema_version: SCHEMA_VERSION, source_hash: digest, version: manifest.version, files });
  const summary = destination => ({ destination, version: manifest.version, digest, source_hash: digest, file_count: names.length + 1 });

  const outputRoot = resolve(output);
  const destination = join(outputRoot, digest);
  if (lstatOrNull(destination)) {
    let existing;
    try { existing = verifyPlugin(destination); } catch (error) {
      if (!(error instanceof PluginError)) throw error;
      fail(error.reason, 'Existing build output ' + digest + ' failed verification (' + error.sentence + ') Delete that folder and build again.');
    }
    if (existing.source_hash !== digest || !sameFiles(existing.files, files)) fail('identity-mismatch', 'Existing build output ' + digest + ' does not match the sources; delete that folder and build again.');
    return summary(destination);
  }
  // Links above the output folder are followed; the Kordrun-owned destination itself was checked with lstat above.
  ensureFolder(outputRoot, 'artifact-invalid', 'The build output folder', ' Nothing changed.');
  const staging = join(outputRoot, '.staging-' + randomUUID());
  mkdirSync(staging);
  for (const name of names) {
    mkdirSync(dirname(join(staging, name)), { recursive: true });
    writeFileSync(join(staging, name), stored.get(name), { flag: 'wx' });
  }
  writeFileSync(join(staging, METADATA), metadata, { flag: 'wx' });
  renameWithRetry(staging, destination);
  return summary(destination);
}

function sameFiles(a, b) {
  const left = Object.keys(a), right = Object.keys(b);
  return left.length === right.length && left.every(name => Object.hasOwn(b, name) && a[name] === b[name]);
}

const ARTIFACT = { where: 'The artifact', kind: 'artifact', tail: '', linkReason: 'artifact-invalid', notFolderReason: 'artifact-invalid', missingReason: 'artifact-invalid' };
// Existing-target refusals echo the installed version when known and the candidate version, then the recovery pointer.
const versionTail = (installed, candidate) => (installed === undefined ? ' Candidate ' + safeVersion(candidate) : ' Installed ' + safeVersion(installed)
  + ', candidate ' + safeVersion(candidate)) + '. Nothing changed. ' + RECOVERY;
const targetContext = (installed, candidate) => ({ where: 'skills/kordrun', kind: 'install', tail: versionTail(installed, candidate), linkReason: 'link-target',
  notFolderReason: 'not-managed', missingReason: 'not-managed' });
const stagingContext = name => ({ where: 'The staged copy', kind: 'install', tail: ' The staging folder ' + name + ' in the Claude configuration directory was left in place for inspection; remove it manually.',
  linkReason: 'artifact-invalid', notFolderReason: 'artifact-invalid', missingReason: 'artifact-invalid' });

// Reads kordrun-install.json. Schema 1 is recognized only so that it can be refused as a different version.
function readMetadata(folder, c) {
  const path = join(folder, METADATA);
  const stat = lstatOrNull(path);
  if (!stat) fail('not-managed', c.where + ' has no kordrun-install.json, so it is not a managed Kordrun ' + c.kind + '.' + c.tail);
  const invalid = detail => fail('metadata-invalid', c.where + ' has an invalid kordrun-install.json (' + detail + ').' + c.tail);
  if (stat.isSymbolicLink() || !stat.isFile()) invalid('not a regular file');
  if (stat.size > MAX_FILE_BYTES) invalid('larger than 2 MiB');
  const bytes = readFileSync(path);
  const text = storedText(bytes);
  if (text === null) invalid('not UTF-8 text with LF line endings, no BOM and no NUL');
  let meta;
  try { meta = JSON.parse(text); } catch { invalid('not valid JSON'); }
  if (!isPlainObject(meta)) invalid('not a JSON object');
  if (meta.owner !== 'kordrun') fail('not-managed', c.where + ' has a kordrun-install.json that Kordrun did not write, so it is not a managed Kordrun ' + c.kind + '.' + c.tail);
  if (meta.schema_version === LEGACY_SCHEMA_VERSION) return { legacy: true, version: meta.version, bytes };
  if (meta.schema_version !== SCHEMA_VERSION) invalid('unsupported schema_version');
  const keys = Object.keys(meta).sort(byCodePoint).join(',');
  if (keys !== 'files,owner,schema_version,source_hash,version') invalid('unexpected or missing fields');
  if (typeof meta.source_hash !== 'string' || !HEX64.test(meta.source_hash)) invalid('source_hash is not a sha256 hex digest');
  if (typeof meta.version !== 'string' || meta.version === '') invalid('version is missing');
  if (!isPlainObject(meta.files) || Object.keys(meta.files).length === 0) invalid('files is not a non-empty object');
  if (Object.hasOwn(meta.files, METADATA)) invalid('files lists kordrun-install.json itself');
  for (const value of Object.values(meta.files)) if (typeof value !== 'string' || !HEX64.test(value)) invalid('a file hash is not a sha256 hex digest');
  return { legacy: false, meta, bytes };
}

export function verifyPlugin(folder, context = ARTIFACT) {
  const c = context;
  const stat = lstatOrNull(folder);
  if (!stat) fail(c.missingReason, c.where + ' folder does not exist.' + c.tail);
  if (stat.isSymbolicLink()) fail(c.linkReason, c.where + ' folder is a link or junction; pass or keep a real folder.' + c.tail);
  if (!stat.isDirectory()) fail(c.notFolderReason, c.where + ' is not a folder.' + c.tail);
  const record = readMetadata(folder, c);
  if (record.legacy) fail('different-version', c.where + ' is a legacy schema 1 Kordrun ' + c.kind + ' (version ' + safeVersion(record.version) + '); only schema 2 is accepted. Nothing changed. ' + RECOVERY);
  const { meta, bytes: metaBytes } = record;

  const { files: actual, irregular } = walk(folder);
  if (irregular.length) fail('unowned-files', c.where + ' contains links or special files that Kordrun never creates: ' + listNames(irregular) + '.' + c.tail);
  const listed = Object.keys(meta.files).sort(byCodePoint);
  const listedSet = new Set(listed);
  const present = new Set(actual.filter(name => name !== METADATA));
  const missing = listed.filter(name => !present.has(name));
  if (missing.length) fail('missing-files', c.where + ' is missing files that kordrun-install.json lists: ' + listNames(missing) + '.' + c.tail);
  const unowned = [...present].filter(name => !listedSet.has(name)).sort(byCodePoint);
  if (unowned.length) fail('unowned-files', c.where + ' has unowned files that kordrun-install.json does not list: ' + listNames(unowned) + '.' + c.tail);
  const offList = listed.filter(name => !allowedArtifactName(name));
  if (offList.length) fail('artifact-invalid', c.where + ' lists files outside the artifact allowlist: ' + listNames(offList) + '.' + c.tail);
  const absent = requiredNames.filter(name => !listedSet.has(name));
  if (absent.length) fail('artifact-invalid', c.where + ' lacks required files: ' + listNames(absent) + '.' + c.tail);

  const texts = new Map(), changed = [], nonCanonical = [];
  for (const name of listed) {
    const fileStat = lstatSync(join(folder, name));
    if (fileStat.size > MAX_FILE_BYTES) fail('artifact-invalid', c.where + ' has a file larger than 2 MiB: ' + safeName(name) + '.' + c.tail);
    const bytes = readFileSync(join(folder, name));
    if (hash(bytes) !== meta.files[name]) { changed.push(name); continue; }
    const text = storedText(bytes);
    if (text === null) nonCanonical.push(name); else texts.set(name, text);
  }
  if (changed.length) fail('content-changed', c.where + ' has content changed since it was built: ' + listNames(changed) + '.' + c.tail);
  if (nonCanonical.length) fail('identity-mismatch', c.where + ' has files that are not UTF-8 text with LF line endings, no BOM and no NUL: ' + listNames(nonCanonical) + '.' + c.tail);

  const mismatch = detail => fail('identity-mismatch', c.where + ': ' + detail + '.' + c.tail);
  let manifest;
  try { manifest = JSON.parse(texts.get(MANIFEST)); } catch { mismatch(MANIFEST + ' is not valid JSON'); }
  if (!isPlainObject(manifest) || typeof manifest.version !== 'string') mismatch(MANIFEST + ' has no version');
  if (texts.get(MANIFEST) !== serialize(manifest)) mismatch(MANIFEST + ' is not in canonical form');
  if (manifest.version !== meta.version) mismatch('manifest version ' + safeVersion(manifest.version) + ' differs from kordrun-install.json version ' + safeVersion(meta.version));
  const suffix = '.' + meta.source_hash.slice(0, 12);
  if (manifest.version.length <= suffix.length || !manifest.version.endsWith(suffix)) mismatch('version ' + safeVersion(meta.version) + ' does not end in the source_hash prefix ' + suffix);
  const canonical = new Map(texts);
  canonical.set(MANIFEST, serialize({ ...manifest, version: manifest.version.slice(0, -suffix.length) }));
  if (canonicalDigest(canonical) !== meta.source_hash) mismatch('the recomputed content digest differs from source_hash in kordrun-install.json');
  return { ...meta, file_count: listed.length + 1, install_record_sha256: hash(metaBytes) };
}

function leftoverStaging(home) {
  let names;
  try { names = readdirSync(home); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return []; throw error; }
  return names.filter(name => STAGING_PATTERN.test(name)).sort(byCodePoint);
}

const realDevice = path => statSync(path).dev;

// Test seams, never passed by the command line; without them the install is unchanged:
// - `beforeCopy({ artifact })`: run after the candidate is verified and the target is found absent, just before staging.
// - `deviceOf(path, role)`: returns the device of the Claude directory (role 'config-home') or skills (role 'skills');
//   defaults to statSync(path).dev. Lets a test simulate a skills folder on another device.
// - `publishOps`: an object with optional `mkdirSync` and/or `renameSync` functions (defaults: node:fs), used only for
//   the calls that create or replace skills/kordrun during publication: the POSIX claim mkdirSync(target) and the final
//   renameSync(staging, target). The cleanup of the installer's own claim always uses node:fs.
export function installPlugin(artifact, configHome, { configHomeSource = 'flag', beforeCopy, deviceOf = realDevice, publishOps } = {}) {
  if (typeof configHome !== 'string' || configHome === '' || !isAbsolute(configHome)) fail('config-home-relative', 'The Claude configuration directory must be an absolute path; nothing changed.');
  if (!CONFIG_HOME_SOURCES.includes(configHomeSource)) fail('usage', 'configHomeSource must be one of ' + CONFIG_HOME_SOURCES.join(', ') + '.');
  if (typeof artifact !== 'string' || artifact === '') fail('usage', USAGE);
  if (beforeCopy !== undefined && typeof beforeCopy !== 'function') fail('usage', 'beforeCopy must be a function when given.');
  if (typeof deviceOf !== 'function') fail('usage', 'deviceOf must be a function when given.');
  if (publishOps !== undefined && (publishOps === null || typeof publishOps !== 'object')) fail('usage', 'publishOps must be an object when given.');
  for (const member of ['mkdirSync', 'renameSync']) {
    if (publishOps?.[member] !== undefined && typeof publishOps[member] !== 'function') fail('usage', 'publishOps.' + member + ' must be a function when given.');
  }
  const ops = { mkdirSync: publishOps?.mkdirSync ?? mkdirSync, renameSync: publishOps?.renameSync ?? renameSync };
  const artifactDir = resolve(artifact);
  const candidate = verifyPlugin(artifactDir, ARTIFACT);
  const home = resolve(configHome), skills = join(home, 'skills'), target = join(skills, 'kordrun');
  const candidateTail = versionTail(undefined, candidate.version);
  // The Claude directory and skills belong to the user: links there are followed, missing folders created.
  ensureFolder(home, 'not-managed', 'The Claude configuration directory', candidateTail);
  ensureFolder(skills, 'not-managed', 'skills in the Claude configuration directory', candidateTail);
  // Leftovers from interrupted installs are reported, never removed.
  const leftover = leftoverStaging(home);
  const result = unchanged => ({ target: realpathSync(target), version: candidate.version, source_hash: candidate.source_hash, unchanged,
    config_home_source: configHomeSource, leftover_staging: leftover });

  // The Kordrun-owned target is checked with lstat: never a link. Nothing is ever removed or overwritten.
  const existing = lstatOrNull(target);
  if (existing) {
    if (existing.isSymbolicLink()) fail('link-target', 'skills/kordrun is a link or junction (possibly dangling); Kordrun installs only into a real folder.' + candidateTail);
    if (!existing.isDirectory()) fail('not-managed', 'skills/kordrun exists but is not a folder, so it is not a managed Kordrun install.' + candidateTail);
    const installed = readMetadata(target, targetContext(undefined, candidate.version));
    const installedVersion = installed.legacy ? installed.version : installed.meta.version;
    if (installed.legacy || installed.meta.source_hash !== candidate.source_hash) {
      fail('different-version', 'skills/kordrun: installed ' + safeVersion(installedVersion) + ', candidate ' + safeVersion(candidate.version) + '; nothing changed. ' + RECOVERY);
    }
    const context = targetContext(installedVersion, candidate.version);
    const verified = verifyPlugin(target, context);
    if (verified.source_hash !== candidate.source_hash || !sameFiles(verified.files, candidate.files)) fail('identity-mismatch', 'skills/kordrun does not match the candidate file map.' + context.tail);
    return result(true);
  }

  // Staging happens in the Claude directory and one rename moves it into skills; a rename cannot cross devices
  // (a skills link or junction to another drive or file system), so that case is refused before anything is written.
  if (deviceOf(home, 'config-home') !== deviceOf(skills, 'skills')) {
    fail('not-managed', 'skills in the Claude configuration directory is on a different drive or file system than the Claude configuration directory; '
      + 'the install is staged in the Claude configuration directory and moved into skills by one rename, which cannot cross devices.' + candidateTail);
  }
  if (beforeCopy) beforeCopy({ artifact: artifactDir });
  const stagingName = '.kordrun-install-' + randomUUID();
  const staging = join(home, stagingName);
  mkdirSync(staging);
  for (const name of [...Object.keys(candidate.files).sort(byCodePoint), METADATA]) {
    mkdirSync(dirname(join(staging, name)), { recursive: true });
    writeFileSync(join(staging, name), readFileSync(join(artifactDir, name)), { flag: 'wx' });
  }
  // The copy is verified again, so an artifact changed after the first check is never installed.
  const staged = verifyPlugin(staging, stagingContext(stagingName));
  if (staged.install_record_sha256 !== candidate.install_record_sha256) fail('identity-mismatch', 'The artifact changed while it was copied.' + stagingContext(stagingName).tail);
  publish(staging, target, ops, () => fail('install-collision', 'skills/kordrun appeared while this install was being staged (another install or process created it); '
    + 'it was left unchanged. The verified staging folder ' + stagingName + ' in the Claude configuration directory was kept; remove it manually once no install is running. '
    + 'Candidate ' + safeVersion(candidate.version) + '. ' + RECOVERY));
  return result(false);
}

export function main(argv = process.argv.slice(2), env = process.env) {
  let parsed;
  try {
    parsed = parseArgs({ args: argv, allowPositionals: true, strict: true, options: { 'config-home': { type: 'string' }, artifact: { type: 'string' } } });
  } catch { fail('usage', USAGE); }
  const { values, positionals } = parsed;
  const [verb, ...rest] = positionals;
  const print = value => { process.stdout.write(JSON.stringify(value) + '\n'); return value; };
  if (verb === 'build') {
    if (rest.length || values.artifact !== undefined || values['config-home'] !== undefined) fail('usage', USAGE);
    const { destination, version, digest, source_hash, file_count } = buildPlugin();
    return print({ destination, version, digest, source_hash, file_count });
  }
  if (verb === 'verify') {
    if (rest.length !== 1 || rest[0] === '' || values.artifact !== undefined || values['config-home'] !== undefined) fail('usage', USAGE);
    const { version, source_hash, file_count, install_record_sha256 } = verifyPlugin(resolve(rest[0]));
    return print({ version, source_hash, file_count, install_record_sha256 });
  }
  if (verb !== 'install' || rest.length || values.artifact === '') fail('usage', USAGE);
  let home, source;
  if (values['config-home'] !== undefined) [home, source] = [values['config-home'], 'flag'];
  else if (env.CLAUDE_CONFIG_DIR !== undefined) [home, source] = [env.CLAUDE_CONFIG_DIR, 'CLAUDE_CONFIG_DIR'];
  else [home, source] = [join(homedir(), '.claude'), 'default'];
  if (home === '' || !isAbsolute(home)) {
    const origin = source === 'flag' ? '--config-home' : source === 'CLAUDE_CONFIG_DIR' ? 'CLAUDE_CONFIG_DIR' : 'The default home directory';
    fail('config-home-relative', origin + ' must name an absolute Claude configuration directory; it is empty or relative. Nothing changed.');
  }
  const artifact = values.artifact !== undefined ? resolve(values.artifact) : buildPlugin().destination;
  const result = installPlugin(artifact, home, { configHomeSource: source });
  if (result.leftover_staging.length) {
    process.stderr.write('kordrun-plugin: warning: leftover staging folders in the Claude configuration directory: ' + result.leftover_staging.join(', ') + '; remove them manually once no install is running.\n');
  }
  return print(result);
}

function formatError(error) {
  if (error instanceof PluginError) return 'kordrun-plugin: ' + error.reason + ': ' + error.sentence;
  // Unexpected system errors carry absolute paths in their messages; print only the code and operation.
  const detail = [error?.code, error?.syscall].filter(value => typeof value === 'string' && /^[A-Za-z0-9_]{1,40}$/.test(value)).join(' ');
  return 'kordrun-plugin: unexpected: ' + (detail || 'internal error') + '; nothing further is printed so that no absolute path is echoed.';
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try { main(); } catch (error) { process.stderr.write(formatError(error) + '\n'); process.exitCode = 1; }
}
