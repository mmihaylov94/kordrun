// Explicit local import only. This is a private VS Code storage format, not a
// subscription to the app server. Never discover sessions by listing files.
import { closeSync, fstatSync, lstatSync, openSync, readSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { parseJson } from './config-json.mjs';

const version = '0.179.0-alpha.5.1';
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const isId = value => typeof value === 'string' && uuid.test(value);
const fields = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens',
  'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
const counts = fn => Object.fromEntries(fields.map(key => [key, fn(key)]));
const unknown = () => counts(() => null);
const valid = n => Number.isSafeInteger(n) && n >= 0;
const add = (issues, code) => { if (!issues.includes(code)) issues.push(code); };
class SourceError extends Error {}
function requireSource(condition, code = 'unsupported-format') {
  if (!condition) throw new SourceError(code);
}
const diagnostic = error => error instanceof SourceError ? error.message : 'source-unavailable';

// Windows state stores an extended-length cwd even when Git uses a drive path.
function local(path) {
  requireSource(typeof path === 'string' && isAbsolute(path), 'invalid-path');
  if (process.platform !== 'win32') return path;
  const plain = path.replace(/^\\\\\?\\(?=[a-z]:\\)/i, '');
  requireSource(/^[a-z]:[\\/]/i.test(plain), 'invalid-path');
  return plain;
}

function regular(path, optional = false) {
  const stat = lstatSync(path, { throwIfNoEntry: !optional });
  if (stat) requireSource(stat.isFile() && stat.nlink === 1, 'unsafe-file');
  return stat;
}

function rollout(home, row) {
  const path = local(row.rollout_path);
  const name = relative(home, path).split(sep).join('/');
  requireSource(path === resolve(path) &&
    /^sessions\/\d{4}\/\d\d\/\d\d\/rollout-\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d-[a-f0-9-]+\.jsonl$/.test(name) &&
    name.endsWith('-' + row.id + '.jsonl'), 'invalid-rollout');
  let directory = home;
  for (const part of name.split('/').slice(0, -1)) {
    directory = join(directory, part);
    requireSource(lstatSync(directory).isDirectory(), 'unsafe-directory');
  }
  const before = regular(path);
  const fd = openSync(path, 'r');
  try {
    const stat = fstatSync(fd);
    requireSource(stat.dev === before.dev && stat.ino === before.ino && stat.nlink === 1, 'unsafe-file');
    return { fd, size: stat.size };
  } catch (error) { closeSync(fd); throw error; }
}

// Match the native compact envelope at byte zero. Ignore all conversation,
// reasoning, tool and session metadata, regardless of embedded JSON. Never
// parse a completion body (last_agent_message follows the IDs).
const envelope = /^\{"timestamp":"([0-9T:.Z-]{20,30})",(?:"ordinal":\d+,)?"type":"event_msg","payload":\{"type":"(task_started|task_complete|turn_aborted|context_compacted|token_count)"/;
const terminal = /^(?:,"root_turn_id":"[a-f0-9-]+")?,"turn_id":"([a-f0-9-]+)"[,}]/;
function event(prefix, truncated) {
  const match = envelope.exec(prefix);
  if (!match) return;
  const [, time, kind] = match;
  requireSource(Number.isFinite(Date.parse(time)));
  const at = new Date(time).toISOString();
  if (kind === 'context_compacted') return { kind, at };
  if (kind === 'task_complete' || kind === 'turn_aborted') {
    const id = terminal.exec(prefix.slice(match[0].length))?.[1];
    requireSource(isId(id));
    return { kind, at, id };
  }
  requireSource(!truncated);
  const result = parseJson(prefix);
  requireSource(result.ok);
  const payload = result.value.payload;
  if (kind === 'task_started') {
    requireSource(isId(payload.turn_id) && isId(payload.root_turn_id));
    return { kind, at, id: payload.turn_id, rootId: payload.root_turn_id };
  }
  if (payload.info === null) return { kind, at, id: payload.turn_id, rootId: payload.root_turn_id, total: null };
  const counters = obj => counts(k => valid(obj?.[k]) ? obj[k] : null);
  return { kind, at, id: payload.turn_id, rootId: payload.root_turn_id,
    total: counters(payload.info?.total_token_usage), last: counters(payload.info?.last_token_usage) };
}

// Keep at most one bounded prefix and stop at the size observed at open.
// Ignore an unfinished trailing record until the next explicit reconciliation.
function* events(home, row, issues) {
  const { fd, size } = rollout(home, row);
  try {
    const chunk = Buffer.alloc(65536), prefix = Buffer.alloc(8192);
    let bytes = 0;
    for (let position = 0; position < size;) {
      const length = readSync(fd, chunk, 0, Math.min(chunk.length, size - position), position);
      requireSource(length, 'rollout-truncated');
      position += length;
      for (let start = 0; start < length;) {
        const lf = chunk.subarray(start, length).indexOf(10);
        const end = lf === -1 ? length : start + lf;
        if (bytes < prefix.length) chunk.copy(prefix, bytes, start, end);
        bytes += end - start;
        if (lf !== -1) {
          const header = prefix.toString('utf8', 0, Math.min(bytes, 256));
          // Decode only the header of lines carrying messages and tools.
          const kind = envelope.exec(header)?.[2];
          const body = kind === 'token_count' || kind === 'task_started';
          const item = kind && event(body ? prefix.toString('utf8', 0, Math.min(bytes, prefix.length)) : header,
            bytes > prefix.length);
          if (item) yield item;
          bytes = 0;
        }
        start = end + 1;
      }
    }
    if (bytes) add(issues, 'unfinished-record');
  } finally { closeSync(fd); }
}

function checkArithmetic(issues, counters) {
  const { input_tokens: input, output_tokens: output, total_tokens: total,
    cached_input_tokens: cached, reasoning_output_tokens: reasoning } = counters;
  if (valid(input) && valid(output) && valid(total) && input + output !== total) {
    add(issues, 'provider-total-discrepancy');
  }
  if ((valid(input) && valid(cached) && cached > input) ||
      (valid(output) && valid(reasoning) && reasoning > output)) add(issues, 'inconsistent-subset');
}

function checkSample(issues, { total, last }, previous, baseline) {
  // A consistent cumulative value can hide an impossible increment, and
  // losing one field of "last" must not disable checks on the other views.
  checkArithmetic(issues, total);
  checkArithmetic(issues, last);
  for (const start of [previous, baseline]) {
    checkArithmetic(issues, counts(k => valid(total[k]) && valid(start[k]) ? total[k] - start[k] : null));
  }
}

function advance(turn, previous, item) {
  const { total, last, at } = item;
  checkSample(turn.issues, item, previous, turn.baseline);
  // The provider already includes cached input in input, and reasoning in
  // output. Keep every field independent, including the provider total.
  for (const key of fields) {
    const start = turn.baseline[key], before = previous[key], end = total[key];
    if (valid(end) && valid(before) && end < before) {
      add(turn.issues, 'counter-reset');
    } else if (end === null || last[key] === null || start === null || before === null) {
      add(turn.issues, 'missing-counter');
    } else if (end - before !== last[key]) {
      add(turn.issues, 'unverified-delta');
    } else if (!turn.samples || turn.usage[key] !== null) {
      turn.usage[key] = end - start;
      continue;
    }
    // A later matching update cannot repair an earlier gap in this field.
    turn.usage[key] = null;
  }
  turn.total = total;
  turn.cutoff = at;
  turn.samples++;
}

function readTurns(home, row, parent, issues, onSample) {
  // A full-context worker replays its ancestors' turns, with new timestamps.
  // Only copied turn IDs with matching ancestor counters can seed a baseline.
  const history = new Map(parent?.history), turns = [];
  let current, copied, previous = counts(() => 0);
  const inheritedIssues = [];
  for (const item of events(home, row, issues)) {
    const { kind, id, at, rootId } = item;
    if (kind === 'task_started') {
      requireSource(!current || current.status !== 'active', 'ambiguous-boundary');
      copied = parent?.history.get(id);
      if (copied) {
        requireSource(!current && copied.rootId === rootId, 'ambiguous-fork');
        continue;
      }
      requireSource(!history.has(id) && (parent ? parent.history.get(rootId)?.rootId === rootId : rootId === id), 'unlinked-turn');
      history.set(id, { id, rootId, baseline: previous, samples: new Map() });
      current = { id, rootId, startedAt: at, endedAt: null, cutoff: null, status: 'active',
        baseline: previous, total: unknown(), usage: unknown(), samples: 0, issues: [...inheritedIssues] };
      turns.push(current);
    } else if (kind === 'token_count') {
      const owner = copied ?? current;
      requireSource(owner, 'missing-start');
      requireSource((id === undefined || id === owner.id) &&
        (rootId === undefined || rootId === owner.rootId), 'ambiguous-boundary');
      if (item.total === null) {
        if (!copied) add(current.issues, 'missing-sample');
        continue;
      }
      const key = JSON.stringify(item.total);
      if (copied) {
        requireSource(copied.samples.has(key), 'ambiguous-fork');
        checkSample(inheritedIssues, item, previous, copied.baseline);
      } else {
        const seen = history.get(current.id).samples;
        if (seen.has(key)) {
          for (const field of fields) {
            if (seen.get(key)[field] !== item.last[field]) {
              current.usage[field] = null;
              add(current.issues, 'conflicting-duplicate');
            }
          }
          continue;
        }
        requireSource(current.status === 'active', 'ambiguous-boundary');
        seen.set(key, item.last);
        advance(current, previous, item);
        onSample?.(row.id, current);
      }
      previous = item.total;
    } else if (!copied) {
      if (kind === 'context_compacted') {
        add(current?.issues ?? issues, 'compaction');
        continue;
      }
      requireSource(current && current.id === id && current.status === 'active', 'ambiguous-boundary');
      current.endedAt = at;
      current.status = kind === 'task_complete' ? 'complete' : 'aborted';
    }
  }
  if (!turns.length) add(issues, 'missing-turns');
  for (const turn of turns) {
    if (!turn.samples) add(turn.issues, 'missing-sample');
    if (turn.status !== 'complete') add(turn.issues, 'missing-final');
  }
  return { history, turns };
}

function readTree(db, home, root, threadId, issues, onIdentity, onSample) {
  db.exec('PRAGMA trusted_schema=OFF; PRAGMA query_only=ON; BEGIN');
  const lookup = db.prepare('SELECT id, cli_version, originator, cwd, agent_path, model, reasoning_effort, rollout_path FROM threads WHERE id=? LIMIT 2');
  const parents = db.prepare('SELECT parent_thread_id FROM thread_spawn_edges WHERE child_thread_id=? LIMIT 2');
  const children = db.prepare('SELECT child_thread_id FROM thread_spawn_edges WHERE parent_thread_id=? ORDER BY child_thread_id LIMIT 257');
  const threads = [], seen = new Set();
  function visit(id, parent) {
    requireSource(isId(id) && !seen.has(id) && seen.size < 256, 'invalid-tree');
    seen.add(id);
    const links = parents.all(id);
    requireSource(parent ? links.length === 1 && links[0].parent_thread_id === parent.id : !links.length, 'ambiguous-parent');
    const rows = lookup.all(id);
    requireSource(rows.length === 1 && rows[0].id === id, 'missing-thread');
    const [row] = rows;
    requireSource(row.cli_version === version && row.originator === 'codex_vscode', 'unsupported-client');
    requireSource(relative(root, local(row.cwd)) === '', 'foreign-worktree');
    const path = row.agent_path;
    requireSource(parent ? typeof path === 'string' && path.length <= 512 &&
      /^\/root(?:\/[a-z0-9_]+)+$/.test(path) && path.slice(0, path.lastIndexOf('/')) === (parent.path ?? '/root')
      : path === null, 'invalid-agent-path');
    // Keep the path claim even if this sibling's rollout cannot be read.
    if (path) onIdentity?.(id, path);
    const { history, turns } = readTurns(home, row, parent, issues, onSample);
    const model = typeof row.model === 'string' && row.model.length <= 64 &&
      /^gpt-\d+(?:\.\d+)?(?:-(?:astra|codex|mini|pro|high|max|nano))*$/.test(row.model) ? row.model : null;
    const effort = ['none', 'minimal', 'low', 'medium', 'high', 'xhigh'].includes(row.reasoning_effort) ? row.reasoning_effort : null;
    threads.push({ id, parentId: parent?.id ?? null, path, model, effort, turns });
    for (const child of children.all(id)) {
      try { visit(child.child_thread_id, { id, path, history }); }
      catch (error) { add(issues, diagnostic(error)); }
    }
  }
  visit(threadId, null);
  return threads;
}

export function readCodexSource({ home, root, threadId, onIdentity, onSample }) {
  const issues = [];
  try {
    const directory = local(home);
    requireSource(lstatSync(directory).isDirectory(), 'unsafe-directory');
    const file = join(directory, 'state_5.sqlite');
    regular(file);
    for (const suffix of ['-wal', '-shm', '-journal']) regular(file + suffix, true);
    const sqlite = process.getBuiltinModule?.('node:sqlite');
    requireSource(sqlite?.DatabaseSync, 'sqlite-unavailable');
    const db = new sqlite.DatabaseSync(file, { readOnly: true });
    try { return { threads: readTree(db, directory, local(root), threadId, issues, onIdentity, onSample), issues }; }
    finally { db.close(); }
  } catch (error) {
    // SQLite, filesystem and parse errors can carry private values or paths.
    return { threads: [], issues: [diagnostic(error)] };
  }
}
