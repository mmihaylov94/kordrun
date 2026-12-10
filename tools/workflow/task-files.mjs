// Task-file abstraction (plan revision 3 section 5.1). Every task-file access of the runtime goes through one object whose
// `auditRoot` is the repository for projects that keep their audit in the repository (today's behavior, by construction) and
// the central audit tree (<sync store>/projects/<id>/tree) for opted-in projects. Git and command working directories stay
// on the repository (`repoRoot`). Dependency-free; not a collector app file.
import { closeSync, existsSync, fsyncSync, linkSync, lstatSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { taskWriteLockPath } from './task-record.mjs';

const taskPattern = /^docs\/tasks\/[a-z0-9][a-z0-9-]*$/;
/** Configured tasks live at <tasks.root>/<id>; the loader enforces the dated ID and root membership. */
export function genericTaskPath(value) {
  if (typeof value !== 'string' || value.length > 1024) return false;
  const parts = value.split('/');
  return parts.length >= 2 && parts.every(part => part && part !== '.' && part !== '..' && !/[\\:\u0000-\u001f\u007f]/.test(part) && !/[. ]$/.test(part)) &&
    /^[a-z0-9][a-z0-9-]*$/.test(parts.at(-1));
}
export const validTaskPath = value => taskPattern.test(value ?? '') || genericTaskPath(value);

/** Validate every existing path component before reading/writing; reject dangling links too. */
export function safe(root, relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error('Workflow paths cannot be symlinks or junctions.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
export const taskRelativePath = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !value.startsWith('/') &&
  !/[\\:\u0000-\u001f\u007f]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..');

function taskFilePath(root, taskPath, rel) {
  if (!validTaskPath(taskPath)) throw new Error('Invalid task directory.');
  if (!taskRelativePath(rel)) throw new Error('Task files must be named by a task-relative path: ' + JSON.stringify(String(rel).slice(0, 200)));
  return safe(root, taskPath + '/' + rel);
}
/**
 * Rename over an existing file. On Windows the rename fails with EPERM/EACCES/EBUSY while another process (a scanner,
 * an indexer, a concurrent reader) briefly holds the target open; retry with short synchronous waits before giving up.
 */
function replaceFile(temporary, path) {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try { renameSync(temporary, path); return; } catch (error) {
      if (attempt >= 20 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      Atomics.wait(pause, 0, 0, 10 + attempt * 10);
    }
  }
}
const retryBusy = action => {
  const pause = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; ; attempt++) {
    try { return action(); } catch (error) {
      if (attempt >= 10 || !['EPERM', 'EACCES', 'EBUSY'].includes(error?.code)) throw error;
      Atomics.wait(pause, 0, 0, 10 + attempt * 10);
    }
  }
};
/** fsync a directory so new or renamed entries survive a crash; skipped on Windows, where directories cannot be fsynced. */
function syncDirectory(path) {
  if (process.platform === 'win32') return;
  let fd;
  try { fd = openSync(path, 'r'); fsyncSync(fd); } catch { /* not supported by this filesystem */ } finally { if (fd !== undefined) closeSync(fd); }
}
/** Exclusive create; with durable the bytes are flushed to disk before the file is closed, then the parent entry. */
function writeNew(path, data, durable) {
  if (!durable) { writeFileSync(path, data, { flag: 'wx' }); return; }
  const fd = openSync(path, 'wx');
  try { writeSync(fd, typeof data === 'string' ? Buffer.from(data, 'utf8') : data); fsyncSync(fd); } finally { closeSync(fd); }
  syncDirectory(dirname(path));
}

/** Bytes of one regular file inside the task directory; links, junctions and paths leaving the task are refused. */
export function readTaskFile(root, taskPath, rel, { maxBytes = 2 * 1024 * 1024 } = {}) {
  const path = taskFilePath(root, taskPath, rel);
  let stat;
  try { stat = lstatSync(path); } catch (error) {
    if (error.code === 'ENOENT') throw new Error('Task file not found: ' + rel);
    throw new Error('Task file cannot be read: ' + rel);
  }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + rel);
  if (stat.size > maxBytes) throw new Error('Task file is too large: ' + rel);
  return readFileSync(path);
}
/**
 * Write one file inside the task directory (verify run, ci wait). The parent must exist (makeTaskDir). The bytes go to a
 * temporary sibling first; exclusive (default) links it into place and fails with EEXIST when the file exists, otherwise
 * it is renamed over the target (replaceFile). Links, junctions and paths leaving the task are refused.
 */
export function writeTaskFile(root, taskPath, rel, data, { exclusive = true, durable = false } = {}) {
  const path = taskFilePath(root, taskPath, rel);
  const temporary = path + '.tmp-' + process.pid + '-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  writeNew(temporary, data, durable);
  try {
    if (!exclusive) replaceFile(temporary, path);
    else {
      try { linkSync(temporary, path); } catch (error) {
        // Filesystems without hard links: check, then rename (single writer per run directory).
        if (error.code === 'EEXIST' || existsSync(path) || !['EPERM', 'ENOTSUP', 'EXDEV', 'ENOSYS', 'EINVAL'].includes(error.code)) throw error;
        renameSync(temporary, path);
      }
    }
  } finally {
    try { if (existsSync(temporary)) unlinkSync(temporary); } catch { /* removed below or already gone */ }
  }
  if (durable) syncDirectory(dirname(path));
  return rel;
}
/**
 * F001 F1 (verify run admission lock): create one file inside the task directory by exclusive creation of the file itself
 * (open with O_CREAT|O_EXCL, CREATE_NEW on Windows; never a temporary file linked into place). Fails with EEXIST when
 * anything exists at the path. A reader can briefly see the file empty before its bytes are written.
 */
export function createTaskFile(root, taskPath, rel, data, { durable = false } = {}) {
  writeNew(taskFilePath(root, taskPath, rel), data, durable);
  return rel;
}
/** Remove one regular file inside the task directory; false when it does not exist. Links and directories are refused. */
export function removeTaskFile(root, taskPath, rel) {
  const path = taskFilePath(root, taskPath, rel);
  let stat;
  try { stat = lstatSync(path); } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + rel);
  try { retryBusy(() => unlinkSync(path)); return true; } catch (error) { if (error.code === 'ENOENT') return false; throw error; }
}
/**
 * Rename one regular file inside the task directory to a new name (atomic; ENOENT when another process moved it first).
 * verify run uses it to set a stale admission lock aside under a unique name.
 */
