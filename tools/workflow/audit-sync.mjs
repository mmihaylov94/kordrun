// Offline audit sync for opted-in projects (config version 3, audit.storage central; plan revision 3 section 5 and draft
// section 7). The detailed task audit lives in a machine-local sync store; this module owns the store layout, the central
// task-file root, tree-aware binding and hook capture, the outbox/ack bookkeeping and the bounded upload to the private audit
// service (node:http/https only), plus `runtime sync`, `sync status`, `sync verify` and `summary`. Projects that do not opt in
// never reach this module's store or network code. Dependency-free; not a collector app file. Output, records and
// diagnostics never contain credentials, the service host, settings values or machine-local paths (labels only).
import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync, existsSync, fsyncSync, lstatSync, mkdirSync, openSync, readFileSync, readSync, readdirSync, renameSync, unlinkSync, writeFileSync, writeSync,
} from 'node:fs';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { resolveAuditCentral, readSecretFile, centralFilePresent, AUDIT_CENTRAL_INVALID } from './audit-central-config.mjs';
import { isTransientAuditFile, pathOK, sha256Raw, sha256Utf8Lf } from './audit-hash.mjs';
import { taskFiles } from './task-files.mjs';
import { AUDIT_TREE_MARKER, lockProcessSpace, readTaskRecords, openItems, sameProcessSpace } from './task-record.mjs';
import { pathKey, openStore } from './audit-store.mjs';
import { userStoreDir } from './agent-audit.mjs';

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
const MAX_DOCUMENT = 2 * 1024 * 1024;
const MAX_BATCH_DOCUMENTS = 200, MAX_BATCH_REQUESTS = 5000;
/** Serialized batch body cap (base64 documents plus request JSON), well under the service's 32 MiB body limit. */
export const MAX_BATCH_BODY_BYTES = 24 * 1024 * 1024;
const DOCUMENT_OVERHEAD = 512;
const AUTO = { connectMs: 2000, totalMs: 10000 };
const EXPLICIT = { connectMs: 5000, totalMs: 120000 };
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
function ensureDir(path) {
  try { mkdirSync(path); } catch (error) { if (error.code !== 'EEXIST') throw error; }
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
    store: { syncDir, machineId, ...folders } });
}

/**
 * The tree variant of task-files.mjs for an opted-in project ({ id, tasksRoot, repositorySlug, summary }): auditRoot =
 * <store>/projects/<id>/tree, lockDir = <store>/projects/<id>/locks, durable. Creates the store layout when needed. Without a
 * resolvable sync_dir it throws the audit-sync-unavailable precondition and writes nothing.
 */
