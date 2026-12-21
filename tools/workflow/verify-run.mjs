// verify run (plan revision 2, criteria 15-24): one runtime call that plans exactly like verify select (planVerification),
// executes only the route's run lines sequentially through the declared shell, captures scrubbed output tails, writes
// schema 3 evidence and checks it with verify check. Version 2 configurations only; unconfigured tasks run nothing.
// Processes are started only through the injected deps.runLine / deps.resolveShell (process-runner.mjs); this module
// never imports child_process. Files are written only through deps.writeTaskFile / deps.makeTaskDir.
//
// Evidence layout (task-relative): evidence/NNN-content.json (manifest, before any command), evidence/NNN-run/state.json
// (run identity), evidence/NNN-run/SS-<id>.json (per-command result, written when it finishes), .stdout.txt/.stderr.txt
// (scrubbed tails), evidence/NNN-after-content.json (only when content changed), evidence/NNN-verification.json (last).
import { createHash } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { isAbsolute, relative, resolve } from 'node:path';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { EXECUTION_RUNNER, checkEvidence, decodeText, evidenceSha256, evidenceShapeDiagnostics, inputErrorCode, isV2Family, leakPointers, planVerification,
  readJsonInput } from './verification.mjs';
import { createOutputDiagnostics } from './output-diagnostics.mjs';
import { acquireResource, activeRun, activeWriterDispatches, parseWaitMinutes, localHostHash, releaseResource, requestKey, updateResource, writeRequest } from './verify-coordination.mjs';

const KIND = 'kordrun-verification-run';
const STATE_KIND = 'kordrun-verification-run-state';
const NOT_RECORDED = 'configuration not recorded';
const GUIDANCE = 'No configuration applies to this task: follow the project instructions and the unconfigured test-skill path; verify run executes nothing.';
const CHANGED_NOTE = 'configuration changed since the last resolution';
const USAGE = 'verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] [--annotations <file>] [--timeout-minutes <n>] [--wait-minutes <n>] [--rerun --reason <text>]';
/** Committed tail per stream (after scrubbing) and the raw bytes kept for scrubbing (tail plus a margin for replacements). */
export const OUTPUT_TAIL_BYTES = 64 * 1024;
const CAPTURE_BYTES = OUTPUT_TAIL_BYTES + 8 * 1024;
export const WITHHELD_TEXT = '<withheld: leak check>\n';
const DEFAULT_TIMEOUT_MINUTES = 60;
const MAX_TIMEOUT_MINUTES = 1440;
const ANNOTATION_KEYS = ['review_only_results', 'manual', 'additional_checks', 'device'];
const MAX_RESULT_FILE = 256 * 1024;

const sha256 = value => createHash('sha256').update(value).digest('hex');
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
/** Canonical JSON: sorted object keys, no whitespace (the decisions and context identity hashes). */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isObject(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value);
}
const pad = (value, width = 3) => String(value).padStart(width, '0');
const iso = ms => new Date(ms).toISOString();
const diagnosticsResult = diagnostics => ({ output: { kind: 'kordrun-diagnostics', diagnostics }, exitCode: 2 });
const usage = message => diagnosticsResult([{ code: 'usage', pointer: '', message }]);
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const json = value => JSON.stringify(value, null, 2) + '\n';

// ---------------------------------------------------------------------------------------------------------
// Scrubbing (section 2.6): tokens, secret environment values, repository root, temp, home, user name, host name; then the
// last 64 KiB and a fail-closed leak check.

const escapeRegExp = text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const SECRET_NAME = /TOKEN|SECRET|PASSWORD|KEY/i;
const TOKEN_PATTERNS = [/\bgh[opsur]_[A-Za-z0-9]{10,}/g, /\bgithub_pat_[A-Za-z0-9_]{10,}/g, /\bnpm_[A-Za-z0-9]{10,}/g, /\bBearer\s+[A-Za-z0-9._~+/=-]{6,}/g];

/** Every spelling of an absolute directory: native, real paths, forward and back slashes, JSON-escaped and MSYS /c/ forms. */
function pathForms(base) {
  const bases = new Set();
  if (typeof base !== 'string' || base.length < 3) return { forms: [], insensitive: false };
  bases.add(base);
  try { bases.add(realpathSync(base)); bases.add(realpathSync.native(base)); } catch { /* keep the given form */ }
  const forms = new Set();
  let insensitive = false;
  for (const value of bases) {
    const trimmed = value.replace(/[\\/]+$/, '');
    if (trimmed.length < 3) continue;
    const windows = /^[A-Za-z]:[\\/]/.test(value) || /^[\\/]{2}[^\\/]/.test(value);
    insensitive ||= windows;
    const slash = trimmed.replaceAll('\\', '/'), back = trimmed.replaceAll('/', '\\');
    for (const form of [trimmed, slash, back, back.replaceAll('\\', '\\\\')]) forms.add(form);
    const drive = trimmed.match(/^([A-Za-z]):/);
    if (drive) { forms.add('/' + drive[1].toLowerCase() + slash.slice(2)); forms.add('/' + drive[1].toUpperCase() + slash.slice(2)); }
  }
  return { forms: [...forms].sort((a, b) => b.length - a.length), insensitive };
}

/**
 * The scrubber for one run. machine (tests plant values here): { home, tmp, user, host, env }; defaults from node:os and
 * process.env. Returns { scrub(text), residual(text) } where residual reports whether any planted value survived.
 */
export function makeScrubber(root, machine = {}) {
  const env = machine.env ?? process.env;
  let user = machine.user;
  if (user === undefined) { try { user = userInfo().username; } catch { user = null; } }
  const host = machine.host === undefined ? (() => { try { return hostname(); } catch { return null; } })() : machine.host;
  const rules = [];
  for (const pattern of TOKEN_PATTERNS) rules.push({ regex: pattern, replace: '<redacted>' });
  const secrets = Object.entries(env ?? {}).filter(([name, value]) => SECRET_NAME.test(name) && typeof value === 'string' && value.length >= 6)
    .sort((a, b) => b[1].length - a[1].length);
  for (const [name, value] of secrets) rules.push({ regex: new RegExp(escapeRegExp(value), 'g'), replace: '<redacted:' + name + '>' });
  const literal = [];
  for (const [base, label] of [[root, '<repo>'], [machine.tmp ?? tmpdir(), '<tmp>'], [machine.home ?? homedir(), '<home>']]) {
    const { forms, insensitive } = pathForms(base);
    for (const form of forms) { rules.push({ regex: new RegExp(escapeRegExp(form), insensitive ? 'gi' : 'g'), replace: label }); literal.push({ form, insensitive }); }
  }
  const words = [];
  for (const [value, label] of [[user, '<user>'], [host, '<host>']]) {
    if (typeof value !== 'string' || value.length < 3) continue;
    const regex = new RegExp('(?<![A-Za-z0-9_])' + escapeRegExp(value) + '(?![A-Za-z0-9_])', 'gi');
    rules.push({ regex, replace: label });
    words.push(regex);
  }
  return {
    scrub(text) { let value = text; for (const rule of rules) value = value.replace(rule.regex, rule.replace); return value; },
    residual(text) {
      const lowerText = text.toLowerCase();
      if (TOKEN_PATTERNS.some(pattern => new RegExp(pattern.source).test(text))) return true;
      if (secrets.some(([, value]) => text.includes(value))) return true;
      if (literal.some(item => (item.insensitive ? lowerText.includes(item.form.toLowerCase()) : text.includes(item.form)))) return true;
      return words.some(regex => new RegExp(regex.source, 'i').test(text));
    },
  };
}

function decodeLenient(buffer) {
  try { return decodeText(buffer); } catch { return new TextDecoder('utf-8').decode(buffer); }
}
/** Last `limit` UTF-8 bytes of a text, cut at a character boundary. */
function lastBytes(text, limit) {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length <= limit) return text;
  let start = bytes.length - limit;
  while (start < bytes.length && (bytes[start] & 0xc0) === 0x80) start++;
  return bytes.subarray(start).toString('utf8');
}

