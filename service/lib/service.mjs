// The ingestion and retrieval service (app role). Foreground only; JSON-line logs on stderr with route templates,
// never bodies, query strings, the Authorization header or database settings.
import { createServer as createHttpServer } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { dbErrorStatus, CommandError, HttpError, mapDbError } from './errors.mjs';
import { quoteIdent, transaction } from './db.mjs';
import { checkDrift } from './migrate.mjs';
import { compareSecret, parseAuthorization } from './token.mjs';
import { ingestBatch, registerTask } from './ingest.mjs';
import { documentContent, listTasks, resumeIndex, taskDocuments, taskExport, taskRecords, taskReport, taskRequestKeys } from './queries.mjs';
import { bodySha256, documentPathOK, LIMITS, PROJECT_KEY, recordsPage, requestKeysPage, validateBatch, validateRegistration } from './validate.mjs';
import { isLoopbackHost } from './pg-config.mjs';
import { review } from './review.mjs';
import { ACCESS_ROUTE, manageReview } from './review-access.mjs';

export const SERVICE_VERSION = '0.1.0-dev.0';
const MAX_REGISTRATION_BYTES = 64 * 1024;

/** Refuse a non-loopback bind without both TLS files; returns {tls: {cert, key} | null}. */
export function bindPolicy(service, { readFile = readFileSync } = {}) {
  const host = service.listen_host;
  const port = service.listen_port;
  if (typeof host !== 'string' || !host) throw new CommandError(3, 'settings-invalid', 'The listen host is invalid.');
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new CommandError(3, 'settings-invalid', 'The listen port is invalid.');
  const hasCert = Boolean(service.tls_cert_file), hasKey = Boolean(service.tls_key_file);
  if (hasCert !== hasKey) throw new CommandError(3, 'tls-incomplete', 'TLS needs both the certificate and the key file.');
  if (!isLoopbackHost(host) && !hasCert) throw new CommandError(3, 'tls-required', 'A non-loopback listen address needs tls_cert_file and tls_key_file.');
  if (!hasCert) return { tls: null };
  try {
    return { tls: { cert: readFile(service.tls_cert_file), key: readFile(service.tls_key_file) } };
  } catch {
    throw new CommandError(3, 'tls-files-unreadable', 'The configured TLS certificate or key file cannot be read.');
  }
}

/** Startup refusals for the app role: schema drift, superuser, schema ownership or CREATE rights. Returns {schemaVersion, warnings}. */
export async function startupChecks(pool, schema) {
  return transaction(pool, async client => {
    const schemaVersion = await checkDrift(client, schema);
    const rights = (await client.query(`SELECT r.rolsuper AS superuser,
        has_database_privilege(current_database()::text, 'CREATE') AS create_database,
        (SELECT has_schema_privilege(n.oid, 'CREATE') OR pg_has_role(current_user, n.nspowner, 'MEMBER') FROM pg_namespace n WHERE n.nspname = $1::name) AS schema_rights,
        COALESCE((SELECT has_schema_privilege(n.oid, 'CREATE') FROM pg_namespace n WHERE n.nspname = 'public'), false) AS create_public
      FROM pg_roles r WHERE r.rolname = current_user`, [schema])).rows[0];
    if (rights.superuser) throw new CommandError(3, 'role-too-privileged', 'The app role is a superuser; the service refuses to run.');
    if (rights.schema_rights) throw new CommandError(3, 'role-too-privileged', 'The app role owns or can create in the audit schema; the service refuses to run.');
    if (rights.create_database) throw new CommandError(3, 'role-too-privileged', 'The app role has CREATE on the database; the service refuses to run.');
    return { schemaVersion, warnings: rights.create_public ? ['app-role-create-public'] : [] };
  }, { readOnly: true });
}

