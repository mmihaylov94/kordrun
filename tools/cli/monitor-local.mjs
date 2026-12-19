// A local observation is supplementary. Never create a store, invoke sync, read
// collector data or open a task document to populate the viewer.
import { lstatSync, opendirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { resolveAuditCentral } from '../workflow/audit-central-config.mjs';
import { isTransientAuditFile, pathOK } from '../workflow/audit-hash.mjs';
import { STORE_KIND, TREE_KIND } from '../workflow/audit-sync.mjs';
import { AUDIT_TREE_MARKER } from '../workflow/task-record.mjs';

const categories = new Set(['synced', 'budget', 'busy', 'journal-busy', 'lock-unverifiable',
  'lock-error', 'backoff', 'rejected', 'service-unreachable', 'connect-timeout', 'request-timeout',
  'tls-failed', 'network', 'http-5xx', 'not-configured', 'error']);
const stamp = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  ? new Date(value).toISOString() : null;

function directory(root, ...parts) {
  let path = root;
  for (const part of parts) {
    path = join(path, part);
    if (!lstatSync(path).isDirectory()) throw new Error('Invalid store directory');
  }
  return path;
}

function metadata(path, limit = 65536) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.nlink !== 1 || stat.size > limit) throw new Error('Invalid metadata');
  return readFileSync(path, 'utf8');
}

function record(dir, name) {
  const value = JSON.parse(metadata(join(dir, name)));
  if (value?.schema_version !== 1) throw new Error('Unknown store format');
  return value;
}

function countEntries(root, count, recursive = false) {
  let remaining = 2048, total = 0;
  function walk(dir, prefix) {
    const stream = opendirSync(dir);
    try {
      for (let entry; (entry = stream.readSync());) {
        if (--remaining < 0) throw new Error('Observation limit');
        const path = join(dir, entry.name), relative = prefix + entry.name;
        const stat = lstatSync(path);
        if (recursive && stat.isDirectory()) walk(path, relative + '/');
        else if (!stat.isFile()) throw new Error('Unexpected entry');
        else if (count(relative, stat)) total++;
      }
    } finally { stream.closeSync(); }
  }
  walk(root, '');
  return total;
}

function observe(read) {
  try { return read(); } catch { return null; }
}

// Count unacknowledged journal revisions only. Files not yet journaled and
// unobserved request uploads cannot be inferred from this count.
function pending(folder) {
  const acknowledged = new Set();
  for (const line of metadata(join(folder, 'acks.jsonl'), 2 * 1024 * 1024).split('\n')) {
    if (!line.trim()) continue;
    const ack = JSON.parse(line);
    if (ack.t === 'doc' && ack.rev) acknowledged.add(ack.rev);
  }
  return countEntries(directory(folder, 'journal'), name =>
    /^\d{12}-[a-f0-9]{12}-[a-f0-9]{16}-[a-f0-9]{8}\.json$/.test(name) && !acknowledged.has(name.slice(0, -5)));
}

export function localStatus({ env, project, repo, task }) {
  return observe(() => {
    const id = task.task_id;
    if (![project, id].every(key => pathOK(key) && /^[a-z0-9][a-z0-9-]{0,199}$/.test(key))) return null;
    const root = resolveAuditCentral({ env }).sync_dir.value;
    if (!root || !lstatSync(root).isDirectory() || record(root, 'layout.json').kind !== STORE_KIND) return null;
    const projectDir = directory(root, 'projects', project);
    const marker = record(projectDir, 'project.json');
    if (marker.project !== project || marker.repository_slug?.toLowerCase() !== repo.toLowerCase()) return null;
    const tree = directory(projectDir, 'tree');
    const identity = record(tree, AUDIT_TREE_MARKER);
    if (identity.kind !== TREE_KIND || identity.project !== project) return null;
    const index = record(directory(projectDir, 'index'), id + '.json');
    if (!task.audit_id || index.audit_id !== task.audit_id || index.task_path !== 'docs/tasks/' + id) return null;
    const taskDir = directory(tree, 'docs', 'tasks', id);
    const folder = directory(projectDir, 'sync', id);
    const state = observe(() => record(folder, 'state.json'));
    return {
      observed_at: new Date().toISOString(),
      pending_revisions: observe(() => pending(folder)),
      outbox_batches: observe(() => countEntries(directory(folder, 'outbox'), name => /^\d{6}\.json$/.test(name))),
      blocked: observe(() => countEntries(taskDir, (name, stat) =>
        !isTransientAuditFile(name) && (!pathOK(name) || stat.size > 2 * 1024 * 1024), true)),
      last_category: categories.has(state?.last_category) ? state.last_category : null,
      last_attempt_at: stamp(state?.last_attempt_at),
      last_success_at: stamp(state?.last_success_at),
      rejected: state?.rejected === null ? false : Number.isSafeInteger(state?.rejected?.batch_seq) ? true : null,
    };
  });
}
