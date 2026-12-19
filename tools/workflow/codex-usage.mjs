// Codex snapshots are separate from Claude's per-request stream. One observation
// per native turn. Reconciliation replaces a projection, never adds snapshots.
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sha256Raw, isTransientAuditFile } from './audit-hash.mjs';
import { readCodexSource } from './codex-source.mjs';

const directory = 'evidence/codex-usage';
const source = 'codex_vscode/0.179.0-alpha.5.1';
const fields = ['input_tokens', 'cached_input_tokens', 'cache_write_input_tokens',
  'output_tokens', 'reasoning_output_tokens', 'total_tokens'];
const count = n => Number.isSafeInteger(n) && n >= 0;
const unique = list => [...new Set(list)];
const digest = (...parts) => sha256Raw(JSON.stringify(parts));

function ledger(records) {
  const calls = new Map(), sessions = [];
  let scope = null, closed = false;
  for (const { event } of records) {
    if (event.type === 'provider-session') sessions.push(digest(event.session_id));
    if (event.type === 'outcome' || event.type === 'delivery') closed = true;
    if (event.type === 'follow-up') {
      scope = event.follow_up_id;
      closed = event.action === 'finish';
    }
    if (event.type === 'dispatch' && event.codex_profile) {
      calls.set(event.dispatch_id, { event, scope, runtime: event.runtime_id });
    }
    if (event.type === 'result' && event.runtime_id && calls.has(event.dispatch_id)) {
      calls.get(event.dispatch_id).runtime = event.runtime_id;
    }
  }
  return { calls: [...calls.values()], sessions, scope, closed };
}

// The complete runtime key includes the binding, so a replacement in another
// client session cannot claim this thread by reusing its path. Persist only hashes.
function observations(threads, session, pins) {
  const rows = [];
  for (const thread of threads) {
    const aliases = [digest(session + ':' + thread.id)];
    if (thread.path) aliases.push(digest(session + ':' + thread.path));
    for (const turn of thread.turns) {
      const pin = pins.find(p => p.root === digest(session, turn.rootId));
      if (!pin) continue;
      rows.push({
        scope: pin.scope, root: pin.root, turn: digest(session, turn.id), instance: aliases[0],
        parent: thread.parentId ? digest(session + ':' + thread.parentId) : null, aliases,
        thread_model: thread.model, thread_effort: thread.effort,
        started_at: turn.startedAt, ended_at: turn.endedAt, cutoff: turn.cutoff, status: turn.status,
        samples: turn.samples, baseline: turn.baseline, total: turn.total, usage: turn.usage,
        issues: turn.issues,
      });
    }
  }
  return rows;
}

// Path claims outlive a thread's visible rollout and its presence in the
// current edge table. Upgrade older snapshots from their hashed aliases.
function pathClaims(state) {
  const claims = new Map();
  for (const { alias, instance } of state.paths ?? []) claims.set(alias + instance, { alias, instance });
  for (const { instance, aliases } of state.rows) {
    for (const alias of aliases) if (alias !== instance) claims.set(alias + instance, { alias, instance });
  }
  return claims;
}

function sourceIssues(state) {
  if (state.source_issues) return state.source_issues;
  // Old snapshots only recorded a flat list. Keep it until the corresponding
  // session is revisited, conservatively including every possible pin.
  if (!state.issues.length) return [];
  return state.pins.length ? state.pins.map(({ session, scope }) => ({ session, scope, issues: state.issues }))
    : [{ session: null, scope: null, issues: state.issues }];
}

function totals(rows) {
  return Object.fromEntries(fields.map(key => {
    const values = rows.map(row => row.usage[key]).filter(count);
    const sum = values.reduce((a, b) => a + b, 0);
    return [key, values.length && count(sum) ? sum : null];
  }));
}

