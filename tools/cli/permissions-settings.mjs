// Step 8 permission profile engine: the packaged profile (tools/cli/permission-profile.v1.json), reading and planning a
// user-level Claude settings file, the ownership record outside repositories, crash-safe writes and the read-only managed
// policy check. Only permissions.allow, permissions.deny and permissions.ask are ever changed; every other key, its order
// and every foreign rule are kept. Messages never contain a path or a foreign settings value: only Kordrun's own rule
// strings (and, in results, the target path) are reported. The telemetry writer (tools/workflow/claude-settings.mjs) is a
// collector app file and is not shared; its patterns (bounded lstat read, compare-before-rename, pending record before the
// rename and the clean record after it) are re-implemented here.
//
// Record (<kordrun-home>/permissions/<first 16 hex of the target key>.json):
//   { kind: 'kordrun-permissions-record', schema_version: 1, target, target_key, profile_version, profile_sha256,
//     created: { file, permissions, lists: { allow, deny, ask } }, entries: [{ list, rule, before: 'absent'|'present' }],
//     pending: null | { add: [{ list, rule }], remove: [{ list, rule }] } }
// The target key (plan 003 B1) is sha256(pathKey(parent folder) + '/' + basename, the basename lowercased on win32); the
// parent folder must exist (settings-dir-missing otherwise), so the key does not change once the file is created.
import { createHash, randomUUID } from 'node:crypto';
import { chmodSync, lstatSync, mkdirSync, readFileSync, readdirSync, renameSync, rmdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, resolve, win32 } from 'node:path';
import { KordrunError } from './errors.mjs';
import { decodeUtf8, parseJson } from '../workflow/config-json.mjs';
import { pathKey } from '../workflow/audit-store.mjs';

export const PROFILE_FILE = 'tools/cli/permission-profile.v1.json';
export const LISTS = Object.freeze(['allow', 'deny', 'ask']);
export const RECORD_KIND = 'kordrun-permissions-record';
export const RECORDS_DIR = 'permissions';
export const REGISTRY_MARKER = 'kordrun-registry:1';
/** Managed settings folders per platform (D001 section 1); read only, never written. */
export const MANAGED_ROOTS = Object.freeze({ win32: 'C:\\Program Files\\ClaudeCode', linux: '/etc/claude-code', darwin: '/Library/Application Support/ClaudeCode' });
const MAX_BYTES = 1024 * 1024;
const TEMPORARY = /^\.kordrun-permissions-.*\.tmp$/;
const STALE_TEMPORARY_MS = 10 * 60 * 1000;
const HEX64 = /^[0-9a-f]{64}$/;
const TOOL_NAME = /^[A-Za-z][A-Za-z0-9_-]*$/;
const COMPONENT = 'permissions';
const RISKY_MODES = ['dontAsk', 'plan', 'bypassPermissions'];
const PROFILE_KEYS = ['schema_version', 'profile_version', 'source', 'groups'];
const GROUP_KEYS = ['id', 'list', 'reason', 'rules'];

const fail = (reason, message, component = COMPONENT) => { throw new KordrunError(reason, message, component); };
const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const set = value => typeof value === 'string' && value !== '';
const sha256 = data => createHash('sha256').update(data).digest('hex');
const keyOf = (list, rule) => list + '\u0000' + rule;
const pair = ({ list, rule }) => ({ list, rule });

/** Canonical JSON (sorted keys, undefined as null) for hashing and record comparison. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (value !== null && typeof value === 'object') return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value === undefined ? null : value);
}

/** Converts parseJson's null-prototype objects into plain objects; a `__proto__` key stays an own data property. */
export function toPlain(value) {
  if (Array.isArray(value)) return value.map(toPlain);
  if (value !== null && typeof value === 'object') {
    const out = {};
    for (const key of Object.keys(value)) Object.defineProperty(out, key, { value: toPlain(value[key]), enumerable: true, writable: true, configurable: true });
    return out;
  }
  return value;
}

