// Offline audit sync for opted-in projects (config version 3, audit.storage central; plan revision 3 section 5 and draft
// section 7). The detailed task audit lives in a machine-local sync store; this module owns the store layout, the central
// task-file root, tree-aware binding and hook capture, the outbox/ack bookkeeping and the bounded upload to the private audit
// service (node:http/https only), plus `runtime sync`, `sync status`, `sync verify` and `summary`. Projects that do not opt in
// never reach this module's store or network code. Dependency-free; not a collector app file. Output, records and
// diagnostics never contain credentials, the service host, settings values or machine-local paths (labels only).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { basename, dirname, join, sep } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveAuditCentral, readSecretFile, centralFilePresent, AUDIT_CENTRAL_INVALID } from './audit-central-config.mjs';
import { isTransientAuditFile, pathOK, requestSourceKey, sha256Raw, sha256Utf8Lf } from './audit-hash.mjs';
import { genericTaskPath, safe, taskFiles } from './task-files.mjs';
import { AUDIT_TREE_MARKER, readTaskRecords, openItems, setTaskWriteObserver, withEvidenceLock } from './task-record.mjs';
import { pathKey, openStore } from './audit-store.mjs';
import { userStoreDir } from './agent-audit.mjs';
import { acquireOwnerLock, inspectOwnerLock, lockDiagnostic, ownerLockDeps, removeJudgedLock, SHARING_CODES } from './owner-lock.mjs';

export const STORE_KIND = 'kordrun-audit-sync-store';
export const TREE_KIND = 'kordrun-audit-tree';
export const PRECONDITION = 'ERR_KORDRUN_PRECONDITION';
export const TASK_NOT_LOCAL = 'audit-task-not-local';
export const SYNC_UNAVAILABLE = 'audit-sync-unavailable';
export const CENTRAL_INVALID = 'audit-central-invalid';
export const NOT_LOCAL_MESSAGE = 'the task is not in this machine\'s audit sync store; cross-machine resume is not supported until step 13';
export const SUMMARY_MARKER = '<!-- kordrun-audit-summary:1 -->';
export const TEST_EXIT_ENV = 'KORDRUN_TEST_SYNC_EXIT_AFTER';
/** The exit code of the KORDRUN_TEST_SYNC_EXIT_AFTER test hook (simulated crash). */
export const TEST_EXIT_CODE = 75;
/** Test-only: a directory where the first sharing-violation retry of a lock or outbox file creates retry-<name> (content: PID). */
export const TEST_SIGNAL_ENV = 'KORDRUN_TEST_SYNC_SIGNAL_DIR';
export const SYNC_LOCK_KIND = 'kordrun-audit-sync-lock';
export const JOURNAL_LOCK_KIND = 'kordrun-audit-journal-lock';
/** Wait for a recovery in progress and bound of the sharing-violation retries (plan revision 002 section 3.5). */
const GUARD_WAIT_MS = 5000;
const LOCK_POLL_MS = 50;
const MAX_DOCUMENT = 2 * 1024 * 1024;
const MAX_BATCH_DOCUMENTS = 200, MAX_BATCH_REQUESTS = 5000;
/** Serialized batch body cap (base64 documents plus request JSON), well under the service's 32 MiB body limit. */
export const MAX_BATCH_BODY_BYTES = 24 * 1024 * 1024;
const DOCUMENT_OVERHEAD = 512;
/** Automatic (hook) sync: 2 s connect, 10 s in total, requests included. */
const AUTO = { connectMs: 2000, totalMs: 10000 };
/**
 * Explicit sync: 5 s connect and 60 s per request; totalMs is the per-task budget (checked before scanning, building and
 * sending, never cutting a request in flight) unless --deadline-seconds sets one overall deadline.
 */
const EXPLICIT = { connectMs: 5000, requestMs: 60000, totalMs: 120000 };
const BACKOFF_MINUTES = [1, 2, 4, 8, 15];
const CLIENT_RUNTIME = 'kordrun-bootstrap-v1';
const seq6 = value => String(value).padStart(6, '0');
const now = () => new Date().toISOString();
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function precondition(code, message, details = {}) {
  return Object.assign(new Error(message), { code: PRECONDITION, precondition: code, details });
}
function canonical(value) {
  if (Array.isArray(value)) return '[' + value.map(canonical).join(',') + ']';
  if (isObject(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonical(value[key])).join(',') + '}';
  return JSON.stringify(value ?? null);
}

// ------------------------------------------------------------------------------------------------------------------
// Small durable file helpers (store only)

/** fsync a directory so new or renamed entries survive a crash; skipped on Windows, where directories cannot be fsynced. */
function syncDirectory(path) {
  if (process.platform === 'win32') return;
  let fd;
  try { fd = openSync(path, 'r'); fsyncSync(fd); } catch { /* not supported by this filesystem */ } finally { if (fd !== undefined) closeSync(fd); }
}
/** Write, fsync the file, then fsync the parent directory (new entries). */
function writeDurable(path, data, flag = 'wx', { syncParent = true } = {}) {
  const fd = openSync(path, flag);
  try { writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data); fsyncSync(fd); } finally { closeSync(fd); }
  if (syncParent) syncDirectory(dirname(path));
}
/** tmp + fsync + rename + parent directory fsync. */
function atomicWrite(path, data) {
  const temporary = path + '.' + randomUUID() + '.tmp';
  writeDurable(temporary, data, 'wx', { syncParent: false });
  try { renameSync(temporary, path); } catch (error) { try { unlinkSync(temporary); } catch { /* gone */ } throw error; }
  syncDirectory(dirname(path));
}
const atomicJson = (path, value) => atomicWrite(path, JSON.stringify(value, null, 2) + '\n');
/**
 * Append with fsync. A torn last line (the file is non-empty and does not end with a newline) is closed with a newline first,
 * so the appended line never glues onto it; the torn line itself stays ignored by readAcks.
 */
