// Central audit settings (`audit-central.json`): sync store, credentials, service URL and the private service's database
// and listener settings. Dependency-free and not a collector app file: it reads machine-local.mjs and config-json.mjs
// helpers only and never changes them. Diagnostics and thrown messages name keys, sources and labels, never values.
import { spawnSync } from 'node:child_process';
import { lstatSync, readFileSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import { decodeUtf8, parseJson } from './config-json.mjs';
import { machinePathKey, nativeAbsolute, requireOverridesGuard } from './machine-local.mjs';

export const CENTRAL_FILE_ENV = 'KORDRUN_AUDIT_CENTRAL_FILE';
export const SYNC_HOME_ENV = 'KORDRUN_AUDIT_SYNC_HOME';
export const AUDIT_CENTRAL_INVALID = 'ERR_KORDRUN_AUDIT_CENTRAL_INVALID';
export const AUDIT_SECRET_INVALID = 'ERR_KORDRUN_AUDIT_SECRET_INVALID';
export const CENTRAL_FILE_SOURCE = 'audit-central-file';
export const CENTRAL_FILE_NAME = 'audit-central.json';
export const SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
export const SSL_MODES = Object.freeze(['verify-full', 'require', 'disable']);

const MAX_FILE = 64 * 1024;
const MAX_SECRET = 4 * 1024;
const isWindows = platform => platform === 'win32' || platform === 'windows';
const set = value => typeof value === 'string' && value !== '';
const PATH = 'path', TEXT = 'text', PORT = 'port', URL_KIND = 'url', SCHEMA = 'schema', SSL = 'sslmode';
// Key -> kind. Nested objects are listed separately.
const TOP = { sync_dir: PATH, credential_dir: PATH, service_url: URL_KIND, ca_file: PATH };
const SERVICE = { listen_host: TEXT, listen_port: PORT, tls_cert_file: PATH, tls_key_file: PATH };
const DATABASE = { host: TEXT, port: PORT, name: TEXT, schema: SCHEMA, sslmode: SSL, ca_file: PATH, app_user: TEXT,
  app_password_file: PATH, migrator_user: TEXT, migrator_password_file: PATH };
/** Non-path defaults; they apply under the test guard too (no machine location is involved). */
const VALUE_DEFAULTS = { 'service.listen_host': '127.0.0.1', 'service.listen_port': 4330, 'database.port': 5432,
  'database.schema': 'kordrun_audit', 'database.sslmode': 'verify-full' };
/** Accepted flag leaves (dotted) and the flag names used as source labels. */
export const FLAG_NAMES = Object.freeze({ 'database.schema': '--schema', 'service.listen_host': '--listen-host', 'service.listen_port': '--listen-port' });

function diagnostic(code, source, pointer, problem, expected, fix) {
  return { code, layer: 'audit-central', source, pointer, problem, expected, fix,
    message: `${source}:${pointer || '/'}: ${problem}; expected ${expected}; fix ${fix}` };
}
function invalid(diagnostics) {
  return Object.assign(new Error('Central audit settings are invalid:\n' + diagnostics.map(item => item.message).join('\n')),
    { code: AUDIT_CENTRAL_INVALID, diagnostics });
}
function secretError(label, problem) {
  return Object.assign(new Error(`${label}: ${problem}.`), { code: AUDIT_SECRET_INVALID });
}

/** A plain-object copy of a null-prototype parsed value. */
function plain(value) {
  if (Array.isArray(value)) return value.map(plain);
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, plain(v)]));
  return value;
}

/** True when the path lies inside a Git working tree or repository (any ancestor holds a `.git` entry). */
export function insideGitRepository(path, platform = process.platform) {
  const api = isWindows(platform) ? win32 : posix;
  let current = api.dirname(api.resolve(path));
  for (;;) {
    try { lstatSync(api.join(current, '.git')); return true; } catch { /* keep walking */ }
    if (/[\\/]\.git$/u.test(current)) return true;
    const parent = api.dirname(current);
    if (parent === current) return false;
    current = parent;
  }
}

function insideRoot(platform, root, path) {
  const base = machinePathKey(platform, root), target = machinePathKey(platform, path);
  const separator = isWindows(platform) ? '\\' : '/';
  return target === base || target.startsWith(base.endsWith(separator) ? base : base + separator);
}

