// Kordrun project configuration loader, resolver and validator (schema versions 1 and 2).
// Version 1 documents resolve exactly as before; the version 2 schema file is read only when a document declares it.
// Loads <repositoryRoot>/kordrun.config.json for an explicit root and platform, merges the shared defaults,
// the project file, explicit machine-local inputs and a task-override record, and returns either a deep-frozen
// effective configuration with safe resolution metadata or diagnostics only.
// It never executes configured commands and never derives project location, platform or machine values from
// the host environment; the only git calls are the four read-only allowlisted subcommands.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { isAbsolute, join, posix, sep, win32 } from 'node:path';
import { decodeUtf8, escapeControl, joinPointer, looksLikeCredential, parseJson, splitPointer } from './config-json.mjs';
import {
  checkSchemaKeywords, classifyPathDefect, classifyPathRule, schemaDescribes, typeName, validateAgainstSchema,
} from './config-schema.mjs';

export const PROJECT_CONFIG_FILE = 'kordrun.config.json';
export const SUPPORTED_SCHEMA_VERSIONS = Object.freeze([1, 2, 3]);
export const SUPPORTED_PLATFORMS = Object.freeze(['windows', 'linux']);

const P = PROJECT_CONFIG_FILE;
const ALGORITHM = 'sha256-utf8-lf-v1';
const MAX_FILE = 1024 * 1024;
const REDACTED = '<redacted>';
const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];
const MACHINE_POINTERS = ['/machine/audit_data_dir', '/machine/collector_install_dir', '/machine/claude_executable'];
const FLAGS = [['--data-dir', '/machine/audit_data_dir'], ['--install-dir', '/machine/collector_install_dir']];
// Canonical KORDRUN_* name first, legacy name second (same names and rule as machine-local.mjs ENV_NAMES).
const ENVS = [
  ['KORDRUN_AUDIT_HOME', 'DAYFLOW_AUDIT_HOME', '/machine/audit_data_dir'],
  ['KORDRUN_COLLECTOR_HOME', 'DAYFLOW_COLLECTOR_HOME', '/machine/collector_install_dir'],
  ['KORDRUN_CLAUDE_EXECUTABLE', 'DAYFLOW_CLAUDE_BIN', '/machine/claude_executable'],
];
const MACHINE_SOURCE_ORDER = ['flag:--data-dir', 'flag:--install-dir', ...ENVS.flatMap(([canonical, legacy]) => ['env:' + canonical, 'env:' + legacy]), 'machine-local-file', 'default'];
const ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/u;
const BRANCH_PATTERN = /^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9._/-]*$/u;
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,255}$/u;
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const TASK_ID_PATTERN = /^[0-9]{4}-[0-9]{2}-[0-9]{2}-([a-z0-9]+(?:-[a-z0-9]+)*)$/u;
const PATH_EXPECTED = 'a repository-relative POSIX path';
// Equivalent to the schema relativePath rule (no control characters, no empty or dot segments).
const RELATIVE_PATH = /^(?![A-Za-z]:)(?!\.\.?(?:\/|$))[^/\\\u0000-\u001f\u007f]+(?:\/(?!\.\.?(?:\/|$))[^/\\\u0000-\u001f\u007f]+)*$/u;
// Host filesystem semantics only (realpath comparison, root form, git lookup); never used to choose the
// configuration platform.
const HOST_WINDOWS = sep === '\\';
const HOST_CASE_INSENSITIVE = HOST_WINDOWS;
// Version 2: the loader's own copy of the never-neutral names (verification-route.mjs NEVER_NEUTRAL; the loader imports
// only config-* modules) and of the two progress defaults the threshold-order rule compares (progress.mjs DEFAULT_THRESHOLDS).
// All comparisons are case-insensitive, the safe direction on case-insensitive file systems.
const NEVER_NEUTRAL_NAMES = new Set(['agents.md', 'claude.md', 'claude.local.md', 'skill.md', '.gitattributes', '.gitignore', '.gitmodules', '.editorconfig']);
const NEVER_NEUTRAL_FOLDERS = new Set(['.claude', '.claude-plugin', '.github']);
const NEVER_NEUTRAL_ROOT = 'kordrun.config.json';
const PROGRESS_ORDER_DEFAULTS = Object.freeze({ quiet_minutes: 10, probable_stall_minutes: 45 });

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const own = (value, key) => isObject(value) && Object.hasOwn(value, key);
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');
const coded = (Type, code, message) => Object.assign(new Type(message), { code });
const argumentError = message => coded(TypeError, 'ERR_KORDRUN_ARGUMENT', message);
const plainEntries = entries => Object.fromEntries(entries);
/** Echo policy (plan section 5.3): a schema-valid value may be echoed only when it is not credential-shaped. */
const echo = value => (looksLikeCredential(String(value)) ? REDACTED : escapeControl(String(value)));

function toPlain(value, dropComments = false) {
  if (Array.isArray(value)) return value.map(item => toPlain(item, dropComments));
  if (value !== null && typeof value === 'object') {
    return plainEntries(Object.keys(value)
      .filter(key => !(dropComments && (key === '$comment' || key === '$schema')))
      .map(key => [key, toPlain(value[key], dropComments)]));
  }
  return value;
}

function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const key of Object.keys(value)) deepFreeze(value[key]);
  }
  return value;
}

export function platformFromNode(nodePlatform) {
  if (nodePlatform === 'win32') return 'windows';
  if (nodePlatform === 'linux') return 'linux';
  return nodePlatform;
}

/** Pure copy of the existing default audit data directory rule (defaultDataDir); every argument is required. */
export function defaultMachineLocal({ platform, env, home } = {}) {
  if (typeof platform !== 'string') throw argumentError('defaultMachineLocal requires platform.');
  if (!isObject(env)) throw argumentError('defaultMachineLocal requires an env object.');
  if (typeof home !== 'string') throw argumentError('defaultMachineLocal requires home.');
  if (platform === 'windows' || platform === 'win32') {
    const local = env.LOCALAPPDATA && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
    return { '/machine/audit_data_dir': win32.join(local, 'Dayflow', 'agent-audit') };
  }
  const data = env.XDG_DATA_HOME && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
  return { '/machine/audit_data_dir': posix.join(data, 'dayflow', 'agent-audit') };
}

/** sha256-utf8-lf-v1: fatal UTF-8 decode (BOM kept), CRLF normalised to LF, sha256 hex. */
export function sourceHash(bytesOrText) {
  let text;
  if (typeof bytesOrText === 'string') text = bytesOrText;
  else text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytesOrText);
  return sha256(text.replaceAll('\r\n', '\n'));
}

export function formatDiagnostic(diagnostic) {
  const { source, pointer, problem, expected, fix } = diagnostic;
  return `${escapeControl(source)}:${escapeControl(pointer || '/')}: ${escapeControl(problem)}; expected ${escapeControl(expected)}; fix ${escapeControl(fix)}`;
}

function safePointer(segmentsOrPointer) {
  const segments = Array.isArray(segmentsOrPointer) ? segmentsOrPointer : (splitPointer(segmentsOrPointer) ?? []);
  if (segments.length === 0) return '/';
  return joinPointer(segments.map(segment => (looksLikeCredential(String(segment)) ? REDACTED : segment)));
}

function makeDiagnostic({ severity = 'error', code, detail = null, layer, source, segments = [], problem, expected, fix, related = [] }) {
  const diagnostic = {
    severity, code, detail, layer, source, pointer: safePointer(segments), problem, expected, fix,
    related: related.map(item => ({ layer: item.layer, source: item.source, pointer: safePointer(item.pointer) })),
    message: '',
  };
  diagnostic.message = formatDiagnostic(diagnostic);
  return diagnostic;
}

// ---------------------------------------------------------------------------------------------------------
// Git: four read-only subcommands, enforced before any adapter (real or fake) is invoked.

function gitAllowed(args) {
  if (!Array.isArray(args) || args.some(arg => typeof arg !== 'string')) return false;
  const [command, ...rest] = args;
  switch (command) {
    case 'rev-parse': return rest.length === 1 && rest[0] === '--show-toplevel';
    case 'check-ref-format': return rest.length === 1 && /^refs\/heads\/[^-\s]/u.test(rest[0]);
    case 'check-ignore':
      return rest.length === 4 && rest[0] === '--quiet' && rest[1] === '--no-index' && rest[2] === '--' &&
        /^[^/\0][^\0]*\/kordrun-probe$/u.test(rest[3]);
    case 'symbolic-ref': return rest.length === 2 && rest[0] === '--quiet' && /^refs\/remotes\/[A-Za-z0-9][A-Za-z0-9._-]*\/HEAD$/u.test(rest[1]);
    default: return false;
  }
}
const forbiddenGit = () => coded(Error, 'ERR_KORDRUN_GIT_FORBIDDEN', 'A git call outside the read-only allowlist was refused.');
const gitUnavailable = () => coded(Error, 'ERR_KORDRUN_GIT_UNAVAILABLE', 'git is not available on PATH.');

// Variables that would point git at another repository, index or injected configuration (for example GIT_DIR
// set inside a git hook). They are removed from the child environment.
const INHERITED_GIT_VARIABLES = new Set(['GIT_DIR', 'GIT_WORK_TREE', 'GIT_INDEX_FILE', 'GIT_COMMON_DIR', 'GIT_OBJECT_DIRECTORY',
  'GIT_ALTERNATE_OBJECT_DIRECTORIES', 'GIT_NAMESPACE', 'GIT_CONFIG_PARAMETERS', 'GIT_CONFIG_COUNT']);
const inheritedGitVariable = name => {
  const upper = name.toUpperCase();
  return INHERITED_GIT_VARIABLES.has(upper) || /^GIT_CONFIG_(?:KEY|VALUE)_[0-9]+$/u.test(upper);
};

/**
 * Windows environment keys are case-insensitive. Like Node's Windows spawn, the lexicographically first key of
 * each case-insensitive group wins; the others are dropped. Used for both the git lookup and the child env so
 * they always see the same single PATH.
 */
function windowsEnvKeys(env) {
  const chosen = new Map();
  for (const key of Object.keys(env).sort()) if (!chosen.has(key.toUpperCase())) chosen.set(key.toUpperCase(), key);
  return chosen;
}

/**
 * Windows hosts: absolute path of git from absolute PATH entries only (.com/.exe in PATHEXT order), so git is
 * never taken from the child's cwd or relative PATH entries. Other hosts use 'git' (execvp does not search the
 * cwd unless PATH names it).
 */
function gitExecutable(env) {
  if (!HOST_WINDOWS) return 'git';
  const keys = windowsEnvKeys(env);
  const lookup = name => {
    const key = keys.get(name);
    return key === undefined ? '' : String(env[key] ?? '');
  };
  const extensions = lookup('PATHEXT').split(';').map(item => item.trim().toLowerCase()).filter(item => item === '.com' || item === '.exe');
  const order = extensions.length > 0 ? [...new Set(extensions)] : ['.com', '.exe'];
  for (const raw of lookup('PATH').split(';')) {
    const directory = raw.trim().replace(/^"(.*)"$/u, '$1');
    if (!/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/u.test(directory)) continue;
    for (const extension of order) {
      const candidate = win32.join(directory, 'git' + extension);
      try { if (statSync(candidate).isFile()) return candidate; } catch { /* not here */ }
    }
  }
  return null;
}

/** Real allowlisted git adapter; the only place the configuration modules spawn anything. */
export function createGitAdapter({ env } = {}) {
  if (!isObject(env)) throw argumentError('createGitAdapter requires an env object.');
  const names = HOST_WINDOWS ? [...windowsEnvKeys(env).values()] : Object.keys(env);
  const forced = new Set(['GIT_OPTIONAL_LOCKS', 'GIT_TERMINAL_PROMPT']);
  const childEnv = plainEntries(names.filter(name => !inheritedGitVariable(name) && !forced.has(name.toUpperCase())).map(name => [name, env[name]]));
  childEnv.GIT_OPTIONAL_LOCKS = '0';
  childEnv.GIT_TERMINAL_PROMPT = '0';
  let executable;
  return (args, { cwd } = {}) => {
    if (!gitAllowed(args)) throw forbiddenGit();
    if (executable === undefined) executable = gitExecutable(env);
    if (executable === null) throw gitUnavailable();
    const result = spawnSync(executable, args, { cwd, env: childEnv, encoding: 'utf8', windowsHide: true, shell: false, maxBuffer: MAX_FILE });
    if (result.error) {
      if (result.error.code === 'ENOENT') throw gitUnavailable();
      throw result.error;
    }
    return { status: result.status, stdout: result.stdout, stderr: result.stderr };
  };
}