function appendDurable(path, text) {
  let prefix = '';
  try {
    const size = lstatSync(path).size;
    if (size > 0) {
      const fd = openSync(path, 'r'), last = Buffer.alloc(1);
      try { readSync(fd, last, 0, 1, size - 1); } finally { closeSync(fd); }
      if (last[0] !== 0x0a) prefix = '\n';
    }
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const created = prefix === '' && !existsSync(path);
  const fd = openSync(path, 'a');
  try { writeSync(fd, Buffer.from(prefix + text, 'utf8')); fsyncSync(fd); } finally { closeSync(fd); }
  if (created) syncDirectory(dirname(path));
}
function ensureDir(path, create = true) {
  if (create) {
    try { mkdirSync(path); } catch (error) { if (error.code !== 'EEXIST') throw error; }
  }
  const stat = lstatSync(path);
  if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('An audit sync store folder is not a directory.');
  return path;
}
function readJson(path, limit = 1024 * 1024) {
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return null; throw error; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('An audit sync store file is not a bounded regular file.');
  return JSON.parse(readFileSync(path, 'utf8'));
}
function listNames(path) {
  try { return readdirSync(path).sort(); } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
const shortHash = value => sha256Raw(value).slice(0, 24);
export const worktreeKey = repoRoot => shortHash(pathKey(repoRoot));
export const sessionKey = sessionId => shortHash(String(sessionId));

// ------------------------------------------------------------------------------------------------------------------
// Opt-in detection, settings and the store layout

/**
 * The committed configuration bytes when the checkout opts in (schema_version 3 with audit.storage "central"), otherwise
 * null. A cheap pre-check that never runs the loader; the caller validates opted-in projects with the loader.
 */
export function centralOptInBytes(repoRoot) {
  try {
    const path = join(repoRoot, 'kordrun.config.json');
    const stat = lstatSync(path);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 1024 * 1024) return null;
    const bytes = readFileSync(path);
    const doc = JSON.parse(bytes.toString('utf8').replace(/^﻿/, ''));
    return doc?.schema_version === 3 && doc?.audit?.storage === 'central' ? bytes : null;
  } catch { return null; }
}

function centralSettings(repoRoot, env) {
  try { return resolveAuditCentral({ env, repositoryRoot: repoRoot }); } catch (error) {
    if (error?.code === AUDIT_CENTRAL_INVALID) throw precondition(CENTRAL_INVALID, error.message, { diagnostics: (error.diagnostics ?? []).map(item => item.message) });
    throw error;
  }
}

/** Open (and with create, initialize) the store: `{ dir, machineId }`. */
export function openSyncStore(syncDir, { create = false } = {}) {
  const layout = join(syncDir, 'layout.json');
  let value = null;
  try { value = readJson(layout); } catch { throw precondition(SYNC_UNAVAILABLE, 'the audit sync store layout is unreadable; nothing was written'); }
  if (value) {
    if (value.kind !== STORE_KIND || value.schema_version !== 1 || typeof value.machine_id !== 'string') throw precondition(SYNC_UNAVAILABLE, 'the audit sync directory holds an unknown layout; nothing was written');
    return { dir: syncDir, machineId: value.machine_id };
  }
  if (!create) return null;
  try { mkdirSync(syncDir, { recursive: true }); } catch { throw precondition(SYNC_UNAVAILABLE, 'the audit sync directory cannot be created; nothing was written'); }
  const fresh = { kind: STORE_KIND, schema_version: 1, machine_id: randomUUID(), created_at: now() };
  try { writeDurable(layout, JSON.stringify(fresh, null, 2) + '\n'); } catch (error) {
    if (error.code !== 'EEXIST') throw precondition(SYNC_UNAVAILABLE, 'the audit sync store cannot be written; nothing was written');
    return openSyncStore(syncDir, { create: false });
  }
  return { dir: syncDir, machineId: fresh.machine_id };
}

function projectFolders(syncDir, projectId) {
  const projectDir = join(syncDir, 'projects', projectId);
  return { projectDir, tree: join(projectDir, 'tree'), locks: join(projectDir, 'locks'), index: join(projectDir, 'index'), bindings: join(projectDir, 'bindings'),
    capture: join(projectDir, 'capture'), scratch: join(projectDir, 'scratch'), sync: join(projectDir, 'sync') };
}

function filesFrom(repoRoot, syncDir, machineId, project) {
  const folders = projectFolders(syncDir, project.id);
  return taskFiles({ repoRoot, auditRoot: folders.tree, central: true, lockDir: folders.locks, durable: true,
    project: { id: project.id, tasksRoot: project.tasksRoot ?? null, repositorySlug: project.repositorySlug ?? null, summary: Boolean(project.summary) },
    store: { syncDir, machineId, ...folders },
    onWrite: (taskPath, rel) => journalTaskWrite(folders, project.tasksRoot, taskPath, rel) });
}

/**
 * The tree variant of task-files.mjs for an opted-in project ({ id, tasksRoot, repositorySlug, summary }): auditRoot =
 * <store>/projects/<id>/tree, lockDir = <store>/projects/<id>/locks, durable. Creates the store layout unless create is false. Without a
 * resolvable sync_dir it throws the audit-sync-unavailable precondition and writes nothing.
 */
export function centralTaskFiles(repoRoot, project, { env = process.env, create = true } = {}) {
  if (!project || typeof project.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(project.id)) throw new Error('A central audit project needs a valid project.id.');
  const settings = centralSettings(repoRoot, env);
  const syncDir = settings.sync_dir.value;
  if (!syncDir) {
    throw precondition(SYNC_UNAVAILABLE, 'no audit sync directory is configured (sync_dir in audit-central.json or KORDRUN_AUDIT_SYNC_HOME); nothing was written');
  }
  const store = openSyncStore(syncDir, { create });
  if (!store) throw precondition(TASK_NOT_LOCAL, NOT_LOCAL_MESSAGE);
  const folders = projectFolders(syncDir, project.id);
  try {
    ensureDir(join(syncDir, 'projects'), create);
    for (const key of ['projectDir', 'tree', 'locks', 'index', 'bindings', 'capture', 'scratch', 'sync']) ensureDir(folders[key], create);
    ensureDir(join(syncDir, 'worktrees'), create);
    if (create && !existsSync(join(folders.projectDir, 'project.json'))) atomicJson(join(folders.projectDir, 'project.json'), { schema_version: 1, project: project.id, repository_slug: project.repositorySlug ?? null });
    if (create && !existsSync(join(folders.tree, AUDIT_TREE_MARKER))) atomicJson(join(folders.tree, AUDIT_TREE_MARKER), { kind: TREE_KIND, schema_version: 1, project: project.id });
  } catch (error) {
    if (error?.code === PRECONDITION) throw error;
    throw precondition(SYNC_UNAVAILABLE, 'the audit sync store cannot be prepared; nothing was written');
  }
  return filesFrom(repoRoot, syncDir, store.machineId, project);
}

/** Register this worktree for hook lookups (worktrees/<sha256(pathKey(repoRoot))[:24]>.json). */
export function registerWorktree(files) {
  const path = join(files.store.syncDir, 'worktrees', worktreeKey(files.repoRoot) + '.json');
  const existing = (() => { try { return readJson(path); } catch { return null; } })();
  if (existing?.project === files.project.id) return path;
  atomicJson(path, { schema_version: 1, project: files.project.id, registered_at: now() });
  return path;
}

// Central tasks use the configuration loader's dated ID. Never derive an index
// or queue name from an unchecked last segment (including command options).
function centralTaskId(taskPath, tasksRoot) {
  if (!genericTaskPath(taskPath) || !pathOK(taskPath)) return null;
  const slash = taskPath.lastIndexOf('/');
  const id = taskPath.slice(slash + 1);
  if (tasksRoot !== null && taskPath.slice(0, slash) !== tasksRoot) return null;
  const match = /^\d{4}-\d{2}-\d{2}-([a-z0-9]+(?:-[a-z0-9]+)*)$/.exec(id);
  if (!match || match[1].length > 60) return null;
  return id;
}

function requireTaskId(files, taskPath) {
  const id = centralTaskId(taskPath, files.project.tasksRoot);
  if (!id || !files.project.tasksRoot) throw precondition('task-invalid', 'Expected a task ID directly under the configured task root.');
  return id;
}

/** Start reserves the ID before task.json exists. Check the path, including any existing ancestors. */
export function ensureTaskIndex(files, taskPath) {
  const taskId = requireTaskId(files, taskPath);
  files.path(taskPath);
  const path = join(files.store.index, taskId + '.json');
  const existing = readJson(path);
  if (existing) {
    if (existing.task_path !== taskPath) throw new Error('The audit index names a different task path for ' + taskId + '.');
    return existing;
  }
  const entry = { schema_version: 1, audit_id: randomUUID(), task_path: taskPath, created_at: now() };
  try { writeDurable(path, JSON.stringify(entry, null, 2) + '\n'); } catch (error) { if (error.code === 'EEXIST') return readJson(path); throw error; }
  return entry;
}
export function taskIndex(files, taskPath) { return readJson(join(files.store.index, taskPath.split('/').at(-1) + '.json')); }

/** The task is in the local tree; otherwise the audit-task-not-local precondition (exit 3). */
export function requireLocalTask(files, taskPath) {
  requireTaskId(files, taskPath);
  let present = false;
  try { present = lstatSync(files.path(taskPath)).isDirectory(); } catch { present = false; }
  if (!present) throw precondition(TASK_NOT_LOCAL, NOT_LOCAL_MESSAGE, { task: taskPath });
}

/** The coordinator's view for start and resume JSON: { storage, audit_id, audit_dir, sync }. */
export function auditView(files, taskPath, sync = null) {
  const index = taskIndex(files, taskPath);
  return { storage: 'central', audit_id: index?.audit_id ?? null, audit_dir: files.path(taskPath), scratch_dir: files.store.scratch,
    ...(sync ? { sync } : {}) };
}

// ------------------------------------------------------------------------------------------------------------------
// Binding and hook capture (tree-aware; the checkout gets nothing)

/**
 * Bind a session to a tree task: bindings/<sha256(session)[:24]>.json = {schema_version:1, session_id, task_path, worktree_key,
 * bound_at} (atomic) and the worktree registration. The caller validated the task in the tree and its branch on repoRoot.
 */
export function bindCentral(files, taskPath, sessionId) {
  if (typeof sessionId !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(sessionId)) throw new Error('Supply the actual session ID with --session.');
  const path = join(files.store.bindings, sessionKey(sessionId) + '.json');
  const previous = readJson(path);
  if (previous && previous.task_path !== taskPath) throw new Error('Session is already bound to a different task.');
  const binding = { schema_version: 1, session_id: sessionId, task_path: taskPath, worktree_key: worktreeKey(files.repoRoot), bound_at: previous?.bound_at ?? now() };
  if (!previous) atomicJson(path, binding);
  registerWorktree(files);
  return { session_id: sessionId, task_path: taskPath, bound: previous ? 'existing' : 'created', store: 'central' };
}
export function bindingsFor(files, taskPath) {
  const sessions = [];
  for (const name of listNames(files.store.bindings)) {
    if (!/^[0-9a-f]{24}\.json$/.test(name)) continue;
    try { const value = readJson(join(files.store.bindings, name)); if (value?.task_path === taskPath) sessions.push(value.session_id); } catch { /* skipped */ }
  }
  return sessions;
}

/**
 * Hook lookup without configuration: the sync store's worktree registration and the session binding. Returns
 * { files, binding } or null. An invalid central settings file throws (the event is not captured; standard stderr line).
 * Without a store layout nothing is read beyond that existence check.
 */
export function centralBindingFor(repoRoot, sessionId, { env = process.env } = {}) {
  if (typeof sessionId !== 'string' || !sessionId) return null;
  const settings = resolveAuditCentral({ env, repositoryRoot: repoRoot });
  const syncDir = settings.sync_dir.value;
  if (!syncDir || !existsSync(join(syncDir, 'layout.json'))) return null;
  const store = openSyncStore(syncDir);
  if (!store) return null;
  const registration = readJson(join(syncDir, 'worktrees', worktreeKey(repoRoot) + '.json'));
  if (!registration || typeof registration.project !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(registration.project)) return null;
  const files = filesFrom(repoRoot, syncDir, store.machineId, { id: registration.project });
  const binding = readJson(join(files.store.bindings, sessionKey(sessionId) + '.json'));
  if (!binding || binding.session_id !== sessionId || binding.worktree_key !== worktreeKey(repoRoot) || typeof binding.task_path !== 'string') return null;
  return { files, binding };
}
/** Append one hook event to capture/<YYYY-MM-DD>.jsonl (fsync). */
export function appendCapture(files, event) {
  const day = (typeof event?.timestamp === 'string' && /^\d{4}-\d{2}-\d{2}/.test(event.timestamp) ? event.timestamp : now()).slice(0, 10);
  appendDurable(join(files.store.capture, day + '.jsonl'), JSON.stringify(event) + '\n');
}

// ------------------------------------------------------------------------------------------------------------------
// Pending set: documents and requests

function scanTask(files, taskPath) {
  const base = files.path(taskPath);
  const documents = [], blocked = [];
  const walk = (dir, prefix) => {
    for (const name of listNames(dir)) {
      const abs = join(dir, name), rel = prefix ? prefix + '/' + name : name;
      const stat = lstatSync(abs);
      if (stat.isSymbolicLink()) continue;
      if (stat.isDirectory()) { walk(abs, rel); continue; }
      if (!stat.isFile() || isTransientAuditFile(rel)) continue;
      // Never uploaded silently: unsafe names and oversize files are reported as blocked (status, verify exit 1).
      if (!pathOK(rel)) { blocked.push({ path: rel, size: stat.size, reason: 'unsafe-path' }); continue; }
      if (stat.size > MAX_DOCUMENT) { blocked.push({ path: rel, size: stat.size, reason: 'too-large' }); continue; }
      documents.push({ path: rel, abs, size: stat.size });
    }
  };
  walk(base, '');
  const order = item => (item.path.startsWith('records/') ? '1' : '0') + item.path;
  documents.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0));
  return { documents, blocked };
}
function syncFolder(files, taskPath) { return join(files.store.sync, taskPath.split('/').at(-1)); }
/**
 * acks.jsonl: the latest doc ack per path, acknowledged request keys, batch sequences, and the acknowledged journal
 * revision IDs with the highest journal number. A torn or invalid line is ignored.
 */
function readAcks(folder) {
  const docs = new Map(), requests = new Set(), batches = new Set(), revs = new Set();
  let maxRev = 0;
  let text = '';
  try { text = readFileSync(join(folder, 'acks.jsonl'), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let value;
    try { value = JSON.parse(line); } catch { continue; }
    if (value?.t === 'doc' && typeof value.path === 'string') {
      docs.set(value.path, value.sha256);
      const parsed = typeof value.rev === 'string' ? JOURNAL_NAME.exec(value.rev + '.json') : null;
      if (parsed) { revs.add(value.rev); maxRev = Math.max(maxRev, Number(parsed[1])); }
    } else if (value?.t === 'req' && typeof value.source_key === 'string') requests.add(value.source_key);
    else continue;
    if (Number.isSafeInteger(value.batch_seq)) batches.add(value.batch_seq);
  }
  return { docs, requests, batches, revs, maxRev };
}

// ------------------------------------------------------------------------------------------------------------------
// Revision journal (F001 F2): sync/<task-id>/journal/<n>-<path tag>-<sha prefix>-<random>.json, one fsynced file per
// document revision, written before any upload or backoff. Batches are the longest prefix of open entries in journal order, so
// a later entry never overtakes an earlier one. A revision's file is removed only after its ack line is durable; a
// batch refused for its content (409, 422) takes its entries with it (the rejected batch file keeps their bytes), while any
// other refusal keeps the batch and its entries for an explicit retry (N1); a corrupt entry is moved to set-aside/.
// The journal keeps a full copy of every revision until it is acknowledged, so it grows during an outage.

const JOURNAL_KIND = 'kordrun-audit-revision';
const JOURNAL_NAME = /^(\d{12})-([0-9a-f]{12})-([0-9a-f]{16})-([0-9a-f]{8})\.json$/;
const JOURNAL_LOCK_WAIT_MS = 5000;
const pathTag = path => sha256Raw(path).slice(0, 12);
function journalDir(folder) { return join(folder, 'journal'); }
function setAsideDir(folder) { return join(folder, 'set-aside'); }
const pause = milliseconds => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);

// ------------------------------------------------------------------------------------------------------------------
// Owner locks (owner-lock.mjs) and the test hooks

