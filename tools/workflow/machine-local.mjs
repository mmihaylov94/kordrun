// Machine-local resolution: the user audit data directory, the collector install directory and the Claude
// executable. Tiers, highest first: flag, environment (KORDRUN_* before DAYFLOW_*), the machine-local file,
// then the default. Pure apart from existence checks and reading the machine-local file; it never creates,
// copies or moves anything, and it never imports the configuration loader (the hook path stays light).
// Diagnostics, warnings and thrown messages name sources and variables only, never their values.
import { existsSync, lstatSync, readFileSync, realpathSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { posix, win32 } from 'node:path';
import { decodeUtf8, parseJson } from './config-json.mjs';

export const POINTERS = ['/machine/audit_data_dir', '/machine/collector_install_dir', '/machine/claude_executable'];
/** Canonical name first, legacy name second. */
export const ENV_NAMES = {
  '/machine/audit_data_dir': ['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME'],
  '/machine/collector_install_dir': ['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME'],
  '/machine/claude_executable': ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN'],
};
export const FLAG_NAMES = { '/machine/audit_data_dir': '--data-dir', '/machine/collector_install_dir': '--install-dir' };
export const GUARD_NAMES = ['KORDRUN_REQUIRE_OVERRIDES', 'DAYFLOW_REQUIRE_OVERRIDES'];
export const MACHINE_FILE_ENV = 'KORDRUN_MACHINE_FILE';
export const FILE_SOURCE = 'machine-local-file';
export const STORE_CONFLICT = 'ERR_KORDRUN_STORE_CONFLICT';
export const STORE_SPLIT = 'ERR_KORDRUN_STORE_SPLIT';
export const MACHINE_INVALID = 'ERR_KORDRUN_MACHINE_INVALID';
/** Coded failures that callers must propagate instead of falling back to another store. */
export const STORE_ERROR_CODES = Object.freeze([STORE_CONFLICT, STORE_SPLIT, MACHINE_INVALID]);

const FILE_KEYS = { audit_data_dir: '/machine/audit_data_dir', collector_install_dir: '/machine/collector_install_dir', claude_executable: '/machine/claude_executable' };
// Project configuration keys belong to the reviewed project file, never to the machine-local file.
const PROJECT_KEYS = new Set(['$schema', 'project', 'repository', 'tasks', 'commands', 'verification', 'ci', 'manual_acceptance', 'docs', 'agents', 'concurrency']);
const MAX_FILE = 64 * 1024;
const PATH_EXPECTED = 'an absolute native path (~ and environment variables are not expanded)';

const isWindows = platform => platform === 'win32' || platform === 'windows';
const pathApi = platform => isWindows(platform) ? win32 : posix;
const set = value => typeof value === 'string' && value !== '';

/** The test guard: either name set to '1' (logical OR). */
export function requireOverridesGuard(env = process.env) {
  return GUARD_NAMES.some(name => env?.[name] === '1');
}

export function nativeAbsolute(platform, value) {
  if (typeof value !== 'string' || value.startsWith('~')) return false;
  if (isWindows(platform)) return /^[A-Za-z]:[\\/]/u.test(value) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/u.test(value);
  return value.startsWith('/');
}

/**
 * The shared same-path rule for a KORDRUN_* / DAYFLOW_* pair: lexical only (no filesystem access, no realpath),
 * after path normalization, trailing separators removed, case-insensitive on Windows. config-loader.mjs keeps a
 * byte-for-byte copy of this function (its import rule allows only config-* modules); tests pin that both agree.
 */
export function lexicalPathKey(platform, value) {
  const api = isWindows(platform) ? win32 : posix;
  let text = api.normalize(value);
  const root = api.parse(text).root;
  while (text.length > root.length && /[\\/]$/u.test(text)) text = text.slice(0, -1);
  return isWindows(platform) ? text.toLowerCase() : text;
}

/** True when two values name the same path under the shared lexical rule. */
export function samePath(platform, a, b) {
  return lexicalPathKey(platform, a) === lexicalPathKey(platform, b);
}

/**
 * Filesystem comparison form: resolved (real path when it exists on this host), case-folded on Windows. Used only
 * for the repository containment check and the split guard, never for the variable-pair rule.
 */
export function machinePathKey(platform, value) {
  const api = pathApi(platform);
  let resolved = api.resolve(value);
  if ((process.platform === 'win32') === isWindows(platform)) {
    try { resolved = realpathSync.native(resolved); } catch { /* compared in resolved form */ }
  }
  const root = api.parse(resolved).root;
  while (resolved.length > root.length && /[\\/]$/u.test(resolved)) resolved = resolved.slice(0, -1);
  return isWindows(platform) ? resolved.toLowerCase() : resolved;
}

function diagnostic(code, source, pointer, problem, expected, fix) {
  return { code, layer: 'machine-local', source, pointer, problem, expected, fix,
    message: `${source}:${pointer || '/'}: ${problem}; expected ${expected}; fix ${fix}` };
}

function coded(code, message, diagnostics = []) {
  return Object.assign(new Error(message), { code, diagnostics });
}

function invalid(diagnostics) {
  return coded(MACHINE_INVALID, 'Machine-local configuration is invalid:\n' + diagnostics.map(item => item.message).join('\n'), diagnostics);
}

const notAbsolute = (source, pointer, platform) => diagnostic('machine.not-absolute', source, pointer,
  'value is not an absolute native path', `${PATH_EXPECTED} for ${isWindows(platform) ? 'windows' : 'linux'}`, 'set an absolute path');

/** Location of the machine-local file; KORDRUN_MACHINE_FILE (absolute) replaces the platform default. */
export function machineFileLocation({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const api = pathApi(platform);
  if (set(env[MACHINE_FILE_ENV])) {
    if (!nativeAbsolute(platform, env[MACHINE_FILE_ENV])) throw invalid([notAbsolute('env:' + MACHINE_FILE_ENV, '', platform)]);
    return env[MACHINE_FILE_ENV];
  }
  if (isWindows(platform)) {
    const roaming = set(env.APPDATA) && win32.isAbsolute(env.APPDATA) ? env.APPDATA : win32.join(home, 'AppData', 'Roaming');
    return win32.join(roaming, 'Kordrun', 'machine.json');
  }
  const config = set(env.XDG_CONFIG_HOME) && posix.isAbsolute(env.XDG_CONFIG_HOME) ? env.XDG_CONFIG_HOME : posix.join(home, '.config');
  return api.join(config, 'kordrun', 'machine.json');
}

function insideRoot(platform, root, path) {
  const base = machinePathKey(platform, root), target = machinePathKey(platform, path);
  const separator = isWindows(platform) ? '\\' : '/';
  return target === base || target.startsWith(base.endsWith(separator) ? base : base + separator);
}

/**
 * Strict machine-local file: { "schema_version": 1, "audit_data_dir"?, "collector_install_dir"?,
 * "claude_executable"? } with absolute native paths. Absent file: present false, no diagnostics.
 */
export function readMachineFile(path, { repositoryRoot, platform = process.platform } = {}) {
  const result = { present: false, entries: [], diagnostics: [] };
  const fail = (code, pointer, problem, expected, fix) => { result.diagnostics.push(diagnostic(code, FILE_SOURCE, pointer, problem, expected, fix)); };
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return result;
    result.present = true;
    fail('machine.malformed', '', 'the machine-local file cannot be read', 'a readable regular file', 'check the file permissions');
    return result;
  }
  result.present = true;
  if (repositoryRoot && insideRoot(platform, repositoryRoot, path)) {
    fail('machine.file-in-repository', '', 'the machine-local file is inside the repository', 'a file outside every repository', 'move the file to the user configuration directory');
    return result;
  }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_FILE) {
    fail('machine.malformed', '', 'the machine-local file is not a bounded regular file', `a regular file of at most ${MAX_FILE} bytes`, 'replace it with a regular JSON file');
    return result;
  }
  const decoded = decodeUtf8(readFileSync(path));
  if (!decoded.ok) { fail('machine.malformed', '', 'the file is not valid UTF-8', 'UTF-8 JSON', 'save the file as UTF-8'); return result; }
  const parsed = parseJson(decoded.text);
  if (!parsed.ok) {
    for (const error of parsed.errors) {
      if (error.code === 'parse.duplicate-key') fail('machine.duplicate', error.pointer, 'duplicate key', 'unique keys', 'remove one of the duplicate keys');
      else fail('machine.malformed', '', `invalid JSON at line ${error.line}, column ${error.column}`, 'a JSON object', 'correct the JSON syntax');
    }
    return result;
  }
  const value = parsed.value;
  if (value === null || typeof value !== 'object' || Array.isArray(value)) {
    fail('machine.malformed', '', 'the document is not a JSON object', 'a JSON object', 'write a JSON object');
    return result;
  }
  if (value.schema_version !== 1) fail('machine.malformed', '/schema_version', 'schema_version is missing or unsupported', 'schema_version 1', 'set "schema_version": 1');
  for (const key of Object.keys(value)) {
    if (key === 'schema_version') continue;
    const pointer = '/' + key.replaceAll('~', '~0').replaceAll('/', '~1');
    if (PROJECT_KEYS.has(key)) { fail('machine.layer-forbidden', pointer, 'not allowed in the machine-local layer', 'machine-local values only', 'move the setting to the project file through review'); continue; }
    if (!Object.hasOwn(FILE_KEYS, key)) { fail('machine.unknown-key', /^[A-Za-z0-9_]{1,64}$/u.test(key) ? pointer : '/<key>', 'unknown machine-local key', 'one of ' + Object.keys(FILE_KEYS).join(', '), 'remove the key'); continue; }
    const entry = value[key];
    if (entry === null) { fail('machine.malformed', pointer, 'null is invalid (there is no deletion marker)', 'an absolute native path string', 'set an absolute path or remove the key'); continue; }
    if (typeof entry !== 'string') { fail('machine.malformed', pointer, 'value is not a string', 'an absolute native path string', 'set an absolute path or remove the key'); continue; }
    if (!nativeAbsolute(platform, entry)) { result.diagnostics.push(notAbsolute(FILE_SOURCE, pointer, platform)); continue; }
    result.entries.push({ pointer: FILE_KEYS[key], value: entry });
  }
  if (result.diagnostics.length) result.entries = [];
  return result;
}

