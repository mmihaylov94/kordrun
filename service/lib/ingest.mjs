// Batch ingestion and task registration: one transaction per call, all-or-nothing, under advisory locks on
// (project, idempotency key) and on the task. Replays return the stored result; evidence rows are append-only.
import { randomUUID } from 'node:crypto';
import { HttpError } from './errors.mjs';
import { advisoryXactLock, quoteIdent, transaction } from './db.mjs';
import { requestIdentity, requestSourceKey } from '../../tools/workflow/audit-hash.mjs';

/**
 * Request identity check: a request whose raw event carries a text request_id or client_request_id must use
 * source_key = requestSourceKey(raw), so the same Claude request uploaded twice maps to one row. Requests without
 * either identifier are distinct observations and keep the client's key. Throws 422 request-key-mismatch.
 */
export function checkRequestKeys(requests) {
  requests.forEach((request, index) => {
    if (request.raw && requestIdentity(request.raw) !== null && request.source_key !== requestSourceKey(request.raw)) {
      throw new HttpError(422, 'request-key-mismatch', 'A request source_key does not match its request identity.', { index });
    }
  });
}

const json = value => (value === null || value === undefined ? null : JSON.stringify(value));
const sameTime = (a, b) => (a === null || a === undefined ? null : Date.parse(a)) === (b === null || b === undefined ? null : Date.parse(b));

/** Task row for (project, audit_id): 404 when it belongs to another project; null when absent. */
async function findTask(client, q, projectId, auditId) {
  const row = (await client.query(`SELECT id, project_id, slug, workflow, branch, tasks_root, created_at FROM ${q}.tasks WHERE id = $1`, [auditId])).rows[0];
  if (!row) return null;
  if (row.project_id !== projectId) throw new HttpError(404, 'not-found', 'No such task.');
  return row;
}

const identical = (row, task) => row.slug === task.slug && row.workflow === task.workflow && (row.branch ?? null) === task.branch &&
  row.tasks_root === task.tasks_root && sameTime(row.created_at, task.created_at);

async function ensureMachine(client, q, machineId) {
  if (machineId) await client.query(`INSERT INTO ${q}.machines (id) VALUES ($1) ON CONFLICT (id) DO NOTHING`, [machineId]);
}

/**
 * Find or create the task inside a transaction that holds the audit-ID lock. Returns {row, created}. Slugs may repeat
 * across tasks; 409 audit-id-conflict when the audit ID exists with a different slug or workflow.
 */
async function ensureTask(client, q, { projectId, task, machineId, batchId = null, taskJson = null, strict }) {
  const existing = await findTask(client, q, projectId, task.audit_id);
  if (existing) {
    if (strict ? !identical(existing, task) : existing.slug !== task.slug || existing.workflow !== task.workflow) {
      throw new HttpError(409, 'audit-id-conflict', 'The audit ID is registered with different task details.');
    }
    return { row: existing, created: false };
  }
  await ensureMachine(client, q, machineId);
  const row = (await client.query(`INSERT INTO ${q}.tasks (id, project_id, slug, workflow, branch, tasks_root, created_at, origin_machine_id, task_json, batch_id)
      VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id, project_id, slug, workflow, branch, tasks_root, created_at`,
  [task.audit_id, projectId, task.slug, task.workflow, task.branch, task.tasks_root, task.created_at, machineId, json(taskJson), batchId])).rows[0];
  return { row, created: true };
}

export const taskView = row => ({ audit_id: row.id, slug: row.slug, workflow: row.workflow, branch: row.branch ?? null,
  tasks_root: row.tasks_root, created_at: row.created_at ?? null });

/** POST /v1/projects/{p}/tasks: 201 created, 200 identical, 409 audit-id-conflict, 404 another project's ID. */
export async function registerTask(pool, schema, { projectId, task, machineId }) {
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await advisoryXactLock(client, 'kordrun-task:' + task.audit_id);
    const { row, created } = await ensureTask(client, q, { projectId, task, machineId, strict: true });
    return { status: created ? 201 : 200, body: { status: created ? 'created' : 'existing', task: taskView(row) } };
  });
}

function taskJsonFrom(documents) {
  const document = documents.find(item => item.path === 'task.json');
  if (!document || document.sha256_utf8_lf === null) return null;
  try {
    const value = JSON.parse(document.content.toString('utf8'));
    return value && typeof value === 'object' && !Array.isArray(value) ? value : null;
  } catch { return null; }
}

async function ensureFollowUp(client, q, cache, { taskId, key, openedAt = null, batchId }) {
  if (!key) return null;
  if (cache.has(key)) return cache.get(key);
  await client.query(`INSERT INTO ${q}.follow_ups (task_id, key, opened_at, batch_id) VALUES ($1, $2, $3, $4) ON CONFLICT (task_id, key) DO NOTHING`,
    [taskId, key, openedAt, batchId]);
  const id = (await client.query(`SELECT id FROM ${q}.follow_ups WHERE task_id = $1 AND key = $2`, [taskId, key])).rows[0].id;
  cache.set(key, id);
  return id;
}