/** KORDRUN_TEST_SYNC_EXIT_AFTER=<point>: exit with code 75 at that point (simulated crash; plan revision 003 section 3.7). */
function testExit(point) {
  if (process.env[TEST_EXIT_ENV] === point) {
    process.stderr.write(TEST_EXIT_ENV + '=' + point + ': simulated crash\n');
    process.exit(TEST_EXIT_CODE);
  }
}
/** KORDRUN_TEST_SYNC_SIGNAL_DIR: create <dir>/<name> exclusively with this PID (test support only; failures are ignored). */
function testSignal(name) {
  const dir = process.env[TEST_SIGNAL_ENV];
  if (!dir) return;
  try { writeFileSync(join(dir, name), String(process.pid), { flag: 'wx' }); } catch { /* already signalled, or no directory */ }
}
let lockDepsValue = null;
const lockDeps = () => (lockDepsValue ??= ownerLockDeps({ testExit, testSignal }));
/** The lock's label in results and guidance: sync/<task-id>/<lock file>, never a machine path. */
const lockLabel = (folder, name) => 'sync/' + basename(folder) + '/' + name;
const LOCK_FILES = { sync: ['sync.lock', SYNC_LOCK_KIND], journal: ['journal.lock', JOURNAL_LOCK_KIND] };
/** A LockReport as a task result field: { name, ...report }, with `runtime sync unlock` guidance for an unverifiable owner. */
function lockField(name, report, taskPath) {
  if (!report) return null;
  const field = { name, ...report };
  if (report.diagnostic) field.diagnostic = lockDiagnostic(report.diagnostic);
  if ((report.verdict === 'unverifiable' || report.verdict === 'unverified') && typeof report.token === 'string') {
    field.guidance = report.label + ' is held by ' + (report.holder_pid === null ? 'an unknown process' : 'PID ' + report.holder_pid) +
      ' on another machine or OS, or cannot be verified (' + report.reason + '); if no Kordrun sync of this task runs anywhere: runtime sync unlock ' +
      taskPath + ' --lock ' + name + ' --token ' + report.token;
  } else if ((report.verdict === 'invalid-young' || report.verdict === 'invalid-stale') && typeof report.identity === 'string') {
    field.guidance = report.guidance + '; to remove it by hand: runtime sync unlock ' + taskPath + ' --lock ' + name + ' --identity ' + report.identity;
  }
  return field;
}
/** The top-level reason of a busy result from its lock report. */
function lockReason(report) {
  switch (report?.verdict) {
    case 'live': return 'lock-held';
    case 'unverifiable': return 'lock-unverifiable';
    case 'unverified': return 'lock-unverified';
    case 'invalid-young': return 'lock-invalid-young';
    case 'recovering': return 'lock-recovering';
    default: return report?.reason === 'in-use' ? 'lock-in-use' : 'lock-error';
  }
}
function lockCategory(reason) {
  if (reason === 'lock-unverifiable' || reason === 'lock-unverified') return 'lock-unverifiable';
  if (reason === 'lock-in-use' || reason === 'lock-error') return 'lock-error';
  return 'busy';
}
/**
 * Unlink a file whose removal is due (an acknowledged outbox batch). A sharing violation (EBUSY, EPERM, EACCES) is retried
 * for up to GUARD_WAIT_MS; anything else fails at once. -> { ok, code, retry: null | { code, attempts, waited_ms } }
 */
function unlinkWithRetry(path, signal) {
  const begin = performance.now();
  let retry = null;
  for (;;) {
    try { unlinkSync(path); return { ok: true, code: null, retry }; } catch (error) {
      const code = error?.code ?? 'error';
      if (code === 'ENOENT') return { ok: true, code: null, retry };
      if (!SHARING_CODES.has(code)) return { ok: false, code, retry };
      if (retry === null) { retry = { code, attempts: 0, waited_ms: 0 }; testSignal(signal); } else retry.code = code;
      const waited = performance.now() - begin;
      retry.waited_ms = Math.round(waited);
      if (waited >= GUARD_WAIT_MS) return { ok: false, code, retry };
      pause(Math.max(1, Math.min(LOCK_POLL_MS, GUARD_WAIT_MS - waited)));
      retry.attempts += 1;
    }
  }
}
/** Journal entries in order (name order = journal number, then a random tie-breaker), without reading their contents. */
function journalEntries(folder) {
  const entries = [];
  for (const name of listNames(journalDir(folder))) {
    const match = JOURNAL_NAME.exec(name);
    if (match) entries.push({ id: name.slice(0, -5), n: Number(match[1]), tag: match[2], sha16: match[3], file: join(journalDir(folder), name) });
  }
  return entries;
}
/**
 * One journal entry: { state: 'ok', ...metadata, bytes }, { state: 'corrupt' } for a parse or consistency failure (moved to
 * set-aside/ by the caller), or { state: 'transient' } for a read error such as a sharing violation or a vanished file
 * (left in place and retried later; m1 residual).
 */
function readJournalEntry(entry) {
  let stat, text;
  try {
    stat = lstatSync(entry.file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 4 * MAX_DOCUMENT) return { state: 'corrupt' };
    text = readFileSync(entry.file, 'utf8');
  } catch { return { state: 'transient' }; }
  let value;
  try { value = JSON.parse(text); } catch { return { state: 'corrupt' }; }
  if (value?.kind !== JOURNAL_KIND || value.schema_version !== 1 || value.id !== entry.id || !pathOK(value.path) || pathTag(value.path) !== entry.tag ||
    typeof value.content_base64 !== 'string' || typeof value.sha256 !== 'string') return { state: 'corrupt' };
  const bytes = Buffer.from(value.content_base64, 'base64');
  if (bytes.length !== value.size || sha256Raw(bytes) !== value.sha256 || !value.sha256.startsWith(entry.sha16)) return { state: 'corrupt' };
  return { state: 'ok', ...entry, path: value.path, size: value.size, sha256: value.sha256, bytes, journaled_at: typeof value.journaled_at === 'string' ? value.journaled_at : now() };
}
/** Move an unreadable entry out of the journal (m1), so it no longer counts as a known or pending revision. */
function setAsideEntry(folder, entry) {
  try { ensureDir(setAsideDir(folder)); renameSync(entry.file, join(setAsideDir(folder), entry.id + '.json')); syncDirectory(journalDir(folder)); } catch {
    try { unlinkSync(entry.file); } catch { /* gone */ }
  }
}
const setAsideCount = folder => listNames(setAsideDir(folder)).filter(name => JOURNAL_NAME.test(name)).length;
/** Unacknowledged entries; acknowledged ones left by a crash before their removal are removed when `cleanup` is set. */
function openEntries(folder, acks, { cleanup = false, entries = journalEntries(folder) } = {}) {
  const open = [];
  for (const entry of entries) {
    if (!acks.revs.has(entry.id)) { open.push(entry); continue; }
    if (cleanup) { try { unlinkSync(entry.file); } catch { /* gone */ } }
  }
  return open;
}
/**
 * True when `sha256` is already the latest journaled (open) or acknowledged revision of the path. During an automatic sync
 * paused by a content refusal, the refused path and hash pairs of the rejected batch also count as known (N3).
 */
function knownRevision(path, sha256, open, acks, refused = null) {
  const tag = pathTag(path);
  for (let index = open.length - 1; index >= 0; index--) if (open[index].tag === tag) return open[index].sha16 === sha256.slice(0, 16);
  return acks.docs.get(path) === sha256 || Boolean(refused?.has(path + '\0' + sha256));
}
/**
 * journal.lock (m3): reading the file bytes, the known-revision check, the journal number and the entry write happen under
 * one short exclusive owner lock per task (owner-lock.mjs). It is never taken over by age: only a dead owner's lock or an
 * invalid lock unchanged for 5 s is recovered (bug 2026-12-16). The wait for a live owner is JOURNAL_LOCK_WAIT_MS (plus up to
 * GUARD_WAIT_MS while a recovery is in progress); an owner that cannot be verified is reported at once. `expensive: false`
 * (runtime writes, m1) never runs the process-table lookup. Throws `journal-busy` with `lock` (the LockReport); the runtime
 * skips the write and the sync scan stops there, reporting journal_busy; the next scan catches up.
 */
function withJournalLock(folder, action, { expensive = true } = {}) {
  const got = acquireOwnerLock({ file: join(folder, 'journal.lock'), label: lockLabel(folder, 'journal.lock'), kind: JOURNAL_LOCK_KIND, waitMs: JOURNAL_LOCK_WAIT_MS,
    guardWaitMs: GUARD_WAIT_MS, pollMs: LOCK_POLL_MS, expensive, deps: lockDeps() });
  if (!got.held) throw Object.assign(new Error('The audit journal is busy.'), { code: 'journal-busy', lock: got.report });
  try { return action(); } finally { got.release(); }
}
/**
 * Journal the current bytes of one task file (read under the journal lock, m3) unless they are already the latest known
 * revision. Returns the entry ID or null. `context` carries the scan's acks and the refused pairs (N3). Runtime writes
 * (source 'runtime') never make the expensive owner lookup.
 */
function journalRevision(folder, taskDir, path, source, context = null) {
  ensureDir(folder);
  ensureDir(journalDir(folder));
  return withJournalLock(folder, () => journalLocked(folder, taskDir, path, source, context), { expensive: source !== 'runtime' });
}
// Caller holds journal.lock. Never reuse the journal listing after appending a revision.
function journalLocked(folder, taskDir, path, source, context) {
  const bytes = journalBytes(taskDir, path);
  if (!bytes) return null;
  const sha256 = sha256Raw(bytes);
  const acks = context?.acks ?? readAcks(folder);
  const entries = journalEntries(folder);
  if (knownRevision(path, sha256, openEntries(folder, acks, { entries }), acks, context?.refused ?? null)) return null;
  let n = acks.maxRev;
  for (const entry of entries) n = Math.max(n, entry.n);
  const id = String(n + 1).padStart(12, '0') + '-' + pathTag(path) + '-' + sha256.slice(0, 16) + '-' + randomBytes(4).toString('hex');
  atomicWrite(join(journalDir(folder), id + '.json'), JSON.stringify({ kind: JOURNAL_KIND, schema_version: 1, id, path, size: bytes.length, sha256, source,
    journaled_at: now(), content_base64: bytes.toString('base64') }) + '\n');
  testExit('journal-entry');
  return id;
}
/** Bytes of a task file that may be journaled (regular, safe name, not transient, within the document limit), else null. */
function journalBytes(taskDir, rel) {
  if (isTransientAuditFile(rel) || !pathOK(rel)) return null;
  let abs, stat;
  try { abs = safe(taskDir, rel); stat = lstatSync(abs); } catch { return null; }
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_DOCUMENT) return null;
  try { return readFileSync(abs); } catch { return null; }
}
const RECORD_FILE = /(?:^|\/)records\/[^/]+\.json$/;
/**
 * Journal a task file. For a record that cites evidence, the evidence file is journaled first when its bytes differ from
 * its latest journaled or acknowledged revision (M1), so the record never precedes its evidence in journal order. The
 * runtime reads the citation before locking. Scans hold the lock for both files.
 */
