// Kordrun CLI errors: one class carrying a stable machine reason, the component it belongs to and a sentence.
// Messages never contain absolute paths; callers build them from fixed text and sanitized values only.

import { lockDiagnostic } from '../workflow/owner-lock.mjs';

// Default component per reason (plan revision 2, section 2 "Full refusal reason list"). A few reasons exist in
// more than one component (content-changed, missing-files, unowned-files); the default is `release`, and plugin
// errors converted with fromPluginError() carry `plugin`.
const COMPONENTS = {
  usage: ['usage'],
  release: ['release-manifest-missing', 'release-manifest-invalid', 'release-mismatch', 'content-changed', 'missing-files', 'unowned-files',
    'tarball-too-large', 'tarball-sha256-mismatch', 'tarball-invalid', 'tarball-release-differs', 'release-not-retained', 'release-store-invalid',
    'no-previous-release'],
  compat: ['node-unsupported', 'management-schema-unsupported', 'incompatible-audit-layout', 'audit-store-unresolved', 'collector-install-schema-unsupported'],
  state: ['not-installed', 'state-invalid', 'use-update', 'use-rollback', 'pending-recovery', 'kordrun-locked'],
  plugin: ['config-home-relative', 'not-managed', 'link-target', 'metadata-invalid', 'identity-mismatch', 'artifact-invalid', 'different-version',
    'install-collision', 'plugin-unmanaged-version'],
  collector: ['collector-legacy-task', 'collector-unmanaged', 'collector-task-foreign', 'collector-hook-mismatch', 'collector-port-busy',
    'collector-stop-failed', 'collector-files-missing', 'collector-in-git-checkout', 'collector-unsupported-platform', 'version-mismatch'],
  guard: ['guard-default-location', 'guard-task-name', 'guard-port'],
};
export const REASON_COMPONENT = Object.freeze(Object.fromEntries(Object.entries(COMPONENTS).flatMap(([component, reasons]) => reasons.map(reason => [reason, component]))));
export const COMPONENT_NAMES = Object.freeze(Object.keys(COMPONENTS));

export function componentFor(reason) {
  return Object.hasOwn(REASON_COMPONENT, reason) ? REASON_COMPONENT[reason] : 'release';
}

/**
 * `new KordrunError(reason, message, component?)` or `new KordrunError({ reason, message, component? })`.
 * Fields: `reason` (stable token), `component` (defaults from the reason table), `message` (one sentence, no paths).
 */
export class KordrunError extends Error {
  constructor(reasonOrFields, message, component) {
    const fields = reasonOrFields !== null && typeof reasonOrFields === 'object' ? reasonOrFields : { reason: reasonOrFields, message, component };
    const reason = typeof fields.reason === 'string' && fields.reason ? fields.reason : 'usage';
    const text = typeof fields.message === 'string' && fields.message ? fields.message : reason;
    super(text, fields.cause !== undefined ? { cause: fields.cause } : undefined);
    this.name = 'KordrunError';
    this.reason = reason;
    if (fields.lock) this.lock = refusalLock(fields.lock);
    this.component = typeof fields.component === 'string' && fields.component ? fields.component : componentFor(reason);
  }
}

export const isKordrunError = value => value instanceof KordrunError;

/** Throws a KordrunError; the component defaults from the reason table. */
export function fail(reason, message, component) {
  throw new KordrunError(reason, message, component);
}

/** Converts a plugin-package.mjs error (`KordrunPluginError` with `reason` and `sentence`) into a plugin KordrunError. */
export function fromPluginError(error, prefix = '') {
  if (error instanceof KordrunError) return error;
  if (error?.name === 'KordrunPluginError' && typeof error.reason === 'string') {
    return new KordrunError({ reason: error.reason, component: error.reason === 'usage' ? 'usage' : 'plugin', message: prefix + (error.sentence ?? error.reason), cause: error });
  }
  return error;
}

// The operator's LockReport contains private identity and unlock data. Project only
// the diagnostic, including when a caller supplies an incomplete or older report.
const SCOPES = new Map([
  ['cli-prefix', 'CLI prefix'], ['codex-install', 'Codex installation'], ['management-home', 'management home'],
]);
const OPERATIONS = new Set([
  'client-status', 'client-doctor', 'client-plan', 'client-apply', 'client-rollback', 'client-recover',
  'codex-setup', 'codex-update', 'codex-remove', 'codex-rollback', 'codex-recover',
  'init', 'update', 'rollback', 'recover', 'remove', 'permissions-apply', 'permissions-remove',
  'service-start', 'service-stop', 'project-register', 'project-unregister', 'telemetry-setup', 'telemetry-revert',
]);

export function refusalLock(value, scope = value?.scope, operation = value?.operation) {
  return {
    scope: SCOPES.has(scope) ? scope : null,
    operation: OPERATIONS.has(operation) ? operation : null,
    ...lockDiagnostic(value),
  };
}

function lockMessage(lock, pid) {
  const { stage, code, reason, verdict, open_attempts: opens } = lock;
  const label = SCOPES.get(lock.scope) ?? 'operation';
  const attempts = opens > 0 ? opens + (opens === 1 ? ' exclusive open' : ' exclusive opens') : null;
  const facts = [...new Set([stage, lock.guard_stage, reason, lock.guard_reason, code, attempts].filter(Boolean))].join(', ');
  const prefix = (stage === 'owner-stat' ? 'Could not inspect the ' : 'Could not acquire the ') + label + ' lock' + (facts ? ' (' + facts + ')' : '') + '. ';
  const conflict = lock.unconfirmed ? 'Lock publication was not confirmed. ' : 'Recovery is blocked. ';
  if (reason === 'home-appeared') return prefix + 'The management home appeared during setup. Retry the command.';
  if (reason === 'lock-changed') return prefix + 'The lock changed during inspection. Retry shortly.';
  if (lock.blocked || lock.unconfirmed) {
    return prefix + conflict +
      (code ? 'Check permissions and open handles, then retry.' : 'Wait and retry. If this persists, check for unfinished operations.');
  }
  if (reason === 'fs-error' || code) return prefix + 'Check folder permissions and open handles, then retry.';
  if (verdict === 'live') {
    const holder = lock.scope === 'management-home' && Number.isSafeInteger(pid) && pid > 0 ? 'process ' + pid : 'the owner';
    return prefix + 'Kordrun treats ' + holder + ' as live. Wait for it to finish and retry.';
  }
  if (reason === 'invalid-record') return prefix + 'The record is invalid or incomplete. Wait and retry. If this persists, check the installation.';
  if (verdict === 'unverifiable' || verdict === 'unverified') {
    return prefix + 'The owner could not be verified. Check for active operations wherever this installation is shared before retrying.';
  }
  return prefix + 'Check for unfinished operations and retry.';
}

export function lockError(scope, operation, diagnostic, { pid, reason = 'kordrun-locked', component = 'state' } = {}) {
  const lock = refusalLock(diagnostic, scope, operation);
  return new KordrunError({ reason, component, message: lockMessage(lock, pid), lock });
}

/** A refusal with optional lock diagnostics for the CLI result's `refusals` array. */
export function toRefusal(error) {
  if (error instanceof KordrunError) return { component: error.component, reason: error.reason, message: error.message,
    ...(error.lock && { lock: refusalLock(error.lock) }) };
  const converted = fromPluginError(error);
  if (converted instanceof KordrunError) return toRefusal(converted);
  return null;
}