/** One captured stream -> { text (file content), entry fields except path }. */
export function scrubStream(captured, scrubber, root) {
  let text = scrubber.scrub(decodeLenient(captured.tail ?? Buffer.alloc(0)));
  let truncated = Boolean(captured.truncated);
  if (Buffer.byteLength(text, 'utf8') > OUTPUT_TAIL_BYTES) { text = lastBytes(text, OUTPUT_TAIL_BYTES); truncated = true; }
  // A cut tail starts mid-line: drop that partial first line so no partial path or token survives at the boundary.
  if (truncated) { const newline = text.indexOf('\n'); text = newline === -1 ? '' : text.slice(newline + 1); }
  const withheld = leakPointers(text, root).length > 0 || scrubber.residual(text);
  if (withheld) text = WITHHELD_TEXT;
  return { text, withheld, entry: { sha256: evidenceSha256(text), raw_sha256: captured.raw_sha256, bytes: captured.bytes, truncated, withheld } };
}

/** The scrubbed last non-empty output line (stdout first, then stderr), at most 200 characters; null when any stream is withheld (plan 2.6). */
function summaryOf(streams, root, scrubber) {
  if (streams.some(stream => stream.withheld)) return null;
  for (const stream of streams) {
    const line = stream.text.split(/\r?\n/).map(item => item.replace(/\u001b\[[0-9;]*[A-Za-z]|[\u0000-\u0008\u000b-\u001f\u007f]/g, '').trim()).filter(Boolean).at(-1);
    if (!line) continue;
    const value = line.slice(0, 200);
    if (value.trim() && !leakPointers(value, root).length && !scrubber.residual(value)) return value;
    return null;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Annotations (section 2.3)

function readAnnotations(deps, file, plan) {
  let input;
  try { input = readJsonInput(deps, file); } catch (error) {
    return { diagnostics: [{ code: 'annotations.read', pointer: '', message: 'the annotations file cannot be read as JSON (' + inputErrorCode(error) + ')' }] };
  }
  const diagnostics = [];
  if (!isObject(input)) return { diagnostics: [{ code: 'annotations.shape', pointer: '', message: 'annotations must be an object with a subset of ' + ANNOTATION_KEYS.join(', ') }] };
  for (const key of Object.keys(input)) if (!ANNOTATION_KEYS.includes(key)) diagnostics.push({ code: 'annotations.unknown-field', pointer: '/' + key, message: 'unknown annotations field ' + JSON.stringify(key) });
  for (const at of leakPointers(input, deps.root)) diagnostics.push({ code: 'annotations.absolute-path', pointer: at, message: 'contains an absolute path, the repository root, or the home or temporary directory; record repository- or task-relative text only' });
  if (diagnostics.length) return { diagnostics };
  const parts = {};
  for (const key of ANNOTATION_KEYS) parts[key] = Object.hasOwn(input, key) ? input[key] : plan.template[key];
  // The existing shape and device rules, applied to a template that carries these parts.
  const candidate = { ...plan.template, content: { manifest_path: 'evidence/000-content.json', fingerprint: plan.manifest.fingerprint, after_manifest_path: null }, ...parts };
  const relevant = item => item.code === 'device.shape' || ANNOTATION_KEYS.some(key => item.pointer === '/' + key || item.pointer.startsWith('/' + key + '/'));
  diagnostics.push(...evidenceShapeDiagnostics(candidate).filter(relevant));
  if (!diagnostics.length) {
    const reviewIds = parts.review_only_results.map(item => item.rule_id);
    const expected = plan.selection.review_only;
    if (reviewIds.length !== expected.length || new Set(reviewIds).size !== reviewIds.length || expected.some(id => !reviewIds.includes(id))) {
      diagnostics.push({ code: 'annotations.review-only-coverage', pointer: '/review_only_results', message: 'review_only_results need exactly one entry per applicable review-only rule: ' + (expected.join(', ') || '(none)') });
    }
    const manualIds = parts.manual.map(item => item.id).sort();
    const known = plan.decisions.manual_acceptance.map(item => item.id).sort();
    if (!isDeepStrictEqual(manualIds, known)) diagnostics.push({ code: 'annotations.manual-coverage', pointer: '/manual', message: 'manual needs exactly one entry per decided manual acceptance ID: ' + (known.join(', ') || '(none)') });
  }
  return { diagnostics, parts };
}

// ---------------------------------------------------------------------------------------------------------
// Run directories: identity, resume and allocation

const readJson = (deps, taskPath, rel, maxBytes = MAX_RESULT_FILE) => JSON.parse(decodeText(deps.readTaskFile(taskPath, rel, { maxBytes })));
const resultName = (sequence, id) => pad(sequence, 2) + '-' + id;

/** Completed per-command results of an interrupted run, as a prefix of run_order; null when they cannot be trusted. */
function completedPrefix(deps, taskPath, runDir, order) {
  const names = new Set(deps.listTaskDir(taskPath, runDir));
  const done = [];
  let gap = false;
  for (const [index, id] of order.entries()) {
    const name = resultName(index + 1, id) + '.json';
    if (!names.has(name)) { gap = true; continue; }
    if (gap) return null;
    let entry;
    try { entry = readJson(deps, taskPath, runDir + '/' + name); } catch { return null; }
    if (!isObject(entry) || entry.command_id !== id || entry.sequence !== index + 1 || !isObject(entry.stdout) || !isObject(entry.stderr)) return null;
    for (const stream of [entry.stdout, entry.stderr]) {
      try { if (evidenceSha256(deps.readTaskFile(taskPath, stream.path, { maxBytes: 1024 * 1024 })) !== stream.sha256) return null; } catch { return null; }
    }
    done.push(entry);
  }
  return done;
}

/** state.json of one run directory, or null when it is missing or unreadable. */
function readState(deps, taskPath, runDir) {
  try { const state = readJson(deps, taskPath, runDir + '/state.json'); return state?.kind === STATE_KIND ? state : null; } catch { return null; }
}
const defaultAlive = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};

/** Run directories that any run's state.json lists as abandoned (an earlier call confirmed them not running). */
function abandonedEarlier(deps, taskPath, names) {
  const earlier = new Set();
  for (const name of names.filter(item => /^[0-9]{3,6}-run$/.test(item))) {
    for (const item of readState(deps, taskPath, 'evidence/' + name)?.abandoned ?? []) if (typeof item === 'string') earlier.add(item);
  }
  return earlier;
}

/**
 * M1: an unfinished run whose recorded runner process or active command process is still alive. A retry then refuses
 * (run-in-progress) or waits (--wait-minutes) and runs nothing meanwhile. A reused process ID can make this conservative;
 * it never lets two runs overlap. R1: a run that an earlier call abandoned is never checked again. F3: a command whose
 * status is 'unknown' yields { unknown: true, ... } and verify run refuses with run-status-unknown. The rules live in
 * verify-coordination.mjs (activeRun), shared with the recorder's writer-dispatch gate.
 */
function runInProgress(deps, taskPath, names, ownPid) {
  const alive = deps.processAlive ?? defaultAlive;
  return activeRun({ list: rel => (rel === 'evidence' ? names : deps.listTaskDir(taskPath, rel)), read: rel => deps.readTaskFile(taskPath, rel, { maxBytes: MAX_RESULT_FILE }) },
    alive, { ownPid });
}

/**
 * Whether an interrupted run's state belongs to this request. S4 (issue #22): with a recorded request key the decisions hash
 * (which counts reason and rationale text) is left out, so a reworded retry of the same request resumes the run; every other
 * identity part must still be equal. A state without a request key (an older runtime) needs the whole identity.
 */
function sameRun(state, identity, key) {
  if (isDeepStrictEqual(state.identity, identity)) return true;
  if (key === null || state.request_key !== key || !isObject(state.identity)) return false;
  const { decisions_sha256: ignoredState, ...recorded } = state.identity;
  const { decisions_sha256: ignoredCurrent, ...current } = identity;
  return isDeepStrictEqual(recorded, current);
}

/**
 * Interrupted runs (a run directory without its verification file): the resumable one, and the runs this call abandons.
 * A run already listed as abandoned in any run's state.json was abandoned by an earlier call: it is neither listed again
 * (m5) nor resumed (R1: runInProgress no longer watches it), and it stays on disk, untouched.
 */
function scanRuns(deps, taskPath, identity, key = null) {
  const names = deps.listTaskDir(taskPath, 'evidence');
  const present = new Set(names);
  const runs = names.filter(name => /^[0-9]{3,6}-run$/.test(name));
  const earlier = abandonedEarlier(deps, taskPath, names);
  const incomplete = runs.filter(name => !present.has(name.replace(/-run$/, '-verification.json'))).sort((a, b) => Number.parseInt(b, 10) - Number.parseInt(a, 10));
  let resume = null;
  const abandoned = [];
  for (const name of incomplete) {
    const runDir = 'evidence/' + name;
    if (earlier.has(runDir)) continue;
    if (!resume) {
      const state = readState(deps, taskPath, runDir);
      const number = name.replace(/-run$/, '');
      if (state && sameRun(state, identity, key) && present.has(number + '-content.json')) {
        const done = completedPrefix(deps, taskPath, runDir, identity.run_order);
        if (done) { resume = { number, runDir, state, done }; continue; }
      }
    }
    abandoned.push(runDir);
  }
  return { resume, abandoned: abandoned.sort(), names };
}

/** Allocate the next NNN with an exclusive directory creation (NNN above every numbered evidence entry). */
function allocate(deps, taskPath, names) {
  let next = Math.max(0, ...names.map(name => name.match(/^([0-9]{3,6})-/)).filter(Boolean).map(match => Number.parseInt(match[1], 10))) + 1;
  for (let attempt = 0; attempt < 20; attempt++, next++) {
    const number = pad(next);
    try { deps.makeTaskDir(taskPath, 'evidence/' + number + '-run', { exclusive: true }); return number; } catch (error) {
      if (error?.code !== 'EEXIST') throw error;
    }
  }
  throw new Error('could not allocate a verification run directory');
}

// ---------------------------------------------------------------------------------------------------------
// Admission lock (F001 F1). One exclusive file, evidence/verify-run.lock, holds {pid, token, acquired_at} while one call
// runs the completed-evidence recheck, the active-run and run-status-unknown checks, scanRuns and the claim of a new or
// interrupted run. It is removed before the first command starts and on every return or throw inside admission; commands
// never run under it. A second call waits (polling) while the holder is alive and then refuses run-in-progress.
// Follow-up F001 RF2: the runtime `record` command takes the same lock for a new writer dispatch (acquireAdmissionSync), so
// writer-dispatch admission and verify run admission are mutually exclusive. Lock order: the task write lock, then this lock;
// verify run never takes the task write lock.

const LOCK_REL = 'evidence/verify-run.lock';
const LOCK_KIND = 'kordrun-verify-run-admission-lock';
const LOCK_WAIT_MS = 60_000;
const LOCK_POLL_MS = 100;
/** An unreadable, empty or malformed lock seen continuously this long is stale (its writer died between create and write). */
const LOCK_INVALID_STALE_MS = 5_000;
/** Admission never takes this long; an older lock is stale even when its PID now belongs to another process. */
const LOCK_MAX_AGE_MS = 10 * 60_000;
/** Serializes the recovery of a stale lock (breakStaleLock); held for a few file operations only. */
const BREAK_REL = LOCK_REL + '.break';
const BREAK_KIND = 'kordrun-verify-run-admission-lock-break';
const BREAK_MAX_AGE_MS = 30_000;
const sleep = ms => new Promise(done => setTimeout(done, ms));

/** A marker file's parsed content, null when it does not exist, or 'invalid' (empty, unreadable or not of `kind`). */
function readMarker(deps, taskPath, rel, kind) {
  if (!deps.taskFileExists(taskPath, rel)) return null;
  try {
    const marker = readJson(deps, taskPath, rel, 4096);
    return marker?.kind === kind && Number.isSafeInteger(marker.pid) && typeof marker.token === 'string' && Number.isFinite(marker.acquired_ms) ? marker : 'invalid';
  } catch { return deps.taskFileExists(taskPath, rel) ? 'invalid' : null; }
}
const readLock = (deps, taskPath) => readMarker(deps, taskPath, LOCK_REL, LOCK_KIND);
/** A marker that no live process holds: a dead or reused holder PID, our own PID (a predecessor's), or older than maxAgeMs. */
function markerStale(deps, marker, ownPid, maxAgeMs) {
  const alive = deps.processAlive ?? defaultAlive;
  return marker.pid === ownPid || alive(marker.pid) !== true || Date.now() - marker.acquired_ms > maxAgeMs;
}
const lockStale = (deps, lock, ownPid) => markerStale(deps, lock, ownPid, LOCK_MAX_AGE_MS);
/** Whether an 'invalid' marker has now been seen continuously for LOCK_INVALID_STALE_MS (first-seen times kept in `seen`). */
function invalidLongEnough(seen, rel) {
  seen[rel] ??= Date.now();
  return Date.now() - seen[rel] >= LOCK_INVALID_STALE_MS;
}
/** A lock marker; the recorder's admission adds holder: "record" (readers ignore it; liveness is by PID and age). */
const marker = (kind, pid, token, extra = {}) => { const ms = Date.now(); return json({ schema_version: 1, kind, pid, token, acquired_ms: ms, acquired_at: iso(ms), ...extra }); };

/**
 * Recover the stale lock that was judged stale (`judged`: its content, or 'invalid'). Recoverers are serialized by an
 * exclusively created evidence/verify-run.lock.break. Under it the lock is read again and moved aside (then deleted) only
 * when it is still the very lock judged stale: the same token, or still invalid. While a stale lock exists nobody can
 * create a new one, its dead holder cannot release it, and no other recoverer can move it, so the moved file is always
 * the one judged stale. The caller then retries acquisition by exclusive creation. Returns true when the caller should
 * retry at once, false when it should poll (another recoverer holds the break file).
 * A break file whose holder ended (dead PID, older than BREAK_MAX_AGE_MS, or invalid for 5 s) is removed after reading it
 * again (same token, or still invalid). Remaining limit: if two calls judge the same break file stale at once, the second
 * removal can hit a break file the first has just created; that needs a process that died inside the break section,
 * which lasts a few file operations.
 */
function breakStaleLock(deps, taskPath, ownPid, judged, seen) {
  const token = ownPid + '-break-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  try { deps.createTaskFile(taskPath, BREAK_REL, marker(BREAK_KIND, ownPid, token)); } catch (error) {
    if (error?.code !== 'EEXIST') return false;
    const other = readMarker(deps, taskPath, BREAK_REL, BREAK_KIND);
    if (other === null) { delete seen[BREAK_REL]; return true; }
    const stale = other === 'invalid' ? invalidLongEnough(seen, BREAK_REL) : (delete seen[BREAK_REL], markerStale(deps, other, ownPid, BREAK_MAX_AGE_MS));
    if (!stale) return false;
    const again = readMarker(deps, taskPath, BREAK_REL, BREAK_KIND);
    if (other === 'invalid' ? again === 'invalid' : again !== null && again !== 'invalid' && again.token === other.token) {
      try { deps.removeTaskFile(taskPath, BREAK_REL); } catch { /* busy: polled again */ }
    }
    delete seen[BREAK_REL];
    return false;
  }
  try {
    const current = readLock(deps, taskPath);
    const same = current !== null && (judged === 'invalid' ? current === 'invalid' : current !== 'invalid' && current.token === judged.token);
    if (same) {
      const aside = LOCK_REL + '.stale-' + ownPid + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
      deps.moveTaskFile(taskPath, LOCK_REL, aside);
      try { deps.removeTaskFile(taskPath, aside); } catch { /* left behind under its unique name; never read again */ }
    }
    return true;
  } catch { return false; } finally {
    const mine = readMarker(deps, taskPath, BREAK_REL, BREAK_KIND);
    if (mine !== null && mine !== 'invalid' && mine.token === token) { try { deps.removeTaskFile(taskPath, BREAK_REL); } catch { /* recovered later by the same rule */ } }
  }
}
/**
 * Acquire the admission lock. Returns { token } or { refused: { admission, holder_pid, waited_ms } } when a live holder kept
 * it for the whole wait (deps.admissionWaitMs, default 60 s; deps.admissionPollMs, default 100 ms).
 */
async function acquireAdmission(deps, taskPath, ownPid, { waitMs = deps.admissionWaitMs ?? LOCK_WAIT_MS } = {}) {
  const pollMs = deps.admissionPollMs ?? LOCK_POLL_MS;
  const started = Date.now();
  const token = ownPid + '-' + started.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const seen = {};
  let holder = null, busySince = null;
  const platform = deps.platform ?? process.platform;
  const busyLimitMs = deps.publishBusyLimitMs ?? LOCK_WAIT_MS;
  for (;;) {
    const attempt = admissionAttempt(deps, taskPath, ownPid, token, seen);
    if (attempt.acquired) return { token };
    if (attempt.error) {
      // F002 m2: at publication (unbounded wait, every command already ran) a Windows lock file that is briefly busy or
      // delete-pending (EPERM, EACCES, EBUSY) is polled instead of failing the owner, but only on Windows and only while
      // these errors have lasted less than LOCK_WAIT_MS (deps.publishBusyLimitMs in tests); then the original error is
      // thrown. The claim stays with the owner's PID, so once the owner has exited a retry resumes and publishes with
      // nothing executed again. Admission (bounded wait) fails on these errors at once, before anything ran.
      const busy = waitMs === Infinity && platform === 'win32' && ['EPERM', 'EACCES', 'EBUSY'].includes(attempt.error?.code);
      if (busy) {
        busySince ??= Date.now();
        if (Date.now() - busySince < busyLimitMs) { await sleep(pollMs); continue; }
      }
      throw attempt.error;
    }
    busySince = null;
    if (attempt.holder !== undefined) holder = attempt.holder;
    if (attempt.retry) continue;
    if (Date.now() - started >= waitMs) return { refused: { admission: true, holder_pid: holder, waited_ms: Date.now() - started } };
    await sleep(pollMs);
  }
}
/**
 * One admission attempt, shared by verify run (acquireAdmission) and the recorder's writer-dispatch admission
 * (acquireAdmissionSync): create the lock exclusively, or read the existing one and recover it when it is stale.
 * Returns { acquired: true }, { error } for a creation error other than EEXIST, or { retry, holder } (retry: try again at once).
 */
function admissionAttempt(deps, taskPath, ownPid, token, seen, extra = {}) {
  try {
    deps.createTaskFile(taskPath, LOCK_REL, marker(LOCK_KIND, ownPid, token, extra));
    return { acquired: true };
  } catch (error) {
    if (error?.code !== 'EEXIST') return { error };
  }
  const lock = readLock(deps, taskPath);
  if (lock === null) { delete seen[LOCK_REL]; return { retry: true }; }
  let stale, holder;
  if (lock === 'invalid') stale = invalidLongEnough(seen, LOCK_REL);
  else { delete seen[LOCK_REL]; holder = lock.pid; stale = lockStale(deps, lock, ownPid); }
  if (stale && breakStaleLock(deps, taskPath, ownPid, lock, seen)) { delete seen[LOCK_REL]; return { retry: true, holder }; }
  return { retry: false, holder };
}
/**
 * The recorder's side of the admission lock (follow-up F001 RF2). Writer-dispatch admission and verify run admission are
 * mutually exclusive through this one lock file: the runtime `record` command takes it, while it holds the task write lock,
 * for a new writer dispatch (ownership other than exactly ["READ ONLY"]), single or batched, from its verify-run check until
 * the record is written. Lock order: task write lock, then admission lock; verify run never takes the task write lock, so the
 * two never wait for each other in opposite orders. Synchronous (the recorder is synchronous): polls every pollMs (default 50)
 * for at most waitMs (default 2 s), recovering a stale lock (a dead recorder or verify run) by the same rule as verify run.
 * Returns { token } or { refused: { holder_pid, waited_ms } }; a creation error other than EEXIST is thrown.
 */
export function acquireAdmissionSync(deps, taskPath, ownPid, { waitMs = 2_000, pollMs = 50 } = {}) {
  const started = Date.now();
  const token = ownPid + '-record-' + started.toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const seen = {};
  let holder = null;
  deps.makeTaskDir(taskPath, 'evidence');
  for (;;) {
    const attempt = admissionAttempt(deps, taskPath, ownPid, token, seen, { holder: 'record' });
    if (attempt.acquired) return { token };
    if (attempt.error) throw attempt.error;
    if (attempt.holder !== undefined) holder = attempt.holder;
    if (attempt.retry) continue;
    if (Date.now() - started >= waitMs) return { refused: { holder_pid: holder, waited_ms: Date.now() - started } };
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, pollMs);
  }
}
/**
 * True while the lock file is still ours: a defensive check before verify run's claim and before the recorder writes a writer
 * dispatch (follow-up F001 N5); recovery only moves a lock judged stale.
 */