function journalTaskFile(folder, taskDir, rel, source, context = null, append = journalRevision) {
  if (RECORD_FILE.test(rel)) {
    let cited = null;
    try { cited = JSON.parse((journalBytes(taskDir, rel) ?? Buffer.alloc(0)).toString('utf8'))?.evidence?.path ?? null; } catch { cited = null; }
    if (typeof cited === 'string' && cited !== rel && pathOK(cited)) append(folder, taskDir, cited, source, context);
  }
  append(folder, taskDir, rel, source, context);
}
/** task-files onWrite for a central tree: journal the file just written by the runtime. */
function journalTaskWrite(folders, tasksRoot, taskPath, rel) {
  const id = centralTaskId(taskPath, tasksRoot);
  if (!id || typeof rel !== 'string') return;
  journalTaskFile(join(folders.sync, id), join(folders.tree, ...taskPath.split('/')), rel, 'runtime');
}
/** task-record write observer for central trees: find the task through the index (keyed by task ID) and journal the file. */
const indexCache = new Map();
function journalRecorderWrite(treeRoot, absPath) {
  if (!absPath.startsWith(treeRoot + sep)) return;
  const parts = absPath.slice(treeRoot.length + 1).split(sep);
  const projectDir = dirname(treeRoot);
  for (let index = 1; index < parts.length - 1; index++) {
    const taskPath = parts.slice(0, index + 1).join('/');
    if (!centralTaskId(taskPath, null)) continue;
    const key = projectDir + '\0' + taskPath;
    if (!indexCache.has(key)) {
      let entry = null;
      try { entry = readJson(join(projectDir, 'index', parts[index] + '.json')); } catch { entry = null; }
      if (entry?.task_path !== taskPath) continue;
      indexCache.set(key, true);
    }
    journalTaskFile(join(projectDir, 'sync', parts[index]), join(treeRoot, ...parts.slice(0, index + 1)), parts.slice(index + 1).join('/'), 'runtime');
    return;
  }
}
setTaskWriteObserver(journalRecorderWrite);
/**
 * Amortize lock publication across adjacent documents. Check elapsed time
 * between documents so a record and its cited evidence stay together. Start
 * the clock after acquisition and always process at least one document.
 */
export function scanJournalChunks(documents, withLock, visit, clock = () => performance.now()) {
  for (let i = 0; i < documents.length;) {
    withLock(() => {
      const stop = Math.min(i + 32, documents.length);
      const until = clock() + 25;
      do {
        visit(documents[i++]);
      } while (i < stop && clock() < until);
    });
  }
}
/**
 * Sync start (and before each new batch), under the sync lock: remove acknowledged entries and leftover temporary files (m4),
 * then journal every file whose bytes differ from its latest journaled or acknowledged revision (records after the others,
 * each record's cited evidence first). `refused` (N3) is the set of refused path and hash pairs that count as known. The scan
 * stops at the first busy journal lock (N2) and returns its LockReport; otherwise null. The next scan catches up. The journal
 * temporary files are swept only under journal.lock (B1: runtime writers create them while holding only that lock).
 */
function journalChanges(files, taskPath, { refused = null } = {}) {
  const folder = syncFolder(files, taskPath);
  const acks = readAcks(folder);
  ensureDir(folder);
  ensureDir(journalDir(folder));
  const busy = error => { if (error?.code === 'journal-busy') return error.lock ?? { verdict: 'error', reason: 'fs-error', code: 'journal-busy' }; throw error; };
  try {
    withJournalLock(folder, () => {
      openEntries(folder, acks, { cleanup: true });
      for (const name of listNames(journalDir(folder))) if (name.endsWith('.tmp')) { try { unlinkSync(join(journalDir(folder), name)); } catch { /* gone */ } }
    });
  } catch (error) { return busy(error); }
  const taskDir = files.path(taskPath);
  const context = { acks, refused };
  try {
    scanJournalChunks(scanTask(files, taskPath).documents,
      action => withJournalLock(folder, action),
      item => journalTaskFile(folder, taskDir, item.path, 'scan', context, journalLocked));
  } catch (error) { return busy(error); }
  return null;
}
/** The refused path and hash pairs of the rejected batch that paused automatic sync (N3), or null. */
function refusedPairs(folder, rejected) {
  if (!Number.isSafeInteger(rejected?.batch_seq) || rejected.retained) return null;
  let stored = null;
  try { stored = readJson(join(folder, 'rejected', seq6(rejected.batch_seq) + '.json'), 64 * 1024 * 1024); } catch { stored = null; }
  const documents = Array.isArray(stored?.body?.documents) ? stored.body.documents : [];
  return new Set(documents.filter(doc => typeof doc?.path === 'string' && typeof doc?.sha256 === 'string').map(doc => doc.path + '\0' + doc.sha256));
}

const tokenField = value => (Number.isSafeInteger(value) && value >= 0 ? value : null);
const textField = value => (typeof value === 'string' && value.length <= 400 ? value : null);
const timeField = value => (typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/.test(value) && Number.isFinite(Date.parse(value)) ? value : null);
const RAW_DROP = new Set(['cwd', 'worktree_root', 'transcript_path', 'path', 'file', 'directory', 'project_dir']);
/** A telemetry request row (plan draft section 5). Absent token fields stay null; raw keeps primitive, non-path fields. */
function requestRow(event) {
  const raw = {};
  for (const [key, value] of Object.entries(event)) {
    if (RAW_DROP.has(key) || (value !== null && typeof value === 'object')) continue;
    // The identity fields stay in raw unchanged: the service checks source_key against requestSourceKey(raw).
    if (key !== 'request_id' && key !== 'client_request_id' && typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\'))) continue;
    raw[key] = value;
  }
  return {
    source_key: requestSourceKey(event), session_id: textField(event.session_id), event_time: timeField(event.timestamp), recorded_at: timeField(event.received_at ?? event.recorded_at),
    agent_type: textField(event.agent_type), dispatch_key: null,
    configured_model: textField(event.configured_model), configured_effort: textField(event.configured_effort),
    requested_model: textField(event.requested_model), requested_effort: textField(event.requested_effort),
    observed_model: textField(event.observed_model), observed_effort: textField(event.observed_effort),
    input_tokens: tokenField(event.input_tokens), output_tokens: tokenField(event.output_tokens), cache_read_tokens: tokenField(event.cache_read_tokens),
    cache_write_tokens: tokenField(event.cache_creation_tokens ?? event.cache_write_tokens), duration_ms: tokenField(event.duration_ms), raw,
  };
}
/**
 * Collector events of a central task's bound sessions (the user collector store, read-only, and capture/), shaped like
 * audit-report collectSources: { events, bindings: [{session_id, task_path}], excluded }. Store failures give no events.
 */
export function centralSources(files, taskPath, { env = process.env } = {}) {
  const sessions = [...new Set(bindingsFor(files, taskPath))];
  return { events: sessionEvents(files, new Set(sessions), env), bindings: sessions.map(session => ({ session_id: session, task_path: taskPath })), excluded: { foreign_root_sessions: [] } };
}
/**
 * Request rows for the task's bound sessions: the user collector store (read-only) and capture/, one per requestSourceKey
 * (request_id, then client_request_id, else the whole event). Failures give [].
 */
function telemetry(files, taskPath, env) {
  const sessions = new Set(bindingsFor(files, taskPath));
  if (!sessions.size) return [];
  const events = sessionEvents(files, sessions, env);
  const rows = new Map();
  for (const event of events) {
    if (!isObject(event) || event.kind !== 'api_request') continue;
    const row = requestRow(event);
    if (!rows.has(row.source_key)) rows.set(row.source_key, row);
  }
  return [...rows.values()].sort((a, b) => (a.source_key < b.source_key ? -1 : 1));
}
function sessionEvents(files, sessions, env) {
  // The collector and hook capture directories contain Claude telemetry only.
  sessions = new Set([...sessions].filter(id => typeof id === 'string' && !id.startsWith('codex.')));
  const events = [];
  if (!sessions.size) return events;
  try {
    const dir = userStoreDir(env);
    const store = dir && existsSync(dir) ? openStore(dir, { create: false }) : null;
    if (store) for (const session of sessions) events.push(...store.readSessionEvents(session));
  } catch { /* the collector store is optional */ }
  for (const name of listNames(files.store.capture)) {
    if (!/^\d{4}-\d{2}-\d{2}\.jsonl$/.test(name)) continue;
    let text = '';
    try { text = readFileSync(join(files.store.capture, name), 'utf8'); } catch { continue; }
    for (const line of text.split('\n')) {
      if (!line.trim()) continue;
      try { const event = JSON.parse(line); if (sessions.has(event?.session_id)) events.push(event); } catch { /* torn line */ }
    }
  }
  return events;
}
/**
 * The pending set (no network, no writes): open journal revisions in journal order, files whose current bytes are not yet
 * journaled or acknowledged, unacked requests and blocked files. documents lists each pending path once.
 */
export function pendingSet(files, taskPath, { env = process.env } = {}) {
  const folder = syncFolder(files, taskPath);
  const acks = readAcks(folder);
  const revisions = openEntries(folder, acks);
  const scan = scanTask(files, taskPath);
  const unjournaled = [];
  for (const item of scan.documents) {
    const bytes = readFileSync(item.abs);
    const sha256 = sha256Raw(bytes);
    if (!knownRevision(item.path, sha256, revisions, acks)) unjournaled.push({ ...item, bytes, sha256 });
  }
  const byTag = new Map(scan.documents.map(item => [pathTag(item.path), item.path]));
  const paths = [];
  for (const entry of revisions) {
    const path = byTag.get(entry.tag) ?? readJournalEntry(entry).path ?? null;
    if (path !== null && !paths.includes(path)) paths.push(path);
  }
  for (const item of unjournaled) if (!paths.includes(item.path)) paths.push(item.path);
  const requests = telemetry(files, taskPath, env).filter(row => !acks.requests.has(row.source_key));
  return { documents: paths.map(path => ({ path })), revisions, unjournaled, requests, blocked: scan.blocked, acks };
}
const revisionCount = pending => pending.revisions.length + pending.unjournaled.length;

// ------------------------------------------------------------------------------------------------------------------
// State, outbox and lock

function readState(folder) {
  let state = null;
  try { state = readJson(join(folder, 'state.json')); } catch { state = null; }
  return { schema_version: 1, next_batch_seq: 1, last_success_at: null, last_error: null, backoff_until: null, rejected: null, consecutive_failures: 0, ...(isObject(state) ? state : {}) };
}
const writeState = (folder, state) => atomicJson(join(folder, 'state.json'), state);
function outboxEntries(folder) {
  return listNames(join(folder, 'outbox')).filter(name => /^\d{6}\.json$/.test(name)).map(name => ({ name, seq: Number(name.slice(0, 6)), path: join(folder, 'outbox', name) }));
}
/** Restart rule: max(state.next_batch_seq, highest outbox/rejected seq + 1, highest acked batch_seq + 1). */
function nextSequence(folder, state, acks) {
  let next = Number.isSafeInteger(state.next_batch_seq) ? state.next_batch_seq : 1;
  for (const sub of ['outbox', 'rejected']) for (const name of listNames(join(folder, sub))) if (/^\d{6}\.json$/.test(name)) next = Math.max(next, Number(name.slice(0, 6)) + 1);
  for (const seq of acks.batches) next = Math.max(next, seq + 1);
  return next;
}
/**
 * sync.lock (owner-lock.mjs, wait 0): only a dead owner's lock or an invalid lock unchanged for 5 s is recovered, under a
 * guard; a live owner, or one that cannot be verified, gives busy with the LockReport. -> { held: true, release, retry } |
 * { held: false, report }
 */
function acquireSyncLock(folder) {
  return acquireOwnerLock({ file: join(folder, 'sync.lock'), label: lockLabel(folder, 'sync.lock'), kind: SYNC_LOCK_KIND, waitMs: 0, guardWaitMs: GUARD_WAIT_MS,
    pollMs: LOCK_POLL_MS, expensive: true, deps: lockDeps() });
}
/** Leftover temporary files of the outbox and of state.json (only sync writes them), removed under sync.lock. */
function sweepSyncTemporaries(folder) {
  for (const name of listNames(join(folder, 'outbox'))) if (!/^\d{6}\.json$/.test(name) && /\.tmp/.test(name)) { try { unlinkSync(join(folder, 'outbox', name)); } catch { /* retried next time */ } }
  for (const name of listNames(folder)) if (/^state\.json\..+\.tmp$/.test(name)) { try { unlinkSync(join(folder, name)); } catch { /* retried next time */ } }
}
/** The task result category (plan revision 002 section 3.6) of a finished sync. */
function resultCategory(status, extra) {
  switch (status) {
    case 'synced': return 'synced';
    case 'pending': return extra.reason === 'deadline' ? 'budget' : extra.reason === 'journal-busy' ? 'journal-busy' : 'error';
    case 'rejected': return 'rejected';
    case 'backoff': return 'backoff';
    case 'not-configured': return 'not-configured';
    case 'offline': return 'network';
    default: return 'error';
  }
}
/** The category of a failed request: the transport code of httpJson, refined by its underlying cause. */
function requestCategory(error) {
  switch (error?.code) {
    case 'connect-timeout': return 'connect-timeout';
    case 'timeout': return 'request-timeout';
    case 'tls-failed': return 'tls-failed';
    // Refused, or accepted and reset before any response (a relayed loopback port without a listener behaves so).
    case 'network': return error?.cause === 'ECONNREFUSED' || error?.cause === 'ECONNRESET' ? 'service-unreachable' : 'network';
    default: return 'error';
  }
}
/** The pending counts of a task (the `pending` shape of a result), or null when they cannot be read. */
function pendingCounts(files, taskPath, env) {
  try {
    const pending = pendingSet(files, taskPath, { env });
    return { documents: pending.documents.length, revisions: revisionCount(pending), requests: pending.requests.length, outbox: outboxEntries(syncFolder(files, taskPath)).length, blocked: pending.blocked.length };
  } catch { return null; }
}

// ------------------------------------------------------------------------------------------------------------------
// HTTP client (node:http/https only)

/**
 * Strict loopback test for plain-HTTP service URLs: an IPv4 literal in 127.0.0.0/8 (net.isIP === 4), `localhost`, or the
 * IPv6 loopback `::1` / `[::1]`. Anything else (including names such as 127.example.com) is not loopback.
 */
export function isLoopbackHost(host) {
  if (typeof host !== 'string') return false;
  const value = host.toLowerCase();
  if (value === 'localhost' || value === '::1' || value === '[::1]') return true;
  return isIP(value) === 4 && value.split('.')[0] === '127';
}
/** POST/GET JSON with a connect timeout and a total deadline. Resolves { status, body } or rejects with { code }. */
export function httpJson(settings, method, path, token, payload, { connectMs, deadline, maxBytes = 64 * 1024 * 1024 }) {
  return new Promise((resolve, reject) => {
    const url = new URL(settings.serviceUrl);
    const secure = url.protocol === 'https:';
    if (!secure && !isLoopbackHost(url.hostname)) { reject(Object.assign(new Error('insecure'), { code: 'insecure-service-url' })); return; }
    const remaining = deadline - Date.now();
    if (remaining <= 0) { reject(Object.assign(new Error('timeout'), { code: 'timeout' })); return; }
    const data = payload === undefined ? null : Buffer.from(payload, 'utf8');
    const base = url.pathname.replace(/\/+$/, '');
    const options = { method, hostname: url.hostname.replace(/^\[|\]$/g, ''), port: url.port || (secure ? 443 : 80), path: base + path,
      headers: { accept: 'application/json', authorization: 'Bearer ' + token, ...(data ? { 'content-type': 'application/json', 'content-length': data.length } : {}) } };
    if (secure) {
      options.rejectUnauthorized = true;
      if (settings.caFile) options.ca = readFileSync(settings.caFile);
      if (isIP(options.hostname) === 0) options.servername = options.hostname;
    }
    let settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(total); clearTimeout(connect); if (error) reject(error); else resolve(value); };
    const req = (secure ? httpsRequest : httpRequest)(options, res => {
      clearTimeout(connect);
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > maxBytes) { req.destroy(); finish(Object.assign(new Error('too large'), { code: 'response-too-large' })); } else chunks.push(chunk); });
      res.on('end', () => {
        let body = null;
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
        finish(null, { status: res.statusCode, body });
      });
      res.on('error', () => finish(Object.assign(new Error('network'), { code: 'network' })));
    });
    const connect = setTimeout(() => { req.destroy(); finish(Object.assign(new Error('connect timeout'), { code: 'connect-timeout' })); }, Math.min(connectMs, remaining));
    const total = setTimeout(() => { req.destroy(); finish(Object.assign(new Error('timeout'), { code: 'timeout' })); }, remaining);
    req.once('socket', socket => {
      // The viewer makes many reads on keep-alive sockets. A reused socket
      // won't emit another connect event, so never attach a listener to it.
      if (req.reusedSocket || (!socket.connecting && !socket.secureConnecting)) clearTimeout(connect);
      else socket.once(secure ? 'secureConnect' : 'connect', () => clearTimeout(connect));
    });
    // `cause` keeps the transport code (for example ECONNREFUSED) for the result category; `code` stays as before.
    req.on('error', error => finish(Object.assign(new Error('network'), { code: /CERT|SSL|TLS/i.test(String(error?.code)) ? 'tls-failed' : 'network',
      cause: typeof error?.code === 'string' ? error.code : null })));
    if (data) req.write(data);
    req.end();
  });
}

