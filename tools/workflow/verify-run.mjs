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
import { realpathSync } from 'node:fs';
import { homedir, hostname, tmpdir, userInfo } from 'node:os';
import { isDeepStrictEqual, parseArgs } from 'node:util';
import { EXECUTION_RUNNER, checkEvidence, decodeText, evidenceSha256, evidenceShapeDiagnostics, inputErrorCode, isV2Family, leakPointers, planVerification,
  readJsonInput } from './verification.mjs';

const KIND = 'kordrun-verification-run';
const STATE_KIND = 'kordrun-verification-run-state';
const NOT_RECORDED = 'configuration not recorded';
const GUIDANCE = 'No configuration applies to this task: follow the project instructions and the unconfigured test-skill path; verify run executes nothing.';
const CHANGED_NOTE = 'configuration changed since the last resolution';
const USAGE = 'verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>] [--annotations <file>] [--timeout-minutes <n>] [--rerun]';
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
 * (run-in-progress) and runs nothing. A reused process ID can make this conservative; it never lets two runs overlap.
 * R1: a run that an earlier call abandoned is never checked again. That call found nothing running there, and an abandoned
 * run is never resumed (scanRuns), so its recorded PIDs can only belong to unrelated processes by now.
 */
function runInProgress(deps, taskPath, names, ownPid) {
  const alive = deps.processAlive ?? defaultAlive;
  const present = new Set(names);
  const earlier = abandonedEarlier(deps, taskPath, names);
  for (const name of names.filter(item => /^[0-9]{3,6}-run$/.test(item))) {
    if (present.has(name.replace(/-run$/, '-verification.json')) || earlier.has('evidence/' + name)) continue;
    const active = readState(deps, taskPath, 'evidence/' + name)?.active;
    if (!isObject(active)) continue;
    const runner = active.runner_pid !== ownPid && alive(active.runner_pid);
    const child = active.child_pid !== null && alive(active.child_pid, { tree: true, sinceMs: Date.parse(active.started_at) });
    if (runner || child) return { run_dir: 'evidence/' + name, command_id: active.command_id ?? null, runner_alive: runner, command_alive: child };
  }
  return null;
}

/**
 * Interrupted runs (a run directory without its verification file): the resumable one, and the runs this call abandons.
 * A run already listed as abandoned in any run's state.json was abandoned by an earlier call: it is neither listed again
 * (m5) nor resumed (R1: runInProgress no longer watches it), and it stays on disk, untouched.
 */
