// Only projections leave the process. Do not retain native turn IDs, aliases,
// baselines, paths or source documents in a cached or downloadable report.
import { sha256Raw } from '../workflow/audit-hash.mjs';

const count = n => Number.isSafeInteger(n) && n >= 0;
const decimal = n => typeof n === 'string' && /^\d{1,16}$/.test(n) && count(Number(n)) ? Number(n) : count(n) ? n : null;
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const scope = value => value === null || (typeof value === 'string' && /^F[0-9]{3,6}$/.test(value));
const counters = ['total_tokens', 'input_tokens', 'output_tokens', 'cached_input_tokens', 'reasoning_output_tokens', 'cache_write_input_tokens'];

export function timestamp(value) {
  return typeof value === 'string' && /^\d{4}-\d\d-\d\dT/.test(value) && Number.isFinite(Date.parse(value))
    ? new Date(value).toISOString() : null;
}

export function identifier(value) {
  return typeof value === 'string' && /^[\w][\w.:+-]{0,199}$/.test(value) &&
    !/kordrun-a[kr]1\.|\b(?:gh[pousr]_|github_pat_|sk-)[\w-]{12,}/i.test(value) ? value : null;
}

function sum(values) {
  const known = values.filter(count);
  const result = known.reduce((a, b) => a + b, 0);
  return known.length && count(result) ? result : null;
}

// The four Claude counters are additive. Keep measured subtotals separate
// from complete totals and their percentages. Duration can be partial alone.
const tokenFields = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens'];
const measurements = [...tokenFields, 'duration_ms'];
const labels = {
  by_scope: /^(coordinator|worker|compaction|unattributed)$/,
  by_role: /^(coordinator|compaction|unattributed|unknown_worker|kordrun:(planner|plan-critic|implementer|test-writer|code-reviewer|docs-updater|bug-investigator))$/,
  by_model: /^(unknown|other|opus|sonnet|haiku|fable|claude-([0-9]{1,2}([.-][0-9]{1,2})?-)?(opus|sonnet|haiku|fable)([.-][0-9]{1,2}){0,2}(-[0-9]{8})?)$/,
  by_effort: /^(unknown|low|medium|high|xhigh|max)$/,
};

function measured(row) {
  const requests = decimal(row?.total);
  if (!requests) return null;
  const result = { requests };
  for (const key of measurements) {
    const value = decimal(row[key]), missing = decimal(row[key + '_unknown']);
    if (missing === null || missing > requests ||
        (missing === requests ? row[key] !== null : value === null)) return null;
    result[key] = value;
    result[key + '_unknown'] = missing;
  }
  result.known_tokens = sum(tokenFields.map(key => result[key]));
  result.total_tokens = tokenFields.every(key => result[key + '_unknown'] === 0) ? result.known_tokens : null;
  return result;
}

// Never forward an untrusted label or arbitrary response fields into downloads.
// Each dimension must describe exactly the same population as the task totals.
function breakdown(data, totals) {
  const groups = {};
  for (const [dimension, allowed] of Object.entries(labels)) {
    const rows = data[dimension];
    if (!Array.isArray(rows) || !rows.length || rows.length > 66) return null;
    const seen = new Set(), projected = [];
    for (const row of rows) {
      const label = row?.label;
      const stats = measured(row);
      if (!stats || typeof label !== 'string' || !allowed.test(label) || seen.has(label)) return null;
      seen.add(label);
      const share_percent = totals.total_tokens && stats.total_tokens !== null
        ? 100 * stats.total_tokens / totals.total_tokens : null;
      projected.push({ label, ...stats, share_percent });
    }
    const matches = key => sum(projected.map(row => row[key])) === totals[key];
    if (!matches('requests') || measurements.some(key => !matches(key) || !matches(key + '_unknown'))) return null;
    groups[dimension] = projected;
  }
  // A role is a subdivision of worker requests. Non-worker buckets must
  // carry through unchanged or the displayed role coverage would be false.
  for (const label of ['coordinator', 'compaction', 'unattributed']) {
    const scope = groups.by_scope.find(row => row.label === label);
    const role = groups.by_role.find(row => row.label === label);
    if (scope?.requests !== role?.requests || scope && measurements.some(key =>
      scope[key] !== role[key] || scope[key + '_unknown'] !== role[key + '_unknown'])) return null;
  }
  return groups;
}

