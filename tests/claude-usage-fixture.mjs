// Synthetic collector rows shaped like audit-sync requestRow. The client expectations
// below specify membership explicitly, independently of SQL classification.
import assert from 'node:assert/strict';
import { requestSourceKey } from '../tools/workflow/audit-hash.mjs';

const opus = 'claude-opus-4-6', sonnet = 'claude-sonnet-4-6';
const counters = ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'duration_ms'];

export function dispatch(dispatch_id, worker_id, role, runtime_id, mode = 'new') {
  return { type: 'dispatch', dispatch_id, worker_id, mode, role: 'kordrun:' + role, runtime_id };
}

export const events = [
  dispatch('D001', 'W-plan', 'planner', null),
  { type: 'result', dispatch_id: 'D001', runtime_id: 'private-plan', status: 'completed' },
  dispatch('D002', 'W-code', 'implementer', 'private-code'),
  { type: 'result', dispatch_id: 'D002', runtime_id: 'private-code', status: 'completed' },
  dispatch('D003', 'W-code', 'implementer', 'private-code', 'resume'),
  { type: 'result', dispatch_id: 'D003', runtime_id: 'private-code', status: 'completed' },
];

export function requestRow(id, { session_id = 'private-session', query_source = 'sdk', agent_id = null,
  observed_model = null, observed_effort = null, counts = [0, 0, 0, 0, 0] } = {}) {
  const [input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms] = counts;
  const fields = { session_id, agent_type: null, observed_model, observed_effort, input_tokens, output_tokens,
    cache_read_tokens, duration_ms, configured_model: null, configured_effort: null, requested_model: null, requested_effort: null };
  const raw = { ...fields, kind: 'api_request', request_id: 'private-request-' + id, agent_id, query_source,
    parent_agent_id: null, cache_creation_tokens: cache_write_tokens, timestamp: '2026-01-01T00:00:02Z' };
  return { ...fields, dispatch_key: null, cache_write_tokens, raw, event_time: raw.timestamp, recorded_at: null,
    source_key: requestSourceKey(raw) };
}

export function usageRequests() {
  const high = { observed_model: opus, observed_effort: 'high' };
  const low = { observed_model: sonnet, observed_effort: 'low' };
  return [
    requestRow(1, { ...high, query_source: 'repl_main_thread:main', counts: [10, 6, 3, 1, 2000] }),
    requestRow(2, { ...low, agent_id: 'private-plan', counts: [20, 12, 5, 3, 4000] }),
    requestRow(3, { ...high, agent_id: 'private-code', counts: [6, 3, 4, 2, 1500] }),
    requestRow(4, { ...low, agent_id: 'private-unmatched', counts: [5, 3, 2, 0, 1000] }),
    requestRow(5, { ...high, query_source: 'compact', counts: [3, 1, 1, 0, 500] }),
    requestRow(6, { query_source: 'background', counts: [5, 2, 1, 2, 1000] }),
  ];
}

const groups = {
  by_scope: { coordinator: [0], worker: [1, 2, 3], compaction: [4], unattributed: [5] },
  by_role: { coordinator: [0], 'kordrun:planner': [1], 'kordrun:implementer': [2], unknown_worker: [3],
    compaction: [4], unattributed: [5] },
  by_model: { [opus]: [0, 2, 4], [sonnet]: [1, 3], unknown: [5] },
  by_effort: { high: [0, 2, 4], low: [1, 3], unknown: [5] },
};

export function expectedActivity() {
  const rows = usageRequests();
  function sums(indexes) {
    const totals = { total: String(indexes.length) };
    for (const key of counters) {
      totals[key] = String(indexes.reduce((sum, i) => sum + rows[i][key], 0));
      totals[key + '_unknown'] = '0';
    }
    return totals;
  }
  const claude_usage = {};
  for (const [dimension, labels] of Object.entries(groups)) {
    claude_usage[dimension] = Object.entries(labels).map(([label, indexes]) => {
      const fields = sums(indexes);
      const tokens = counters.slice(0, 4).reduce((sum, key) => sum + Number(fields[key]), 0);
      return { label, ...fields, total_tokens: String(tokens), share_percent: tokens };
    });
  }
  return { requests: sums([0, 1, 2, 3, 4, 5]), claude_usage };
}

export function assertUsage(value, surface = 'report') {
  const api = surface === 'api';
  const totals = api ? value.requests : value;
  const breakdown = api ? value.claude_usage : value.breakdown;
  const expected = expectedActivity();
  for (const [key, count] of Object.entries(expected.requests)) {
    const field = !api && key === 'total' ? 'requests' : key;
    assert.equal(totals[field], Number(count), field);
  }
  if (!api) assert.equal(totals.total_tokens, 100);
  assert.deepEqual(Object.keys(breakdown).sort(), Object.keys(groups).sort());
  for (const [dimension, rows] of Object.entries(expected.claude_usage)) {
    const actual = breakdown[dimension];
    assert.equal(actual.length, rows.length, dimension);
    for (const row of rows) {
      const match = actual.find(r => r.label === row.label);
      assert.ok(match, dimension + ' ' + row.label);
      if (api) assert.deepEqual(match, row);
      else {
        for (const [key, count] of Object.entries(row)) {
          if (key !== 'label') assert.equal(match[key === 'total' ? 'requests' : key], Number(count), row.label + ' ' + key);
        }
      }
    }
    assert.equal(actual.reduce((sum, row) => sum + Number(row.total_tokens), 0), 100);
    assert.equal(actual.reduce((sum, row) => sum + row.share_percent, 0), 100);
  }
  assert.deepEqual(Object.fromEntries(breakdown.by_scope.map(row => [row.label, row.share_percent])),
    { coordinator: 20, worker: 65, compaction: 5, unattributed: 10 });
  assert.doesNotMatch(JSON.stringify(breakdown), /private-|agent_id|session_id|runtime_id|raw/);
}
