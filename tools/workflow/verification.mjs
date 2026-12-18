// Configuration-aware verification consumer: context, selection with rendering, and evidence checks.
// Nothing here executes a configured command. Rendered lines are printed for the check runner's own
// permission-checked shell tool and never enter selections, templates or evidence. Results in evidence are
// runner-reported; this module checks their consistency, not that the commands ran.
// Version 2 configurations add a route per content snapshot (verification-route.mjs): commands run, are covered by
// another selected command, or reuse an earlier passing run; and a device section (device-scope.mjs). Version 1
// evidence is checked exactly as before. Recorded argv, extra arguments and tool versions do not prove what ran.
// Version 3 evidence is version 2 plus an `execution` section written by `verify run` (verify-run.mjs, which executes
// through process-runner.mjs); this module only checks it (captured output hashes, alignment, timing, leaks) and still
// starts no process. planVerification is the selection/route/render planner shared by verify select and verify run.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, realpathSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { resolveCommandArgv } from './config-loader.mjs';
import { SHELLS, renderCommand } from './command-render.mjs';
import { ROUTE_ACTIONS, classifyDelta, computeRoute, executionContext } from './verification-route.mjs';
import { checkDevice, deviceShapeDiagnostics } from './device-scope.mjs';

const EVIDENCE_KIND = 'kordrun-verification';
const NOT_RECORDED = 'configuration not recorded';
const CHANGED_NOTE = 'configuration changed since the last resolution';
const MAX_REUSE_DEPTH = 10;
const MAX_INPUT = 1024 * 1024;
const MAX_MANIFEST = 16 * 1024 * 1024;
const OUTCOMES = ['passed', 'failed', 'not-run'];
const MANUAL_STATUSES = ['pending', 'satisfied', 'not-applicable'];
const GUIDANCE = 'No configuration applies to this task: follow the project instructions and the unconfigured test-skill path; nothing is required by this helper.';
const TOOL_NAME = /^[a-z][a-z0-9._-]{0,63}$/;
const MAX_TOOLS = 50;
// verify check explanations: one fixed English sentence per route reason code.
const REASON_TEXT = {
  'no-prior': 'No earlier passing run of this command applies, so it runs.',
  'prior-not-passed': 'The earlier run of this command did not pass, so it runs again.',
  'content-affecting': 'Files outside the declared neutral paths changed since the earlier run, so it runs again.',
  'instruction-changed': 'An instruction, tool settings, configuration or manual acceptance file changed since the earlier run, so it runs again.',
  'mode-or-link-changed': 'A file mode, file type or link target changed since the earlier run, so it runs again.',
  'reads-neutral-paths': 'This command reads neutral paths and files changed since the earlier run, so it runs again.',
  'argv-changed': 'The command line, working directory or extra arguments differ from the earlier run, so it runs again.',
  'platform-changed': 'The platform differs from the earlier run, so it runs again.',
  'shell-changed': 'The shell differs from the earlier run, so it runs again.',
  'config-sources-changed': 'The project configuration or shared defaults differ from the earlier run, so it runs again.',
  'tools-changed': 'The runner-reported tool versions differ from the earlier run, so it runs again.',
  'tools-unrecorded': 'Tool versions were not recorded for this run or the earlier run, so automatic reuse is not possible and it runs.',
  'coverage-blocked-extra-args': 'A selected command covers this one, but extra arguments prevent coverage.',
  'covered-by-run': 'Another selected command that runs in this route covers this command.',
  'covered-by-reused': 'Another selected command whose earlier passing run is reused covers this command.',
  'unchanged-snapshot': 'The content is unchanged since the passing run, so its result is reused.',
  'neutral-delta': 'Only declared neutral paths changed since the passing run, so its result is reused.',
  'reviewed-reuse': 'A recorded reviewer accepted reusing the earlier passing run.',
};

const sha256 = value => createHash('sha256').update(value).digest('hex');
/**
 * Text of a JSON/text input. Windows PowerShell 5.1 writes UTF-16LE (`>`) or UTF-8 with a BOM (Set-Content, Out-File):
 * UTF-16LE/BE are decoded by their byte-order mark and a UTF-8 BOM is stripped. Anything else must be valid UTF-8.
 */
export function decodeText(buffer) {
  const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer);
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(2));
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(2));
  const start = bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf ? 3 : 0;
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes.subarray(start));
}
/**
 * sha256-utf8-lf-v1 as the task recorder computes it (UTF-8 text, CRLF to LF, a UTF-8 BOM kept). A UTF-16 file, which
 * the recorder cannot hash, is hashed over its decoded text encoded as UTF-8.
 */
export function evidenceSha256(input) {
  if (typeof input === 'string') return sha256(input.replaceAll('\r\n', '\n'));
  const bytes = Buffer.from(input);
  const utf16 = (bytes[0] === 0xff && bytes[1] === 0xfe) || (bytes[0] === 0xfe && bytes[1] === 0xff);
  const text = utf16 ? decodeText(bytes) : new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  return sha256(text.replaceAll('\r\n', '\n'));
}
/** A stable error code for diagnostics; messages that could carry absolute paths are never echoed. */
function errorCode(error) {
  if (error instanceof SyntaxError) return 'invalid-json';
  if (error?.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' || error instanceof TypeError && /encod|decod/i.test(String(error.message))) return 'invalid-encoding';
  if (typeof error?.code === 'string' && /^E[A-Z]+$/.test(error.code)) return error.code;
  const message = String(error?.message ?? '');
  if (/not found/i.test(message)) return 'ENOENT';
  if (/regular file|link/i.test(message)) return 'not-regular-file';
  if (/too large|bounded/i.test(message)) return 'too-large';
  if (/manifest|fingerprint/i.test(message)) return 'invalid-manifest';
  return 'unreadable';
}
/** The selection hash: the referenced resolution's effective argv plus the decided extra arguments. */
export const argvSha256 = (argv, extra = []) => sha256(JSON.stringify([...argv, ...extra]));
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmpty = (value, limit = 4000) => typeof value === 'string' && value.trim() !== '' && value.length <= limit && !value.includes('\0');
const optionalText = (value, limit = 4000) => value === null || nonEmpty(value, limit);
const hex64 = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const pointerPart = part => String(part).replaceAll('~', '~0').replaceAll('/', '~1');
const pointer = (...parts) => parts.map(part => '/' + pointerPart(part)).join('');
const taskRelative = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.startsWith('/') &&
  !/[\\:\u0000-\u001f\u007f]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');

function diagnosticsResult(diagnostics) {
  return { output: { kind: 'kordrun-diagnostics', diagnostics }, exitCode: 2 };
}
function precondition(code, message, details = {}) {
  return { output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 };
}
function changedUnresolved(configuration) {
  return precondition('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + configuration.taskPath + ' first',
    { changed_sources: [...(configuration.changed_sources ?? [])] });
}
function sourceOf(resolution, layer) { return (resolution?.sources ?? []).find(item => item.layer === layer) ?? null; }

/** The configuration reference written into evidence. `platform` is the platform the commands were rendered for. */
export function configurationReference(entry, platform) {
  const project = sourceOf(entry.resolution, 'project'), shared = sourceOf(entry.resolution, 'shared');
  return { record_sequence: entry.sequence, resolution_path: entry.resolution_path, resolution_sha256: entry.evidence_sha256,
    project_sha256: project?.sha256 ?? null, shared_label: shared?.label ?? null, shared_sha256: shared?.sha256 ?? null, platform };
}

// ---------------------------------------------------------------------------------------------------------
// Decisions

/**
 * Validate applicability decisions against a resolution's effective settings. Returns { diagnostics, decisions }
 * where decisions is the normalized form (every list present) or null when the input is not an object.
 */
export function validateDecisions(input, effective, base = '') {
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: base + at, message });
  if (!isObject(input)) {
    add('decisions.type', '', 'the decisions must be a JSON object');
    return { diagnostics, decisions: null };
  }
  // A version 2 configuration accepts decisions versions 1 and 2 and normalizes them to version 2 (reuse_reviews added).
  const v2 = v2Config(effective);
  const fields = ['schema_version', 'rules', 'manual_acceptance', 'docs', 'additional_commands', 'extra_args', ...(v2 ? ['reuse_reviews'] : [])];
  for (const key of Object.keys(input)) if (!fields.includes(key)) add('decisions.unknown-field', pointer(key), 'unknown field ' + JSON.stringify(key));
  if (v2) {
    if (input.schema_version !== 1 && input.schema_version !== 2) add('decisions.schema-version', '/schema_version', 'schema_version must be 1 or 2');
    else if (input.schema_version === 1 && Object.hasOwn(input, 'reuse_reviews')) add('decisions.unknown-field', '/reuse_reviews', 'reuse_reviews needs decisions schema_version 2');
  } else if (input.schema_version !== 1) add('decisions.schema-version', '/schema_version', 'schema_version must be 1');
  const commands = effective?.resolved_commands ?? {};
  const docs = effective?.docs ?? [];
  const decided = (field, key, known, refused = new Set(), refusedMessage = '') => {
    const value = input[field] ?? [];
    const out = [];
    if (!Array.isArray(value)) { add('decisions.type', pointer(field), field + ' must be an array'); return out; }
    const seen = new Set();
    value.forEach((entry, index) => {
      const at = pointer(field, index);
      if (!isObject(entry) || Object.keys(entry).length !== 3 || ![key, 'applies', 'reason'].every(name => Object.hasOwn(entry, name))) {
        add('decisions.entry-shape', at, 'each entry must be exactly {' + key + ', applies, reason}');
        return;
      }
      const id = entry[key];
      if (typeof id !== 'string') { add('decisions.entry-shape', at + '/' + key, key + ' must be a string'); return; }
      if (refused.has(id)) add('decisions.' + field + '-always', at + '/' + key, refusedMessage);
      else if (!known.includes(id)) add('decisions.unknown-id', at + '/' + key, 'unknown ' + field + ' entry ' + JSON.stringify(id));
      else if (seen.has(id)) add('decisions.duplicate', at + '/' + key, JSON.stringify(id) + ' is decided more than once');
      seen.add(id);
      if (typeof entry.applies !== 'boolean') add('decisions.applies', at + '/applies', 'applies must be true or false');
      if (!nonEmpty(entry.reason, 2000)) add('decisions.reason', at + '/reason', 'reason must be a non-empty string');
      out.push({ [key]: id, applies: entry.applies, reason: entry.reason });
    });
    for (const id of known) if (!seen.has(id)) add('decisions.missing', pointer(field), JSON.stringify(id) + ' is not decided');
    return out;
  };
  const rules = decided('rules', 'id', (effective?.verification?.rules ?? []).map(rule => rule.id));
  const manual = decided('manual_acceptance', 'id', (effective?.manual_acceptance ?? []).map(item => item.id));
  const docDecisions = decided('docs', 'path', docs.filter(doc => doc.when !== 'always').map(doc => doc.path),
    new Set(docs.filter(doc => doc.when === 'always').map(doc => doc.path)), 'documentation with when "always" applies automatically and is not decided');
  const additional = input.additional_commands ?? [];
  const additionalOut = [];
  if (!Array.isArray(additional)) add('decisions.type', '/additional_commands', 'additional_commands must be an array of command IDs');
  else {
    additional.forEach((id, index) => {
      const at = pointer('additional_commands', index);
      if (typeof id !== 'string' || !Object.hasOwn(commands, id)) add('decisions.unknown-command', at, 'unknown command ID ' + JSON.stringify(id));
      else if (additionalOut.includes(id)) add('decisions.duplicate', at, JSON.stringify(id) + ' is listed more than once');
      else additionalOut.push(id);
    });
  }
  const extra = input.extra_args ?? {};
  const extraOut = {};
  if (!isObject(extra)) add('decisions.type', '/extra_args', 'extra_args must be an object {commandId: [string]}');
  else {
    for (const [id, list] of Object.entries(extra)) {
      const at = pointer('extra_args', id);
      if (!Object.hasOwn(commands, id)) { add('decisions.unknown-command', at, 'unknown command ID ' + JSON.stringify(id)); continue; }
      if (!Array.isArray(list) || list.some(item => typeof item !== 'string')) { add('decisions.extra-args-type', at, 'extra arguments must be an array of strings'); continue; }
      if (list.length && !commands[id].extra_args) add('arg.extra-not-allowed', at, 'extra arguments are not allowed for this command (extra_args is false)');
      extraOut[id] = [...list];
    }
  }
  if (!v2) return { diagnostics, decisions: { schema_version: 1, rules, manual_acceptance: manual, docs: docDecisions, additional_commands: additionalOut, extra_args: extraOut } };
  const reviews = input.reuse_reviews ?? [];
  const reviewsOut = [];
  if (!Array.isArray(reviews)) add('decisions.type', '/reuse_reviews', 'reuse_reviews must be an array of {command_id, reviewer, rationale}');
  else {
    reviews.forEach((review, index) => {
      const at = pointer('reuse_reviews', index);
      if (!isObject(review) || Object.keys(review).length !== 3 || !['command_id', 'reviewer', 'rationale'].every(name => Object.hasOwn(review, name))) {
        add('decisions.entry-shape', at, 'each entry must be exactly {command_id, reviewer, rationale}');
        return;
      }
      if (typeof review.command_id !== 'string' || !Object.hasOwn(commands, review.command_id)) add('decisions.unknown-command', at + '/command_id', 'unknown command ID ' + JSON.stringify(review.command_id));
      else if (reviewsOut.some(item => item.command_id === review.command_id)) add('decisions.duplicate', at + '/command_id', JSON.stringify(review.command_id) + ' is reviewed more than once');
      if (!nonEmpty(review.reviewer, 200)) add('decisions.reviewer', at + '/reviewer', 'reviewer must be a non-empty string of at most 200 characters');
      if (!nonEmpty(review.rationale, 2000)) add('decisions.reason', at + '/rationale', 'rationale must be a non-empty string');
      reviewsOut.push({ command_id: review.command_id, reviewer: review.reviewer, rationale: review.rationale });
    });
  }
  return { diagnostics, decisions: { schema_version: 2, rules, manual_acceptance: manual, docs: docDecisions, additional_commands: additionalOut, extra_args: extraOut, reuse_reviews: reviewsOut } };
}

