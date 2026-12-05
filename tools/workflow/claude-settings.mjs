// Explicit, revertible user-level Claude telemetry settings for the background collector.
// Never prints or records foreign values: conflicts are key names, and the key record holds only the values
// setup itself writes. No byte backup of settings.json is ever made.
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { telemetryEnv } from './agent-audit.mjs';
import { pathKey } from './audit-store.mjs';

export const MANAGED_KEYS = Object.freeze(Object.keys(telemetryEnv(1)));
export const PENDING_UPDATE_WARNING = 'A previous telemetry setup update did not complete; rerun telemetry setup or telemetry revert.';
const MAX_SETTINGS = 1024 * 1024;
const telemetryKey = key => key === 'CLAUDE_CODE_ENABLE_TELEMETRY' || key.startsWith('OTEL_');
const plainObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const fail = (message, code, extra = {}) => Object.assign(new Error(message), { code }, extra);

// The value is never printed. Whether Claude reads settings from CLAUDE_CONFIG_DIR is unverified.
function configDirWarning(environment) {
  return environment?.CLAUDE_CONFIG_DIR
    ? 'CLAUDE_CONFIG_DIR is set; setup edits only the given settings file, and whether Claude then reads a different settings file is unverified. Pass --settings if needed.'
    : null;
}

// Values setup itself wrote for a key it added: `written`, plus `previous` while a settings replacement is
// pending (an update that failed or was interrupted after the record was written). Only setup's own values.
function ownedValues(record, key) {
  const entry = plainObject(record?.keys) ? record.keys[key] : undefined;
  if (entry?.before !== 'absent') return [];
  const values = [entry.written, ...(Array.isArray(entry.previous) ? entry.previous : [])];
  return [...new Set(values.filter(value => typeof value === 'string'))];
}

const pendingUpdate = record => plainObject(record?.keys) &&
  Object.values(record.keys).some(entry => Array.isArray(entry?.previous) && entry.previous.length > 0);

/**
 * Pure plan. `settings` is the parsed user settings object (or null when the file is absent), `record` the
 * previous key record, `environment` the process environment, `managed` { status: 'absent' | 'present' |
 * 'unknown', keys?: string[] } describing telemetry keys in a managed settings file at a verified path.
 */
export function planSetup(settings, { port, record = null, environment = {}, managed = { status: 'unknown' } } = {}) {
  const desired = telemetryEnv(port);
  const current = settings ?? {};
  if (!plainObject(current)) throw fail('Claude settings must be a JSON object.', 'INVALID_SETTINGS');
  const changes = [], conflicts = [], warnings = [];
  const env = current.env;
  if (env !== undefined && !plainObject(env)) conflicts.push('env');
  const existing = plainObject(env) ? env : {};
  for (const key of Object.keys(existing).filter(telemetryKey)) {
    if (existing[key] === desired[key]) continue;
    if (ownedValues(record, key).includes(existing[key])) continue;
    conflicts.push(key);
  }
  if (Object.hasOwn(current, 'otelHeadersHelper')) conflicts.push('otelHeadersHelper');
  if (managed?.status === 'present') {
    for (const key of Array.isArray(managed.keys) && managed.keys.length ? managed.keys : ['telemetry']) conflicts.push('managed:' + key);
  }
  const keys = {};
  for (const [key, value] of Object.entries(desired)) {
    const before = !Object.hasOwn(existing, key) ? 'absent'
      : existing[key] === value && !ownedValues(record, key).length ? 'same' : 'absent';
    keys[key] = { before, written: value };
    if (existing[key] !== value) changes.push({ key, action: Object.hasOwn(existing, key) ? 'update' : 'add', value });
  }
  const overridden = Object.keys(environment ?? {}).filter(telemetryKey).sort();
  if (overridden.length) {
    warnings.push('Process environment telemetry variables are overridden by user settings after setup: ' + overridden.join(', ') + '.');
  }
  if (!managed || managed.status === 'unknown') {
    warnings.push('Managed settings status is unknown; a managed telemetry configuration would override user settings.');
  }
  const configDir = configDirWarning(environment);
  if (configDir) warnings.push(configDir);
  return {
    changes, conflicts, warnings,
    nextRecord: { schema: 1, settings_path: record?.settings_path ?? null, port,
      env_created: env === undefined || record?.env_created === true, keys },
  };
}

/**
 * Pure plan. Removes keys setup added that still hold one of setup's values (the recorded value, or an
 * earlier one while an update is pending); drifted keys are reported and kept.
 */
export function planRevert(settings, record) {
  const remove = [], drifted = [];
  const env = plainObject(settings?.env) ? settings.env : {};
  for (const [key, entry] of Object.entries(plainObject(record?.keys) ? record.keys : {})) {
    if (entry?.before !== 'absent' || !Object.hasOwn(env, key)) continue;
    if (ownedValues(record, key).includes(env[key])) remove.push(key);
    else drifted.push(key);
  }
  const nextRecord = drifted.length
    // Drifted entries keep only { before, written }: a kept `previous` would show as an un-clearable pending update.
    ? { ...record, keys: Object.fromEntries(drifted.map(key => [key, { before: record.keys[key].before, written: record.keys[key].written }])) }
    : null;
  return { remove, drifted, nextRecord };
}