export const ownsAdmission = (deps, taskPath, token) => { const lock = readLock(deps, taskPath); return lock !== null && lock !== 'invalid' && lock.token === token; };
/** Remove the lock if it is still ours (verify run, and the recorder's writer-dispatch admission). */
export function releaseAdmission(deps, taskPath, token) {
  if (!ownsAdmission(deps, taskPath, token)) return;
  try { deps.removeTaskFile(taskPath, LOCK_REL); } catch { /* a later call recovers it once this process has ended */ }
}

/** Completed evidence for the content fingerprint, listed afresh under the lock (a call that finished meanwhile counts). */
function completedEvidence(deps, taskPath, fingerprint, known) {
  const found = new Set(known);
  for (const name of deps.listTaskDir(taskPath, 'evidence')) {
    if (!/^[0-9]{3,6}-verification\.json$/.test(name) || found.has('evidence/' + name)) continue;
    try { if (readJson(deps, taskPath, 'evidence/' + name, 2 * 1024 * 1024)?.content?.fingerprint === fingerprint) found.add('evidence/' + name); } catch { /* not evidence */ }
  }
  return [...found].sort();
}

// ---------------------------------------------------------------------------------------------------------
// Output

/** The printed part of a command's output digest (output-diagnostics.mjs): counts, duration and failures; null without one. */
const compactDiagnostics = digest => (isObject(digest) ? { counts: digest.counts ?? null, duration_ms: digest.duration_ms ?? null, failures: Array.isArray(digest.failures) ? digest.failures : [] } : null);
/** digests: Map command_id -> output digest of the commands this call has the per-command entries of (absent: null). */
function commandsOutput(route, execution, results, reused, digests = new Map()) {
  return route.map(item => {
    if (item.action === 'run') {
      const ran = execution.find(entry => entry.command_id === item.command_id);
      const result = results.find(entry => entry.command_id === item.command_id);
      return { command_id: item.command_id, action: 'run', outcome: result?.outcome ?? null, duration_ms: ran?.duration_ms ?? null,
        stdout_path: ran?.stdout.path ?? null, stderr_path: ran?.stderr.path ?? null, diagnostics: compactDiagnostics(digests.get(item.command_id)) };
    }
    const result = item.action === 'reused' ? reused.find(entry => entry.command_id === item.command_id)?.result : null;
    return { command_id: item.command_id, action: item.action, outcome: result?.outcome ?? null, duration_ms: null, stdout_path: null, stderr_path: null, diagnostics: null };
  });
}
/** The finished digest of one command, or null when there is none or it fails (the digest never affects the run). */
function digestOf(digest) {
  if (!digest) return null;
  try { return digest.finish(); } catch { return null; }
}
/** results[].counts: the digest's counts (an object) or null; entries resumed from an older run have no digest. */
const countsOf = digest => (isObject(digest) && isObject(digest.counts) ? { ...digest.counts } : null);
/**
 * isRepoFile for the output digest: a regular file whose real path is inside the real repository root (deps.isRepoFile
 * replaces it in tests).
 */