// --------------------------------------------------------------------------------------------------
// Defaults (pure). The legacy locations stay in use while they exist (clarification C2).
// --------------------------------------------------------------------------------------------------
function dataHome(platform, env, home) {
  if (isWindows(platform)) return set(env.LOCALAPPDATA) && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
  return set(env.XDG_DATA_HOME) && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
}

/** { legacy, canonical } default directories for a pointer; null for the Claude executable (no path default). */
export function defaultLocations(pointer, { platform = process.platform, env = process.env, home = homedir() } = {}) {
  const leaf = { '/machine/audit_data_dir': 'agent-audit', '/machine/collector_install_dir': 'collector' }[pointer];
  if (!leaf) return null;
  const base = dataHome(platform, env, home);
  const api = pathApi(platform);
  return isWindows(platform)
    ? { legacy: api.join(base, 'Dayflow', leaf), canonical: api.join(base, 'Kordrun', leaf) }
    : { legacy: api.join(base, 'dayflow', leaf), canonical: api.join(base, 'kordrun', leaf) };
}

/** C2 default tier: both exist -> conflict; legacy only -> legacy; otherwise canonical. Throws coded. */
export function selectDefault(pointer, options = {}) {
  const locations = defaultLocations(pointer, options);
  if (!locations) return null;
  const legacy = existsSync(locations.legacy), canonical = existsSync(locations.canonical);
  const what = pointer === '/machine/audit_data_dir' ? 'audit stores' : 'collector install directories';
  if (legacy && canonical) {
    throw coded(STORE_CONFLICT, `Two ${what} exist (the legacy Dayflow and the Kordrun default locations); migrate explicitly in roadmap step 9. Nothing was read or written.`,
      [diagnostic('store.conflict', 'default', pointer, `both the legacy and the Kordrun default ${what} exist`, 'one store', 'migrate explicitly in roadmap step 9')]);
  }
  return legacy ? { value: locations.legacy, legacy: true } : { value: locations.canonical, legacy: false };
}

