// Read-only counterpart of the audit-sync store. This module has no task-file
// adapter: constructing the writable one can create folders and start a journal.
import { closeSync, constants, fstatSync, lstatSync, openSync, opendirSync, readSync } from 'node:fs';
import { join, parse, sep } from 'node:path';
import { centralFileLocation, resolveAuditCentral } from '../workflow/audit-central-config.mjs';
import { EVIDENCE_ALGORITHM, isTransientAuditFile, pathOK, sha256Raw, sha256Utf8Lf } from '../workflow/audit-hash.mjs';
import { STORE_KIND, TREE_KIND } from '../workflow/audit-sync.mjs';
import { parseJson } from '../workflow/config-json.mjs';
import { AUDIT_TREE_MARKER } from '../workflow/task-record.mjs';

const MAX_FILE = 2 * 1024 * 1024;
const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const validName = name => pathOK(name) && !/[\x00-\x1f<>?"*|\uFFFD]/.test(name) &&
  !/(^|\/)(?:conin\$|conout\$|(?:com|lpt)[¹²³])(?:\.|\/|$)/i.test(name);
const stamp = value => typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;
const fail = code => { throw Object.assign(new Error(code), { code }); };
const requireValid = condition => { if (!condition) fail('invalid-store'); };
const decode = bytes => new TextDecoder('utf-8', { fatal: true }).decode(bytes);

function metadata(bytes) {
  const parsed = parseJson(decode(bytes));
  requireValid(parsed.ok && parsed.value?.schema_version === 1);
  return parsed.value;
}

// Reject network/device paths before touching the settings file or store. The
// operator is responsible for using a local filesystem (no mapped shares).
function localPath(path, settings) {
  requireValid(typeof path === 'string' && (process.platform === 'win32' ? /^[a-z]:[\\/]/i : /^\/(?!\/)/).test(path));
  let current = parse(path).root;
  const parts = path.slice(current.length).split(sep === '\\' ? /[\\/]/ : '/').filter(Boolean);
  requireValid(parts.length > 0 && parts.every(validName));
  for (const [i, part] of parts.entries()) {
    current = join(current, part);
    const stat = lstatSync(current, { throwIfNoEntry: false });
    if (!stat && settings) return;
    requireValid(settings && i === parts.length - 1 ? stat?.isFile() && stat.nlink === 1 : stat?.isDirectory());
  }
}

function same(a, b) {
  return a === b || (a && b && a.dev === b.dev && a.ino === b.ino && a.mode === b.mode &&
    a.nlink === b.nlink && a.size === b.size && a.mtimeNs === b.mtimeNs && a.ctimeNs === b.ctimeNs);
}

// Bound the whole observation, including metadata, not just individual reads.
// Watch directory membership and absent entries as well as file identities.
function observation() {
  let remaining = 64 * 1024 * 1024, entries = 50000;
  const watched = new Map();
  // Keep the bytes of a rejected candidate bound to list offsets, even if a
  // same-size edit leaves the same warning count. Never output this trace.
  let trace;
  function beginEntry(name) { trace = name ? [name] : null; }
  function entryPin() { return sha256Raw(JSON.stringify(trace)); }
  function observe(path) {
    const stat = lstatSync(path, { bigint: true, throwIfNoEntry: false });
    if (watched.has(path) && !same(watched.get(path), stat)) fail('concurrent-change');
    watched.set(path, stat);
    return stat;
  }
  function inspect(path) {
    const stat = observe(path);
    if (trace && stat && !stat.isDirectory()) trace.push([String(stat.ino), String(stat.size), String(stat.ctimeNs), String(stat.mtimeNs)]);
    requireValid(!stat || stat.isDirectory() || (stat.isFile() && stat.nlink === 1n));
    return stat;
  }
  function dir(base, relative, optional = false) {
    requireValid(validName(relative) && relative.split('/').length <= 32);
    let path = base;
    for (const part of relative.split('/')) {
      path = join(path, part);
      const stat = inspect(path);
      if (!stat && optional) return null;
      requireValid(stat?.isDirectory());
    }
    return path;
  }
  function names(path) {
    inspect(path);
    const stream = opendirSync(path);
    const result = [];
    try {
      for (let entry; (entry = stream.readSync());) {
        if (--entries < 0) fail('local-limit');
        result.push(entry.name);
      }
    } finally { stream.closeSync(); }
    result.sort();
    trace?.push(result);
    return result;
  }
  function read(path, limit = MAX_FILE, oversize = 'local-limit') {
    const stat = inspect(path);
    requireValid(stat?.isFile());
    const size = Number(stat.size);
    if (size > limit) fail(oversize);
    if ((remaining -= size) < 0) fail('local-limit');
    const fd = openSync(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0) | (constants.O_NONBLOCK ?? 0));
    try {
      if (!same(stat, fstatSync(fd, { bigint: true }))) fail('concurrent-change');
      const bytes = Buffer.alloc(size);
      for (let offset = 0; offset < size;) {
        const n = readSync(fd, bytes, offset, size - offset, offset);
        if (!n) fail('concurrent-change');
        offset += n;
      }
      if (!same(stat, fstatSync(fd, { bigint: true }))) fail('concurrent-change');
      trace?.push(sha256Raw(bytes));
      return bytes;
    } finally { closeSync(fd); }
  }
  function check() {
    // A stable link rejected during discovery must remain rejected. Compare
    // lstat observations without trying to open or follow the link.
    for (const path of watched.keys()) observe(path);
  }
  return { dir, inspect, names, read, check, beginEntry, entryPin };
}