/** A command-line argument for a `next` line: quoted when it holds white space or quotes. */
export function shellArg(text) {
  const value = String(text);
  return /^[A-Za-z0-9_./\\:@%+=,-]+$/.test(value) ? value : '"' + value.replace(/"/g, '\\"') + '"';
}

// --------------------------------------------------------------------------------------------------
// Rules and the profile
// --------------------------------------------------------------------------------------------------
/**
 * Syntax check of one rule (plan 003 m7: syntax, not a known-tool list): a tool name, or `Tool(specifier)` with a non-empty,
 * balanced specifier; `mcp__` rules take no parentheses (D001 section 6). Returns null or a short problem.
 */
export function validateRule(text) {
  if (typeof text !== 'string') return 'not a string';
  if (text === '') return 'empty';
  if (text.length > 1000) return 'longer than 1000 characters';
  if (/[\u0000-\u001f\u007f\u2028\u2029]/u.test(text)) return 'contains a control character';
  if (text !== text.trim()) return 'leading or trailing white space';
  const open = text.indexOf('(');
  if (open === -1) {
    if (text.includes(')')) return 'unbalanced parentheses';
    return TOOL_NAME.test(text) ? null : 'not a tool name';
  }
  const name = text.slice(0, open);
  if (!TOOL_NAME.test(name)) return 'not a tool name before the parenthesis';
  if (name.startsWith('mcp__')) return 'an mcp__ rule takes no parentheses';
  if (!text.endsWith(')')) return 'does not end with a closing parenthesis';
  const specifier = text.slice(open + 1, -1);
  if (specifier.trim() === '') return 'empty specifier';
  let depth = 0;
  for (const ch of specifier) {
    if (ch === '(') depth += 1;
    else if (ch === ')') { depth -= 1; if (depth < 0) return 'unbalanced parentheses'; }
  }
  return depth === 0 ? null : 'unbalanced parentheses';
}

const profileInvalid = detail => fail('profile-invalid', 'The packaged permission profile is invalid (' + detail + '); nothing changed. Reinstall a verified kordrun release.');

/**
 * Parses and validates profile bytes (or text). Returns { version, sha256, source, groups, rules: [{ list, rule, group }] };
 * sha256 is over the LF-normalized text without a BOM. Throws profile-invalid.
 */
export function parseProfile(input) {
  const bytes = typeof input === 'string' ? Buffer.from(input, 'utf8') : input;
  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) profileInvalid('not UTF-8');
  const text = decoded.text.replace(/\r\n/g, '\n');
  const parsed = parseJson(text);
  if (!parsed.ok) profileInvalid('not valid JSON');
  const value = toPlain(parsed.value);
  if (!isPlainObject(value)) profileInvalid('not a JSON object');
  const extra = Object.keys(value).filter(key => !PROFILE_KEYS.includes(key));
  if (extra.length) profileInvalid('unexpected keys');
  if (value.schema_version !== 1) profileInvalid('schema_version');
  if (!set(value.profile_version)) profileInvalid('profile_version');
  if (value.source !== undefined && typeof value.source !== 'string') profileInvalid('source');
  if (!Array.isArray(value.groups) || value.groups.length === 0) profileInvalid('groups');
  const ids = new Set(), seen = new Map(), rules = [], groups = [];
  value.groups.forEach((group, index) => {
    const where = 'group ' + (index + 1);
    if (!isPlainObject(group) || Object.keys(group).length !== GROUP_KEYS.length || !GROUP_KEYS.every(key => Object.hasOwn(group, key))) profileInvalid(where + ' keys');
    if (typeof group.id !== 'string' || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(group.id) || ids.has(group.id)) profileInvalid(where + ' id');
    ids.add(group.id);
    if (!LISTS.includes(group.list)) profileInvalid(where + ' list');
    if (!set(group.reason) || !group.reason.trim()) profileInvalid(where + ' reason');
    if (!Array.isArray(group.rules) || group.rules.length === 0) profileInvalid(where + ' rules');
    for (const rule of group.rules) {
      const problem = validateRule(rule);
      if (problem) profileInvalid(where + ' rule: ' + problem);
      if (seen.has(rule)) profileInvalid(where + ' repeats a rule' + (seen.get(rule) === group.list ? '' : ' of another list'));
      seen.set(rule, group.list);
      rules.push({ list: group.list, rule, group: group.id });
    }
    groups.push({ id: group.id, list: group.list, reason: group.reason, rules: [...group.rules] });
  });
  return { version: value.profile_version, sha256: sha256(text), source: value.source ?? null, groups, rules };
}

/** The profile shipped with the package at `pkgRoot` (see parseProfile). Throws profile-invalid. */
export function loadProfile(pkgRoot) {
  const path = join(resolve(pkgRoot), ...PROFILE_FILE.split('/'));
  let bytes;
  try {
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.size > MAX_BYTES) profileInvalid('not a bounded regular file');
    bytes = readFileSync(path);
  } catch (error) {
    if (error instanceof KordrunError) throw error;
    profileInvalid(error?.code === 'ENOENT' ? 'missing' : 'unreadable');
  }
  return parseProfile(bytes);
}

// --------------------------------------------------------------------------------------------------
// The target settings file
// --------------------------------------------------------------------------------------------------
const settingsInvalid = detail => fail('settings-invalid', 'The Claude settings file is invalid (' + detail + '); nothing changed. Fix it, then preview again.');

function parseErrorDetail(error) {
  if (!error) return 'not valid JSON';
  if (error.code === 'parse.duplicate-key') return 'a duplicate key at line ' + error.line + ', column ' + error.column;
  if (/comments are not allowed/.test(error.problem ?? '')) return 'a comment at line ' + error.line + ', column ' + error.column;
  return 'not valid JSON at line ' + error.line + ', column ' + error.column;
}

/** Parses settings bytes: { raw, bytes, sha256, settings, bom, newline }. Throws settings-invalid. */
export function parseSettingsBytes(bytes) {
  if (bytes.length > MAX_BYTES) settingsInvalid('larger than 1 MiB');
  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) settingsInvalid('not valid UTF-8');
  const parsed = parseJson(decoded.text);
  if (!parsed.ok) settingsInvalid(parseErrorDetail(parsed.errors[0]));
  if (!isPlainObject(parsed.value)) settingsInvalid('the root is not a JSON object');
  const settings = toPlain(parsed.value);
  if (Object.hasOwn(settings, 'permissions')) {
    if (!isPlainObject(settings.permissions)) settingsInvalid('permissions is not an object');
    for (const list of LISTS) if (Object.hasOwn(settings.permissions, list) && !Array.isArray(settings.permissions[list])) settingsInvalid('permissions.' + list + ' is not an array');
  }
  return {
    raw: (decoded.bom ? '\uFEFF' : '') + decoded.text, bytes: Buffer.from(bytes), sha256: sha256(bytes), settings,
    bom: decoded.bom, newline: decoded.text.includes('\r\n') ? '\r\n' : '\n',
  };
}

/**
 * Reads the target: { exists, raw, bytes, sha256, settings, bom, newline, mode }. `raw` is the full text (a leading BOM
 * kept as U+FEFF), `settings` a plain object, `mode` the permission bits. Absent: exists false and nulls. A link, a
 * non-regular file, more than 1 MiB, invalid UTF-8 or JSON, comments, duplicate keys, a non-object root or permissions
 * and a non-array allow/deny/ask list throw settings-invalid. Non-string list items are left alone.
 */
export function readTarget(path) {
  const target = resolve(path);
  let stat;
  try { stat = lstatSync(target); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return { exists: false, raw: null, bytes: null, sha256: null, settings: null, bom: false, newline: '\n', mode: null };
    throw error;
  }
  if (stat.isSymbolicLink()) settingsInvalid('it is a link');
  if (!stat.isFile()) settingsInvalid('not a regular file');
  if (stat.size > MAX_BYTES) settingsInvalid('larger than 1 MiB');
  return { exists: true, ...parseSettingsBytes(readFileSync(target)), mode: stat.mode & 0o7777 };
}

/** Renders settings with 2-space indentation, keeping a BOM and CRLF line ends. */
export function renderSettings(settings, { bom = false, newline = '\n' } = {}) {
  return (bom ? '\uFEFF' : '') + JSON.stringify(settings, null, 2).replaceAll('\n', newline) + newline;
}