function configHome(platform, env, home) {
  if (isWindows(platform)) {
    const roaming = set(env.APPDATA) && win32.isAbsolute(env.APPDATA) ? env.APPDATA : win32.join(home, 'AppData', 'Roaming');
    return win32.join(roaming, 'Kordrun');
  }
  const config = set(env.XDG_CONFIG_HOME) && posix.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : posix.join(home, '.config');
  return posix.join(config, 'kordrun');
}
function dataHome(platform, env, home) {
  if (isWindows(platform)) {
    const local = set(env.LOCALAPPDATA) && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'Kordrun');
  }
  const data = set(env.XDG_DATA_HOME) && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
  return posix.join(data, 'kordrun');
}

/**
 * Where the central settings file is: `{ path, source }`. KORDRUN_AUDIT_CENTRAL_FILE (absolute) wins; otherwise
 * `%APPDATA%\Kordrun\audit-central.json` or `$XDG_CONFIG_HOME/kordrun/audit-central.json`. Under the test guard the
 * default location is ignored (`{ path: null, source: 'none' }`). A relative variable throws ERR_KORDRUN_AUDIT_CENTRAL_INVALID.
 */
export function centralFileLocation({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  if (set(env[CENTRAL_FILE_ENV])) {
    if (!nativeAbsolute(platform, env[CENTRAL_FILE_ENV])) {
      throw invalid([diagnostic('central.not-absolute', 'env:' + CENTRAL_FILE_ENV, '', 'value is not an absolute native path', 'an absolute native path', 'set an absolute path')]);
    }
    return { path: env[CENTRAL_FILE_ENV], source: 'env:' + CENTRAL_FILE_ENV };
  }
  if (requireOverridesGuard(env)) return { path: null, source: 'none' };
  const api = isWindows(platform) ? win32 : posix;
  return { path: api.join(configHome(platform, env, home), CENTRAL_FILE_NAME), source: 'default' };
}

function checkLeaf(kind, value, platform) {
  if (value === null) return 'null is invalid (there is no deletion marker)';
  switch (kind) {
    case PATH: return typeof value === 'string' && nativeAbsolute(platform, value) ? null : 'value is not an absolute native path';
    case TEXT: return typeof value === 'string' && value.trim() !== '' && value.length <= 255 && !/[\0\r\n]/.test(value) ? null : 'value is not a non-empty single-line string';
    case PORT: return Number.isInteger(value) && value >= 1 && value <= 65535 ? null : 'value is not a port number 1-65535';
    case SCHEMA: return typeof value === 'string' && SCHEMA_PATTERN.test(value) ? null : 'value is not a schema name matching ^[a-z_][a-z0-9_]{0,62}$';
    case SSL: return SSL_MODES.includes(value) ? null : 'value is not one of ' + SSL_MODES.join(', ');
    case URL_KIND: {
      if (typeof value !== 'string' || value.length > 2048) return 'value is not a URL';
      let url;
      try { url = new URL(value); } catch { return 'value is not a URL'; }
      if (!['http:', 'https:'].includes(url.protocol)) return 'value is not an http or https URL';
      if (url.username || url.password || url.search || url.hash) return 'the URL must not carry credentials, a query or a fragment';
      return null;
    }
    default: return 'unsupported value';
  }
}
const EXPECTED = { [PATH]: 'an absolute native path string', [TEXT]: 'a non-empty string', [PORT]: 'an integer port', [URL_KIND]: 'an http(s) URL without credentials',
  [SCHEMA]: 'a lowercase schema identifier', [SSL]: 'verify-full, require or disable' };

/**
 * Strict central settings file. Absent file: `{ present: false, settings: null, diagnostics: [] }`. Otherwise strict JSON
 * (UTF-8, duplicate keys refused), at most 64 KiB, a regular file (not a link) outside every repository, schema_version 1,
 * no unknown keys and no null. `settings` is a plain object only when there are no diagnostics.
 */
export function readCentralFile(path, { repositoryRoot, platform = process.platform } = {}) {
  const result = { present: false, settings: null, diagnostics: [] };
  const source = CENTRAL_FILE_SOURCE;
  const fail = (code, pointer, problem, expected, fix) => { result.diagnostics.push(diagnostic(code, source, pointer, problem, expected, fix)); };
  if (!set(path)) return result;
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return result;
    result.present = true;
    fail('central.malformed', '', 'the central settings file cannot be read', 'a readable regular file', 'check the file permissions');
    return result;
  }
  result.present = true;
  if ((repositoryRoot && insideRoot(platform, repositoryRoot, path)) || insideGitRepository(path, platform)) {
    fail('central.file-in-repository', '', 'the central settings file is inside a repository', 'a file outside every repository', 'move the file to the user configuration directory');
    return result;
  }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_FILE) {
    fail('central.malformed', '', 'the central settings file is not a bounded regular file', `a regular file of at most ${MAX_FILE} bytes`, 'replace it with a regular JSON file');
    return result;
  }
  const decoded = decodeUtf8(readFileSync(path));
  if (!decoded.ok) { fail('central.malformed', '', 'the file is not valid UTF-8', 'UTF-8 JSON', 'save the file as UTF-8'); return result; }
  const parsed = parseJson(decoded.text);
  if (!parsed.ok) {
    for (const error of parsed.errors) {
      if (error.code === 'parse.duplicate-key') fail('central.duplicate', error.pointer, 'duplicate key', 'unique keys', 'remove one of the duplicate keys');
      else fail('central.malformed', '', `invalid JSON at line ${error.line}, column ${error.column}`, 'a JSON object', 'correct the JSON syntax');
    }
    return result;
  }
  const value = parsed.value;
  const isObject = item => item !== null && typeof item === 'object' && !Array.isArray(item);
  if (!isObject(value)) { fail('central.malformed', '', 'the document is not a JSON object', 'a JSON object', 'write a JSON object'); return result; }
  if (value.schema_version !== 1) fail('central.malformed', '/schema_version', 'schema_version is missing or unsupported', 'schema_version 1', 'set "schema_version": 1');
  const label = key => /^[A-Za-z0-9_]{1,64}$/u.test(key) ? key : '<key>';
  const check = (object, allowed, prefix) => {
    for (const key of Object.keys(object)) {
      if (prefix === '' && key === 'schema_version') continue;
      const pointer = prefix + '/' + label(key);
      if (!Object.hasOwn(allowed, key)) { fail('central.unknown-key', pointer, 'unknown key', 'one of ' + Object.keys(allowed).join(', '), 'remove the key'); continue; }
      const kind = allowed[key];
      if (typeof kind === 'object') {
        if (object[key] === null) { fail('central.malformed', pointer, 'null is invalid (there is no deletion marker)', 'an object', 'set an object or remove the key'); continue; }
        if (!isObject(object[key])) { fail('central.malformed', pointer, 'value is not an object', 'an object', 'set an object or remove the key'); continue; }
        check(object[key], kind, pointer);
        continue;
      }
      const problem = checkLeaf(kind, object[key], platform);
      if (problem) fail('central.malformed', pointer, problem, EXPECTED[kind], 'correct the value or remove the key');
    }
  };
  check(value, { ...TOP, service: SERVICE, database: DATABASE }, '');
  if (!result.diagnostics.length) result.settings = plain(value);
  return result;
}