const profilePair = value => (value && typeof value === 'object' ? { model: value.model ?? null, effort: value.effort ?? null } : { model: null, effort: null });
const promptFollowUp = path => /^follow-ups\/(F[0-9]{3,6})\//.exec(path ?? '')?.[1] ?? null;

/** Derive workers and dispatches from a dispatch record (ON CONFLICT DO NOTHING keeps the first observation). */
async function deriveDispatch(client, q, followUps, { taskId, event, recordId, batchId }) {
  if (typeof event.dispatch_id !== 'string' || typeof event.worker_id !== 'string' || typeof event.role !== 'string') return;
  const agent = typeof event.agent === 'string' ? event.agent : (event.agent && typeof event.agent === 'object' && typeof event.agent.name === 'string' ? event.agent.name : null);
  await client.query(`INSERT INTO ${q}.workers (task_id, worker_key, role, agent, batch_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (task_id, worker_key) DO NOTHING`,
    [taskId, event.worker_id, event.role, agent, batchId]);
  const workerId = (await client.query(`SELECT id FROM ${q}.workers WHERE task_id = $1 AND worker_key = $2`, [taskId, event.worker_id])).rows[0].id;
  const evidence = event.profile_evidence && typeof event.profile_evidence === 'object' ? event.profile_evidence : null;
  const configured = profilePair(evidence?.configured);
  const requested = profilePair(evidence ? evidence.requested : event.profile);
  const followUpId = await ensureFollowUp(client, q, followUps, { taskId, key: promptFollowUp(event.prompt_path), batchId });
  await client.query(`INSERT INTO ${q}.dispatches (task_id, follow_up_id, worker_id, dispatch_key, mode, role, runtime_id,
      configured_model, configured_effort, requested_model, requested_effort, observed_model, observed_effort, record_id, batch_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, NULL, NULL, $12, $13) ON CONFLICT (task_id, dispatch_key) DO NOTHING`,
  [taskId, followUpId, workerId, event.dispatch_id, String(event.mode ?? 'new'), event.role, typeof event.runtime_id === 'string' ? event.runtime_id : null,
    configured.model, configured.effort, requested.model, requested.effort, recordId, batchId]);
}

/**
 * POST /v1/projects/{p}/batches. batch: the validateBatch result; rawSha256: sha256 of the exact body bytes.
 * Returns {status, body}.
 */