const formatOf = raw => ({ bom: typeof raw === 'string' && raw.startsWith('\uFEFF'), newline: typeof raw === 'string' && raw.includes('\r\n') ? '\r\n' : '\n' });
/** m3: re-rendering the unchanged original differs from its text. */
const reformatOf = (settings, raw) => typeof raw === 'string' && settings !== null && renderSettings(settings, formatOf(raw)) !== raw;

/**
 * D013 (1): true when every number literal in the JSON `text` renders back to the same text (JSON.stringify of the parsed
 * Number). 12345678901234567890, 1.0, 1e3 or -0 do not. Strings are skipped; `text` must be valid JSON.
 */
export function numbersPreserved(text) {
  if (typeof text !== 'string') return true;
  const number = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  for (let i = 0; i < text.length;) {
    const ch = text[i];
    if (ch === '"') {
      for (i += 1; i < text.length && text[i] !== '"'; i += text[i] === '\\' ? 2 : 1);
      i += 1;
    } else if (ch === '-' || (ch >= '0' && ch <= '9')) {
      number.lastIndex = i;
      const literal = number.exec(text)?.[0];
      if (!literal) return false;
      if (JSON.stringify(Number(literal)) !== literal) return false;
      i += literal.length;
    } else i += 1;
  }
  return true;
}

/** The settings-invalid refusal for a file whose numbers a re-render would change (the number itself is never printed). */
function numberNotPreserved() {
  const error = new KordrunError('settings-invalid', 'The Claude settings file is invalid (number-not-preserved): it holds a number that Kordrun cannot rewrite exactly; nothing changed. Edit the number or reformat the file, then preview again.', COMPONENT);
  error.detail = 'number-not-preserved';
  throw error;
}

function listOf(settings, list) {
  const permissions = isPlainObject(settings) && Object.hasOwn(settings, 'permissions') ? settings.permissions : undefined;
  return isPlainObject(permissions) && Object.hasOwn(permissions, list) && Array.isArray(permissions[list]) ? permissions[list] : [];
}
const countIn = (settings, list, rule) => listOf(settings, list).filter(item => item === rule).length;

// --------------------------------------------------------------------------------------------------
// Target key and record
// --------------------------------------------------------------------------------------------------
const baseName = path => (process.platform === 'win32' ? basename(path).toLowerCase() : basename(path));

/** B1 record key (64 hex). The parent folder must exist (settings-dir-missing). */
export function targetKey(target) {
  const path = resolve(target);
  const parent = dirname(path);
  let stat = null;
  try { stat = statSync(parent); } catch { /* missing */ }
  if (!stat || !stat.isDirectory()) fail('settings-dir-missing', 'The folder of the Claude settings file does not exist; nothing changed. Start Claude once with this configuration, or pass --settings.');
  return sha256(pathKey(parent) + '/' + baseName(path));
}

/** A comparison form of a settings path that never throws for a missing folder (M5 and record listing). */
export function looseTargetKey(target) {
  const path = resolve(target);
  return pathKey(dirname(path)) + '/' + baseName(path);
}

/** The record file for `target`: <home>/permissions/<16 hex>.json. Throws settings-dir-missing. */
export function recordPathFor(home, target) {
  return join(home, RECORDS_DIR, targetKey(target).slice(0, 16) + '.json');
}

const recordInvalid = detail => fail('record-invalid', 'The Kordrun permissions record for this settings file is invalid (' + detail + '); nothing changed. Inspect <kordrun-home>/permissions.');
const isPairList = value => Array.isArray(value) && value.every(item => isPlainObject(item) && LISTS.includes(item.list) && set(item.rule));

/** Validates a parsed record (plain object); returns it or throws record-invalid. */
export function validateRecord(record) {
  if (!isPlainObject(record) || record.kind !== RECORD_KIND || record.schema_version !== 1) recordInvalid('not a Kordrun permissions record');
  if (!set(record.target) || !isAbsolute(record.target)) recordInvalid('target');
  if (typeof record.target_key !== 'string' || !HEX64.test(record.target_key)) recordInvalid('target_key');
  if (!set(record.profile_version) || !set(record.profile_sha256)) recordInvalid('profile');
  const created = record.created;
  if (!isPlainObject(created) || typeof created.file !== 'boolean' || typeof created.permissions !== 'boolean' || !isPlainObject(created.lists)
    || !LISTS.every(list => typeof created.lists[list] === 'boolean')) recordInvalid('created');
  if (!Array.isArray(record.entries) || !record.entries.every(entry => isPlainObject(entry) && LISTS.includes(entry.list) && set(entry.rule) && ['absent', 'present'].includes(entry.before))) recordInvalid('entries');
  const keys = record.entries.map(entry => keyOf(entry.list, entry.rule));
  if (new Set(keys).size !== keys.length) recordInvalid('repeated entries');
  if (record.pending !== null && (!isPlainObject(record.pending) || !isPairList(record.pending.add) || !isPairList(record.pending.remove))) recordInvalid('pending');
  return record;
}

/** { record, bytes } or null when absent. Throws record-invalid. */
export function loadRecord(recordPath) {
  if (!set(recordPath)) return null;
  let stat;
  try { stat = lstatSync(recordPath); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile()) recordInvalid('not a regular file');
  if (stat.size > MAX_BYTES) recordInvalid('larger than 1 MiB');
  const bytes = readFileSync(recordPath);
  const decoded = decodeUtf8(bytes);
  if (!decoded.ok) recordInvalid('not UTF-8');
  const parsed = parseJson(decoded.text);
  if (!parsed.ok) recordInvalid('not valid JSON');
  return { record: validateRecord(toPlain(parsed.value)), bytes };
}

/** The record or null (see loadRecord). */
export function readRecord(recordPath) {
  return loadRecord(recordPath)?.record ?? null;
}

/**
 * Every record in <home>/permissions (M4): [{ file, path, state: 'present'|'invalid'|'misplaced', target, pending, record }].
 * `misplaced` is a valid record whose file name does not match its target key.
 */