/**
 * Selection from normalized decisions: rule order (commands in rule order), then task.extra_verification, then
 * additional_commands; a repeated command keeps its first position. Applicable rules without commands are review-only.
 */
export function computeSelection(decisions, effective, base = '') {
  const diagnostics = [];
  const resolved = effective?.resolved_commands ?? {};
  const applies = new Map(decisions.rules.map(rule => [rule.id, rule.applies]));
  const entries = new Map();
  const touch = id => {
    if (!entries.has(id)) entries.set(id, { command_id: id, from_rules: [], extra_verification: false, additional: false });
    return entries.get(id);
  };
  const reviewOnly = [];
  for (const rule of effective?.verification?.rules ?? []) {
    if (applies.get(rule.id) !== true) continue;
    if (!rule.commands?.length) { reviewOnly.push(rule.id); continue; }
    for (const id of rule.commands) touch(id).from_rules.push(rule.id);
  }
  for (const id of effective?.task?.extra_verification ?? []) touch(id).extra_verification = true;
  for (const id of decisions.additional_commands) touch(id).additional = true;
  const commands = [];
  const groups = {};
  for (const entry of entries.values()) {
    const command = resolved[entry.command_id];
    if (!command) { diagnostics.push({ code: 'selection.unknown-command', pointer: base, message: 'command ' + JSON.stringify(entry.command_id) + ' is not in the resolution' }); continue; }
    const group = command.exclusive_group ?? null;
    commands.push({ ...entry, exclusive_group: group, cwd: command.cwd, argv_sha256: argvSha256(command.argv, decisions.extra_args[entry.command_id] ?? []) });
    if (group !== null) (groups[group] ??= []).push(entry.command_id);
  }
  for (const id of Object.keys(decisions.extra_args)) {
    if (!entries.has(id)) diagnostics.push({ code: 'decisions.extra-args-unselected', pointer: base + pointer('extra_args', id), message: 'extra arguments name a command that is not selected' });
  }
  return { diagnostics, selection: { runner: 'single-sequential', commands, review_only: reviewOnly, exclusive_groups: groups } };
}

// ---------------------------------------------------------------------------------------------------------
// Leak scan: no repository root, home or temporary directory in any form; no drive-absolute or UNC path.

function leakNeedles(root) {
  const bases = new Set();
  for (const base of [root, homedir(), tmpdir()]) {
    if (typeof base !== 'string' || !base) continue;
    bases.add(base);
    try { bases.add(realpathSync(base)); bases.add(realpathSync.native(base)); } catch { /* keep the given form */ }
  }
  const needles = [];
  for (const base of bases) {
    const trimmed = base.replace(/[\\/]+$/, '');
    const windows = /^[A-Za-z]:[\\/]/.test(base) || /^[\\/]{2}[^\\/]/.test(base);
    if (trimmed.length < 3) continue;
    if (!windows) {
      // POSIX bases: native, single-backslash and doubled-backslash spellings, case-sensitive.
      const back = trimmed.replaceAll('/', '\\');
      for (const form of new Set([trimmed, back, back.replaceAll('\\', '\\\\')])) needles.push({ text: form, insensitive: false });
      continue;
    }
    const slash = trimmed.replaceAll('\\', '/'), back = trimmed.replaceAll('/', '\\');
    const forms = new Set([trimmed, slash, back, back.replaceAll('\\', '\\\\')]);
    const drive = /^([A-Za-z]):/.exec(trimmed);
    if (drive) forms.add('/' + drive[1] + slash.slice(2));
    for (const form of forms) needles.push({ text: form.toLowerCase(), insensitive: true });
  }
  return needles;
}
const DRIVE_ABSOLUTE = /(^|[^A-Za-z0-9])[A-Za-z]:[\\/]/;
const UNC = /(^|[\s'"`(=,;])\\\\[^\\\s]/;
// Characters that continue a path segment. A needle matches only when it is not preceded by a path character or a
// separator and is followed by a separator, the end of the text or a non-path character ("/tmp" never matches
// "src/tmp/x" or "tests/tmpl").
const PATH_CHAR = /[\p{L}\p{N}._~+@$-]/u;
function boundaryMatch(text, needle) {
  for (let index = text.indexOf(needle); index !== -1; index = text.indexOf(needle, index + 1)) {
    const before = index === 0 ? '' : text[index - 1];
    const after = text[index + needle.length] ?? '';
    if (before && (PATH_CHAR.test(before) || before ==='\\')) continue;
    if (after && PATH_CHAR.test(after)) continue;
    return true;
  }
  return false;
}

/** Pointers of strings (keys or values) that contain absolute or machine-local paths. Values are never echoed. */
export function leakPointers(value, root) {
  const needles = leakNeedles(root);
  const found = [];
  const leaks = text => DRIVE_ABSOLUTE.test(text) || UNC.test(text) ||
    needles.some(needle => boundaryMatch(needle.insensitive ? text.toLowerCase() : text, needle.text));
  const walk = (node, at) => {
    if (typeof node === 'string') { if (leaks(node)) found.push(at); return; }
    if (Array.isArray(node)) { node.forEach((item, index) => walk(item, at + '/' + index)); return; }
    if (isObject(node)) {
      for (const [key, item] of Object.entries(node)) {
        if (leaks(key)) found.push(at + '/' + pointerPart(key));
        walk(item, at + '/' + pointerPart(key));
      }
    }
  };
  walk(value, '');
  return found;
}
const leakDiagnostics = (value, root, label) => leakPointers(value, root).map(at =>
  ({ code: label + '.absolute-path', pointer: at, message: 'contains an absolute path, the repository root, or the home or temporary directory; record repository- or task-relative text only' }));

// ---------------------------------------------------------------------------------------------------------
// Evidence shape

function exact(value, fields) { return isObject(value) && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field)); }

const TOP_V2 = ['schema_version', 'kind', 'task_id', 'project_id', 'configuration', 'content', 'shell', 'shell_detail', 'decisions', 'selection',
  'prior', 'execution_context', 'route', 'results', 'reused_results', 'review_only_results', 'manual', 'additional_checks', 'device'];
/** Version 3 (written by verify run): version 2 plus the execution section. */
const TOP_V3 = [...TOP_V2, 'execution'];
export const EXECUTION_RUNNER = 'kordrun-verify-run';
const EXECUTION_FIELDS = ['runner', 'shell_executable', 'started_at', 'finished_at', 'resumed', 'run_dir', 'commands'];
const EXECUTION_COMMAND_FIELDS = ['command_id', 'sequence', 'started_at', 'finished_at', 'duration_ms', 'exit_status', 'timed_out', 'stdout', 'stderr'];
const STREAM_FIELDS = ['path', 'sha256', 'raw_sha256', 'bytes', 'truncated', 'withheld'];
const MAX_OUTPUT_FILE = 1024 * 1024;
const RUN_DIR = /^evidence\/[0-9]{3,6}-run$/;
const isoTime = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value) && Number.isFinite(Date.parse(value));
/** Evidence versions 2 and 3 share every rule except the execution section. */
/** Configuration versions with the version 2 verification features (version 3 adds only `audit`). */
export const v2Config = effective => effective?.schema_version === 2 || effective?.schema_version === 3;
export const isV2Family = evidence => isObject(evidence) && (evidence.schema_version === 2 || evidence.schema_version === 3);