function repoFileCheck(root) {
  let realRoot = null;
  try { realRoot = realpathSync.native(root); } catch { realRoot = null; }
  return rel => {
    if (realRoot === null) return false;
    try {
      const full = resolve(root, rel);
      if (!statSync(full).isFile()) return false;
      const inside = relative(realRoot, realpathSync.native(full));
      return inside !== '' && !inside.startsWith('..') && !isAbsolute(inside);
    } catch { return false; }
  };
}
function checkSummary(check) {
  if (check?.kind !== 'kordrun-verification-check') {
    return { status: null, verdict: null, device_status: null, route_summary: null, pending: null, diagnostics: check?.diagnostics ?? [{ code: check?.code ?? 'check-failed', pointer: '', message: check?.message ?? 'verify check did not accept the evidence' }] };
  }
  return { status: check.status, verdict: check.verdict, device_status: check.device_status ?? null, route_summary: check.route_summary ?? null, pending: check.pending };
}

// ---------------------------------------------------------------------------------------------------------
// Coordination (issue #22): request key, joins, rerun accounting, coordination file.

const COORDINATION_KIND = 'kordrun-verify-coordination';
const JOIN_KIND = 'kordrun-verify-join';
const WAIT_POLL_MS = 250;
const MAX_REASON = 500;
const readOnly = event => Array.isArray(event?.ownership) && event.ownership.length === 1 && event.ownership[0] === 'READ ONLY';
/** The request key of one evidence file (version 2 family), from its own recorded inputs. label undefined: its own shell_detail. */
function evidenceKey(evidence, label) {
  if (!isObject(evidence) || !isObject(evidence.configuration)) return null;
  const argv = new Map((evidence.selection?.commands ?? []).map(item => [item?.command_id, item?.argv_sha256 ?? null]));
  const order = Array.isArray(evidence.route) ? evidence.route.filter(item => item?.action === 'run').map(item => item.command_id) : [];
  return requestKey({ decisions: evidence.decisions, fingerprint: evidence.content?.fingerprint ?? null, configuration: evidence.configuration, shell: evidence.shell,
    shellExecutable: label === undefined ? evidence.shell_detail ?? null : label, platform: evidence.configuration.platform ?? null, prior: evidence.prior ?? null,
    context: evidence.execution_context ?? null, annotations: Object.fromEntries(ANNOTATION_KEYS.map(key => [key, evidence[key] ?? null])),
    commands: order.map(id => ({ command_id: id, argv_sha256: argv.get(id) ?? null })) });
}
const failedEvidence = evidence => !isObject(evidence) || Boolean(evidence.content?.after_manifest_path) || !Array.isArray(evidence.results) ||
  evidence.results.some(item => item?.outcome !== 'passed');

