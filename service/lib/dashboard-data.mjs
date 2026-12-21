// Single owner, all registered projects. The HTTPS boundary authenticates the
// owner on every request. This module has no bearer, upload or local-store path.
import { randomUUID } from 'node:crypto';
import { createMonitor } from '../../tools/cli/monitor-core.mjs';
import { quoteIdent, transaction } from './db.mjs';
import { HttpError } from './errors.mjs';
import { redact } from './redact.mjs';
import { taskIdentity } from './review-scope.mjs';
import { review } from './review.mjs';
import { documentPathOK, PROJECT_KEY, TOKEN_FIELDS, UUID } from './validate.mjs';

const invalid = () => { throw new HttpError(400, 'invalid-request', 'Invalid dashboard parameters.'); };
const missing = () => { throw new HttpError(404, 'not-found', 'No matching evidence.'); };
const readOnly = { readOnly: true };

// Independently verify the effective privileges in dashboard-grants.sql,
// including inherited/PUBLIC and column privileges. A read-only transaction
// alone would not protect a login used outside this process.
const required = {
  projects: ['id', 'key', 'repository_slug'],
  tasks: ['id', 'project_id', 'slug', 'workflow', 'created_at', 'task_json'],
  ingestion_batches: ['task_id', 'received_at'],
  records: ['task_id', 'sequence', 'recorded_at', 'event_type', 'event', 'evidence_revision_id'],
  follow_ups: ['id', 'key'],
  documents: ['id', 'task_id', 'follow_up_id', 'path', 'kind'],
  document_revisions: ['id', 'document_id', 'revision', 'size', 'sha256_raw', 'sha256_utf8_lf', 'ingested_at', 'content'],
  requests: ['task_id', ...TOKEN_FIELDS],
  claude_request_usage: ['project_id', 'task_id', 'scope', 'role', 'model', 'effort', ...TOKEN_FIELDS],
};

export async function checkDashboardRole(pool, schema) {
  await transaction(pool, async client => {
    const { rows } = await client.query(`SELECT
      NOT (r.rolsuper OR r.rolcreatedb OR r.rolcreaterole OR r.rolreplication OR r.rolbypassrls)
      AND current_user = session_user
      AND NOT EXISTS (SELECT FROM pg_auth_members m WHERE m.member = r.oid)
      AND NOT has_database_privilege(current_database(), 'CREATE')
      AND n.nspowner <> r.oid
      AND NOT EXISTS (SELECT FROM pg_database d WHERE d.datname = current_database() AND d.datdba = r.oid)
      AND has_schema_privilege(n.oid, 'USAGE') AND NOT has_schema_privilege(n.oid, 'CREATE')
      AND NOT EXISTS (SELECT FROM pg_namespace u WHERE u.nspname = 'public' AND has_schema_privilege(u.oid, 'CREATE'))
      AND NOT EXISTS (SELECT FROM pg_proc p WHERE p.pronamespace = n.oid AND has_function_privilege(p.oid, 'EXECUTE'))
      AND NOT EXISTS (SELECT FROM pg_class c WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p','v','m','f')
        AND (c.relowner = r.oid OR has_table_privilege(c.oid, 'DELETE,TRUNCATE,TRIGGER')
          OR CASE WHEN current_setting('server_version_num')::int >= 170000 THEN has_table_privilege(c.oid, 'MAINTAIN') ELSE false END
          OR has_any_column_privilege(c.oid, 'INSERT,UPDATE,REFERENCES')
          OR has_any_column_privilege(c.oid, 'SELECT WITH GRANT OPTION'))) AS safe,
      (SELECT array_agg(c.relname || '.' || a.attname)
       FROM pg_class c JOIN pg_attribute a ON a.attrelid = c.oid
       WHERE c.relnamespace = n.oid AND c.relkind IN ('r','p','v','m','f')
         AND a.attnum > 0 AND NOT a.attisdropped AND has_column_privilege(c.oid, a.attnum, 'SELECT')) AS readable
      FROM pg_roles r JOIN pg_namespace n ON n.nspname = $1 WHERE r.rolname = current_user`, [schema]);
    const allowed = Object.entries(required).flatMap(([table, columns]) => columns.map(name => table + '.' + name));
    const actual = new Set(rows[0]?.readable);
    if (!rows[0]?.safe || actual.size !== allowed.length || allowed.some(name => !actual.has(name))) {
      throw new Error('Unsafe or incomplete dashboard privileges.');
    }
  }, readOnly);
}