/** Shape of verification evidence version 1 (unchanged), version 2 (route, reuse per command, execution context, device) or 3 (2 + execution). */
export function evidenceShapeDiagnostics(evidence) {
  // Version 3 is recognized by its execution section; anything else falls through to the version 1 rules (schema-version).
  if (isObject(evidence) && (evidence.schema_version === 2 || (evidence.schema_version === 3 && Object.hasOwn(evidence, 'execution')))) return evidenceShapeV2(evidence);
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: at, message });
  const top = ['schema_version', 'kind', 'task_id', 'project_id', 'configuration', 'content', 'shell', 'shell_detail', 'decisions', 'selection',
    'results', 'review_only_results', 'manual', 'additional_checks', 'reuse'];
  if (!exact(evidence, top)) {
    add('evidence.shape', '', 'evidence must have exactly the fields ' + top.join(', '));
    return diagnostics;
  }
  if (evidence.schema_version !== 1) add('evidence.schema-version', '/schema_version', 'schema_version must be 1');
  commonShape(evidence, add);
  const reuse = evidence.reuse;
  if (reuse !== null) {
    const delta = reuse?.content_delta;
    const paths = value => Array.isArray(value) && value.every(item => typeof item === 'string');
    if (!exact(reuse, ['from', 'rationale', 'reviewer', 'content_delta']) || !taskRelative(reuse.from) ||
        !exact(delta, ['added', 'removed', 'changed']) || !paths(delta.added) || !paths(delta.removed) || !paths(delta.changed)) {
      add('evidence.reuse', '/reuse', 'reuse must be null or {from, rationale, reviewer, content_delta: {added, removed, changed}}');
    } else {
      if (!nonEmpty(reuse.rationale)) add('evidence.reuse', '/reuse/rationale', 'reuse needs a non-empty rationale');
      if (!nonEmpty(reuse.reviewer, 200)) add('evidence.reuse', '/reuse/reviewer', 'reuse needs a non-empty reviewer');
    }
  }
  return diagnostics;
}

/** Runner-reported tool versions: null or {name: version} with at most 50 entries. */
function toolsDiagnostics(tools, at, add, code) {
  if (tools === null) return;
  if (!isObject(tools) || Object.keys(tools).length > MAX_TOOLS ||
      Object.entries(tools).some(([name, version]) => !TOOL_NAME.test(name) || !nonEmpty(version, 200))) {
    add(code, at, 'tools must be null or an object of at most ' + MAX_TOOLS + ' entries {name: version}; names match ' + TOOL_NAME.source + ', versions are text of at most 200 characters');
  }
}

function evidenceShapeV2(evidence) {
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: at, message });
  const v3 = evidence.schema_version === 3;
  const top = v3 ? TOP_V3 : TOP_V2;
  if (!exact(evidence, top)) {
    add('evidence.shape', '', 'version ' + evidence.schema_version + ' evidence must have exactly the fields ' + top.join(', '));
    return diagnostics;
  }
  commonShape(evidence, add);
  if (v3) executionShape(evidence.execution, add);
  if (isObject(evidence.decisions) && evidence.decisions.schema_version !== 2) add('evidence.decisions', '/decisions/schema_version', 'version 2 evidence records decisions version 2, as printed by verify select');
  const prior = evidence.prior;
  if (prior !== null && (!exact(prior, ['path', 'sha256']) || !taskRelative(prior.path) || !/^evidence\/.+\.json$/.test(prior.path) || !hex64(prior.sha256))) {
    add('evidence.prior', '/prior', 'prior must be null or {path, sha256} naming task-relative evidence/*.json');
  }
  const context = evidence.execution_context;
  if (!exact(context, ['platform', 'shell', 'project_sha256', 'shared_sha256', 'tools', 'tools_source']) || !['windows', 'linux'].includes(context.platform) ||
      !SHELLS.includes(context.shell) || !hex64(context.project_sha256) || !hex64(context.shared_sha256) ||
      context.tools_source !== (context.tools === null ? null : 'runner-reported')) {
    add('evidence.execution-context', '/execution_context', 'execution_context must be {platform, shell, project_sha256, shared_sha256, tools, tools_source} as printed by verify select');
  } else toolsDiagnostics(context.tools, '/execution_context/tools', add, 'evidence.execution-context');
  const strings = value => Array.isArray(value) && value.every(item => typeof item === 'string');
  if (!Array.isArray(evidence.route)) add('evidence.route', '/route', 'route must be an array');
  else {
    evidence.route.forEach((item, index) => {
      const at = pointer('route', index);
      if (!exact(item, ['command_id', 'action', 'reason_codes', 'covered_by', 'covering_action', 'satisfies_rules', 'reuse']) || typeof item.command_id !== 'string' ||
          !ROUTE_ACTIONS.includes(item.action) || !strings(item.reason_codes) || item.reason_codes.length === 0 || (item.covered_by !== null && typeof item.covered_by !== 'string') ||
          ![null, 'run', 'reused'].includes(item.covering_action) || !strings(item.satisfies_rules)) {
        add('evidence.route', at, 'each route entry must be {command_id, action, reason_codes, covered_by, covering_action, satisfies_rules, reuse} as printed by verify select');
        return;
      }
      const reuse = item.reuse;
      if (reuse !== null && (!exact(reuse, ['basis', 'ran_in', 'ran_in_sha256', 'ran_in_manifest_path', 'delta', 'reviewer', 'rationale']) || !['automatic', 'reviewed'].includes(reuse.basis) ||
          !taskRelative(reuse.ran_in) || !hex64(reuse.ran_in_sha256) || !taskRelative(reuse.ran_in_manifest_path) || !exact(reuse.delta, ['neutral', 'affecting']) ||
          !strings(reuse.delta.neutral) || !strings(reuse.delta.affecting) || !optionalText(reuse.reviewer, 200) || !optionalText(reuse.rationale, 2000))) {
        add('evidence.route', at + '/reuse', 'reuse must be null or {basis, ran_in, ran_in_sha256, ran_in_manifest_path, delta: {neutral, affecting}, reviewer, rationale}');
      }
    });
  }
  if (!Array.isArray(evidence.reused_results)) add('evidence.reused-results', '/reused_results', 'reused_results must be an array');
  else {
    evidence.reused_results.forEach((item, index) => {
      if (!exact(item, ['command_id', 'ran_in', 'result']) || typeof item.command_id !== 'string' || !taskRelative(item.ran_in) || !isObject(item.result)) {
        add('evidence.reused-results', pointer('reused_results', index), 'each entry must be exactly {command_id, ran_in, result}');
      }
    });
  }
  diagnostics.push(...deviceShapeDiagnostics(evidence.device));
  return diagnostics;
}

/** Version 3 execution section: runner identity, times, the run directory and one entry per executed command. */
function executionShape(execution, add) {
  if (!exact(execution, EXECUTION_FIELDS) || execution.runner !== EXECUTION_RUNNER || !optionalText(execution.shell_executable, 200) ||
      !isoTime(execution.started_at) || !isoTime(execution.finished_at) || typeof execution.resumed !== 'boolean' ||
      typeof execution.run_dir !== 'string' || !RUN_DIR.test(execution.run_dir) || !Array.isArray(execution.commands)) {
    add('evidence.execution', '/execution', 'execution must be {runner: "' + EXECUTION_RUNNER + '", shell_executable, started_at, finished_at, resumed, run_dir: "evidence/NNN-run", commands} as written by verify run');
    return;
  }
  execution.commands.forEach((item, index) => {
    const at = pointer('execution', 'commands', index);
    const stream = value => exact(value, STREAM_FIELDS) && taskRelative(value.path) && value.path.startsWith(execution.run_dir + '/') &&
      hex64(value.sha256) && hex64(value.raw_sha256) && Number.isSafeInteger(value.bytes) && value.bytes >= 0 &&
      typeof value.truncated === 'boolean' && typeof value.withheld === 'boolean';
    if (!exact(item, EXECUTION_COMMAND_FIELDS) || typeof item.command_id !== 'string' || !Number.isInteger(item.sequence) ||
        !isoTime(item.started_at) || !isoTime(item.finished_at) || !Number.isSafeInteger(item.duration_ms) || item.duration_ms < 0 ||
        (item.exit_status !== null && !Number.isInteger(item.exit_status)) || typeof item.timed_out !== 'boolean' ||
        (item.timed_out && item.exit_status !== null) || !stream(item.stdout) || !stream(item.stderr)) {
      add('evidence.execution', at, 'each execution command must be {command_id, sequence, started_at, finished_at, duration_ms, exit_status, timed_out, stdout, stderr} ' +
        'with streams {path (inside run_dir), sha256, raw_sha256, bytes, truncated, withheld}; a timed-out command has exit_status null');
    }
  });
}

/**
 * Version 3 consistency: results align one-to-one and in order with the execution entries, timings are ordered, and every
 * captured output file exists, matches its recorded hash and contains no absolute or machine-local path.
 */