const journal = /^\d{12}-[a-f0-9]{12}-[a-f0-9]{16}-[a-f0-9]{8}\.json$/;
const batch = /^\d{6}\.json$/;
const categories = new Set(['synced', 'budget', 'busy', 'journal-busy', 'lock-unverifiable',
  'lock-error', 'backoff', 'rejected', 'service-unreachable', 'connect-timeout', 'request-timeout',
  'tls-failed', 'network', 'http-5xx', 'not-configured', 'error']);

// Observe counts only. Journal, rejected and outbox files can contain private
// payloads. Request upload coverage and unjournaled changes remain unknown.
function syncStatus(io, folder, blocked) {
  const names = (name, pattern) => {
    const path = folder && io.dir(folder, name, true);
    if (!path) return null;
    const entries = io.names(path).filter(item => pattern.test(item));
    for (const item of entries) requireValid(io.inspect(join(path, item))?.isFile());
    return entries;
  };
  const optional = name => {
    const path = folder && join(folder, name);
    return path && io.inspect(path) ? io.read(path) : null;
  };
  const bytes = optional('state.json');
  let state;
  try { if (bytes) state = metadata(bytes); } catch { /* unreadable state is unknown */ }
  const rejected = state?.rejected?.batch_seq;
  const acks = optional('acks.jsonl');
  const docs = new Set(), revisions = new Set(), batches = new Set();
  let malformed = false;
  if (acks) {
    try {
      for (const line of decode(acks).split('\n')) {
        if (!line.trim()) continue;
        const ack = JSON.parse(line);
        if (ack?.t === 'doc' && pathOK(ack.path) && /^[a-f0-9]{64}$/.test(ack.sha256)) {
          docs.add(ack.path);
          if (typeof ack.rev === 'string' && journal.test(ack.rev + '.json')) revisions.add(ack.rev);
        } else if (ack?.t !== 'req' || typeof ack.source_key !== 'string') { malformed = true; break; }
        if (Number.isSafeInteger(ack.batch_seq) && ack.batch_seq > 0) batches.add(ack.batch_seq);
      }
    } catch { malformed = true; }
  }
  const entries = names('journal', journal);
  return {
    acknowledged_documents: acks && !malformed ? docs.size : null,
    acknowledged_batches: acks && !malformed ? batches.size : null,
    pending_revisions: entries && !malformed ? entries.filter(name => !revisions.has(name.slice(0, -5))).length : null,
    outbox_batches: names('outbox', batch)?.length ?? null,
    rejected_batches: names('rejected', batch)?.length ?? null,
    journal_set_aside: names('set-aside', journal)?.length ?? null,
    rejected: state?.rejected === null ? false : Number.isSafeInteger(rejected) && rejected > 0 ? true : null,
    rejected_batch: Number.isSafeInteger(rejected) && rejected > 0 ? rejected : null,
    blocked,
    last_category: categories.has(state?.last_category) ? state.last_category : null,
    last_attempt_at: stamp(state?.last_attempt_at),
    last_success_at: stamp(state?.last_success_at),
  };
}