/**
 * The C2-selected directory defaults, for resolveMachineLocal({ defaults }) and so for the loader's
 * `default` label. Empty under the test guard. Two default audit stores throw ERR_KORDRUN_STORE_CONFLICT (the
 * runtime reads that store). Two default collector install directories do not: the runtime never uses that
 * directory, so its default is omitted and a labels-only warning is recorded instead; the collector's own
 * resolution (resolveMachineDir) keeps refusing with ERR_KORDRUN_STORE_CONFLICT. The warnings travel on a
 * non-enumerable `warnings` property that resolveMachineLocal adds to its own warnings.
 */
export function machineDefaults({ platform = process.platform, env = process.env, home = homedir() } = {}) {
  const result = {};
  const warnings = [];
  Object.defineProperty(result, 'warnings', { value: warnings, enumerable: false });
  if (requireOverridesGuard(env)) return result;
  result['/machine/audit_data_dir'] = selectDefault('/machine/audit_data_dir', { platform, env, home }).value;
  try {
    result['/machine/collector_install_dir'] = selectDefault('/machine/collector_install_dir', { platform, env, home }).value;
  } catch (error) {
    if (error.code !== STORE_CONFLICT) throw error;
    warnings.push('default:/machine/collector_install_dir: both the legacy and the Kordrun default collector install directories exist; the default is omitted here (the collector refuses until an explicit migration in roadmap step 9).');
  }
  return result;
}

