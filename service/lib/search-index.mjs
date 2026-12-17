// The derived search index (plan D1, D6, D7): indexing of document revisions and record events through the worker preparer,
// backlog passes, operator maintenance (status, prune, reset, uninstall) and the in-service indexer. Evidence tables are only
// read. Logs and results carry counts, codes, times and UUIDs only, never content, paths or error text.
import { randomUUID } from 'node:crypto';
import { advisoryXactLock, quoteIdent, transaction } from './db.mjs';
import { CommandError, mapDbError } from './errors.mjs';
import { migrationLockKey, readApplied } from './migrate.mjs';
import { SEARCH_RECORD_TYPES } from './record-view.mjs';
import { VISIBLE } from './review-scope.mjs';
import { indexFingerprint, MAX_FAILURES, SEARCH_INDEX_VERSION, searchConfig } from './search-text.mjs';
import { UUID } from './validate.mjs';

const VERSION = SEARCH_INDEX_VERSION;
const BATCH_ITEMS = 20;
const BATCH_CHARS = 4 * 1024 * 1024;
const SELECT_ITEMS = 200;
const PENDING_CAP = 10000;
const KICK_ITEMS = 20;
const BACKLOG_LIMIT = 50;
const RETRY_DELAYS_MS = [30000, 120000, 600000];
const TYPES = [...SEARCH_RECORD_TYPES];

/**
 * Transient (abort the pass, no failure rows): SQLSTATE classes 08, 40, 53 and 57P01-57P03, and connection-level failures as
 * mapped by errors.mjs (db-unavailable: network errno codes and pg's connection messages; db-tls-failed). Anything else, such
 * as another SQLSTATE or a TypeError, is not transient: the item gets a failure row and the pass continues.
 */
export function isTransient(error) {
  const { code, sqlstate } = mapDbError(error);
  if (sqlstate) return ['08', '40', '53'].includes(sqlstate.slice(0, 2)) || ['57P01', '57P02', '57P03'].includes(sqlstate);
  return code === 'db-unavailable' || code === 'db-tls-failed';
}

function failureCode(error) {
  if (error?.name === 'PrepareError') return error.code === 'transform-timeout' ? 'transform-timeout' : 'transform-error';
  const { sqlstate } = mapDbError(error);
  if (sqlstate?.startsWith('54')) return 'limit-exceeded';
  if (sqlstate === '57014') return 'timeout';
  return 'db-error';
}

async function withClient(pool, fn) {
  const client = await pool.connect();
  let broken = false;
  try { return await fn(client); } catch (error) { broken = isTransient(error); throw error; } finally { client.release(broken); }
}

const committed = (pool, fn) => transaction(pool, async client => {
  // ON CONFLICT DO NOTHING under REPEATABLE READ would raise 40001 against a concurrent indexer.
  await client.query('SET TRANSACTION ISOLATION LEVEL READ COMMITTED');
  return fn(client);
});

async function loadMeta(pool, q, documents, records) {
  if (!documents.length && !records.length) return [];
  return withClient(pool, async client => (await client.query(`SELECT * FROM (
      SELECT 'document'::text AS source, v.id, t.project_id, d.task_id, si.item_id IS NOT NULL AS done
      FROM ${q}.document_revisions v JOIN ${q}.documents d ON d.id = v.document_id JOIN ${q}.tasks t ON t.id = d.task_id
      LEFT JOIN ${q}.search_items si ON si.index_version = $3 AND si.source = 'document' AND si.item_id = v.id
      WHERE v.id = ANY($1::uuid[]) AND ${VISIBLE}
      UNION ALL
      SELECT 'record'::text, r.id, t.project_id, r.task_id, si.item_id IS NOT NULL
      FROM ${q}.records r JOIN ${q}.tasks t ON t.id = r.task_id
      LEFT JOIN ${q}.search_items si ON si.index_version = $3 AND si.source = 'record' AND si.item_id = r.id
      WHERE r.id = ANY($2::uuid[]) AND r.event_type = ANY($4::text[])) x
    ORDER BY source, id`, [documents, records, VERSION, TYPES])).rows);
}