/** Service settings and the project credential, or { problem } without any network use. */
function serviceSettings(files, env) {
  let central;
  try { central = resolveAuditCentral({ env, repositoryRoot: files.repoRoot }); } catch { return { problem: 'central-settings-invalid' }; }
  const serviceUrl = central.service_url.value;
  if (!serviceUrl) return { problem: 'service-not-configured' };
  const dir = central.credential_dir.value;
  if (!dir) return { problem: 'credential-missing' };
  let credential;
  try {
    const value = JSON.parse(readSecretFile(join(dir, files.project.id + '.json'), { label: 'the project credential file' }));
    if (value?.kind !== 'kordrun-audit-credential' || value?.schema_version !== 1 || value?.project !== files.project.id || typeof value?.credential !== 'string') return { problem: 'credential-invalid' };
    credential = value.credential;
  } catch { return { problem: 'credential-missing' }; }
  return { serviceUrl, caFile: central.ca_file.value, token: credential };
}

// ------------------------------------------------------------------------------------------------------------------
// Sync procedure (plan revision 3 section 5.2)

function taskHeader(files, taskPath, index) {
  let task = {};
  try { task = JSON.parse(files.read(taskPath, 'task.json').toString('utf8')); } catch { task = {}; }
  const id = taskPath.split('/').at(-1);
  return { audit_id: index.audit_id, slug: id.replace(/^\d{4}-\d{2}-\d{2}-/, ''), workflow: task.workflow ?? null, branch: task.branch ?? null,
    tasks_root: taskPath.split('/').slice(0, -1).join('/'), created_at: task.created_at ?? index.created_at };
}
/**
 * The next batch: the longest prefix of open journal revisions in journal order, ending at the first path already in the
 * batch or at the count or size limit, so a later entry never overtakes an earlier one (M1); then unacked requests once every
 * open revision fits. Within a batch the records follow the other documents. Returns the outbox file content, null when
 * nothing is pending, { setAside: true } when a corrupt entry was moved aside (the caller scans again), or { transient: true }
 * when the first entry could not be read for now (the caller stops and retries later).
 */
function buildBatch(files, taskPath, pending, seq, index) {
  const chosen = [], requests = [], seen = new Set();
  let bytes = 0, consumed = 0;
  for (const entry of pending.revisions) {
    if (seen.has(entry.tag)) break;
    const revision = readJournalEntry(entry);
    if (revision.state === 'corrupt') { setAsideEntry(syncFolder(files, taskPath), entry); return { setAside: true }; } // m1: the next scan journals the current bytes
    if (revision.state === 'transient') { if (!chosen.length) return { transient: true }; break; } // m1 residual: retried later, never skipped
    // Serialized size: base64 content plus the path and the fixed per-document fields.
    const cost = Math.ceil(revision.size / 3) * 4 + revision.path.length + DOCUMENT_OVERHEAD;
    if (chosen.length >= MAX_BATCH_DOCUMENTS || (chosen.length && bytes + cost > MAX_BATCH_BODY_BYTES)) break;
    bytes += cost;
    seen.add(entry.tag);
    chosen.push(revision);
    consumed++;
  }
  if (consumed === pending.revisions.length) {
    for (const row of pending.requests) {
      const cost = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (requests.length >= MAX_BATCH_REQUESTS || ((chosen.length || requests.length) && bytes + cost > MAX_BATCH_BODY_BYTES)) break;
      bytes += cost;
      requests.push(row);
    }
  }
  if (!chosen.length && !requests.length) return null;
  const isRecord = revision => revision.path.startsWith('records/');
  const ordered = [...chosen.filter(revision => !isRecord(revision)), ...chosen.filter(isRecord)];
  const documents = ordered.map(revision => ({ path: revision.path, content_base64: revision.bytes.toString('base64'), size: revision.size, sha256: revision.sha256,
    sha256_utf8_lf: sha256Utf8Lf(revision.bytes), captured_at: revision.journaled_at }));
  const batchUuid = randomUUID();
  const items = sha256Raw(canonical({ documents: documents.map(({ captured_at: _, ...rest }) => rest), requests }));
  const key = sha256Raw('kordrun-batch-v1\n' + index.audit_id + '\n' + files.store.machineId + '\n' + seq + '\n' + batchUuid + '\n' + items);
  const body = { schema_version: 1, idempotency_key: key, machine_id: files.store.machineId, client: { runtime: CLIENT_RUNTIME, version: null }, batch_seq: seq, batch_uuid: batchUuid,
    task: taskHeader(files, taskPath, index), documents, requests };
  return { schema_version: 1, batch_seq: seq, batch_uuid: batchUuid, idempotency_key: key, revisions: ordered.map(revision => ({ id: revision.id, path: revision.path, sha256: revision.sha256 })), body };
}
const PERMANENT = status => status >= 400 && status < 500 && ![408, 425, 429].includes(status);
/** 409 and 422 refuse the batch's content: only then do its revisions leave the journal (M2, N1). */
const CONTENT_REFUSAL = status => status === 409 || status === 422;
function backoff(state, code) {
  const failures = (state.consecutive_failures ?? 0) + 1;
  const minutes = BACKOFF_MINUTES[Math.min(failures, BACKOFF_MINUTES.length) - 1];
  return { ...state, consecutive_failures: failures, last_error: { code, at: now() }, backoff_until: new Date(Date.now() + minutes * 60000).toISOString() };
}
function summarize(files, taskPath, state, env, status, extra = {}) {
  let pending = { documents: [], revisions: [], unjournaled: [], requests: [], blocked: [] };
  try { pending = pendingSet(files, taskPath, { env }); } catch { /* reported as unknown below */ }
  const folder = syncFolder(files, taskPath);
  return { status, pending: { documents: pending.documents.length, revisions: revisionCount(pending), requests: pending.requests.length, outbox: outboxEntries(folder).length, blocked: pending.blocked.length },
    journal_set_aside: setAsideCount(folder), last_success_at: state.last_success_at, last_error: state.last_error?.code ?? null, backoff_until: state.backoff_until, rejected: state.rejected, ...extra };
}