// --------------------------------------------------------------------------------------------------
// Test-guard roots (step 7 D8): the real account's default Kordrun and Dayflow locations
// --------------------------------------------------------------------------------------------------
/**
 * The real account's default roots that an explicit override may neither name nor lie inside while the test guard
 * is on: the data homes `<LOCALAPPDATA>\Kordrun` and `<LOCALAPPDATA>\Dayflow` (POSIX `$XDG_DATA_HOME/{kordrun,dayflow}`),
 * the machine-file folder `<APPDATA>\Kordrun` (POSIX `$XDG_CONFIG_HOME/kordrun`) and `~/.claude`. Each is computed from
 * `env` and from an empty environment, for `home` (default: homedir(), which follows USERPROFILE/HOME) and for the
 * operating system's profile directory (which ignores a redirected USERPROFILE/HOME). Pure apart from userInfo().
 */
export function realDefaultRoots({ env = process.env, platform = process.platform, home } = {}) {
  const api = pathApi(platform);
  const homes = new Set([home ?? homedir()]);
  try { homes.add(userInfo().homedir); } catch { /* no profile information */ }
  const roots = new Set();
  for (const base of homes) {
    if (!set(base)) continue;
    for (const variant of [env ?? {}, {}]) {
      const data = dataHome(platform, variant, base);
      if (isWindows(platform)) {
        roots.add(api.join(data, 'Kordrun'));
        roots.add(api.join(data, 'Dayflow'));
        const roaming = set(variant.APPDATA) && win32.isAbsolute(variant.APPDATA) ? variant.APPDATA : win32.join(base, 'AppData', 'Roaming');
        roots.add(api.join(roaming, 'Kordrun'));
      } else {
        roots.add(api.join(data, 'kordrun'));
        roots.add(api.join(data, 'dayflow'));
        const config = set(variant.XDG_CONFIG_HOME) && posix.isAbsolute(variant.XDG_CONFIG_HOME) ? variant.XDG_CONFIG_HOME : posix.join(base, '.config');
        roots.add(api.join(config, 'kordrun'));
      }
      roots.add(api.join(base, '.claude'));
    }
  }
  return [...roots];
}

/** True when `path` equals `parent` or lies inside it (machinePathKey form; links resolved where possible). */
export function pathWithin(path, parent, platform = process.platform) {
  if (!set(path) || !set(parent)) return false;
  const separator = isWindows(platform) ? '\\' : '/';
  const target = machinePathKey(platform, path);
  const base = machinePathKey(platform, parent);
  return target === base || target.startsWith(base.endsWith(separator) ? base : base + separator);
}

/**
 * True when `path` equals one of realDefaultRoots(options) or lies inside one (filesystem comparison form, so a
 * differently cased or trailing-separator spelling on Windows still matches). Options as realDefaultRoots.
 */
export function insideRealDefault(path, options = {}) {
  if (!set(path)) return false;
  const platform = options.platform ?? process.platform;
  const separator = isWindows(platform) ? '\\' : '/';
  const target = machinePathKey(platform, path);
  return realDefaultRoots(options).some(root => {
    const base = machinePathKey(platform, root);
    return target === base || target.startsWith(base.endsWith(separator) ? base : base + separator);
  });
}

