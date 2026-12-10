// Dependency-free: the explicit pg connection configuration and the PG* environment scrub.
// pg is never imported here; lib/db.mjs is the only module that loads it.
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';

/** Every environment key matching this pattern is removed before pg loads and before every pool is created. */
export const PG_ENV_PATTERN = /^PG/i;
/** Not matched by PG_ENV_PATTERN but read by the pinned pg (lib/index.js): forces the absent pg-native binding. */
export const PG_EXTRA_ENV_KEYS = Object.freeze(['NODE_PG_FORCE_NATIVE']);

/**
 * Environment fallbacks of the pinned pg 8.23.1 (lib/connection-parameters.js, lib/defaults.js, lib/client.js, lib/index.js).
 * pg reads PG<KEY> when the config value is falsy, so the scrub is the real protection; the config still sets each key.
 *   user -> PGUSER, database -> PGDATABASE, port -> PGPORT, host -> PGHOST, password -> PGPASSWORD,
 *   binary -> PGBINARY, options -> PGOPTIONS, client_encoding -> PGCLIENT_ENCODING, replication -> PGREPLICATION,
 *   application_name -> PGAPPNAME, sslnegotiation -> PGSSLNEGOTIATION, ssl (when undefined) -> PGSSLMODE,
 *   connect_timeout (when connectionTimeoutMillis is undefined) -> PGCONNECT_TIMEOUT,
 *   password === null -> pgpass (PGPASSFILE or ~/.pgpass); a non-empty password string means pgpass is never consulted,
 *   NODE_PG_FORCE_NATIVE -> pg-native.
 * defaults.js also reads USERNAME/USER for the default user; an explicit user makes that unused.
 */
export const PG_ENV_FALLBACKS = Object.freeze({
  user: 'PGUSER', database: 'PGDATABASE', port: 'PGPORT', host: 'PGHOST', password: 'PGPASSWORD', binary: 'PGBINARY',
  options: 'PGOPTIONS', client_encoding: 'PGCLIENT_ENCODING', replication: 'PGREPLICATION', application_name: 'PGAPPNAME',
  sslnegotiation: 'PGSSLNEGOTIATION', ssl: 'PGSSLMODE', connectionTimeoutMillis: 'PGCONNECT_TIMEOUT', passfile: 'PGPASSFILE',
});

/** Keys that buildPgConfig always sets explicitly (asserted by the unit test). */
export const PG_CONFIG_KEYS = Object.freeze([
  'host', 'port', 'database', 'user', 'password', 'ssl', 'binary', 'options', 'client_encoding', 'replication',
  'application_name', 'fallback_application_name', 'sslnegotiation', 'connectionTimeoutMillis', 'statement_timeout',
  'lock_timeout', 'query_timeout', 'idle_in_transaction_session_timeout', 'keepAlive', 'keepAliveInitialDelayMillis',
]);

export const SSL_MODES = Object.freeze(['verify-full', 'require', 'disable']);
export const ROLES = Object.freeze({ app: { user: 'app_user', password_file: 'app_password_file', label: 'the app role' },
  migrator: { user: 'migrator_user', password_file: 'migrator_password_file', label: 'the migrator role' } });

/** Remove PG* (case-insensitive) and NODE_PG_FORCE_NATIVE from env in place; returns the removed key names (never values). */
export function scrubPgEnv(env = process.env) {
  const removed = [];
  for (const key of Object.keys(env)) {
    if (PG_ENV_PATTERN.test(key) || PG_EXTRA_ENV_KEYS.includes(key)) { delete env[key]; removed.push(key); }
  }
  return removed;
}

export const isLoopbackHost = host => typeof host === 'string' &&
  (host === 'localhost' || host === '::1' || host === '[::1]' || /^127(?:\.\d{1,3}){3}$/.test(host));

export class ConfigError extends Error {
  constructor(code, message) { super(message); this.name = 'ConfigError'; this.code = code; }
}

/**
 * Build the complete pg configuration for one role. database: plain settings {host, port, name, sslmode, ca_file,
 * app_user, app_password_file, migrator_user, migrator_password_file}. readPassword(path) returns the password string.
 * Never returns connectionString. Messages carry labels only.
 */
export function buildPgConfig(database, role, { readPassword, readFile = readFileSync, statementTimeoutMs = 120000 } = {}) {
  const spec = ROLES[role];
  if (!spec) throw new ConfigError('settings-invalid', 'Unknown database role.');
  if (!database || typeof database !== 'object') throw new ConfigError('settings-missing', 'The database settings are missing.');
  const need = (value, label) => {
    if (typeof value !== 'string' || !value.trim()) throw new ConfigError('settings-missing', 'The configured ' + label + ' is missing.');
    return value;
  };
  const host = need(database.host, 'database host');
  const name = need(database.name, 'database name');
  const user = need(database[spec.user], spec.label + ' user');
  const passwordFile = need(database[spec.password_file], spec.label + ' password file');
  const port = database.port ?? 5432;
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new ConfigError('settings-invalid', 'The configured database port is invalid.');
  const sslmode = database.sslmode ?? 'verify-full';
  if (!SSL_MODES.includes(sslmode)) throw new ConfigError('settings-invalid', 'The configured sslmode is invalid.');
  if (typeof readPassword !== 'function') throw new ConfigError('settings-invalid', 'No password reader was supplied.');
  const password = readPassword(passwordFile, spec.label + ' password file');
  if (typeof password !== 'string' || password.length === 0) {
    throw new ConfigError('password-file-invalid', 'The ' + spec.label + ' password file is empty or unreadable.');
  }
  let ssl;
  if (sslmode === 'disable') ssl = false;
  else if (sslmode === 'require') ssl = { rejectUnauthorized: false };
  else {
    ssl = { rejectUnauthorized: true };
    if (database.ca_file) {
      try { ssl.ca = readFile(database.ca_file); } catch {
        throw new ConfigError('ca-file-invalid', 'The configured database CA file cannot be read.');
      }
    }
    // SNI must not carry an IP address (RFC 6066); pg sets servername itself only for host names.
    if (isIP(host) === 0) ssl.servername = host;
  }
  return {
    host, port, database: name, user, password, ssl,
    binary: false,
    // A non-empty value so PGOPTIONS is never consulted even without the scrub; also silences NOTICE chatter.
    options: '-c client_min_messages=warning',
    client_encoding: 'UTF8',
    // pg treats any falsy value as unset (PGREPLICATION, removed by the scrub); false states "no replication" explicitly.
    replication: false,
    application_name: 'kordrun-audit',
    fallback_application_name: 'kordrun-audit',
    sslnegotiation: 'postgres',
    connectionTimeoutMillis: 10000,
    statement_timeout: statementTimeoutMs,
    lock_timeout: 60000,
    query_timeout: statementTimeoutMs + 10000,
    idle_in_transaction_session_timeout: 120000,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10000,
  };
}

/** True when sslmode disable is combined with a non-loopback database host (logged once as database-connection-unencrypted). */
export const unencryptedRemote = database => (database?.sslmode ?? 'verify-full') === 'disable' && !isLoopbackHost(database?.host);