export function listRecords(home) {
  const dir = join(home, RECORDS_DIR);
  let names;
  try { names = readdirSync(dir); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return []; throw error; }
  const out = [];
  for (const name of names.sort()) {
    if (!/^[0-9a-f]{16}\.json$/.test(name)) continue;
    const path = join(dir, name);
    try {
      const loaded = loadRecord(path);
      if (!loaded) continue;
      const { record } = loaded;
      out.push({ file: name, path, state: record.target_key.slice(0, 16) + '.json' === name ? 'present' : 'misplaced', target: record.target, pending: record.pending !== null, record });
    } catch (error) {
      if (!(error instanceof KordrunError)) throw error;
      out.push({ file: name, path, state: 'invalid', target: null, pending: false, record: null });
    }
  }
  return out;
}

// --------------------------------------------------------------------------------------------------
// Planning (pure)
// --------------------------------------------------------------------------------------------------
/**
 * M3 pending reconciliation: pending.add present -> owned (before absent); pending.add absent -> dropped (apply plans it
 * again); pending.remove absent -> dropped; pending.remove present -> owned, still to remove.
 */
function reconciledEntries(record, settings) {
  const entries = new Map();
  for (const entry of record?.entries ?? []) entries.set(keyOf(entry.list, entry.rule), { list: entry.list, rule: entry.rule, before: entry.before });
  const pending = record?.pending;
  if (pending) {
    for (const item of [...pending.add, ...pending.remove]) {
      const key = keyOf(item.list, item.rule);
      if (countIn(settings, item.list, item.rule) > 0) entries.set(key, { list: item.list, rule: item.rule, before: 'absent' });
      else entries.delete(key);
    }
  }
  return entries;
}

const driftState = (settings, entry) => (LISTS.some(other => other !== entry.list && countIn(settings, other, entry.rule) > 0) ? 'moved' : 'missing');

/** Applies `add` and `remove` to a copy of `settings`; deletes containers Kordrun created once empty. */
function buildSettings(settings, add, remove, created) {
  const next = { ...(settings ?? {}) };
  const permissions = { ...(isPlainObject(next.permissions) ? next.permissions : {}) };
  for (const list of LISTS) {
    const adds = add.filter(item => item.list === list).map(item => item.rule);
    const removes = remove.filter(item => item.list === list).map(item => item.rule);
    if (!adds.length && !removes.length) continue;
    const items = Object.hasOwn(permissions, list) ? [...permissions[list]] : [];
    for (const rule of removes) { const index = items.indexOf(rule); if (index !== -1) items.splice(index, 1); }
    items.push(...adds);
    if (items.length === 0 && created?.lists?.[list]) delete permissions[list];
    else permissions[list] = items;
  }
  if (Object.keys(permissions).length === 0 && created?.permissions) delete next.permissions;
  else next.permissions = permissions;
  return { settings: next, deleteFile: Boolean(created?.file) && Object.keys(next).length === 0 };
}

function conflictsOf(settings, profile) {
  const conflicts = [];
  const push = item => { if (!conflicts.some(other => canonicalJson(other) === canonicalJson(item))) conflicts.push(item); };
  for (const { list, rule } of profile.rules) {
    for (const other of LISTS) {
      if (other === list || countIn(settings, other, rule) === 0) continue;
      push({ kind: list === 'allow' && other !== 'allow' ? 'overrides-allow' : 'other-list', list, rule, found_in: other, found_rule: rule });
    }
    // A bare tool deny or ask in the target (`Tool` or `Tool(*)`) makes a profile allow ineffective (M6).
    if (list === 'allow' && TOOL_NAME.test(rule) && !rule.startsWith('mcp__')) {
      for (const other of ['deny', 'ask']) if (countIn(settings, other, rule + '(*)') > 0) push({ kind: 'overrides-allow', list, rule, found_in: other, found_rule: rule + '(*)' });
    }
  }
  return conflicts;
}

/**
 * Plans an apply. `settings` is the parsed target (null when absent), `record` the current record (or null), `profile` from
 * loadProfile/parseProfile. Optional: `raw` (target text, for `reformat`), `target` and `targetKey` (copied to the record).
 * Returns { operation: 'apply', add: [{ list, rule, group }], present: [{ list, rule, owned }], remove: [{ list, rule }],
 * drifted: [{ list, rule, state: 'missing'|'moved'|'duplicate' }], conflicts, nextRecord, nextSettings, deleteFile,
 * reformat, file_created, changed }. Presence is per (list, rule); apply never adds a duplicate.
 */
export function planApply({ settings = null, record = null, profile, raw = null, target, targetKey: key } = {}) {
  if (!profile || !Array.isArray(profile.rules)) throw new TypeError('planApply needs a profile.');
  const entries = reconciledEntries(record, settings);
  const inProfile = new Set(profile.rules.map(item => keyOf(item.list, item.rule)));
  const add = [], present = [], remove = [], drifted = [], nextEntries = [];
  for (const { list, rule, group } of profile.rules) {
    const prior = entries.get(keyOf(list, rule));
    if (countIn(settings, list, rule) > 0) {
      const before = prior ? prior.before : 'present';
      nextEntries.push({ list, rule, before });
      present.push({ list, rule, owned: before === 'absent' });
    } else {
      nextEntries.push({ list, rule, before: 'absent' });
      add.push({ list, rule, group });
    }
  }
  for (const entry of entries.values()) {
    if (inProfile.has(keyOf(entry.list, entry.rule)) || entry.before !== 'absent') continue;
    const count = countIn(settings, entry.list, entry.rule);
    if (count === 1) remove.push(pair(entry));
    else if (count > 1) { drifted.push({ ...pair(entry), state: 'duplicate' }); nextEntries.push(entry); }
    else drifted.push({ ...pair(entry), state: driftState(settings, entry) });
  }
  const permissions = isPlainObject(settings) && Object.hasOwn(settings, 'permissions') ? settings.permissions : undefined;
  const prev = record?.created;
  const adding = list => add.some(item => item.list === list);
  const created = {
    file: Boolean(prev?.file) || (settings === null && add.length > 0),
    permissions: Boolean(prev?.permissions) || (!isPlainObject(permissions) && add.length > 0),
    lists: Object.fromEntries(LISTS.map(list => [list, Boolean(prev?.lists?.[list]) || (!(isPlainObject(permissions) && Object.hasOwn(permissions, list)) && adding(list))])),
  };
  const changed = add.length + remove.length > 0;
  const built = changed ? buildSettings(settings, add, remove, created) : { settings: null, deleteFile: false };
  const nextRecord = {
    kind: RECORD_KIND, schema_version: 1, target: target ?? record?.target ?? null, target_key: key ?? record?.target_key ?? null,
    profile_version: profile.version, profile_sha256: profile.sha256, created, entries: nextEntries, pending: null,
  };
  return {
    operation: 'apply', add, present, remove, drifted, conflicts: conflictsOf(settings, profile), nextRecord, nextSettings: built.settings,
    deleteFile: built.deleteFile, reformat: reformatOf(settings, raw), file_created: settings === null && add.length > 0 && !built.deleteFile, changed,
  };
}