export function moveTaskFile(root, taskPath, from, to, { durable = false } = {}) {
  const source = taskFilePath(root, taskPath, from), target = taskFilePath(root, taskPath, to);
  const stat = lstatSync(source);
  if (stat.isSymbolicLink() || !stat.isFile()) throw new Error('Task file must be a regular file: ' + from);
  renameSync(source, target);
  if (durable) syncDirectory(dirname(target));
  return to;
}
/** Create one directory inside the task directory (parents created as needed); exclusive fails with EEXIST when it exists. */
export function makeTaskDir(root, taskPath, rel, { exclusive = false, durable = false } = {}) {
  const parts = rel.split('/');
  for (let index = 1; index <= parts.length; index++) {
    const partial = parts.slice(0, index).join('/');
    const path = taskFilePath(root, taskPath, partial);
    const last = index === parts.length;
    try { mkdirSync(path); if (durable) syncDirectory(dirname(path)); } catch (error) {
      if (error.code !== 'EEXIST' || (last && exclusive)) throw error;
      const stat = lstatSync(path);
      if (!stat.isDirectory() || stat.isSymbolicLink()) throw new Error('Task directory component is not a directory: ' + partial);
    }
  }
  return rel;
}
/** Entry names of one directory inside the task directory ([] when it does not exist). */
export function listTaskDir(root, taskPath, rel) {
  const path = taskFilePath(root, taskPath, rel);
  try {
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return [];
    return readdirSync(path).sort();
  } catch (error) { if (error.code === 'ENOENT') return []; throw error; }
}
/** True only for an existing regular file inside the task directory (false for links, invalid paths and anything else). */
export function taskFileExists(root, taskPath, rel) {
  try {
    const stat = lstatSync(taskFilePath(root, taskPath, rel));
    return stat.isFile() && !stat.isSymbolicLink();
  } catch { return false; }
}

/**
 * The task-file object. `path(taskPath, rel)` is the safe absolute path under auditRoot (no links); the file helpers above
 * are bound to auditRoot (writes fsync when durable); `lock(taskPath)` names the task write lock: <lockDir>/<name>.lock for a
 * central tree (labelled `<audit-store>/locks/<name>.lock`), otherwise today's location in the Git directory.
 */
export function taskFiles({ repoRoot, auditRoot = repoRoot, central = false, lockDir = null, durable = false, project = null, store = null, onWrite = null } = {}) {
  const root = auditRoot;
  // Central trees (F001 F2): onWrite(taskPath, rel) journals the revision after the write; failures never fail the write.
  const observed = (taskPath, rel, result) => {
    if (typeof onWrite === 'function') { try { onWrite(taskPath, rel); } catch { /* the sync scan journals the current bytes */ } }
    return result;
  };
  return Object.freeze({
    repoRoot, auditRoot, central, lockDir, durable, project, store,
    path: (taskPath, rel = '') => {
      // Every segment must be a plain name: no '..', '.', empty, absolute or backslash forms, so the path stays under auditRoot.
      const relative = rel ? taskPath + '/' + rel : taskPath;
      if (!taskRelativePath(relative)) throw new Error('Task paths must stay inside the task-file root: ' + JSON.stringify(String(relative).slice(0, 200)));
      return safe(root, relative);
    },
    read: (taskPath, rel, options) => readTaskFile(root, taskPath, rel, options),
    write: (taskPath, rel, data, options) => observed(taskPath, rel, writeTaskFile(root, taskPath, rel, data, { durable, ...options })),
    create: (taskPath, rel, data) => observed(taskPath, rel, createTaskFile(root, taskPath, rel, data, { durable })),
    remove: (taskPath, rel) => removeTaskFile(root, taskPath, rel),
    move: (taskPath, from, to) => observed(taskPath, to, moveTaskFile(root, taskPath, from, to, { durable })),
    mkdir: (taskPath, rel, options) => makeTaskDir(root, taskPath, rel, { durable, ...options }),
    list: (taskPath, rel) => listTaskDir(root, taskPath, rel),
    exists: (taskPath, rel) => taskFileExists(root, taskPath, rel),
    lock: taskPath => {
      const lock = taskWriteLockPath(root, taskPath), name = lock.split(/[\\/]/).at(-1);
      return { lock, label: (central ? '<audit-store>/locks/' : '<git-dir>/kordrun/locks/') + name };
    },
  });
}
/** Today's behavior by construction: auditRoot = repoRoot, not central, the Git-directory lock, no fsync. */
export function repositoryTaskFiles(repoRoot) {
  return taskFiles({ repoRoot, auditRoot: repoRoot, central: false, lockDir: null, durable: false });
}
