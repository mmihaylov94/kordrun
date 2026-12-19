#!/usr/bin/env node
// Kordrun central audit: migrate [--status] | serve | credential issue|revoke|list | search-index status|run|prune|reset|uninstall.
// Not shipped, not published.
// Exit codes: 0 ok, 1 refused or failed, 2 usage, 3 precondition (configuration, schema drift, roles).
// stdout: one JSON document. stderr: JSON-line logs. Neither ever carries the database host, port, user, name,
// passwords, password-file or credential-file paths, or credential secrets.
import { parseArgs } from 'node:util';
import { scrubPgEnv, unencryptedRemote } from '../lib/pg-config.mjs';

// pg falls back to PG* variables for falsy settings and to pgpass without a password: remove them before pg can load.
scrubPgEnv(process.env);

const { CommandError, mapDbError } = await import('../lib/errors.mjs');
const { createLogger } = await import('../lib/log.mjs');
const { asPrecondition, loadSettings, passwordReader } = await import('../lib/config.mjs');
const { createPool, endPool } = await import('../lib/db.mjs');

const logger = createLogger();
const USAGE = 'Usage: kordrun-audit.mjs migrate [--status] | serve [--listen-host <h>] [--listen-port <n>] [--search-indexer on|off] ' +
  '[--search-prepare-timeout-seconds <n>] | ' +
  'credential issue --project <key> --label <text> --out <abs file> [--repository <owner/name>] [--scope sync|audit:read] | ' +
  'credential enable-review --project <key> --service-url <url> --out <abs file> | credential disable-review --project <key> | ' +
  'credential revoke --key-id <id> --reason <text> | credential list --project <key> | ' +
  'search-index status [--project <key>] | search-index run [--project <key>] [--source all|document|record] [--limit <n>] ' +
  '[--max-minutes <n>] [--retry-failed] [--prepare-timeout-seconds <n>] | search-index prune | search-index reset --project <key> | --all | ' +
  'search-index uninstall --confirm-schema <name>  (common: --schema <name>)';

// serve prints one compact line (a readiness signal for supervisors); the other commands print indented JSON.
const print = (value, compact = false) => process.stdout.write(JSON.stringify(value, null, compact ? 0 : 2) + '\n');
const fail = (exitCode, code, message, details = null) => { throw new CommandError(exitCode, code, message, details); };