function parameters(params, allowed) {
  const args = Object.create(null);
  for (const [key, value] of params) {
    if (!allowed.includes(key) || key in args || !value || /[\x00-\x1f]/.test(value)) invalid();
    args[key] = value;
  }
  if (args.project && (args.project.length > 100 || !PROJECT_KEY.test(args.project))) invalid();
  return args;
}

const states = ['open', 'unknown', 'published', 'ready', 'merged', 'local-complete', 'completed', 'blocked', 'cancelled', 'failed'];

function activityFilters(params) {
  const args = parameters(params, ['project', 'since', 'until', 'state', 'task', 'pr', 'cursor', 'limit', 'page']);
  if (args.page && (args.cursor || !/^[1-9]\d{0,3}$/.test(args.page) || +args.page > maxTasks)) invalid();
  if (args.state && !states.includes(args.state)) invalid();
  if (args.task && !/^[a-z0-9][a-z0-9-]{0,199}$/.test(args.task)) invalid();
  if (args.pr && !/^[1-9]\d{0,8}$/.test(args.pr)) invalid();
  if (args.limit && (!/^[1-9]\d?$/.test(args.limit) || +args.limit > 40)) invalid();
  for (const value of [args.since, args.until]) {
    if (!value) continue;
    if (value.startsWith('0000-') || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d(?:\.\d{1,6})?Z$/.test(value) ||
        !Number.isFinite(Date.parse(value)) || new Date(value).toISOString().slice(0, 19) !== value.slice(0, 19)) invalid();
  }
  const normalized = value => value.slice(0, 19) + value.slice(20, -1).padEnd(6, '0');
  if (args.since && args.until && normalized(args.since) >= normalized(args.until)) invalid();
  return args;
}

const maxTasks = 5000;
const maxProjects = 1000;
const lifetime = 300_000;
const maxSnapshots = 8;
const safeRepo = repo => repo && repo.length <= 300 && redact(repo) === repo &&
  repo.split('/').every(part => part !== '.' && part !== '..') ? repo : null;
const safeLabel = value => typeof value === 'string' && /^[\w][\w.:+-]{0,199}$/.test(value) && redact(value) === value ? value : null;