async function loadInput(pool, q, item) {
  return withClient(pool, async client => {
    if (item.source === 'document') {
      const row = (await client.query(`SELECT content FROM ${q}.document_revisions WHERE id = $1`, [item.id])).rows[0];
      return row ? { source: 'document', content: row.content } : null;
    }
    const row = (await client.query(`SELECT event FROM ${q}.records WHERE id = $1`, [item.id])).rows[0];
    return row ? { source: 'record', event: row.event } : null;
  });
}

// Chunks first, then the status row; both ON CONFLICT DO NOTHING. Returns 'indexed' | 'skipped' | 'already'.
async function writeOne(client, q, { meta, prepared }) {
  const document = meta.source === 'document';
  const revisionId = document ? meta.id : null, recordId = document ? null : meta.id;
  const chunks = prepared.status === 'indexed' ? prepared.chunks : [];
  if (chunks.length) {
    await client.query(`INSERT INTO ${q}.search_chunks (index_version, source, item_id, chunk, revision_id, record_id, project_id, task_id,
        start_offset, start_boundary, end_boundary, body, norm, fts, lit)
      SELECT $1, $2, $3, (e->>'chunk')::int, $4, $5, $6, $7, (e->>'start')::int, (e->>'startBoundary')::boolean,
        (e->>'endBoundary')::boolean, e->>'body', e->>'norm', to_tsvector(${searchConfig(q)}, e->>'ftsInput'),
        array_to_tsvector(ARRAY(SELECT json_array_elements_text(e->'runs')))
      FROM json_array_elements($8::json) e
      ON CONFLICT DO NOTHING`,
    [VERSION, meta.source, meta.id, revisionId, recordId, meta.project_id, meta.task_id,
      JSON.stringify(chunks.map(({ chunk, start, startBoundary, endBoundary, body, norm, ftsInput, runs }) =>
        ({ chunk, start, startBoundary, endBoundary, body, norm, ftsInput, runs })))]);
  }
  const result = await client.query(`INSERT INTO ${q}.search_items (index_version, source, item_id, revision_id, record_id, project_id,
      task_id, status, reason, chunks, text_chars) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) ON CONFLICT DO NOTHING`,
  [VERSION, meta.source, meta.id, revisionId, recordId, meta.project_id, meta.task_id, prepared.status,
    prepared.status === 'skipped' ? prepared.reason : null, chunks.length, prepared.status === 'indexed' ? prepared.chars : 0]);
  return result.rowCount === 1 ? prepared.status : 'already';
}

async function recordFailure(pool, q, meta, attemptId, code) {
  await committed(pool, client => client.query(`INSERT INTO ${q}.search_failures (index_version, source, item_id, project_id, attempt_id, code)
    VALUES ($1, $2, $3, $4, $5, $6) ON CONFLICT DO NOTHING`, [VERSION, meta.source, meta.id, meta.project_id, attemptId, code]));
}

class Transient extends Error {}

/**
 * Index the given items ({source: 'document'|'record', id}) once each: only visible document revisions and records of the
 * search types; items already indexed in the current version count as already. Returns {indexed, skipped, failed, already,
 * transient}. A transient database error aborts without failure rows. Optional: unresolved (a Set that receives
 * 'source:id' of every item left without a status row) and onBatch(counts) after each committed batch.
 */