// --------------------------------------------------------------------------------------------------
// Tier resolution
// --------------------------------------------------------------------------------------------------
function envTier(pointer, env, platform, diagnostics, warnings) {
  const [canonical, legacy] = ENV_NAMES[pointer];
  const values = {};
  for (const name of [canonical, legacy]) {
    if (!set(env?.[name])) continue;
    if (!nativeAbsolute(platform, env[name])) { diagnostics.push(notAbsolute('env:' + name, pointer, platform)); continue; }
    values[name] = env[name];
  }
  const both = set(env?.[canonical]) && set(env?.[legacy]);
  if (both && values[canonical] !== undefined && values[legacy] !== undefined) {
    if (!samePath(platform, values[canonical], values[legacy])) {
      diagnostics.push(diagnostic('machine.env-conflict', 'env:' + canonical, pointer, `${canonical} and ${legacy} are both set to different paths`,
        'at most one of them, or both naming the same path', `unset ${legacy} or set both to the same path`));
      return null;
    }
    warnings.push(`${canonical} and ${legacy} are both set to the same path; using ${canonical}.`);
    return { label: 'env:' + canonical, value: values[canonical] };
  }
  if (values[canonical] !== undefined) return { label: 'env:' + canonical, value: values[canonical] };
  if (values[legacy] !== undefined && !set(env?.[canonical])) return { label: 'env:' + legacy, value: values[legacy] };
  return null;
}

function readFileTier({ platform, env, home, machineFile, repositoryRoot, guard }, diagnostics) {
  const explicit = set(machineFile) || set(env?.[MACHINE_FILE_ENV]);
  if (guard && !explicit) return null;
  let location;
  if (set(machineFile)) {
    if (!nativeAbsolute(platform, machineFile)) { diagnostics.push(notAbsolute(FILE_SOURCE, '', platform)); return null; }
    location = machineFile;
  } else {
    try { location = machineFileLocation({ platform, env, home }); } catch (error) {
      if (error.code !== MACHINE_INVALID) throw error;
      diagnostics.push(...error.diagnostics);
      return null;
    }
  }
  const file = readMachineFile(location, { repositoryRoot, platform });
  diagnostics.push(...file.diagnostics);
  return file.present ? file : null;
}

function normalized(options) {
  const env = options.env ?? process.env;
  return {
    platform: options.platform ?? process.platform, env, home: options.home ?? homedir(),
    flags: options.flags ?? {}, machineFile: options.machineFile, repositoryRoot: options.repositoryRoot,
    guard: requireOverridesGuard(env),
  };
}

/**
 * Resolves every machine-local pointer. Never throws for invalid input; the caller decides whether
 * diagnostics stop the command. Under the test guard only flags, the environment and an explicitly
 * located file count. `loaderInput` is the matching `machineLocal` option for config-loader.mjs.
 */
export function resolveMachineLocal(options = {}) {
  const ctx = normalized(options);
  const defaults = options.defaults ?? {};
  const diagnostics = [], warnings = Array.isArray(defaults.warnings) ? [...defaults.warnings] : [];
  const values = {}, sources = {};
  const file = readFileTier(ctx, diagnostics);
  for (const pointer of POINTERS) {
    let chosen = null;
    const flag = FLAG_NAMES[pointer];
    if (flag && set(ctx.flags[flag])) {
      if (nativeAbsolute(ctx.platform, ctx.flags[flag])) chosen = { label: 'flag:' + flag, value: ctx.flags[flag] };
      else diagnostics.push(notAbsolute('flag:' + flag, pointer, ctx.platform));
    }
    const fromEnv = envTier(pointer, ctx.env, ctx.platform, diagnostics, warnings);
    chosen ??= fromEnv;
    const entry = file?.entries.find(item => item.pointer === pointer);
    if (!chosen && entry) chosen = { label: FILE_SOURCE, value: entry.value };
    if (!chosen && !ctx.guard && set(defaults[pointer])) {
      if (nativeAbsolute(ctx.platform, defaults[pointer])) chosen = { label: 'default', value: defaults[pointer] };
      else diagnostics.push(notAbsolute('default', pointer, ctx.platform));
    }
    values[pointer] = chosen?.value ?? null;
    sources[pointer] = chosen?.label ?? null;
  }
  const env = {};
  for (const names of Object.values(ENV_NAMES)) for (const name of names) if (set(ctx.env[name])) env[name] = ctx.env[name];
  const flags = {};
  for (const flag of Object.values(FLAG_NAMES)) if (set(ctx.flags[flag])) flags[flag] = ctx.flags[flag];
  const loaderDefaults = {};
  if (!ctx.guard) for (const pointer of POINTERS) if (set(defaults[pointer])) loaderDefaults[pointer] = defaults[pointer];
  return {
    values, sources, diagnostics, warnings,
    loaderInput: { flags, env, file: file ? { entries: file.entries.map(item => ({ ...item })) } : null, defaults: loaderDefaults },
  };
}