export async function ingestBatch(pool, schema, { projectId, credentialId, batch, rawSha256 }) {
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await advisoryXactLock(client, 'kordrun-batch:' + projectId + ':' + batch.idempotencyKey);
    const prior = (await client.query(`SELECT request_sha256, result FROM ${q}.ingestion_batches WHERE project_id = $1 AND idempotency_key = $2`,
      [projectId, batch.idempotencyKey])).rows[0];
    if (prior) {
      if (prior.request_sha256 !== rawSha256) throw new HttpError(409, 'idempotency-conflict', 'The idempotency key was used with a different body.');
      return { status: 200, body: { ...prior.result, status: 'replayed' } };
    }
    checkRequestKeys(batch.requests);
    await advisoryXactLock(client, 'kordrun-task:' + batch.task.audit_id);
    const batchId = randomUUID();
    await ensureMachine(client, q, batch.machineId);
    const { row: task } = await ensureTask(client, q, { projectId, task: batch.task, machineId: batch.machineId, batchId,
      taskJson: taskJsonFrom(batch.documents), strict: false });
    const taskId = task.id;
    const followUps = new Map();
    // Follow-up start records carry the opening time; create those rows first so the event time is kept.
    for (const document of batch.records) {
      const event = document.record.event;
      if (event.type === 'follow-up' && (event.action === 'start' || event.action === 'continue') && typeof event.follow_up_id === 'string') {
        await ensureFollowUp(client, q, followUps, { taskId, key: event.follow_up_id, openedAt: document.record.recorded_at, batchId });
      }
    }
    const documentResults = [];
    const revisionIds = new Map();
    for (const document of batch.documents) {
      const followUpId = await ensureFollowUp(client, q, followUps, { taskId, key: document.follow_up, batchId });
      await client.query(`INSERT INTO ${q}.documents (task_id, follow_up_id, path, kind, batch_id) VALUES ($1, $2, $3, $4, $5) ON CONFLICT (task_id, path) DO NOTHING`,
        [taskId, followUpId, document.path, document.kind, batchId]);
      const documentId = (await client.query(`SELECT id FROM ${q}.documents WHERE task_id = $1 AND path = $2`, [taskId, document.path])).rows[0].id;
      const latest = (await client.query(`SELECT id, revision, sha256_raw FROM ${q}.document_revisions WHERE document_id = $1 ORDER BY revision DESC LIMIT 1`, [documentId])).rows[0];
      let revision, revisionId, isNew;
      if (latest && latest.sha256_raw === document.sha256) {
        ({ revision, id: revisionId } = latest); isNew = false;
      } else if (latest && document.record) {
        throw new HttpError(409, 'record-immutable', 'A record sequence already holds different content.', { path: document.path });
      } else {
        revision = (latest?.revision ?? 0) + 1;
        revisionId = (await client.query(`INSERT INTO ${q}.document_revisions (document_id, revision, content, size, sha256_raw, sha256_utf8_lf, captured_at, batch_id)
            VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [documentId, revision, document.content, document.size, document.sha256, document.sha256_utf8_lf, document.captured_at, batchId])).rows[0].id;
        isNew = true;
      }
      revisionIds.set(document.path, revisionId);
      documentResults.push({ path: document.path, sha256: document.sha256, revision, revision_id: revisionId, new: isNew });
    }
    const recordResults = [];
    for (const document of batch.records) {
      const record = document.record;
      const existing = (await client.query(`SELECT id FROM ${q}.records WHERE task_id = $1 AND sequence = $2`, [taskId, record.sequence])).rows[0];
      if (existing) { recordResults.push({ sequence: record.sequence, record_id: existing.id }); continue; }
      let evidenceRevisionId = null;
      if (record.evidence) {
        const match = (await client.query(`SELECT r.id FROM ${q}.document_revisions r JOIN ${q}.documents d ON d.id = r.document_id
            WHERE d.task_id = $1 AND d.path = $2 AND r.sha256_utf8_lf = $3 ORDER BY r.revision DESC LIMIT 1`,
        [taskId, record.evidence.path, record.evidence.sha256])).rows[0];
        if (!match) throw new HttpError(422, 'evidence-missing', 'A record cites evidence that is not stored or in this batch.', { path: document.path });
        evidenceRevisionId = match.id;
      }
      const event = record.event;
      const followUpKey = typeof event.follow_up_id === 'string' ? event.follow_up_id : (typeof event.scope === 'string' ? event.scope : null);
      const followUpId = await ensureFollowUp(client, q, followUps, { taskId, key: followUpKey, batchId });
      const recordId = (await client.query(`INSERT INTO ${q}.records (task_id, follow_up_id, sequence, event_type, event, recorded_at, event_time, evidence,
          evidence_revision_id, source_revision_id, batch_id) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [taskId, followUpId, record.sequence, record.event_type, json(event), record.recorded_at, record.event_time, json(record.evidence),
        evidenceRevisionId, revisionIds.get(document.path), batchId])).rows[0].id;
      if (event.type === 'dispatch') await deriveDispatch(client, q, followUps, { taskId, event, recordId, batchId });
      recordResults.push({ sequence: record.sequence, record_id: recordId });
    }
    let inserted = 0, existingRequests = 0;
    const sessions = new Map();
    for (const request of batch.requests) {
      let sessionId = null;
      if (request.session_id) {
        if (!sessions.has(request.session_id)) {
          await client.query(`INSERT INTO ${q}.sessions (project_id, task_id, session_key, machine_id, batch_id) VALUES ($1, $2, $3, $4, $5)
              ON CONFLICT (project_id, session_key) DO NOTHING`, [projectId, taskId, request.session_id, batch.machineId, batchId]);
          sessions.set(request.session_id, (await client.query(`SELECT id FROM ${q}.sessions WHERE project_id = $1 AND session_key = $2`,
            [projectId, request.session_id])).rows[0].id);
        }
        sessionId = sessions.get(request.session_id);
      }
      const dispatchId = request.dispatch_key
        ? (await client.query(`SELECT id FROM ${q}.dispatches WHERE task_id = $1 AND dispatch_key = $2`, [taskId, request.dispatch_key])).rows[0]?.id ?? null
        : null;
      const result = await client.query(`INSERT INTO ${q}.requests (project_id, task_id, session_id, dispatch_id, source_key, event_time, recorded_at, agent_type,
          dispatch_key, configured_model, configured_effort, requested_model, requested_effort, observed_model, observed_effort,
          input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms, raw, batch_id)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19, $20, $21, $22)
        ON CONFLICT (project_id, source_key) DO NOTHING`,
      [projectId, taskId, sessionId, dispatchId, request.source_key, request.event_time, request.recorded_at, request.agent_type,
        request.dispatch_key, request.configured_model, request.configured_effort, request.requested_model, request.requested_effort,
        request.observed_model, request.observed_effort, request.input_tokens, request.output_tokens, request.cache_read_tokens,
        request.cache_write_tokens, request.duration_ms, json(request.raw), batchId]);
      if (result.rowCount === 1) inserted += 1; else existingRequests += 1;
    }
    const result = { batch_id: batchId, status: 'accepted', documents: documentResults, records: recordResults,
      requests: { inserted, existing: existingRequests } };
    await client.query(`INSERT INTO ${q}.ingestion_batches (id, project_id, credential_id, machine_id, task_id, idempotency_key, request_sha256, item_count, result)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [batchId, projectId, credentialId, batch.machineId, taskId, batch.idempotencyKey, rawSha256, batch.documents.length + batch.requests.length, json(result)]);
    return { status: 200, body: result };
  });
}
