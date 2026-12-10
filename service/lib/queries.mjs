// Retrieval for one project: task lookup, resume index, records, documents (metadata and raw bytes), report and a
// deterministic NDJSON export. Every query is filtered by the credential's project; other projects' tasks are 404.
import { createHash } from 'node:crypto';
import { HttpError } from './errors.mjs';
import { quoteIdent, transaction } from './db.mjs';
import { taskView } from './ingest.mjs';
import { TOKEN_FIELDS, UUID } from './validate.mjs';

const notFound = () => new HttpError(404, 'not-found', 'No such task or document.');

async function taskFor(client, q, projectId, auditId) {
  if (typeof auditId !== 'string' || !UUID.test(auditId)) throw notFound();
  const row = (await client.query(`SELECT id, slug, workflow, branch, tasks_root, created_at FROM ${q}.tasks WHERE id = $1 AND project_id = $2`,
    [auditId, projectId])).rows[0];
  if (!row) throw notFound();
  return row;
}

// The opening time is the follow-up row's event time, or the first follow-up start/continue record when the row was
// created from a document before its record arrived.
const followUpsSql = q => `SELECT f.key, COALESCE(f.opened_at, (SELECT min(r.recorded_at) FROM ${q}.records r
    WHERE r.task_id = f.task_id AND r.event->>'type' = 'follow-up' AND r.event->>'follow_up_id' = f.key AND r.event->>'action' IN ('start', 'continue'))) AS opened_at
  FROM ${q}.follow_ups f WHERE f.task_id = $1 ORDER BY f.key COLLATE "C"`;

const read = (pool, fn) => transaction(pool, fn, { readOnly: true });

export async function listTasks(pool, schema, { projectId, slug = null }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const rows = (await client.query(`SELECT id, slug, workflow, branch, tasks_root, created_at FROM ${q}.tasks
        WHERE project_id = $1 AND ($2::text IS NULL OR slug = $2) ORDER BY slug COLLATE "C", created_at, id LIMIT 1000`, [projectId, slug])).rows;
    return { tasks: rows.map(taskView) };
  });
}

export async function resumeIndex(pool, schema, { projectId, auditId }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const followUps = (await client.query(followUpsSql(q), [task.id])).rows;
    const documents = (await client.query(`SELECT d.path, d.kind, r.revision AS latest_revision, r.sha256_raw AS sha256, r.sha256_utf8_lf, r.size
        FROM ${q}.documents d JOIN LATERAL (SELECT revision, sha256_raw, sha256_utf8_lf, size FROM ${q}.document_revisions
          WHERE document_id = d.id ORDER BY revision DESC LIMIT 1) r ON true
        WHERE d.task_id = $1 ORDER BY d.path COLLATE "C"`, [task.id])).rows;
    const counts = (await client.query(`SELECT count(*) AS record_count, COALESCE(max(sequence), 0) AS max_sequence FROM ${q}.records WHERE task_id = $1`, [task.id])).rows[0];
    return { task: taskView(task), follow_ups: followUps, documents, record_count: counts.record_count, max_sequence: counts.max_sequence };
  });
}

export async function taskRecords(pool, schema, { projectId, auditId, after, limit }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const rows = (await client.query(`SELECT r.sequence, r.event_type, r.event, r.recorded_at, r.event_time, r.evidence,
          d.path AS evidence_path, e.revision AS evidence_revision
        FROM ${q}.records r LEFT JOIN ${q}.document_revisions e ON e.id = r.evidence_revision_id LEFT JOIN ${q}.documents d ON d.id = e.document_id
        WHERE r.task_id = $1 AND r.sequence > $2 ORDER BY r.sequence LIMIT $3`, [task.id, after, limit])).rows;
    return { records: rows.map(row => ({ sequence: row.sequence, event_type: row.event_type, event: row.event, recorded_at: row.recorded_at,
      event_time: row.event_time, evidence: row.evidence ? { path: row.evidence_path, revision: row.evidence_revision, sha256: row.evidence.sha256 } : null })),
    next_after: rows.length === limit ? rows.at(-1).sequence : null };
  });
}

/**
 * GET …/tasks/{audit_id}/request-keys: the task's stored request source keys in byte order, paged by key.
 * Returns {source_keys, next_after} (next_after is the last key when the page is full, otherwise null).
 */