/**
 * The user audit data directory with the C2 default rule and the split guard. Returns
 * { dir | null, source, legacy: { dir, source, exists }, warnings }. Throws ERR_KORDRUN_MACHINE_INVALID,
 * ERR_KORDRUN_STORE_CONFLICT or ERR_KORDRUN_STORE_SPLIT (with .diagnostics); messages carry labels only.
 */
export function resolveAuditDataDir(options = {}) {
  const ctx = normalized(options);
  const pointer = '/machine/audit_data_dir';
  const diagnostics = [], warnings = [];
  let chosen = null;
  if (set(ctx.flags['--data-dir'])) {
    if (nativeAbsolute(ctx.platform, ctx.flags['--data-dir'])) chosen = { label: 'flag:--data-dir', value: ctx.flags['--data-dir'] };
    else diagnostics.push(notAbsolute('flag:--data-dir', pointer, ctx.platform));
  }
  const fromEnv = envTier(pointer, ctx.env, ctx.platform, diagnostics, warnings);
  chosen ??= fromEnv;
  // The file is always validated when it is consulted at all, so a broken file never passes silently.
  const file = readFileTier(ctx, diagnostics);
  const entry = file?.entries.find(item => item.pointer === pointer);
  if (!chosen && entry) chosen = { label: FILE_SOURCE, value: entry.value };
  if (diagnostics.length) throw invalid(diagnostics);
  if (!chosen && !ctx.guard) {
    const selected = selectDefault(pointer, ctx);
    chosen = { label: 'default', value: selected.value };
    if (selected.legacy) warnings.push('Using the legacy Dayflow audit store location until an explicit migration (roadmap step 9).');
  }
  // Legacy resolution: what a legacy (DAYFLOW_*-only) consumer would use on this machine.
  const legacyEnv = ctx.env?.DAYFLOW_AUDIT_HOME;
  let legacy = { dir: null, source: null, exists: false };
  if (set(legacyEnv) && nativeAbsolute(ctx.platform, legacyEnv)) legacy = { dir: legacyEnv, source: 'env:DAYFLOW_AUDIT_HOME' };
  else if (!ctx.guard) legacy = { dir: defaultLocations(pointer, ctx).legacy, source: 'default' };
  legacy.exists = Boolean(legacy.dir) && existsSync(legacy.dir);
  const dir = chosen?.value ?? null;
  if (legacy.exists && (!dir || machinePathKey(ctx.platform, dir) !== machinePathKey(ctx.platform, legacy.dir))) {
    throw coded(STORE_SPLIT, `The user audit store resolved from ${chosen?.label ?? 'no source'} differs from the existing legacy store (${legacy.source}); ` +
      'capture would split across two stores. Point KORDRUN_AUDIT_HOME or DAYFLOW_AUDIT_HOME at one store, or migrate explicitly in roadmap step 9.',
      [diagnostic('store.split', chosen?.label ?? 'none', pointer, `the resolved store differs from the existing legacy store (${legacy.source})`, 'one user audit store', 'use the legacy store or migrate explicitly in roadmap step 9')]);
  }
  return { dir, source: chosen?.label ?? null, legacy, warnings };
}

/**
 * A directory pointer other than the audit store (the collector install directory): flag, environment,
 * file, then the C2 default. Returns { dir | null, source, warnings }; throws coded errors.
 */
export function resolveMachineDir(pointer, options = {}) {
  if (pointer === '/machine/audit_data_dir') return resolveAuditDataDir(options);
  if (pointer !== '/machine/collector_install_dir') throw new TypeError('resolveMachineDir supports directory pointers only.');
  const ctx = normalized(options);
  const resolved = resolveMachineLocal({ ...options, defaults: {} });
  const relevant = resolved.diagnostics.filter(item => item.pointer === pointer || item.source === FILE_SOURCE || item.source === 'env:' + MACHINE_FILE_ENV);
  if (relevant.length) throw invalid(relevant);
  if (resolved.values[pointer]) return { dir: resolved.values[pointer], source: resolved.sources[pointer], warnings: resolved.warnings };
  if (ctx.guard) return { dir: null, source: null, warnings: resolved.warnings };
  const selected = selectDefault(pointer, ctx);
  return { dir: selected.value, source: 'default', warnings: resolved.warnings };
}