function executionDiagnostics(env, evidence) {
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: at, message });
  const { execution, results } = evidence;
  const commands = execution.commands;
  if (results.length !== commands.length) add('evidence.execution-results', '/execution/commands', 'execution needs exactly one entry per result, in the same order');
  commands.forEach((item, index) => {
    const at = pointer('execution', 'commands', index);
    const result = results[index];
    if (!result) return;
    if (item.sequence !== index + 1 || result.sequence !== index + 1 || item.command_id !== result.command_id || item.exit_status !== result.exit_status) {
      add('evidence.execution-results', at, 'the execution entry must equal its result in position, command_id, sequence and exit_status');
    } else if (result.outcome === 'not-run' || (result.outcome === 'passed') !== (item.exit_status === 0 && !item.timed_out)) {
      add('evidence.execution-results', pointer('results', index, 'outcome'), 'an executed command is passed exactly when it exited 0 without timing out, otherwise failed');
    }
  });
  let previous = Date.parse(execution.started_at);
  commands.forEach((item, index) => {
    const start = Date.parse(item.started_at), end = Date.parse(item.finished_at);
    if (start < previous || end < start || item.duration_ms !== end - start) {
      add('evidence.execution-timing', pointer('execution', 'commands', index), 'command timings must be ordered (each starts after the previous one finished) and duration_ms must equal finished_at - started_at');
    }
    previous = Math.max(previous, end);
  });
  if (Date.parse(execution.finished_at) < previous) add('evidence.execution-timing', '/execution/finished_at', 'finished_at must not precede the last command');
  if (diagnostics.length) return diagnostics;
  commands.forEach((item, index) => {
    for (const name of ['stdout', 'stderr']) {
      const at = pointer('execution', 'commands', index, name);
      let bytes;
      try { bytes = env.deps.readTaskFile(env.taskPath, item[name].path, { maxBytes: MAX_OUTPUT_FILE }); } catch (error) {
        add('evidence.output-missing', at, 'the captured output file cannot be read (' + errorCode(error) + ')');
        continue;
      }
      let digest = null;
      try { digest = evidenceSha256(bytes); } catch { /* not UTF-8: reported as tampered */ }
      if (digest !== item[name].sha256) { add('evidence.output-tampered', at + '/sha256', 'the captured output file does not match its recorded sha256'); continue; }
      if (leakPointers(decodeText(bytes), env.deps.root).length) add('evidence.output-leak', at, 'the captured output contains an absolute path, the repository root, or the home or temporary directory');
    }
  });
  return diagnostics;
}

/** Fields shared by evidence versions 1 and 2 (in the version 1 order). */
function commonShape(evidence, add) {
  if (evidence.kind !== EVIDENCE_KIND) add('evidence.kind', '/kind', 'kind must be ' + EVIDENCE_KIND);
  if (!nonEmpty(evidence.task_id, 200)) add('evidence.task-id', '/task_id', 'task_id must be the task ID');
  if (!nonEmpty(evidence.project_id, 200)) add('evidence.project-id', '/project_id', 'project_id must be the project ID');
  const c = evidence.configuration;
  if (!exact(c, ['record_sequence', 'resolution_path', 'resolution_sha256', 'project_sha256', 'shared_label', 'shared_sha256', 'platform']) ||
      !Number.isInteger(c.record_sequence) || c.record_sequence < 1 || typeof c.resolution_path !== 'string' ||
      !/^config\/[0-9]{3}-resolution\.json$/.test(c.resolution_path) || !hex64(c.resolution_sha256) || !hex64(c.project_sha256) ||
      !nonEmpty(c.shared_label, 200) || !hex64(c.shared_sha256) || !['windows', 'linux'].includes(c.platform)) {
    add('evidence.configuration', '/configuration', 'configuration must be the reference printed by verify select');
  }
  const content = evidence.content;
  if (!exact(content, ['manifest_path', 'fingerprint', 'after_manifest_path']) || !taskRelative(content.manifest_path) || !hex64(content.fingerprint) ||
      (content.after_manifest_path !== null && !taskRelative(content.after_manifest_path))) {
    add('evidence.content', '/content', 'content must be {manifest_path, fingerprint, after_manifest_path} with task-relative paths and the manifest fingerprint');
  }
  if (!SHELLS.includes(evidence.shell)) add('evidence.shell', '/shell', 'shell must be one of ' + SHELLS.join(', '));
  if (!optionalText(evidence.shell_detail, 200)) add('evidence.shell-detail', '/shell_detail', 'shell_detail must be null or short text');
  if (!isObject(evidence.decisions)) add('evidence.decisions', '/decisions', 'decisions must be an object');
  if (!isObject(evidence.selection)) add('evidence.selection', '/selection', 'selection must be the object printed by verify select');
  const list = (field, fields, check) => {
    if (!Array.isArray(evidence[field])) { add('evidence.' + field, pointer(field), field + ' must be an array'); return; }
    evidence[field].forEach((item, index) => {
      const at = pointer(field, index);
      if (!exact(item, fields)) add('evidence.' + field, at, 'each entry must have exactly ' + fields.join(', '));
      else check(item, at);
    });
  };
  list('results', ['command_id', 'sequence', 'exit_status', 'outcome', 'summary', 'counts'], (item, at) => {
    if (typeof item.command_id !== 'string') add('evidence.results', at + '/command_id', 'command_id must be a string');
    if (!Number.isInteger(item.sequence)) add('evidence.results', at + '/sequence', 'sequence must be an integer');
    if (item.exit_status !== null && !Number.isInteger(item.exit_status)) add('evidence.results', at + '/exit_status', 'exit_status must be an integer or null');
    if (!OUTCOMES.includes(item.outcome)) add('evidence.results', at + '/outcome', 'outcome must be one of ' + OUTCOMES.join(', '));
    else if (item.outcome === 'passed' ? item.exit_status !== 0 : item.outcome === 'failed' ? item.exit_status === 0 : item.exit_status !== null) {
      add('evidence.outcome-exit-status', at, 'passed needs exit_status 0, failed a non-zero or null exit_status, not-run a null exit_status');
    }
    if (!optionalText(item.summary)) add('evidence.results', at + '/summary', 'summary must be null or text');
    if (item.counts !== null && !isObject(item.counts)) add('evidence.results', at + '/counts', 'counts must be null or an object');
  });
  list('review_only_results', ['rule_id', 'outcome', 'reviewer', 'note'], (item, at) => {
    if (typeof item.rule_id !== 'string') add('evidence.review-only', at + '/rule_id', 'rule_id must be a string');
    if (!['reviewed', 'pending'].includes(item.outcome)) add('evidence.review-only', at + '/outcome', 'outcome must be reviewed or pending');
    if (!optionalText(item.reviewer, 200) || (item.outcome === 'reviewed' && !nonEmpty(item.reviewer, 200))) add('evidence.review-only', at + '/reviewer', 'a reviewed rule names its reviewer');
    if (!optionalText(item.note)) add('evidence.review-only', at + '/note', 'note must be null or text');
  });
  list('manual', ['id', 'status', 'evidence_path'], (item, at) => {
    if (typeof item.id !== 'string') add('evidence.manual', at + '/id', 'id must be a string');
    if (!MANUAL_STATUSES.includes(item.status)) add('evidence.manual', at + '/status', 'status must be one of ' + MANUAL_STATUSES.join(', '));
    if (item.evidence_path !== null && !taskRelative(item.evidence_path)) add('evidence.manual', at + '/evidence_path', 'evidence_path must be null or task-relative');
  });
  list('additional_checks', ['label', 'source', 'outcome', 'note'], (item, at) => {
    if (!nonEmpty(item.label, 400)) add('evidence.additional-checks', at + '/label', 'label must be non-empty text');
    if (!nonEmpty(item.source, 200)) add('evidence.additional-checks', at + '/source', 'source must be non-empty text');
    if (!OUTCOMES.includes(item.outcome)) add('evidence.additional-checks', at + '/outcome', 'outcome must be one of ' + OUTCOMES.join(', '));
    if (!optionalText(item.note)) add('evidence.additional-checks', at + '/note', 'note must be null or text');
  });
}

// ---------------------------------------------------------------------------------------------------------
// Inspection of one evidence file (shape, leak scan, referenced resolution, manifests, consistency, reuse)

function evidenceRelative(taskPath, file) {
  const value = String(file ?? '').replaceAll('\\', '/');
  return value.startsWith(taskPath + '/') ? value.slice(taskPath.length + 1) : value;
}
function parseJsonBuffer(buffer) { return JSON.parse(decodeText(buffer)); }

function readManifest(env, rel, at, diagnostics) {
  try {
    const manifest = parseJsonBuffer(env.deps.readTaskFile(env.taskPath, rel, { maxBytes: MAX_MANIFEST }));
    env.deps.validateManifest(manifest, { exclude: env.configuration.tasksRoot });
    return manifest;
  } catch (error) {
    diagnostics.push({ code: 'evidence.manifest', pointer: at, message: 'the content manifest cannot be read or is invalid (' + errorCode(error) + ')' });
    return null;
  }
}

/**
 * Settings the selection is recomputed from. The referenced resolution when the evidence was rendered on its
 * platform; otherwise the live resolution for the current platform when the evidence was rendered on this platform
 * and the referenced record's sources equal the current ones (verify select uses exactly that). In any other case
 * argv hashes and cwd cannot be recomputed and are taken from the evidence; check reports platform-differs.
 * Sources are equal when the project file hash and the shared defaults hash are equal; the shared label
 * (`shared:<package version>`) is information only and is not compared (decision 006).
 */
function sameSources(a, b) {
  const pa = sourceOf(a, 'project'), pb = sourceOf(b, 'project'), sa = sourceOf(a, 'shared'), sb = sourceOf(b, 'shared');
  return Boolean(pa && pb && sa && sb) && pa.sha256 === pb.sha256 && sa.sha256 === sb.sha256;
}
function selectionBasis(env, evidence, entry) {
  const live = env.configuration;
  if (evidence.configuration.platform === entry.resolution.platform) return { effective: entry.resolution.effective, argvVerified: true };
  if (evidence.configuration.platform === live.platform && live.resolution && sameSources(entry.resolution, live.resolution)) {
    return { effective: live.resolution.effective, argvVerified: true };
  }
  return { effective: entry.resolution.effective, argvVerified: false };
}