export function claudeUsage(activity, details) {
  const totals = details && measured(activity);
  const groups = totals && breakdown(details, totals);
  if (groups) {
    const status = totals.total_tokens === null || totals.duration_ms_unknown ? 'partial' : 'observed';
    return { status, ...totals, breakdown: groups };
  }
  // Older servers and invalid breakdowns still provide independent totals.
  const requests = decimal(activity?.total);
  if (!requests) return null;
  const observed = key => decimal(activity[key + '_unknown']) === 0 && decimal(activity[key]) !== null;
  const total_tokens = tokenFields.every(observed) ? sum(tokenFields.map(key => decimal(activity[key]))) : null;
  return {
    status: total_tokens === null || !observed('duration_ms') ? 'partial' : 'observed',
    requests, total_tokens,
    ...Object.fromEntries(measurements.map(key => [key, decimal(activity[key])])),
  };
}

// Snapshot N replaces N-1. Usage is already the delta from the turn baseline.
// Neither the instance totals nor cached/reasoning subsets are extra tokens.
export function codexUsage(text, ref, project, task) {
  const identity = sha256Raw(JSON.stringify([project, 'docs/tasks/' + task.task_id, task.audit_id]));
  if (sha256Raw(text) !== ref.sha256 || !ref.path.endsWith('-' + ref.sha256 + '.json')) return null;
  const snapshot = JSON.parse(text);
  const { rows, pins, dispatches, status, captured_at, limitations } = snapshot;
  if (snapshot.identity !== identity || snapshot.source !== 'codex_vscode/0.179.0-alpha.5.1' ||
      !timestamp(captured_at) || !['observed', 'partial', 'unavailable'].includes(status) ||
      !Array.isArray(rows) || !Array.isArray(pins) || !Array.isArray(dispatches) || !Array.isArray(limitations) ||
      new Set(rows.map(row => row.turn)).size !== rows.length) return null;
  const roots = new Map();
  for (const pin of pins) {
    if (!digest(pin?.root) || !digest(pin.session) || !scope(pin.scope) || roots.has(pin.root)) return null;
    roots.set(pin.root, pin.scope);
  }
  const issues = new Set(limitations.map(issue => identifier(issue) ?? 'unknown-issue'));
  if (!rows.length && status !== 'unavailable') return null;
  const groups = new Map(), cutoffs = [];
  for (const row of rows) {
    const u = row.usage;
    if (!digest(row.turn) || !digest(row.root) || !scope(row.scope) || roots.get(row.root) !== row.scope ||
        !u || typeof u !== 'object' || Array.isArray(u) ||
        counters.some(key => u[key] != null && !count(u[key]))) return null;
    if (counters.some(key => !count(u[key]))) issues.add('incomplete-counters');
    if (count(u.input_tokens) && count(u.output_tokens) && count(u.total_tokens) &&
        u.input_tokens + u.output_tokens !== u.total_tokens) issues.add('provider-total-discrepancy');
    if ((count(u.input_tokens) && u.cached_input_tokens > u.input_tokens) ||
        (count(u.output_tokens) && u.reasoning_output_tokens > u.output_tokens)) issues.add('inconsistent-subset');
    if (row.status === 'active') issues.add('missing-final');
    if (timestamp(row.cutoff)) cutoffs.push(timestamp(row.cutoff));
    else issues.add('missing-cutoff');
    const role = identifier(row.role) ?? 'unattributed';
    const model = identifier(row.thread_model), effort = identifier(row.thread_effort);
    const key = JSON.stringify([role, model, effort]);
    if (!groups.has(key)) groups.set(key, { role, model, effort, values: [] });
    groups.get(key).values.push(u.total_tokens);
  }
  const totals = Object.fromEntries(counters.map(key => [key, sum(rows.map(row => row.usage[key]))]));
  if (counters.some(key => totals[key] !== snapshot.totals?.[key])) return null;
  const roles = [...groups.values()].map(({ values, ...settings }) => ({ ...settings, total_tokens: sum(values) }));
  const coordinator = sum(roles.filter(r => r.role === 'coordinator').map(r => r.total_tokens));
  const requested = dispatches.map(d => ({
    role: identifier(d.role), model: identifier(d.requested?.model), effort: identifier(d.requested?.reasoning_effort),
  }));
  cutoffs.sort();
  return {
    ...totals, roles, requested, ref, captured_at: timestamp(captured_at),
    cutoff_start: cutoffs[0] ?? null, cutoff: cutoffs.at(-1) ?? null,
    coordinator_share: totals.total_tokens && coordinator !== null ? coordinator / totals.total_tokens : null,
    status: status === 'observed' && issues.size ? 'partial' : status, issues: [...issues],
  };
}
