// dayflow-audit-layout: 1
// User-level audit store shared by the hook, `bind`, the background collector and export.
// The marker above is read as text by routingSupport(); keep it as the first line.
// agent-audit.mjs must never import this module statically: the hook loads it dynamically only when a
// user store exists, and falls back to the legacy checkout store on any failure.
import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, linkSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync,
  statSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { homedir } from 'node:os';
import { basename, dirname, isAbsolute, join, posix, resolve, win32 } from 'node:path';
import { sanitizeEvent } from './agent-audit.mjs';

export const LAYOUT_VERSION = 1;
const MARKER = '// dayflow-audit-layout: ' + LAYOUT_VERSION;
const MAX_RECORD = 64 * 1024;
const SOURCES = new Set(['hook', 'bind']);
// Same session identifier rule as agent-audit.mjs normalization.
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value);
const sha = value => createHash('sha256').update(value).digest('hex');
const code = (error, value) => Object.assign(error, { code: value });

/** Stored form of a path: realpathSync.native (expands 8.3 names and resolves junctions on win32). */
export function canonicalPath(p) {
  return realpathSync.native(resolve(p));
}

/**
 * Comparison/ID form: the canonical path, lowercased on win32. A path that no longer exists (for example a
 * deleted worktree recorded earlier) cannot be canonicalized and is compared in its resolved stored form.
 */
export function pathKey(p) {
  let value;
  try { value = canonicalPath(p); } catch (error) {
    if (error.code !== 'ENOENT' && error.code !== 'ENOTDIR') throw error;
    value = resolve(p);
  }
  return process.platform === 'win32' ? value.toLowerCase() : value;
}

/**
 * Pure legacy (Dayflow) default location; never creates anything. Consumers resolve the user store through
 * machine-local.mjs (resolveAuditDataDir), which keeps this location while only it exists and otherwise uses the
 * Kordrun default; this function stays for compatibility and equals that rule's legacy location.
 */
export function defaultDataDir({ env = process.env, platform = process.platform, home = homedir() } = {}) {
  if (platform === 'win32') {
    const local = env.LOCALAPPDATA && win32.isAbsolute(env.LOCALAPPDATA) ? env.LOCALAPPDATA : win32.join(home, 'AppData', 'Local');
    return win32.join(local, 'Dayflow', 'agent-audit');
  }
  const data = env.XDG_DATA_HOME && posix.isAbsolute(env.XDG_DATA_HOME) ? env.XDG_DATA_HOME : posix.join(home, '.local', 'share');
  return posix.join(data, 'dayflow', 'agent-audit');
}

function smallText(path, limit = MAX_RECORD) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > limit) throw new Error('Not a bounded regular file.');
  return readFileSync(path, 'utf8');
}

/** Git common directory of a worktree root, read from `.git` and `commondir` without spawning git. */
export function gitCommonDir(worktreeRoot) {
  let root;
  try { root = canonicalPath(worktreeRoot); } catch { return null; }
  const dotGit = join(root, '.git');
  if (!existsSync(dotGit)) return null;
  const stat = lstatSync(dotGit);
  let gitDir;
  if (stat.isDirectory()) gitDir = dotGit;
  else if (stat.isFile()) {
    const match = smallText(dotGit).match(/^gitdir:\s*(.+?)\s*$/m);
    if (!match) return null;
    gitDir = resolve(root, match[1]);
  } else return null;
  let common = gitDir;
  const pointer = join(gitDir, 'commondir');
  if (existsSync(pointer)) common = resolve(gitDir, smallText(pointer).trim());
  try { return canonicalPath(common); } catch { return null; }
}

/** Routing support is detected from the marker text only; the file is never imported. */
export function routingSupport(worktreeRoot) {
  try {
    const text = smallText(join(worktreeRoot, 'tools', 'workflow', 'audit-store.mjs'), 1024 * 1024);
    return text.split(/\r?\n/).some(line => line.trim() === MARKER);
  } catch { return false; }
}