/**
 * Sync one task. explicit (runtime sync) ignores backoff and clears a rejection; automatic sync is bounded (2 s connect, 10 s
 * total), skips while in backoff or rejected, and never throws. Returns the audit_sync summary.
 *
 * Bug 2026-12-16 (plan revisions 002 and 003): sync.lock and journal.lock are owner locks (owner-lock.mjs). The budget (the
 * per-task totalMs, or `deadlineAt` for one overall deadline) is checked before scanning, before building a batch and before
 * sending one, and gives `pending` with reason `deadline` and category `budget` without backoff; explicit requests have their
 * own timeout (requestMs) and are never cut off by the budget. Every result carries `category`, `progress`, `duration_ms`
 * (explicit: also `pending_before`); every busy and pending result a top-level `reason`, busy also `lock`. state.json gains
 * last_attempt_at and last_category (additive). `limits` (tests) replaces { connectMs, requestMs, totalMs } fields.
 */
export async function syncTask(files, taskPath, { explicit = false, env = process.env, limits, deadlineAt = null } = {}) {
  // Unlike start, sync must refer to an initialized local task. Check this
  // before making any queue directories, taking locks or creating an index.
  requireLocalTask(files, taskPath);
  let task;
  try { task = readJson(files.path(taskPath, 'task.json')); } catch { /* refused below */ }
  if (task?.id !== taskPath.split('/').at(-1) || !['feature', 'bug'].includes(task.workflow) ||
      (task.configuration && task.configuration.project_id !== files.project.id)) {
    throw precondition('task-invalid', 'The local task metadata does not match the requested task.');
  }
  const bounds = { ...(explicit ? EXPLICIT : AUTO), ...(limits ?? {}) };
  const startedMs = Date.now(), startedAt = new Date(startedMs).toISOString();
  const deadline = Number.isFinite(deadlineAt) ? deadlineAt : startedMs + bounds.totalMs;
  const folder = syncFolder(files, taskPath);
  ensureDir(folder);
  ensureDir(join(folder, 'outbox'));
  ensureDir(join(folder, 'rejected'));
  const lock = acquireSyncLock(folder);
  if (!lock.held) {
    const reason = lockReason(lock.report);
    return summarize(files, taskPath, readState(folder), env, 'busy', { reason, category: lockCategory(reason), lock: lockField('sync', lock.report, taskPath),
      duration_ms: Date.now() - startedMs });
  }
  testExit('lock');
  let state = readState(folder);
  const progress = { batches: 0, documents: 0, revisions: 0, requests: 0 };
  let pendingBefore = null, outboxRetry = null;
  // N2: after the first busy journal lock this run scans no more and reports journal_busy: true with the journal lock.
  let journalLock = null;
  const scan = options => { if (!journalLock) journalLock = journalChanges(files, taskPath, options); };
  const done = (status, extra = {}) => {
    const category = extra.category ?? resultCategory(status, extra);
    state = { ...state, last_attempt_at: startedAt, last_category: category };
    try { writeState(folder, state); } catch { /* the result stands; the next run writes it */ }
    const lockInfo = journalLock ? { journal_busy: true, lock: lockField('journal', journalLock, taskPath) }
      : lock.retry ? { lock: { name: 'sync', label: lockLabel(folder, 'sync.lock'), retry: lock.retry } } : {};
    return summarize(files, taskPath, state, env, status, { ...extra, category, ...lockInfo, progress, duration_ms: Date.now() - startedMs,
      ...(pendingBefore ? { pending_before: pendingBefore } : {}), ...(outboxRetry ? { outbox_retry: outboxRetry } : {}) });
  };
  try {
    const index = ensureTaskIndex(files, taskPath);
    sweepSyncTemporaries(folder);
    if (explicit) pendingBefore = pendingCounts(files, taskPath, env);
    if (Date.now() >= deadline) return done('pending', { reason: 'deadline' });
    const pausedAuto = Boolean(state.rejected) && !explicit;
    if (explicit && state.rejected) { state = { ...state, rejected: null }; writeState(folder, state); }
    // Revisions changed out of band (agents write some files directly) are journaled before any upload or backoff. During a
    // pause after a content refusal the scan continues, with the refused path and hash pairs counted as known (N3), so the
    // next explicit sync journals the repaired or unchanged current bytes once (M2).
    scan({ refused: pausedAuto ? refusedPairs(folder, state.rejected) : null });
    if (pausedAuto) return done('rejected');
    if (!explicit && state.backoff_until && Date.parse(state.backoff_until) > Date.now()) return done('backoff');
    const service = serviceSettings(files, env);
    if (service.problem) return done('not-configured', { reason: service.problem });
    for (let rounds = 0; rounds < 10000; rounds++) {
      if (Date.now() >= deadline) return done('pending', { reason: 'deadline' });
      const acks = readAcks(folder);
      let entry = outboxEntries(folder)[0] ?? null;
      if (entry && acks.batches.has(entry.seq)) {
        // An acknowledged batch left by a crash: removed without sending; a sharing violation is retried within GUARD_WAIT_MS.
        const removed = unlinkWithRetry(entry.path, 'retry-outbox');
        if (removed.retry) outboxRetry = removed.retry;
        if (!removed.ok) return done('pending', { reason: 'outbox-unlink-failed', code: removed.code });
        continue;
      }
      if (!entry) {
        scan();
        const pending = pendingSet(files, taskPath, { env });
        const seq = nextSequence(folder, state, acks);
        const batch = buildBatch(files, taskPath, pending, seq, index);
        if (batch?.setAside) continue;
        if (batch?.transient) return done('pending', { reason: 'journal-read-failed' });
        if (!batch) return done(journalLock ? 'pending' : 'synced', journalLock ? { reason: 'journal-busy' } : {});
        const path = join(folder, 'outbox', seq6(seq) + '.json');
        atomicJson(path, batch);
        testExit('outbox-written');
        state = { ...state, next_batch_seq: seq + 1 };
        writeState(folder, state);
        testExit('outbox');
        entry = { name: seq6(seq) + '.json', seq, path };
      }
      if (Date.now() >= deadline) return done('pending', { reason: 'deadline' });
      const stored = readJson(entry.path, 64 * 1024 * 1024);
      let response;
      try {
        response = await httpJson(service, 'POST', '/v1/projects/' + encodeURIComponent(files.project.id) + '/batches', service.token, JSON.stringify(stored.body),
          { connectMs: bounds.connectMs, deadline: Number.isFinite(bounds.requestMs) ? Date.now() + bounds.requestMs : deadline });
      } catch (error) {
        state = backoff(state, error?.code ?? 'network');
        writeState(folder, state);
        return done('offline', { category: requestCategory(error) });
      }
      if (response.status === 200 || response.status === 201) {
        testExit('send');
        const at = now(), batchId = typeof response.body?.batch_id === 'string' ? response.body.batch_id : null;
        const revisions = new Map((Array.isArray(response.body?.documents) ? response.body.documents : []).map(item => [item?.path + '\0' + item?.sha256, item?.revision ?? null]));
        const journaled = new Map((Array.isArray(stored.revisions) ? stored.revisions : []).map(item => [item?.path + '\0' + item?.sha256, item?.id]));
        const lines = [
          ...stored.body.documents.map(doc => JSON.stringify({ t: 'doc', path: doc.path, sha256: doc.sha256, revision: revisions.get(doc.path + '\0' + doc.sha256) ?? null,
            ...(typeof journaled.get(doc.path + '\0' + doc.sha256) === 'string' ? { rev: journaled.get(doc.path + '\0' + doc.sha256) } : {}), batch_id: batchId, batch_seq: stored.batch_seq, acked_at: at })),
          ...stored.body.requests.map(row => JSON.stringify({ t: 'req', source_key: row.source_key, batch_id: batchId, batch_seq: stored.batch_seq, acked_at: at })),
        ];
        appendDurable(join(folder, 'acks.jsonl'), lines.join('\n') + '\n');
        testExit('ack');
        progress.batches += 1;
        progress.documents += stored.body.documents.length;
        progress.revisions += [...journaled.values()].filter(id => typeof id === 'string').length;
        progress.requests += stored.body.requests.length;
        // The acks are durable: the acknowledged revisions' bytes leave the journal, then the batch file goes (a batch file that
        // cannot be removed now is removed, without sending, by the next round).
        for (const id of journaled.values()) { if (typeof id === 'string' && JOURNAL_NAME.test(id + '.json')) { try { unlinkSync(join(journalDir(folder), id + '.json')); } catch { /* gone */ } } }
        testExit('journal-released');
        try { unlinkSync(entry.path); } catch { /* gone, or removed by the next round */ }
        testExit('outbox-removed');
        state = { ...state, last_success_at: at, last_error: null, backoff_until: null, consecutive_failures: 0 };
        writeState(folder, state);
        continue;
      }
      if (PERMANENT(response.status)) {
        const code = typeof response.body?.error === 'string' && /^[a-z0-9-]{1,64}$/.test(response.body.error) ? response.body.error : 'http-' + response.status;
        if (!CONTENT_REFUSAL(response.status)) {
          // N1: a refusal that is not about the content (401, 403, 404, 405, 413, ...) keeps the batch in the outbox with its
          // journal entries; automatic sync pauses with the code and an explicit sync retries the same batch once it is fixed.
          state = { ...state, rejected: { batch_seq: stored.batch_seq, code, retained: true }, last_error: { code, at: now() } };
          writeState(folder, state);
          return done('rejected');
        }
        atomicJson(join(folder, 'rejected', entry.name), { ...stored, error: { status: response.status, code, at: now() } });
        testExit('rejected-written');
        // M2: the refused revisions leave the journal with their batch (the rejected file keeps their bytes), so the next
        // explicit sync journals the files' current bytes instead of resending the refused revisions.
        for (const item of Array.isArray(stored.revisions) ? stored.revisions : []) {
          if (typeof item?.id === 'string' && JOURNAL_NAME.test(item.id + '.json')) { try { unlinkSync(join(journalDir(folder), item.id + '.json')); } catch { /* gone */ } }
        }
        testExit('rejected-released');
        try { unlinkSync(entry.path); } catch { /* gone */ }
        state = { ...state, rejected: { batch_seq: stored.batch_seq, code }, last_error: { code, at: now() } };
        writeState(folder, state);
        return done('rejected');
      }
      state = backoff(state, 'http-' + response.status);
      writeState(folder, state);
      return done('offline', { category: response.status >= 500 ? 'http-5xx' : 'network' });
    }
    return done('pending', { reason: 'round-limit' });
  } finally { lock.release(); }
}