function guardGit(adapter, cwd) {
  return args => {
    if (!gitAllowed(args)) throw forbiddenGit();
    let result;
    try { result = adapter([...args], { cwd }); } catch (error) {
      if (error?.code === 'ENOENT') throw gitUnavailable();
      throw error;
    }
    if (result?.error?.code === 'ENOENT') throw gitUnavailable();
    if (!isObject(result)) throw argumentError('The git adapter must return { status, stdout, stderr }.');
    return {
      status: typeof result.status === 'number' ? result.status : null,
      stdout: typeof result.stdout === 'string' ? result.stdout : String(result.stdout ?? ''),
      stderr: typeof result.stderr === 'string' ? result.stderr : String(result.stderr ?? ''),
    };
  };
}

// ---------------------------------------------------------------------------------------------------------
// Package assets: schema, shared defaults and the package version, read relative to this module.

let assets = null;
function invalidAsset(message) { return coded(Error, 'ERR_KORDRUN_DEFAULTS_INVALID', message); }
function readAssetJson(relative) {
  let bytes;
  try { bytes = readFileSync(new URL(relative, import.meta.url)); } catch { throw invalidAsset(`Cannot read the shipped file ${relative}.`); }
  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) throw invalidAsset(`The shipped file ${relative} is not valid UTF-8.`);
  const parsed = parseJson(decoded.text);
  if (!parsed.ok || !isObject(parsed.value)) throw invalidAsset(`The shipped file ${relative} is not a valid JSON object.`);
  return { value: toPlain(parsed.value), bytes };
}
function checkDefaults(defaults) {
  const bad = message => invalidAsset(`Invalid shared defaults: ${message}.`);
  const exactKeys = (value, keys, where) => {
    if (!isObject(value) || Object.keys(value).length !== keys.length || !keys.every(key => Object.hasOwn(value, key))) throw bad(`${where} must have exactly ${keys.join(', ')}`);
  };
  const positiveInteger = value => Number.isInteger(value) && value >= 1;
  exactKeys(defaults, ['defaults_version', 'schema_version', 'values', 'limits', 'task'], 'the root');
  if (defaults.defaults_version !== 1 || defaults.schema_version !== 1) throw bad('unsupported version');
  const { values, limits, task } = defaults;
  exactKeys(values, ['repository', 'tasks', 'agents', 'concurrency'], 'values');
  exactKeys(values.repository, ['remote', 'protected_branches'], 'values.repository');
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/u.test(values.repository.remote) || !Array.isArray(values.repository.protected_branches) ||
    values.repository.protected_branches.some(item => typeof item !== 'string' || !BRANCH_PATTERN.test(item))) throw bad('values.repository is invalid');
  exactKeys(values.tasks, ['branch_prefixes'], 'values.tasks');
  exactKeys(values.tasks.branch_prefixes, ['feature', 'bug'], 'values.tasks.branch_prefixes');
  for (const prefix of Object.values(values.tasks.branch_prefixes)) if (!/^[A-Za-z0-9][A-Za-z0-9._-]*\/$/u.test(prefix)) throw bad('a branch prefix is invalid');
  exactKeys(values.agents, ['profiles'], 'values.agents');
  exactKeys(values.agents.profiles, ROLES, 'values.agents.profiles');
  for (const role of ROLES) {
    const profile = values.agents.profiles[role];
    exactKeys(profile, ['model', 'effort', 'max_turns'], `profile ${role}`);
    if (!MODEL_PATTERN.test(profile.model) || !EFFORTS.includes(profile.effort) || !positiveInteger(profile.max_turns)) throw bad(`profile ${role} is invalid`);
  }
  exactKeys(values.concurrency, ['max_active_agents', 'max_implementers'], 'values.concurrency');
  exactKeys(limits, ['concurrency'], 'limits');
  exactKeys(limits.concurrency, ['max_active_agents', 'max_implementers'], 'limits.concurrency');
  for (const key of ['max_active_agents', 'max_implementers']) {
    if (!positiveInteger(values.concurrency[key]) || !positiveInteger(limits.concurrency[key]) || values.concurrency[key] > limits.concurrency[key]) throw bad(`concurrency ${key} is invalid`);
  }
  exactKeys(task, ['delivery_mode'], 'task');
  if (task.delivery_mode !== 'pull-request') throw bad('the task default delivery mode must be pull-request');
}
function loadAssets() {
  if (assets) return assets;
  const schema = readAssetJson('../../docs/workflow-config/project-config.v1.schema.json').value;
  checkSchemaKeywords(schema);
  const defaultsFile = readAssetJson('./config-defaults.v1.json');
  checkDefaults(defaultsFile.value);
  const pkg = readAssetJson('../../package.json').value;
  if (typeof pkg.version !== 'string' || !/^[0-9A-Za-z.+-]+$/u.test(pkg.version)) throw invalidAsset('The package version is invalid.');
  assets = {
    schema, defaults: defaultsFile.value, defaultsHash: sourceHash(defaultsFile.bytes), sharedLabel: `shared:${pkg.version}`,
  };
  return assets;
}
// The version 2 schema is read (and its keywords checked) only when a document declares version 2, so a loader copy that
// ships only the version 1 schema keeps loading version 1 files.
let schemaV2 = null;
function loadSchemaV2() {
  if (schemaV2) return schemaV2;
  const schema = readAssetJson('../../docs/workflow-config/project-config.v2.schema.json').value;
  checkSchemaKeywords(schema);
  schemaV2 = schema;
  return schemaV2;
}
// The version 3 schema (version 2 plus `audit`) is read only for documents that declare version 3.
let schemaV3 = null;
function loadSchemaV3() {
  if (schemaV3) return schemaV3;
  const schema = readAssetJson('../../docs/workflow-config/project-config.v3.schema.json').value;
  checkSchemaKeywords(schema);
  schemaV3 = schema;
  return schemaV3;
}

// ---------------------------------------------------------------------------------------------------------
// Options

const OPTION_KEYS = ['repositoryRoot', 'platform', 'machineLocal', 'task', 'git'];
function checkOptions(options) {
  if (!isObject(options)) throw argumentError('loadConfig expects an options object.');
  for (const key of Object.keys(options)) if (!OPTION_KEYS.includes(key)) throw argumentError(`Unknown loadConfig option '${key}'.`);
  if (typeof options.platform !== 'string') throw argumentError('platform is required and must be a string.');
  if (typeof options.repositoryRoot !== 'string' || options.repositoryRoot === '') throw argumentError('repositoryRoot is required and must be a string.');
  // On Windows hosts a rooted path without a drive (\repo) would resolve against the current drive, so a drive
  // letter or UNC form is required.
  if (!isAbsolute(options.repositoryRoot) ||
    (HOST_WINDOWS && !/^(?:[A-Za-z]:[\\/]|[\\/]{2}[^\\/]+[\\/]+[^\\/]+)/u.test(options.repositoryRoot))) {
    throw coded(TypeError, 'ERR_KORDRUN_ROOT_NOT_ABSOLUTE', 'repositoryRoot must be an absolute path (with a drive letter or UNC prefix on Windows).');
  }
  if (options.git !== undefined && typeof options.git !== 'function') throw argumentError('git must be a function.');
  const machine = options.machineLocal ?? {};
  if (!isObject(machine)) throw argumentError('machineLocal must be an object.');
  for (const key of Object.keys(machine)) if (!['flags', 'env', 'file', 'defaults'].includes(key)) throw argumentError(`Unknown machineLocal member '${key}'.`);
  const flags = machine.flags ?? {};
  if (!isObject(flags)) throw argumentError('machineLocal.flags must be an object.');
  for (const key of Object.keys(flags)) if (!FLAGS.some(([flag]) => flag === key)) throw argumentError(`Unknown machine-local flag '${key}'.`);
  const env = machine.env ?? {};
  if (!isObject(env)) throw argumentError('machineLocal.env must be an object.');
  const file = machine.file ?? null;
  if (file !== null && (!isObject(file) || !Array.isArray(file.entries))) throw argumentError('machineLocal.file must be null or { entries: [] }.');
  const defaults = machine.defaults ?? {};
  if (!isObject(defaults)) throw argumentError('machineLocal.defaults must be an object.');
  for (const key of Object.keys(defaults)) if (!MACHINE_POINTERS.includes(key)) throw argumentError(`Unknown machine-local default '${key}'.`);
  let task = null;
  if (options.task !== undefined) {
    if (!isObject(options.task)) throw argumentError('task must be an object.');
    for (const key of Object.keys(options.task)) if (!['path', 'overrides', 'root'].includes(key)) throw argumentError(`Unknown task member '${key}'.`);
    const { path, overrides = [], root: taskRoot } = options.task;
    // Optional task-file root (a central audit tree, plan revision 3 section 5.1): task.json and override evidence are read
    // there instead of the repository. Absent: the repository, unchanged.
    if (taskRoot !== undefined && (typeof taskRoot !== 'string' || !isAbsolute(taskRoot))) throw argumentError('task.root must be an absolute path.');
    if (typeof path !== 'string' || classifyPathDefect(path) || classifyPathRule(path) || !RELATIVE_PATH.test(path)) {
      throw argumentError('task.path must be a repository-relative POSIX path.');
    }
    if (!Array.isArray(overrides)) throw argumentError('task.overrides must be an array.');
    task = taskRoot === undefined ? { path, overrides } : { path, overrides, root: taskRoot };
  }
  return { root: options.repositoryRoot, platform: options.platform, git: options.git, flags, env, file, defaults, task };
}

// ---------------------------------------------------------------------------------------------------------
// Filesystem helpers (host semantics)

function samePath(a, b) {
  return HOST_CASE_INSENSITIVE ? a.toLowerCase() === b.toLowerCase() : a === b;
}
function inside(rootReal, real) {
  const root = HOST_CASE_INSENSITIVE ? rootReal.toLowerCase() : rootReal;
  const path = HOST_CASE_INSENSITIVE ? real.toLowerCase() : real;
  return path === root || path.startsWith(root.endsWith(sep) ? root : root + sep);
}

/** Walks a repository-relative path segment by segment against directory listings. */
// Kinds: dir | file | other | missing | case-mismatch | outside | unresolvable (with an errno-style reason) |
// ancestor-not-directory (with `at`, the repository-relative existing prefix that is not a directory).
// dir, file, other and missing also carry `resolved` (the real path of the deepest existing entry followed by the
// remaining segments as written) and `linked` (that real path differs from the lexical path, i.e. a link was crossed).
// Filesystem errors never escape: configuration content must produce diagnostics, not exceptions.
function walkPath(rootReal, relative) {
  const parts = relative.split('/');
  const unresolvable = error => ({ kind: 'unresolvable', reason: /^[A-Z0-9_]{1,32}$/u.test(error?.code ?? '') ? error.code : 'EUNKNOWN' });
  let current = rootReal;
  let depth = 0;
  let listError = null;
  for (const part of parts) {
    let names;
    try { names = readdirSync(current); } catch (error) { listError = error; break; }
    if (names.includes(part)) { current = join(current, part); depth += 1; continue; }
    if (names.some(name => name.toLowerCase() === part.toLowerCase())) return { kind: 'case-mismatch' };
    break;
  }
  let real = rootReal;
  if (depth > 0) {
    // An entry seen in a directory listing whose real path cannot be resolved is a dangling or looping link
    // (or unreadable). Its containment cannot be established, so it is refused instead of treated as missing.
    try { real = realpathSync.native(current); } catch (error) { return unresolvable(error); }
    if (!inside(rootReal, real)) return { kind: 'outside' };
  }
  if (listError) {
    // The repository root itself cannot be listed: keep the original classification.
    if (depth === 0) return listError.code === 'ENOENT' || listError.code === 'ENOTDIR' ? missingAt(rootReal, parts, 0, rootReal) : unresolvable(listError);
    // The deepest existing entry could not be listed. Decide by what it is, not by the (host-specific) errno.
    let stat;
    try { stat = statSync(current); } catch (error) {
      return error.code === 'ENOENT' ? missingAt(rootReal, parts, depth, real) : unresolvable(listError);
    }
    if (!stat.isDirectory()) return { kind: 'ancestor-not-directory', at: parts.slice(0, depth).join('/') };
    return unresolvable(listError);
  }
  if (depth < parts.length) return missingAt(rootReal, parts, depth, real);
  let stat;
  try { stat = statSync(current); } catch (error) { return unresolvable(error); }
  return { kind: stat.isDirectory() ? 'dir' : stat.isFile() ? 'file' : 'other', absolute: current,
    resolved: real, linked: real !== join(rootReal, ...parts) };
}
function missingAt(rootReal, parts, depth, real) {
  return { kind: 'missing', resolved: join(real, ...parts.slice(depth)), linked: depth > 0 && real !== join(rootReal, ...parts.slice(0, depth)) };
}