function consistency(env, evidence, entry, base = '', { v2 = false } = {}) {
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: base + at, message });
  const { effective, argvVerified } = selectionBasis(env, evidence, entry);
  if (evidence.task_id !== env.configuration.task.id) add('evidence.task-id', '/task_id', 'task_id names a different task');
  if (evidence.project_id !== entry.resolution.project_id) add('evidence.project-id', '/project_id', 'project_id differs from the referenced resolution');
  const reference = configurationReference(entry, evidence.configuration.platform);
  for (const key of ['project_sha256', 'shared_label', 'shared_sha256']) {
    if (evidence.configuration[key] !== reference[key]) add('evidence.configuration', '/configuration/' + key, key + ' differs from the referenced resolution');
  }
  const { diagnostics: decisionIssues, decisions } = validateDecisions(evidence.decisions, effective, base + '/decisions');
  diagnostics.push(...decisionIssues);
  if (!decisions || decisionIssues.length) return { diagnostics, decisions, selection: null, effective };
  const { diagnostics: selectionIssues, selection } = computeSelection(decisions, effective, base + '/decisions');
  diagnostics.push(...selectionIssues);
  if (!argvVerified && Array.isArray(evidence.selection?.commands)) {
    // Platform-specific fields cannot be recomputed for another platform; everything else still must match.
    for (const command of selection.commands) {
      const recorded = evidence.selection.commands.find(item => item?.command_id === command.command_id);
      if (recorded) { command.argv_sha256 = recorded.argv_sha256; command.cwd = recorded.cwd; }
    }
  }
  if (!isDeepStrictEqual(evidence.selection, selection)) add('evidence.selection-mismatch', '/selection', 'the selection differs from the one recomputed from the decisions and the referenced resolution');
  // Version 2: results cover the route's run entries; checked after the route is recomputed (inspectV2).
  if (!v2) resultsDiagnostics(evidence.results, selection.commands.map(command => command.command_id), add, 'selected command',
    'the sequence must equal the command\'s position in the selection (one sequential runner, in the printed order)');
  const reviewIds = evidence.review_only_results.map(item => item.rule_id);
  if (reviewIds.length !== selection.review_only.length || new Set(reviewIds).size !== reviewIds.length || selection.review_only.some(id => !reviewIds.includes(id))) {
    add('evidence.review-only-coverage', '/review_only_results', 'review_only_results need exactly one entry per applicable review-only rule');
  }
  const applicable = new Set(decisions.manual_acceptance.filter(item => item.applies).map(item => item.id));
  const known = new Set(decisions.manual_acceptance.map(item => item.id));
  const seen = new Set();
  evidence.manual.forEach((item, index) => {
    const at = pointer('manual', index);
    if (!known.has(item.id)) add('evidence.manual', at + '/id', 'unknown manual acceptance ID');
    else if (seen.has(item.id)) add('evidence.manual', at + '/id', 'manual acceptance entry listed more than once');
    seen.add(item.id);
    if (applicable.has(item.id) ? item.status === 'not-applicable' : known.has(item.id) && item.status !== 'not-applicable') {
      add('evidence.manual', at + '/status', 'status contradicts the applicability decision');
    }
    if (item.status === 'satisfied' && (item.evidence_path === null || !env.deps.taskFileExists(env.taskPath, item.evidence_path))) {
      add('evidence.manual', at + '/evidence_path', 'satisfied manual acceptance needs an existing in-task evidence_path');
    }
  });
  for (const id of applicable) if (!seen.has(id)) add('evidence.manual', '/manual', 'applicable manual acceptance ' + JSON.stringify(id) + ' has no entry');
  return { diagnostics, decisions, selection, argvVerified, effective };
}

/** Exactly one result per expected command, with sequence equal to its 1-based position in `expected`. */
function resultsDiagnostics(results, expected, add, noun, sequenceMessage) {
  const resultIds = results.map(item => item.command_id);
  if (resultIds.length !== expected.length || new Set(resultIds).size !== resultIds.length || expected.some(id => !resultIds.includes(id))) {
    add('evidence.results-coverage', '/results', 'results need exactly one entry per ' + noun);
  }
  results.forEach((item, index) => {
    const position = expected.indexOf(item.command_id);
    if (position !== -1 && item.sequence !== position + 1) add('evidence.results-sequence', pointer('results', index, 'sequence'), sequenceMessage);
  });
}

/**
 * Full inspection of one evidence file. depth counts reuse hops (version 1 reuse.from, version 2 prior); visited holds
 * the files on the current chain (cycle detection). Successful inspections are cached per file (env.cache) and reused
 * while the remaining depth allows their own chain height.
 */
function inspect(env, rel, depth, visited, at = depth ? '/reuse' : '') {
  const cached = env.cache?.get(rel);
  if (cached && !visited.has(rel) && depth + cached.height <= MAX_REUSE_DEPTH) return cached;
  const result = inspectFile(env, rel, depth, visited, at);
  if (!result.diagnostics.length && env.cache) env.cache.set(rel, result);
  return result;
}

function inspectFile(env, rel, depth, visited, at) {
  const diagnostics = [];
  if (!taskRelative(rel) || !/^evidence\/.+\.json$/.test(rel)) {
    return { diagnostics: [{ code: 'evidence.path', pointer: at, message: 'verification evidence must be a task-relative evidence/*.json file' }] };
  }
  if (visited.has(rel)) return { diagnostics: [{ code: 'evidence.reuse-cycle', pointer: at, message: 'reuse chain refers back to itself' }] };
  visited.add(rel);
  let buffer, evidence;
  try {
    buffer = env.deps.readTaskFile(env.taskPath, rel, { maxBytes: MAX_INPUT * 2 });
    evidence = parseJsonBuffer(buffer);
  } catch (error) {
    return { diagnostics: [{ code: 'evidence.read', pointer: at, message: (depth ? 'reused ' : '') + 'evidence cannot be read as JSON (' + errorCode(error) + ')' }] };
  }
  const sha = evidenceSha256(buffer);
  // Step 2: shape and leak scan.
  diagnostics.push(...evidenceShapeDiagnostics(evidence), ...leakDiagnostics(evidence, env.deps.root, 'evidence'));
  if (diagnostics.length) return { diagnostics, sha };
  // Step 3 (fatal parts): referenced resolution, manifests.
  const entry = env.configuration.history.find(item => item.sequence === evidence.configuration.record_sequence &&
    item.resolution_path === evidence.configuration.resolution_path && item.evidence_sha256 === evidence.configuration.resolution_sha256);
  if (!entry) diagnostics.push({ code: 'evidence.configuration-unknown', pointer: '/configuration', message: 'the configuration reference matches no verified config-resolution record of this task' });
  else if (isV2Family(evidence) && !v2Config(entry.resolution?.effective)) {
    diagnostics.push({ code: 'evidence.schema-version', pointer: '/schema_version', message: 'version ' + evidence.schema_version + ' evidence needs a referenced resolution of a version 2 configuration' });
  }
  const manifest = readManifest(env, evidence.content.manifest_path, '/content/manifest_path', diagnostics);
  if (manifest && manifest.fingerprint !== evidence.content.fingerprint) {
    diagnostics.push({ code: 'evidence.fingerprint', pointer: '/content/fingerprint', message: 'the fingerprint does not match the content manifest' });
  }
  if (manifest && evidence.content.after_manifest_path !== null) {
    const after = readManifest(env, evidence.content.after_manifest_path, '/content/after_manifest_path', diagnostics);
    if (after && !env.deps.compareManifests(manifest, after, { exclude: env.configuration.tasksRoot }).unchanged) {
      diagnostics.push({ code: 'evidence.changed-during-run', pointer: '/content/after_manifest_path', message: 'files changed during the run (the after-run manifest differs from the before-run manifest)' });
    }
  }
  if (!diagnostics.length && evidence.schema_version === 3) diagnostics.push(...executionDiagnostics(env, evidence));
  if (diagnostics.length) return { diagnostics, sha };
  if (isV2Family(evidence)) return inspectV2(env, rel, depth, visited, { evidence, entry, manifest, sha });
  // Step 4: consistency against the referenced resolution.
  const checked = consistency(env, evidence, entry);
  if (checked.diagnostics.length) return { diagnostics: checked.diagnostics, sha };
  // Step 5: reuse, verified against manifests rather than typed text.
  if (evidence.reuse !== null) {
    if (depth + 1 > MAX_REUSE_DEPTH) return { diagnostics: [{ code: 'evidence.reuse-depth', pointer: '/reuse', message: 'a reuse chain may be at most ' + MAX_REUSE_DEPTH + ' deep' }], sha };
    const from = inspect(env, evidence.reuse.from, depth + 1, visited);
    if (from.diagnostics.length) {
      return { diagnostics: from.diagnostics.map(item => ({ ...item, message: 'reused evidence ' + evidence.reuse.from + ': ' + item.message })), sha };
    }
    const issues = [];
    if (from.evidence.configuration.platform !== evidence.configuration.platform) issues.push(['platform', 'reused evidence was rendered for a different platform']);
    if (!isDeepStrictEqual(from.decisions, checked.decisions)) issues.push(['decisions', 'reused evidence has different decisions']);
    if (!isDeepStrictEqual(from.evidence.selection, evidence.selection)) issues.push(['selection', 'reused evidence has a different selection']);
    if (!isDeepStrictEqual(from.evidence.results, evidence.results)) issues.push(['results', 'reused evidence has different results']);
    const delta = env.deps.compareManifests(from.manifest, manifest, { exclude: env.configuration.tasksRoot });
    if (!isDeepStrictEqual({ added: delta.added, removed: delta.removed, changed: delta.changed }, evidence.reuse.content_delta)) {
      issues.push(['content_delta', 'content_delta differs from the comparison of the two content manifests']);
    }
    if (issues.length) return { diagnostics: issues.map(([field, message]) => ({ code: 'evidence.reuse-mismatch', pointer: '/reuse/' + field, message })), sha };
    return { diagnostics: [], sha, rel, evidence, entry, manifest, decisions: checked.decisions, selection: checked.selection, argvVerified: checked.argvVerified,
      origin: from.origin ?? from, height: from.height + 1 };
  }
  const result = { diagnostics: [], sha, rel, evidence, entry, manifest, decisions: checked.decisions, selection: checked.selection, argvVerified: checked.argvVerified, height: 0 };
  result.origin = result;
  return result;
}

const deltaSpec = effective => ({
  neutralPaths: effective?.verification?.neutral_paths ?? [],
  procedures: (effective?.manual_acceptance ?? []).map(item => item?.procedure).filter(item => typeof item === 'string'),
});

/** Facts of one command that ran in an inspected evidence file (the input computeRoute compares against). */
function ranHere(inspected, id, action, context) {
  const command = inspected.evidence.selection.commands.find(item => item?.command_id === id);
  return {
    action, ran_in: inspected.rel, ran_in_sha256: inspected.sha, ran_in_manifest_path: inspected.evidence.content.manifest_path,
    ran_in_manifest: inspected.manifest, ran_in_context: context, result: inspected.evidence.results.find(item => item.command_id === id),
    argv_sha256: command?.argv_sha256 ?? null, cwd: command?.cwd ?? null, extra_args: [...(inspected.decisions.extra_args?.[id] ?? [])],
  };
}

/**
 * The prior structure computeRoute reads, from an inspected prior. Version 2: each run or reused route entry, already
 * resolved to the evidence it actually ran in (a verified prior's reuse.ran_in is that file). Version 1: every selected
 * command with a result, in the evidence at the end of the whole-evidence reuse chain; no tool versions are recorded,
 * so a version 1 prior can be reused only through a review.
 */
