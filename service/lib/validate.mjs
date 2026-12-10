// Dependency-free: batch, registration, record and path validation, and document kinds.
// Path rules and hashes come from the shared root module so the runtime and the service agree.
import { createHash } from 'node:crypto';
import { isTransientAuditFile, isUtf8, pathOK, sha256Raw, sha256Utf8Lf } from '../../tools/workflow/audit-hash.mjs';
import { HttpError } from './errors.mjs';

export { pathOK, isTransientAuditFile };

export const LIMITS = Object.freeze({
  documentBytes: 2 * 1024 * 1024,
  bodyBytes: 32 * 1024 * 1024,
  documents: 500,
  requests: 5000,
  recordsPage: 1000,
});
export const EVIDENCE_ALGORITHM = 'sha256-utf8-lf-v1';
export const PROJECT_KEY = /^[a-z0-9]+(-[a-z0-9]+)*$/;
export const TASK_SLUG = /^[a-z0-9][a-z0-9-]*$/;
export const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export const HEX64 = /^[0-9a-f]{64}$/;
export const FOLLOW_UP = /^F[0-9]{3,6}$/;
export const WORKFLOWS = Object.freeze(['feature', 'bug']);
export const RECORD_PATH = /^records\/([0-9]{6})\.json$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$/;
const ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const BASE64 = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const TOKEN_FIELDS = Object.freeze(['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'duration_ms']);
const PROFILE_TEXT_FIELDS = Object.freeze(['configured_model', 'configured_effort', 'requested_model', 'requested_effort', 'observed_model', 'observed_effort']);
export const REQUEST_FIELDS = Object.freeze(['source_key', 'session_id', 'event_time', 'recorded_at', 'agent_type', 'dispatch_key',
  ...PROFILE_TEXT_FIELDS, ...TOKEN_FIELDS, 'raw']);
export { TOKEN_FIELDS, PROFILE_TEXT_FIELDS };
const BATCH_FIELDS = ['schema_version', 'idempotency_key', 'machine_id', 'client', 'task', 'documents', 'requests', 'batch_seq', 'batch_uuid'];
const BATCH_REQUIRED = ['schema_version', 'idempotency_key', 'machine_id', 'task', 'documents', 'requests'];
const TASK_FIELDS = ['audit_id', 'slug', 'workflow', 'branch', 'tasks_root', 'created_at'];
const DOCUMENT_FIELDS = ['path', 'content_base64', 'size', 'sha256', 'sha256_utf8_lf', 'captured_at'];
const RECORD_FIELDS = ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence', 'batch'];
const RECORD_REQUIRED = ['schema_version', 'sequence', 'recorded_at', 'event', 'evidence'];
// Explicit event-time fields in record events; other times are recorder (recorded_at) or service (ingested_at) times.
const EVENT_TIME_FIELDS = ['event_time', 'detected_at'];

const object = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = (value, limit = 2000) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');
export const isoTime = value => typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
const invalid = (code, message, details = null, status = code === 'invalid-batch' ? 400 : 422) => new HttpError(status, code, message, details);
function exactKeys(value, allowed, required, where, code = 'invalid-batch') {
  if (!object(value)) throw invalid(code, where + ' must be an object.');
  const unknown = Object.keys(value).filter(key => !allowed.includes(key));
  if (unknown.length) throw invalid(code, where + ' has unknown fields.', { fields: unknown.slice(0, 20) });
  const missing = required.filter(key => !Object.hasOwn(value, key));
  if (missing.length) throw invalid(code, where + ' is missing fields.', { fields: missing });
}

/** Advisory document kind and follow-up link for a task-relative path; the path stays authoritative. */
export function documentKind(path) {
  let rest = path, followUp = null;
  const match = /^follow-ups\/(F[0-9]{3,6})\/(.+)$/.exec(path);
  if (match) { followUp = match[1]; rest = match[2]; }
  let kind = 'other';
  if (rest.startsWith('prompts/')) kind = 'prompt';
  else if (rest.startsWith('clarifications/')) kind = 'clarification';
  else if (rest.startsWith('plan/')) kind = 'plan';
  else if (rest.startsWith('decisions/')) kind = 'decision';
  else if (/^agents\/[^/]+-prompt\.md$/.test(rest)) kind = 'agent-prompt';
  else if (/^agents\/[^/]+-result\.md$/.test(rest)) kind = 'agent-result';
  else if (rest.startsWith('reviews/') || rest.startsWith('critiques/')) kind = 'review';
  else if (rest.startsWith('evidence/')) kind = 'verification';
  else if (rest.startsWith('config/')) kind = 'config-provenance';
  else if (rest.startsWith('outcomes/')) kind = 'outcome';
  else if (rest.startsWith('records/')) kind = 'record';
  else if (rest === 'status.md' || rest === 'agents/execution.md') kind = 'view';
  return { kind, followUp };
}

/** A task-relative document path accepted by the service: the shared pathOK rule, and not a lock/temporary file. */
export const documentPathOK = path => pathOK(path) && !isTransientAuditFile(path);

function taskIdentity(value, where, code) {
  exactKeys(value, TASK_FIELDS, ['audit_id', 'slug', 'workflow', 'tasks_root'], where, code);
  if (typeof value.audit_id !== 'string' || !UUID.test(value.audit_id)) throw invalid(code, where + ': audit_id must be a lowercase UUID.');
  if (typeof value.slug !== 'string' || value.slug.length > 120 || !TASK_SLUG.test(value.slug)) throw invalid(code, where + ': slug is invalid.');
  if (!WORKFLOWS.includes(value.workflow)) throw invalid(code, where + ': workflow must be feature or bug.');
  const branch = value.branch ?? null;
  if (branch !== null && !text(branch, 255)) throw invalid(code, where + ': branch must be null or text.');
  if (typeof value.tasks_root !== 'string' || !pathOK(value.tasks_root)) throw invalid(code, where + ': tasks_root is invalid.');
  const createdAt = value.created_at ?? null;
  if (createdAt !== null && !isoTime(createdAt)) throw invalid(code, where + ': created_at must be null or an ISO 8601 time.');
  return { audit_id: value.audit_id, slug: value.slug, workflow: value.workflow, branch, tasks_root: value.tasks_root, created_at: createdAt };
}

/**
 * Startup registration body {audit_id, slug, workflow, branch, tasks_root, created_at, machine_id}.
 * Statuses: 400 invalid-request only for malformed JSON (service layer) or a non-object body; every field error in a
 * well-formed object is 422 invalid-request.
 */
export function validateRegistration(body) {
  if (!object(body)) throw invalid('invalid-request', 'The registration must be a JSON object.', null, 400);
  const { machine_id: machineId = null, ...task } = body;
  if (machineId !== null && (typeof machineId !== 'string' || !UUID.test(machineId))) throw invalid('invalid-request', 'machine_id must be a lowercase UUID.', null, 422);
  return { task: taskIdentity(task, 'registration', 'invalid-request'), machineId };
}

export const RECORD_BATCH_ID = /^B[0-9]{3,6}$/;
export const MAX_RECORD_BATCH_EVENTS = 50;
/** The recorder's batch envelope (task-record.mjs parseRecord): exactly {id, index, count, sha256}. */
export function batchEnvelopeOK(batch) {
  return object(batch) && Object.keys(batch).sort().join(',') === 'count,id,index,sha256' &&
    typeof batch.id === 'string' && RECORD_BATCH_ID.test(batch.id) &&
    Number.isSafeInteger(batch.count) && batch.count >= 1 && batch.count <= MAX_RECORD_BATCH_EVENTS &&
    Number.isSafeInteger(batch.index) && batch.index >= 1 && batch.index <= batch.count &&
    typeof batch.sha256 === 'string' && HEX64.test(batch.sha256);
}

/**
 * Parse and check a records/NNNNNN.json document; throws 422 invalid-record. The envelope is the recorder's for every
 * event type (single, batched, adopted legacy, config-resolution, task-override, progress-state, route, outcome,
 * follow-up): schema_version, sequence, recorded_at, event, evidence (null or {path, algorithm, sha256}) and the
 * optional batch object. Event bodies are the recorder's business and are stored as written.
 */
export function parseRecord(path, content) {
  const match = RECORD_PATH.exec(path);
  if (!match) throw invalid('invalid-record', 'Record files are records/NNNNNN.json.', { path });
  const sequence = Number(match[1]);
  let record;
  try {
    if (!isUtf8(content)) throw new Error('not UTF-8');
    record = JSON.parse(content.toString('utf8'));
  } catch { throw invalid('invalid-record', 'A record file is not valid UTF-8 JSON.', { path }); }
  if (!object(record)) throw invalid('invalid-record', 'A record must be a JSON object.', { path });
  const unknown = Object.keys(record).filter(key => !RECORD_FIELDS.includes(key));
  if (unknown.length || RECORD_REQUIRED.some(key => !Object.hasOwn(record, key))) throw invalid('invalid-record', 'A record has unexpected or missing fields.', { path });
  if (record.schema_version !== 1) throw invalid('invalid-record', 'A record has an unknown schema_version.', { path });
  if (record.sequence !== sequence || sequence < 1) throw invalid('invalid-record', 'A record sequence does not match its file number.', { path });
  if (!isoTime(record.recorded_at)) throw invalid('invalid-record', 'A record recorded_at is not an ISO 8601 time.', { path });
  if (!object(record.event) || !text(record.event.type, 80)) throw invalid('invalid-record', 'A record event must be an object with a type.', { path });
  // Optional envelope of batched records, exactly as the recorder writes it: {id: B + 3-6 digits, index 1..count, count 1..50, sha256}.
  if (Object.hasOwn(record, 'batch') && !batchEnvelopeOK(record.batch)) throw invalid('invalid-record', 'A record batch envelope is invalid.', { path });
  let evidence = null;
  if (record.evidence !== null) {
    const value = record.evidence;
    if (!object(value) || Object.keys(value).sort().join(',') !== 'algorithm,path,sha256' || value.algorithm !== EVIDENCE_ALGORITHM ||
        typeof value.sha256 !== 'string' || !HEX64.test(value.sha256) || typeof value.path !== 'string' || !pathOK(value.path)) {
      throw invalid('invalid-record', 'A record evidence reference is invalid.', { path });
    }
    evidence = { path: value.path, algorithm: value.algorithm, sha256: value.sha256 };
  }
  let eventTime = null;
  for (const key of EVENT_TIME_FIELDS) if (isoTime(record.event[key])) { eventTime = record.event[key]; break; }
  return { sequence, recorded_at: record.recorded_at, event: record.event, event_type: record.event.type, evidence, event_time: eventTime };
}

function decodeBase64(value, index) {
  if (typeof value !== 'string' || !BASE64.test(value)) throw invalid('invalid-batch', 'documents[' + index + '].content_base64 is not canonical base64.');
  return Buffer.from(value, 'base64');
}

function validateDocument(value, index) {
  const where = 'documents[' + index + ']';
  exactKeys(value, DOCUMENT_FIELDS, ['path', 'content_base64', 'size', 'sha256', 'sha256_utf8_lf'], where);
  if (typeof value.path !== 'string' || !documentPathOK(value.path)) throw invalid('invalid-batch', where + '.path is not a safe task-relative path.', { index });
  if (!Number.isSafeInteger(value.size) || value.size < 0) throw invalid('invalid-batch', where + '.size is invalid.', { path: value.path });
  if (value.size > LIMITS.documentBytes) throw new HttpError(413, 'too-large', 'A document exceeds the 2 MiB limit.', { path: value.path });
  const content = decodeBase64(value.content_base64, index);
  if (content.length > LIMITS.documentBytes) throw new HttpError(413, 'too-large', 'A document exceeds the 2 MiB limit.', { path: value.path });
  if (content.length !== value.size) throw invalid('hash-mismatch', where + ': size does not match the content.', { path: value.path });
  const raw = sha256Raw(content), lf = sha256Utf8Lf(content);
  if (value.sha256 !== raw) throw invalid('hash-mismatch', where + ': sha256 does not match the content.', { path: value.path });
  if ((value.sha256_utf8_lf ?? null) !== lf) throw invalid('hash-mismatch', where + ': sha256_utf8_lf does not match the content.', { path: value.path });
  const capturedAt = value.captured_at ?? null;
  if (capturedAt !== null && !isoTime(capturedAt)) throw invalid('invalid-batch', where + '.captured_at must be null or an ISO 8601 time.', { path: value.path });
  const { kind, followUp } = documentKind(value.path);
  const document = { path: value.path, content, size: content.length, sha256: raw, sha256_utf8_lf: lf, captured_at: capturedAt, kind, follow_up: followUp, record: null };
  if (kind === 'record' && followUp === null) document.record = parseRecord(value.path, content);
  else if (kind === 'record') throw invalid('invalid-record', 'Records live only in the task records/ folder.', { path: value.path });
  return document;
}

const nullableText = (value, limit = 200) => value === null || value === undefined || text(value, limit);
function validateRequest(value, index) {
  const where = 'requests[' + index + ']';
  exactKeys(value, REQUEST_FIELDS, ['source_key'], where);
  if (typeof value.source_key !== 'string' || !HEX64.test(value.source_key)) throw invalid('invalid-batch', where + '.source_key must be 64 hex characters.');
  if (!nullableText(value.session_id)) throw invalid('invalid-batch', where + '.session_id is invalid.');
  for (const key of ['event_time', 'recorded_at']) {
    if (value[key] !== undefined && value[key] !== null && !isoTime(value[key])) throw invalid('invalid-batch', where + '.' + key + ' must be null or an ISO 8601 time.');
  }
  if (!nullableText(value.agent_type)) throw invalid('invalid-batch', where + '.agent_type is invalid.');
  if (value.dispatch_key !== undefined && value.dispatch_key !== null && (typeof value.dispatch_key !== 'string' || !ID.test(value.dispatch_key))) {
    throw invalid('invalid-batch', where + '.dispatch_key is invalid.');
  }
  for (const key of PROFILE_TEXT_FIELDS) if (!nullableText(value[key])) throw invalid('invalid-batch', where + '.' + key + ' is invalid.');
  for (const key of TOKEN_FIELDS) {
    const field = value[key];
    if (field !== undefined && field !== null && !(Number.isSafeInteger(field) && field >= 0)) throw invalid('invalid-batch', where + '.' + key + ' must be null or a non-negative integer.');
  }
  if (value.raw !== undefined && value.raw !== null && !object(value.raw)) throw invalid('invalid-batch', where + '.raw must be null or an object.');
  const request = { source_key: value.source_key };
  for (const key of REQUEST_FIELDS.slice(1)) request[key] = value[key] ?? null;
  return request;
}

/** sha256 hex of the exact request body bytes (idempotency comparison). */
export const bodySha256 = buffer => createHash('sha256').update(buffer).digest('hex');

/**
 * Validate a parsed batch body; all-or-nothing. Returns
 * {idempotencyKey, machineId, client, task, documents[], records[] (sorted by sequence), requests[]}.
 */
export function validateBatch(body) {
  exactKeys(body, BATCH_FIELDS, BATCH_REQUIRED, 'The batch');
  if (body.schema_version !== 1) throw invalid('invalid-batch', 'The batch schema_version must be 1.');
  if (typeof body.idempotency_key !== 'string' || !HEX64.test(body.idempotency_key)) throw invalid('invalid-batch', 'idempotency_key must be 64 hex characters.');
  if (typeof body.machine_id !== 'string' || !UUID.test(body.machine_id)) throw invalid('invalid-batch', 'machine_id must be a lowercase UUID.');
  let client = null;
  if (body.client !== undefined && body.client !== null) {
    exactKeys(body.client, ['runtime', 'version'], [], 'client');
    if (!nullableText(body.client.runtime) || !nullableText(body.client.version)) throw invalid('invalid-batch', 'client fields must be text.');
    client = { runtime: body.client.runtime ?? null, version: body.client.version ?? null };
  }
  if (body.batch_seq !== undefined && !(Number.isSafeInteger(body.batch_seq) && body.batch_seq >= 1)) throw invalid('invalid-batch', 'batch_seq must be a positive integer.');
  if (body.batch_uuid !== undefined && (typeof body.batch_uuid !== 'string' || !UUID.test(body.batch_uuid))) throw invalid('invalid-batch', 'batch_uuid must be a lowercase UUID.');
  const task = taskIdentity(body.task, 'task', 'invalid-batch');
  if (!Array.isArray(body.documents) || !Array.isArray(body.requests)) throw invalid('invalid-batch', 'documents and requests must be arrays.');
  if (body.documents.length > LIMITS.documents) throw new HttpError(413, 'too-large', 'A batch holds at most ' + LIMITS.documents + ' documents.');
  if (body.requests.length > LIMITS.requests) throw new HttpError(413, 'too-large', 'A batch holds at most ' + LIMITS.requests + ' requests.');
  const documents = body.documents.map(validateDocument);
  const paths = new Set();
  for (const document of documents) {
    if (paths.has(document.path)) throw invalid('invalid-batch', 'A path appears twice in one batch.', { path: document.path });
    paths.add(document.path);
  }
  const requests = body.requests.map(validateRequest);
  const keys = new Set();
  for (const request of requests) {
    if (keys.has(request.source_key)) throw invalid('invalid-batch', 'A source_key appears twice in one batch.');
    keys.add(request.source_key);
  }
  const records = documents.filter(document => document.record).sort((a, b) => a.record.sequence - b.record.sequence);
  return { idempotencyKey: body.idempotency_key, machineId: body.machine_id, client, batchSeq: body.batch_seq ?? null,
    batchUuid: body.batch_uuid ?? null, task, documents, records, requests };
}

export const REQUEST_KEYS_PAGE = 10000;
/** Parse ?after=<64 hex>&limit=<1..10000> for the request-keys route (limit defaults to 10000); 400 invalid-request otherwise. */
export function requestKeysPage(params) {
  const after = params.get('after'), limit = params.get('limit');
  if (after !== null && !HEX64.test(after)) throw new HttpError(400, 'invalid-request', 'after must be 64 lowercase hex characters.');
  if (limit !== null && (!/^[0-9]{1,5}$/.test(limit) || Number(limit) < 1 || Number(limit) > REQUEST_KEYS_PAGE)) {
    throw new HttpError(400, 'invalid-request', 'limit must be 1 to ' + REQUEST_KEYS_PAGE + '.');
  }
  return { after, limit: limit === null ? REQUEST_KEYS_PAGE : Number(limit) };
}

/** Parse ?after=&limit= for the records route. */
export function recordsPage(params) {
  const after = params.get('after'), limit = params.get('limit');
  const int = (value, fallback, min, max) => {
    if (value === null) return fallback;
    if (!/^[0-9]{1,9}$/.test(value) || Number(value) < min || Number(value) > max) throw new HttpError(400, 'invalid-request', 'after/limit are out of range.');
    return Number(value);
  };
  return { after: int(after, 0, 0, 999999999), limit: int(limit, LIMITS.recordsPage, 1, LIMITS.recordsPage) };
}