function readBounded(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > MAX_SETTINGS) throw fail('Settings path must be a bounded regular file.', 'INVALID_SETTINGS');
  return readFileSync(path, 'utf8');
}

function readSettings(path) {
  if (!existsSync(path)) return { raw: null, settings: null };
  const raw = readBounded(path);
  let settings;
  try { settings = JSON.parse(raw.replace(/^﻿/, '')); } catch { throw fail('Claude settings are not valid JSON; nothing was changed.', 'INVALID_SETTINGS'); }
  if (!plainObject(settings)) throw fail('Claude settings must be a JSON object; nothing was changed.', 'INVALID_SETTINGS');
  return { raw, settings };
}

function readRecord(path) {
  if (!path || !existsSync(path)) return null;
  let record;
  try { record = JSON.parse(readBounded(path)); } catch { throw fail('The telemetry setup record is unreadable.', 'INVALID_RECORD'); }
  if (record?.schema !== 1 || !plainObject(record.keys)) throw fail('The telemetry setup record is unreadable.', 'INVALID_RECORD');
  return record;
}

/** Managed telemetry keys at a verified path only; no path means the status is unknown. */
function readManaged(managedPath) {
  if (!managedPath) return { status: 'unknown' };
  if (!existsSync(managedPath)) return { status: 'absent' };
  let managed;
  try { managed = JSON.parse(readBounded(managedPath).replace(/^﻿/, '')); } catch { return { status: 'unknown' }; }
  const keys = [
    ...Object.keys(plainObject(managed?.env) ? managed.env : {}).filter(telemetryKey),
    ...(plainObject(managed) && Object.hasOwn(managed, 'otelHeadersHelper') ? ['otelHeadersHelper'] : []),
  ].sort();
  return keys.length ? { status: 'present', keys } : { status: 'absent' };
}

function render(settings, raw) {
  const newline = raw?.includes('\r\n') ? '\r\n' : '\n';
  return JSON.stringify(settings, null, 2).replaceAll('\n', newline) + newline;
}

function atomicText(path, content) {
  const temporary = join(dirname(path), '.' + randomUUID() + '.tmp');
  writeFileSync(temporary, content, { encoding: 'utf8', flag: 'wx', mode: 0o600 });
  return temporary;
}

// Rename only if the live file still has the bytes we planned from; otherwise abort without writing.
function replaceIfUnchanged(path, raw, content, beforeRename = () => {}) {
  const temporary = atomicText(path, content);
  try {
    const now = existsSync(path) ? readBounded(path) : null;
    if (now !== raw) throw fail('Claude settings changed during the update; nothing was changed. Retry.', 'SETTINGS_CHANGED');
    beforeRename();
    renameSync(temporary, path);
  } catch (error) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw error;
  }
}

function writeRecord(recordPath, record) {
  const parent = dirname(recordPath);
  if (!existsSync(parent)) mkdirSync(parent); // Only the immediate parent; the data directory must exist.
  const temporary = atomicText(recordPath, JSON.stringify(record, null, 2) + '\n');
  try { renameSync(temporary, recordPath); } catch (error) {
    if (existsSync(temporary)) unlinkSync(temporary);
    throw error;
  }
}

function samePath(a, b) { return typeof a === 'string' && typeof b === 'string' && pathKey(a) === pathKey(b); }

/**
 * Merges telemetryEnv(port) into user `env`, keeping unrelated keys and order. Returns
 * { applied, changed, changes, conflicts, warnings, record }. Conflicts refuse without writing.
 * Throws code SETTINGS_DIR_MISSING, RECORD_MISMATCH, INVALID_SETTINGS or INVALID_RECORD before writing
 * anything. A failure while replacing the settings (SETTINGS_CHANGED or a file-system error) leaves the
 * settings unchanged and may leave a pending record. RECORD_NOT_FINALIZED means the settings were updated
 * but the pending record could not be cleaned up. Pending records are recognised by setup, revert and
 * status, and a rerun of setup finalizes them.
 */