function summarize(state, log, followUp, extra = [], completed = new Map()) {
  const selected = row => !followUp || row.scope === followUp;
  const calls = log.calls.filter(selected);
  const coverage = sourceIssues(state);
  const issues = [...coverage.filter(selected).flatMap(entry => entry.issues), ...extra];
  const paths = new Map(), ambiguous = new Set();
  for (const { alias, instance } of pathClaims(state).values()) {
    if (paths.has(alias) && paths.get(alias) !== instance) ambiguous.add(alias);
    paths.set(alias, instance);
  }
  // An incomplete graph cannot establish path uniqueness. UUIDs remain usable.
  const incomplete = new Set(coverage.filter(c => c.issues.includes('incomplete-tree')).map(c => c.session));
  const matched = new Set();
  const rows = state.rows.filter(selected).map(row => {
    const session = state.pins.find(p => p.root === row.root)?.session;
    const unsafe = row.parent && (incomplete.has(session) || row.aliases.some(a => ambiguous.has(a)));
    const keys = unsafe ? [row.instance] : row.aliases;
    if (unsafe) issues.push('ambiguous-path');
    const aliases = log.calls.filter(c => c.runtime && keys.includes(digest(c.runtime)));
    const candidates = aliases.filter(c => c.scope === row.scope);
    const workers = unique(aliases.map(c => c.event.worker_id));
    const owner = workers.length === 1 ? candidates[0]?.event : null;
    // A completed turn uniquely joined before a later resume keeps that
    // evidence. Never apportion newer shared turns by time or ledger order.
    const saved = row.dispatch_id ?? completed.get(row.turn);
    const dispatch = candidates.length === 1 ? owner : owner && row.status === 'complete'
      ? candidates.find(c => c.event.dispatch_id === saved)?.event : null;
    if (dispatch) matched.add(dispatch.dispatch_id);
    const attribution = !row.parent ? 'coordinator' : dispatch ? 'dispatch' : owner ? 'shared-instance' : 'unattributed';
    if (row.parent && !dispatch) issues.push(attribution);
    issues.push(...row.issues);
    return { ...row, attribution, worker_id: owner?.worker_id ?? null,
      role: row.parent ? owner?.role ?? null : 'coordinator', dispatch_id: dispatch?.dispatch_id ?? null,
      repair_round: dispatch?.repair_round ?? null };
  });
  const dispatches = calls.map(({ event, scope }) => ({
    scope, worker_id: event.worker_id, role: event.role, dispatch_id: event.dispatch_id, mode: event.mode,
    repair_round: event.repair_round ?? null, requested: event.codex_profile.requested,
    matched: matched.has(event.dispatch_id),
  }));
  if (dispatches.some(d => !d.matched)) issues.push('dispatch-coverage');
  if (!followUp && log.sessions.some(s => !state.pins.some(p => p.session === s))) issues.push('session-coverage');
  if (!rows.length) issues.push('no-pinned-observations');
  const sums = totals(rows);
  const field_coverage = Object.fromEntries(fields.map(k => [k, rows.filter(r => count(r.usage[k])).length]));
  if (fields.some(k => rows.some(r => !count(r.usage[k])) || !count(sums[k]))) issues.push('incomplete-counters');
  const status = !rows.some(r => r.samples) ? 'unavailable' : issues.length ? 'partial' : 'observed';
  const group = key => unique(rows.map(r => r[key])).map(value => ({
    [key]: value, totals: totals(rows.filter(r => r[key] === value)),
  }));
  return {
    source, status, scope: followUp ?? 'cumulative', captured_at: state.captured_at ?? null,
    coverage: 'Pinned root turns and linked descendants only. Known-field subtotals. Whole-feature completeness unknown.',
    next_action: status === 'unavailable'
      ? 'Check central binding, VS Code version, local history and node:sqlite. Opt in during the task with usage <task> --capture.'
      : 'Use usage <task> --reconcile in the same bound thread after completion. Inspect issues and missing dispatches.',
    issues: unique(issues), request_count: null, retries: null, totals: sums, field_coverage, by_scope: group('scope'),
    workers: group('worker_id').filter(w => w.worker_id), instances: group('instance'), roles: group('role'),
    dispatches, rows,
  };
}

function latest(files, task, auditId) {
  const identity = digest(files.project.id, task, auditId);
  const names = files.list(task, directory).filter(name => !isTransientAuditFile(name));
  if (!names.length) return { identity, source, pins: [], rows: [], issues: [] };
  const last = names.at(-1);
  const data = files.read(task, directory + '/' + last);
  if (last !== String(names.length).padStart(6, '0') + '-' + sha256Raw(data) + '.json') throw new Error('Invalid snapshot');
  const state = JSON.parse(data);
  if (state.identity !== identity || state.source !== source ||
      new Set(state.rows.map(r => r.turn)).size !== state.rows.length) throw new Error('Invalid snapshot');
  return state;
}

function regresses(old, row, replayed) {
  if (!row || row.instance !== old.instance || row.parent !== old.parent ||
      row.root !== old.root || row.scope !== old.scope || row.started_at !== old.started_at ||
      row.samples < old.samples || (old.samples && !replayed.has(old.turn)) ||
      (old.ended_at && (old.ended_at !== row.ended_at || old.status !== row.status))) return true;
  // Only a later incomplete sample can turn a known field into unknown.
  // Keep the older evidence on a reset or contradiction, even if another
  // field was missing in the same update.
  const missing = row.samples > old.samples && row.issues.includes('missing-counter') &&
    !row.issues.some(code => ['counter-reset', 'unverified-delta', 'conflicting-duplicate'].includes(code));
  return fields.some(k => old.baseline[k] !== row.baseline[k] ||
    (count(old.total[k]) && count(row.total[k]) && row.total[k] < old.total[k]) ||
    (count(old.usage[k]) && (count(row.usage[k]) ? row.usage[k] < old.usage[k] : !missing)));
}