export async function indexItems(pool, schema, items, { preparer, attemptId = randomUUID(), unresolved = null, onBatch = null } = {}) {
  const q = quoteIdent(schema);
  const counts = { indexed: 0, skipped: 0, failed: 0, already: 0, transient: false };
  const ids = { document: new Set(), record: new Set() };
  for (const item of items ?? []) if (item && ids[item.source] && typeof item.id === 'string' && UUID.test(item.id)) ids[item.source].add(item.id);
  const unresolve = meta => unresolved?.add(meta.source + ':' + meta.id);
  const add = (key, value = 1) => { counts[key] += value; };
  try {
    const metas = await loadMeta(pool, q, [...ids.document], [...ids.record]);
    if (unresolved) {
      const found = new Set(metas.map(meta => meta.source + ':' + meta.id));
      for (const source of ['document', 'record']) for (const id of ids[source]) if (!found.has(source + ':' + id)) unresolved.add(source + ':' + id);
    }
    let batch = [], chars = 0;
    const flush = async () => {
      if (!batch.length) return;
      const entries = batch;
      batch = []; chars = 0;
      const before = { ...counts };
      try {
        const results = await committed(pool, async client => {
          const out = [];
          for (const entry of entries) out.push(await writeOne(client, q, entry));
          return out;
        });
        for (const result of results) add(result);
      } catch (error) {
        if (isTransient(error)) throw new Transient();
        // Retry each item alone; only an individual failure writes one failure row for (attempt, item).
        for (const entry of entries) {
          try {
            add(await committed(pool, client => writeOne(client, q, entry)));
          } catch (single) {
            if (isTransient(single)) throw new Transient();
            await recordFailure(pool, q, entry.meta, attemptId, failureCode(single));
            add('failed');
            unresolve(entry.meta);
          }
        }
      }
      onBatch?.({ indexed: counts.indexed - before.indexed, skipped: counts.skipped - before.skipped,
        failed: counts.failed - before.failed, already: counts.already - before.already });
    };
    for (const meta of metas) {
      if (meta.done) { add('already'); continue; }
      let input;
      try {
        input = await loadInput(pool, q, meta);
      } catch (error) {
        if (isTransient(error)) throw new Transient();
        await recordFailure(pool, q, meta, attemptId, failureCode(error));
        add('failed');
        unresolve(meta);
        continue;
      }
      if (!input) { unresolve(meta); continue; }
      let prepared;
      try {
        prepared = await preparer.prepare(input); // before any transaction opens
      } catch (error) {
        await recordFailure(pool, q, meta, attemptId, failureCode(error?.name === 'PrepareError' ? error : { name: 'PrepareError', code: 'transform-error' }));
        add('failed');
        unresolve(meta);
        continue;
      }
      batch.push({ meta, prepared });
      chars += prepared.status === 'indexed' ? prepared.chars : 0;
      if (batch.length >= BATCH_ITEMS || chars >= BATCH_CHARS) await flush();
    }
    await flush();
  } catch (error) {
    if (error instanceof Transient || isTransient(error)) counts.transient = true;
    else throw error;
  }
  return counts;
}

// The backlog: visible document revisions and typed records without a current-version status row and not failed.
function backlogSql(q, { count }) {
  const failed = source => `($5::boolean OR (SELECT count(DISTINCT f.attempt_id) FROM ${q}.search_failures f
      WHERE f.index_version = $3 AND f.source = '${source}' AND f.item_id = ${source === 'document' ? 'v' : 'r'}.id) < $6)`;
  const body = `SELECT 'document'::text AS source, v.id, v.ingested_at
      FROM ${q}.document_revisions v JOIN ${q}.documents d ON d.id = v.document_id JOIN ${q}.tasks t ON t.id = d.task_id
      WHERE $1::text IN ('all', 'document') AND ($2::uuid IS NULL OR t.project_id = $2) AND ${VISIBLE}
        AND NOT EXISTS (SELECT 1 FROM ${q}.search_items si WHERE si.index_version = $3 AND si.source = 'document' AND si.item_id = v.id)
        AND NOT (v.id = ANY($4::uuid[])) AND ${failed('document')}
    UNION ALL
    SELECT 'record'::text, r.id, r.ingested_at
      FROM ${q}.records r JOIN ${q}.tasks t ON t.id = r.task_id
      WHERE $1::text IN ('all', 'record') AND ($2::uuid IS NULL OR t.project_id = $2) AND r.event_type = ANY($7::text[])
        AND NOT EXISTS (SELECT 1 FROM ${q}.search_items si WHERE si.index_version = $3 AND si.source = 'record' AND si.item_id = r.id)
        AND NOT (r.id = ANY($4::uuid[])) AND ${failed('record')}`;
  return count ? `SELECT count(*)::int AS n FROM (${body}) x`
    : `SELECT source, id FROM (${body}) x ORDER BY ingested_at, id LIMIT $8`;
}