function readBoundedFile(absolute) {
  try {
    const stat = lstatSync(absolute);
    if (!stat.isFile() || stat.isSymbolicLink()) return { error: 'not-regular' };
    if (stat.size > MAX_FILE) return { error: 'too-large' };
    const bytes = readFileSync(absolute);
    if (bytes.length > MAX_FILE) return { error: 'too-large' };
    return { bytes };
  } catch (error) {
    return { error: 'unreadable', cause: error };
  }
}

// ---------------------------------------------------------------------------------------------------------
// loadConfig

function failure(diagnostics, warnings = []) {
  return deepFreeze({ ok: false, config: null, resolution: null, diagnostics, warnings });
}

export function loadConfig(options) {
  const opts = checkOptions(options);
  const { schema, defaults, defaultsHash, sharedLabel } = loadAssets();

  let rootReal;
  try { rootReal = realpathSync.native(opts.root); } catch { throw coded(Error, 'ERR_KORDRUN_NOT_REPOSITORY', 'repositoryRoot does not exist.'); }
  if (!statSync(rootReal).isDirectory()) throw coded(Error, 'ERR_KORDRUN_NOT_REPOSITORY', 'repositoryRoot is not a directory.');
  let taskRootReal = rootReal;
  if (opts.task?.root !== undefined) {
    try { taskRootReal = realpathSync.native(opts.task.root); } catch { throw argumentError('task.root does not exist.'); }
  }
  const git = guardGit(opts.git ?? createGitAdapter({ env: process.env }), rootReal);
  const top = git(['rev-parse', '--show-toplevel']);
  if (top.status !== 0) {
    if (top.status === 128 && top.stderr.includes('safe.directory')) {
      throw coded(Error, 'ERR_KORDRUN_GIT_UNSAFE_REPOSITORY', 'git refuses this repository (safe.directory); mark it safe in your git configuration.');
    }
    throw coded(Error, 'ERR_KORDRUN_NOT_REPOSITORY', 'repositoryRoot is not inside a git work tree.');
  }
  let topReal;
  try { topReal = realpathSync.native(top.stdout.replace(/\r?\n$/u, '')); } catch {
    throw coded(Error, 'ERR_KORDRUN_ROOT_NOT_TOPLEVEL', 'The git top-level directory could not be resolved.');
  }
  if (!samePath(rootReal, topReal)) throw coded(Error, 'ERR_KORDRUN_ROOT_NOT_TOPLEVEL', 'repositoryRoot is not the git top-level directory.');

  const platform = opts.platform;
  if (!SUPPORTED_PLATFORMS.includes(platform)) {
    const name = looksLikeCredential(platform) ? REDACTED : escapeControl(platform);
    return failure([makeDiagnostic({ code: 'platform.unsupported', layer: 'project', source: P, segments: [],
      problem: `unsupported platform '${name}'; v1 supports windows and linux only and never falls back to the base form`,
      expected: 'windows or linux', fix: 'load the configuration on Windows or Linux' })]);
  }

  // Project file: exact name at the root, regular, bounded.
  const fileDiagnostic = (code, detail, problem, expected, fix) => failure([makeDiagnostic({ code, detail, layer: 'project', source: P, segments: [], problem, expected, fix })]);
  if (!readdirSync(rootReal).includes(P)) {
    return fileDiagnostic('file.missing', null, `project file ${P} is missing`, `${P} at the repository root`, `create ${P} at the repository root`);
  }
  const read = readBoundedFile(join(rootReal, P));
  if (read.error === 'unreadable') throw read.cause; // environment (permissions), not configuration content
  if (read.error === 'not-regular') return fileDiagnostic('file.invalid', 'not-regular', `${P} is not a regular file`, 'a regular file (not a link or directory)', `replace ${P} with a regular file`);
  if (read.error === 'too-large') return fileDiagnostic('file.invalid', 'too-large', `${P} is larger than 1 MiB`, 'a file of at most 1 MiB', 'shrink the configuration file');
  const bytes = read.bytes;

  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) {
    return fileDiagnostic('parse.utf8', null, `file is not valid UTF-8 (byte offset ${decoded.error.byteOffset})`, 'UTF-8 text', 'save the file as UTF-8');
  }
  const parsed = parseJson(decoded.text);
  if (!parsed.ok) {
    return failure(parsed.errors.map(error => makeDiagnostic({ code: error.code, layer: 'project', source: P,
      segments: error.pointer === '/' ? [] : splitPointer(error.pointer), problem: error.problem, expected: error.expected, fix: error.fix })));
  }
  const doc = parsed.value;
  const positions = parsed.positions;
  if (!isObject(doc)) {
    const article = { array: 'an array', string: 'a string', integer: 'a number', number: 'a number', boolean: 'a boolean', null: 'null' }[typeName(doc)];
    return fileDiagnostic('parse.root-type', null, `the document root is ${article}`, 'a JSON object', 'wrap the configuration in a single JSON object');
  }
  const warnings = credentialWarnings(doc, positions);

  // Version: sole diagnostic when missing, non-integer or unsupported.
  const versionDiagnostic = (code, problem, expected, fix) => failure([makeDiagnostic({ code, layer: 'project', source: P,
    segments: ['schema_version'], problem, expected, fix })], warnings);
  const supported = SUPPORTED_SCHEMA_VERSIONS.join(', ');
  if (!Object.hasOwn(doc, 'schema_version')) {
    return versionDiagnostic('version.missing', 'required key schema_version is missing', `schema_version (supported: ${supported})`, 'add "schema_version": 1');
  }
  const version = doc.schema_version;
  if (!Number.isInteger(version)) {
    return versionDiagnostic('version.type', version === null ? 'null is invalid; no coercion' : `schema_version has type ${typeName(version)}; no coercion`,
      `integer (supported: ${supported})`, 'set "schema_version": 1');
  }
  if (!SUPPORTED_SCHEMA_VERSIONS.includes(version)) {
    return versionDiagnostic('version.unsupported', `unsupported schema_version ${version}; no migration is guessed`,
      `a supported version (supported: ${supported})`, 'use a workflow package that supports it');
  }
  const versionSchema = version === 3 ? loadSchemaV3() : version === 2 ? loadSchemaV2() : schema;

  const state = {
    opts, platform, schema: versionSchema, version, defaults, sharedLabel, git, rootReal, taskRootReal, doc, positions, warnings,
    schemaErrors: validateAgainstSchema(versionSchema, doc, positions), bad: [],
  };
  const projectDiagnostics = projectPhase(state);
  const machine = machinePhase(state);
  const task = taskPhase(state);
  const cross = crossPhase(state, machine, task);
  const diagnostics = [...projectDiagnostics, ...machine.diagnostics, ...task.diagnostics, ...cross.diagnostics];
  if (diagnostics.length > 0) return failure(diagnostics, state.warnings);

  const { config, resolution } = buildResult(state, bytes, defaultsHash, machine, task, cross);
  const result = deepFreeze({ ok: true, config, resolution, diagnostics: [], warnings: state.warnings });
  successfulConfigs.add(result.config);
  return result;
}

const successfulConfigs = new WeakSet();

// ---------------------------------------------------------------------------------------------------------
// Shared helpers over the parsed project document

function valueAt(doc, segments) {
  let value = doc;
  for (const segment of segments) {
    if (value === null || typeof value !== 'object' || !Object.hasOwn(value, segment)) return undefined;
    value = value[segment];
  }
  return value;
}

function offsetOf(positions, segments) {
  for (let length = segments.length; length >= 0; length -= 1) {
    const entry = positions.get(joinPointer(segments.slice(0, length)));
    if (entry) return length === segments.length ? (entry.key ?? entry.value) : entry.value;
  }
  return 0;
}

function isInvalid(state, pointer) {
  return state.schemaErrors.some(error => error.pointer === pointer || error.pointer.startsWith(pointer + '/') ||
    (error.blocks && pointer.startsWith(error.pointer + '/'))) ||
    state.bad.some(item => item === pointer || item.startsWith(pointer + '/'));
}

function credentialWarnings(doc, positions) {
  const found = [];
  const visit = (value, segments) => {
    if (typeof value === 'string') {
      if (looksLikeCredential(value)) found.push({ segments, offset: offsetOf(positions, segments), kind: 'value' });
      return;
    }
    if (value === null || typeof value !== 'object') return;
    const keys = Array.isArray(value) ? value.map((_, index) => index) : Object.keys(value);
    for (const key of keys) {
      const child = [...segments, key];
      if (!Array.isArray(value) && looksLikeCredential(key)) {
        const entry = positions.get(joinPointer(child));
        found.push({ segments: child, offset: entry ? (entry.key ?? entry.value) : 0, kind: 'key' });
      }
      visit(value[key], child);
    }
  };
  visit(doc, []);
  found.sort((a, b) => a.offset - b.offset || (a.kind === b.kind ? 0 : a.kind === 'key' ? -1 : 1));
  return found.map(item => makeDiagnostic({ severity: 'warning', code: 'credential.suspected', layer: 'project', source: P,
    segments: item.segments, problem: item.kind === 'key' ? 'key looks like a credential' : 'value looks like a credential',
    expected: 'no credentials in the project file', fix: 'use the environment or a credential store' }));
}

function checkRef(state, name) {
  const result = state.git(['check-ref-format', 'refs/heads/' + name]);
  if (result.status === 0) return 'ok';
  if (result.status === 1) return 'bad';
  return { status: result.status };
}

function unverifiable(command, status) {
  return { code: 'git.unverifiable', problem: `git could not verify this value (git ${command} exited with status ${status === null ? 'unknown' : status})`,
    expected: 'a value git can verify', fix: 'check the git installation and repository state' };
}

// ---------------------------------------------------------------------------------------------------------
// Phase (a): project file — schema and semantic errors in document order