// One row per task. The latest sequence defines state (including re-opening),
// while recorded_at orders activity. Preserve native timestamp precision until
// after ordering. A matching historical delivery does not multiply the task.
async function snapshot(client, q, filters) {
  const { project, since, until, state, task, pr } = filters;
  await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
  const projects = (await client.query(`SELECT key, CASE WHEN length(repository_slug) <= 300 THEN repository_slug END AS repo FROM ${q}.projects
    ORDER BY key COLLATE "C" LIMIT $1`, [maxProjects + 1])).rows;
  if (projects.length > maxProjects) throw new Error('Project inventory limit exceeded.');
  if (project && !projects.some(p => p.key === project)) missing();
  const { rows } = await client.query(`WITH latest AS (
    SELECT t.id AS audit_id, p.key AS project, CASE WHEN length(p.repository_slug) <= 300 THEN p.repository_slug END AS repo,
      coalesce(${taskIdentity(q)}, t.slug) AS task_id, r.recorded_at AS latest_at,
      r.event_type AS latest_type, delivery.pr_url,
      CASE
        WHEN r.event_type IS NULL THEN 'unknown'
        WHEN r.event_type = 'delivery' THEN CASE WHEN r.event->>'state' IN ('published','ready','merged','local-complete')
          THEN r.event->>'state' ELSE 'unknown' END
        WHEN r.event_type = 'outcome' OR (r.event_type = 'follow-up' AND r.event->>'action' = 'finish')
          THEN CASE WHEN r.event->>'outcome' IN ('completed','blocked','cancelled') THEN r.event->>'outcome' ELSE 'unknown' END
        ELSE 'open'
      END AS state,
      coalesce(r.event->>'status' IN ('failed','partial','blocked','cancelled')
        OR r.event->>'outcome' IN ('failed','partial','blocked','cancelled'), false) AS failed
    FROM ${q}.tasks t JOIN ${q}.projects p ON p.id = t.project_id
    LEFT JOIN LATERAL (
      SELECT event_type, recorded_at, event FROM ${q}.records
      WHERE task_id = t.id ORDER BY sequence DESC LIMIT 1
    ) r ON true
    LEFT JOIN LATERAL (
      SELECT event->>'pr_url' AS pr_url FROM ${q}.records
      WHERE task_id = t.id AND event_type = 'delivery' AND length(event->>'pr_url') <= 400
        AND event->>'pr_url' ~ '^https://github[.]com/[A-Za-z0-9._-]+/[A-Za-z0-9._-]+/pull/[1-9][0-9]{0,8}$'
        AND split_part(lower(event->>'pr_url'), '/pull/', 1) = 'https://github.com/' || lower(p.repository_slug)
        AND ($6::text IS NULL OR split_part(event->>'pr_url', '/pull/', 2) = $6)
      ORDER BY sequence DESC LIMIT 1
    ) delivery ON true
    WHERE ($1::text IS NULL OR p.key = $1)
      AND ($2::timestamptz IS NULL OR r.recorded_at >= $2)
      AND ($3::timestamptz IS NULL OR r.recorded_at < $3)
      AND ($5::text IS NULL OR t.slug = $5 OR ${taskIdentity(q)} = $5)
      AND ($6::text IS NULL OR delivery.pr_url IS NOT NULL)
  ), matched AS (
    SELECT *, count(*) OVER ()::int AS total FROM latest
    WHERE $4::text IS NULL OR state = $4 OR ($4 = 'failed' AND failed)
    ORDER BY latest_at DESC NULLS LAST, project COLLATE "C", audit_id LIMIT $7
  )
  SELECT m.*, b.last_ingested_at, (
    SELECT CASE WHEN length(event->>'stage') <= 200 THEN event->>'stage' END FROM ${q}.records WHERE task_id = m.audit_id AND event_type = 'checkpoint'
    ORDER BY sequence DESC LIMIT 1
  ) AS stage FROM matched m
  LEFT JOIN (SELECT task_id, max(received_at) AS last_ingested_at FROM ${q}.ingestion_batches GROUP BY task_id) b
    ON b.task_id = m.audit_id
  ORDER BY latest_at DESC NULLS LAST, project COLLATE "C", audit_id`,
  [project, since, until, state, task, pr, maxTasks]);

  const items = rows.map(({ total, repo, stage, latest_type, pr_url, ...item }) => ({
    ...item, repo: safeRepo(repo), stage: safeLabel(stage), latest_type: safeLabel(latest_type),
    pr_url: safeRepo(repo) ? pr_url : null,
  }));
  return {
    items, total: rows[0]?.total ?? 0, as_of: new Date().toISOString(),
    projects: projects.map(({ key, repo }) => ({ key, repo: safeRepo(repo) })),
  };
}