/** The backlog size (no in-memory exclusions): visible revisions and typed records without a status row and not failed. */
export async function countBacklog(pool, schema, { projectId = null, source = 'all', retryFailed = false, maxFailures = MAX_FAILURES } = {}) {
  const q = quoteIdent(schema);
  return withClient(pool, async client => (await client.query(backlogSql(q, { count: true }),
    [source, projectId, VERSION, [], retryFailed, maxFailures, TYPES])).rows[0].n);
}

/**
 * A resumable backlog pass. Selection is an anti-join over the current version (ordered for determinism, not a cursor); items
 * in `unresolved` (keys 'source:id': failed or not indexable in this pass) are excluded in memory. Pass the same unresolved
 * Set and attemptId to several calls to give each item at most one attempt across them (the service's catch-up does).
 * Returns {indexed, skipped, failed, backlog_remaining, transient}. backlog_remaining is counted only when the selection came
 * back empty; it is null when the pass stopped at limit or deadline, or after a transient abort.
 */
export async function indexPending(pool, schema, { projectId = null, source = 'all', limit = Infinity, retryFailed = false,
  maxFailures = MAX_FAILURES, deadline = null, preparer, onBatch, unresolved = new Set(), attemptId = randomUUID() } = {}) {
  const q = quoteIdent(schema);
  const totals = { indexed: 0, skipped: 0, failed: 0, backlog_remaining: null, transient: false };
  let selected = 0;
  try {
    while (selected < limit && !(deadline && Date.now() >= deadline)) {
      const n = Math.min(SELECT_ITEMS, limit - selected);
      const excluded = [...unresolved].map(key => key.slice(key.indexOf(':') + 1));
      const rows = await withClient(pool, async client => (await client.query(backlogSql(q, { count: false }),
        [source, projectId, VERSION, excluded, retryFailed, maxFailures, TYPES, n])).rows);
      if (!rows.length) {
        totals.backlog_remaining = await countBacklog(pool, schema, { projectId, source, retryFailed, maxFailures });
        break;
      }
      selected += rows.length;
      const result = await indexItems(pool, schema, rows, { preparer, attemptId, unresolved, onBatch });
      for (const key of ['indexed', 'skipped', 'failed']) totals[key] += result[key];
      if (result.transient) { totals.transient = true; break; }
    }
  } catch (error) {
    if (isTransient(error)) totals.transient = true;
    else throw error;
  }
  return totals;
}

async function projectIdFor(client, q, projectKey) {
  const row = (await client.query(`SELECT id FROM ${q}.projects WHERE key = $1`, [projectKey])).rows[0];
  if (!row) throw new CommandError(1, 'project-not-found', 'No such project.');
  return row.id;
}