function priorStructure(inspected) {
  if (isV2Family(inspected.evidence)) {
    return { path: inspected.rel, sha256: inspected.sha, version: 2, context: inspected.evidence.execution_context, entries: inspected.ranIn };
  }
  const origin = inspected.origin;
  // A version 1 file whose whole-evidence reuse names version 2 (or 3) evidence: the commands ran where that route says.
  if (isV2Family(origin.evidence)) return { path: inspected.rel, sha256: inspected.sha, version: 1, context: origin.evidence.execution_context, entries: origin.ranIn };
  const ev = origin.evidence;
  const context = { platform: ev.configuration.platform, shell: ev.shell, project_sha256: ev.configuration.project_sha256,
    shared_sha256: ev.configuration.shared_sha256, tools: null, tools_source: null };
  const entries = new Map();
  for (const item of ev.results) entries.set(item.command_id, ranHere(origin, item.command_id, 'run', context));
  return { path: inspected.rel, sha256: inspected.sha, version: 1, context, entries };
}

const wrapped = (diagnostics, label) => diagnostics.map(item => ({ ...item, message: label + ': ' + item.message }));

/** Version 2 inspection: consistency, prior, execution context, recomputed route and reused results, results, device. */
function inspectV2(env, rel, depth, visited, { evidence, entry, manifest, sha }) {
  const ancestors = new Set(visited);
  const checked = consistency(env, evidence, entry, '', { v2: true });
  if (checked.diagnostics.length) return { diagnostics: checked.diagnostics, sha };
  const effective = checked.effective;
  const context = executionContext({ reference: evidence.configuration, shell: evidence.shell, tools: evidence.execution_context.tools });
  if (!isDeepStrictEqual(evidence.execution_context, context)) {
    return { diagnostics: [{ code: 'evidence.execution-context', pointer: '/execution_context', message: 'execution_context must match the configuration reference and shell of this evidence' }], sha };
  }
  let prior = null, priorInspected = null;
  if (evidence.prior !== null) {
    if (depth + 1 > MAX_REUSE_DEPTH) return { diagnostics: [{ code: 'evidence.reuse-depth', pointer: '/prior', message: 'a reuse chain may be at most ' + MAX_REUSE_DEPTH + ' deep' }], sha };
    priorInspected = inspect(env, evidence.prior.path, depth + 1, visited, '/prior');
    if (priorInspected.diagnostics.length) return { diagnostics: wrapped(priorInspected.diagnostics, 'prior evidence ' + evidence.prior.path), sha };
    if (priorInspected.sha !== evidence.prior.sha256) {
      return { diagnostics: [{ code: 'evidence.prior-mismatch', pointer: '/prior/sha256', message: 'the prior evidence hash differs from the recorded sha256' }], sha };
    }
    prior = priorStructure(priorInspected);
  }
  const computed = computeRoute({ selection: checked.selection, decisions: checked.decisions, effective, context, current: { manifest }, prior });
  if (computed.diagnostics.length) return { diagnostics: computed.diagnostics, sha };
  const diagnostics = [];
  const add = (code, at, message) => diagnostics.push({ code, pointer: at, message });
  if (!isDeepStrictEqual(evidence.route, computed.route)) add('evidence.route-mismatch', '/route', 'the route differs from the one recomputed from the decisions, the prior, the content manifest and the execution context');
  if (!isDeepStrictEqual(evidence.reused_results, computed.reused_results)) add('evidence.reused-result-mismatch', '/reused_results', 'reused_results must equal, for each reused command, its result in the evidence it ran in');
  const runIds = computed.route.filter(item => item.action === 'run').map(item => item.command_id);
  resultsDiagnostics(evidence.results, runIds, add, 'run entry of the route', 'the sequence must equal the command\'s position among the run entries of the route');
  if (diagnostics.length) return { diagnostics, sha };
  // Device section: the change since the prior and since each reused case's source.
  const spec = deltaSpec(effective);
  const reusedFrom = path => {
    if (depth + 1 > MAX_REUSE_DEPTH) return null;
    const source = inspect(env, path, depth + 1, new Set(ancestors), '/device');
    if (source.diagnostics.length || !isV2Family(source.evidence)) return null;
    return { evidence: source.evidence, manifest: source.manifest, delta: classifyDelta(source.manifest, manifest, spec) };
  };
  const device = checkDevice(evidence.device, {
    fingerprint: evidence.content.fingerprint, retryLimit: effective.device_acceptance?.environment_retry_limit ?? null,
    sharedPaths: effective.device_acceptance?.shared_paths ?? [], priorDelta: priorInspected ? classifyDelta(priorInspected.manifest, manifest, spec) : null, reusedFrom,
  });
  if (device.diagnostics.length) return { diagnostics: device.diagnostics, sha };
  const result = { diagnostics: [], sha, rel, evidence, entry, manifest, decisions: checked.decisions, selection: checked.selection, argvVerified: checked.argvVerified,
    route: computed.route, deviceStatus: device.status, height: priorInspected ? priorInspected.height + 1 : 0 };
  result.ranIn = new Map();
  for (const item of computed.route) {
    if (item.action === 'run') result.ranIn.set(item.command_id, ranHere(result, item.command_id, 'run', evidence.execution_context));
    else if (item.action === 'reused') result.ranIn.set(item.command_id, { ...prior.entries.get(item.command_id), action: 'reused' });
  }
  return result;
}

/**
 * verify check logic. Returns { exitCode, output }: 0 current and passed (or review-only with every applicable
 * review-only rule reviewed), 1 stale, failed, incomplete or unreviewed review-only, 2 invalid evidence,
 * 3 unresolved configuration change. Other preconditions are thrown by deps.taskConfiguration (ERR_KORDRUN_PRECONDITION).
 */
export async function checkEvidence(taskPath, file, deps, options) {
  return checkEvidenceSync(taskPath, file, deps, options);
}

// The recorder holds a synchronous task lock while admitting a ready delivery.
// Both entry points must evaluate the same evidence, including reuse and device scope.
export function checkEvidenceSync(taskPath, file, deps, { configuration } = {}) {
  const current = configuration ?? deps.taskConfiguration(deps.root, taskPath);
  if (!current.configured) return { output: { kind: 'kordrun-verification-check', configured: false, configuration: NOT_RECORDED, guidance: GUIDANCE }, exitCode: 0 };
  if (current.state === 'changed-unresolved') return changedUnresolved(current);
  const env = { deps, taskPath, configuration: current, cache: new Map() };
  const rel = evidenceRelative(taskPath, file);
  const inspected = inspect(env, rel, 0, new Set());
  if (inspected.diagnostics.length) return diagnosticsResult(inspected.diagnostics);
  if (isV2Family(inspected.evidence)) return checkedV2(env, rel, inspected);
  const { evidence } = inspected;
  const { staleReasons, configDelta, contentDelta } = staleness(env, inspected);
  const outcomes = [...evidence.results.map(item => item.outcome), ...evidence.additional_checks.map(item => item.outcome)];
  // review-only: no command and no additional check was recorded; this is never "verification passed".
  const verdict = outcomes.length === 0 ? 'review-only' : outcomes.includes('failed') ? 'failed' : outcomes.includes('not-run') ? 'incomplete' : 'passed';
  const status = staleReasons.length ? 'stale' : 'current';
  const pendingReview = evidence.review_only_results.filter(item => item.outcome !== 'reviewed').map(item => item.rule_id);
  return {
    output: {
      kind: 'kordrun-verification-check', configured: true, evidence_path: rel, status, verdict, evidence_sha256: inspected.sha,
      stale_reasons: staleReasons, config_delta: configDelta, content_delta: contentDelta,
      pending: {
        manual: evidence.manual.filter(item => item.status === 'pending').map(item => item.id),
        review_only: pendingReview,
      },
    },
    exitCode: status === 'current' && (verdict === 'passed' || (verdict === 'review-only' && pendingReview.length === 0)) ? 0 : 1,
  };
}

// Bind only by verified evidence digest. A prior used for comparison alone
// cannot stale a fresh run. Follow each reused command back to its execution.
function historicalIssue(env, inspected) {
  if (!env.configuration.readyEvidence?.length) return null;
  const sources = new Map();
  for (const item of inspected.evidence.device?.reused_cases ?? []) {
    const source = env.cache.get(item.from);
    if (source) sources.set(source.sha, source);
  }
  let commands = null;
  for (let source = inspected; source;) {
    sources.set(source.sha, source);
    if (source.evidence.reuse) {
      source = env.cache.get(source.evidence.reuse.from);
      continue;
    }
    commands = new Set(source.route?.filter(item => item.action === 'reused' && (!commands || commands.has(item.command_id)))
      .map(item => item.command_id));
    if (!commands.size) break;
    source = env.cache.get(source.evidence.prior.path);
  }
  for (const { sha, head } of env.configuration.readyEvidence) {
    const source = sources.get(sha);
    if (!source) continue;
    const message = env.deps.historicalLinkIssue(head, source.manifest);
    if (message) return { evidence_path: source.rel, head_sha: head, message };
  }
  return null;
}

/** Staleness against the latest record, the current platform and the live content (shared by both evidence versions). */
function staleness(env, inspected) {
  const { deps, configuration: current } = env;
  const { evidence, entry, manifest } = inspected;
  const staleReasons = [];
  let configDelta = null, contentDelta = null;
  const latest = current.history.at(-1);
  if (entry.sequence !== latest.sequence) {
    configDelta = { from: entry.sequence, to: latest.sequence, changed_sources: deps.changedSources(entry.resolution, latest.resolution) };
    staleReasons.push({ code: 'config-newer-record', details: configDelta });
  }
  if (evidence.configuration.platform !== current.platform) {
    staleReasons.push({ code: 'platform-differs', details: { evidence: evidence.configuration.platform, current: current.platform, argv_verified: inspected.argvVerified } });
  }
  const now = deps.manifest({ exclude: current.tasksRoot });
  const compared = deps.compareManifests(manifest, now, { exclude: current.tasksRoot });
  if (!compared.unchanged) {
    contentDelta = { from_fingerprint: compared.before_fingerprint, to_fingerprint: compared.after_fingerprint, added: compared.added, removed: compared.removed, changed: compared.changed };
    staleReasons.push({ code: 'content-delta', details: contentDelta });
  }
  const historical = historicalIssue(env, inspected);
  if (historical) staleReasons.push({ code: 'historical-link-type', details: historical });
  return { staleReasons, configDelta, contentDelta };
}

