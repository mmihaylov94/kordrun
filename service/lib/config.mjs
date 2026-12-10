// Dependency-free: service settings, read only through the root audit-central-config module (never machine.json).
import { homedir } from 'node:os';
import { AUDIT_CENTRAL_INVALID, readSecretFile, resolveAuditCentral } from '../../tools/workflow/audit-central-config.mjs';
import { CommandError } from './errors.mjs';
import { ConfigError } from './pg-config.mjs';

export const SCHEMA_PATTERN = /^[a-z_][a-z0-9_]{0,62}$/;
export const DEFAULT_SCHEMA = 'kordrun_audit';
export const DEFAULT_LISTEN_HOST = '127.0.0.1';
export const DEFAULT_LISTEN_PORT = 4330;
const DATABASE_KEYS = ['host', 'port', 'name', 'schema', 'sslmode', 'ca_file', 'app_user', 'app_password_file', 'migrator_user', 'migrator_password_file'];
const SERVICE_KEYS = ['listen_host', 'listen_port', 'tls_cert_file', 'tls_key_file'];

// Leaves are {value, source}; tolerate a plain value as well.
const leaf = node => (node && typeof node === 'object' && !Array.isArray(node) && Object.hasOwn(node, 'value') ? node.value : node) ?? null;
const pick = (group, keys) => Object.fromEntries(keys.map(key => [key, leaf(group?.[key])]));

export function validateSchemaName(schema) {
  if (typeof schema !== 'string' || !SCHEMA_PATTERN.test(schema)) {
    throw new CommandError(3, 'schema-invalid', 'The schema name must match ^[a-z_][a-z0-9_]{0,62}$.');
  }
  return schema;
}

/** Labels-only view of the settings diagnostics (code, source label, pointer, problem); never values. */
const diagnosticsView = error => (Array.isArray(error?.diagnostics)
  ? error.diagnostics.slice(0, 20).map(item => ({ code: item.code ?? null, source: item.source ?? null, pointer: item.pointer ?? null, problem: item.problem ?? null }))
  : []);

/**
 * Resolve the settings: {file:{present, source}, database:{...}, service:{...}, platform} with plain values.
 * flags: {schema, listenHost, listenPort} take precedence over the file (passed to resolveAuditCentral as flag leaves).
 */
export function loadSettings({ env = process.env, platform = process.platform, home = homedir(), flags = {} } = {}) {
  if (flags.schema !== undefined) validateSchemaName(flags.schema);
  const dotted = {};
  if (flags.schema !== undefined) dotted['database.schema'] = flags.schema;
  if (flags.listenHost !== undefined) dotted['service.listen_host'] = flags.listenHost;
  if (flags.listenPort !== undefined) dotted['service.listen_port'] = flags.listenPort;
  let resolved;
  try {
    resolved = resolveAuditCentral({ env, platform, home, flags: dotted });
  } catch (error) {
    const details = { diagnostics: diagnosticsView(error) };
    if (error?.code === AUDIT_CENTRAL_INVALID) throw new CommandError(3, 'audit-central-invalid', 'The central audit settings are invalid.', details);
    throw new CommandError(3, 'audit-central-invalid', 'The central audit settings could not be resolved.');
  }
  const database = pick(resolved?.database, DATABASE_KEYS);
  const service = pick(resolved?.service, SERVICE_KEYS);
  database.schema = database.schema ?? DEFAULT_SCHEMA;
  database.sslmode = database.sslmode ?? 'verify-full';
  database.port = database.port ?? 5432;
  validateSchemaName(database.schema);
  service.listen_host = service.listen_host ?? DEFAULT_LISTEN_HOST;
  service.listen_port = service.listen_port ?? DEFAULT_LISTEN_PORT;
  const file = resolved?.file ?? {};
  return { file: { present: Boolean(file.path), source: file.source ?? null }, database, service, platform };
}

/**
 * Password reader for buildPgConfig: the shared secret-file rules (regular file, at most 4 KiB, outside repositories,
 * no group/other bits on POSIX). The error message names the label and the rule only.
 */
export function passwordReader(platform = process.platform) {
  return (path, label = 'a configured password file') => {
    try { return readSecretFile(path, { platform, label }); } catch (error) {
      const message = typeof error?.message === 'string' && error.message.startsWith(label) ? error.message : label + ' violates the password-file rules.';
      throw new ConfigError('password-file-invalid', message);
    }
  };
}

/** Convert a pg-config ConfigError into a precondition (exit 3). */
export function asPrecondition(error) {
  if (error instanceof ConfigError) return new CommandError(3, error.code, error.message);
  return error;
}