/** Coverage per project and source, failures by code, other-version rows, sizes, version and fingerprint. Read-only. */
export async function indexStatus(pool, schema, { projectKey = null } = {}) {
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
    const projectId = projectKey ? await projectIdFor(client, q, projectKey) : null;
    const attempts = (source, alias) => `(SELECT count(DISTINCT f.attempt_id) FROM ${q}.search_failures f
      WHERE f.index_version = $2 AND f.source = '${source}' AND f.item_id = ${alias}.id)`;
    const rows = (await client.query(`WITH items AS (
        SELECT t.project_id, 'document'::text AS source, si.status, si.indexed_at, CASE WHEN si.item_id IS NULL THEN ${attempts('document', 'v')} ELSE 0 END AS attempts
        FROM ${q}.document_revisions v JOIN ${q}.documents d ON d.id = v.document_id JOIN ${q}.tasks t ON t.id = d.task_id
        LEFT JOIN ${q}.search_items si ON si.index_version = $2 AND si.source = 'document' AND si.item_id = v.id
        WHERE ($1::uuid IS NULL OR t.project_id = $1) AND ${VISIBLE}
        UNION ALL
        SELECT t.project_id, 'record', si.status, si.indexed_at, CASE WHEN si.item_id IS NULL THEN ${attempts('record', 'r')} ELSE 0 END
        FROM ${q}.records r JOIN ${q}.tasks t ON t.id = r.task_id
        LEFT JOIN ${q}.search_items si ON si.index_version = $2 AND si.source = 'record' AND si.item_id = r.id
        WHERE ($1::uuid IS NULL OR t.project_id = $1) AND r.event_type = ANY($3::text[]))
      SELECT p.key AS project, i.source, count(*)::int AS scope, count(*) FILTER (WHERE i.status = 'indexed')::int AS indexed,
        count(*) FILTER (WHERE i.status = 'skipped')::int AS skipped,
        count(*) FILTER (WHERE i.status IS NULL AND i.attempts >= $4)::int AS failed,
        count(*) FILTER (WHERE i.status IS NULL AND i.attempts < $4)::int AS backlog, max(i.indexed_at) AS last_indexed_at
      FROM items i JOIN ${q}.projects p ON p.id = i.project_id GROUP BY p.key, i.source ORDER BY p.key, i.source`,
    [projectId, VERSION, TYPES, MAX_FAILURES])).rows;
    const empty = () => ({ scope: 0, indexed: 0, skipped: 0, failed: 0, backlog: 0 });
    const projects = new Map();
    for (const { project, source, last_indexed_at: last, ...counts } of rows) {
      if (!projects.has(project)) projects.set(project, { project, documents: empty(), records: empty(), last_indexed_at: null });
      const entry = projects.get(project);
      entry[source === 'document' ? 'documents' : 'records'] = counts;
      if (last && (!entry.last_indexed_at || last > entry.last_indexed_at)) entry.last_indexed_at = last;
    }
    const failures = (await client.query(`SELECT code, count(*)::int AS attempts, count(DISTINCT (source, item_id))::int AS items
      FROM ${q}.search_failures WHERE index_version = $1 AND ($2::uuid IS NULL OR project_id = $2) GROUP BY code ORDER BY code`,
    [VERSION, projectId])).rows;
    const other = (await client.query(`SELECT (SELECT count(*)::int FROM ${q}.search_items WHERE index_version <> $1) AS items,
      (SELECT count(*)::int FROM ${q}.search_chunks WHERE index_version <> $1) AS chunks,
      (SELECT count(*)::int FROM ${q}.search_failures WHERE index_version <> $1) AS failures`, [VERSION])).rows[0];
    const sizes = {};
    for (const table of ['search_items', 'search_failures', 'search_chunks', 'document_revisions']) {
      sizes[table] = (await client.query(`SELECT pg_relation_size(c.oid) AS heap_bytes,
          COALESCE(pg_total_relation_size(NULLIF(c.reltoastrelid, 0)), 0) AS toast_bytes, pg_indexes_size(c.oid) AS index_bytes,
          pg_total_relation_size(c.oid) AS total_bytes
        FROM pg_class c WHERE c.oid = to_regclass($1)`, [q + '.' + table])).rows[0] ?? null;
    }
    for (const index of ['search_chunks_fts_idx', 'search_chunks_lit_idx', 'search_chunks_scope_idx', 'search_items_project_idx']) {
      sizes[index] = (await client.query('SELECT pg_relation_size(to_regclass($1)) AS bytes', [q + '.' + index])).rows[0]?.bytes ?? null;
    }
    const all = [...projects.values()];
    const last = all.map(entry => entry.last_indexed_at).filter(Boolean).sort().at(-1) ?? null;
    return { ok: true, command: 'search-index status', schema, index_version: VERSION, fingerprint: indexFingerprint(),
      last_indexed_at: last, projects: all, failures_by_code: failures, other_versions: other, sizes };
  }, { readOnly: true });
}