/** Best-effort automatic sync: never throws; the result is the `audit_sync` field. */
export async function autoSync(files, taskPath, options = {}) {
  try { return await syncTask(files, taskPath, { ...options, explicit: false }); } catch (error) {
    return { status: 'error', error: error?.code === PRECONDITION ? error.precondition : 'sync-failed', category: 'error' };
  }
}

// ------------------------------------------------------------------------------------------------------------------
// Status (no network)

function taskStatus(files, taskPath, env) {
  const folder = syncFolder(files, taskPath);
  const state = readState(folder);
  let pending = { documents: [], revisions: [], unjournaled: [], requests: [], blocked: [] };
  try { pending = pendingSet(files, taskPath, { env }); } catch { /* unreadable task */ }
  return { task: taskPath, audit_id: taskIndex(files, taskPath)?.audit_id ?? null, pending_documents: pending.documents.map(item => item.path), pending_revisions: revisionCount(pending),
    pending_requests: pending.requests.length,
    outbox_batches: outboxEntries(folder).length, blocked: pending.blocked.map(item => ({ path: item.path, size: item.size, reason: item.reason })), journal_set_aside: setAsideCount(folder),
    last_success_at: state.last_success_at, last_error: state.last_error?.code ?? null, backoff_until: state.backoff_until, rejected: state.rejected,
    consecutive_failures: Number.isSafeInteger(state.consecutive_failures) ? state.consecutive_failures : 0, last_attempt_at: typeof state.last_attempt_at === 'string' ? state.last_attempt_at : null,
    last_category: typeof state.last_category === 'string' ? state.last_category : null, locks: taskLocks(folder) };
}
/**
 * The task's existing locks, read only with the cheap rules (owner-lock inspectOwnerLock; a holder that needs the process-table
 * lookup is `unverified`): [{ name, verdict, reason, holder_pid, age_seconds, token, identity }]; empty without locks.
 */
function taskLocks(folder) {
  const locks = [];
  for (const [name, [file, kind]] of Object.entries(LOCK_FILES)) {
    const report = inspectOwnerLock({ file: join(folder, file), label: lockLabel(folder, file), kind, deps: lockDeps() });
    if (report) locks.push({ name, verdict: report.verdict, reason: report.reason, holder_pid: report.holder_pid, age_seconds: report.age_seconds, token: report.token, identity: report.identity });
  }
  return locks;
}
function projectTasks(files) {
  const tasks = [];
  for (const name of listNames(files.store.index)) {
    if (!/^[a-z0-9][a-z0-9-]*\.json$/.test(name)) continue;
    try {
      const path = readJson(join(files.store.index, name))?.task_path;
      // Store-wide status has no checkout configuration. Sync always has one.
      if (centralTaskId(path, files.project.tasksRoot) === name.slice(0, -5)) tasks.push(path);
    } catch { /* skipped */ }
  }
  return tasks;
}
/** Status of one project's tasks in the store (no network). */
export function projectStatus(files, { env = process.env } = {}) {
  const tasks = projectTasks(files).filter(taskPath => existsSync(files.path(taskPath))).map(taskPath => taskStatus(files, taskPath, env));
  return { project: files.project.id, tasks };
}
/**
 * Store-wide status for `kordrun status` (no network, no configuration): per project the tasks with pending documents or
 * requests, outbox batches, blocked files, the latest upload and the latest error code. Machine paths are never returned.
 */
export function syncStatus({ syncDir, env = process.env } = {}) {
  const result = { layout: false, projects: [], totals: { tasks: 0, pending_tasks: 0, pending_documents: 0, pending_revisions: 0, pending_requests: 0, outbox_batches: 0, blocked: 0, rejected: 0 }, last_success_at: null, last_error: null };
  if (!syncDir) return result;
  let store;
  try { store = openSyncStore(syncDir); } catch { return { ...result, layout: true, error: 'unreadable-layout' }; }
  if (!store) return result;
  result.layout = true;
  for (const id of listNames(join(syncDir, 'projects'))) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(id)) continue;
    const files = filesFrom(syncDir, syncDir, store.machineId, { id });
    const status = projectStatus(files, { env });
    result.projects.push(status);
    for (const task of status.tasks) {
      const t = result.totals;
      t.tasks++;
      if (task.pending_documents.length || task.pending_revisions || task.pending_requests || task.outbox_batches) t.pending_tasks++;
      t.pending_documents += task.pending_documents.length; t.pending_revisions += task.pending_revisions; t.pending_requests += task.pending_requests; t.outbox_batches += task.outbox_batches;
      t.blocked += task.blocked.length; if (task.rejected) t.rejected++;
      if (task.last_success_at && (!result.last_success_at || task.last_success_at > result.last_success_at)) result.last_success_at = task.last_success_at;
      if (task.last_error) result.last_error = task.last_error;
    }
  }
  return result;
}
/** True when a sync store layout exists at the resolved sync_dir or the central settings file exists (status gating). */
export function syncSectionWanted({ env = process.env } = {}) {
  if (centralFilePresent({ env })) return true;
  try {
    const dir = resolveAuditCentral({ env }).sync_dir.value;
    return Boolean(dir && existsSync(join(dir, 'layout.json')));
  } catch { return false; } // a resolution error with neither a settings file nor a store: no section
}

// ------------------------------------------------------------------------------------------------------------------
// Verify (central index vs local hashes)

/** The constant capture-coverage note of `sync verify`: a complete result covers only what this machine observed. */
export const CAPTURE_COVERAGE = 'verify compares only events this machine observed; it does not prove that Claude emitted, or the collector received, every event';
const REQUEST_KEY_PAGE = 10000;

/** Stored request source keys of a task (paged GET .../request-keys). Resolves { keys } or { status } for a non-200 response. */
async function storedRequestKeys(service, files, auditId, deadline) {
  const keys = new Set();
  let after = null;
  for (let page = 0; page < 100000; page++) {
    const query = '?limit=' + REQUEST_KEY_PAGE + (after ? '&after=' + after : '');
    const response = await httpJson(service, 'GET', '/v1/projects/' + encodeURIComponent(files.project.id) + '/tasks/' + encodeURIComponent(auditId) + '/request-keys' + query,
      service.token, undefined, { connectMs: EXPLICIT.connectMs, deadline });
    if (response.status !== 200 || !Array.isArray(response.body?.source_keys)) return { status: response.status };
    for (const key of response.body.source_keys) if (typeof key === 'string') keys.add(key);
    const next = response.body.next_after;
    if (typeof next !== 'string' || !/^[0-9a-f]{64}$/.test(next) || next === after) return { keys };
    after = next;
  }
  return { keys };
}

/**
 * `sync verify`: the central documents and request keys against this machine's task. complete (exit 0) only when every local
 * document is stored with the same sha256, every locally observed request source key is stored, and nothing is pending
 * (journal revisions, unjournaled changes, requests, outbox batches), rejected or blocked; otherwise incomplete (exit 1).
 * unavailable is exit 3. Output: missing, mismatched, requests {local, stored, missing}, pending {documents, revisions,
 * requests, outbox, rejected, blocked}, blocked and capture_coverage.
 */
export async function verifyTask(files, taskPath, { env = process.env } = {}) {
  const scan = scanTask(files, taskPath);
  const index = taskIndex(files, taskPath);
  const folder = syncFolder(files, taskPath);
  let pendingItems = { documents: [], revisions: [], unjournaled: [], requests: [], blocked: scan.blocked };
  try { pendingItems = pendingSet(files, taskPath, { env }); } catch { /* counted from the scan */ }
  const state = readState(folder);
  const pending = { documents: pendingItems.documents.length, revisions: revisionCount(pendingItems), requests: pendingItems.requests.length,
    outbox: outboxEntries(folder).length, rejected: state.rejected ? 1 : 0, blocked: scan.blocked.length };
  let localKeys = [];
  try { localKeys = telemetry(files, taskPath, env).map(row => row.source_key); } catch { localKeys = []; }
  const base = { task: taskPath, audit_id: index?.audit_id ?? null, blocked: scan.blocked.map(item => ({ path: item.path, size: item.size, reason: item.reason })), pending,
    journal_set_aside: setAsideCount(folder),
    capture_coverage: CAPTURE_COVERAGE };
  const requestsOf = stored => ({ local: localKeys.length, stored: stored === null ? 0 : localKeys.filter(key => stored.has(key)).length,
    missing: stored === null ? localKeys.length : localKeys.filter(key => !stored.has(key)).length });
  const service = serviceSettings(files, env);
  if (service.problem) return { ...base, status: 'unavailable', reason: service.problem, exitCode: 3 };
  const allMissing = () => ({ ...base, status: 'incomplete', missing: scan.documents.map(item => item.path), mismatched: [], requests: requestsOf(null), exitCode: 1 });
  if (!index) return allMissing();
  const deadline = Date.now() + EXPLICIT.totalMs;
  let response;
  try {
    response = await httpJson(service, 'GET', '/v1/projects/' + encodeURIComponent(files.project.id) + '/tasks/' + encodeURIComponent(index.audit_id), service.token, undefined,
      { connectMs: EXPLICIT.connectMs, deadline });
  } catch (error) { return { ...base, status: 'unavailable', reason: error?.code ?? 'network', exitCode: 3 }; }
  if (response.status === 404) return allMissing();
  if (response.status !== 200 || !Array.isArray(response.body?.documents)) return { ...base, status: 'unavailable', reason: 'http-' + response.status, exitCode: 3 };
  const central = new Map(response.body.documents.map(item => [item?.path, item?.sha256]));
  const missing = [], mismatched = [];
  for (const item of scan.documents) {
    const sha = sha256Raw(readFileSync(item.abs));
    if (!central.has(item.path)) missing.push(item.path);
    else if (central.get(item.path) !== sha) mismatched.push(item.path);
  }
  // Request keys are fetched only when this machine observed requests for the task.
  let stored = new Set();
  if (localKeys.length) {
    let keys;
    try { keys = await storedRequestKeys(service, files, index.audit_id, deadline); } catch (error) { return { ...base, status: 'unavailable', reason: error?.code ?? 'network', missing, mismatched, exitCode: 3 }; }
    // m2: the task lookup succeeded, so a 404 here means a service without the request-keys route (older), not "none stored".
    if (keys.status !== undefined) return { ...base, status: 'unavailable', reason: keys.status === 404 ? 'request-keys-unsupported' : 'http-' + keys.status, missing, mismatched, exitCode: 3 };
    stored = keys.keys;
  }
  const requests = requestsOf(stored);
  const nothingPending = Object.values(pending).every(count => count === 0);
  const complete = !missing.length && !mismatched.length && !requests.missing && nothingPending;
  return { ...base, status: complete ? 'complete' : 'incomplete', missing, mismatched, requests, exitCode: complete ? 0 : 1 };
}

// ------------------------------------------------------------------------------------------------------------------
// Summary (<tasks.root>/<task-id>.md, the only repository file of an opted-in task)