export function codexUsage({ files, task, auditId, records, session, action, followUp }) {
  const log = ledger(records);
  let state;
  try { state = latest(files, task, auditId); }
  catch {
    return summarize({ pins: [], rows: [], issues: ['invalid-evidence'] }, log, followUp);
  }
  if (!action) return summarize(state, log, followUp);
  if (action === 'reconcile' && !state.pins.some(pin => pin.session === digest(session))) {
    return summarize(state, log, followUp, ['no-pinned-turn']);
  }
  if (action === 'capture' && log.closed) return summarize(state, log, followUp, ['scope-closed']);
  const home = process.env.CODEX_HOME || join(homedir(), '.codex');
  const claims = pathClaims(state);
  const rows = new Map(state.rows.map(row => [row.turn, row]));
  const replayed = new Set();
  const { threads, issues } = readCodexSource({ home, root: files.repoRoot, threadId: session.slice(6),
    // Verify the saved cutoff in the input stream before accepting a longer
    // projection. No intermediate samples are written to the evidence.
    onSample(id, turn) {
      const old = rows.get(digest(session, turn.id));
      if (old && old.samples === turn.samples && old.cutoff === turn.cutoff &&
          old.instance === digest(session + ':' + id) &&
          fields.every(k => (!count(old.total[k]) || old.total[k] === turn.total[k]) &&
            (!count(old.usage[k]) || old.usage[k] === turn.usage[k]))) replayed.add(old.turn);
    },
    onIdentity(id, path) {
      const instance = digest(session + ':' + id), alias = digest(session + ':' + path);
      claims.set(alias + instance, { alias, instance });
    } });
  const incomplete = issues.some(code => !['compaction', 'unfinished-record', 'missing-turns'].includes(code));
  if (incomplete) issues.push('incomplete-tree');
  const pins = [...state.pins];
  if (action === 'capture') {
    const active = threads[0]?.turns.at(-1);
    if (!active || active.status !== 'active') issues.push('no-active-turn-or-scope');
    else {
      const root = digest(session, active.id);
      const prior = pins.find(p => p.root === root);
      if (!prior) pins.push({ session: digest(session), root, scope: log.scope });
      else if (prior.scope !== log.scope) issues.push('scope-conflict');
    }
  }
  const current = pins.filter(p => p.session === digest(session));
  if (!current.length) issues.push('no-pinned-turn');
  const fresh = observations(threads, session, current);
  const completed = new Map(state.rows.filter(r => r.status === 'complete').map(r => [r.turn, r.dispatch_id]));
  // A turn ID seen on more than one own thread cannot be assigned safely.
  const seen = new Set(), conflicts = new Set();
  for (const row of fresh) {
    if (seen.has(row.turn)) conflicts.add(row.turn);
    seen.add(row.turn);
  }
  if (conflicts.size) issues.push('ambiguous-turn');
  for (const old of state.rows) {
    if (current.some(p => p.root === old.root) && regresses(old, fresh.find(r => r.turn === old.turn), replayed)) {
      issues.push('earlier-observation-retained');
    }
  }
  for (const row of fresh) {
    const old = rows.get(row.turn);
    if (!conflicts.has(row.turn) && (!old || !regresses(old, row, replayed))) rows.set(row.turn, row);
  }
  const binding = digest(session);
  const scopes = unique(current.map(pin => pin.scope));
  if (action === 'capture' && !scopes.includes(log.scope)) scopes.push(log.scope);
  const previous = sourceIssues(state);
  const source_issues = previous.filter(item => item.session !== binding || !scopes.includes(item.scope));
  for (const scope of scopes) {
    const prior = previous.filter(item => item.session === binding && item.scope === scope);
    const retained = incomplete ? prior.flatMap(item => item.issues) : [];
    if (issues.length) source_issues.push({ session: binding, scope, issues: unique([...retained, ...issues]) });
  }
  const next = { identity: state.identity, source, pins, rows: [...rows.values()],
    paths: [...claims.values()], source_issues, issues: unique(source_issues.flatMap(item => item.issues)) };
  // Each durable document is a self-contained replacement view. Replay identical
  // observations without minting a new revision or changing the capture time.
  const summary = summarize(next, log, null, [], completed);
  const { captured_at, ...prior } = state;
  const snapshot = { ...next, rows: summary.rows, dispatches: summary.dispatches, totals: summary.totals,
    status: summary.status, coverage: summary.coverage, limitations: summary.issues, by_scope: summary.by_scope };
  if (JSON.stringify(snapshot) === JSON.stringify(prior)) return summarize(state, log);
  snapshot.captured_at = new Date().toISOString();
  const data = JSON.stringify(snapshot, null, 2) + '\n';
  if (Buffer.byteLength(data) > 2 * 1024 * 1024) return summarize(state, log, null, ['snapshot-too-large']);
  files.mkdir(task, directory);
  const number = files.list(task, directory).filter(n => !isTransientAuditFile(n)).length + 1;
  files.write(task, directory + '/' + String(number).padStart(6, '0') + '-' + sha256Raw(data) + '.json', data);
  return summarize(snapshot, log);
}