/** Delete every row of other index versions. */
export async function pruneVersions(pool, schema) {
  const q = quoteIdent(schema);
  const deleted = await transaction(pool, async client => {
    const out = {};
    for (const table of ['search_chunks', 'search_items', 'search_failures']) {
      out[table.slice('search_'.length)] = (await client.query(`DELETE FROM ${q}.${table} WHERE index_version <> $1`, [VERSION])).rowCount;
    }
    return out;
  });
  return { ok: true, command: 'search-index prune', schema, index_version: VERSION, deleted };
}

/** Delete the current version's rows for one project (projectKey) or for all projects (all). Follow with search-index run. */
export async function resetIndex(pool, schema, { projectKey = null, all = false } = {}) {
  if (Boolean(all) === Boolean(projectKey)) throw new CommandError(2, 'usage', 'Pass exactly one of --project or --all.');
  const q = quoteIdent(schema);
  const deleted = await transaction(pool, async client => {
    const projectId = all ? null : await projectIdFor(client, q, projectKey);
    const out = {};
    for (const table of ['search_chunks', 'search_items', 'search_failures']) {
      out[table.slice('search_'.length)] = (await client.query(`DELETE FROM ${q}.${table} WHERE index_version = $1 AND ($2::uuid IS NULL OR project_id = $2)`,
        [VERSION, projectId])).rowCount;
    }
    return out;
  });
  return { ok: true, command: 'search-index reset', schema, index_version: VERSION, scope: all ? 'all' : 'project', deleted,
    next: 'Run search-index run to rebuild.' };
}

/** Rollback of migration 0003 under the migration lock: drop the search objects and its schema_migrations row. */
export async function uninstallSearch(pool, schema) {
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await advisoryXactLock(client, migrationLockKey(schema));
    const applied = await readApplied(client, schema);
    if (applied === null) throw new CommandError(3, 'schema-not-migrated', 'The audit schema is not migrated.');
    if (applied.some(row => row.version > 3)) throw new CommandError(1, 'search-uninstall-refused', 'A migration above version 3 is applied.');
    await client.query(`DROP TABLE IF EXISTS ${q}.search_chunks, ${q}.search_failures, ${q}.search_items`);
    await client.query(`DROP TEXT SEARCH CONFIGURATION IF EXISTS ${q}.kordrun_search`);
    const removed = (await client.query(`DELETE FROM ${q}.schema_migrations WHERE version = 3`)).rowCount === 1;
    return { ok: true, command: 'search-index uninstall', schema, migration_removed: removed, current_version: 2 };
  });
}

/**
 * The in-service indexer (plan D7): kicks go into a pending set (capped; overflow falls back to a backlog pass), a single loop
 * drains it, then runs bounded backlog passes while a backlog is suspected. One catch-up shares one attempt ID and one set of
 * unresolved items, so each item gets at most one attempt per catch-up. No idle timer. After a transient error (or any
 * unexpected error) there are at most three one-off unref'd retries (30 s, 120 s, 600 s; log 'search-index-transient' with
 * retry_in_ms). When a fourth consecutive pass fails the indexer is exhausted: it logs 'search-index-retry-exhausted' once and
 * runs again only after kick() or start(); a successful pass resets the schedule. Returns {start(), kick({revisions, records}),
 * idle(), stop()}.
 */