/** Main worktree (parent of a `.git` common dir) plus linked worktrees from `<common>/worktrees/*\/gitdir`. */
export function listWorktrees(commonDir) {
  const common = resolve(commonDir);
  const roots = [];
  if (basename(common).toLowerCase() === '.git') roots.push(dirname(common));
  const linked = join(common, 'worktrees');
  if (existsSync(linked) && lstatSync(linked).isDirectory()) {
    for (const name of readdirSync(linked).sort()) {
      const pointer = join(linked, name, 'gitdir');
      try { roots.push(dirname(resolve(join(linked, name), smallText(pointer).trim()))); } catch { /* not a worktree entry */ }
    }
  }
  const seen = new Set(), result = [];
  for (const candidate of roots) {
    let root = candidate;
    try { root = canonicalPath(candidate); } catch { /* missing worktree: report its recorded path */ }
    const key = pathKey(root);
    if (seen.has(key)) continue;
    seen.add(key);
    result.push({ root, routing: routingSupport(root) });
  }
  return result;
}

// Subdirectory inside the canonical data directory; links are rejected so writes stay inside it.
function folder(base, parts, create) {
  let current = base;
  for (const part of parts) {
    current = join(current, part);
    if (!existsSync(current)) {
      if (!create) return null;
      try { mkdirSync(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory()) throw new Error('User audit store paths must be real directories.');
  }
  return current;
}

function readRecord(path) {
  if (!existsSync(path)) return null;
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_RECORD) throw new Error('Invalid user audit store record.');
  return JSON.parse(readFileSync(path, 'utf8'));
}

// Publish a complete immutable file by hard link; an existing file is returned unchanged.
function publish(directory, name, value) {
  const destination = join(directory, name);
  const temporary = join(directory, '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, JSON.stringify(value) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    linkSync(temporary, destination);
    return { record: value, created: true };
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    return { record: readRecord(destination), created: false };
  } finally {
    unlinkSync(temporary);
  }
}

function layoutMismatch(message) { return code(new Error(message), 'LAYOUT_MISMATCH'); }

/**
 * Opens the user store. Missing directory: null unless create. Only install/register pass create: true,
 * which also writes layout.json. A missing or different layout version throws code 'LAYOUT_MISMATCH'.
 */
export function openStore(dataDir, { create = false } = {}) {
  if (typeof dataDir !== 'string' || !isAbsolute(dataDir)) throw new Error('The user audit data directory must be an absolute path.');
  if (!existsSync(dataDir)) {
    if (!create) return null;
    mkdirSync(dataDir, { recursive: true });
  }
  const stat = lstatSync(dataDir);
  if (!stat.isDirectory() && !stat.isSymbolicLink()) throw new Error('The user audit data directory is not a directory.');
  const dir = canonicalPath(dataDir);
  if (!statSync(dir).isDirectory()) throw new Error('The user audit data directory is not a directory.');
  const layoutFile = join(dir, 'layout.json');
  let layout = null;
  try { layout = readRecord(layoutFile); } catch { throw layoutMismatch('The user audit store layout file is unreadable.'); }
  if (!layout && create) layout = publish(dir, 'layout.json', { layout_version: LAYOUT_VERSION }).record;
  if (!layout) throw layoutMismatch('The user audit store has no layout.json.');
  if (layout.layout_version !== LAYOUT_VERSION) throw layoutMismatch('The user audit store layout version is not supported.');
  return createStore(dir);
}

function createStore(dir) {
  const projectId = commonDir => sha(pathKey(commonDir)).slice(0, 20);
  const sessionFolder = (sessionId, create) => folder(dir, ['sessions', sha(sessionId)], create);

  function projectFor(root) {
    const common = gitCommonDir(root);
    if (!common) return null;
    const projects = folder(dir, ['projects'], false);
    return projects ? readRecord(join(projects, projectId(common) + '.json')) : null;
  }

  function registerProject(root) {
    const worktree = canonicalPath(root);
    const common = gitCommonDir(worktree);
    if (!common) throw code(new Error('Not a git worktree root: run register from the repository root.'), 'NOT_A_REPOSITORY');
    const id = projectId(common);
    return publish(folder(dir, ['projects'], true), id + '.json', {
      schema: 1, project_id: id, common_dir: common, registered_from: worktree, registered_at: new Date().toISOString(),
    }).record;
  }

  function unregisterProject(root) {
    const common = gitCommonDir(root);
    if (!common) return false;
    const projects = folder(dir, ['projects'], false);
    const file = projects && join(projects, projectId(common) + '.json');
    if (!file || !existsSync(file)) return false;
    unlinkSync(file);
    return true;
  }

  function listProjects() {
    const projects = folder(dir, ['projects'], false);
    if (!projects) return [];
    return readdirSync(projects).filter(name => /^[0-9a-f]{20}\.json$/.test(name)).sort()
      .map(name => readRecord(join(projects, name)));
  }

  function sessionRecord(sessionId) {
    if (!identifier(sessionId)) return null;
    const session = sessionFolder(sessionId, false);
    return session ? readRecord(join(session, 'session.json')) : null;
  }

  // Idempotent; the first root wins. A different root throws 'SESSION_CONFLICT' and is never assigned.
  function registerSession({ sessionId, worktreeRoot, source } = {}) {
    if (!identifier(sessionId)) throw new Error('Invalid Claude session ID.');
    if (!SOURCES.has(source)) throw new Error('Invalid session registration source.');
    const root = canonicalPath(worktreeRoot);
    const project = projectFor(root);
    if (!project) throw code(new Error('The worktree repository is not registered.'), 'NOT_REGISTERED');
    const { record } = publish(sessionFolder(sessionId, true), 'session.json', {
      schema: 1, session_id: sessionId, project_id: project.project_id, worktree_root: root, source,
      first_seen_at: new Date().toISOString(),
    });
    if (record?.session_id !== sessionId || typeof record.worktree_root !== 'string' ||
        pathKey(record.worktree_root) !== pathKey(root)) {
      throw code(new Error('This session is registered to a different worktree.'), 'SESSION_CONFLICT');
    }
    return record;
  }

  function writeEvent(event) {
    const saved = sanitizeEvent(event);
    const events = folder(sessionFolder(saved.session_id, true), ['events'], true);
    const temporary = join(events, saved.event_id + '.tmp');
    writeFileSync(temporary, JSON.stringify(saved) + '\n', { flag: 'wx', mode: 0o600 });
    renameSync(temporary, join(events, saved.event_id + '.json'));
    return saved;
  }

  function readSessionEvents(sessionId) {
    if (!identifier(sessionId)) return [];
    const session = sessionFolder(sessionId, false);
    const events = session && folder(session, ['events'], false);
    if (!events) return [];
    return readdirSync(events).filter(name => name.endsWith('.json')).sort().map(name => readRecord(join(events, name)));
  }

  // Registered sessions are retained forever, so only their directory names are touched: no per-file
  // stats. Unknown sessions get event counts, bytes and last activity. Tombstones are never sessions.
  function scan() {
    const sessions = folder(dir, ['sessions'], false);
    const registered = [], unknown = [];
    if (!sessions) return { sessions, registered, unknown };
    for (const name of readdirSync(sessions)) {
      if (!/^[0-9a-f]{64}$/.test(name)) continue;
      const path = join(sessions, name);
      if (existsSync(join(path, 'session.json'))) { registered.push({ path, name }); continue; }
      const stat = lstatSync(path);
      if (stat.isSymbolicLink() || !stat.isDirectory()) continue;
      let events = 0, bytes = 0, last = stat.mtimeMs;
      const eventDir = join(path, 'events');
      if (existsSync(eventDir) && lstatSync(eventDir).isDirectory()) {
        for (const file of readdirSync(eventDir)) {
          const info = lstatSync(join(eventDir, file));
          if (!info.isFile()) continue;
          if (file.endsWith('.json')) events++;
          bytes += info.size;
          last = Math.max(last, info.mtimeMs);
        }
      }
      unknown.push({ path, name, events, bytes, last });
    }
    return { sessions, registered, unknown };
  }

  // Put a tombstoned session back. If its name was recreated meanwhile (a new event or registration),
  // merge the record and event files into it instead. Throws on failure; the tombstone is then kept.
  function restoreTombstone(tomb, original) {
    try { renameSync(tomb, original); return; } catch (error) { if (!existsSync(original)) throw error; }
    const record = join(tomb, 'session.json');
    if (existsSync(record)) {
      try { linkSync(record, join(original, 'session.json')); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const events = join(tomb, 'events');
    if (existsSync(events)) {
      const destination = folder(original, ['events'], true);
      for (const file of readdirSync(events).filter(name => name.endsWith('.json'))) {
        renameSync(join(events, file), join(destination, file));
      }
    }
    rmSync(tomb, { recursive: true, force: true });
  }

  // Leftovers from an interrupted or partly failed sweep: restore registered ones, retry deletion of the rest.
  function settleTombstones(sessions) {
    for (const name of readdirSync(sessions)) {
      const match = name.match(/^\.sweep-([0-9a-f]{64})\.[0-9a-f-]{36}$/);
      if (!match) continue;
      const tomb = join(sessions, name);
      try {
        if (existsSync(join(tomb, 'session.json'))) restoreTombstone(tomb, join(sessions, match[1]));
        else rmSync(tomb, { recursive: true, force: true });
      } catch { /* retried by the next sweep */ }
    }
  }

  // Unknown sessions: TTL by last activity, then oldest first while over either cap. Counts only.
  function sweep({ now = Date.now(), unknownTtlMs = 86400000, maxUnknownEvents = 20000, maxUnknownBytes = 52428800 } = {}) {
    const nowMs = now instanceof Date ? now.getTime() : Number(now);
    const result = { removed_sessions: 0, removed_events: 0, removed_bytes: 0 };
    const { sessions, unknown: found } = scan();
    if (!sessions) return result;
    settleTombstones(sessions);
    // Rename first, so a registration published concurrently is either seen in the tombstone (and
    // restored) or lands in a freshly created directory; it is never deleted.
    const remove = entry => {
      if (existsSync(join(entry.path, 'session.json'))) return false;
      const tomb = join(sessions, '.sweep-' + entry.name + '.' + randomUUID());
      try { renameSync(entry.path, tomb); } catch { return false; } // busy: retried by the next sweep
      if (existsSync(join(tomb, 'session.json'))) {
        try { restoreTombstone(tomb, entry.path); } catch { /* kept; settled by the next sweep */ }
        return false;
      }
      result.removed_sessions++;
      result.removed_events += entry.events;
      result.removed_bytes += entry.bytes;
      try { rmSync(tomb, { recursive: true, force: true }); } catch { /* partial delete: retried next sweep */ }
      return true;
    };
    const unknown = found.sort((a, b) => a.last - b.last);
    const kept = [];
    for (const entry of unknown) {
      if (nowMs - entry.last > unknownTtlMs) { if (!remove(entry)) continue; }
      else kept.push(entry);
    }
    let events = kept.reduce((sum, entry) => sum + entry.events, 0);
    let bytes = kept.reduce((sum, entry) => sum + entry.bytes, 0);
    for (const entry of kept) {
      if (events <= maxUnknownEvents && bytes <= maxUnknownBytes) break;
      if (remove(entry)) { events -= entry.events; bytes -= entry.bytes; }
    }
    return result;
  }

  // Counts only: never session IDs, paths of sessions or event content. Registered event files are
  // counted (by directory listing, without stats) only when explicitly requested, e.g. by `status`.
  function diagnostics({ registeredEvents = false } = {}) {
    const { registered, unknown } = scan();
    const sum = (list, field) => list.reduce((total, entry) => total + entry[field], 0);
    let registeredCount = null;
    if (registeredEvents) {
      registeredCount = 0;
      for (const entry of registered) {
        const events = join(entry.path, 'events');
        if (existsSync(events)) registeredCount += readdirSync(events).filter(name => name.endsWith('.json')).length;
      }
    }
    return {
      layout_version: LAYOUT_VERSION, projects: listProjects().length,
      registered_sessions: registered.length, registered_events: registeredCount,
      unknown_sessions: unknown.length, unknown_events: sum(unknown, 'events'), unknown_bytes: sum(unknown, 'bytes'),
    };
  }

  return {
    dataDir: dir,
    registerProject, unregisterProject, listProjects, projectFor,
    registerSession, sessionRecord, writeEvent, readSessionEvents, sweep, diagnostics,
  };
}