/**
 * Plans a removal: deletes owned (before absent) entries still present exactly once in their recorded list; a missing, edited
 * or moved entry is reported in `drifted` and forgotten, a duplicated one is reported and kept (m7). Pre-existing entries are
 * never removed. Returns { operation: 'remove', remove, drifted, nextRecord (null when nothing stays owned), nextSettings,
 * deleteFile, reformat, changed, add: [], present: [] }.
 */
export function planRemove({ settings = null, record = null, raw = null } = {}) {
  const base = { operation: 'remove', add: [], present: [], conflicts: [], reformat: reformatOf(settings, raw), file_created: false };
  if (!record) return { ...base, remove: [], drifted: [], nextRecord: null, nextSettings: null, deleteFile: false, changed: false };
  const entries = reconciledEntries(record, settings);
  const remove = [], drifted = [], kept = [];
  for (const entry of entries.values()) {
    if (entry.before !== 'absent') continue;
    const count = countIn(settings, entry.list, entry.rule);
    if (count === 1) remove.push(pair(entry));
    else if (count > 1) { drifted.push({ ...pair(entry), state: 'duplicate' }); kept.push(entry); }
    else drifted.push({ ...pair(entry), state: driftState(settings, entry) });
  }
  const changed = remove.length > 0;
  const built = changed ? buildSettings(settings, [], remove, record.created) : { settings: null, deleteFile: false };
  const nextRecord = kept.length ? { ...record, entries: kept, pending: null } : null;
  return { ...base, remove, drifted, nextRecord, nextSettings: built.settings, deleteFile: built.deleteFile, changed };
}

/** sha256 hex of the canonical JSON of `inputs` (see planInputs). */
export function planHash(inputs) {
  return sha256(canonicalJson(inputs));
}

/**
 * Plan hash inputs: operation, target key, settings and record byte hashes ('absent'), the profile hash (apply), the planned
 * change list and the managed-policy digest (apply). m4: no release hash.
 */
export function planInputs({ operation, targetKey: key, targetBytes = null, recordBytes = null, profile = null, plan, managed = null }) {
  return {
    kind: 'kordrun-permissions-plan', schema_version: 1, operation, target_key: key,
    settings_sha256: targetBytes ? sha256(targetBytes) : 'absent', record_sha256: recordBytes ? sha256(recordBytes) : 'absent',
    profile_sha256: operation === 'apply' ? profile?.sha256 ?? null : null,
    changes: { add: (plan?.add ?? []).map(pair), remove: (plan?.remove ?? []).map(pair) },
    managed: operation === 'apply' ? managed?.digest ?? null : null,
  };
}

// --------------------------------------------------------------------------------------------------
// Writing
// --------------------------------------------------------------------------------------------------
// Windows can briefly refuse a rename while a scanner holds the file (as state.mjs). Test seams use hooks, never EPERM (m5).
function renameWithRetry(from, to) {
  for (let attempt = 1; ; attempt++) {
    try { renameSync(from, to); return; } catch (error) {
      if (process.platform !== 'win32' || attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error.code)) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100 * attempt);
    }
  }
}

function writeTemporary(path, content, mode) {
  const temporary = join(dirname(path), '.kordrun-permissions-' + randomUUID() + '.tmp');
  writeFileSync(temporary, content, { flag: 'wx', mode: 0o600 });
  try { if (mode !== undefined && mode !== null && process.platform !== 'win32') chmodSync(temporary, mode); } catch (error) { try { unlinkSync(temporary); } catch { /* gone */ } throw error; }
  return temporary;
}

function writeAtomic(path, content, mode) {
  const temporary = writeTemporary(path, content, mode);
  try { renameWithRetry(temporary, path); } catch (error) { try { unlinkSync(temporary); } catch { /* gone */ } throw error; }
}

function writeRecordFile(recordPath, record) {
  try { mkdirSync(dirname(recordPath)); } catch (error) { if (error.code !== 'EEXIST') throw error; } // only the immediate parent
  writeAtomic(recordPath, JSON.stringify(record, null, 2) + '\n');
}

function deleteIfPresent(path) {
  try { unlinkSync(path); } catch (error) { if (error.code !== 'ENOENT') throw error; }
}

/** D013 (3): <home>/permissions is removed once it is empty (only a folder named permissions; errors are ignored). */
function removeEmptyRecordsDir(recordPath) {
  const dir = dirname(recordPath);
  if (basename(dir) !== RECORDS_DIR) return;
  try { rmdirSync(dir); } catch { /* ENOENT, ENOTEMPTY or in use: kept */ }
}

function deleteRecord(recordPath) {
  deleteIfPresent(recordPath);
  removeEmptyRecordsDir(recordPath);
}

function finalizeRecord(recordPath, record) {
  if (record === null) deleteRecord(recordPath);
  else writeRecordFile(recordPath, record);
}

/** Puts the previous record bytes back (or deletes the pending record). Returns true on success (D016 1). */
export function restoreRecord(recordPath, bytes) {
  try { if (bytes === null) deleteRecord(recordPath); else writeAtomic(recordPath, bytes); return true; } catch { return false; /* the pending record stays; reconciliation handles it */ }
}