export function createIndexer({ pool, schema, logger, preparer, enabled = true }) {
  const pending = new Map();
  let backlogSuspected = false, running = null, stopped = false, retryTimer = null, retries = 0;
  let exhausted = false, exhaustionLogged = false, catchup = null;
  const log = (level, event, fields = {}) => { try { logger?.[level]?.(event, fields); } catch { /* never fails indexing */ } };

  const succeeded = () => { retries = 0; exhausted = false; exhaustionLogged = false; };

  const scheduleRetry = () => {
    backlogSuspected = true;
    if (stopped || retryTimer) return;
    if (retries >= RETRY_DELAYS_MS.length) {
      exhausted = true; // no automatic re-run until kick(), start() or a successful pass
      if (!exhaustionLogged) { exhaustionLogged = true; log('warn', 'search-index-retry-exhausted', { retries }); }
      return;
    }
    const delay = RETRY_DELAYS_MS[retries++];
    log('warn', 'search-index-transient', { retry_in_ms: delay });
    retryTimer = setTimeout(() => { retryTimer = null; ensureLoop(); }, delay);
    retryTimer.unref?.();
  };

  async function loop() {
    while (!stopped) {
      if (pending.size) {
        const items = [];
        for (const [key, item] of pending) {
          pending.delete(key);
          items.push(item);
          if (items.length >= KICK_ITEMS) break;
        }
        const result = await indexItems(pool, schema, items, { preparer, attemptId: randomUUID() });
        if (result.transient) {
          for (const item of items) pending.set(item.source + ':' + item.id, item); // retried with the next pass
          scheduleRetry();
          return;
        }
        succeeded();
        if (result.indexed || result.skipped || result.failed) {
          log('info', 'search-index-batch', { indexed: result.indexed, skipped: result.skipped, failed: result.failed, already: result.already });
        }
      } else if (backlogSuspected) {
        catchup ??= { unresolved: new Set(), attemptId: randomUUID() };
        const result = await indexPending(pool, schema, { limit: BACKLOG_LIMIT, preparer, ...catchup });
        if (result.transient) { scheduleRetry(); return; }
        succeeded();
        if (result.indexed || result.skipped || result.failed) {
          log('info', 'search-index-backlog', { indexed: result.indexed, skipped: result.skipped, failed: result.failed, backlog: result.backlog_remaining });
        }
        // backlog_remaining is counted only when the selection came back empty: this catch-up is complete. What remains are
        // items that failed during it; they get their next attempt in the next catch-up (restart or overflow).
        if (result.backlog_remaining !== null) { backlogSuspected = false; catchup = null; }
        await new Promise(resolve => setImmediate(resolve));
      } else return;
    }
  }

  function ensureLoop() {
    if (!enabled || stopped || running || retryTimer || exhausted) return;
    running = loop().catch(error => {
      log('warn', 'search-index-error', { db: mapDbError(error) });
      scheduleRetry();
    }).finally(() => {
      running = null;
      if (pending.size || backlogSuspected) ensureLoop();
    });
  }

  return {
    start() {
      if (!enabled || stopped) return;
      backlogSuspected = true; // startup catch-up
      exhausted = false;
      ensureLoop();
    },
    kick({ revisions = [], records = [] } = {}) {
      if (!enabled || stopped) return;
      for (const [source, ids] of [['document', revisions], ['record', records]]) {
        for (const id of ids ?? []) if (typeof id === 'string') pending.set(source + ':' + id, { source, id });
      }
      if (pending.size > PENDING_CAP) { pending.clear(); backlogSuspected = true; }
      // A new kick is also the next chance after a transient error: do not wait for the one-off retry, and leave exhaustion.
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      exhausted = false;
      ensureLoop();
    },
    async idle() {
      while (running) await running.catch(() => {});
    },
    async stop() {
      stopped = true;
      if (retryTimer) { clearTimeout(retryTimer); retryTimer = null; }
      while (running) await running.catch(() => {});
    },
  };
}