// A single owner can browse several filtered lists. Store only bounded,
// projected rows. No open transactions or checkout state between requests.
// An expired cursor never silently switches to a different snapshot.
function activityReader(pool, schema) {
  const snapshots = new Map();
  return async params => {
    const { cursor, page = 1, ...args } = activityFilters(params);
    const limit = Number(args.limit ?? 12);
    const signature = JSON.stringify(Object.entries(args).sort());
    for (const [key, entry] of snapshots) if (entry.expires <= Date.now()) snapshots.delete(key);
    let id, start = 0, data;
    if (cursor) {
      const match = /^([a-f0-9-]{36}):(0|[1-9][0-9]{0,3})$/.exec(cursor);
      if (!match) invalid();
      id = match[1];
      start = Number(match[2]);
      const entry = snapshots.get(id);
      if (!entry) throw new HttpError(410, 'expired', 'Refresh the activity list.');
      if (entry.signature !== signature || start % limit || start >= entry.data.items.length) invalid();
      await checkDashboardRole(pool, schema);
      data = entry.data;
    } else {
      data = await transaction(pool, client => snapshot(client, quoteIdent(schema), args), readOnly);
      const lastPage = Math.max(1, Math.ceil(data.items.length / limit));
      start = (Math.min(Number(page), lastPage) - 1) * limit;
      if (data.items.length > limit) {
        id = randomUUID();
        if (snapshots.size >= maxSnapshots) snapshots.delete(snapshots.keys().next().value);
        snapshots.set(id, { signature, data, expires: Date.now() + lifetime });
      }
    }
    const end = start + limit;
    return {
      ...data, items: data.items.slice(start, end), truncated: data.total > data.items.length,
      page: 1 + start / limit, cursor: id ? id + ':' + start : null,
      previous_cursor: start > 0 ? id + ':' + (start - limit) : null,
      next_cursor: end < data.items.length ? id + ':' + end : null,
    };
  };
}

// Some review-visible verification documents are private inputs to usage
// projections. Never disclose those revisions or make them download links.
const publicDocument = path => path.split('/').every(safeLabel) &&
  !/(^|\/)(?:evidence\/codex-usage|records|config)\//i.test(path);

export function createDashboardData(pool, schema) {
  const q = quoteIdent(schema);
  const activity = activityReader(pool, schema);
  return async (operation, params) => {
    if (operation === 'activity') return activity(params);
    if (!['report', 'download', 'evidence'].includes(operation)) missing();
    const evidence = operation === 'evidence';
    const { project, id, path, revision, after } = parameters(params, evidence
      ? ['project', 'id', 'path', 'revision', 'after'] : ['project', 'id']);
    if (!project || !UUID.test(id)) invalid();
    if (evidence) {
      if (!documentPathOK(path) || !/^[1-9]\d{0,8}$/.test(revision)) invalid();
      if (!publicDocument(path)) missing();
    }

    // Resolve the pair in PostgreSQL. No project key from a caller is ever
    // treated as authorization. review checks project ownership again on each
    // operation and applies its visibility, UTF-8 and redact-before-slice rules.
    const projectRow = await transaction(pool, async client => (await client.query(
      `SELECT p.id, CASE WHEN length(p.repository_slug) <= 300 THEN p.repository_slug END AS repository_slug FROM ${q}.projects p JOIN ${q}.tasks t ON p.id = t.project_id
       WHERE p.key = $1 AND t.id = $2`, [project, id])).rows[0], readOnly);
    if (!projectRow) missing();
    const scope = { projectId: projectRow.id, projectKey: project };
    if (evidence) {
      const result = await review(pool, schema, scope, 'document',
        new URLSearchParams({ id, path, revision, after: after ?? '0' }));
      return { text: result.text, next_after: result.next_after };
    }

    // Each report gets its own projection cache. The portable core normally
    // turns failed subreads into coverage gaps. Propagate DB and authorization
    // failures instead of returning a successful download during an outage.
    let failure;
    const call = async (op, args) => {
      if (failure) throw failure;
      try {
        return { ok: true, ...await review(pool, schema, scope, op, new URLSearchParams(args)) };
      } catch (error) {
        if (!(error instanceof HttpError && error.status === 422)) failure = error;
        throw error;
      }
    };
    const monitor = createMonitor({ project, repo: safeRepo(projectRow.repository_slug), call });
    const report = await monitor.report(id);
    if (failure) throw failure;
    report.documents = report.documents.filter(ref => publicDocument(ref.path));
    for (const entry of report.timeline) if (entry.ref && !publicDocument(entry.ref.path)) entry.ref = null;
    if (report.codex) delete report.codex.ref;
    return report;
  };
}
