// The ONLY module that imports pg. pg is loaded dynamically after the PG* scrub, and the scrub runs again before
// every pool is created. Configuration is explicit (buildPgConfig); never a connection string.
import { buildPgConfig, scrubPgEnv } from './pg-config.mjs';

let pgModule = null;
async function loadPg() {
  scrubPgEnv(process.env);
  if (!pgModule) {
    const imported = await import('pg');
    pgModule = imported.default ?? imported;
  }
  return pgModule;
}

export const quoteIdent = name => '"' + String(name).replaceAll('"', '""') + '"';

// int8 and numeric as numbers when exact, otherwise their text; timestamptz as ISO 8601 UTC strings.
function typeParsers(pg) {
  const toNumber = value => (value === null ? null : Number.isSafeInteger(Number(value)) || /^-?\d+\.\d+$/.test(value) ? Number(value) : value);
  const toIso = value => (value === null ? null : new Date(pg.types.getTypeParser(1184, 'text')(value)).toISOString());
  return {
    getTypeParser(oid, format) {
      if (format === 'text' || format === undefined) {
        if (oid === 20 || oid === 1700) return toNumber;
        if (oid === 1184) return toIso;
      }
      return pg.types.getTypeParser(oid, format);
    },
  };
}

/**
 * Create a pool for one role ('app' or 'migrator'). onError receives idle-client errors (callers log the mapped error).
 * Returns {query, connect, end}; connect() yields a pg client with release().
 */
export async function createPool(database, role, { readPassword, readFile, max = 4, onError = () => {}, statementTimeoutMs } = {}) {
  const pg = await loadPg();
  scrubPgEnv(process.env);
  const config = buildPgConfig(database, role, { readPassword, ...(readFile ? { readFile } : {}), ...(statementTimeoutMs ? { statementTimeoutMs } : {}) });
  const pool = new pg.Pool({ ...config, max, idleTimeoutMillis: 30000, allowExitOnIdle: false, types: typeParsers(pg) });
  pool.on('error', error => onError(error));
  return pool;
}

/** Run fn(client) inside BEGIN/COMMIT, rolling back on any error. options.readOnly starts a READ ONLY transaction. */
export async function transaction(pool, fn, { readOnly = false } = {}) {
  const client = await pool.connect();
  let broken = false;
  try {
    await client.query(readOnly ? 'BEGIN READ ONLY' : 'BEGIN');
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (error) {
    try { await client.query('ROLLBACK'); } catch { broken = true; }
    throw error;
  } finally {
    client.release(broken);
  }
}

/** Transaction-scoped advisory lock on hashtextextended(key, 0). */
export async function advisoryXactLock(client, key) {
  await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1::text, 0))', [key]);
}

/** Close a pool, ignoring errors from already-broken connections. */
export async function endPool(pool) {
  try { await pool?.end(); } catch { /* already closed */ }
}