/**
 * D016 (1): marks an error raised while writing (pending record through the settings rename). `error.permissionsWrite` is
 * { restored }: true when the permissions record is as it was before the command, false when it may still be pending.
 * A KordrunError (settings-changed) gets `recordPending: true` when its restore failed. Non-objects are wrapped.
 */
function writeFailure(error, restored) {
  const failure = error !== null && typeof error === 'object' ? error : new Error(String(error));
  if (failure instanceof KordrunError) { if (!restored) failure.recordPending = true; }
  else failure.permissionsWrite = { restored };
  return failure;
}

/** D013 (7): deletes `.kordrun-permissions-*.tmp` regular files older than 10 minutes in `dir` (errors ignored). */
export function cleanStaleTemporaries(dir, nowMs = Date.now()) {
  let names;
  try { names = readdirSync(dir); } catch { return; }
  for (const name of names) {
    if (!TEMPORARY.test(name)) continue;
    try {
      const path = join(dir, name);
      const stat = lstatSync(path);
      if (stat.isFile() && nowMs - stat.mtimeMs > STALE_TEMPORARY_MS) unlinkSync(path);
    } catch { /* ignored */ }
  }
}

/** Live bytes for the compare-before-rename check: a Buffer, null (absent) or 'irregular'. */
function liveBytes(path) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile() || stat.size > MAX_BYTES) return 'irregular';
  return readFileSync(path);
}
const sameBytes = (live, planned) => (planned === null ? live === null : Buffer.isBuffer(live) && live.equals(planned));
const changedError = () => new KordrunError('settings-changed', 'The Claude settings file changed while Kordrun was updating it; nothing changed. Preview again.', COMPONENT);

/** Replaces (or deletes, content null) the settings file only if its live bytes still equal `planned`. */
function replaceIfUnchanged(path, planned, content, { mode, beforeRename } = {}) {
  if (content === null) {
    beforeRename?.();
    if (!sameBytes(liveBytes(path), planned)) throw changedError();
    unlinkSync(path);
    return;
  }
  const temporary = writeTemporary(path, content, mode);
  try {
    beforeRename?.();
    if (!sameBytes(liveBytes(path), planned)) throw changedError();
    renameWithRetry(temporary, path);
  } catch (error) {
    try { unlinkSync(temporary); } catch { /* gone */ }
    throw error;
  }
}

const ABSENT_MANAGED = Object.freeze({ status: 'absent', rules_only: false, notes: [], sources: [], digest: null });

function checkManaged(managed) {
  if (managed?.status === 'unreadable') fail('managed-unreadable', 'A managed Claude settings source exists but could not be read or parsed; nothing changed. Ask the administrator, or check the managed settings yourself.');
  if (managed?.rules_only) fail('managed-rules-only', 'Managed settings set allowManagedPermissionRulesOnly, so Claude would ignore user-level permission rules; nothing changed.');
}

function prepare(path, { recordPath, profile, managed, operation }) {
  if (!set(recordPath)) throw new TypeError('A permissions record path is required.');
  if (operation === 'apply' && (!profile || !Array.isArray(profile.rules))) throw new TypeError('applyPermissions needs a profile.');
  const target = resolve(path);
  const key = targetKey(target);
  if (operation === 'apply') checkManaged(managed);
  const state = readTarget(target);
  const loaded = loadRecord(recordPath);
  const record = loaded?.record ?? null;
  if (record && record.target_key !== key) {
    fail('record-mismatch', 'The permissions record at this location belongs to another settings file; nothing changed. Run kordrun permissions status to see its target.');
  }
  const plan = operation === 'apply'
    ? planApply({ settings: state.settings, record, profile, raw: state.raw, target: record?.target ?? target, targetKey: key })
    : planRemove({ settings: state.settings, record, raw: state.raw });
  // D013 (1): a plan that re-renders the file refuses when a number would not survive the re-render.
  if (plan.changed && !plan.deleteFile && state.exists && !numbersPreserved(state.raw)) numberNotPreserved();
  const plan_hash = planHash(planInputs({ operation, targetKey: key, targetBytes: state.bytes, recordBytes: loaded?.bytes ?? null, profile, plan, managed: managed ?? ABSENT_MANAGED }));
  // M2: nothing to change in the settings and the final record already equals what would be written.
  const unchanged = !plan.changed && (record === null ? plan.nextRecord === null : record.pending === null && plan.nextRecord !== null && canonicalJson(record) === canonicalJson(plan.nextRecord));
  return { target, key, state, loaded, record, plan, plan_hash, unchanged };
}

function summary(prepared) {
  const { target, state, record, plan, plan_hash, unchanged } = prepared;
  return {
    operation: plan.operation, target, plan_hash, plan, unchanged, settings_exists: state.exists, reformat: plan.reformat,
    file_created: plan.file_created, file_deleted: plan.deleteFile, record_state: record ? 'present' : 'absent', pending: Boolean(record?.pending),
    record_profile_sha256: record?.profile_sha256 ?? null,
  };
}

/** Read-only plan of `operation` ('apply' or 'remove') for the CLI preview: { operation, target, plan_hash, plan, unchanged, ... }. */
export function previewPermissions(path, { recordPath, profile = null, managed = ABSENT_MANAGED, operation = 'apply' } = {}) {
  return summary(prepare(path, { recordPath, profile, managed, operation }));
}