export function centralTaskFiles(repoRoot, project, { env = process.env } = {}) {
  if (!project || typeof project.id !== 'string' || !/^[a-z0-9]+(-[a-z0-9]+)*$/.test(project.id)) throw new Error('A central audit project needs a valid project.id.');
  const settings = centralSettings(repoRoot, env);
  const syncDir = settings.sync_dir.value;
  if (!syncDir) {
    throw precondition(SYNC_UNAVAILABLE, 'no audit sync directory is configured (sync_dir in audit-central.json or KORDRUN_AUDIT_SYNC_HOME); nothing was written');
  }
  const store = openSyncStore(syncDir, { create: true });
  const folders = projectFolders(syncDir, project.id);
  try {
    ensureDir(join(syncDir, 'projects'));
    for (const key of ['projectDir', 'tree', 'locks', 'index', 'bindings', 'capture', 'scratch', 'sync']) ensureDir(folders[key]);
    ensureDir(join(syncDir, 'worktrees'));
    if (!existsSync(join(folders.projectDir, 'project.json'))) atomicJson(join(folders.projectDir, 'project.json'), { schema_version: 1, project: project.id, repository_slug: project.repositorySlug ?? null });
    if (!existsSync(join(folders.tree, AUDIT_TREE_MARKER))) atomicJson(join(folders.tree, AUDIT_TREE_MARKER), { kind: TREE_KIND, schema_version: 1, project: project.id });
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

/** index/<task-id>.json ({audit_id, task_path, created_at}), written before any task file. Returns the entry. */
export function ensureTaskIndex(files, taskPath) {
  const taskId = taskPath.split('/').at(-1);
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
function bindingsFor(files, taskPath) {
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
/** acks.jsonl: the latest doc ack per path, acknowledged request keys and batch sequences. A torn or invalid line is ignored. */
function readAcks(folder) {
  const docs = new Map(), requests = new Set(), batches = new Set();
  let text = '';
  try { text = readFileSync(join(folder, 'acks.jsonl'), 'utf8'); } catch (error) { if (error.code !== 'ENOENT') throw error; }
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let value;
    try { value = JSON.parse(line); } catch { continue; }
    if (value?.t === 'doc' && typeof value.path === 'string') docs.set(value.path, value.sha256);
    else if (value?.t === 'req' && typeof value.source_key === 'string') requests.add(value.source_key);
    else continue;
    if (Number.isSafeInteger(value.batch_seq)) batches.add(value.batch_seq);
  }
  return { docs, requests, batches };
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
    if (typeof value === 'string' && (/^[A-Za-z]:[\\/]/.test(value) || value.startsWith('/') || value.startsWith('\\\\'))) continue;
    raw[key] = value;
  }
  return {
    source_key: sha256Raw(canonical(event)), session_id: textField(event.session_id), event_time: timeField(event.timestamp), recorded_at: timeField(event.received_at ?? event.recorded_at),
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
/** Request rows for the task's bound sessions: the user collector store (read-only) and capture/. Failures give []. */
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
/** The pending set (no network): documents whose current raw sha256 differs from the latest ack, unacked requests, blocked files. */
export function pendingSet(files, taskPath, { env = process.env } = {}) {
  const folder = syncFolder(files, taskPath);
  const acks = readAcks(folder);
  const scan = scanTask(files, taskPath);
  const documents = [];
  for (const item of scan.documents) {
    const bytes = readFileSync(item.abs);
    const sha256 = sha256Raw(bytes);
    if (acks.docs.get(item.path) !== sha256) documents.push({ ...item, bytes, sha256 });
  }
  const requests = telemetry(files, taskPath, env).filter(row => !acks.requests.has(row.source_key));
  return { documents, requests, blocked: scan.blocked, acks };
}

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
function processAlive(pid) {
  try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; }
}
/** sync.lock: exclusive create; a lock whose owner is proven dead in the same process space is taken over once. */
function acquireSyncLock(folder) {
  const lock = join(folder, 'sync.lock');
  const content = JSON.stringify({ kind: 'kordrun-audit-sync-lock', schema_version: 1, pid: process.pid, process_space: lockProcessSpace(), token: randomUUID(), created_at: now() }) + '\n';
  const create = () => { try { writeDurable(lock, content); return true; } catch (error) { if (error.code === 'EEXIST') return false; throw error; } };
  if (!create()) {
    let held = null;
    try { held = JSON.parse(readFileSync(lock, 'utf8')); } catch { held = null; }
    const space = lockProcessSpace();
    if (!held || !Number.isSafeInteger(held.pid) || !sameProcessSpace(held.process_space, space) || processAlive(held.pid)) return null;
    try { unlinkSync(lock); } catch { return null; }
    if (!create()) return null;
  }
  return () => { try { if (readFileSync(lock, 'utf8') === content) unlinkSync(lock); } catch { /* gone */ } };
}
function testExit(point) {
  if (process.env[TEST_EXIT_ENV] === point) {
    process.stderr.write(TEST_EXIT_ENV + '=' + point + ': simulated crash\n');
    process.exit(TEST_EXIT_CODE);
  }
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
function httpJson(settings, method, path, token, payload, { connectMs, deadline }) {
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
      if (settings.caFile) options.ca = readFileSync(settings.caFile);
      if (isIP(options.hostname) === 0) options.servername = options.hostname;
    }
    let settled = false;
    const finish = (error, value) => { if (settled) return; settled = true; clearTimeout(total); clearTimeout(connect); if (error) reject(error); else resolve(value); };
    const req = (secure ? httpsRequest : httpRequest)(options, res => {
      clearTimeout(connect);
      const chunks = []; let size = 0;
      res.on('data', chunk => { size += chunk.length; if (size > 64 * 1024 * 1024) { req.destroy(); finish(Object.assign(new Error('too large'), { code: 'response-too-large' })); } else chunks.push(chunk); });
      res.on('end', () => {
        let body = null;
        try { body = chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : null; } catch { body = null; }
        finish(null, { status: res.statusCode, body });
      });
      res.on('error', () => finish(Object.assign(new Error('network'), { code: 'network' })));
    });
    const connect = setTimeout(() => { req.destroy(); finish(Object.assign(new Error('connect timeout'), { code: 'connect-timeout' })); }, Math.min(connectMs, remaining));
    const total = setTimeout(() => { req.destroy(); finish(Object.assign(new Error('timeout'), { code: 'timeout' })); }, remaining);
    req.on('socket', socket => { socket.on(secure ? 'secureConnect' : 'connect', () => clearTimeout(connect)); });
    req.on('error', error => finish(Object.assign(new Error('network'), { code: /CERT|SSL|TLS/i.test(String(error?.code)) ? 'tls-failed' : 'network' })));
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
function buildBatch(files, taskPath, pending, seq, index) {
  const documents = [], requests = [];
  let bytes = 0;
  for (const item of pending.documents) {
    // Serialized size: base64 content plus the path and the fixed per-document fields.
    const cost = Math.ceil(item.size / 3) * 4 + item.path.length + DOCUMENT_OVERHEAD;
    if (documents.length >= MAX_BATCH_DOCUMENTS || (documents.length && bytes + cost > MAX_BATCH_BODY_BYTES)) break;
    bytes += cost;
    documents.push({ path: item.path, content_base64: item.bytes.toString('base64'), size: item.size, sha256: item.sha256, sha256_utf8_lf: sha256Utf8Lf(item.bytes), captured_at: now() });
  }
  if (documents.length === pending.documents.length) {
    for (const row of pending.requests) {
      const cost = Buffer.byteLength(JSON.stringify(row)) + 1;
      if (requests.length >= MAX_BATCH_REQUESTS || ((documents.length || requests.length) && bytes + cost > MAX_BATCH_BODY_BYTES)) break;
      bytes += cost;
      requests.push(row);
    }
  }
  if (!documents.length && !requests.length) return null;
  const batchUuid = randomUUID();
  const items = sha256Raw(canonical({ documents: documents.map(({ captured_at: _, ...rest }) => rest), requests }));
  const key = sha256Raw('kordrun-batch-v1\n' + index.audit_id + '\n' + files.store.machineId + '\n' + seq + '\n' + batchUuid + '\n' + items);
  const body = { schema_version: 1, idempotency_key: key, machine_id: files.store.machineId, client: { runtime: CLIENT_RUNTIME, version: null }, batch_seq: seq, batch_uuid: batchUuid,
    task: taskHeader(files, taskPath, index), documents, requests };
  return { schema_version: 1, batch_seq: seq, batch_uuid: batchUuid, idempotency_key: key, body };
}
const PERMANENT = status => status >= 400 && status < 500 && ![408, 425, 429].includes(status);
function backoff(state, code) {
  const failures = (state.consecutive_failures ?? 0) + 1;
  const minutes = BACKOFF_MINUTES[Math.min(failures, BACKOFF_MINUTES.length) - 1];
  return { ...state, consecutive_failures: failures, last_error: { code, at: now() }, backoff_until: new Date(Date.now() + minutes * 60000).toISOString() };
}
function summarize(files, taskPath, state, env, status, extra = {}) {
  let pending = { documents: [], requests: [], blocked: [] };
  try { pending = pendingSet(files, taskPath, { env }); } catch { /* reported as unknown below */ }
  const folder = syncFolder(files, taskPath);
  return { status, pending: { documents: pending.documents.length, requests: pending.requests.length, outbox: outboxEntries(folder).length, blocked: pending.blocked.length },
    last_success_at: state.last_success_at, last_error: state.last_error?.code ?? null, backoff_until: state.backoff_until, rejected: state.rejected, ...extra };
}

/**
 * Sync one task. explicit (runtime sync) ignores backoff and clears a rejection; automatic sync is bounded (2 s connect, 10 s
 * total), skips while in backoff or rejected, and never throws. Returns the audit_sync summary.
 */
export async function syncTask(files, taskPath, { explicit = false, env = process.env, limits } = {}) {
  const bounds = limits ?? (explicit ? EXPLICIT : AUTO);
  const deadline = Date.now() + bounds.totalMs;
  const folder = syncFolder(files, taskPath);
  ensureDir(folder);
  ensureDir(join(folder, 'outbox'));
  ensureDir(join(folder, 'rejected'));
  const release = acquireSyncLock(folder);
  if (!release) return summarize(files, taskPath, readState(folder), env, 'busy');
  try {
    let state = readState(folder);
    const index = ensureTaskIndex(files, taskPath);
    if (state.rejected && !explicit) return summarize(files, taskPath, state, env, 'rejected');
    if (explicit && state.rejected) { state = { ...state, rejected: null }; writeState(folder, state); }
    if (!explicit && state.backoff_until && Date.parse(state.backoff_until) > Date.now()) return summarize(files, taskPath, state, env, 'backoff');
    const service = serviceSettings(files, env);
    if (service.problem) return summarize(files, taskPath, state, env, 'not-configured', { reason: service.problem });
    for (let rounds = 0; rounds < 10000; rounds++) {
      if (Date.now() >= deadline) return summarize(files, taskPath, state, env, 'pending', { reason: 'deadline' });
      const acks = readAcks(folder);
      let entry = outboxEntries(folder)[0] ?? null;
      if (entry && acks.batches.has(entry.seq)) { try { unlinkSync(entry.path); } catch { /* gone */ } continue; }
      if (!entry) {
        const pending = pendingSet(files, taskPath, { env });
        const seq = nextSequence(folder, state, acks);
        const batch = buildBatch(files, taskPath, pending, seq, index);
        if (!batch) return summarize(files, taskPath, state, env, 'synced');
        const path = join(folder, 'outbox', seq6(seq) + '.json');
        atomicJson(path, batch);
        state = { ...state, next_batch_seq: seq + 1 };
        writeState(folder, state);
        testExit('outbox');
        entry = { name: seq6(seq) + '.json', seq, path };
      }
      const stored = readJson(entry.path, 64 * 1024 * 1024);
      let response;
      try {
        response = await httpJson(service, 'POST', '/v1/projects/' + encodeURIComponent(files.project.id) + '/batches', service.token, JSON.stringify(stored.body),
          { connectMs: bounds.connectMs, deadline });
      } catch (error) {
        state = backoff(state, error?.code ?? 'network');
        writeState(folder, state);
        return summarize(files, taskPath, state, env, 'offline');
      }
      if (response.status === 200 || response.status === 201) {
        testExit('send');
        const at = now(), batchId = typeof response.body?.batch_id === 'string' ? response.body.batch_id : null;
        const revisions = new Map((Array.isArray(response.body?.documents) ? response.body.documents : []).map(item => [item?.path + '\0' + item?.sha256, item?.revision ?? null]));
        const lines = [
          ...stored.body.documents.map(doc => JSON.stringify({ t: 'doc', path: doc.path, sha256: doc.sha256, revision: revisions.get(doc.path + '\0' + doc.sha256) ?? null, batch_id: batchId, batch_seq: stored.batch_seq, acked_at: at })),
          ...stored.body.requests.map(row => JSON.stringify({ t: 'req', source_key: row.source_key, batch_id: batchId, batch_seq: stored.batch_seq, acked_at: at })),
        ];
        appendDurable(join(folder, 'acks.jsonl'), lines.join('\n') + '\n');
        testExit('ack');
        try { unlinkSync(entry.path); } catch { /* gone */ }
        state = { ...state, last_success_at: at, last_error: null, backoff_until: null, consecutive_failures: 0 };
        writeState(folder, state);
        continue;
      }
      if (PERMANENT(response.status)) {
        const code = typeof response.body?.error === 'string' && /^[a-z0-9-]{1,64}$/.test(response.body.error) ? response.body.error : 'http-' + response.status;
        atomicJson(join(folder, 'rejected', entry.name), { ...stored, error: { status: response.status, code, at: now() } });
        try { unlinkSync(entry.path); } catch { /* gone */ }
        state = { ...state, rejected: { batch_seq: stored.batch_seq, code }, last_error: { code, at: now() } };
        writeState(folder, state);
        return summarize(files, taskPath, state, env, 'rejected');
      }
      state = backoff(state, 'http-' + response.status);
      writeState(folder, state);
      return summarize(files, taskPath, state, env, 'offline');
    }
    return summarize(files, taskPath, state, env, 'pending');
  } finally { release(); }
}

/** Best-effort automatic sync: never throws; the result is the `audit_sync` field. */
export async function autoSync(files, taskPath, options = {}) {
  try { return await syncTask(files, taskPath, { ...options, explicit: false }); } catch (error) {
    return { status: 'error', error: error?.code === PRECONDITION ? error.precondition : 'sync-failed' };
  }
}

// ------------------------------------------------------------------------------------------------------------------
// Status (no network)

function taskStatus(files, taskPath, env) {
  const folder = syncFolder(files, taskPath);
  const state = readState(folder);
  let pending = { documents: [], requests: [], blocked: [] };
  try { pending = pendingSet(files, taskPath, { env }); } catch { /* unreadable task */ }
  return { task: taskPath, audit_id: taskIndex(files, taskPath)?.audit_id ?? null, pending_documents: pending.documents.map(item => item.path), pending_requests: pending.requests.length,
    outbox_batches: outboxEntries(folder).length, blocked: pending.blocked.map(item => ({ path: item.path, size: item.size, reason: item.reason })),
    last_success_at: state.last_success_at, last_error: state.last_error?.code ?? null, backoff_until: state.backoff_until, rejected: state.rejected };
}
function projectTasks(files) {
  const tasks = [];
  for (const name of listNames(files.store.index)) {
    if (!/^[a-z0-9][a-z0-9-]*\.json$/.test(name)) continue;
    try { const entry = readJson(join(files.store.index, name)); if (typeof entry?.task_path === 'string' && pathOK(entry.task_path)) tasks.push(entry.task_path); } catch { /* skipped */ }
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
  const result = { layout: false, projects: [], totals: { tasks: 0, pending_tasks: 0, pending_documents: 0, pending_requests: 0, outbox_batches: 0, blocked: 0, rejected: 0 }, last_success_at: null, last_error: null };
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
      if (task.pending_documents.length || task.pending_requests || task.outbox_batches) t.pending_tasks++;
      t.pending_documents += task.pending_documents.length; t.pending_requests += task.pending_requests; t.outbox_batches += task.outbox_batches;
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

export async function verifyTask(files, taskPath, { env = process.env } = {}) {
  const scan = scanTask(files, taskPath);
  const index = taskIndex(files, taskPath);
  const base = { task: taskPath, audit_id: index?.audit_id ?? null, blocked: scan.blocked.map(item => ({ path: item.path, size: item.size, reason: item.reason })) };
  const service = serviceSettings(files, env);
  if (service.problem) return { ...base, status: 'unavailable', reason: service.problem, exitCode: 3 };
  if (!index) return { ...base, status: 'incomplete', missing: scan.documents.map(item => item.path), mismatched: [], exitCode: 1 };
  let response;
  try {
    response = await httpJson(service, 'GET', '/v1/projects/' + encodeURIComponent(files.project.id) + '/tasks/' + encodeURIComponent(index.audit_id), service.token, undefined,
      { connectMs: EXPLICIT.connectMs, deadline: Date.now() + EXPLICIT.totalMs });
  } catch (error) { return { ...base, status: 'unavailable', reason: error?.code ?? 'network', exitCode: 3 }; }
  if (response.status === 404) return { ...base, status: 'incomplete', missing: scan.documents.map(item => item.path), mismatched: [], exitCode: 1 };
  if (response.status !== 200 || !Array.isArray(response.body?.documents)) return { ...base, status: 'unavailable', reason: 'http-' + response.status, exitCode: 3 };
  const central = new Map(response.body.documents.map(item => [item?.path, item?.sha256]));
  const missing = [], mismatched = [];
  for (const item of scan.documents) {
    const sha = sha256Raw(readFileSync(item.abs));
    if (!central.has(item.path)) missing.push(item.path);
    else if (central.get(item.path) !== sha) mismatched.push(item.path);
  }
  const complete = !missing.length && !mismatched.length && !scan.blocked.length;
  return { ...base, status: complete ? 'complete' : 'incomplete', missing, mismatched, exitCode: complete ? 0 : 1 };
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

const USAGE = 'usage: sync <task-dir> | sync --all | sync status | sync verify <task-dir> | summary <task-dir> [--write]';
/**
 * `runtime sync …` and `runtime summary …` for an opted-in project. `files` is the central task-file object; non-opted
 * projects get the audit-central-not-enabled precondition. Returns { output, exitCode }.
 */
export async function syncMain(command, args, { files, env = process.env, requireTask }) {
  if (!files?.central) return { output: { kind: 'kordrun-precondition', code: 'audit-central-not-enabled', message: 'this project keeps its audit in the repository (config version 3 audit.storage central enables sync)', details: {} }, exitCode: 3 };
  let parsed;
  try { parsed = parseArgs({ args, allowPositionals: true, options: { all: { type: 'boolean' }, write: { type: 'boolean' } } }); } catch { parsed = null; }
  const usage = () => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code: 'usage', pointer: '', message: USAGE }] }, exitCode: 2 });
  if (!parsed) return usage();
  const [first, second, ...rest] = parsed.positionals;
  const task = value => { const taskPath = String(value).replaceAll('\\', '/').replace(/\/+$/, ''); requireTask(taskPath); return taskPath; };
  if (command === 'summary') {
    if (!first || second || parsed.values.all) return usage();
    const taskPath = task(first);
    const rendered = renderSummary(files, taskPath);
    if (!parsed.values.write) return { output: { kind: 'kordrun-audit-summary', path: rendered.path, written: false, content: rendered.content }, exitCode: 0 };
    const written = writeSummary(files, taskPath);
    return { output: { kind: 'kordrun-audit-summary', path: written.path, written: written.written }, exitCode: 0, sync: taskPath };
  }
  if (parsed.values.write) return usage();
  if (parsed.values.all) {
    if (first) return usage();
    const results = [];
    for (const taskPath of projectTasks(files).filter(item => existsSync(files.path(item)))) results.push({ task: taskPath, ...(await syncTask(files, taskPath, { explicit: true, env })) });
    return { output: { kind: 'kordrun-audit-sync', project: files.project.id, tasks: results }, exitCode: results.every(item => item.status === 'synced') ? 0 : 1 };
  }
  if (first === 'status') {
    if (second) return usage();
    return { output: { kind: 'kordrun-audit-sync-status', ...projectStatus(files, { env }) }, exitCode: 0 };
  }
  if (first === 'verify') {
    if (!second || rest.length) return usage();
    const taskPath = task(second);
    const { exitCode, ...result } = await verifyTask(files, taskPath, { env });
    return { output: { kind: 'kordrun-audit-sync-verify', ...result }, exitCode };
  }
  if (!first || second) return usage();
  const taskPath = task(first);
  const result = await syncTask(files, taskPath, { explicit: true, env });
  return { output: { kind: 'kordrun-audit-sync', task: taskPath, ...result }, exitCode: result.status === 'synced' ? 0 : 1 };
}