function parse(argv) {
  const [command, ...rest] = argv;
  let sub = null;
  let args = rest;
  if (command === 'credential' || command === 'search-index') { sub = rest[0] ?? null; args = rest.slice(1); }
  const options = {
    schema: { type: 'string' }, status: { type: 'boolean' }, 'listen-host': { type: 'string' }, 'listen-port': { type: 'string' },
    'service-url': { type: 'string' },
    project: { type: 'string' }, label: { type: 'string' }, out: { type: 'string' }, repository: { type: 'string' },
    'key-id': { type: 'string' }, reason: { type: 'string' }, help: { type: 'boolean' }, scope: { type: 'string' },
    'search-indexer': { type: 'string' }, 'search-prepare-timeout-seconds': { type: 'string' }, source: { type: 'string' },
    limit: { type: 'string' }, 'max-minutes': { type: 'string' }, 'retry-failed': { type: 'boolean' },
    'prepare-timeout-seconds': { type: 'string' }, all: { type: 'boolean' }, 'confirm-schema': { type: 'string' },
  };
  let values;
  try { ({ values } = parseArgs({ args, options, strict: true, allowPositionals: false })); } catch {
    fail(2, 'usage', USAGE);
  }
  const allowed = {
    migrate: ['schema', 'status'], serve: ['schema', 'listen-host', 'listen-port', 'search-indexer', 'search-prepare-timeout-seconds'],
    'credential issue': ['schema', 'project', 'label', 'out', 'repository', 'scope'], 'credential revoke': ['schema', 'key-id', 'reason'],
    'credential list': ['schema', 'project'],
    'credential enable-review': ['schema', 'project', 'service-url', 'out'], 'credential disable-review': ['schema', 'project'],
    'search-index status': ['schema', 'project'],
    'search-index run': ['schema', 'project', 'source', 'limit', 'max-minutes', 'retry-failed', 'prepare-timeout-seconds'],
    'search-index prune': ['schema'], 'search-index reset': ['schema', 'project', 'all'],
    'search-index uninstall': ['schema', 'confirm-schema'],
  };
  const name = command === 'credential' || command === 'search-index' ? command + ' ' + sub : command;
  if (values.help || !allowed[name]) fail(2, 'usage', USAGE);
  if (Object.keys(values).some(key => !allowed[name].includes(key))) fail(2, 'usage', USAGE);
  const required = { 'credential issue': ['project', 'label', 'out'], 'credential revoke': ['key-id', 'reason'], 'credential list': ['project'],
    'credential enable-review': ['project', 'service-url', 'out'], 'credential disable-review': ['project'],
    'search-index uninstall': ['confirm-schema'] }[name] ?? [];
  if (required.some(key => values[key] === undefined)) fail(2, 'usage', USAGE);
  if (name === 'search-index reset' && (values.project === undefined) === (values.all !== true)) fail(2, 'usage', 'Pass exactly one of --project or --all.');
  const bounded = (key, min, max) => {
    if (values[key] === undefined) return undefined;
    if (!/^[0-9]{1,9}$/.test(values[key]) || Number(values[key]) < min || Number(values[key]) > max) fail(2, 'usage', '--' + key + ' must be ' + min + '-' + max + '.');
    return Number(values[key]);
  };
  if (values['search-indexer'] !== undefined && !['on', 'off'].includes(values['search-indexer'])) fail(2, 'usage', '--search-indexer must be on or off.');
  if (values.source !== undefined && !['all', 'document', 'record'].includes(values.source)) fail(2, 'usage', '--source must be all, document or record.');
  const search = {
    indexer: values['search-indexer'] ?? 'on',
    servePrepareSeconds: bounded('search-prepare-timeout-seconds', 1, 600),
    prepareSeconds: bounded('prepare-timeout-seconds', 1, 600),
    limit: bounded('limit', 1, 100000000),
    maxMinutes: bounded('max-minutes', 1, 10080),
  };
  let listenPort;
  if (values['listen-port'] !== undefined) {
    if (!/^[0-9]{1,5}$/.test(values['listen-port']) || Number(values['listen-port']) < 1 || Number(values['listen-port']) > 65535) {
      fail(2, 'usage', '--listen-port must be 1-65535.');
    }
    listenPort = Number(values['listen-port']);
  }
  return { name, values, search, flags: { schema: values.schema, listenHost: values['listen-host'], listenPort } };
}

async function withPool(settings, role, fn, options = {}) {
  let pool;
  try {
    pool = await createPool(settings.database, role, { readPassword: passwordReader(settings.platform), onError: error => logger.warn('database-idle-error', { db: mapDbError(error) }), ...options });
  } catch (error) { throw asPrecondition(error); }
  try { return await fn(pool); } finally { await endPool(pool); }
}

function warningsFor(settings) {
  if (!unencryptedRemote(settings.database)) return [];
  logger.warn('database-connection-unencrypted', { message: 'sslmode disable with a non-loopback database host.' });
  return ['database-connection-unencrypted'];
}