function verifyResolution(io, folder, { event, evidence }, project, repo, index, taskHash, root) {
  requireValid(event.project_id === project && event.task_id === index.task_id &&
    typeof event.resolution_path === 'string' && /^config\/\d{3}-resolution\.json$/.test(event.resolution_path) &&
    evidence?.path === event.resolution_path && evidence.algorithm === EVIDENCE_ALGORITHM);
  const bytes = io.read(join(io.dir(folder, 'config'), event.resolution_path.slice(7)));
  requireValid(sha256Utf8Lf(bytes) === evidence.sha256);
  const { kind, resolution: r } = metadata(bytes);
  requireValid(Array.isArray(r?.sources));
  const source = r.sources.find(item => item?.layer === 'task' && item.label === index.task_path + '/task.json');
  requireValid(kind === 'kordrun-config-resolution' && r?.project_id === project && r.task_id === index.task_id &&
    typeof r.repository_slug === 'string' && r.repository_slug.toLowerCase() === repo && r.effective?.tasks?.root === root &&
    r.effective.project?.id === project && typeof r.effective.repository?.slug === 'string' &&
    r.effective.repository.slug.toLowerCase() === repo &&
    source?.algorithm === EVIDENCE_ALGORITHM && source.sha256 === taskHash);
}

function readTask(io, base, tree, project, repo, index, visible, lookup) {
  const { task_id, audit_id, slug, task_path } = index;
  const root = task_path.slice(0, -task_id.length - 1);
  const folder = io.dir(tree, task_path);
  const bytes = io.read(join(folder, 'task.json'), 1024 * 1024);
  const taskHash = sha256Utf8Lf(bytes);
  const parsed = parseJson(decode(bytes));
  const meta = parsed.value;
  requireValid(parsed.ok && meta?.id === task_id && ['feature', 'bug'].includes(meta.workflow) &&
    (!('audit_id' in meta) || meta.audit_id === audit_id) && (!('tasks_root' in meta) || meta.tasks_root === root) &&
    (!('configuration' in meta) || meta.configuration?.project_id === project));
  const created_at = stamp(meta.created_at ?? index.created_at);
  requireValid(created_at);

  const records = [];
  const recordDir = io.dir(folder, 'records');
  for (const name of io.names(recordDir)) {
    if (isTransientAuditFile(name)) continue;
    requireValid(/^\d{6}\.json$/.test(name) && name !== '000000.json');
    const record = metadata(io.read(join(recordDir, name)));
    requireValid(record.sequence === Number(name.slice(0, 6)) && stamp(record.recorded_at) &&
      (record.evidence === null || (record.evidence && typeof record.evidence === 'object' && !Array.isArray(record.evidence))) &&
      typeof record.event?.type === 'string' && /^[a-z][a-z0-9-]{0,79}$/.test(record.event.type));
    if (record.event.type === 'config-resolution') {
      verifyResolution(io, folder, record, project, repo, index, taskHash, root);
    }
    records.push(record);
  }
  if (meta.configuration) requireValid(records.some(r => r.event.type === 'config-resolution'));

  const documents = new Map();
  let blocked = 0;
  function collect(path, prefix, depth) {
    if (depth > 32) fail('local-limit');
    for (const name of io.names(path)) {
      const relative = prefix + name;
      if (relative === 'records') continue;
      if (!validName(relative)) { blocked++; continue; }
      const file = join(path, name);
      const stat = io.inspect(file);
      if (!stat) fail('concurrent-change');
      if (stat.isDirectory()) collect(file, relative + '/', depth + 1);
      else if (!isTransientAuditFile(relative)) {
        const tooLarge = stat.size > MAX_FILE;
        if (tooLarge) blocked++;
        if (visible(relative)) documents.set(relative, tooLarge ? null : io.read(file));
      }
    }
  }
  if (!lookup) collect(folder, '', 0);
  const sync = lookup ? null : syncStatus(io, io.dir(base, 'sync/' + task_id, true), blocked);
  return { task_id, audit_id, slug, workflow: meta.workflow, created_at, records, documents, sync };
}