/** Route summary and one fixed explanation per route entry. */
function routeExplanations(route) {
  const summary = { run: 0, covered: 0, reused_automatic: 0, reused_reviewed: 0 };
  const explanations = route.map(item => {
    if (item.action === 'run') summary.run += 1;
    else if (item.action === 'covered') summary.covered += 1;
    else if (item.reuse?.basis === 'reviewed') summary.reused_reviewed += 1;
    else summary.reused_automatic += 1;
    const sentences = item.reason_codes.map(code => REASON_TEXT[code] ?? code);
    if (item.action === 'covered') sentences.unshift('Covered by ' + item.covered_by + '.');
    if (item.action === 'reused') sentences.push('The result was recorded in ' + item.reuse.ran_in + '.');
    return { command_id: item.command_id, action: item.action, reason_codes: [...item.reason_codes], text: sentences.join(' ') };
  });
  return { summary, explanations };
}

/**
 * Version 2 verdict: every run must pass, reused results are passes and a covered command is satisfied by its covering
 * command. A non-empty route without runs is passed, never review-only. Exit 0 needs status current, a passing verdict
 * (or reviewed review-only) and device_status not-applicable or passed.
 */
function checkedV2(env, rel, inspected) {
  const { evidence } = inspected;
  const { staleReasons, configDelta, contentDelta } = staleness(env, inspected);
  const route = inspected.route;
  const outcomes = [...evidence.results.map(item => item.outcome), ...evidence.reused_results.map(item => item.result.outcome),
    ...evidence.additional_checks.map(item => item.outcome)];
  const verdict = route.length === 0 && outcomes.length === 0 ? 'review-only'
    : outcomes.includes('failed') ? 'failed' : outcomes.includes('not-run') ? 'incomplete' : 'passed';
  const status = staleReasons.length ? 'stale' : 'current';
  const pendingReview = evidence.review_only_results.filter(item => item.outcome !== 'reviewed').map(item => item.rule_id);
  const { summary, explanations } = routeExplanations(route);
  const deviceStatus = inspected.deviceStatus;
  const verdictOk = verdict === 'passed' || (verdict === 'review-only' && pendingReview.length === 0);
  return {
    output: {
      kind: 'kordrun-verification-check', configured: true, evidence_path: rel, status, verdict, evidence_sha256: inspected.sha,
      stale_reasons: staleReasons, config_delta: configDelta, content_delta: contentDelta,
      pending: {
        manual: evidence.manual.filter(item => item.status === 'pending').map(item => item.id),
        review_only: pendingReview,
      },
      route_summary: summary, explanations, device_status: deviceStatus,
    },
    exitCode: status === 'current' && verdictOk && (deviceStatus === 'not-applicable' || deviceStatus === 'passed') ? 0 : 1,
  };
}

// ---------------------------------------------------------------------------------------------------------
// context and select

function contextOutput(configuration) {
  const entry = configuration.latest;
  // state 'current': the latest record's sources equal the live ones; commands are shown for the current platform.
  const effective = configuration.resolution?.effective ?? entry.resolution.effective;
  const rules = (effective.verification?.rules ?? []).map(rule => ({ id: rule.id, applies_when: rule.applies_when, commands: [...rule.commands], review_only: rule.commands.length === 0 }));
  const commands = {};
  for (const [id, command] of Object.entries(effective.resolved_commands ?? {})) {
    commands[id] = { description: command.description ?? null, argv: [...command.argv], cwd: command.cwd, exclusive_group: command.exclusive_group ?? null, extra_args: Boolean(command.extra_args) };
    if (v2Config(effective)) Object.assign(commands[id], { covers: [...(command.covers ?? [])], expected_minutes: command.expected_minutes ?? null, reads_neutral_paths: command.reads_neutral_paths === true });
  }
  const docs = (effective.docs ?? []).map(doc => ({ path: doc.path, when: doc.when, auto_applies: doc.when === 'always' }));
  const manual = (effective.manual_acceptance ?? []).map(item => ({ id: item.id, applies_when: item.applies_when, requirement: item.requirement, procedure: item.procedure ?? null }));
  const v2 = v2Config(effective);
  const output = {
    kind: 'kordrun-verification-context', configured: true, task: configuration.taskPath,
    configuration: configurationReference(entry, configuration.platform),
    recorded_platform: entry.resolution.platform ?? null,
    warnings: (configuration.warnings ?? []).map(item => item.message ?? String(item)),
    rules, commands, docs, manual_acceptance: manual,
    ci_required_checks: effective.ci?.required_checks ?? null,
    extra_verification: [...(effective.task?.extra_verification ?? [])],
    runner: 'single-sequential',
    decisions_template: {
      schema_version: v2 ? 2 : 1,
      rules: rules.map(rule => ({ id: rule.id, applies: null, reason: '' })),
      manual_acceptance: manual.map(item => ({ id: item.id, applies: null, reason: '' })),
      docs: docs.filter(doc => !doc.auto_applies).map(doc => ({ path: doc.path, applies: null, reason: '' })),
      additional_commands: [], extra_args: {}, ...(v2 ? { reuse_reviews: [] } : {}),
    },
    notes: ['Record why each rule, conditional document and manual acceptance entry applies or not; applies_when is descriptive guidance, not a glob language.',
      'Configuration supplements project instructions and acceptance criteria; it never waives an applicable gate.'],
  };
  if (v2) {
    output.neutral_paths = (effective.verification?.neutral_paths ?? []).map(item => ({ ...item }));
    output.device_acceptance = effective.device_acceptance ?? null;
    output.notes.push('Version 2: verify select --prior <evidence> reuses earlier passing runs only when the route allows it; --context <file> records runner-reported tool versions. Recorded argv, extra arguments and tool versions do not prove what ran.');
  }
  return output;
}

/** --context <file>: {"tools": {"<name>": "<version>"}}; returns { tools, diagnostics }. */
function readContextFile(deps, file) {
  let input;
  try { input = readDecisionsFile(deps, file); } catch (error) {
    return { tools: null, diagnostics: [{ code: 'context.read', pointer: '', message: 'the execution context file cannot be read as JSON (' + errorCode(error) + ')' }] };
  }
  const diagnostics = [...leakDiagnostics(input, deps.root, 'context')];
  if (!exact(input, ['tools']) || input.tools === null) {
    diagnostics.push({ code: 'context.shape', pointer: '', message: 'the execution context must be exactly {"tools": {"<name>": "<version>"}}' });
    return { tools: null, diagnostics };
  }
  toolsDiagnostics(input.tools, '/tools', (code, at, message) => diagnostics.push({ code, pointer: at, message }), 'context.shape');
  return { tools: diagnostics.length ? null : input.tools, diagnostics };
}

/** Evidence files already recorded for this content fingerprint (top-level evidence/*.json); unreadable files are skipped. */
function evidenceForSnapshot(deps, taskPath, fingerprint) {
  let names;
  // Through the task-file deps (the repository or a central audit tree); direct reads remain for callers without them.
  try { names = deps.listTaskDir ? deps.listTaskDir(taskPath, 'evidence') : readdirSync(resolve(deps.root, taskPath, 'evidence')); } catch { return []; }
  const found = [];
  for (const name of names.filter(item => item.endsWith('.json')).sort()) {
    const rel = 'evidence/' + name;
    try {
      const evidence = parseJsonBuffer(deps.readTaskFile(taskPath, rel, { maxBytes: MAX_INPUT * 2 }));
      if (evidence?.kind === EVIDENCE_KIND && evidence?.content?.fingerprint === fingerprint) found.push(rel);
    } catch { /* not readable verification evidence */ }
  }
  return found;
}

function readDecisionsFile(deps, file) {
  const path = resolve(deps.cwd ?? deps.root, file);
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink()) throw Object.assign(new Error('not a regular file'), { code: 'not-regular-file' });
  if (stat.size > MAX_INPUT) throw Object.assign(new Error('too large'), { code: 'too-large' });
  return JSON.parse(decodeText(readFileSync(path)));
}
/** A bounded JSON input file named relative to the working directory (decisions, context, annotations, gates). */
export function readJsonInput(deps, file) { return readDecisionsFile(deps, file); }
export { errorCode as inputErrorCode };

/** Shared first part of select and run: usage, decisions file, leak scan, validation and selection. Returns { result } on failure. */
function prepareSelection(configuration, deps, { decisions: file, shell, prior: priorFile, context: contextFile }) {
  const fail = (code, at, message) => ({ result: diagnosticsResult([{ code, pointer: at, message }]) });
  const v2 = v2Config(configuration.resolution.effective);
  if (!v2 && (priorFile !== undefined || contextFile !== undefined)) {
    return fail('usage.v2-only', '', '--prior and --context need a version 2 configuration (schema_version 2 in kordrun.config.json)');
  }
  if (!SHELLS.includes(shell)) return fail('usage.shell', '', '--shell must be one of ' + SHELLS.join(', '));
  if (!file) return fail('usage.decisions', '', '--decisions <file> is required');
  let input;
  try { input = readDecisionsFile(deps, file); } catch (error) {
    return fail('decisions.read', '', 'the decisions file cannot be read as JSON (' + errorCode(error) + ')');
  }
  // M-1: state 'current' means the latest record's sources equal the live ones, so the selection and argv hashes come
  // from the live, loader-validated resolution for the current platform, which is also what is rendered.
  const effective = configuration.resolution.effective;
  const leaks = leakDiagnostics(input, deps.root, 'decisions');
  const { diagnostics, decisions } = validateDecisions(input, effective);
  if (leaks.length || diagnostics.length) return { result: diagnosticsResult([...leaks, ...diagnostics]) };
  const computed = computeSelection(decisions, effective);
  if (computed.diagnostics.length) return { result: diagnosticsResult(computed.diagnostics) };
  return { v2, decisions, selection: computed.selection, effective };
}

/**
 * The version 2 planner shared by verify select and verify run: the same decisions validation, selection, route, run lines
 * and evidence template for the same inputs. values: { decisions, shell, prior, context } as the CLI options. Returns
 * { ok: false, result } (the diagnostics result select would print) or { ok: true, plan } with plan = { decisions, selection,
 * effective, entry, reference, context, prior, manifest, route, reused_results, run, template, warnings, summary, explanations,
 * existing }. A configuration that is not version 2 is usage.v2-only.
 */
export function planVerification(configuration, deps, values) {
  if (!v2Config(configuration.resolution?.effective)) {
    return { ok: false, result: diagnosticsResult([{ code: 'usage.v2-only', pointer: '', message: 'this command needs a version 2 configuration (schema_version 2 in kordrun.config.json)' }]) };
  }
  const prepared = prepareSelection(configuration, deps, values);
  if (prepared.result) return { ok: false, result: prepared.result };
  const planned = planV2(configuration, deps, { decisions: prepared.decisions, selection: prepared.selection, effective: prepared.effective,
    shell: values.shell, priorFile: values.prior, contextFile: values.context });
  return planned.result ? { ok: false, result: planned.result } : { ok: true, plan: planned.plan };
}