/**
 * Earlier command starts of the task (rerun accounting), oldest first: [{ number, run_dir, evidence_path, fingerprint,
 * request_key, command_id, argv_sha256, invalidated, interrupted }]. A run without evidence counts its finished commands
 * and the command its state still lists as active (started, never finished).
 */
function executionHistory(deps, taskPath, names, skipRunDir) {
  const present = new Set(names);
  const history = [];
  const runs = names.filter(name => /^[0-9]{3,6}-run$/.test(name)).sort((a, b) => Number.parseInt(a, 10) - Number.parseInt(b, 10));
  for (const name of runs) {
    const runDir = 'evidence/' + name;
    if (runDir === skipRunDir) continue;
    const number = name.replace(/-run$/, '');
    const state = readState(deps, taskPath, runDir);
    let evidence = null;
    if (present.has(number + '-verification.json')) { try { evidence = readJson(deps, taskPath, 'evidence/' + number + '-verification.json', 2 * 1024 * 1024); } catch { evidence = null; } }
    const argvOf = id => state?.commands?.find(item => item?.command_id === id)?.argv_sha256 ?? evidence?.selection?.commands?.find(item => item?.command_id === id)?.argv_sha256 ?? null;
    const started = new Set();
    let files = [];
    try { files = deps.listTaskDir(taskPath, runDir); } catch { files = []; }
    for (const file of files) { const match = file.match(/^[0-9]{2}-(.+)\.json$/); if (match) started.add(match[1]); }
    if (!evidence && typeof state?.active?.command_id === 'string' && state.active.phase !== 'queued') started.add(state.active.command_id);
    for (const id of started) {
      history.push({ number, run_dir: runDir, evidence_path: evidence ? 'evidence/' + number + '-verification.json' : null, fingerprint: state?.identity?.fingerprint ?? evidence?.content?.fingerprint ?? null,
        request_key: state?.request_key ?? null, command_id: id, argv_sha256: argvOf(id), invalidated: Boolean(evidence?.content?.after_manifest_path), interrupted: !evidence });
    }
  }
  return history;
}

// ---------------------------------------------------------------------------------------------------------
// CLI

/**
 * verify run <task-dir> ... Returns { output, exitCode, sync? }. deps: the consumer deps of plugin-runtime (consumerDeps) plus
 * runLine and resolveShell (process-runner.mjs), optional now() in milliseconds and machine (scrub values for tests),
 * resourceLockDir (exclusive_group locks; without it groups are not locked), hostHash, coordinationPollMs, resourcePollMs.
 * The CLI supplies a factory so usage errors never need a store.
 */
