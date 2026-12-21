// Synthetic review responses. Use the same records, revision pages and activity
// aggregates with an injected reviewer and with the real loopback HTTP client.
import { createHash } from 'node:crypto';

export const project = 'example', repo = 'example/tools';
export const at = seconds => new Date(Date.UTC(2026, 0, 1, 0, 0, seconds)).toISOString();
const hash = text => createHash('sha256').update(text).digest('hex');
export const marker = '<script>alert("private evidence")</script>';

export function audit(n = 1) {
  const slug = 'build-' + n;
  const audit_id = 'aaaaaaaa-abcd-4123-a567-' + String(n).padStart(12, '0');
  const task_id = '2026-01-01-' + slug;
  const records = [], documents = [];
  function record(event_type, event, second, ref) {
    records.push({ event_type, event, sequence: records.length + 1, recorded_at: at(second),
      evidence_path: ref?.path ?? null, evidence_revision: ref?.revision ?? null, evidence_sha256: ref?.sha256 ?? null });
  }
  function document(path, text, revision = 1) {
    const ref = { path, revision, sha256: hash(text), ingested_at: at(90), size: Buffer.byteLength(text) };
    documents.push({ ref, text });
    return ref;
  }
  function status() {
    const latest = type => records.findLast(r => r.event_type === type) ?? null;
    const max_sequence = records.at(-1)?.sequence ?? 0;
    return { audit_id, task_id, slug, workflow: 'feature', created_at: at(0),
      last_ingested_at: at(100 + records.length + documents.length), record_count: records.length, max_sequence,
      missing_record_count: max_sequence - records.length, checkpoint: latest('checkpoint'),
      delivery: latest('delivery'), outcome: latest('outcome') };
  }
  return { audit_id, task_id, records, documents, record, document, status, requests: { total: '0' } };
}

export function review(tasks) {
  const state = { calls: [], project };
  state.call = async (op, args) => {
    state.calls.push({ op, ...args });
    const { id, limit = 12, after = 0 } = args;
    const meta = { ok: true, source: 'server', as_of: at(200), project: state.project, unsynced_work: 'unknown' };
    const page = list => ({ ...meta, items: list.slice(after, after + limit),
      next_after: list.length > after + limit ? after + limit : null });
    const missing = { ok: false, error: 'not-found', source: 'unavailable' };
    if (state.error) return { ...missing, error: state.error };
    if (op === 'find') {
      const rows = tasks.map(t => t.status()).filter(t => args.repo === repo &&
        (!args.task || t.task_id === args.task) &&
        (!args.pr || t.delivery?.event.pr_url === 'https://github.com/' + repo + '/pull/' + args.pr));
      return page(rows.map(({ audit_id, task_id, slug, created_at, delivery }) =>
        ({ audit_id, task_id, slug, created_at, delivery })));
    }
    const item = tasks.find(t => t.audit_id === id);
    if (!item) return missing;
    meta.task = item.status();
    if (op === 'sync') return meta;
    if (op === 'records') return page(item.records);
    if (op === 'activity') return { ...page([]), requests: item.requests,
      ...(item.claude_usage ? { claude_usage: item.claude_usage } : {}) };
    if (op === 'documents') return page(item.documents.map(d => d.ref)
      .sort((a, b) => a.path.localeCompare(b.path) || b.revision - a.revision));
    if (op === 'document') {
      const doc = item.documents.find(d => d.ref.path === args.path && d.ref.revision === args.revision);
      if (!doc) return missing;
      const end = after + 12000;
      return { ...meta, ...doc.ref, text: doc.text.slice(after, end), next_after: end < doc.text.length ? end : null };
    }
    throw new Error('Unexpected operation ' + op);
  };
  return state;
}

export function verification(item, number, failed, duration_ms, revision = 1) {
  const command = { command_id: 'check', sequence: 1, duration_ms, finished_at: at(20 + number),
    exit_status: failed ? 1 : 0, timed_out: false, stdout: { tail: marker }, stderr: {} };
  const data = { schema_version: 3, execution: { runner: 'kordrun-verify-run', commands: [command] },
    results: [{ command_id: 'check', outcome: failed ? 'failed' : 'passed', summary: marker }] };
  return item.document('evidence/' + String(number).padStart(3, '0') + '-verification.json', JSON.stringify(data), revision);
}

// Each snapshot includes all observations. The active root and its reconciliation
// have the same native turn, with a different token delta on the final sample.
export function snapshot(item, number, { active = false, change } = {}) {
  const root = hash('root'), session = hash('session');
  const turn = (role, n, pending) => {
    const worker = role !== 'coordinator', instance = hash(role);
    const usage = { total_tokens: 10 * n, input_tokens: 8 * n, output_tokens: 2 * n,
      cached_input_tokens: 4 * n, reasoning_output_tokens: n, cache_write_input_tokens: 0 };
    return { scope: null, role, root, turn: worker ? hash('worker') : root, instance, aliases: [instance],
      parent: worker ? hash('coordinator') : null, attribution: worker ? 'dispatch' : 'coordinator',
      worker_id: worker ? 'W1' : null, dispatch_id: worker ? 'D001' : null, repair_round: null,
      thread_model: 'gpt-5', thread_effort: worker ? 'medium' : 'high',
      started_at: at(worker ? 2 : 1), cutoff: at(n), ended_at: pending ? null : at(n + 1),
      status: pending ? 'active' : 'complete', issues: pending ? ['missing-final'] : [], samples: n,
      usage, total: usage, baseline: Object.fromEntries(Object.keys(usage).map(key => [key, 0])) };
  };
  const rows = [turn('coordinator', active ? 5 : 6, active), turn('implementer', 4, false)];
  const totals = Object.fromEntries(Object.keys(rows[0].usage).map(k => [k, rows[0].usage[k] + rows[1].usage[k]]));
  const data = { source: 'codex_vscode/0.179.0-alpha.5.1', captured_at: at(10 + number),
    identity: hash(JSON.stringify([project, 'docs/tasks/' + item.task_id, item.audit_id])),
    status: active ? 'partial' : 'observed', limitations: rows[0].issues, rows, totals,
    pins: [{ session, root, scope: null }], paths: [], source_issues: [], issues: [],
    dispatches: [{ role: 'implementer', worker_id: 'W1', dispatch_id: 'D001', matched: true,
      requested: { model: 'gpt-5', reasoning_effort: 'high' } }] };
  change?.(data);
  const text = JSON.stringify(data, null, 2) + '\n';
  return item.document('evidence/codex-usage/' + String(number).padStart(6, '0') + '-' + hash(text) + '.json', text);
}