const leaf = (value, source) => ({ value: value ?? null, source: value === undefined || value === null ? 'none' : source });

/**
 * Resolve the central settings: `{ file: {path, source}, sync_dir, credential_dir, service_url, ca_file,
 * service: {listen_host, listen_port, tls_cert_file, tls_key_file}, database: {host, port, name, schema, sslmode, ca_file,
 * app_user, app_password_file, migrator_user, migrator_password_file} }`, every leaf `{ value, source }` with source one of
 * `flag:<name>`, `env:<name>`, `audit-central-file`, `default` or `none` (value null).
 * Precedence: sync_dir = KORDRUN_AUDIT_SYNC_HOME, file, default; credential_dir = file, default; other leaves = flag (where
 * FLAG_NAMES allows one), file, value default. Under the test guard there are no path defaults. `flags` is keyed by the
 * dotted leaf (`{ 'database.schema': 'x', 'service.listen_port': 4331 }`). Throws ERR_KORDRUN_AUDIT_CENTRAL_INVALID.
 */
export function resolveAuditCentral({ env = process.env, platform = process.platform, home = homedir(), repositoryRoot, flags = {} } = {}) {
  const location = centralFileLocation({ platform, env, home });
  const read = location.path ? readCentralFile(location.path, { repositoryRoot, platform }) : { present: false, settings: null, diagnostics: [] };
  const diagnostics = [...read.diagnostics];
  const settings = read.settings ?? {};
  for (const [key, value] of Object.entries(flags ?? {})) {
    if (value === undefined) continue;
    if (!Object.hasOwn(FLAG_NAMES, key)) { diagnostics.push(diagnostic('central.unknown-flag', 'flag', '/' + key.replace('.', '/'), 'unsupported flag', Object.values(FLAG_NAMES).join(', '), 'remove the flag')); continue; }
    const [group, name] = key.split('.');
    const kind = (group === 'service' ? SERVICE : DATABASE)[name];
    const problem = checkLeaf(kind, value, platform);
    if (problem) diagnostics.push(diagnostic('central.malformed', 'flag:' + FLAG_NAMES[key], '', problem, EXPECTED[kind], 'correct the flag value'));
  }
  if (set(env[SYNC_HOME_ENV]) && !nativeAbsolute(platform, env[SYNC_HOME_ENV])) {
    diagnostics.push(diagnostic('central.not-absolute', 'env:' + SYNC_HOME_ENV, '', 'value is not an absolute native path', 'an absolute native path', 'set an absolute path'));
  }
  if (diagnostics.length) throw invalid(diagnostics);
  const guard = requireOverridesGuard(env);
  const api = isWindows(platform) ? win32 : posix;
  const fileLeaf = value => leaf(value, CENTRAL_FILE_SOURCE);
  const pick = (group, name) => {
    const dotted = group + '.' + name;
    if (flags && flags[dotted] !== undefined && Object.hasOwn(FLAG_NAMES, dotted)) return { value: flags[dotted], source: 'flag:' + FLAG_NAMES[dotted] };
    const fromFile = settings[group]?.[name];
    if (fromFile !== undefined) return fileLeaf(fromFile);
    if (Object.hasOwn(VALUE_DEFAULTS, dotted)) return { value: VALUE_DEFAULTS[dotted], source: 'default' };
    return { value: null, source: 'none' };
  };
  let syncDir;
  if (set(env[SYNC_HOME_ENV])) syncDir = { value: env[SYNC_HOME_ENV], source: 'env:' + SYNC_HOME_ENV };
  else if (settings.sync_dir !== undefined) syncDir = fileLeaf(settings.sync_dir);
  else syncDir = guard ? { value: null, source: 'none' } : { value: api.join(dataHome(platform, env, home), 'audit-sync'), source: 'default' };
  let credentialDir;
  if (settings.credential_dir !== undefined) credentialDir = fileLeaf(settings.credential_dir);
  else credentialDir = guard ? { value: null, source: 'none' } : { value: api.join(configHome(platform, env, home), 'credentials'), source: 'default' };
  return {
    file: { path: read.present ? location.path : null, source: read.present ? location.source : 'none' },
    sync_dir: syncDir,
    credential_dir: credentialDir,
    service_url: fileLeaf(settings.service_url),
    ca_file: fileLeaf(settings.ca_file),
    service: Object.fromEntries(Object.keys(SERVICE).map(name => [name, pick('service', name)])),
    database: Object.fromEntries(Object.keys(DATABASE).map(name => [name, pick('database', name)])),
  };
}