async function select(configuration, deps, values) {
  const prepared = prepareSelection(configuration, deps, values);
  if (prepared.result) return prepared.result;
  const { v2, decisions, selection, effective } = prepared;
  const { shell } = values;
  const entry = configuration.latest;
  if (v2) {
    const planned = planV2(configuration, deps, { decisions, selection, effective, shell, priorFile: values.prior, contextFile: values.context });
    return planned.result ?? selectOutputV2(planned.plan);
  }
  // Executable argv comes only from the live, loader-validated configuration; never from resolution evidence.
  const run = [];
  const renderIssues = [];
  selection.commands.forEach((command, index) => {
    const resolved = resolveCommandArgv(configuration.config, command.command_id, decisions.extra_args[command.command_id] ?? []);
    if (!resolved.ok) {
      for (const item of resolved.diagnostics) renderIssues.push({ code: item.code, pointer: pointer('extra_args', command.command_id), message: item.message });
      return;
    }
    try {
      run.push({ command_id: command.command_id, sequence: index + 1,
        line: renderCommand({ argv: resolved.argv, cwd: resolved.cwd, repositoryRoot: deps.root, platform: configuration.platform, shell }) });
    } catch (error) {
      if (error.code !== 'ERR_KORDRUN_RENDER') throw error;
      renderIssues.push({ code: 'render', pointer: pointer('commands', command.command_id), message: error.message });
    }
  });
  if (renderIssues.length) return diagnosticsResult(renderIssues);
  const applicableManual = new Set(decisions.manual_acceptance.filter(item => item.applies).map(item => item.id));
  const template = {
    schema_version: 1, kind: EVIDENCE_KIND, task_id: configuration.task.id, project_id: entry.resolution.project_id,
    configuration: configurationReference(entry, configuration.platform),
    content: { manifest_path: null, fingerprint: null, after_manifest_path: null },
    shell, shell_detail: null, decisions, selection,
    results: selection.commands.map((command, index) => ({ command_id: command.command_id, sequence: index + 1, exit_status: null, outcome: 'not-run', summary: null, counts: null })),
    review_only_results: selection.review_only.map(id => ({ rule_id: id, outcome: 'pending', reviewer: null, note: null })),
    manual: decisions.manual_acceptance.map(item => ({ id: item.id, status: applicableManual.has(item.id) ? 'pending' : 'not-applicable', evidence_path: null })),
    additional_checks: [], reuse: null,
  };
  const warnings = [];
  if (entry.resolution.platform && entry.resolution.platform !== configuration.platform) {
    warnings.push('the latest resolution was recorded on ' + entry.resolution.platform + '; its sources are unchanged, so the selection uses the live configuration for ' + configuration.platform);
  }
  return { output: { kind: 'kordrun-verification-selection', configured: true, selection, evidence_template: template, run, warnings }, exitCode: 0 };
}

/**
 * Version 2 plan: the route for the current snapshot (coverage, then reuse against --prior), rendered lines for run
 * entries only, reused results pre-filled, and a warning when evidence already records the current fingerprint.
 * Returns { result } (diagnostics) or { plan }.
 */
function planV2(configuration, deps, { decisions, selection, effective, shell, priorFile, contextFile }) {
  const entry = configuration.latest;
  const diagnostics = [];
  let tools = null;
  if (contextFile !== undefined) {
    const read = readContextFile(deps, contextFile);
    if (read.diagnostics.length) return { result: diagnosticsResult(read.diagnostics) };
    tools = read.tools;
  }
  let prior = null;
  if (priorFile !== undefined) {
    const env = { deps, taskPath: configuration.taskPath, configuration, cache: new Map() };
    const rel = evidenceRelative(configuration.taskPath, priorFile);
    // Depth 1: the new evidence will sit one hop above its prior, exactly as verify check inspects it.
    const inspected = inspect(env, rel, 1, new Set(), '');
    if (inspected.diagnostics.length) {
      return { result: diagnosticsResult([{ code: 'prior.invalid', pointer: '', message: 'the prior evidence ' + (taskRelative(rel) ? rel : '(invalid path)') + ' does not pass verify check inspection' },
        ...wrapped(inspected.diagnostics, 'prior evidence')]) };
    }
    const issue = historicalIssue(env, inspected);
    if (issue) return { result: diagnosticsResult([{ code: 'prior.historical-link-type', pointer: '/prior',
      message: issue.message + ' Omit --prior and run fresh verification.' }]) };
    prior = priorStructure(inspected);
  }
  const manifest = deps.manifest({ exclude: configuration.tasksRoot });
  const reference = configurationReference(entry, configuration.platform);
  const context = executionContext({ reference, shell, tools });
  const computed = computeRoute({ selection, decisions, effective, context, current: { manifest }, prior });
  if (computed.diagnostics.length) return { result: diagnosticsResult(computed.diagnostics) };
  const route = computed.route;
  // Executable argv comes only from the live, loader-validated configuration; every selected command's extra arguments
  // are validated, and only run entries are rendered.
  const run = [];
  const runIds = route.filter(item => item.action === 'run').map(item => item.command_id);
  for (const command of selection.commands) {
    const resolved = resolveCommandArgv(configuration.config, command.command_id, decisions.extra_args[command.command_id] ?? []);
    if (!resolved.ok) {
      for (const item of resolved.diagnostics) diagnostics.push({ code: item.code, pointer: pointer('extra_args', command.command_id), message: item.message });
      continue;
    }
    if (!runIds.includes(command.command_id)) continue;
    try {
      run.push({ command_id: command.command_id, sequence: runIds.indexOf(command.command_id) + 1,
        line: renderCommand({ argv: resolved.argv, cwd: resolved.cwd, repositoryRoot: deps.root, platform: configuration.platform, shell }) });
    } catch (error) {
      if (error.code !== 'ERR_KORDRUN_RENDER') throw error;
      diagnostics.push({ code: 'render', pointer: pointer('commands', command.command_id), message: error.message });
    }
  }
  if (diagnostics.length) return { result: diagnosticsResult(diagnostics) };
  // m4: run lines in route order, so position, sequence and the execution order verify run records always agree.
  run.sort((a, b) => a.sequence - b.sequence);
  const applicableManual = new Set(decisions.manual_acceptance.filter(item => item.applies).map(item => item.id));
  const template = {
    schema_version: 2, kind: EVIDENCE_KIND, task_id: configuration.task.id, project_id: entry.resolution.project_id,
    configuration: reference,
    content: { manifest_path: null, fingerprint: null, after_manifest_path: null },
    shell, shell_detail: null, decisions, selection,
    prior: prior ? { path: prior.path, sha256: prior.sha256 } : null,
    execution_context: context,
    route,
    results: runIds.map((id, index) => ({ command_id: id, sequence: index + 1, exit_status: null, outcome: 'not-run', summary: null, counts: null })),
    reused_results: computed.reused_results,
    review_only_results: selection.review_only.map(id => ({ rule_id: id, outcome: 'pending', reviewer: null, note: null })),
    manual: decisions.manual_acceptance.map(item => ({ id: item.id, status: applicableManual.has(item.id) ? 'pending' : 'not-applicable', evidence_path: null })),
    additional_checks: [], device: null,
  };
  const warnings = [];
  if (entry.resolution.platform && entry.resolution.platform !== configuration.platform) {
    warnings.push('the latest resolution was recorded on ' + entry.resolution.platform + '; its sources are unchanged, so the selection uses the live configuration for ' + configuration.platform);
  }
  const existing = evidenceForSnapshot(deps, configuration.taskPath, manifest.fingerprint);
  if (existing.length) warnings.push('existing-evidence-for-snapshot: ' + existing.join(', ') + ' already record(s) the current content fingerprint; consider --prior instead of running again');
  const { summary, explanations } = routeExplanations(route);
  return { plan: { decisions, selection, effective, entry, reference, context, prior, manifest, route, reused_results: computed.reused_results,
    run, template, warnings, summary, explanations, existing } };
}

/** verify select output (version 2) from a plan. */
function selectOutputV2(plan) {
  const { selection, route, summary, explanations, manifest, template, run, warnings } = plan;
  return {
    output: { kind: 'kordrun-verification-selection', configured: true, selection, route, route_summary: summary, explanations,
      content_fingerprint: manifest.fingerprint, evidence_template: template, run, warnings },
    exitCode: 0,
  };
}

const USAGE = 'verify context <task-dir> | verify select <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] | verify check <task-dir> --evidence <file>';

/** CLI: verify context|select|check. Returns { output, exitCode }; usage errors are invalid input (exit 2). */
export async function verifyMain(args, deps) {
  const [action, ...rest] = args;
  let parsed;
  try {
    parsed = parseArgs({ args: rest, allowPositionals: true, strict: true, options: {
      decisions: { type: 'string' }, shell: { type: 'string' }, evidence: { type: 'string' }, prior: { type: 'string' }, context: { type: 'string' } } });
  } catch (error) { return diagnosticsResult([{ code: 'usage', pointer: '', message: String(error.message).split(/\r?\n/)[0] + '; usage: ' + USAGE }]); }
  const { values, positionals } = parsed;
  const allowed = { context: [], select: ['decisions', 'shell', 'prior', 'context'], check: ['evidence'] }[action];
  if (!allowed || positionals.length !== 1 || Object.keys(values).some(key => !allowed.includes(key))) {
    return diagnosticsResult([{ code: 'usage', pointer: '', message: 'usage: ' + USAGE }]);
  }
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (action === 'check') {
    if (!values.evidence) return diagnosticsResult([{ code: 'usage.evidence', pointer: '', message: '--evidence <file> is required' }]);
    return checkEvidence(taskPath, values.evidence, deps, { configuration });
  }
  if (!configuration.configured) {
    const output = action === 'context'
      ? { kind: 'kordrun-verification-context', configured: false, configuration: NOT_RECORDED, guidance: GUIDANCE }
      : { kind: 'kordrun-verification-selection', configured: false, configuration: NOT_RECORDED, guidance: GUIDANCE };
    return { output, exitCode: 0 };
  }
  if (configuration.state === 'changed-unresolved') return changedUnresolved(configuration);
  if (action === 'context') return { output: contextOutput(configuration), exitCode: 0 };
  return select(configuration, deps, values);
}