const mdText = value => String(value ?? '').replaceAll('\r\n', '\n').trim();
function firstParagraph(text) {
  const blocks = mdText(text).split(/\n\s*\n/).map(block => block.trim()).filter(block => block && !block.startsWith('#'));
  return blocks[0] ?? null;
}
/** Deterministic summary content for a tree task (records are authoritative). */
export function renderSummary(files, taskPath) {
  const tasksRoot = taskPath.split('/').slice(0, -1).join('/');
  const id = taskPath.split('/').at(-1);
  const records = readTaskRecords(files.auditRoot, taskPath, { tasksRoot });
  let task = {};
  try { task = JSON.parse(files.read(taskPath, 'task.json').toString('utf8')); } catch { task = {}; }
  const index = taskIndex(files, taskPath);
  const project = files.project.id;
  const events = records.map(record => record.event);
  const outcomes = events.filter(event => event.type === 'outcome');
  const main = outcomes.filter(event => event.follow_up_id === null).at(-1) ?? null;
  let changed = 'not recorded';
  if (main) { try { changed = firstParagraph(files.read(taskPath, main.evidence_path).toString('utf8')) ?? 'not recorded'; } catch { changed = 'not recorded'; } }
  const verification = events.filter(event => event.type === 'checkpoint' || event.type === 'delivery').at(-1);
  const routes = events.filter(event => event.type === 'route');
  const dispatches = events.filter(event => event.type === 'dispatch');
  const workers = new Set(dispatches.map(event => event.worker_id).filter(Boolean));
  const followUps = new Map();
  for (const event of events) {
    if (event.type === 'follow-up' && event.action === 'start' && !followUps.has(event.follow_up_id)) followUps.set(event.follow_up_id, 'open');
    if (event.type === 'outcome' && event.follow_up_id) followUps.set(event.follow_up_id, event.outcome);
    if (event.type === 'follow-up' && event.action === 'finish') followUps.set(event.follow_up_id, event.outcome);
  }
  let open = [];
  try { open = openItems(files.auditRoot, taskPath, { tasksRoot }).items; } catch { open = []; }
  const line = value => mdText(value).replaceAll('\n', ' ');
  const lines = [
    SUMMARY_MARKER,
    '# ' + id,
    '',
    '- Audit ID: ' + (index?.audit_id ?? 'not recorded'),
    '- Project: ' + project,
    '- Workflow: ' + (task.workflow ?? 'not recorded'),
    '- Branch: ' + (task.branch ?? 'not recorded'),
    '- Started: ' + (task.created_at ?? 'not recorded'),
    '- Audit: kordrun-audit://' + project + '/tasks/' + (index?.audit_id ?? 'unknown') + ' (service path /v1/projects/' + project + '/tasks/' + (index?.audit_id ?? 'unknown') + ')',
    '',
    '## What changed',
    '',
    changed,
    '',
    '## Verification',
    '',
    verification ? 'Latest ' + verification.type + ' record' + (verification.state ? ' (' + verification.state + ')' : '') + (verification.checkpoint ? ' (' + verification.checkpoint + ')' : '') + '.' : 'not recorded',
    '',
    '## Workflow performance',
    '',
    '- Routes: ' + routes.length + (routes.length ? ' (latest ' + (routes.at(-1).route ?? 'unknown') + ')' : ''),
    '- Dispatches: ' + dispatches.length + '; workers: ' + workers.size + '; follow-up rounds: ' + followUps.size,
    '- Records: ' + records.length + '; final outcomes: ' + outcomes.length,
    '- Tokens: see the central audit report',
    '',
    '## Remaining limitations',
    '',
    ...(open.length ? open.map(item => '- ' + line(typeof item === 'string' ? item : JSON.stringify(item))) : ['none recorded']),
    '',
    '## Follow-ups',
    '',
    ...(followUps.size ? [...followUps.entries()].sort().map(([key, value]) => '- ' + key + ': ' + value) : ['none']),
    '',
  ];
  return { path: taskPath + '.md', content: lines.join('\n') };
}
/** Write the summary into the checkout at <tasks.root>/<task-id>.md (atomic). Returns the repository-relative path. */
export function writeSummary(files, taskPath) {
  const tasksRoot = taskPath.split('/').slice(0, -1).join('/');
  return withEvidenceLock(files.auditRoot, taskPath, tasksRoot, () => writeSummaryFile(files, taskPath));
}
function writeSummaryFile(files, taskPath) {
  const { path, content } = renderSummary(files, taskPath);
  const parts = path.split('/');
  let current = files.repoRoot;
  for (const part of parts.slice(0, -1)) {
    current = join(current, part);
    try { mkdirSync(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    if (lstatSync(current).isSymbolicLink()) throw new Error('Workflow paths cannot be symlinks or junctions.');
  }
  const target = join(current, parts.at(-1));
  try { if (lstatSync(target).isSymbolicLink()) throw new Error('Workflow paths cannot be symlinks or junctions.'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  try { if (readFileSync(target, 'utf8') === content) return { path, written: false }; } catch { /* absent */ }
  const temporary = target + '.' + randomUUID() + '.tmp';
  writeFileSync(temporary, content, { flag: 'wx' });
  renameSync(temporary, target);
  return { path, written: true };
}

// ------------------------------------------------------------------------------------------------------------------
// runtime sync / summary commands

const USAGE = 'usage: sync <task-dir> [--deadline-seconds N] | sync --all [--deadline-seconds N] | sync status | sync verify <task-dir> | ' +
  'sync unlock <task-dir> --lock sync|journal (--token <t> | --identity <id>) | summary <task-dir> [--write]';
/** --deadline-seconds N: a whole number of seconds from 1 to 3600; undefined when absent, null when invalid. */
function deadlineSeconds(value) {
  if (value === undefined) return undefined;
  if (!/^[1-9][0-9]{0,3}$/.test(value) || Number(value) > 3600) return null;
  return Number(value);
}
/** `--all` order: least recent last_attempt_at first (never attempted first), then the task path. */
function attemptOrder(files, tasks) {
  const last = new Map(tasks.map(taskPath => {
    const value = readState(syncFolder(files, taskPath)).last_attempt_at;
    return [taskPath, typeof value === 'string' && Number.isFinite(Date.parse(value)) ? Date.parse(value) : -Infinity];
  }));
  return [...tasks].sort((a, b) => last.get(a) - last.get(b) || (a < b ? -1 : a > b ? 1 : 0));
}
/**
 * `runtime sync …` and `runtime summary …` for an opted-in project. `files` is the central task-file object; non-opted
 * projects get the audit-central-not-enabled precondition. Returns { output, exitCode }.
 */
export async function syncMain(command, args, { files, env = process.env, requireTask }) {
  if (!files?.central) return { output: { kind: 'kordrun-precondition', code: 'audit-central-not-enabled', message: 'this project keeps its audit in the repository (config version 3 audit.storage central enables sync)', details: {} }, exitCode: 3 };
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, options: { all: { type: 'boolean' }, write: { type: 'boolean' }, 'deadline-seconds': { type: 'string' },
      lock: { type: 'string' }, token: { type: 'string' }, identity: { type: 'string' } } });
  } catch { parsed = null; }
  const usage = () => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code: 'usage', pointer: '', message: USAGE }] }, exitCode: 2 });
  if (!parsed) return usage();
  const [first, second, ...rest] = parsed.positionals;
  const values = parsed.values;
  const task = value => { const taskPath = String(value).replaceAll('\\', '/').replace(/\/+$/, ''); requireTask(taskPath); return taskPath; };
  const deadline = deadlineSeconds(values['deadline-seconds']);
  if (deadline === null) return usage();
  const unlockOptions = values.lock !== undefined || values.token !== undefined || values.identity !== undefined;
  if (command === 'summary') {
    if (!first || second || values.all || deadline !== undefined || unlockOptions) return usage();
    const taskPath = task(first);
    const rendered = renderSummary(files, taskPath);
    if (!values.write) return { output: { kind: 'kordrun-audit-summary', path: rendered.path, written: false, content: rendered.content }, exitCode: 0 };
    const written = writeSummary(files, taskPath);
    return { output: { kind: 'kordrun-audit-summary', path: written.path, written: written.written }, exitCode: 0, sync: taskPath };
  }
  if (values.write) return usage();
  if (first === 'unlock' && !values.all) {
    // runtime sync unlock <task-dir> --lock sync|journal (--token <t> | --identity <id>): a guarded removal of exactly that
    // instance; a live owner is refused. Exit 0 removed, 1 refused or not found, 2 usage.
    if (!second || rest.length || deadline !== undefined || !Object.hasOwn(LOCK_FILES, values.lock ?? '') || (values.token === undefined) === (values.identity === undefined) ||
      (values.token ?? values.identity) === '') return usage();
    const taskPath = task(second);
    const folder = syncFolder(files, taskPath);
    const [file, kind] = LOCK_FILES[values.lock];
    const result = removeJudgedLock({ file: join(folder, file), label: lockLabel(folder, file), kind, guardWaitMs: GUARD_WAIT_MS, pollMs: LOCK_POLL_MS,
      ...(values.token !== undefined ? { token: values.token } : { identity: values.identity }), deps: lockDeps() });
    const outcome = result.removed ? 'removed' : result.report === null ? 'not-found' : result.report.verdict === 'live' ? 'refused-live' : 'refused';
    return { output: { kind: 'kordrun-audit-sync-unlock', task: taskPath, lock: values.lock, removed: result.removed, outcome,
      report: result.report ? lockField(values.lock, result.report, taskPath) : null }, exitCode: result.removed ? 0 : 1 };
  }
  if (unlockOptions) return usage();
  if (values.all) {
    if (first) return usage();
    const startedMs = Date.now();
    const deadlineAt = deadline === undefined ? null : startedMs + deadline * 1000;
    const results = [];
    let deadlineReached = false;
    for (const taskPath of attemptOrder(files, projectTasks(files).filter(item => existsSync(files.path(item))))) {
      if (deadlineAt !== null && Date.now() >= deadlineAt) {
        deadlineReached = true;
        results.push({ task: taskPath, status: 'pending', reason: 'deadline', category: 'budget', not_reached: true });
        continue;
      }
      let result;
      try {
        result = await syncTask(files, taskPath, { explicit: true, env, deadlineAt });
      } catch (error) {
        // Start reserves its index before writing task.json. A partial task
        // must not prevent later tasks from uploading.
        if (error?.code !== PRECONDITION || error.precondition !== 'task-invalid') throw error;
        result = { status: 'error', category: 'error', reason: 'task-invalid' };
      }
      if (result.reason === 'deadline') deadlineReached = true;
      results.push({ task: taskPath, ...result });
    }
    return { output: { kind: 'kordrun-audit-sync', project: files.project.id, tasks: results, deadline_reached: deadlineReached, duration_ms: Date.now() - startedMs },
      exitCode: results.every(item => item.status === 'synced') ? 0 : 1 };
  }
  if (first === 'status') {
    if (second || deadline !== undefined) return usage();
    return { output: { kind: 'kordrun-audit-sync-status', ...projectStatus(files, { env }) }, exitCode: 0 };
  }
  if (first === 'verify') {
    if (!second || rest.length || deadline !== undefined) return usage();
    const taskPath = task(second);
    const { exitCode, ...result } = await verifyTask(files, taskPath, { env });
    return { output: { kind: 'kordrun-audit-sync-verify', ...result }, exitCode };
  }
  if (!first || second) return usage();
  const taskPath = task(first);
  const result = await syncTask(files, taskPath, { explicit: true, env, deadlineAt: deadline === undefined ? null : Date.now() + deadline * 1000 });
  return { output: { kind: 'kordrun-audit-sync', task: taskPath, ...result }, exitCode: result.status === 'synced' ? 0 : 1 };
}