export function applySetup(settingsPath, { port, recordPath, environment = {}, managedPath } = {}) {
  if (!recordPath) throw new Error('A telemetry setup record path is required.');
  const path = resolve(settingsPath);
  const folderPath = dirname(path);
  if (!existsSync(folderPath)) {
    throw fail('Claude settings folder ' + folderPath + ' does not exist; nothing was changed. Start Claude once or pass --settings.', 'SETTINGS_DIR_MISSING');
  }
  const { raw, settings } = readSettings(path);
  const record = readRecord(recordPath);
  if (record && !samePath(record.settings_path, path)) {
    // Its keys could no longer be reverted by the tool if the record were replaced.
    const other = typeof record.settings_path === 'string' ? record.settings_path : '<unknown>';
    throw fail('A telemetry setup record exists for ' + other + '; nothing was changed. Run `telemetry revert --settings ' + other + '` first.', 'RECORD_MISMATCH');
  }
  const plan = planSetup(settings, { port, record, environment, managed: readManaged(managedPath) });
  if (plan.conflicts.length) return { applied: false, changed: false, ...plan, record };
  const nextRecord = { ...plan.nextRecord, settings_path: path };
  const changed = plan.changes.length > 0;
  if (changed) {
    const next = { ...(settings ?? {}) };
    next.env = { ...(plainObject(next.env) ? next.env : {}) };
    for (const { key, value } of plan.changes) next.env[key] = value;
    // Two phases. A pending record, written before the settings rename, also keeps setup's earlier values
    // of updated keys, so a failed or interrupted rename leaves both the old and the new values owned
    // (retry and revert still work). After the rename the clean record replaces it.
    const pending = { ...nextRecord, keys: { ...nextRecord.keys } };
    for (const { key, action } of plan.changes) {
      const previous = action === 'update' ? ownedValues(record, key).filter(value => value !== nextRecord.keys[key].written) : [];
      if (previous.length) pending.keys[key] = { ...nextRecord.keys[key], previous };
    }
    replaceIfUnchanged(path, raw, render(next, raw), () => writeRecord(recordPath, pending));
    if (pendingUpdate(pending)) {
      try { writeRecord(recordPath, nextRecord); } catch (error) {
        throw fail('Claude settings were updated, but the setup record could not be finalized; rerun telemetry setup.',
          'RECORD_NOT_FINALIZED', { cause: error });
      }
    }
  } else if (JSON.stringify(record) !== JSON.stringify(nextRecord)) writeRecord(recordPath, nextRecord);
  return { applied: true, changed, changes: plan.changes, conflicts: [], warnings: plan.warnings, record: nextRecord };
}

/** Reverts unchanged setup-added keys only. Returns { removed, drifted }. */
export function applyRevert(settingsPath, { recordPath } = {}) {
  const record = readRecord(recordPath);
  if (!record) return { removed: [], drifted: [] };
  const path = resolve(settingsPath);
  if (!samePath(record.settings_path, path)) throw fail('The setup record belongs to another settings file.', 'RECORD_MISMATCH');
  const { raw, settings } = readSettings(path);
  const { remove, drifted, nextRecord } = planRevert(settings, record);
  if (remove.length) {
    const next = { ...settings, env: { ...settings.env } };
    for (const key of remove) delete next.env[key];
    if (!Object.keys(next.env).length && record.env_created === true) delete next.env;
    replaceIfUnchanged(path, raw, render(next, raw));
  }
  if (nextRecord) writeRecord(recordPath, nextRecord);
  else unlinkSync(recordPath);
  return { removed: remove, drifted };
}

/**
 * Configured and effective state with the same conflict checks as setup. `effective` is null when managed
 * settings cannot be checked. Never includes values other than setup's own port.
 */
export function telemetryStatus(settingsPath, { port, recordPath, environment = {}, managedPath } = {}) {
  const path = resolve(settingsPath);
  const managed = readManaged(managedPath);
  let record = null, recordState = 'absent';
  try { record = readRecord(recordPath); if (record) recordState = 'present'; } catch { recordState = 'invalid'; }
  const result = {
    settings_path: path, settings: 'absent', record: recordState, record_port: record?.port ?? null,
    port: port ?? record?.port ?? null, keys: {}, configured: false, effective: false,
    record_pending: Boolean(pendingUpdate(record)),
    managed: managed.status, conflicts: [], warnings: [configDirWarning(environment)].filter(Boolean),
  };
  if (result.record_pending) {
    result.warnings.push(PENDING_UPDATE_WARNING);
  }
  let settings = null;
  try { settings = readSettings(path).settings; result.settings = settings ? 'ok' : 'absent'; }
  catch { result.settings = 'invalid'; return result; }
  if (!Number.isInteger(result.port)) return result;
  const desired = telemetryEnv(result.port);
  const env = plainObject(settings?.env) ? settings.env : {};
  for (const key of MANAGED_KEYS) {
    result.keys[key] = !Object.hasOwn(env, key) ? 'absent' : env[key] === desired[key] ? 'matches' : 'differs';
  }
  result.configured = MANAGED_KEYS.every(key => result.keys[key] === 'matches');
  const plan = planSetup(settings, { port: result.port, record, environment, managed });
  result.conflicts = plan.conflicts;
  result.warnings = [...new Set([...result.warnings, ...plan.warnings])];
  result.effective = !result.configured || managed.status === 'present' ? false : managed.status === 'unknown' ? null : true;
  return result;
}