function projectPhase(state) {
  const { doc, positions, platform } = state;
  const items = [];
  let seq = state.schemaErrors.length;
  for (const error of state.schemaErrors) {
    items.push({ offset: error.offset, seq: error.seq, pointer: error.pointer, diagnostic: makeDiagnostic({
      code: error.code, detail: error.detail, layer: 'project', source: P, segments: error.segments,
      problem: error.problem, expected: error.expected, fix: error.fix }) });
  }
  // `marks` records the operand as failed so dependent cross-field rules are suppressed (cascade suppression).
  // Git-ignore status does not change what the value means, so it does not mark the operand.
  const add = (segments, fields, marks = true) => {
    const pointer = joinPointer(segments);
    items.push({ offset: offsetOf(positions, segments), seq: seq++, pointer,
      diagnostic: makeDiagnostic({ layer: 'project', source: P, segments, ...fields }) });
    if (marks) state.bad.push(pointer);
  };
  const ok = segments => valueAt(doc, segments) !== undefined && !isInvalid(state, joinPointer(segments));

  // Unique IDs within each list.
  for (const [list, noun] of [[['verification', 'rules'], 'rule'], [['manual_acceptance'], 'manual acceptance']]) {
    const entries = valueAt(doc, list);
    if (!Array.isArray(entries)) continue;
    const seen = new Map();
    entries.forEach((_, index) => {
      const segments = [...list, index, 'id'];
      if (!ok(segments)) return;
      const id = valueAt(doc, segments);
      const pointer = joinPointer(segments);
      if (seen.has(id)) {
        add(segments, { code: 'id.duplicate', problem: `duplicate ${noun} ID '${echo(id)}' at ${pointer} (first at ${seen.get(id)})`,
          expected: `unique ${noun} IDs`, fix: 'rename or remove one of the duplicates',
          related: [{ layer: 'project', source: P, pointer: seen.get(id) }] });
      } else seen.set(id, pointer);
    });
  }

  // Branch names must pass git check-ref-format.
  const refTargets = [];
  if (ok(['repository', 'default_branch'])) refTargets.push({ segments: ['repository', 'default_branch'], name: doc.repository.default_branch, noun: 'branch name' });
  const protectedBranches = valueAt(doc, ['repository', 'protected_branches']);
  if (Array.isArray(protectedBranches)) {
    protectedBranches.forEach((name, index) => {
      if (ok(['repository', 'protected_branches', index])) refTargets.push({ segments: ['repository', 'protected_branches', index], name, noun: 'branch name' });
    });
  }
  if (ok(['tasks', 'new_task', 'base'])) refTargets.push({ segments: ['tasks', 'new_task', 'base'], name: doc.tasks.new_task.base, noun: 'base ref' });
  for (const kind of ['feature', 'bug']) {
    const segments = ['tasks', 'branch_prefixes', kind];
    if (ok(segments)) refTargets.push({ segments, name: valueAt(doc, segments) + 'x', noun: 'branch prefix', prefix: valueAt(doc, segments) });
  }
  for (const target of refTargets) {
    const verdict = checkRef(state, target.name);
    if (verdict === 'bad') {
      add(target.segments, { code: 'ref.format', problem: target.prefix === undefined
        ? `${target.noun} '${echo(target.name)}' is rejected by git check-ref-format`
        : `prefix '${echo(target.prefix)}' does not form a branch name accepted by git check-ref-format`,
      expected: 'a name accepted by git check-ref-format', fix: 'choose a valid branch name' });
    } else if (verdict !== 'ok') add(target.segments, unverifiable('check-ref-format', verdict.status));
  }

  // Paths: loader rules, case and containment, then existence where required.
  const checkPath = (segments, need, describe) => {
    if (!ok(segments)) return false;
    const value = valueAt(doc, segments);
    if (value === '.') return true;
    const rule = classifyPathRule(value);
    if (rule) {
      add(segments, { code: 'path.rule', detail: rule.detail, problem: rule.problem, expected: PATH_EXPECTED, fix: 'rename the path so it is valid on Windows and Linux' });
      return false;
    }
    const walk = walkPath(state.rootReal, value);
    const shown = echo(value);
    if (walk.kind === 'case-mismatch') {
      add(segments, { code: 'path.case-mismatch', problem: `path '${shown}' differs only by case from an existing entry`, expected: 'the exact case of the existing path', fix: 'correct the letter case' });
      return false;
    }
    if (walk.kind === 'outside') {
      add(segments, { code: 'path.outside-repository', problem: `path '${shown}' resolves outside the repository`, expected: 'a path whose real path stays inside the repository', fix: 'remove the link or use a path inside the repository' });
      return false;
    }
    if (walk.kind === 'unresolvable') {
      add(segments, { code: 'path.outside-repository', problem: `path '${shown}' cannot be resolved to a real path inside the repository (${walk.reason})`,
        expected: 'a path whose real path stays inside the repository', fix: 'remove the dangling or looping link, or use a path inside the repository' });
      return false;
    }
    if (need === 'directory-if-present' && walk.kind === 'ancestor-not-directory') {
      add(segments, { code: 'path.not-directory', detail: 'ancestor', problem: `path '${shown}' cannot be a directory because '${echo(walk.at)}' exists and is not a directory`,
        expected: 'a directory (it need not exist yet) whose existing ancestors are directories', fix: 'rename the file or choose another directory' });
      return false;
    }
    if (need === 'file') {
      // A file below an existing non-directory does not exist: kept as path.missing on purpose.
      if (walk.kind === 'ancestor-not-directory') { add(segments, { code: 'path.missing', problem: `file '${shown}' does not exist`, expected: 'an existing file', fix: 'create the file or correct the path' }); return false; }
      if (walk.kind === 'missing') { add(segments, { code: 'path.missing', problem: `file '${shown}' does not exist`, expected: 'an existing file', fix: 'create the file or correct the path' }); return false; }
      if (walk.kind !== 'file') { add(segments, { code: 'path.not-file', problem: `'${shown}' is not a regular file`, expected: 'an existing file', fix: 'point to a file' }); return false; }
    }
    if (need === 'directory-if-present' && walk.kind !== 'missing' && walk.kind !== 'dir') {
      add(segments, { code: 'path.not-directory', problem: `path '${shown}' exists but is not a directory`, expected: 'a directory (it need not exist yet)', fix: 'rename the file or choose another directory' });
      return false;
    }
    if (describe) describe.walk = walk;
    return true;
  };
  // The walks of both task directories are kept for the resolved scratch-in-root rule (cross phase, rule 6).
  state.taskWalks = { root: {}, scratch: {} };
  checkPath(['tasks', 'root'], 'directory-if-present', state.taskWalks.root);
  if (checkPath(['tasks', 'scratch_dir'], 'directory-if-present', state.taskWalks.scratch)) {
    const scratch = doc.tasks.scratch_dir;
    const result = state.git(['check-ignore', '--quiet', '--no-index', '--', scratch + '/kordrun-probe']);
    if (result.status === 1) {
      add(['tasks', 'scratch_dir'], { code: 'scratch.not-ignored', problem: `tasks.scratch_dir '${echo(scratch)}' is not ignored by git`, expected: 'a git-ignored directory', fix: 'add it to .gitignore or use an ignored directory' }, false);
    } else if (result.status !== 0) add(['tasks', 'scratch_dir'], unverifiable('check-ignore', result.status), false);
  }
  const docs = valueAt(doc, ['docs']);
  if (Array.isArray(docs)) docs.forEach((_, index) => checkPath(['docs', index, 'path'], 'file'));
  const manual = valueAt(doc, ['manual_acceptance']);
  if (Array.isArray(manual)) manual.forEach((_, index) => checkPath(['manual_acceptance', index, 'procedure'], 'file'));

  // Commands: resolved form for the platform, argument rules and resolved cwd.
  const commands = valueAt(doc, ['commands']);
  if (isObject(commands) && !isInvalidExact(state, '/commands')) {
    for (const id of Object.keys(commands)) {
      if (id === '$comment') continue;
      const base = ['commands', id];
      const basePointer = joinPointer(base);
      if (blocked(state, basePointer)) continue;
      const command = commands[id];
      if (!isObject(command)) continue;
      const cwdChecks = new Map();
      for (const segments of [[...base, 'cwd'], [...base, 'platforms', 'windows', 'cwd'], [...base, 'platforms', 'linux', 'cwd']]) {
        if (valueAt(doc, segments) !== undefined) {
          const holder = {};
          cwdChecks.set(joinPointer(segments), checkPath(segments, 'none', holder) ? holder : null);
        }
      }
      const variant = own(command, 'platforms') && own(command.platforms, platform) ? command.platforms[platform] : undefined;
      const variantSegments = [...base, 'platforms', platform];
      const argvSegments = own(variant, 'argv') ? [...variantSegments, 'argv'] : own(command, 'argv') ? [...base, 'argv'] : null;
      const formValid = !hasErrorExact(state, basePointer) && !isInvalid(state, basePointer + '/argv') &&
        !hasErrorExact(state, basePointer + '/platforms') && !isInvalid(state, joinPointer(variantSegments));
      if (formValid && argvSegments === null) {
        add(base, { code: 'command.no-argv', problem: `command '${echo(id)}' on ${platform}: resolved form has no argv`,
          expected: `argv in the base command or in platforms.${platform}`, fix: `add argv for ${platform}` });
      }
      // Windows argument rules: the windows variant always; a base form only when resolved for windows.
      const windowsTargets = [];
      if (own(command, 'platforms') && own(command.platforms, 'windows') && own(command.platforms.windows, 'argv')) windowsTargets.push([...base, 'platforms', 'windows', 'argv']);
      if (platform === 'windows' && argvSegments && joinPointer(argvSegments) === basePointer + '/argv') windowsTargets.push(argvSegments);
      for (const target of windowsTargets) {
        if (isInvalid(state, joinPointer(target))) continue;
        for (const issue of windowsArgumentIssues(valueAt(doc, target))) add([...target, issue.index], issue.fields);
      }
      // Resolved cwd: variant, then base, then '.'.
      const cwdSegments = own(variant, 'cwd') ? [...variantSegments, 'cwd'] : own(command, 'cwd') ? [...base, 'cwd'] : null;
      if (cwdSegments) {
        const check = cwdChecks.get(joinPointer(cwdSegments));
        const value = valueAt(doc, cwdSegments);
        if (check && value !== '.') {
          const kind = check.walk.kind;
          if (kind !== 'dir') {
            // Below an existing non-directory the cwd does not exist: kept as path.missing on purpose.
            const absent = kind === 'missing' || kind === 'ancestor-not-directory';
            add(cwdSegments, { code: absent ? 'path.missing' : 'path.not-directory',
              problem: `command '${echo(id)}' on ${platform}: resolved cwd is not an existing directory ('${echo(value)}')`,
              expected: 'an existing directory inside the repository', fix: 'create the directory or correct cwd' });
          }
        }
      }
    }
  }

  // Version 3 is version 2 plus `audit`, so the version 2 rules apply to both.
  if (state.version >= 2) versionTwoRules(state, add, ok);

  items.sort((a, b) => a.offset - b.offset || a.seq - b.seq || (a.pointer < b.pointer ? -1 : a.pointer > b.pointer ? 1 : 0));
  return items.map(item => item.diagnostic);
}

/** True when a repository-relative path is never neutral (the loader's copy of verification-route.mjs isNeverNeutral). */
function neverNeutralPath(path, procedures) {
  const lower = path.toLowerCase();
  const segments = lower.split('/');
  if (lower === NEVER_NEUTRAL_ROOT) return true;
  if (NEVER_NEUTRAL_NAMES.has(segments[segments.length - 1])) return true;
  if (segments.some(segment => NEVER_NEUTRAL_FOLDERS.has(segment))) return true;
  return procedures.some(procedure => procedure.toLowerCase() === lower);
}

/** Version 2 load-time rules (plan revision 005 section 2.3): covers references and cycles, neutral and shared paths, threshold order. */
function versionTwoRules(state, add, ok) {
  const { doc } = state;
  const commands = valueAt(doc, ['commands']);
  if (isObject(commands) && !isInvalidExact(state, '/commands')) {
    const ids = Object.keys(commands).filter(id => id !== '$comment');
    const edges = new Map();
    for (const id of ids) {
      edges.set(id, []);
      const segments = ['commands', id, 'covers'];
      if (!ok(segments) || !Array.isArray(valueAt(doc, segments))) continue;
      valueAt(doc, segments).forEach((target, n) => {
        const at = [...segments, n];
        if (!ok(at)) return;
        if (target === id) {
          add(at, { code: 'covers.self', problem: `command '${echo(id)}' covers itself`, expected: 'other command IDs', fix: 'remove the command from its own covers list' });
        } else if (!ids.includes(target)) {
          add(at, { code: 'covers.unknown-command', problem: `unknown command ID '${echo(target)}' in the covers list of '${echo(id)}'`,
            expected: `known ids: ${[...ids].sort().join(', ') || '(none)'}`, fix: 'define the command under /commands or remove the reference',
            related: [{ layer: 'project', source: P, pointer: '/commands' }] });
        } else edges.get(id).push(target);
      });
    }
    // Cycles in the transitive closure: one diagnostic per cycle, at its first member in document order.
    const reported = new Set();
    const marks = new Map();
    const stack = [];
    const visit = id => {
      marks.set(id, 'active');
      stack.push(id);
      for (const next of edges.get(id)) {
        if (marks.get(next) === 'active') {
          const cycle = stack.slice(stack.indexOf(next));
          const key = [...cycle].sort().join('\u0000');
          if (!reported.has(key)) {
            reported.add(key);
            const first = ids.find(item => cycle.includes(item));
            const start = cycle.indexOf(first);
            const ordered = [...cycle.slice(start), ...cycle.slice(0, start), first];
            add(['commands', first, 'covers'], { code: 'covers.cycle', problem: `covers forms a cycle: ${ordered.map(echo).join(' -> ')}`,
              expected: 'an acyclic covers relation', fix: 'remove one of the covers entries in the cycle' });
          }
        } else if (!marks.has(next)) visit(next);
      }
      stack.pop();
      marks.set(id, 'done');
    };
    for (const id of ids) if (!marks.has(id)) visit(id);
  }

  const procedures = (Array.isArray(valueAt(doc, ['manual_acceptance'])) ? doc.manual_acceptance : [])
    .map(item => (isObject(item) && typeof item.procedure === 'string' ? item.procedure : null)).filter(Boolean);
  const tasksRoot = ok(['tasks', 'root']) ? doc.tasks.root : null;
  const pathRule = (list, code) => {
    const entries = valueAt(doc, list);
    if (!Array.isArray(entries)) return;
    entries.forEach((_, index) => {
      const segments = [...list, index, 'path'];
      if (!ok(segments)) return;
      const value = valueAt(doc, segments);
      const rule = classifyPathRule(value);
      if (rule) {
        add(segments, { code, detail: rule.detail, problem: rule.problem, expected: PATH_EXPECTED, fix: 'rename the path so it is valid on Windows and Linux' });
        return;
      }
      if (code !== 'neutral.path-rule') return;
      if (tasksRoot !== null && (value === tasksRoot || value.startsWith(tasksRoot + '/'))) {
        add(segments, { code: 'neutral.inside-tasks-root', problem: `neutral path '${echo(value)}' is equal to or inside tasks.root '${echo(tasksRoot)}'`,
          expected: 'a path outside tasks.root (task audits are never part of the content manifest)', fix: 'remove the entry',
          related: [{ layer: 'project', source: P, pointer: '/tasks/root' }] });
      } else if (neverNeutralPath(value, procedures)) {
        add(segments, { code: 'neutral.never-neutral', problem: `'${echo(value)}' is never neutral (instruction files, tool folders and settings, ${NEVER_NEUTRAL_ROOT} and manual acceptance procedures always invalidate earlier runs)`,
          expected: 'a path that is not never-neutral', fix: 'remove the entry' });
      }
    });
  };
  pathRule(['verification', 'neutral_paths'], 'neutral.path-rule');
  pathRule(['device_acceptance', 'shared_paths'], 'device.path-rule');

  specialistRules(state, add, ok);

  const thresholds = valueAt(doc, ['progress', 'thresholds']);
  if (isObject(thresholds) && !isInvalid(state, '/progress/thresholds')) {
    const quiet = thresholds.quiet_minutes ?? PROGRESS_ORDER_DEFAULTS.quiet_minutes;
    const stall = thresholds.probable_stall_minutes ?? PROGRESS_ORDER_DEFAULTS.probable_stall_minutes;
    if (quiet >= stall) {
      add(['progress', 'thresholds', 'quiet_minutes'], { code: 'progress.threshold-order',
        problem: `quiet_minutes ${quiet} is not below probable_stall_minutes ${stall} (after merging the defaults ${PROGRESS_ORDER_DEFAULTS.quiet_minutes} and ${PROGRESS_ORDER_DEFAULTS.probable_stall_minutes})`,
        expected: 'quiet_minutes < probable_stall_minutes', fix: 'lower quiet_minutes or raise probable_stall_minutes',
        related: [{ layer: 'project', source: P, pointer: '/progress/thresholds/probable_stall_minutes' }] });
    }
  }
}