/**
 * Read a password or credential file: an absolute path to a regular file (not a link) of at most 4 KiB, outside every Git
 * repository, valid UTF-8; on POSIX any group or other permission bit is refused. The secret is the whole file with one
 * trailing `\n` or `\r\n` removed and must not be empty. Errors (ERR_KORDRUN_AUDIT_SECRET_INVALID) name `label` only.
 */
export function readSecretFile(path, { platform = process.platform, label = 'the secret file' } = {}) {
  if (!set(path) || !nativeAbsolute(platform, path)) throw secretError(label, 'is not an absolute path');
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    throw secretError(label, error.code === 'ENOENT' ? 'does not exist' : 'cannot be read');
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw secretError(label, 'is not a regular file');
  if (stat.size > MAX_SECRET) throw secretError(label, `is larger than ${MAX_SECRET} bytes`);
  if (insideGitRepository(path, platform)) throw secretError(label, 'is inside a Git repository');
  if (!isWindows(platform) && (stat.mode & 0o077) !== 0) throw secretError(label, 'is readable or writable by group or others (use mode 0600)');
  let bytes;
  try { bytes = readFileSync(path); } catch { throw secretError(label, 'cannot be read'); }
  let text;
  try { text = new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw secretError(label, 'is not valid UTF-8'); }
  if (text.endsWith('\r\n')) text = text.slice(0, -2);
  else if (text.endsWith('\n')) text = text.slice(0, -1);
  if (text === '') throw secretError(label, 'is empty');
  return text;
}