function send(res, status, body, headers = {}) {
  const payload = Buffer.from(JSON.stringify(body) + '\n');
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'content-length': payload.length, 'cache-control': 'no-store', ...headers });
  res.end(payload);
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const declared = Number(req.headers['content-length']);
    if (Number.isFinite(declared) && declared > limit) { reject(new HttpError(413, 'too-large', 'The request body exceeds the limit.')); req.resume(); return; }
    const chunks = [];
    let size = 0, done = false;
    req.on('data', chunk => {
      if (done) return;
      size += chunk.length;
      if (size > limit) { done = true; chunks.length = 0; reject(new HttpError(413, 'too-large', 'The request body exceeds the limit.')); req.resume(); return; }
      chunks.push(chunk);
    });
    req.on('end', () => { if (!done) { done = true; resolve(Buffer.concat(chunks)); } });
    req.on('error', () => { if (!done) { done = true; reject(new HttpError(400, 'invalid-request', 'The request body could not be read.')); } });
  });
}

function parseJson(buffer, code) {
  try { return JSON.parse(buffer.toString('utf8')); } catch { throw new HttpError(400, code, 'The request body is not valid JSON.'); }
}

/** Resolve the bearer credential: {credentialId, keyId, projectId, projectKey}; 401 unauthenticated or credential-revoked. */
async function authenticate(pool, q, header) {
  const parsed = parseAuthorization(header);
  if (!parsed) throw new HttpError(401, 'unauthenticated', 'A valid credential is required.');
  const row = (await pool.query(`SELECT c.id, c.secret_sha256, c.scope, p.id AS project_id, p.key AS project_key, r.credential_id IS NOT NULL AS revoked
      FROM ${q}.api_credentials c JOIN ${q}.projects p ON p.id = c.project_id LEFT JOIN ${q}.api_credential_revocations r ON r.credential_id = c.id
      WHERE c.key_id = $1`, [parsed.keyId])).rows[0];
  const valid = compareSecret(parsed.secret, row?.secret_sha256);
  if (!row || !valid || row.scope !== (parsed.scope ?? 'sync')) throw new HttpError(401, 'unauthenticated', 'A valid credential is required.');
  if (row.revoked) throw new HttpError(401, 'credential-revoked', 'The credential has been revoked.');
  return { credentialId: row.id, keyId: parsed.keyId, projectId: row.project_id, projectKey: row.project_key, scope: row.scope };
}

function decodePath(segments) {
  try {
    const parts = segments.map(segment => decodeURIComponent(segment));
    const path = parts.join('/');
    return parts.every(part => part.length && !part.includes('/')) && documentPathOK(path) ? path : null;
  } catch { return null; }
}

/**
 * Route a request path: {template, project, auditId, rest} or null. Templates are what the log records.
 */
export function matchRoute(pathname) {
  if (pathname === '/v1/health') return { template: '/v1/health' };
  const parts = pathname.split('/');
  if (parts[0] !== '' || parts[1] !== 'v1' || parts[2] !== 'projects' || !parts[3]) return null;
  const project = parts[3];
  const tail = parts.slice(4);
  if (tail.length === 1 && tail[0] === 'review-access') return { template: ACCESS_ROUTE, project };
  if (tail.length === 2 && tail[0] === 'review') return { template: '/v1/projects/{p}/review/{operation}', project, operation: tail[1] };
  if (tail.length === 1 && tail[0] === 'tasks') return { template: '/v1/projects/{p}/tasks', project };
  if (tail.length === 1 && tail[0] === 'batches') return { template: '/v1/projects/{p}/batches', project };
  if (tail[0] !== 'tasks' || !tail[1]) return null;
  const auditId = tail[1];
  if (tail.length === 2) return { template: '/v1/projects/{p}/tasks/{audit_id}', project, auditId };
  const leaf = tail[2];
  if (tail.length === 3 && ['records', 'documents', 'report', 'export', 'request-keys'].includes(leaf)) return { template: '/v1/projects/{p}/tasks/{audit_id}/' + leaf, project, auditId };
  if (leaf === 'documents' && tail.length > 3) return { template: '/v1/projects/{p}/tasks/{audit_id}/documents/{path}', project, auditId, pathSegments: tail.slice(3) };
  return null;
}