function commit(prepared, { recordPath, expectedHash, hooks = {}, requireHash }) {
  const { target, state, loaded, record, plan, plan_hash, unchanged } = prepared;
  const done = (outcome, extra) => ({ ...summary(prepared), outcome, ...extra });
  if (unchanged) return done('unchanged', { changed: false, settings_changed: false, record });
  if (expectedHash === undefined || expectedHash === null || expectedHash === '') {
    if (requireHash) fail('plan-hash-required', 'kordrun permissions apply needs --plan-hash from kordrun permissions preview; nothing changed.', 'usage');
  } else if (expectedHash !== plan_hash) {
    fail('plan-stale', 'The settings file, the permissions record, the profile or the managed policy changed since the preview; nothing changed. Preview again.');
  }
  const outcome = plan.operation === 'apply' ? 'applied' : 'removed';
  const final = plan.nextRecord;
  // D013 (7): leftovers of a hard kill are cleaned before writing.
  cleanStaleTemporaries(dirname(target));
  cleanStaleTemporaries(dirname(recordPath));
  if (!plan.changed) {
    try { hooks.beforeFinalize?.(); finalizeRecord(recordPath, final); } catch (error) {
      throw new KordrunError({ reason: 'record-not-finalized', component: COMPONENT, message: 'The permissions record could not be written; the Claude settings file was not changed. Preview again.', cause: error });
    }
    return done(outcome, { changed: true, settings_changed: false, record: final });
  }
  const owned = final ?? { ...record, entries: [] };
  const pendingRecord = {
    ...owned,
    entries: [...owned.entries, ...plan.remove.filter(item => !owned.entries.some(entry => entry.list === item.list && entry.rule === item.rule)).map(item => ({ ...item, before: 'absent' }))],
    pending: { add: plan.add.map(pair), remove: plan.remove.map(pair) },
  };
  try {
    hooks.beforePending?.();
    writeRecordFile(recordPath, pendingRecord); // atomic: on failure the previous record is intact
  } catch (error) {
    throw writeFailure(error, true);
  }
  try {
    hooks.afterPending?.();
    const content = plan.deleteFile ? null : renderSettings(plan.nextSettings, state.exists ? { bom: state.bom, newline: state.newline } : {});
    replaceIfUnchanged(target, state.bytes, content, { mode: state.exists ? state.mode : undefined, beforeRename: hooks.beforeRename });
  } catch (error) {
    // D013 (4): any error after the pending record and before the rename restores the previous record (or deletes the
    // pending one); the settings file is unchanged. Only a hard kill leaves a pending record (M3 reconciliation).
    throw writeFailure(error, restoreRecord(recordPath, loaded?.bytes ?? null));
  }
  try { hooks.beforeFinalize?.(); finalizeRecord(recordPath, final); } catch (error) {
    throw new KordrunError({ reason: 'record-not-finalized', component: COMPONENT, message: 'The Claude settings file was updated, but the permissions record could not be finalized; preview and run the command again to finish it.', cause: error });
  }
  return done(outcome, { changed: true, settings_changed: true, record: final });
}

/**
 * Applies the profile to the settings file at `path`. Options: recordPath, profile, expectedHash (the preview's plan hash;
 * required unless the result is unchanged), managed (readManagedPolicy result), hooks { beforePending, afterPending,
 * beforeRename, beforeFinalize } (test seams). Returns { outcome: 'applied'|'unchanged', changed, settings_changed,
 * plan_hash, plan, record, target, ... }. Refusals: settings-dir-missing, settings-invalid, record-invalid, record-mismatch,
 * managed-unreadable, managed-rules-only, plan-hash-required (component usage), plan-stale, settings-changed,
 * record-not-finalized, and settings-invalid with `error.detail === 'number-not-preserved'` when a re-render would change a
 * number. The settings file is replaced only if its bytes still equal the planned-from bytes. Any error between the pending
 * record and the rename restores the previous record (D013 4); stale `.kordrun-permissions-*.tmp` files older than 10
 * minutes are removed from the settings and record folders before writing (D013 7), and an empty records folder is removed
 * after the last record (D013 3).
 */
export function applyPermissions(path, { recordPath, profile, expectedHash, managed = ABSENT_MANAGED, hooks = {} } = {}) {
  return commit(prepare(path, { recordPath, profile, managed, operation: 'apply' }), { recordPath, expectedHash, hooks, requireHash: true });
}

/** Removes Kordrun's owned rules (see planRemove). expectedHash is optional (from preview --remove). Returns as applyPermissions with outcome 'removed'|'unchanged'. */
export function removePermissions(path, { recordPath, expectedHash, hooks = {} } = {}) {
  return commit(prepare(path, { recordPath, profile: null, managed: null, operation: 'remove' }), { recordPath, expectedHash, hooks, requireHash: false });
}

// --------------------------------------------------------------------------------------------------
// Managed policy (read only)
// --------------------------------------------------------------------------------------------------
// One line, single quotes only (no quoting problems on the command line). Prints the marker, then per hive `absent`,
// `error` or `value:<base64 of the UTF-8 Settings value>` (M8: no code-page parsing).
export const REGISTRY_SCRIPT = "$ErrorActionPreference='Stop'; Write-Output '" + REGISTRY_MARKER + "'; foreach ($h in @('HKLM','HKCU')) { $p = $h + ':\\SOFTWARE\\Policies\\ClaudeCode'; try { if (-not (Test-Path -LiteralPath $p)) { Write-Output ($h + ':absent'); continue }; $v = (Get-Item -LiteralPath $p).GetValue('Settings'); if ($null -eq $v) { Write-Output ($h + ':absent'); continue }; if ($v -is [array]) { $v = $v -join [string][char]10 }; Write-Output ($h + ':value:' + [Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$v))) } catch { Write-Output ($h + ':error') } }";

// D013 (2): managed sources use plain JSON.parse semantics (duplicate keys allowed, the last wins); only text JSON.parse
// rejects, or a non-object root, is unreadable. User settings keep the strict parser.
function parseManagedBytes(bytes) {
  if (bytes.length > MAX_BYTES) return null;
  let value;
  try { value = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, '')); } catch { return null; }
  return isPlainObject(value) ? value : null;
}

function readManagedFile(path, name, sources) {
  let stat;
  try { stat = statSync(path); } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return;
    sources.push({ name, status: 'unreadable', sha256: null });
    return;
  }
  if (!stat.isFile() || stat.size > MAX_BYTES) { sources.push({ name, status: 'unreadable', sha256: null }); return; }
  let bytes;
  try { bytes = readFileSync(path); } catch { sources.push({ name, status: 'unreadable', sha256: null }); return; }
  const settings = parseManagedBytes(bytes);
  sources.push(settings ? { name, status: 'present', sha256: sha256(bytes), settings } : { name, status: 'unreadable', sha256: sha256(bytes) });
}

