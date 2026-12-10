// Dependency-free hash and path rules shared by the task recorder, the offline audit sync and the private audit service.
// Not a collector app file. Keep it free of imports other than node: built-ins.
import { createHash } from 'node:crypto';

export const EVIDENCE_ALGORITHM = 'sha256-utf8-lf-v1';
const decoder = () => new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** Lowercase hex sha256 of the raw bytes (a Buffer, Uint8Array or string, strings hashed as UTF-8). */
export function sha256Raw(value) { return createHash('sha256').update(value).digest('hex'); }

/** True when the bytes are valid UTF-8 (a BOM is allowed and kept). */
export function isUtf8(value) {
  try { decoder().decode(typeof value === 'string' ? Buffer.from(value, 'utf8') : value); return true; } catch { return false; }
}

/**
 * sha256-utf8-lf-v1: the bytes decoded as strict UTF-8 (BOM kept), CRLF normalized to LF, hashed as UTF-8.
 * Returns null when the bytes are not valid UTF-8. This is exactly the task recorder's evidence algorithm.
 */
export function sha256Utf8Lf(value) {
  let content;
  try { content = typeof value === 'string' ? value : decoder().decode(value); } catch { return null; }
  return sha256Raw(content.replaceAll('\r\n', '\n'));
}

/**
 * A safe task-relative path: '/'-separated, no empty, '.' or '..' segment, no backslash, colon or NUL, no segment ending in
 * a dot or space, no Windows reserved device name, at most 1024 characters.
 */
export const pathOK = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 &&
  !/[\\:\0]/.test(value) && value.split('/').every(part => part && part !== '.' && part !== '..' &&
    !/[. ]$/.test(part) && !/^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(part));

const isPlainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const nonEmptyText = value => typeof value === 'string' && value.length > 0;

/** Canonical JSON: object keys sorted, undefined as null. Used for the observation fallback of requestSourceKey. */
export function canonicalJson(value) {
  if (Array.isArray(value)) return '[' + value.map(canonicalJson).join(',') + ']';
  if (isPlainObject(value)) return '{' + Object.keys(value).sort().map(key => JSON.stringify(key) + ':' + canonicalJson(value[key])).join(',') + '}';
  return JSON.stringify(value ?? null);
}

/**
 * The request identity of a telemetry event, the same rules as the audit report: 'request:<request_id>' when request_id is a
 * non-empty string, else 'client:<client_request_id>' when that is, else null (a distinct observation).
 */
export function requestIdentity(event) {
  if (!isPlainObject(event)) return null;
  if (nonEmptyText(event.request_id)) return 'request:' + event.request_id;
  if (nonEmptyText(event.client_request_id)) return 'client:' + event.client_request_id;
  return null;
}

/**
 * The source key of a telemetry request row, shared by the sync client and the audit service:
 * sha256Raw(UTF-8 "kordrun-request-v1\n" + requestIdentity(event)) when the event has an identity, else the sha256 of the
 * whole canonical event (a distinct observation).
 */
export function requestSourceKey(event) {
  const identity = requestIdentity(event);
  return identity === null ? sha256Raw(canonicalJson(event)) : sha256Raw('kordrun-request-v1\n' + identity);
}

/**
 * Lock, takeover, break and temporary files written transiently by the recorder and runtime. They are never uploaded:
 * `*.lock`, `*.lock.break`, `*.takeover`, `*.tmp` and the runtime's atomic-write temporaries `<name>.tmp-<pid>-<suffix>`.
 */
export function isTransientAuditFile(path) {
  if (typeof path !== 'string') return false;
  const name = path.split('/').at(-1);
  return /\.(?:lock|lock\.break|takeover|tmp)$/.test(name) || /\.tmp-\d+-[a-z0-9]+$/.test(name);
}