function scanRuns(deps, taskPath, identity) {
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
      if (state && isDeepStrictEqual(state.identity, identity) && present.has(number + '-content.json')) {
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
// Output

function commandsOutput(route, execution, results, reused) {
  return route.map(item => {
    if (item.action === 'run') {
      const ran = execution.find(entry => entry.command_id === item.command_id);
      const result = results.find(entry => entry.command_id === item.command_id);
      return { command_id: item.command_id, action: 'run', outcome: result?.outcome ?? null, duration_ms: ran?.duration_ms ?? null,
        stdout_path: ran?.stdout.path ?? null, stderr_path: ran?.stderr.path ?? null };
    }
    const result = item.action === 'reused' ? reused.find(entry => entry.command_id === item.command_id)?.result : null;
    return { command_id: item.command_id, action: item.action, outcome: result?.outcome ?? null, duration_ms: null, stdout_path: null, stderr_path: null };
  });
}
function checkSummary(check) {
  if (check?.kind !== 'kordrun-verification-check') {
    return { status: null, verdict: null, device_status: null, route_summary: null, pending: null, diagnostics: check?.diagnostics ?? [{ code: check?.code ?? 'check-failed', pointer: '', message: check?.message ?? 'verify check did not accept the evidence' }] };
  }
  return { status: check.status, verdict: check.verdict, device_status: check.device_status ?? null, route_summary: check.route_summary ?? null, pending: check.pending };
}

// ---------------------------------------------------------------------------------------------------------
// CLI

/**
 * verify run <task-dir> ... Returns { output, exitCode }. deps: the consumer deps of plugin-runtime (consumerDeps) plus
 * runLine and resolveShell (process-runner.mjs), optional now() in milliseconds and machine (scrub values for tests).
 */
export async function verifyRunMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: {
      decisions: { type: 'string' }, shell: { type: 'string' }, prior: { type: 'string' }, context: { type: 'string' }, annotations: { type: 'string' },
      'timeout-minutes': { type: 'string' }, rerun: { type: 'boolean' } } });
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
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const now = deps.now ?? Date.now;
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

  // already-verified: completed evidence for the same snapshot and inputs.
  for (const rel of [...plan.existing].reverse()) {
    let evidence;
    try { evidence = readJson(deps, taskPath, rel, 2 * 1024 * 1024); } catch { continue; }
    if (!isV2Family(evidence) || evidence.shell !== shell || !isDeepStrictEqual(evidence.configuration, plan.reference) ||
        !isDeepStrictEqual(evidence.decisions, plan.decisions) || !isDeepStrictEqual(evidence.prior, plan.template.prior) ||
        !isDeepStrictEqual(evidence.execution_context, plan.context) || ANNOTATION_KEYS.some(key => !isDeepStrictEqual(evidence[key], parts[key]))) continue;
    const checked = await checkEvidence(taskPath, rel, deps, { configuration });
    const check = checked.output;
    if (check?.kind !== 'kordrun-verification-check' || check.status !== 'current') continue;
    if (checked.exitCode === 0) {
      return { output: { kind: KIND, configured: true, status: 'already-verified', evidence_path: rel, evidence_sha256: check.evidence_sha256, check: checkSummary(check),
        commands: commandsOutput(plan.route, evidence.execution?.commands ?? [], evidence.results, evidence.reused_results), abandoned_runs: [], warnings }, exitCode: 0 };
    }
    if (!values.rerun) {
      return precondition('failed-evidence-exists', rel + ' already records this snapshot and these inputs with verdict ' + check.verdict + '; fix the cause, or pass --rerun to execute again',
        { evidence_path: rel, verdict: check.verdict, device_status: check.device_status ?? null });
    }
    break;
  }

  // M1: an unfinished run whose runner or active command is still alive blocks this call; nothing runs.
  const ownPid = deps.pid ?? process.pid;
  const busy = runInProgress(deps, taskPath, deps.listTaskDir(taskPath, 'evidence'), ownPid);
  if (busy) {
    return precondition('run-in-progress', busy.run_dir + ' is still running' + (busy.command_id ? ' (' + busy.command_id + ')' : '') +
      '; wait for it to finish or stop it, then run verify run again', busy);
  }

  // Shell: resolved before anything is written; required only when something runs.
  const resolved = deps.resolveShell(shell);
  if (!resolved?.ok && runOrder.length) return precondition('shell-unavailable', resolved?.message ?? 'the declared shell is not available', { shell });
  const label = resolved?.ok ? resolved.label : null;
  const identity = {
    fingerprint: plan.manifest.fingerprint, configuration: { record_sequence: plan.reference.record_sequence, resolution_sha256: plan.reference.resolution_sha256 },
    decisions_sha256: sha256(canonicalJson(plan.decisions)), context_sha256: sha256(canonicalJson(plan.context)), shell, shell_executable: label,
    platform: configuration.platform, prior: plan.template.prior, run_order: runOrder,
  };
  deps.makeTaskDir(taskPath, 'evidence');
  const scan = scanRuns(deps, taskPath, identity);
  let number, runDir, startedMs, done = [], status = 'recorded', state;
  // state.json: identity, start, the runs this run abandoned (m5) and, while it runs, the active runner and command PIDs (M1).
  const idle = { runner_pid: ownPid, child_pid: null, command_id: null, sequence: null, started_at: null };
  const writeState = active => { state = { ...state, active }; deps.writeTaskFile(taskPath, runDir + '/state.json', json(state), { exclusive: false }); };
  if (scan.resume) {
    ({ number, runDir } = scan.resume);
    done = scan.resume.done;
    startedMs = Date.parse(scan.resume.state.started_at);
    status = 'resumed';
    state = { ...scan.resume.state, abandoned: [...new Set([...(scan.resume.state.abandoned ?? []), ...scan.abandoned])].sort() };
    writeState(idle);
  } else {
    number = allocate(deps, taskPath, scan.names);
    runDir = 'evidence/' + number + '-run';
    startedMs = now();
    deps.writeTaskFile(taskPath, 'evidence/' + number + '-content.json', json(plan.manifest));
    state = { schema_version: 1, kind: STATE_KIND, identity, started_at: iso(startedMs), abandoned: scan.abandoned, active: idle };
    // The run directory was created exclusively, so this call is its only writer. state.json is rewritten in place for
    // each command; it is never created as a hard link (on Windows a rename over a hard-linked target can fail with EPERM).
    deps.writeTaskFile(taskPath, runDir + '/state.json', json(state), { exclusive: false });
  }

  // Execute only the remaining run lines, one after another.
  const scrubber = makeScrubber(deps.root, deps.machine ?? {});
  const executed = [...done];
  const resolvedCommands = plan.effective.resolved_commands ?? {};
  for (const item of plan.run.slice(done.length)) {
    const expected = resolvedCommands[item.command_id]?.expected_minutes;
    const minutes = Number.isFinite(expected) && expected > 0 ? expected * 3 : timeoutMinutes;
    const onStart = pid => writeState({ ...idle, child_pid: Number.isSafeInteger(pid) ? pid : null, command_id: item.command_id, sequence: item.sequence, started_at: iso(now()) });
    const ran = await deps.runLine({ shell: resolved, line: item.line, cwd: deps.root, timeoutMs: minutes * 60_000, tailBytes: CAPTURE_BYTES, onStart });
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
    };
    deps.writeTaskFile(taskPath, base + '.json', json(entry));
    executed.push(entry);
    writeState(idle);
  }
  writeState(null);

  // Content after the run: a change is recorded for the audit and never passes.
  let afterPath = null;
  if (plan.run.length > done.length) {
    const after = deps.manifest({ exclude: configuration.tasksRoot });
    if (after.fingerprint !== plan.manifest.fingerprint) {
      afterPath = 'evidence/' + number + '-after-content.json';
      deps.writeTaskFile(taskPath, afterPath, json(after), { exclusive: false });
    }
  }
  const commands = executed.map(entry => ({ command_id: entry.command_id, sequence: entry.sequence, started_at: entry.started_at, finished_at: entry.finished_at,
    duration_ms: entry.duration_ms, exit_status: entry.exit_status, timed_out: entry.timed_out, stdout: entry.stdout, stderr: entry.stderr }));
  const results = executed.map(entry => ({ command_id: entry.command_id, sequence: entry.sequence, exit_status: entry.exit_status,
    outcome: entry.exit_status === 0 && !entry.timed_out ? 'passed' : 'failed', summary: entry.summary, counts: null }));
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
  deps.writeTaskFile(taskPath, evidencePath, text);
  const commandList = commandsOutput(plan.route, commands, results, plan.reused_results);
  const base = { kind: KIND, configured: true, evidence_path: evidencePath, evidence_sha256: evidenceSha256(text), commands: commandList, abandoned_runs: scan.abandoned, warnings };
  if (afterPath) {
    return { output: { ...base, status: 'changed-during-run', after_manifest_path: afterPath,
      check: { status: null, verdict: null, device_status: null, route_summary: null, pending: null,
        diagnostics: [{ code: 'evidence.changed-during-run', pointer: '/content/after_manifest_path', message: 'files changed during the run; this evidence never passes' }] } }, exitCode: 1 };
  }
  const checked = await checkEvidence(taskPath, evidencePath, deps, { configuration });
  return { output: { ...base, status, check: checkSummary(checked.output) }, exitCode: checked.exitCode === 0 ? 0 : checked.exitCode === 3 ? 3 : 1 };
}
