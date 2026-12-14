#!/usr/bin/env node
// Kordrun central audit: migrate [--status] | serve | credential issue|revoke|list. Not shipped, not published.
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
const USAGE = 'Usage: kordrun-audit.mjs migrate [--status] | serve [--listen-host <h>] [--listen-port <n>] | ' +
  'credential issue --project <key> --label <text> --out <abs file> [--repository <owner/name>] [--scope sync|audit:read] | ' +
  'credential revoke --key-id <id> --reason <text> | credential list --project <key>  (common: --schema <name>)';

// serve prints one compact line (a readiness signal for supervisors); the other commands print indented JSON.
const print = (value, compact = false) => process.stdout.write(JSON.stringify(value, null, compact ? 0 : 2) + '\n');
const fail = (exitCode, code, message, details = null) => { throw new CommandError(exitCode, code, message, details); };

function parse(argv) {
  const [command, ...rest] = argv;
  let sub = null;
  let args = rest;
  if (command === 'credential') { sub = rest[0] ?? null; args = rest.slice(1); }
  const options = {
    schema: { type: 'string' }, status: { type: 'boolean' }, 'listen-host': { type: 'string' }, 'listen-port': { type: 'string' },
    project: { type: 'string' }, label: { type: 'string' }, out: { type: 'string' }, repository: { type: 'string' },
    'key-id': { type: 'string' }, reason: { type: 'string' }, help: { type: 'boolean' }, scope: { type: 'string' },
  };
  let values;
  try { ({ values } = parseArgs({ args, options, strict: true, allowPositionals: false })); } catch {
    fail(2, 'usage', USAGE);
  }
  const allowed = {
    migrate: ['schema', 'status'], serve: ['schema', 'listen-host', 'listen-port'],
    'credential issue': ['schema', 'project', 'label', 'out', 'repository', 'scope'], 'credential revoke': ['schema', 'key-id', 'reason'],
    'credential list': ['schema', 'project'],
  };
  const name = command === 'credential' ? 'credential ' + sub : command;
  if (values.help || !allowed[name]) fail(2, 'usage', USAGE);
  if (Object.keys(values).some(key => !allowed[name].includes(key))) fail(2, 'usage', USAGE);
  const required = { 'credential issue': ['project', 'label', 'out'], 'credential revoke': ['key-id', 'reason'], 'credential list': ['project'] }[name] ?? [];
  if (required.some(key => values[key] === undefined)) fail(2, 'usage', USAGE);
  let listenPort;
  if (values['listen-port'] !== undefined) {
    if (!/^[0-9]{1,5}$/.test(values['listen-port']) || Number(values['listen-port']) < 1 || Number(values['listen-port']) > 65535) {
      fail(2, 'usage', '--listen-port must be 1-65535.');
    }
    listenPort = Number(values['listen-port']);
  }
  return { name, values, flags: { schema: values.schema, listenHost: values['listen-host'], listenPort } };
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

async function serve(settings) {
  const { bindPolicy, createHandler, listen, startupChecks } = await import('../lib/service.mjs');
  const { tls } = bindPolicy(settings.service);
  const warnings = warningsFor(settings);
  let pool;
  try {
    pool = await createPool(settings.database, 'app', { readPassword: passwordReader(settings.platform), max: 8,
      onError: error => logger.warn('database-idle-error', { db: mapDbError(error) }) });
  } catch (error) { throw asPrecondition(error); }
  let server;
  try {
    const checks = await startupChecks(pool, settings.database.schema);
    for (const warning of checks.warnings) logger.warn(warning, {});
    const handler = createHandler({ pool, schema: settings.database.schema, schemaVersion: checks.schemaVersion, logger });
    const started = await listen({ handler, tls, host: settings.service.listen_host, port: settings.service.listen_port });
    server = started.server;
    logger.info('service-listening', { listen_port: started.port, tls: Boolean(tls), schema_version: checks.schemaVersion });
    print({ ok: true, command: 'serve', status: 'listening', listen_port: started.port, tls: Boolean(tls), schema_version: checks.schemaVersion,
      warnings: [...warnings, ...checks.warnings] }, true);
  } catch (error) {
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
  await endPool(pool);
  logger.info('service-stopped', {});
}

async function main(argv) {
  const { name, values, flags } = parse(argv);
  const settings = loadSettings({ flags });
  const schema = settings.database.schema;
  if (name === 'serve') return serve(settings);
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