const METHODS = {
  [ACCESS_ROUTE]: 'POST',
  '/v1/projects/{p}/review/{operation}': 'GET',
  '/v1/health': 'GET', '/v1/projects/{p}/tasks': ['GET', 'POST'], '/v1/projects/{p}/batches': 'POST',
  '/v1/projects/{p}/tasks/{audit_id}': 'GET', '/v1/projects/{p}/tasks/{audit_id}/records': 'GET',
  '/v1/projects/{p}/tasks/{audit_id}/documents': 'GET', '/v1/projects/{p}/tasks/{audit_id}/report': 'GET',
  '/v1/projects/{p}/tasks/{audit_id}/export': 'GET', '/v1/projects/{p}/tasks/{audit_id}/request-keys': 'GET', '/v1/projects/{p}/tasks/{audit_id}/documents/{path}': 'GET',
};

/** New revision and record IDs of an accepted (not replayed) batch, for the search indexer. */
function indexKick(body) {
  if (body?.status !== 'accepted') return null;
  return { revisions: (body.documents ?? []).filter(item => item.new).map(item => item.revision_id),
    records: (body.records ?? []).map(item => item.record_id) };
}

/** Build the request handler. state: {pool, schema, schemaVersion, logger, indexer?}; indexer.kick runs after the response. */
export function createHandler({ pool, schema, schemaVersion, logger, indexer = null }) {
  const q = quoteIdent(schema);
  return async function handle(req, res) {
    const started = process.hrtime.bigint();
    const log = { method: req.method, route: 'unmatched', status: 0, project: null, key_id: null, batch_id: null };
    try {
      const url = new URL(req.url ?? '/', 'http://service.invalid');
      const route = matchRoute(url.pathname);
      if (!route) throw new HttpError(404, 'not-found', 'No such route.');
      log.route = route.template;
      const allowed = [METHODS[route.template]].flat();
      if (!allowed.includes(req.method)) throw new HttpError(405, 'method-not-allowed', 'Method not allowed.', { allowed });
      if (route.template === '/v1/health') {
        send(res, 200, { status: 'ok', service_version: SERVICE_VERSION, schema_version: schemaVersion }); log.status = 200; return;
      }
      if (route.template === ACCESS_ROUTE) {
        const result = await manageReview(pool, schema, route.project, req.headers.authorization,
          async () => parseJson(await readBody(req, 2048), 'invalid-request'));
        log.project = route.project;
        send(res, 200, result); log.status = 200; return;
      }
      const auth = await authenticate(pool, q, req.headers.authorization);
      log.key_id = auth.keyId; log.project = auth.projectKey;
      if (!PROJECT_KEY.test(route.project) || route.project !== auth.projectKey) throw new HttpError(403, 'project-mismatch', 'The credential does not belong to this project.');
      const scope = { projectId: auth.projectId };
      // Default deny, including raw export, request keys and any future routes.
      if ((auth.scope === 'audit:read') !== (route.template === '/v1/projects/{p}/review/{operation}')) {
        throw new HttpError(403, 'scope-denied', 'Credential scope does not allow this route.');
      }
      let status = 200, body, kick = null;
      switch (route.template) {
        case '/v1/projects/{p}/review/{operation}':
          body = await review(pool, schema, auth, route.operation, url.searchParams); break;
        case '/v1/projects/{p}/tasks': {
          if (req.method === 'POST') {
            const parsed = validateRegistration(parseJson(await readBody(req, MAX_REGISTRATION_BYTES), 'invalid-request'));
            ({ status, body } = await registerTask(pool, schema, { ...scope, task: parsed.task, machineId: parsed.machineId }));
          } else {
            const slug = url.searchParams.get('slug');
            if (slug !== null && !/^[a-z0-9][a-z0-9-]{0,119}$/.test(slug)) throw new HttpError(400, 'invalid-request', 'slug is invalid.');
            body = await listTasks(pool, schema, { ...scope, slug });
          }
          break;
        }
        case '/v1/projects/{p}/batches': {
          const raw = await readBody(req, LIMITS.bodyBytes);
          const batch = validateBatch(parseJson(raw, 'invalid-batch'));
          ({ status, body } = await ingestBatch(pool, schema, { ...scope, credentialId: auth.credentialId, batch, rawSha256: bodySha256(raw) }));
          log.batch_id = body.batch_id;
          kick = indexKick(body);
          break;
        }
        case '/v1/projects/{p}/tasks/{audit_id}':
          body = await resumeIndex(pool, schema, { ...scope, auditId: route.auditId }); break;
        case '/v1/projects/{p}/tasks/{audit_id}/records':
          body = await taskRecords(pool, schema, { ...scope, auditId: route.auditId, ...recordsPage(url.searchParams) }); break;
        case '/v1/projects/{p}/tasks/{audit_id}/request-keys':
          body = await taskRequestKeys(pool, schema, { ...scope, auditId: route.auditId, ...requestKeysPage(url.searchParams) }); break;
        case '/v1/projects/{p}/tasks/{audit_id}/documents':
          body = await taskDocuments(pool, schema, { ...scope, auditId: route.auditId }); break;
        case '/v1/projects/{p}/tasks/{audit_id}/report':
          body = await taskReport(pool, schema, { ...scope, auditId: route.auditId }); break;
        case '/v1/projects/{p}/tasks/{audit_id}/export': {
          const ndjson = Buffer.from(await taskExport(pool, schema, { ...scope, projectKey: auth.projectKey, auditId: route.auditId }), 'utf8');
          res.writeHead(200, { 'content-type': 'application/x-ndjson; charset=utf-8', 'content-length': ndjson.length, 'cache-control': 'no-store' });
          res.end(ndjson); log.status = 200; return;
        }
        case '/v1/projects/{p}/tasks/{audit_id}/documents/{path}': {
          const path = decodePath(route.pathSegments);
          if (!path) throw new HttpError(404, 'not-found', 'No such task or document.');
          const revisionParam = url.searchParams.get('revision');
          if (revisionParam !== null && !/^[1-9][0-9]{0,8}$/.test(revisionParam)) throw new HttpError(400, 'invalid-request', 'revision must be a positive integer.');
          const document = await documentContent(pool, schema, { ...scope, auditId: route.auditId, path, revision: revisionParam === null ? null : Number(revisionParam) });
          const headers = { 'content-type': 'application/octet-stream', 'content-length': document.content.length, 'cache-control': 'no-store',
            'x-kordrun-sha256': document.sha256, 'x-kordrun-revision': String(document.revision) };
          if (document.sha256_utf8_lf) headers['x-kordrun-sha256-utf8-lf'] = document.sha256_utf8_lf;
          res.writeHead(200, headers); res.end(document.content); log.status = 200; return;
        }
        default: throw new HttpError(404, 'not-found', 'No such route.');
      }
      send(res, status, body); log.status = status;
      if (kick && indexer) {
        try { indexer.kick(kick); } catch { /* indexing never fails a request */ }
      }
    } catch (error) {
      let status, payload;
      if (error instanceof HttpError) {
        status = error.status; payload = { error: error.code, message: error.message, details: error.details };
      } else {
        const mapped = mapDbError(error);
        status = dbErrorStatus(mapped);
        payload = { error: mapped.code, message: status === 503 ? 'The audit database is unavailable.' : 'The audit store failed to process the request.',
          details: { sqlstate: mapped.sqlstate, constraint: mapped.constraint } };
        log.db = mapped;
      }
      log.status = status; log.error = payload.error;
      if (!res.headersSent) send(res, status, payload); else res.destroy();
    } finally {
      log.ms = Number((process.hrtime.bigint() - started) / 1000000n);
      logger.info('request', log);
    }
  };
}

/** Start listening; resolves {server, port}. */
export function listen({ handler, tls, host, port }) {
  const server = tls ? createHttpsServer({ cert: tls.cert, key: tls.key }, handler) : createHttpServer(handler);
  server.requestTimeout = 120000;
  server.headersTimeout = 30000;
  return new Promise((resolve, reject) => {
    server.once('error', error => reject(new CommandError(1, 'listen-failed', 'The service could not listen on the configured address.', { errno: error.code ?? null })));
    server.listen(port, host, () => resolve({ server, port: server.address().port }));
  });
}