const SPECIALIST_WRITER_ROLES = ['planner', 'implementer', 'test-writer', 'docs-updater', 'bug-investigator'];
const SPECIALIST_INDEPENDENT_ROLES = ['code-reviewer', 'plan-critic'];
const SPECIALIST_MAX_TAGS = 8;

/**
 * Version 2 agents.specialists rules: document only. The loader never reads .claude/agents; definition presence, tracking,
 * frontmatter name, maxTurns and hash are runtime checks (routing, dispatch-profile, recorder).
 */
function specialistRules(state, add, ok) {
  const { doc } = state;
  const list = valueAt(doc, ['agents', 'specialists']);
  if (!Array.isArray(list) || isInvalidExact(state, '/agents/specialists')) return;
  const seen = new Map();
  list.forEach((entry, index) => {
    if (!isObject(entry)) return;
    const base = ['agents', 'specialists', index];
    const agentAt = [...base, 'agent'];
    if (ok(agentAt)) {
      const agent = valueAt(doc, agentAt);
      const pointer = joinPointer(agentAt);
      if (seen.has(agent)) {
        add(agentAt, { code: 'specialists.duplicate-agent', problem: `specialist '${echo(agent)}' is declared more than once (first at ${seen.get(agent)})`,
          expected: 'one entry per agent (list every role it fills in that entry)', fix: 'merge the entries or remove one of them',
          related: [{ layer: 'project', source: P, pointer: seen.get(agent) }] });
      } else seen.set(agent, pointer);
      if (agent.startsWith('kordrun')) {
        add(agentAt, { code: 'specialists.kordrun-prefix', problem: `specialist '${echo(agent)}' starts with 'kordrun' (reserved for the built-in plugin agents)`,
          expected: 'a project agent name that does not start with kordrun', fix: 'rename the project agent and its .claude/agents file' });
      }
    }
    const rolesAt = [...base, 'roles'];
    if (ok(rolesAt) && Array.isArray(valueAt(doc, rolesAt))) {
      const roles = valueAt(doc, rolesAt);
      const writers = roles.filter(role => SPECIALIST_WRITER_ROLES.includes(role));
      const independent = roles.filter(role => SPECIALIST_INDEPENDENT_ROLES.includes(role));
      if (writers.length > 0 && independent.length > 0) {
        add(rolesAt, { code: 'specialists.independence',
          problem: `specialist roles mix writer roles (${writers.map(echo).join(', ')}) with independent roles (${independent.map(echo).join(', ')})`,
          expected: `either writer roles (${SPECIALIST_WRITER_ROLES.join(', ')}) or independent roles (${SPECIALIST_INDEPENDENT_ROLES.join(', ')})`,
          fix: 'declare separate agents for writing and for independent review' });
      }
    }
    const tagsAt = [...base, 'tags'];
    if (ok(tagsAt) && Array.isArray(valueAt(doc, tagsAt)) && valueAt(doc, tagsAt).length > SPECIALIST_MAX_TAGS) {
      add(tagsAt, { code: 'specialists.too-many-tags', problem: `specialist has ${valueAt(doc, tagsAt).length} tags`,
        expected: `1 to ${SPECIALIST_MAX_TAGS} tags`, fix: `keep at most ${SPECIALIST_MAX_TAGS} tags` });
    }
  });
}

function hasErrorExact(state, pointer) {
  return state.schemaErrors.some(error => error.pointer === pointer) || state.bad.includes(pointer);
}
function isInvalidExact(state, pointer) {
  return state.schemaErrors.some(error => error.pointer === pointer && error.blocks);
}
function blocked(state, pointer) {
  return state.schemaErrors.some(error => error.blocks && (error.pointer === pointer || pointer.startsWith(error.pointer + '/')));
}