async function serve(settings, search) {
  const { bindPolicy, createHandler, listen, startupChecks } = await import('../lib/service.mjs');
  const { tls } = bindPolicy(settings.service);
  const warnings = warningsFor(settings);
  const appPool = max => createPool(settings.database, 'app', { readPassword: passwordReader(settings.platform), max,
    onError: error => logger.warn('database-idle-error', { db: mapDbError(error) }) });
  let pool, indexPool = null, preparer = null, indexer = null;
  try {
    pool = await appPool(8);
    // The search indexer has its own single-connection pool, so indexing never takes request connections.
    if (search.indexer === 'on') indexPool = await appPool(1);
  } catch (error) { await endPool(pool); throw asPrecondition(error); }
  let server;
  const stopIndexer = async () => {
    await indexer?.stop();
    await preparer?.close();
  };
  try {
    const checks = await startupChecks(pool, settings.database.schema);
    for (const warning of checks.warnings) logger.warn(warning, {});
    if (indexPool) {
      const { createPreparer } = await import('../lib/search-prepare.mjs');
      const { createIndexer } = await import('../lib/search-index.mjs');
      preparer = createPreparer(search.servePrepareSeconds ? { timeoutMs: search.servePrepareSeconds * 1000 } : {});
      indexer = createIndexer({ pool: indexPool, schema: settings.database.schema, logger, preparer });
    }
    const handler = createHandler({ pool, schema: settings.database.schema, schemaVersion: checks.schemaVersion, logger, indexer });
    const started = await listen({ handler, tls, host: settings.service.listen_host, port: settings.service.listen_port });
    server = started.server;
    logger.info('service-listening', { listen_port: started.port, tls: Boolean(tls), schema_version: checks.schemaVersion, search_indexer: search.indexer });
    print({ ok: true, command: 'serve', status: 'listening', listen_port: started.port, tls: Boolean(tls), schema_version: checks.schemaVersion,
      warnings: [...warnings, ...checks.warnings] }, true);
    indexer?.start(); // startup catch-up
  } catch (error) {
    await stopIndexer();
    await endPool(indexPool);
    await endPool(pool);
    throw error;
  }
  await new Promise(resolve => {
    const stop = signal => {
      logger.info('service-stopping', { signal });
      server.close(() => resolve());
      server.closeAllConnections?.();
    };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
  });
  // The indexer finishes its current batch before any pool ends.
  await stopIndexer();
  await endPool(indexPool);
  await endPool(pool);
  logger.info('service-stopped', {});
}

async function searchIndex(settings, name, values, search) {
  const schema = settings.database.schema;
  const index = await import('../lib/search-index.mjs');
  if (name === 'search-index uninstall' && values['confirm-schema'] !== schema) {
    fail(2, 'usage', '--confirm-schema must name the configured schema.');
  }
  if (name !== 'search-index run') {
    const result = await withPool(settings, 'migrator', pool => {
      if (name === 'search-index status') return index.indexStatus(pool, schema, { projectKey: values.project ?? null });
      if (name === 'search-index prune') return index.pruneVersions(pool, schema);
      if (name === 'search-index reset') return index.resetIndex(pool, schema, { projectKey: values.project ?? null, all: values.all === true });
      return index.uninstallSearch(pool, schema);
    }, { max: 1, statementTimeoutMs: 600000 });
    print(result);
    return 0;
  }
  const { createPreparer } = await import('../lib/search-prepare.mjs');
  const { quoteIdent } = await import('../lib/db.mjs');
  const preparer = createPreparer(search.prepareSeconds ? { timeoutMs: search.prepareSeconds * 1000 } : {});
  const started = Date.now();
  try {
    const result = await withPool(settings, 'migrator', async pool => {
      let projectId = null;
      if (values.project !== undefined) {
        const client = await pool.connect();
        try {
          projectId = (await client.query(`SELECT id FROM ${quoteIdent(schema)}.projects WHERE key = $1`, [values.project])).rows[0]?.id ?? null;
        } finally { client.release(); }
        if (!projectId) fail(1, 'project-not-found', 'No such project.');
      }
      let batches = 0;
      const pass = await index.indexPending(pool, schema, { projectId, source: values.source ?? 'all', limit: search.limit ?? Infinity,
        retryFailed: values['retry-failed'] === true, deadline: search.maxMinutes ? started + search.maxMinutes * 60000 : null, preparer,
        onBatch: counts => { batches += 1; logger.info('search-index-batch', { batch: batches, ...counts }); } });
      if (!pass.transient) {
        // A pass stopped by --limit or --max-minutes did not count the rest; the operator still gets the number once.
        if (pass.backlog_remaining === null) {
          pass.backlog_remaining = await index.countBacklog(pool, schema, { projectId, source: values.source ?? 'all',
            retryFailed: values['retry-failed'] === true });
        }
        const client = await pool.connect();
        try {
          const q = quoteIdent(schema);
          await client.query(`ANALYZE ${q}.search_items, ${q}.search_failures, ${q}.search_chunks`);
        } finally { client.release(); }
      }
      return pass;
    }, { max: 1, statementTimeoutMs: 600000 });
    const { transient, ...counts } = result;
    if (transient) {
      print({ ok: false, error: 'search-index-transient', message: 'A transient database error stopped the pass; run it again.', details: counts });
      return 1;
    }
    print({ ok: true, command: 'search-index run', ...counts, seconds: Math.round((Date.now() - started) / 100) / 10 });
    return 0;
  } finally {
    await preparer.close();
  }
}