/** Return only identities, records, approved document bytes and aggregate sync
 * observations. The caller must call check() after projection, before output. */
export function readLocalStore({ env = process.env, project, id, task, repo, visible, operation }) {
  requireValid(validName(project) && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(project));
  const config = centralFileLocation({ env }).path;
  if (config) localPath(config, true);
  const root = resolveAuditCentral({ env }).sync_dir.value;
  localPath(root, false);
  const io = observation();
  io.inspect(root);
  const marker = (path, name) => metadata(io.read(join(path, name), 65536));
  const layout = marker(root, 'layout.json');
  requireValid(layout.kind === STORE_KIND && uuid(layout.machine_id));
  const base = io.dir(root, 'projects/' + project);
  const projectFile = marker(base, 'project.json');
  const repository = projectFile.repository_slug;
  requireValid(projectFile.project === project && typeof repository === 'string' && repository.length <= 300 &&
    /^[\w.-]+\/[\w.-]+$/.test(repository));
  const recorded = repository.toLowerCase();
  const tree = io.dir(base, 'tree');
  const identity = marker(tree, AUDIT_TREE_MARKER);
  requireValid(identity.project === project && identity.kind === TREE_KIND);

  const directory = io.dir(base, 'index');
  const ids = new Set(), tasks = [], exclusions = [];
  const counts = new Map();
  const recoverable = new Set(['invalid-store', 'ERR_ENCODING_INVALID_ENCODED_DATA',
    'EACCES', 'EPERM', 'ENOENT', 'ENOTDIR', 'ENAMETOOLONG']);
  for (const name of io.names(directory)) {
    if (isTransientAuditFile(name)) continue;
    const task_id = name.replace(/\.json$/, '');
    const slug = task_id.replace(/^\d{4}-\d\d-\d\d-/, '');
    const byName = task && (task === task_id || task === slug);
    let byId = false, code = 'invalid-index-entry';
    io.beginEntry(name);
    try {
      // A safe-to-read file can claim a UUID even when its task name,
      // schema or path is invalid. Never choose between conflicting claims.
      requireValid(validName(name) && /\.json$/i.test(name));
      // An oversized index entry is invalid before opening it. The shared
      // read budget still applies to every byte read across all candidates.
      const parsed = parseJson(decode(io.read(join(directory, name), 65536, 'invalid-store')));
      requireValid(parsed.ok);
      const entry = parsed.value;
      const claim = typeof entry?.audit_id === 'string' && entry.audit_id.toLowerCase();
      if (uuid(claim)) {
        if (ids.has(claim)) fail('identity-conflict');
        ids.add(claim);
        byId = id === claim;
      }
      requireValid(entry?.schema_version === 1 && uuid(entry.audit_id) &&
        /^[a-z0-9][a-z0-9-]{0,199}\.json$/.test(name) && validName(entry.task_path) && entry.task_path.endsWith('/' + task_id));
      if ((repo && repo.toLowerCase() !== recorded) || (id && !byId) || (task && !byName)) continue;
      // Explicitly selected tasks cannot be skipped, so avoid tracing their document and queue reads.
      if (byId || byName) io.beginEntry(null);
      code = 'unreadable-task';
      tasks.push(readTask(io, base, tree, project, recorded, { ...entry, task_id, slug }, visible, operation === 'find'));
    } catch (error) {
      // Isolate only candidate damage. Limits, races and identity conflicts
      // invalidate the observation, as does damage to an explicit selection.
      if (byId || byName || !recoverable.has(error.code)) throw error;
      counts.set(code, (counts.get(code) ?? 0) + 1);
      exclusions.push([code, io.entryPin()]);
    }
  }
  const warnings = Array.from(counts, ([code, count]) => ({ code, count }));
  return { repo: recorded, tasks, check: io.check, warnings, incomplete: exclusions.length > 0, exclusions };
}