export async function taskRequestKeys(pool, schema, { projectId, auditId, after = null, limit }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const rows = (await client.query(`SELECT source_key FROM ${q}.requests WHERE task_id = $1 AND project_id = $2
        AND ($3::text IS NULL OR source_key COLLATE "C" > $3::text COLLATE "C") ORDER BY source_key COLLATE "C" LIMIT $4`,
    [task.id, projectId, after, limit])).rows;
    const keys = rows.map(row => row.source_key);
    return { source_keys: keys, next_after: keys.length === limit ? keys.at(-1) : null };
  });
}

export async function taskDocuments(pool, schema, { projectId, auditId }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const rows = (await client.query(`SELECT d.path, d.kind, f.key AS follow_up, r.revision, r.size, r.sha256_raw, r.sha256_utf8_lf, r.captured_at,
          r.ingested_at, c.revision AS correction_of, r.reason
        FROM ${q}.documents d JOIN ${q}.document_revisions r ON r.document_id = d.id LEFT JOIN ${q}.follow_ups f ON f.id = d.follow_up_id
          LEFT JOIN ${q}.document_revisions c ON c.id = r.correction_of
        WHERE d.task_id = $1 ORDER BY d.path COLLATE "C", r.revision`, [task.id])).rows;
    const documents = [];
    for (const row of rows) {
      if (documents.at(-1)?.path !== row.path) documents.push({ path: row.path, kind: row.kind, follow_up: row.follow_up, revisions: [] });
      documents.at(-1).revisions.push({ revision: row.revision, size: row.size, sha256: row.sha256_raw, sha256_utf8_lf: row.sha256_utf8_lf,
        captured_at: row.captured_at, ingested_at: row.ingested_at, correction_of: row.correction_of, reason: row.reason });
    }
    return { documents };
  });
}

/** Raw bytes of one revision (latest when revision is null): {content, sha256, sha256_utf8_lf, revision}. */
export async function documentContent(pool, schema, { projectId, auditId, path, revision = null }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const row = (await client.query(`SELECT r.content, r.sha256_raw, r.sha256_utf8_lf, r.revision FROM ${q}.documents d
        JOIN ${q}.document_revisions r ON r.document_id = d.id
        WHERE d.task_id = $1 AND d.path = $2 AND ($3::int IS NULL OR r.revision = $3) ORDER BY r.revision DESC LIMIT 1`, [task.id, path, revision])).rows[0];
    if (!row) throw notFound();
    return { content: row.content, sha256: row.sha256_raw, sha256_utf8_lf: row.sha256_utf8_lf, revision: row.revision };
  });
}

const span = row => ({ first: row?.first ?? null, last: row?.last ?? null });

export async function taskReport(pool, schema, { projectId, auditId }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const id = [task.id];
    const kinds = (await client.query(`SELECT d.kind, count(DISTINCT d.id) AS documents, count(r.id) AS revisions FROM ${q}.documents d
        JOIN ${q}.document_revisions r ON r.document_id = d.id WHERE d.task_id = $1 GROUP BY d.kind ORDER BY d.kind COLLATE "C"`, id)).rows;
    const types = (await client.query(`SELECT event_type, count(*) AS count FROM ${q}.records WHERE task_id = $1 GROUP BY event_type ORDER BY event_type COLLATE "C"`, id)).rows;
    const dispatches = (await client.query(`SELECT x.dispatch_key, w.worker_key, w.role AS worker_role, w.agent, x.mode, x.role, x.runtime_id, f.key AS follow_up,
          x.configured_model, x.configured_effort, x.requested_model, x.requested_effort, x.observed_model, x.observed_effort, r.sequence
        FROM ${q}.dispatches x JOIN ${q}.workers w ON w.id = x.worker_id JOIN ${q}.records r ON r.id = x.record_id
          LEFT JOIN ${q}.follow_ups f ON f.id = x.follow_up_id
        WHERE x.task_id = $1 ORDER BY r.sequence`, id)).rows;
    const sums = TOKEN_FIELDS.map(field => `COALESCE(sum(${field}), 0) AS ${field}_sum, count(${field}) AS ${field}_known, count(*) - count(${field}) AS ${field}_unknown`).join(', ');
    const requestRow = (await client.query(`SELECT count(*) AS count, ${sums} FROM ${q}.requests WHERE task_id = $1`, id)).rows[0];
    const followUps = (await client.query(followUpsSql(q), id)).rows;
    const batches = (await client.query(`SELECT count(*) AS count FROM ${q}.ingestion_batches WHERE task_id = $1`, id)).rows[0].count;
    const eventSpan = (await client.query(`SELECT min(t) AS first, max(t) AS last FROM (
        SELECT event_time AS t FROM ${q}.records WHERE task_id = $1 UNION ALL SELECT event_time FROM ${q}.requests WHERE task_id = $1
        UNION ALL SELECT created_at FROM ${q}.tasks WHERE id = $1) s`, id)).rows[0];
    const recordedSpan = (await client.query(`SELECT min(t) AS first, max(t) AS last FROM (
        SELECT recorded_at AS t FROM ${q}.records WHERE task_id = $1 UNION ALL SELECT recorded_at FROM ${q}.requests WHERE task_id = $1) s`, id)).rows[0];
    const ingestedSpan = (await client.query(`SELECT min(received_at) AS first, max(received_at) AS last FROM ${q}.ingestion_batches WHERE task_id = $1`, id)).rows[0];
    return {
      task: taskView(task),
      documents_by_kind: kinds,
      records_by_type: types,
      dispatches: dispatches.map(row => ({ dispatch_key: row.dispatch_key, sequence: row.sequence, worker_key: row.worker_key, worker_role: row.worker_role,
        agent: row.agent, mode: row.mode, role: row.role, runtime_id: row.runtime_id, follow_up: row.follow_up,
        configured: { model: row.configured_model, effort: row.configured_effort },
        requested: { model: row.requested_model, effort: row.requested_effort },
        observed: { model: row.observed_model, effort: row.observed_effort } })),
      requests: { count: requestRow.count, fields: Object.fromEntries(TOKEN_FIELDS.map(field => [field,
        { sum_known: requestRow[field + '_sum'], known: requestRow[field + '_known'], unknown: requestRow[field + '_unknown'] }])) },
      follow_ups: followUps,
      batch_count: batches,
      times: { event: span(eventSpan), recorded: span(recordedSpan), ingested: span(ingestedSpan) },
    };
  });
}

