// Dependency-free: database error mapping and the service's own error types.
// mapDbError keeps only {code, sqlstate, constraint}; message, detail, hint, where, query, parameters and addresses are dropped.

const SQLSTATE = /^[0-9A-Z]{5}$/;
const NETWORK_CODES = new Set(['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET', 'ENETUNREACH', 'EAI_AGAIN',
  'EPIPE', 'ECONNABORTED', 'EADDRNOTAVAIL']);
const TLS_CODES = new Set(['DEPTH_ZERO_SELF_SIGNED_CERT', 'SELF_SIGNED_CERT_IN_CHAIN', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE',
  'UNABLE_TO_GET_ISSUER_CERT', 'UNABLE_TO_GET_ISSUER_CERT_LOCALLY', 'CERT_HAS_EXPIRED', 'CERT_NOT_YET_VALID', 'CERT_UNTRUSTED',
  'CERT_REJECTED', 'CERT_SIGNATURE_FAILURE', 'ERR_TLS_CERT_ALTNAME_INVALID', 'HOSTNAME_MISMATCH']);
// Fixed pg messages (no addresses or values in them) that identify connection-level failures without an errno.
const UNAVAILABLE_MESSAGES = [/connection timeout/i, /timeout expired/i, /Connection terminated/i, /timeout exceeded when trying to connect/i];
const TLS_MESSAGES = [/does not support SSL/i, /SSL/, /certificate/i, /TLS/];

/** Map any error thrown by pg (or the network/TLS layer below it) to {code, sqlstate, constraint}. */
export function mapDbError(err) {
  const raw = err && typeof err === 'object' ? err : {};
  const errno = typeof raw.code === 'string' ? raw.code : null;
  const sqlstate = errno && SQLSTATE.test(errno) && !NETWORK_CODES.has(errno) ? errno : null;
  const constraint = sqlstate && typeof raw.constraint === 'string' && /^[A-Za-z0-9_]{1,63}$/.test(raw.constraint) ? raw.constraint : null;
  const message = typeof raw.message === 'string' ? raw.message : '';
  let code;
  if (sqlstate === '28P01' || sqlstate === '28000') code = 'db-auth-failed';
  else if (sqlstate === '42501') code = 'db-permission-denied';
  else if (sqlstate === 'P0001') code = 'db-append-only';
  else if (sqlstate && (sqlstate.startsWith('08') || sqlstate === '57P01' || sqlstate === '57P02' || sqlstate === '57P03')) code = 'db-unavailable';
  else if (sqlstate) code = 'db-error';
  else if (errno && NETWORK_CODES.has(errno)) code = 'db-unavailable';
  else if (errno && (TLS_CODES.has(errno) || errno.startsWith('ERR_TLS') || errno.startsWith('ERR_SSL') || errno.startsWith('CERT_'))) code = 'db-tls-failed';
  else if (UNAVAILABLE_MESSAGES.some(pattern => pattern.test(message))) code = 'db-unavailable';
  else if (TLS_MESSAGES.some(pattern => pattern.test(message))) code = 'db-tls-failed';
  else code = 'db-error';
  return { code, sqlstate, constraint };
}

/** HTTP status for a mapped database error: 503 when the database is unreachable, 500 otherwise. */
export const dbErrorStatus = mapped => (mapped.code === 'db-unavailable' ? 503 : 500);

/** A refusal carried to the HTTP layer: {error, message, details} with a status code. Messages never hold secrets. */
export class HttpError extends Error {
  constructor(status, code, message, details = null) {
    super(message); this.name = 'HttpError'; this.status = status; this.code = code; this.details = details;
  }
}

/** A command refusal carried to the CLI: exit 1 (refused/failed) or 3 (precondition). Messages use labels only. */
export class CommandError extends Error {
  constructor(exitCode, code, message, details = null) {
    super(message); this.name = 'CommandError'; this.exitCode = exitCode; this.code = code; this.details = details;
  }
}