// Explicit access administration only. Require a pre-protected local directory and
// check any existing file as well. Never repair permissions on a caller's behalf.
export function privateKeyPath(path, { create = false } = {}) {
  const windows = process.platform === 'win32';
  const api = windows ? win32 : posix;
  try {
    if (!nativeAbsolute(process.platform, path) || insideGitRepository(path) ||
        (windows && (!/^[a-z]:\\/i.test(path) || path.slice(2).includes(':')))) return false;
    const directory = api.dirname(path);
    const actual = realpathSync.native(directory);
    if (windows ? actual.toLowerCase() !== api.resolve(directory).toLowerCase() : actual !== api.resolve(directory)) return false;
    for (const entry of create ? [directory] : [directory, path]) {
      const stat = lstatSync(entry);
      if (entry === directory ? !stat.isDirectory() : !stat.isFile() || stat.nlink !== 1) return false;
      if (!windows && (stat.uid !== process.getuid() || (stat.mode & 0o077))) return false;
    }
    if (!windows) return true;
    return windowsKeyFile(path, create ? 'directory' : 'verify');
  } catch { return false; }
}

// The parent has already passed privateKeyPath. Set an explicit owner at creation
// on Windows, where an elevated process can otherwise default to a group owner.
export function createPrivateKeyFile(path, contents) {
  if (process.platform !== 'win32') {
    writeFileSync(path, contents, { flag: 'wx', mode: 0o600, flush: true });
    return;
  }
  if (!windowsKeyFile(path, 'create', contents)) throw new Error('Cannot create private key file.');
}

function windowsKeyFile(path, action, input) {
  // Use native .NET ACLs without provider/module discovery. No values are
  // interpolated into the script. File content travels only over a private pipe.
  const script = [
    "$ErrorActionPreference = 'Stop'",
    '$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User',
    '$path = $env:KEY_PATH',
    '$dir = [IO.Path]::GetDirectoryName($path)',
    '$paths = @($dir)',
    "if ($env:KEY_ACTION -eq 'verify') { $paths += $path }",
    'foreach ($p in $paths) {',
    '  $acl = if ($p -eq $dir) { [IO.Directory]::GetAccessControl($p) } else { [IO.File]::GetAccessControl($p) }',
    '  if ($acl.GetOwner($sid.GetType()).Value -ne $sid.Value) { exit 1 }',
    '  $private = $false',
    '  foreach ($ace in $acl.GetAccessRules($true, $true, $sid.GetType())) {',
    "    if ($ace.AccessControlType -ne 'Allow') { continue }",
    '    if ($ace.IdentityReference.Value -ne $sid.Value) { exit 1 }',
    '    if ($p -eq $path -or ($ace.InheritanceFlags -band 1)) { $private = $true }',
    '  }',
    '  if (!$private) { exit 1 }',
    '}',
    "if ($env:KEY_ACTION -eq 'create') {",
    '  $file = [System.Security.AccessControl.FileSecurity]::new()',
    '  $file.SetOwner($sid)',
    '  $file.SetAccessRuleProtection($true, $false)',
    "  $file.AddAccessRule([System.Security.AccessControl.FileSystemAccessRule]::new($sid, 'FullControl', 'Allow'))",
    '  $stream = [IO.FileStream]::new($path, [IO.FileMode]::CreateNew, [System.Security.AccessControl.FileSystemRights]::Write,',
    '    [IO.FileShare]::None, 4096, [IO.FileOptions]::WriteThrough, $file)',
    '  try { [Console]::OpenStandardInput().CopyTo($stream); $stream.Flush($true) } finally { $stream.Dispose() }',
    '}',
    'exit 0',
  ].join('\n');
  const { SystemRoot, SystemDrive, USERPROFILE, LOCALAPPDATA, APPDATA, TEMP, TMP } = process.env;
  const result = spawnSync(win32.join(SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe'),
    ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command', script], {
      env: { SystemRoot, SystemDrive, USERPROFILE, LOCALAPPDATA, APPDATA, TEMP, TMP, KEY_PATH: path, KEY_ACTION: action },
      input, timeout: 30000, windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'],
    });
  return result.status === 0;
}

/** True when the central settings file exists at its resolved location (no validation; for status gating). */
export function centralFilePresent(options = {}) {
  try {
    const { path } = centralFileLocation(options);
    if (!path) return false;
    lstatSync(path);
    return true;
  } catch { return false; }
}

// Exported for tests and for the sync module's directory checks.
export function directoryExists(path) {
  try { return statSync(path).isDirectory(); } catch { return false; }
}