const REQUEST_EXPORT_FIELDS = ['source_key', 'session_key', 'dispatch_key', 'event_time', 'recorded_at', 'agent_type', 'configured_model', 'configured_effort',
  'requested_model', 'requested_effort', 'observed_model', 'observed_effort', ...TOKEN_FIELDS, 'raw'];

/**
 * Deterministic NDJSON: header; revisions by path (byte order) and revision with base64 content and both hashes;
 * records by sequence; requests by source_key; trailer with counts and the sha256 of the preceding lines.
 * Contains no ingestion times, batch IDs, credentials or machine-local values.
 */
export async function taskExport(pool, schema, { projectId, projectKey, auditId }) {
  const q = quoteIdent(schema);
  return read(pool, async client => {
    const task = await taskFor(client, q, projectId, auditId);
    const id = [task.id];
    const lines = [JSON.stringify({ t: 'header', kind: 'kordrun-audit-export', schema_version: 1, project: projectKey, ...taskView(task) })];
    const revisions = (await client.query(`SELECT d.path, d.kind, r.revision, r.size, r.sha256_raw, r.sha256_utf8_lf, r.captured_at, r.content
        FROM ${q}.documents d JOIN ${q}.document_revisions r ON r.document_id = d.id WHERE d.task_id = $1 ORDER BY d.path COLLATE "C", r.revision`, id)).rows;
    for (const row of revisions) {
      lines.push(JSON.stringify({ t: 'revision', path: row.path, kind: row.kind, revision: row.revision, size: row.size, sha256: row.sha256_raw,
        sha256_utf8_lf: row.sha256_utf8_lf, captured_at: row.captured_at, content_base64: row.content.toString('base64') }));
    }
    const records = (await client.query(`SELECT sequence, event_type, event, recorded_at, event_time, evidence FROM ${q}.records WHERE task_id = $1 ORDER BY sequence`, id)).rows;
    for (const row of records) {
      lines.push(JSON.stringify({ t: 'record', sequence: row.sequence, event_type: row.event_type, recorded_at: row.recorded_at, event_time: row.event_time,
        evidence: row.evidence, event: row.event }));
    }
    const requests = (await client.query(`SELECT q.*, s.session_key FROM ${q}.requests q LEFT JOIN ${q}.sessions s ON s.id = q.session_id
        WHERE q.task_id = $1 ORDER BY q.source_key COLLATE "C"`, id)).rows;
    for (const row of requests) lines.push(JSON.stringify({ t: 'request', ...Object.fromEntries(REQUEST_EXPORT_FIELDS.map(field => [field, row[field] ?? null])) }));
    const body = lines.map(line => line + '\n').join('');
    const trailer = JSON.stringify({ t: 'trailer', counts: { revisions: revisions.length, records: records.length, requests: requests.length },
      sha256: createHash('sha256').update(body, 'utf8').digest('hex') });
    return body + trailer + '\n';
  });
}