/** Windows argument rules for one argv (contract section 7); at most one issue per element. */
function windowsArgumentIssues(argv) {
  const issues = [];
  if (!Array.isArray(argv) || argv.length === 0) return issues;
  // Win32 path normalisation drops trailing dots and spaces (run.bat. runs run.bat), so strip them first.
  const name = String(argv[0]).split(/[\\/]/u).pop().replace(/[. ]+$/u, '');
  const dot = name.lastIndexOf('.');
  const extension = dot > 0 ? name.slice(dot).toLowerCase() : '';
  const batchCapable = extension === '' || extension === '.bat' || extension === '.cmd';
  argv.forEach((element, index) => {
    if (typeof element !== 'string') return;
    if (element.includes('"')) {
      issues.push({ index, fields: { code: 'arg.windows-quote', problem: `argv element ${index} contains '"'; Windows PowerShell 5.1 passes embedded quotes unescaped`,
        expected: 'no double quote in Windows arguments', fix: 'remove the double quote' } });
    } else if (element.endsWith('\\')) {
      issues.push({ index, fields: { code: 'arg.windows-trailing-backslash', problem: `argv element ${index} ends in a backslash; a trailing backslash can escape the closing quote`,
        expected: 'no trailing backslash in Windows arguments', fix: 'remove the trailing backslash' } });
    } else if (batchCapable && /[%!^&|<>"]/u.test(element)) {
      issues.push({ index, fields: { code: 'arg.batch-metachar', problem: `argv element ${index} contains one of % ! ^ & | < > " and the target may be a batch file; cmd.exe re-parses it`,
        expected: 'no batch metacharacters for a batch-capable target (.bat, .cmd or no extension)', fix: 'remove it or use a non-batch target' } });
    }
  });
  return issues;
}

// ---------------------------------------------------------------------------------------------------------
// Phase (b): machine-local inputs — file entries, environment, flags, then built-in defaults

function nativeAbsolute(platform, value) {
  if (platform === 'windows') return /^[A-Za-z]:[\\/]/u.test(value) || /^[\\/]{2}[^\\/]+[\\/]+[^\\/]+/u.test(value);
  return value.startsWith('/');
}

// The shared same-path rule for a KORDRUN_* / DAYFLOW_* pair, a copy of machine-local.mjs lexicalPathKey (the loader
// may import only config-* modules): lexical only, no filesystem access, normalized, trailing separators removed,
// case-insensitive on Windows. tests/machine-local.test.mjs pins that both copies agree.
function lexicalPathKey(platform, value) {
  const windows = platform === 'win32' || platform === 'windows';
  const api = windows ? win32 : posix;
  let text = api.normalize(value);
  const root = api.parse(text).root;
  while (text.length > root.length && /[\\/]$/u.test(text)) text = text.slice(0, -1);
  return windows ? text.toLowerCase() : text;
}

function machinePhase(state) {
  const { opts, platform } = state;
  const diagnostics = [];
  const candidates = new Map(MACHINE_POINTERS.map(pointer => [pointer, {}]));
  const emit = (source, segments, fields) => diagnostics.push(makeDiagnostic({ layer: 'machine-local', source, segments, ...fields }));
  const checkValue = (source, pointer, value) => {
    const segments = splitPointer(pointer);
    if (value === null) { emit(source, segments, { code: 'machine.malformed', problem: 'null is invalid (there is no deletion marker)', expected: 'an absolute native path string', fix: 'set an absolute path or remove the value' }); return false; }
    if (typeof value !== 'string') { emit(source, segments, { code: 'machine.malformed', problem: `value has type ${typeName(value)}`, expected: 'an absolute native path string', fix: 'set an absolute path or remove the value' }); return false; }
    if (!nativeAbsolute(platform, value)) {
      emit(source, segments, { code: 'machine.not-absolute', problem: 'value is not an absolute native path',
        expected: `an absolute native path for ${platform} (~ and environment variables are not expanded)`, fix: 'set an absolute path' });
      return false;
    }
    return true;
  };

  if (opts.file) {
    const seen = new Map();
    opts.file.entries.forEach((entry, index) => {
      if (!isObject(entry) || typeof entry.pointer !== 'string') {
        emit('machine-local-file', [], { code: 'machine.malformed', problem: `entry ${index} is not an object with a string pointer`, expected: '{ pointer, value } entries', fix: 'correct the machine-local file entry' });
        return;
      }
      const segments = splitPointer(entry.pointer);
      if (!segments || segments.length === 0) {
        emit('machine-local-file', [], { code: 'machine.malformed', problem: `entry ${index} has an invalid JSON pointer`, expected: 'an RFC 6901 pointer under /machine/', fix: 'correct the entry pointer' });
        return;
      }
      if (seen.has(entry.pointer)) {
        emit('machine-local-file', segments, { code: 'machine.duplicate', problem: `duplicate machine-local entry (entry ${index} repeats entry ${seen.get(entry.pointer)})`, expected: 'one entry per pointer', fix: 'remove one of the entries' });
        return;
      }
      seen.set(entry.pointer, index);
      if (segments[0] !== 'machine') {
        emit('machine-local-file', segments, { code: 'machine.layer-forbidden', problem: 'not allowed in the machine-local layer', expected: 'machine-local values only', fix: 'move the setting to the project file through review' });
        return;
      }
      if (!MACHINE_POINTERS.includes(entry.pointer)) {
        emit('machine-local-file', segments, { code: 'machine.unknown-pointer', problem: 'unknown machine-local value', expected: 'one of ' + MACHINE_POINTERS.join(', '), fix: 'remove the entry' });
        return;
      }
      if (checkValue('machine-local-file', entry.pointer, entry.value)) candidates.get(entry.pointer).file = entry.value;
    });
  }
  // KORDRUN_* is read before DAYFLOW_*. Both set: the same path uses the KORDRUN_* label; different paths are
  // machine.env-conflict (variables named, values never echoed). An empty value counts as unset.
  for (const [canonical, legacy, pointer] of ENVS) {
    const valid = {};
    for (const name of [canonical, legacy]) {
      if (!Object.hasOwn(opts.env, name)) continue;
      const value = opts.env[name];
      if (value === undefined || value === '') continue;
      valid[name] = checkValue(`env:${name}`, pointer, value) ? value : null;
    }
    const names = Object.keys(valid);
    if (names.length === 2) {
      if (valid[canonical] === null || valid[legacy] === null) continue;
      if (lexicalPathKey(platform, valid[canonical]) !== lexicalPathKey(platform, valid[legacy])) {
        emit(`env:${canonical}`, splitPointer(pointer), { code: 'machine.env-conflict', problem: `${canonical} and ${legacy} are both set to different paths`,
          expected: 'at most one of them, or both naming the same path', fix: `unset ${legacy} or set both to the same path` });
        continue;
      }
      candidates.get(pointer).env = { name: canonical, value: valid[canonical] };
    } else if (names.length === 1 && valid[names[0]] !== null) candidates.get(pointer).env = { name: names[0], value: valid[names[0]] };
  }
  for (const [flag, pointer] of FLAGS) {
    if (!Object.hasOwn(opts.flags, flag) || opts.flags[flag] === undefined) continue;
    if (checkValue(`flag:${flag}`, pointer, opts.flags[flag])) candidates.get(pointer).flag = { flag, value: opts.flags[flag] };
  }
  for (const pointer of MACHINE_POINTERS) {
    if (!Object.hasOwn(opts.defaults, pointer) || opts.defaults[pointer] === undefined) continue;
    if (checkValue('default', pointer, opts.defaults[pointer])) candidates.get(pointer).default = opts.defaults[pointer];
  }

  const values = {};
  const applied = [];
  const used = new Set();
  for (const pointer of MACHINE_POINTERS) {
    const c = candidates.get(pointer);
    let chosen = null;
    if (c.flag) chosen = { label: `flag:${c.flag.flag}`, value: c.flag.value, applied: true };
    else if (c.env) chosen = { label: `env:${c.env.name}`, value: c.env.value, applied: true };
    else if (c.file !== undefined) chosen = { label: 'machine-local-file', value: c.file, applied: true };
    else if (c.default !== undefined) chosen = { label: 'default', value: c.default, applied: false };
    values[pointer] = chosen ? chosen.value : null;
    if (chosen) {
      used.add(chosen.label);
      if (chosen.applied) applied.push({ layer: 'machine-local', pointer, value: REDACTED, source: chosen.label, evidence: null });
    }
  }
  const sources = MACHINE_SOURCE_ORDER.filter(label => used.has(label)).map(label => ({ layer: 'machine-local', label, algorithm: null, sha256: null }));
  return { diagnostics, values, applied, sources };
}

// ---------------------------------------------------------------------------------------------------------
// Phase (c): task record and override entries

function validEvidencePath(value) {
  return typeof value === 'string' && RELATIVE_PATH.test(value) && !classifyPathRule(value);
}
function redactValue(value) {
  if (typeof value === 'string') return looksLikeCredential(value) ? REDACTED : value;
  if (Array.isArray(value)) return value.map(redactValue);
  if (value !== null && typeof value === 'object') return plainEntries(Object.keys(value).map(key => [key, redactValue(value[key])]));
  return value;
}

function taskPhase(state) {
  const { opts, doc, schema, defaults } = state;
  const result = {
    given: Boolean(opts.task), diagnostics: [], record: null, recordLabel: null, recordBytes: null, recordPath: null,
    applied: [], superseded: [], evidenceFiles: [], entryErrors: new Set(), fixed: new Map(), caps: new Map(),
    profiles: new Map(), deliveryMode: defaults.task.delivery_mode, extra: [], taskId: null,
  };
  if (!opts.task) return result;
  const taskPath = opts.task.path;
  const recordPath = `${taskPath}/task.json`;
  const recordLabel = `task:${echo(recordPath)}`;
  result.recordLabel = recordLabel;
  result.recordPath = recordPath;
  const emit = (source, segments, fields) => result.diagnostics.push(makeDiagnostic({ layer: 'task', source, segments, ...fields }));
  const recordError = (segments, problem, expected, fix = 'correct the task record or start a new task') => emit(recordLabel, segments, { code: 'task.record', problem, expected, fix });

  // Record location and contents.
  const rootOk = valueAt(doc, ['tasks', 'root']) !== undefined && !isInvalid(state, '/tasks/root');
  const segments = taskPath.split('/');
  const directoryName = segments[segments.length - 1];
  const parent = segments.slice(0, -1).join('/');
  let recordReadable = false;
  if (rootOk) {
    if (parent !== doc.tasks.root) {
      emit(recordLabel, ['tasks', 'root'], { code: 'task.outside-root',
        problem: 'record is outside tasks.root; changing tasks.root with existing records is unsupported in v1',
        expected: `a task directory directly under ${echo(doc.tasks.root)}`, fix: 'use a task directory under tasks.root, or start a new task',
        related: [{ layer: 'project', source: P, pointer: '/tasks/root' }] });
    } else {
      const match = TASK_ID_PATTERN.exec(directoryName);
      if (!match || match[1].length > 60) {
        recordError(['id'], 'the task directory name is not a task ID', 'YYYY-MM-DD-slug with a lowercase slug of at most 60 characters');
      } else {
        result.taskId = directoryName;
        recordReadable = true;
      }
    }
  }
  if (recordReadable) {
    const walk = walkPath(state.taskRootReal, recordPath);
    let bytes = null;
    if (walk.kind === 'file') {
      const read = readBoundedFile(walk.absolute);
      if (read.bytes) bytes = read.bytes;
      else recordError([], read.error === 'too-large' ? 'task.json is larger than 1 MiB' : read.error === 'unreadable' ? 'task.json could not be read' : 'task.json is not a regular file', 'a regular task.json of at most 1 MiB');
    } else if (walk.kind === 'outside' || walk.kind === 'unresolvable') recordError([], 'task.json resolves outside the repository or cannot be resolved', 'a task.json inside the repository');
    else recordError([], 'task.json is missing', 'an existing task.json in the task directory', 'resume an existing task or start a new task');
    if (bytes) {
      const decoded = decodeUtf8(bytes);
      const parsed = decoded.ok ? parseJson(decoded.text) : null;
      if (!decoded.ok) recordError([], 'task.json is not valid UTF-8', 'UTF-8 JSON');
      else if (!parsed.ok) recordError([], 'task.json is not valid JSON or has duplicate keys', 'a strict JSON object');
      else if (!isObject(parsed.value)) recordError([], 'task.json is not a JSON object', 'a JSON object');
      else {
        const record = parsed.value;
        const fields = {};
        let valid = true;
        const check = (field, test, expected) => {
          if (!Object.hasOwn(record, field)) { recordError([field], `required field '${field}' is missing`, expected); valid = false; return; }
          if (!test(record[field])) { recordError([field], `field '${field}' is invalid`, expected); valid = false; return; }
          fields[field] = record[field];
        };
        check('id', value => value === directoryName, 'the task directory name');
        check('workflow', value => value === 'feature' || value === 'bug', 'feature or bug');
        check('branch', value => typeof value === 'string' && BRANCH_PATTERN.test(value), 'a branch name');
        check('branch_mode', value => ['new', 'existing-local', 'existing-remote'].includes(value), 'new, existing-local or existing-remote');
        check('base_ref', value => typeof value === 'string' && BRANCH_PATTERN.test(value), 'a ref name');
        if (fields.branch !== undefined) {
          const verdict = checkRef(state, fields.branch);
          if (verdict === 'bad') { recordError(['branch'], `branch '${echo(fields.branch)}' is rejected by git check-ref-format`, 'a name accepted by git check-ref-format'); valid = false; }
          else if (verdict !== 'ok') { emit(recordLabel, ['branch'], unverifiable('check-ref-format', verdict.status)); valid = false; }
        }
        // The recorded base is judged by the same git rule (refs/heads/<name> form) in every branch mode.
        if (fields.base_ref !== undefined) {
          const verdict = checkRef(state, fields.base_ref);
          if (verdict === 'bad') { recordError(['base_ref'], `base_ref '${echo(fields.base_ref)}' is rejected by git check-ref-format`, 'a name accepted by git check-ref-format'); valid = false; }
          else if (verdict !== 'ok') { emit(recordLabel, ['base_ref'], unverifiable('check-ref-format', verdict.status)); valid = false; }
        }
        result.recordBytes = bytes;
        if (valid) result.record = fields;
        if (valid && record.provider === 'codex') result.codex = true;
      }
    }
  }

  // Override entries in chronological order.
  const roles = new Set(ROLES);
  const classify = segs => {
    const pointer = joinPointer(segs);
    if (['/task/branch', '/task/base', '/task/workflow'].includes(pointer)) return 'fixed';
    if (pointer === '/task/delivery_mode') return 'delivery';
    if (pointer === '/task/extra_verification') return 'extra';
    if (pointer === '/concurrency/max_active_agents' || pointer === '/concurrency/max_implementers') return 'cap';
    if (segs.length === 4 && segs[0] === 'agents' && segs[1] === 'profiles' && roles.has(segs[2])) {
      if (segs[3] === 'max_turns') return 'cap';
      if (segs[3] === 'model' || segs[3] === 'effort') return 'profile';
    }
    if (segs[0] === 'task') return 'unknown';
    if (MACHINE_POINTERS.includes(pointer)) return 'forbidden';
    if (segs[0] !== '$schema' && segs[0] !== '$comment' && schemaDescribes(schema, segs)) return 'forbidden';
    return 'unknown';
  };
  const winners = new Map();
  opts.task.overrides.forEach((entry, index) => {
    if (!isObject(entry)) {
      emit('task:unknown-source', [], { code: 'task.value', problem: `override entry ${index} is not an object`, expected: '{ pointer, value, source, evidence }', fix: 'correct the override record' });
      result.entryErrors.add(index);
      return;
    }
    const source = entry.source;
    const label = source === 'launch-argument' ? 'task:launch-argument'
      : validEvidencePath(entry.evidence) ? `task:${echo(entry.evidence)}`
        : source === 'user-instruction' ? 'task:user-instruction' : 'task:unknown-source';
    const segs = splitPointer(entry.pointer);
    const error = (segments, fields) => { emit(label, segments, fields); result.entryErrors.add(index); };
    if (!segs || segs.length === 0) {
      error([], { code: 'task.unknown-field', problem: 'override pointer is not a valid JSON pointer; tasks cannot raise a cap, remove a gate or enable merging', expected: 'a task-overridable field pointer', fix: 'request a reviewed change to shared defaults' });
      return;
    }
    const pointer = joinPointer(segs);
    const kind = classify(segs);
    if (kind === 'unknown') {
      error(segs, { code: 'task.unknown-field', problem: 'unknown task field; tasks cannot raise a cap, remove a gate or enable merging',
        expected: 'a task-overridable field (/task/delivery_mode, /task/extra_verification, a concurrency or max_turns cap, or a profile model or effort)',
        fix: 'request a reviewed change to shared defaults' });
      return;
    }
    if (kind === 'forbidden') {
      error(segs, { code: 'task.forbidden-field', problem: 'the task layer cannot set this field', expected: 'no task value',
        fix: segs[0] === 'verification' ? 'use /task/extra_verification to add checks, or change the project file through review' : 'change the project file through review' });
      return;
    }
    if (source !== 'launch-argument' && source !== 'user-instruction') {
      error(segs, { code: 'task.source', problem: 'override source must be launch-argument or user-instruction', expected: 'launch-argument or user-instruction', fix: 'record the override with a valid source' });
      return;
    }
    if (kind === 'fixed' && (source === 'user-instruction' || result.fixed.has(pointer))) {
      error(segs, { code: 'task.fixed-field', problem: 'branch/base/workflow are fixed for this task; start a new task', expected: 'the value recorded at launch', fix: 'start a new task' });
      return;
    }
    if (kind === 'delivery' && source !== 'user-instruction') {
      error(segs, { code: 'task.source', problem: 'delivery mode: only local-commit, only from a user instruction', expected: 'a user-instruction source', fix: 'record the explicit user instruction as evidence' });
      return;
    }
    if (kind === 'profile' && source !== 'user-instruction') {
      error(segs, { code: 'task.source', problem: 'a model or effort change needs an explicit user instruction', expected: 'a user-instruction source', fix: 'record the explicit user instruction as evidence' });
      return;
    }
    // Evidence is always required.
    const evidence = entry.evidence;
    if (evidence === undefined || evidence === null || evidence === '') {
      error(segs, { code: 'task.evidence', problem: 'evidence is missing; evidence is always required',
        expected: source === 'launch-argument' ? `the task's task.json (${echo(recordPath)})` : 'the prompt or clarification file containing the instruction',
        fix: 'record the evidence path' });
      return;
    }
    if (source === 'launch-argument') {
      if (evidence !== recordPath) {
        error(segs, { code: 'task.evidence', problem: "launch-argument evidence is not the task's task.json", expected: echo(recordPath), fix: 'record task.json as the evidence' });
        return;
      }
    } else {
      const relative = validEvidencePath(evidence) && evidence.startsWith(taskPath + '/') ? evidence.slice(taskPath.length + 1) : null;
      const managed = relative === null || relative === 'task.json' || relative === 'status.md' || relative === 'agents/execution.md' || relative.startsWith('records/');
      let walk = null;
      if (!managed) walk = walkPath(state.taskRootReal, evidence);
      let readable = null;
      if (walk && walk.kind === 'file') {
        const read = readBoundedFile(walk.absolute);
        if (read.bytes && decodeUtf8(read.bytes).ok) readable = read.bytes;
      }
      if (!readable) {
        error(segs, { code: 'task.evidence', problem: 'user-instruction evidence must be an existing UTF-8 file in the task directory (not task.json, status.md, agents/execution.md or records/)',
          expected: `a prompt or clarification file under ${echo(taskPath)}`, fix: 'record the file that contains the instruction' });
        return;
      }
      if (!result.evidenceFiles.some(item => item.path === evidence)) result.evidenceFiles.push({ path: evidence, bytes: readable });
    }
    // Values.
    const value = entry.value;
    if (value === null) {
      error(segs, { code: 'task.value', problem: 'null is invalid (there is no deletion marker)', expected: 'a narrowing value', fix: 'remove the entry or set a valid value' });
      return;
    }
    const record = result.record;
    if (kind === 'fixed') {
      const field = segs[1];
      const typeOk = field === 'workflow' ? value === 'feature' || value === 'bug' : typeof value === 'string' && BRANCH_PATTERN.test(value);
      if (!typeOk) {
        error(segs, { code: 'task.value', problem: `invalid ${field} value`, expected: field === 'workflow' ? 'feature or bug' : 'a branch or ref name', fix: 'correct the override record' });
        return;
      }
      if (record) {
        const recordField = field === 'base' ? 'base_ref' : field;
        const comparable = field !== 'base' || record.branch_mode === 'new';
        if (comparable && record[recordField] !== value) {
          error(segs, { code: 'task.evidence-mismatch', problem: 'launch-argument value does not match the value recorded in task.json',
            expected: `the value recorded at ${recordLabel}:/${recordField}`, fix: 'correct the override record',
            related: [{ layer: 'task', source: recordLabel, pointer: '/' + recordField }] });
          return;
        }
      }
      result.fixed.set(pointer, { index, label });
    } else if (kind === 'delivery') {
      if (value !== 'local-commit') {
        error(segs, { code: 'task.value', problem: value === 'merge' ? 'there is no merge option; only local-commit, only from a user instruction' : 'only local-commit, only from a user instruction',
          expected: 'local-commit', fix: 'remove the entry; delivery is by pull request unless the user asks for a local commit' });
        return;
      }
    } else if (kind === 'extra') {
      if (!Array.isArray(value)) {
        error(segs, { code: 'task.value', problem: `value has type ${typeName(value)}`, expected: 'an array of command IDs', fix: 'record an array of command IDs' });
        return;
      }
      let elementError = false;
      value.forEach((element, elementIndex) => {
        if (typeof element === 'string' && ID_PATTERN.test(element)) return;
        elementError = true;
        const removal = typeof element === 'string' && element.startsWith('!');
        emit(label, [...segs, elementIndex], { code: 'schema.pattern', problem: `element ${elementIndex} is not a command ID${removal ? '; tasks cannot remove checks' : ''}`,
          expected: 'an ID (lowercase letters and digits in hyphen-separated groups, starting with a letter)', fix: removal ? 'remove the entry; checks can only be added' : 'use an existing command ID' });
      });
      if (elementError) { result.entryErrors.add(index); return; }
      result.extra.push({ index, label, ids: value });
    } else if (kind === 'cap') {
      if (!Number.isInteger(value) || value < 1) {
        error(segs, { code: 'task.value', problem: `value has type ${typeName(value)}${Number.isInteger(value) ? ' below 1' : ''}`, expected: 'an integer of at least 1', fix: 'record a positive integer' });
        return;
      }
      const lower = lowerLayerValue(state, segs);
      if (lower === 'invalid') { result.entryErrors.add(index); return; }
      const limit = segs[0] === 'concurrency' ? defaults.limits.concurrency[segs[1]] : null;
      if (value > lower.value || (limit !== null && value > limit)) {
        if (lower.layer === 'project') {
          error(segs, { code: 'task.cap-exceeded', problem: `${value} exceeds ${P}:${pointer} = ${lower.value} (project)`, expected: `≤ ${lower.value}`, fix: 'lower the task value',
            related: [{ layer: 'project', source: P, pointer }] });
        } else {
          const cap = limit === null ? ' (shared)' : ` (shared cap ${limit})`;
          error(segs, { code: 'task.cap-exceeded', problem: `${value} exceeds the resolved value ${lower.value}${cap}`, expected: `≤ ${Math.min(lower.value, limit ?? lower.value)}`,
            fix: 'lower the request, or change the shared defaults through review', related: [{ layer: 'shared', source: state.sharedLabel, pointer }] });
        }
        return;
      }
      result.caps.set(pointer, { value, label, index });
    } else if (kind === 'profile') {
      const field = segs[3];
      const valueOk = field === 'model' ? typeof value === 'string' && MODEL_PATTERN.test(value) : EFFORTS.includes(value);
      if (!valueOk) {
        error(segs, { code: 'task.value', problem: `invalid ${field} value`, expected: field === 'model' ? 'a model name' : 'one of ' + EFFORTS.join(', '), fix: 'record a valid value' });
        return;
      }
      result.profiles.set(pointer, { role: segs[2], field, value });
    }
    if (kind === 'delivery') result.deliveryMode = 'local-commit';
    const appliedEntry = { layer: 'task', pointer, value: redactValue(toPlain(value)), source, evidence };
    if (kind !== 'extra' && kind !== 'fixed' && winners.has(pointer)) {
      const previous = winners.get(pointer);
      result.superseded.push(previous);
      result.applied.splice(result.applied.indexOf(previous), 1);
    }
    winners.set(pointer, appliedEntry);
    result.applied.push(appliedEntry);
  });
  return result;
}

/** Resolved project-over-shared value for a cap pointer, with its layer, or 'invalid'. */
function lowerLayerValue(state, segs) {
  const pointer = joinPointer(segs);
  const projectValue = valueAt(state.doc, segs);
  if (projectValue !== undefined) {
    if (isInvalid(state, pointer)) return 'invalid';
    return { value: projectValue, layer: 'project' };
  }
  // An ancestor that failed its own check (for example "concurrency": 5) suppresses the comparison too.
  if (isInvalid(state, pointer)) return 'invalid';
  const shared = valueAt(state.defaults.values, segs);
  return { value: shared, layer: 'shared' };
}

// ---------------------------------------------------------------------------------------------------------
// Phase (d): cross-field rules in contract section 6 order

function crossPhase(state, machine, task) {
  const { doc, sharedLabel } = state;
  const diagnostics = [];
  const emit = (layer, source, segments, fields) => diagnostics.push(makeDiagnostic({ layer, source, segments, ...fields }));
  const projectOr = (segments, sharedValue) => {
    // Cascade suppression: the operand is invalid when it, or an ancestor such as "branch_prefixes": 5, failed.
    const value = valueAt(doc, segments);
    const valid = !isInvalid(state, joinPointer(segments));
    if (value === undefined) return { value: sharedValue, layer: 'shared', label: sharedLabel, valid };
    return { value, layer: 'project', label: P, valid };
  };
  const rank = { task: 1, 'machine-local': 2, project: 3, shared: 4 };
  const taskEntryErrored = prefix => task.given && state.opts.task.overrides.some((entry, index) => task.entryErrors.has(index) && isObject(entry) && typeof entry.pointer === 'string' && entry.pointer.startsWith(prefix));

  // 1. max_implementers <= max_active_agents after all layers.
  const operand = key => {
    const pointer = `/concurrency/${key}`;
    const cap = task.caps.get(pointer);
    if (cap) return { value: cap.value, layer: 'task', label: cap.label, pointer, valid: true };
    return { ...projectOr(['concurrency', key], state.defaults.values.concurrency[key]), pointer };
  };
  const active = operand('max_active_agents');
  const implementers = operand('max_implementers');
  if (active.valid && implementers.valid && !taskEntryErrored('/concurrency/') && Number.isInteger(active.value) && Number.isInteger(implementers.value) &&
    implementers.value > active.value) {
    const primary = rank[active.layer] < rank[implementers.layer] ? active : implementers;
    const other = primary === active ? implementers : active;
    emit(primary.layer, primary.label, splitPointer(primary.pointer), { code: 'cross.concurrency',
      problem: `max_implementers ${implementers.value} at ${implementers.label}:${implementers.pointer} (${implementers.layer}) exceeds max_active_agents ${active.value} at ${active.label}:${active.pointer} (${active.layer})`,
      expected: 'max_implementers ≤ max_active_agents', fix: 'set both', related: [{ layer: other.layer, source: other.label, pointer: other.pointer }] });
  }

  const record = task.record;
  const branchSource = task.fixed.get('/task/branch')?.label ?? task.recordLabel;

  // 2. Bug workflow needs the configured bug prefix.
  const bugPrefix = projectOr(['tasks', 'branch_prefixes', 'bug'], state.defaults.values.tasks.branch_prefixes.bug);
  if (record && bugPrefix.valid && record.workflow === 'bug' && !record.branch.startsWith(bugPrefix.value)) {
    emit('task', branchSource, ['task', 'branch'], { code: 'cross.bug-prefix',
      problem: `bug work requires a branch starting with the configured \`tasks.branch_prefixes.bug\` (\`${echo(bugPrefix.value)}\`); ${branchSource}:/task/branch (task) conflicts with ${bugPrefix.label}:/tasks/branch_prefixes/bug (${bugPrefix.layer})`,
      expected: `a branch starting with ${echo(bugPrefix.value)}`, fix: `start a new task on a branch starting with ${echo(bugPrefix.value)}, or use the feature workflow`,
      related: [{ layer: bugPrefix.layer, source: bugPrefix.label, pointer: '/tasks/branch_prefixes/bug' }] });
  }

  // 3. --base with a reused branch.
  const base = task.fixed.get('/task/base');
  if (record && base && record.branch_mode !== 'new') {
    emit('task', base.label, ['task', 'base'], { code: 'cross.base-reuse',
      problem: `--base is only for a new branch; /task/base (task) conflicts with the reused branch at ${branchSource}:/task/branch (task, branch_mode ${record.branch_mode})`,
      expected: 'no /task/base entry when the branch is reused', fix: 'omit --base when reusing an existing branch, or start a new task',
      related: [{ layer: 'task', source: branchSource, pointer: '/task/branch' }] });
  }

  // 4. Branch refusal.
  let remoteHeadDefault = null;
  const remote = projectOr(['repository', 'remote'], state.defaults.values.repository.remote);
  const defaultBranch = projectOr(['repository', 'default_branch'], undefined);
  const protectedBranches = projectOr(['repository', 'protected_branches'], state.defaults.values.repository.protected_branches);
  if (record && remote.valid && defaultBranch.valid && protectedBranches.valid && typeof defaultBranch.value === 'string') {
    const head = state.git(['symbolic-ref', '--quiet', `refs/remotes/${remote.value}/HEAD`]);
    const prefix = `refs/remotes/${remote.value}/`;
    const stdout = head.stdout.trim();
    if (head.status === 0 && stdout.startsWith(prefix) && stdout.length > prefix.length) remoteHeadDefault = stdout.slice(prefix.length);
    else {
      state.warnings.push(makeDiagnostic({ severity: 'warning', code: 'git.remote-head-unknown', layer: remote.layer, source: remote.label,
        segments: ['repository', 'remote'], problem: `the HEAD default branch of remote '${echo(remote.value)}' is unknown; the remote-head-default refusal could not be checked`,
        expected: `refs/remotes/${echo(remote.value)}/HEAD to be set`, fix: `run git remote set-head ${echo(remote.value)} --auto` }));
    }
    const branch = record.branch;
    const lower = branch.toLowerCase();
    let refusal = null;
    const protectedIndex = protectedBranches.value.indexOf(branch);
    if (lower === 'main') refusal = { detail: 'main', reason: 'work on main is refused by a shared rule' };
    else if (lower === 'master') refusal = { detail: 'master', reason: 'work on master is refused by a shared rule' };
    else if (lower === 'head') refusal = { detail: 'head', reason: 'HEAD (any case) is refused by a shared rule' };
    else if (lower === defaultBranch.value.toLowerCase()) {
      refusal = { detail: 'default-branch', reason: `it is the default branch at ${P}:/repository/default_branch (project)`, related: { layer: 'project', source: P, pointer: '/repository/default_branch' } };
    } else if (protectedIndex >= 0) {
      refusal = { detail: 'protected-branch', reason: `it is listed at ${protectedBranches.label}:/repository/protected_branches/${protectedIndex} (${protectedBranches.layer})`,
        related: { layer: protectedBranches.layer, source: protectedBranches.label, pointer: `/repository/protected_branches/${protectedIndex}` } };
    } else if (remoteHeadDefault !== null && lower === remoteHeadDefault.toLowerCase()) {
      refusal = { detail: 'remote-head-default', reason: `it is the HEAD default branch of remote '${echo(remote.value)}' (${remote.label}:/repository/remote, ${remote.layer})`,
        related: { layer: remote.layer, source: remote.label, pointer: '/repository/remote' } };
    } else if (branch.startsWith(remote.value + '/')) {
      refusal = { detail: 'remote-prefix', reason: `it starts with '${echo(remote.value)}/' (${remote.label}:/repository/remote, ${remote.layer})`,
        related: { layer: remote.layer, source: remote.label, pointer: '/repository/remote' } };
    } else if (branch.startsWith('refs/')) refusal = { detail: 'refs-prefix', reason: "it starts with 'refs/'" };
    if (refusal) {
      emit('task', branchSource, ['task', 'branch'], { code: 'cross.branch-refused', detail: refusal.detail,
        problem: `branch is refused (rule: ${refusal.detail}): ${refusal.reason}`, expected: 'a task branch that the shared branch rules allow',
        fix: 'start a new task on a different branch', related: refusal.related ? [refusal.related] : [] });
    }
  }

  // 5. Command references exist.
  const commands = valueAt(doc, ['commands']);
  const commandsValid = commands === undefined || (isObject(commands) && !isInvalidExact(state, '/commands'));
  if (commandsValid) {
    const known = isObject(commands) ? Object.keys(commands).filter(id => ID_PATTERN.test(id)) : [];
    const knownText = known.length > 0 ? [...known].sort().join(', ') : '(none)';
    const exists = id => isObject(commands) && Object.hasOwn(commands, id) && id !== '$comment';
    const rules = valueAt(doc, ['verification', 'rules']);
    if (Array.isArray(rules)) {
      rules.forEach((rule, n) => {
        const list = valueAt(doc, ['verification', 'rules', n, 'commands']);
        if (!Array.isArray(list)) return;
        list.forEach((id, m) => {
          const segments = ['verification', 'rules', n, 'commands', m];
          if (isInvalid(state, joinPointer(segments)) || exists(id)) return;
          emit('project', P, segments, { code: 'cross.unknown-command', problem: `unknown command ID '${echo(id)}' in verification rule ${n}`,
            expected: `known ids: ${knownText}`, fix: 'define the command under /commands or remove the reference',
            related: [{ layer: 'project', source: P, pointer: '/commands' }] });
        });
      });
    }
    for (const entry of task.extra) {
      entry.ids.forEach((id, m) => {
        if (exists(id)) return;
        emit('task', entry.label, ['task', 'extra_verification', m], { code: 'cross.unknown-command', problem: `unknown command ID '${echo(id)}' at element ${m}`,
          expected: `known ids: ${knownText}`, fix: 'use an existing command ID', related: [{ layer: 'project', source: P, pointer: '/commands' }] });
      });
    }
  }

  // 6. scratch_dir is not equal to or inside tasks.root: lexically, or through resolved paths when a link is crossed.
  const scratch = valueAt(doc, ['tasks', 'scratch_dir']);
  const root = valueAt(doc, ['tasks', 'root']);
  if (typeof scratch === 'string' && typeof root === 'string' && !isInvalid(state, '/tasks/scratch_dir') && !isInvalid(state, '/tasks/root')) {
    const both = `(${P}:/tasks/scratch_dir and ${P}:/tasks/root, project)`;
    const rootWalk = state.taskWalks?.root.walk;
    const scratchWalk = state.taskWalks?.scratch.walk;
    let problem = null;
    let detail = null;
    if (scratch === root || scratch.startsWith(root + '/')) {
      problem = `tasks.scratch_dir '${echo(scratch)}' is equal to or inside tasks.root '${echo(root)}' ${both}`;
    } else if (rootWalk?.resolved !== undefined && scratchWalk?.resolved !== undefined && (rootWalk.linked || scratchWalk.linked) &&
      inside(rootWalk.resolved, scratchWalk.resolved)) {
      problem = `tasks.scratch_dir '${echo(scratch)}' resolves to a location equal to or inside tasks.root '${echo(root)}' ${both}`;
      detail = 'resolved';
    }
    if (problem !== null) {
      emit('project', P, ['tasks', 'scratch_dir'], { code: 'cross.scratch-in-root', detail, problem,
        expected: 'a scratch directory outside tasks.root', fix: 'move tasks.scratch_dir outside tasks.root',
        related: [{ layer: 'project', source: P, pointer: '/tasks/root' }] });
    }
  }
  return { diagnostics, remoteHeadDefault };
}

// ---------------------------------------------------------------------------------------------------------
// Result construction (only after every phase passed)

function buildResult(state, projectBytes, defaultsHash, machine, task, cross) {
  const { doc, defaults, platform, sharedLabel } = state;
  const project = toPlain(doc, true);
  const shared = defaults.values;
  const remote = project.repository.remote ?? shared.repository.remote;
  const repository = {
    host: project.repository.host, slug: project.repository.slug, default_branch: project.repository.default_branch, remote,
    protected_branches: project.repository.protected_branches ?? [...shared.repository.protected_branches],
  };
  const tasks = {
    root: project.tasks.root, scratch_dir: project.tasks.scratch_dir ?? null,
    branch_prefixes: { ...shared.tasks.branch_prefixes, ...(project.tasks.branch_prefixes ?? {}) },
    new_task: { base: project.tasks.new_task?.base ?? `${remote}/${repository.default_branch}` },
  };
  // Version 3 keeps every version 2 field; it adds only `audit`.
  const v2 = state.version >= 2;
  const commands = project.commands ?? {};
  const resolvedCommands = plainEntries(Object.keys(commands).map(id => {
    const command = commands[id];
    const variant = command.platforms?.[platform];
    return [id, {
      argv: [...(variant?.argv ?? command.argv)], cwd: variant?.cwd ?? command.cwd ?? '.',
      exclusive_group: command.exclusive_group ?? null, extra_args: command.extra_args ?? false, description: command.description ?? null,
      // Version 2 only (version 1 resolves byte-identically): the declared covers list (the closure is not stored).
      ...(v2 ? { covers: [...(command.covers ?? [])], expected_minutes: command.expected_minutes ?? null, reads_neutral_paths: command.reads_neutral_paths ?? false } : {}),
    }];
  }));
  const configured = plainEntries(ROLES.map(role => [role, { ...shared.agents.profiles[role], ...(project.agents?.profiles?.[role] ?? {}) }]));
  const effective = plainEntries(ROLES.map(role => [role, { ...configured[role] }]));
  for (const [pointer, cap] of task.caps) {
    const segs = splitPointer(pointer);
    if (segs[0] === 'agents') effective[segs[2]].max_turns = cap.value;
  }
  for (const change of task.profiles.values()) effective[change.role][change.field] = change.value;
  const concurrency = {
    max_active_agents: task.caps.get('/concurrency/max_active_agents')?.value ?? project.concurrency?.max_active_agents ?? shared.concurrency.max_active_agents,
    max_implementers: task.caps.get('/concurrency/max_implementers')?.value ?? project.concurrency?.max_implementers ?? shared.concurrency.max_implementers,
  };
  const extra = [];
  for (const entry of task.extra) for (const id of entry.ids) if (!extra.includes(id)) extra.push(id);
  const record = task.record;
  const config = {
    platform,
    schema_version: state.version,
    project: project.project,
    repository,
    tasks,
    commands,
    resolved_commands: resolvedCommands,
    verification: v2 ? { rules: project.verification?.rules ?? [], neutral_paths: project.verification?.neutral_paths ?? [] } : { rules: project.verification?.rules ?? [] },
    ci: project.ci ? { required_checks: project.ci.required_checks } : null,
    manual_acceptance: project.manual_acceptance ?? [],
    docs: project.docs ?? [],
    // Version 2 specialists: the declared values only (no hash, no definition data), present only when declared so that
    // resolutions without specialists stay byte-identical.
    agents: v2 && Array.isArray(project.agents?.specialists)
      ? { profiles: effective, specialists: project.agents.specialists.map(item => ({ agent: item.agent, roles: [...item.roles], tags: [...item.tags], description: item.description ?? null })) }
      : { profiles: effective },
    profiles: { configured, effective: toPlain(effective) },
    concurrency,
    task: {
      workflow: record?.workflow ?? null, branch: record?.branch ?? null,
      base: record && record.branch_mode === 'new' ? record.base_ref : null, branch_mode: record?.branch_mode ?? null,
      delivery_mode: task.deliveryMode, extra_verification: extra,
    },
    machine: {
      audit_data_dir: machine.values['/machine/audit_data_dir'], collector_install_dir: machine.values['/machine/collector_install_dir'],
      claude_executable: machine.values['/machine/claude_executable'],
    },
  };
  if (v2) {
    // Values come from the file only; the defaults belong to the consumer modules (device-scope.mjs, progress.mjs).
    const device = project.device_acceptance ?? {};
    config.device_acceptance = {
      shared_paths: device.shared_paths ?? [], full_suite_policy: device.full_suite_policy ?? null, environment_retry_limit: device.environment_retry_limit ?? null,
    };
    config.progress = { thresholds: { ...(project.progress?.thresholds ?? {}) } };
  }
  // Version 3 only (versions 1 and 2 resolve byte-identically): the audit storage opt-in with its defaults.
  if (state.version === 3) config.audit = { storage: project.audit?.storage ?? 'repository', summary: project.audit?.summary ?? false };
  const safe = redactValue(toPlain(config));
  for (const key of Object.keys(safe.machine)) if (safe.machine[key] !== null) safe.machine[key] = REDACTED;
  const sources = [
    { layer: 'shared', label: sharedLabel, algorithm: ALGORITHM, sha256: defaultsHash },
    { layer: 'project', label: P, algorithm: ALGORITHM, sha256: sourceHash(projectBytes) },
    ...machine.sources,
  ];
  if (task.recordBytes) sources.push({ layer: 'task', label: task.recordPath, algorithm: ALGORITHM, sha256: sourceHash(task.recordBytes) });
  for (const file of task.evidenceFiles) sources.push({ layer: 'task', label: file.path, algorithm: ALGORITHM, sha256: sourceHash(file.bytes) });
  // Audit-facing: every credential-shaped string is redacted, including slug, profiles, labels and evidence.
  const resolution = redactValue({
    schema_version: 1,
    project_id: config.project.id,
    repository_slug: repository.slug,
    platform,
    task_id: task.taskId,
    shared_defaults: { version: defaults.defaults_version, label: sharedLabel, algorithm: ALGORITHM, sha256: defaultsHash },
    sources,
    effective: safe,
    configured_profiles: toPlain(configured),
    // Keep explicit requirements even when equal to a Claude default.
    ...(task.codex ? { explicit_profiles: toPlain(project.agents?.profiles ?? {}) } : {}),
    applied_overrides: [...machine.applied, ...task.applied].map(entry => ({ ...entry })),
    superseded_overrides: task.superseded.map(entry => ({ ...entry })),
    evidence_verification: 'presence-and-consistency',
    remote_head_default: cross.remoteHeadDefault,
  });
  return { config, resolution };
}

// ---------------------------------------------------------------------------------------------------------
// Selection helper: no rendering, no execution.

export function resolveCommandArgv(config, commandId, extraArgs = []) {
  if (!successfulConfigs.has(config)) throw argumentError('resolveCommandArgv needs a configuration returned by a successful loadConfig.');
  if (typeof commandId !== 'string' || !Object.hasOwn(config.resolved_commands, commandId)) throw argumentError('Unknown command ID.');
  if (!Array.isArray(extraArgs) || extraArgs.some(arg => typeof arg !== 'string')) throw argumentError('extraArgs must be an array of strings.');
  const command = config.resolved_commands[commandId];
  if (extraArgs.length > 0 && !command.extra_args) {
    return deepFreeze({ ok: false, diagnostics: [makeDiagnostic({ code: 'arg.extra-not-allowed', layer: 'selection', source: P,
      segments: ['commands', commandId, 'extra_args'], problem: 'extra arguments are not allowed for this command',
      expected: 'no extra arguments (extra_args is false)', fix: 'omit the arguments, or set extra_args to true in the project file through review' })] });
  }
  const diagnostics = [];
  const windowsIssues = config.platform === 'windows' ? windowsArgumentIssues([command.argv[0], ...extraArgs]) : [];
  extraArgs.forEach((arg, index) => {
    const emit = fields => diagnostics.push(makeDiagnostic({ layer: 'selection', source: 'extra-args', segments: [index], ...fields }));
    if (arg === '') { emit({ code: 'arg.empty', problem: `extra argument ${index} is empty; Windows PowerShell 5.1 drops empty arguments`, expected: 'a non-empty argument', fix: 'remove the empty argument' }); return; }
    if (/[\u0000-\u001f\u007f]/u.test(arg)) { emit({ code: 'arg.control-character', problem: `extra argument ${index} contains a control character (U+0000-U+001F or U+007F)`, expected: 'an argument without control characters', fix: 'remove the control character' }); return; }
    const issue = windowsIssues.find(item => item.index === index + 1);
    if (issue) emit({ ...issue.fields, problem: issue.fields.problem.replace(`argv element ${index + 1}`, `extra argument ${index}`) });
  });
  if (diagnostics.length > 0) return deepFreeze({ ok: false, diagnostics });
  return deepFreeze({ ok: true, argv: [...command.argv, ...extraArgs], cwd: command.cwd });
}