function readRegistry(exec, env, sources) {
  const systemRoot = set(env?.SystemRoot) ? env.SystemRoot : set(env?.SYSTEMROOT) ? env.SYSTEMROOT : 'C:\\Windows';
  const powershell = win32.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  let output;
  try {
    output = exec(powershell, ['-NoProfile', '-NonInteractive', '-Command', REGISTRY_SCRIPT], { encoding: 'utf8', windowsHide: true, timeout: 30000, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch {
    sources.push({ name: 'registry', status: 'unreadable', sha256: null });
    return;
  }
  const text = Buffer.isBuffer(output) ? output.toString('utf8') : String(output ?? '');
  const lines = text.split(/\r?\n/).map(line => line.trim()).filter(Boolean);
  if (lines[0] !== REGISTRY_MARKER) { sources.push({ name: 'registry', status: 'unreadable', sha256: null }); return; }
  for (const hive of ['HKLM', 'HKCU']) {
    const found = lines.filter(line => line.startsWith(hive + ':'));
    const rest = found.length === 1 ? found[0].slice(hive.length + 1) : null;
    if (rest === 'absent') continue;
    if (rest === null || !rest.startsWith('value:') || !/^[A-Za-z0-9+/]*={0,2}$/.test(rest.slice(6))) { sources.push({ name: hive, status: 'unreadable', sha256: null }); continue; }
    const bytes = Buffer.from(rest.slice(6), 'base64');
    const settings = parseManagedBytes(bytes);
    sources.push(settings ? { name: hive, status: 'present', sha256: sha256(bytes), settings } : { name: hive, status: 'unreadable', sha256: sha256(bytes) });
  }
}

const dropInName = name => (/^[A-Za-z0-9._-]{1,100}$/.test(name) ? 'managed-settings.d/' + name : 'managed-settings.d/<entry>');

/**
 * Reads the managed policy (read only; D001 section 1, plan 003 M8). Files: <root>/managed-settings.json, then
 * <root>/managed-settings.d/*.json in code-point order (hidden and non-.json entries ignored); root = managedRoot or the
 * platform folder. Windows registry (platform win32 and an `exec`): HKLM and HKCU SOFTWARE\Policies\ClaudeCode value
 * Settings through PowerShell (base64 UTF-8). Conservative union of every readable source for rules_only and notes.
 * Server-managed settings and launch flags are invisible. Returns { status: 'absent'|'present'|'unreadable', rules_only,
 * notes: [string], sources: [{ name, status }], digest }. Notes name tools and modes only, never managed values; with
 * `profile`, tool notes are limited to the profile's bare allow rules.
 */
export function readManagedPolicy({ platform = process.platform, managedRoot, exec, env = process.env, profile = null } = {}) {
  const sources = [];
  const notes = [];
  const root = set(managedRoot) ? managedRoot : MANAGED_ROOTS[platform] ?? null;
  if (root && isAbsolute(root)) {
    readManagedFile(join(root, 'managed-settings.json'), 'managed-settings.json', sources);
    const dropIns = join(root, 'managed-settings.d');
    let stat = null;
    try { stat = statSync(dropIns); } catch (error) { if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') sources.push({ name: 'managed-settings.d', status: 'unreadable', sha256: null }); }
    if (stat && !stat.isDirectory()) sources.push({ name: 'managed-settings.d', status: 'unreadable', sha256: null });
    else if (stat) {
      let names = null;
      try { names = readdirSync(dropIns); } catch { sources.push({ name: 'managed-settings.d', status: 'unreadable', sha256: null }); }
      for (const name of (names ?? []).filter(item => !item.startsWith('.') && item.toLowerCase().endsWith('.json')).sort()) {
        const path = join(dropIns, name);
        let entry = null;
        try { entry = statSync(path); } catch { /* vanished or unreadable: reported by the read below */ }
        if (entry && entry.isDirectory()) continue;
        readManagedFile(path, dropInName(name), sources);
      }
    }
  }
  if (platform === 'win32') {
    if (typeof exec === 'function') readRegistry(exec, env, sources);
    else notes.push('The Windows registry policy was not checked.');
  }
  const readable = sources.filter(source => source.status === 'present');
  const status = sources.some(source => source.status === 'unreadable') ? 'unreadable' : readable.length ? 'present' : 'absent';
  const allowTools = profile ? new Set(profile.rules.filter(item => item.list === 'allow' && TOOL_NAME.test(item.rule)).map(item => item.rule)) : null;
  let rulesOnly = false;
  for (const source of readable) {
    const settings = source.settings;
    const permissions = isPlainObject(settings.permissions) ? settings.permissions : {};
    if (settings.allowManagedPermissionRulesOnly === true || permissions.allowManagedPermissionRulesOnly === true) rulesOnly = true;
    for (const list of ['deny', 'ask']) {
      for (const item of Array.isArray(permissions[list]) ? permissions[list] : []) {
        if (typeof item !== 'string') continue;
        const tool = item.endsWith('(*)') ? item.slice(0, -3) : item;
        if (!TOOL_NAME.test(tool) || (allowTools && !allowTools.has(tool))) continue;
        notes.push('A managed ' + list + ' rule on the whole ' + tool + ' tool overrides the profile allow ' + tool + '.');
      }
    }
    if (RISKY_MODES.includes(permissions.defaultMode)) notes.push('Managed settings set defaultMode ' + permissions.defaultMode + '.');
  }
  if (readable.some(source => source.name === 'HKCU') && readable.some(source => source.name !== 'HKCU')) {
    notes.push('The HKCU policy is counted although an admin source exists (conservative union; Claude uses HKCU only without an admin source).');
  }
  const digest = sha256(canonicalJson(sources.map(source => [source.name, source.status, source.sha256 ?? null])));
  return { status, rules_only: rulesOnly, notes: [...new Set(notes)], sources: sources.map(({ name, status: state }) => ({ name, status: state })), digest };
}

/** Notes about the target settings (names only): a risky user-level defaultMode. */
export function settingsNotes(settings) {
  const mode = isPlainObject(settings?.permissions) ? settings.permissions.defaultMode : undefined;
  return RISKY_MODES.includes(mode) ? ['The Claude settings file sets defaultMode ' + mode + '.'] : [];
}