export async function verifyRunMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: {
      decisions: { type: 'string' }, shell: { type: 'string' }, prior: { type: 'string' }, context: { type: 'string' }, annotations: { type: 'string' },
      'timeout-minutes': { type: 'string' }, 'wait-minutes': { type: 'string' }, rerun: { type: 'boolean' }, reason: { type: 'string' } } });
  } catch (error) { return usage(String(error.message).split(/\r?\n/)[0] + '; usage: ' + USAGE); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return usage('usage: ' + USAGE);
  let timeoutMinutes = DEFAULT_TIMEOUT_MINUTES;
  if (values['timeout-minutes'] !== undefined) {
    if (!/^[1-9][0-9]{0,3}$/.test(values['timeout-minutes']) || Number(values['timeout-minutes']) > MAX_TIMEOUT_MINUTES) {
      return usage('--timeout-minutes must be a whole number of minutes from 1 to ' + MAX_TIMEOUT_MINUTES);
    }
    timeoutMinutes = Number(values['timeout-minutes']);
  }
  const waitMinutes = parseWaitMinutes(values['wait-minutes']);
  if (waitMinutes === null) return usage('--wait-minutes must be a whole number of minutes from 0 to ' + MAX_TIMEOUT_MINUTES);
  const waitMs = waitMinutes * 60_000;
  if (values.rerun && values.reason === undefined) return usage('--rerun needs --reason <text> (1 to ' + MAX_REASON + ' characters): say what changed since the failed run');
  if (values.reason !== undefined && !values.rerun) return usage('--reason is only accepted with --rerun');
  if (values.reason !== undefined && (!values.reason.trim() || values.reason.length > MAX_REASON || /[\u0000-\u001f\u007f]/.test(values.reason))) {
    return usage('--reason must be 1 to ' + MAX_REASON + ' characters without control characters');
  }
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  if (typeof deps === 'function') deps = deps();
  const now = deps.now ?? Date.now;
  const callStartedMs = Date.now();
  const startedAtIso = iso(now());
  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (!configuration.configured) return { output: { kind: KIND, configured: false, configuration: NOT_RECORDED, guidance: GUIDANCE }, exitCode: 0 };
  if (configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', CHANGED_NOTE + '; run runtime resume ' + taskPath + ' first', { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  const planned = planVerification(configuration, deps, { decisions: values.decisions, shell: values.shell, prior: values.prior, context: values.context });
  if (!planned.ok) return planned.result;
  const plan = planned.plan;
  const shell = values.shell;
  let parts = Object.fromEntries(ANNOTATION_KEYS.map(key => [key, plan.template[key]]));
  if (values.annotations !== undefined) {
    const read = readAnnotations(deps, values.annotations, plan);
    if (read.diagnostics.length) return diagnosticsResult(read.diagnostics);
    parts = read.parts;
  }
  const warnings = plan.warnings.filter(item => !item.startsWith('existing-evidence-for-snapshot:'));
  const runOrder = plan.run.map(item => item.command_id);
  const selected = new Map(plan.selection.commands.map(item => [item.command_id, item]));
  const runCommands = runOrder.map(id => ({ command_id: id, argv_sha256: selected.get(id)?.argv_sha256 ?? null }));

  // Shell: resolved before anything is written; required only when something runs. Without completed evidence for this
  // snapshot nothing can be reused, so a missing shell refuses here, before the evidence directory or the lock exists.
  const resolved = deps.resolveShell(shell);
  const shellMissing = !resolved?.ok && runOrder.length > 0;
  const shellUnavailable = () => precondition('shell-unavailable', resolved?.message ?? 'the declared shell is not available', { shell });
  if (shellMissing && !plan.existing.length && !deps.listTaskDir(taskPath, 'evidence').some(name => /^[0-9]{3,6}-verification\.json$/.test(name))) return shellUnavailable();
  const label = resolved?.ok ? resolved.label : null;
  const ownPid = deps.pid ?? process.pid;
  const alive = deps.processAlive ?? defaultAlive;

  // Request key (issue #22): the decisions without their reason/rationale text, the inputs and the run order with argv hashes.
  const key = requestKey({ decisions: plan.decisions, fingerprint: plan.manifest.fingerprint, configuration: plan.reference, shell, shellExecutable: label,
    platform: configuration.platform, prior: plan.template.prior, context: plan.context, annotations: parts, commands: runCommands });
  const decisionsSha256 = sha256(canonicalJson(plan.decisions));
  const coordination = { request_key: key, request_path: null, coordination_path: null, waited_ms: 0, admission_wait_ms: 0, queued_ms: 0, group_waits: [],
    joined_requests: [], reruns: [], invalidation: null, writer_dispatch_during_run: false };
  /** Every configured call that reaches admission logs one request entry; its output gains the coordination field. */
  const finish = (result, runDirRel = null) => {
    const out = result.output;
    const isRefusal = out?.kind === 'kordrun-precondition';
    try {
      coordination.request_path = writeRequest(deps, taskPath, { request_type: 'run', request_key: key, decisions_sha256: decisionsSha256, status: isRefusal ? 'refused' : out?.status ?? null,
        code: isRefusal ? out.code : null, exit_code: result.exitCode, evidence_path: out?.evidence_path ?? null, run_dir: runDirRel, waited_ms: coordination.waited_ms,
        rerun_reason: values.reason ?? null, started_at: startedAtIso, finished_at: iso(now()) });
    } catch { coordination.request_path = null; }
    if (out && typeof out === 'object') out.coordination = { ...coordination };
    // Only admitted requests can have evidence to upload, including a failed check.
    return { ...result, sync: taskPath };
  };
  const taskRecords = () => (typeof deps.readTaskRecords === 'function' ? deps.readTaskRecords(taskPath, { tasksRoot: configuration.tasksRoot }) : []);
  // W1: the writer gate fails closed. Unreadable task records throw (a precondition at admission); only a caller that injects no
  // record reader at all (direct library use without consumer deps) skips the gate.
  const writerDispatches = () => activeWriterDispatches(taskRecords());

  // Admission (F001 F1) under the lock: recheck, writer gate, active-run checks, scan and claim. Released before any command
  // runs. With --wait-minutes n > 0 a call that meets an active run waits outside the lock and comes back through admission:
  // the same request key joins (a join file in the owner's run directory), a different one queues.
  deps.makeTaskDir(taskPath, 'evidence');
  const joinToken = ownPid + '-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 10);
  const joined = new Map(); // run_dir -> join file
  let claim;
  for (;;) {
    const admission = await acquireAdmission(deps, taskPath, ownPid);
    coordination.waited_ms = Date.now() - callStartedMs;
    if (admission.refused) {
      return finish(precondition('run-in-progress', 'another verify run or a writer dispatch record (process ' + (admission.refused.holder_pid ?? 'unknown') + ') holds the admission lock of this task; wait for it, then run verify run again',
        { ...admission.refused, request_key: key, same_request: null }));
    }
    let step;
    try {
      step = await admit(admission.token);
    } finally {
      releaseAdmission(deps, taskPath, admission.token);
    }
    coordination.waited_ms = Date.now() - callStartedMs;
    if (step.result) return finish(step.result);
    if (!step.wait) { claim = step; break; }
    await sleep(Math.max(1, Math.min(deps.coordinationPollMs ?? WAIT_POLL_MS, waitMs - (Date.now() - callStartedMs))));
  }
  coordination.admission_wait_ms = coordination.waited_ms;
  const { number, runDir, startedMs, done, status, idle, writeState, scan, rerunTarget, interruptedCommand } = claim;

  /** Admission under the lock: { result } for every early return, { wait } to wait outside the lock, otherwise the claim. */
  async function admit(token) {
    // already-verified / joined: completed evidence for the same snapshot and request key (listed afresh under the lock).
    let rerunTarget = null;
    for (const rel of completedEvidence(deps, taskPath, plan.manifest.fingerprint, plan.existing).reverse()) {
      let evidence;
      try { evidence = readJson(deps, taskPath, rel, 2 * 1024 * 1024); } catch { continue; }
      if (!isV2Family(evidence)) continue;
      const joinedRun = joined.has(evidence.execution?.run_dir);
      // Without a usable shell nothing can run; matching then uses the evidence's own shell executable label.
      if (!joinedRun && (!isDeepStrictEqual(evidence.configuration, plan.reference) || evidenceKey(evidence, label === null ? undefined : label) !== key)) continue;
      const checked = await checkEvidence(taskPath, rel, deps, { configuration });
      const check = checked.output;
      if (joinedRun) {
        // The owner's evidence and verdict; this call executed nothing.
        return { result: { output: { kind: KIND, configured: true, status: 'joined', evidence_path: rel, evidence_sha256: check?.evidence_sha256 ?? null, check: checkSummary(check),
          commands: commandsOutput(plan.route, evidence.execution?.commands ?? [], evidence.results ?? [], evidence.reused_results ?? []), abandoned_runs: [], warnings },
          exitCode: checked.exitCode === 0 ? 0 : checked.exitCode === 3 ? 3 : 1 } };
      }
      if (check?.kind !== 'kordrun-verification-check' || check.status !== 'current') continue;
      if (checked.exitCode === 0) {
        return { result: { output: { kind: KIND, configured: true, status: 'already-verified', evidence_path: rel, evidence_sha256: check.evidence_sha256, check: checkSummary(check),
          commands: commandsOutput(plan.route, evidence.execution?.commands ?? [], evidence.results, evidence.reused_results), abandoned_runs: [], warnings }, exitCode: 0 } };
      }
      if (!values.rerun) {
        return { result: precondition('failed-evidence-exists', rel + ' already records this snapshot and these inputs with verdict ' + check.verdict +
          '; fix the cause, or pass --rerun --reason <text> to execute again', { evidence_path: rel, verdict: check.verdict, device_status: check.device_status ?? null }) };
      }
      // Rerun limit: one explicit rerun per request key after a failure; after a failed explicit rerun a checkpoint and new inputs are needed.
      const previous = failedExplicitRerun();
      if (previous) {
        return { result: precondition('rerun-without-new-evidence', 'an explicit rerun of this request already failed (' + previous + '); record a checkpoint and change the inputs before running it again',
          { request_key: key, previous_rerun_evidence: previous }) };
      }
      rerunTarget = rel;
      break;
    }

    // Writer gate: no verify run while a recorded writer dispatch (ownership other than exactly ["READ ONLY"]) has no result.
    let writers;
    try { writers = writerDispatches(); } catch (error) {
      return { result: precondition('task-records-unreadable', 'the task records cannot be read, so verify run cannot confirm that no writer dispatch is active (' +
        String(error?.message ?? error).split(/\r?\n/)[0].slice(0, 200) + '); repair the records, then run verify run again', {}) };
    }
    if (writers.length) {
      const ids = writers.map(item => item.dispatch_id);
      return { result: precondition('writer-dispatch-active', 'dispatches ' + ids.join(', ') + ' can still write and have no result; wait for their results, or record a cancelled or failed result for each listed dispatch, then run verify run again',
        { dispatch_ids: ids, dispatches: writers, recovery: 'record a cancelled or failed result for each listed dispatch_id' }) };
    }

    // M1: an unfinished run whose runner or active command is still alive blocks this call; nothing runs.
    const busy = runInProgress(deps, taskPath, deps.listTaskDir(taskPath, 'evidence'), ownPid);
    if (busy?.unknown) {
      const { unknown, ...details } = busy;
      return { result: precondition('run-status-unknown', busy.run_dir + (busy.command_id ? ' (' + busy.command_id + ')' : '') +
        ' may still be running: its command status could not be determined (the process listing failed); make sure it has ended, then run verify run again', details) };
    }
    if (busy) {
      const same = readState(deps, taskPath, busy.run_dir)?.request_key === key;
      const waited = Date.now() - callStartedMs;
      if (waited >= waitMs) {
        // A join that gives up is marked abandoned, so the owner does not list it.
        const file = joined.get(busy.run_dir);
        if (file) { try { deps.writeTaskFile(taskPath, file, json({ ...readJson(deps, taskPath, file, 4096), abandoned: true }), { exclusive: false }); } catch { /* not listed once this process ends */ } }
        return { result: precondition('run-in-progress', busy.run_dir + ' is still running' + (busy.command_id ? ' (' + busy.command_id + ')' : '') +
          (waitMs ? '; the wait limit ended' : '') + '; wait for it to finish (--wait-minutes) or stop it, then run verify run again', { ...busy, request_key: key, same_request: same, waited_ms: waited }) };
      }
      if (same && !joined.has(busy.run_dir)) {
        const file = busy.run_dir + '/joins/' + joinToken + '.json';
        deps.makeTaskDir(taskPath, busy.run_dir + '/joins');
        deps.writeTaskFile(taskPath, file, json({ schema_version: 1, kind: JOIN_KIND, request_key: key, pid: ownPid, requested_at: startedAtIso, decisions_sha256: decisionsSha256 }), { exclusive: false });
        joined.set(busy.run_dir, file);
      }
      return { wait: same ? 'join' : 'queue', busy };
    }
    if (shellMissing) return { result: shellUnavailable() };

    const identity = {
      fingerprint: plan.manifest.fingerprint, configuration: { record_sequence: plan.reference.record_sequence, resolution_sha256: plan.reference.resolution_sha256 },
      decisions_sha256: decisionsSha256, context_sha256: sha256(canonicalJson(plan.context)), shell, shell_executable: label,
      platform: configuration.platform, prior: plan.template.prior, run_order: runOrder,
    };
    // TEST-ONLY admission hold (F001 F1 race regression): plugin-runtime supplies deps.admissionHold only when the
    // environment variable KORDRUN_TEST_VERIFY_ADMISSION_HOLD names a file; it is inert (undefined) otherwise. It pauses
    // inside the locked admission, between the checks above and the claim below, so a test can line up two processes.
    if (typeof deps.admissionHold === 'function') await deps.admissionHold();
    // Defensive: should the lock no longer be ours (see the break-file limit in breakStaleLock), this call does not claim.
    if (!ownsAdmission(deps, taskPath, token)) {
      return { result: precondition('run-in-progress', 'the admission lock of this task was taken over by another verify run; run verify run again', { admission: true, holder_pid: null, waited_ms: 0 }) };
    }
    const scan = scanRuns(deps, taskPath, identity, key);
    let number, runDir, startedMs, done = [], status = 'recorded', state, interruptedCommand = null;
    // state.json: identity, request key, argv hashes, start, the runs this run abandoned (m5) and, while it runs, the active
    // runner and command PIDs (M1) and the phase (queued while it waits for an exclusive_group lock, publishing at the end).
    const idle = { runner_pid: ownPid, child_pid: null, command_id: null, sequence: null, started_at: null };
    const writeState = active => { state = { ...state, active }; deps.writeTaskFile(taskPath, runDir + '/state.json', json(state), { exclusive: false }); };
    if (scan.resume) {
      ({ number, runDir } = scan.resume);
      done = scan.resume.done;
      startedMs = Date.parse(scan.resume.state.started_at);
      status = 'resumed';
      const active = scan.resume.state.active;
      interruptedCommand = isObject(active) && typeof active.command_id === 'string' && active.phase !== 'queued' ? active.command_id : null;
      state = { ...scan.resume.state, request_key: key, commands: runCommands, abandoned: [...new Set([...(scan.resume.state.abandoned ?? []), ...scan.abandoned])].sort() };
      writeState(idle);
    } else {
      number = allocate(deps, taskPath, scan.names);
      runDir = 'evidence/' + number + '-run';
      startedMs = now();
      deps.writeTaskFile(taskPath, 'evidence/' + number + '-content.json', json(plan.manifest));
      state = { schema_version: 1, kind: STATE_KIND, identity, request_key: key, commands: runCommands, started_at: iso(startedMs), abandoned: scan.abandoned, active: idle };
      // The run directory was created exclusively, so this call is its only writer. state.json is rewritten in place for
      // each command; it is never created as a hard link (on Windows a rename over a hard-linked target can fail with EPERM).
      deps.writeTaskFile(taskPath, runDir + '/state.json', json(state), { exclusive: false });
    }
    return { number, runDir, startedMs, done, status, idle, writeState, scan, rerunTarget, interruptedCommand };
  }

  /** The evidence of an earlier explicit rerun of this request key that failed, or null. */
  function failedExplicitRerun() {
    for (const name of deps.listTaskDir(taskPath, 'evidence').filter(item => /^[0-9]{3,6}-coordination\.json$/.test(item)).sort().reverse()) {
      let value;
      try { value = readJson(deps, taskPath, 'evidence/' + name, 1024 * 1024); } catch { continue; }
      if (value?.kind !== COORDINATION_KIND || value.request_key !== key || !Array.isArray(value.reruns) || !value.reruns.some(item => item?.code === 'explicit')) continue;
      let evidence = null;
      try { evidence = readJson(deps, taskPath, value.evidence_path, 2 * 1024 * 1024); } catch { evidence = null; }
      if (failedEvidence(evidence)) return value.evidence_path;
    }
    return null;
  }

  // Rerun accounting: every executed command the task has started before (same command ID and argv hash) gets an entry.
  const history = executionHistory(deps, taskPath, deps.listTaskDir(taskPath, 'evidence'), runDir);
  const rerunOf = item => {
    const argv = selected.get(item.command_id)?.argv_sha256 ?? null;
    if (interruptedCommand === item.command_id) return { command_id: item.command_id, code: 'previous-interrupted', previous_evidence: null, previous_run_dir: runDir, reason: null };
    const previous = history.filter(entry => entry.command_id === item.command_id && entry.argv_sha256 === argv).at(-1);
    if (!previous) return null;
    const code = rerunTarget ? 'explicit' : previous.invalidated ? 'previous-invalidated' : previous.fingerprint !== plan.manifest.fingerprint ? 'inputs-changed'
      : previous.interrupted ? 'previous-interrupted' : 'request-changed';
    const reference = code === 'explicit' ? { previous_evidence: rerunTarget, previous_run_dir: null }
      : previous.evidence_path ? { previous_evidence: previous.evidence_path, previous_run_dir: null } : { previous_evidence: null, previous_run_dir: previous.run_dir };
    return { command_id: item.command_id, code, ...reference, reason: code === 'explicit' ? values.reason : null };
  };

  // Execute only the remaining run lines, one after another. A command of an exclusive_group runs under that group's
  // resource lock (per worktree); after each command that is not the last, a changed manifest stops the run (early stop).
  const scrubber = makeScrubber(deps.root, deps.machine ?? {});
  const isRepoFile = typeof deps.isRepoFile === 'function' ? deps.isRepoFile : repoFileCheck(deps.root);
  const executed = [...done];
  const resolvedCommands = plan.effective.resolved_commands ?? {};
  const remaining = plan.run.slice(done.length);
  let earlyAfter = null, stoppedBefore = [];
  for (const [index, item] of remaining.entries()) {
    const group = selected.get(item.command_id)?.exclusive_group ?? null;
    let lock = null;
    if (group && deps.resourceLockDir) {
      writeState({ ...idle, phase: 'queued', command_id: item.command_id, sequence: item.sequence, started_at: iso(now()) });
      lock = await acquireResource({ dir: deps.resourceLockDir, group, pid: ownPid, commandId: item.command_id, platform: deps.platform ?? process.platform,
        hostHash: deps.hostHash ?? localHostHash(), alive, waitMs, pollMs: deps.resourcePollMs ?? 100 });
      if (lock.busy) {
        writeState(idle);
        return finish(precondition('resource-busy', 'the exclusive group ' + JSON.stringify(group) + ' is held by process ' + (lock.busy.holder_pid ?? 'unknown') +
          (lock.busy.holder_unverifiable ? ' on another host or platform' : '') + '; the completed commands stay resumable: wait (--wait-minutes) and run verify run again',
          { ...lock.busy, command_id: item.command_id, run_dir: runDir }), runDir);
      }
      coordination.group_waits.push({ command_id: item.command_id, group, queued_ms: lock.queued_ms });
      coordination.queued_ms += lock.queued_ms;
    }
    let ran, digest = null;
    try {
      const expected = resolvedCommands[item.command_id]?.expected_minutes;
      const minutes = Number.isFinite(expected) && expected > 0 ? expected * 3 : timeoutMinutes;
      const onStart = pid => {
        writeState({ ...idle, child_pid: Number.isSafeInteger(pid) ? pid : null, command_id: item.command_id, sequence: item.sequence, started_at: iso(now()) });
        // S1: the group lock names the running command too, so a hard-killed runner's live command keeps its lock.
        if (lock?.token) updateResource({ dir: deps.resourceLockDir, group, token: lock.token, childPid: pid, startedMs: Date.now() });
      };
      // R1: an independent structured digest of the whole output (output-diagnostics.mjs); advisory, never a verdict.
      digest = createOutputDiagnostics({ root: deps.root, scrub: text => scrubber.scrub(text), residual: text => scrubber.residual(text),
        leaks: text => leakPointers(text, deps.root), isRepoFile });
      const onOutput = (stream, chunk) => digest.push(stream, chunk);
      ran = await deps.runLine({ shell: resolved, line: item.line, cwd: deps.root, timeoutMs: minutes * 60_000, tailBytes: CAPTURE_BYTES, onStart, onOutput });
    } finally {
      if (lock?.token) releaseResource({ dir: deps.resourceLockDir, group, token: lock.token });
    }
    const rerun = rerunOf(item);
    if (rerun) coordination.reruns.push(rerun);
    const base = runDir + '/' + resultName(item.sequence, item.command_id);
    const out = scrubStream(ran.stdout, scrubber, deps.root), err = scrubStream(ran.stderr, scrubber, deps.root);
    deps.writeTaskFile(taskPath, base + '.stdout.txt', out.text, { exclusive: false });
    deps.writeTaskFile(taskPath, base + '.stderr.txt', err.text, { exclusive: false });
    const started = Math.round(ran.started_ms), finished = Math.max(Math.round(ran.finished_ms), started);
    const entry = {
      command_id: item.command_id, sequence: item.sequence, started_at: iso(started), finished_at: iso(finished), duration_ms: finished - started,
      exit_status: ran.timed_out ? null : (Number.isInteger(ran.exit_status) ? ran.exit_status : null), timed_out: Boolean(ran.timed_out),
      stdout: { path: base + '.stdout.txt', ...out.entry }, stderr: { path: base + '.stderr.txt', ...err.entry },
      summary: summaryOf([out, err], deps.root, scrubber), error: ran.error ?? null,
      diagnostics: digestOf(digest),
    };
    deps.writeTaskFile(taskPath, base + '.json', json(entry));
    executed.push(entry);
    writeState(idle);
    if (index < remaining.length - 1) {
      const after = deps.manifest({ exclude: configuration.tasksRoot });
      if (after.fingerprint !== plan.manifest.fingerprint) { earlyAfter = after; stoppedBefore = remaining.slice(index + 1).map(next => next.command_id); break; }
    }
  }
  // F002: the claim stays in state.json until the evidence is published (phase 'publishing', this runner's PID), so a call
  // admitted meanwhile sees a live owner (run-in-progress) instead of a finished run it could resume and publish itself.
  // An owner that dies here is recovered by the resume path: every result is complete, nothing executes, it publishes.
  writeState({ ...idle, phase: 'publishing', started_at: iso(now()) });
  // TEST-ONLY publication hold (F002 regression; inert unless KORDRUN_TEST_VERIFY_PUBLISH_HOLD is set, see plugin-runtime).
  if (typeof deps.publishHold === 'function') await deps.publishHold();

  // Content after the run: a change is recorded for the audit and never passes.
  let afterPath = null;
  const after = earlyAfter ?? (plan.run.length > done.length ? deps.manifest({ exclude: configuration.tasksRoot }) : null);
  if (after && after.fingerprint !== plan.manifest.fingerprint) {
    afterPath = 'evidence/' + number + '-after-content.json';
    deps.writeTaskFile(taskPath, afterPath, json(after), { exclusive: false });
    let changedPaths = null;
    try {
      if (typeof deps.compareManifests === 'function') {
        const delta = deps.compareManifests(plan.manifest, after, { exclude: configuration.tasksRoot });
        changedPaths = delta.added.length + delta.removed.length + delta.changed.length;
      }
    } catch { changedPaths = null; }
    coordination.invalidation = { cause: 'content-changed', after_manifest_path: afterPath, changed_paths_count: changedPaths, stopped_before: stoppedBefore };
  }
  const commands = executed.map(entry => ({ command_id: entry.command_id, sequence: entry.sequence, started_at: entry.started_at, finished_at: entry.finished_at,
    duration_ms: entry.duration_ms, exit_status: entry.exit_status, timed_out: entry.timed_out, stdout: entry.stdout, stderr: entry.stderr }));
  const results = executed.map(entry => ({ command_id: entry.command_id, sequence: entry.sequence, exit_status: entry.exit_status,
    outcome: entry.exit_status === 0 && !entry.timed_out ? 'passed' : 'failed', summary: entry.summary, counts: countsOf(entry.diagnostics) }));
  const firstStart = commands.length ? Date.parse(commands[0].started_at) : startedMs;
  const lastEnd = commands.length ? Date.parse(commands.at(-1).finished_at) : startedMs;
  const evidence = {
    ...plan.template, schema_version: 3,
    content: { manifest_path: 'evidence/' + number + '-content.json', fingerprint: plan.manifest.fingerprint, after_manifest_path: afterPath },
    shell_detail: label, results, ...parts,
    execution: { runner: EXECUTION_RUNNER, shell_executable: label, started_at: iso(Math.min(startedMs, firstStart)), finished_at: iso(Math.max(now(), lastEnd)),
      resumed: status === 'resumed', run_dir: runDir, commands },
  };
  const evidencePath = 'evidence/' + number + '-verification.json';
  const text = json(evidence);
  // Writer dispatches recorded while this run was active (the recorder refuses them under the shared admission lock while the
  // run is admitted or active; this recheck stays as a second line, for example for records written without the runtime).
  // Content changes are caught by the fingerprint.
  // Unreadable records at publication: null (unknown); the evidence itself is not changed by this recheck.
  try { coordination.writer_dispatch_during_run = writerDispatches().length > 0 || writerDispatchSince(startedMs); } catch { coordination.writer_dispatch_during_run = null; }
  const coordinationPath = 'evidence/' + number + '-coordination.json';
  // Publish under the admission lock (F002): write the evidence and the coordination file, then clear the claim, then
  // release. A call holding the lock therefore sees either this live owner or the committed evidence, never the gap
  // between them. The owner waits for a live admission without a bound: admission runs no commands, and a lock older than
  // LOCK_MAX_AGE_MS is recovered as stale, so the wait ends. The after-run manifest and checkEvidence stay outside the lock.
  const publication = await acquireAdmission(deps, taskPath, ownPid, { waitMs: Infinity });
  try {
    deps.writeTaskFile(taskPath, evidencePath, text);
    coordination.joined_requests = collectJoins();
    deps.writeTaskFile(taskPath, coordinationPath, json({ schema_version: 1, kind: COORDINATION_KIND, request_key: key, evidence_path: evidencePath,
      admission_wait_ms: coordination.admission_wait_ms, queued_ms: coordination.queued_ms, group_waits: coordination.group_waits, joined_requests: coordination.joined_requests,
      reruns: coordination.reruns, invalidation: coordination.invalidation, writer_dispatch_during_run: coordination.writer_dispatch_during_run }), { exclusive: false });
    coordination.coordination_path = coordinationPath;
    writeState(null);
  } finally {
    releaseAdmission(deps, taskPath, publication.token);
  }
  const commandList = commandsOutput(plan.route, commands, results, plan.reused_results, new Map(executed.map(entry => [entry.command_id, entry.diagnostics ?? null])));
  const base = { kind: KIND, configured: true, evidence_path: evidencePath, evidence_sha256: evidenceSha256(text), commands: commandList, abandoned_runs: scan.abandoned, warnings };
  if (afterPath) {
    return finish({ output: { ...base, status: 'changed-during-run', after_manifest_path: afterPath,
      check: { status: null, verdict: null, device_status: null, route_summary: null, pending: null,
        diagnostics: [{ code: 'evidence.changed-during-run', pointer: '/content/after_manifest_path', message: 'files changed during the run; this evidence never passes' }] } }, exitCode: 1 }, runDir);
  }
  const checked = await checkEvidence(taskPath, evidencePath, deps, { configuration });
  return finish({ output: { ...base, status, check: checkSummary(checked.output) }, exitCode: checked.exitCode === 0 ? 0 : checked.exitCode === 3 ? 3 : 1 }, runDir);

  /** Join files of this run: live joiners are listed; a dead joiner's file is marked abandoned and left out. */
  function collectJoins() {
    const list = [];
    let names = [];
    try { names = deps.listTaskDir(taskPath, runDir + '/joins'); } catch { names = []; }
    for (const name of names.filter(item => item.endsWith('.json')).sort()) {
      const rel = runDir + '/joins/' + name;
      let join;
      try { join = readJson(deps, taskPath, rel, 4096); } catch { continue; }
      if (join?.kind !== JOIN_KIND || join.abandoned === true) continue;
      // N6: a joiner that took the run over (its owner died) does not list its own join.
      if (name === joinToken + '.json' || join.pid === ownPid) continue;
      if (join.pid !== ownPid && alive(join.pid) !== true) {
        try { deps.writeTaskFile(taskPath, rel, json({ ...join, abandoned: true }), { exclusive: false }); } catch { /* left as it is; it is not listed */ }
        continue;
      }
      list.push({ token: name.replace(/\.json$/, ''), request_key: join.request_key ?? null, pid: join.pid, requested_at: join.requested_at ?? null, decisions_sha256: join.decisions_sha256 ?? null });
    }
    return list;
  }
  /** Whether a writer dispatch was recorded at or after the run started (recorded_at of the task records). */
  function writerDispatchSince(sinceMs) {
    return taskRecords().some(record => record?.event?.type === 'dispatch' && Date.parse(record.recorded_at) >= sinceMs && !readOnly(record.event));
  }
}