async function main(argv) {
  const { name, values, search, flags } = parse(argv);
  const settings = loadSettings({ flags });
  const schema = settings.database.schema;
  if (name === 'serve') return serve(settings, search);
  if (name.startsWith('search-index ')) return searchIndex(settings, name, values, search);
  const { migrate, migrationStatus } = await import('../lib/migrate.mjs');
  const appRole = settings.database.app_user;
  if (name === 'migrate') {
    if (typeof appRole !== 'string' || !appRole) fail(3, 'settings-missing', 'The configured app role user is missing.');
    const warnings = warningsFor(settings);
    const options = { schema, appRole, databaseName: settings.database.name, warnings };
    const result = await withPool(settings, 'migrator', pool => (values.status ? migrationStatus(pool, options) : migrate(pool, options)), { max: 1, statementTimeoutMs: 600000 });
    print(result);
    return result.ok ? 0 : 3;
  }
  if (name === 'credential enable-review' || name === 'credential disable-review') {
    const { configureManager } = await import('../lib/review-access.mjs');
    const result = await withPool(settings, 'migrator', pool => configureManager(pool, {
      schema, appRole, project: values.project, out: values.out, serviceUrl: values['service-url'],
      disable: name === 'credential disable-review',
    }), { max: 1 });
    print(result);
    return 0;
  }
  const credentials = await import('../lib/credentials.mjs');
  const result = await withPool(settings, 'migrator', pool => {
    if (name === 'credential issue') return credentials.issueCredential(pool, { schema, project: values.project, label: values.label, out: values.out, repository: values.repository ?? null, scope: values.scope });
    if (name === 'credential revoke') return credentials.revokeCredential(pool, { schema, keyId: values['key-id'], reason: values.reason });
    return credentials.listCredentials(pool, { schema, project: values.project });
  }, { max: 1 });
  print(result);
  return 0;
}

try {
  process.exitCode = (await main(process.argv.slice(2))) ?? 0;
} catch (error) {
  if (error instanceof CommandError) {
    logger.error('command-refused', { code: error.code });
    print({ ok: false, error: error.code, message: error.message, ...(error.details ? { details: error.details } : {}) });
    process.exitCode = error.exitCode;
  } else {
    const mapped = mapDbError(error);
    logger.error('command-failed', { db: mapped });
    const precondition = mapped.code === 'db-auth-failed' || mapped.code === 'db-unavailable' || mapped.code === 'db-tls-failed';
    print({ ok: false, error: mapped.code, message: precondition ? 'The configured database could not be used.' : 'The command failed.',
      details: { sqlstate: mapped.sqlstate, constraint: mapped.constraint } });
    process.exitCode = precondition ? 3 : 1;
  }
}
