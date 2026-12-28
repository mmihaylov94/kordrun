// `kordrun permissions preview|apply|status|remove` (step 8): the owner-reviewed permission profile for the user-level Claude
// settings file. Only `kordrun permissions apply --plan-hash H` (after a preview) and `kordrun permissions remove` write;
// init, update and rollback never touch permissions. Results list Kordrun's own rule strings and the target path (in
// details and next) only; foreign settings values are never printed. See tools/cli/permissions-settings.mjs.
//
// Target: --settings F, else <config home>/settings.json (configHomeOf: --config-home, installation.json, CLAUDE_CONFIG_DIR,
// default). M5: the file Claude reads is $CLAUDE_CONFIG_DIR/settings.json when set, else <user home>/.claude/settings.json;
// without --settings a different target refuses config-home-mismatch, with --settings it warns settings-not-default.
// preview and apply need an installation (exit 3); status, remove and preview --remove need only the Kordrun home (M4).
import { existsSync } from 'node:fs';
import { isAbsolute, join, resolve } from 'node:path';
import { KordrunError, toRefusal } from './errors.mjs';
import { readState, withHomeLock, LOCK_LABEL } from './state.mjs';
import { EXIT, configHomeOf, exitForReason, homeOf, newResult, refuse, settingsOf, userHome } from './lifecycle.mjs';
import {
  listRecords, loadProfile, loadRecord, looseTargetKey, planApply, previewPermissions, applyPermissions, readManagedPolicy, readTarget,
  recordPathFor, removePermissions, settingsNotes, shellArg, targetKey,
} from './permissions-settings.mjs';

const ACTIONS = ['preview', 'apply', 'status', 'remove'];
const COMPONENT = 'permissions';
const LAUNCH_NOTE = 'Launch flags (--settings, --permission-mode, --allowedTools, --disallowedTools) and server-managed settings are not visible to Kordrun.';
const set = value => typeof value === 'string' && value !== '';
const fail = (reason, message, component = COMPONENT) => { throw new KordrunError(reason, message, component); };
const usage = message => fail('usage', message, 'usage');

function finish(result, exit, outcome) {
  result.exit = exit;
  result.outcome = outcome;
  result.ok = exit === EXIT.OK;
  return result;
}

const warn = (result, reason, message) => { if (!result.warnings.some(item => item.reason === reason)) result.warnings.push({ reason, message }); };
const addNext = (result, line) => { if (!result.next.includes(line)) result.next.push(line); };

/**
 * The settings file Claude reads in this environment (M5). A relative CLAUDE_CONFIG_DIR refuses config-home-relative, except
 * with an explicit --settings (D013 6a): then the file Claude reads is unknown (null) and the target is reported as not default.
 */
function claudeSettingsFile(ctx) {
  const dir = ctx.env.CLAUDE_CONFIG_DIR;
  if (set(dir)) {
    if (!isAbsolute(dir)) {
      if (ctx.flags.settings !== undefined) return null;
      fail('config-home-relative', 'CLAUDE_CONFIG_DIR must name an absolute Claude configuration directory; nothing changed.', 'plugin');
    }
    return join(resolve(dir), 'settings.json');
  }
  return join(userHome(ctx.env), '.claude', 'settings.json');
}

/** The location flags to repeat in a `next` line. */
function locationFlags(ctx, target) {
  const parts = [];
  if (ctx.flags.settings !== undefined) parts.push('--settings ' + shellArg(target));
  if (ctx.flags.home !== undefined) parts.push('--home ' + shellArg(resolve(ctx.cwd, ctx.flags.home)));
  if (ctx.flags['config-home'] !== undefined) parts.push('--config-home ' + shellArg(resolve(ctx.cwd, ctx.flags['config-home'])));
  return parts.length ? ' ' + parts.join(' ') : '';
}

function managedView(managed) {
  return { status: managed.status, rules_only: managed.rules_only, notes: [...managed.notes], sources: managed.sources };
}

/** Records in the home for other targets (M4): [{ target, state }] plus a warning. */
function otherRecords(result, home, target, details) {
  let records = [];
  try { records = listRecords(home); } catch { return []; }
  let key = null;
  try { key = targetKey(target); } catch { /* folder missing: compare loosely */ }
  const loose = looseTargetKey(target);
  // The current target's own record file (valid, invalid or mismatched) is reported in details.permissions.record, never here.
  const ownFile = key !== null ? key.slice(0, 16) + '.json' : null;
  // D013 (5): a misplaced record (file name not matching its key) is always listed, also for the current target; Kordrun never
  // adopts or deletes it.
  const others = records.filter(item => {
    if (ownFile !== null && item.file === ownFile) return false;
    if (item.state === 'invalid' || item.state === 'misplaced') return true;
    if (key !== null) return item.record.target_key !== key;
    try { return looseTargetKey(item.record.target) !== loose; } catch { return true; }
  }).map(item => ({ target: item.target, state: item.state, pending: item.pending }));
  details.other_records = others;
  const elsewhere = others.filter(item => item.state !== 'misplaced');
  const misplaced = others.length - elsewhere.length;
  if (elsewhere.length) {
    warn(result, 'permissions-records-elsewhere', elsewhere.length + ' Kordrun permissions ' + (elsewhere.length === 1 ? 'record exists' : 'records exist')
      + ' for other settings files; see details.permissions.other_records and run kordrun permissions status --settings <target> for each.');
  }
  if (misplaced) {
    warn(result, 'permissions-record-misplaced', misplaced + ' Kordrun permissions ' + (misplaced === 1 ? 'record is' : 'records are')
      + ' stored under a file name that does not match its settings file; Kordrun never adopts or deletes it. See details.permissions.other_records (state misplaced) and inspect <kordrun-home>/permissions.');
  }
  return others;
}

function planView(details, plan) {
  details.add = plan.add.map(({ list, rule, group }) => ({ list, rule, group }));
  details.present = plan.present.map(({ list, rule, owned }) => ({ list, rule, owned }));
  details.remove = plan.remove.map(({ list, rule }) => ({ list, rule }));
  details.drifted = plan.drifted.map(({ list, rule, state }) => ({ list, rule, state }));
  details.conflicts = plan.conflicts.map(item => ({ ...item }));
  details.reformat = plan.reformat;
  details.file_created = plan.file_created;
  details.file_deleted = Boolean(plan.deleteFile);
}

function baseDetails(action, operation, target, profile) {
  return {
    action, operation, target, plan_hash: null, profile: profile ? { version: profile.version, sha256: profile.sha256 } : null,
    settings: null, add: [], present: [], remove: [], drifted: [], conflicts: [], reformat: false, file_created: false, file_deleted: false,
    managed: null, record: { state: 'absent', pending: false, profile_outdated: null }, notes: [],
  };
}

function conflictWarning(result, details) {
  if (details.conflicts.length) {
    warn(result, 'permissions-conflicts', details.conflicts.length + ' profile ' + (details.conflicts.length === 1 ? 'rule conflicts' : 'rules conflict')
      + ' with a rule in another list of the settings file; see details.permissions.conflicts.');
  }
}

export async function permissions(ctx, deps = {}) {
  const result = newResult(ctx, 'permissions');
  const action = ctx.args[0];
  const remove = action === 'remove' || (action === 'preview' && ctx.flags.remove === true);
  const operation = action === 'status' ? 'status' : remove ? 'remove' : 'apply';
  let details = null;
  try {
    if (!ACTIONS.includes(action) || ctx.args.length !== 1) usage('Use kordrun permissions preview [--remove] | apply --plan-hash H | status | remove [--plan-hash H].');
    if (ctx.flags['plan-hash'] !== undefined && action !== 'apply' && action !== 'remove') usage('--plan-hash is accepted only by kordrun permissions apply and remove.');
    if (ctx.flags.remove !== undefined && action !== 'preview') usage('--remove is accepted only by kordrun permissions preview.');
    if (action === 'apply' && !set(ctx.flags['plan-hash'])) fail('plan-hash-required', 'kordrun permissions apply needs --plan-hash from kordrun permissions preview; nothing changed.', 'usage');

    const home = homeOf(ctx).dir;
    const state = readState(home);
    if (operation === 'apply' && !state?.current) {
      result.refusals.push({ component: 'state', reason: 'not-installed', message: 'Kordrun is not installed in this home; run kordrun init first.' });
      return finish(result, EXIT.NOT_INSTALLED, 'refused');
    }
    if (!existsSync(home)) {
      result.refusals.push({ component: 'state', reason: 'not-installed', message: 'There is no Kordrun home here (pass --home or set KORDRUN_HOME), so there are no permissions records.' });
      return finish(result, EXIT.NOT_INSTALLED, 'refused');
    }
    const configDir = ctx.flags.settings !== undefined && !state ? null : configHomeOf(ctx, state).dir;
    const target = settingsOf(ctx, configDir);
    // Plan 2.2: profile and managed are reported for every action. Removal never depends on them: a broken profile is only
    // a warning there, and managed policy refuses apply only (checked in permissions-settings.mjs).
    let profile = null;
    if (operation !== 'remove') profile = loadProfile(ctx.pkgRoot);
    else {
      try { profile = loadProfile(ctx.pkgRoot); } catch (error) {
        if (!(error instanceof KordrunError) || error.reason !== 'profile-invalid') throw error;
        warn(result, 'profile-invalid', error.message.replace(/; nothing changed\..*$/, '; removal does not need it.'));
      }
    }
    details = baseDetails(action, operation, target, profile);
    result.details = { permissions: details };

    // M5: one rule for both directions.
    const claudeFile = claudeSettingsFile(ctx);
    if (claudeFile === null || looseTargetKey(target) !== looseTargetKey(claudeFile)) {
      if (ctx.flags.settings === undefined) {
        if (action === 'status' || action === 'remove') otherRecords(result, home, target, details);
        fail('config-home-mismatch', 'The resolved settings file is not the one Claude reads in this environment (CLAUDE_CONFIG_DIR, or the user home .claude folder when it is unset); nothing changed. Set CLAUDE_CONFIG_DIR to the installation\'s configuration directory, or pass --settings.');
      }
      warn(result, 'settings-not-default', 'The --settings file is not the one Claude reads in this environment; Claude uses these rules only if it is started with this file.');
    }

    if (action === 'status') return status(ctx, deps, result, details, home, target, profile);

    const managed = readManagedPolicy({ platform: ctx.platform, managedRoot: deps.managedRoot, exec: deps.exec, env: ctx.env, profile });
    details.managed = managedView(managed);
    if (action === 'preview') {
      const recordPath = recordPathFor(home, target);
      const view = previewPermissions(target, { recordPath, profile, managed, operation });
      showPlan(result, details, view);
      if (operation === 'remove') otherRecords(result, home, target, details);
      addNext(result, 'kordrun permissions ' + (operation === 'remove' ? 'remove' : 'apply') + ' --plan-hash ' + view.plan_hash + locationFlags(ctx, target));
      return finish(result, EXIT.OK, 'previewed');
    }

    return await withHomeLock(home, 'permissions ' + action, async ({ staleLock }) => {
      if (staleLock) warn(result, 'stale-lock', `A stale ${LOCK_LABEL} of process ${staleLock.pid} was taken over (that process has exited).`);
      const recordPath = recordPathFor(home, target);
      const done = operation === 'apply'
        ? applyPermissions(target, { recordPath, profile, expectedHash: ctx.flags['plan-hash'], managed, hooks: deps.permissionsHooks })
        : removePermissions(target, { recordPath, expectedHash: ctx.flags['plan-hash'], hooks: deps.permissionsHooks });
      showPlan(result, details, done);
      details.record = done.record ? { state: 'present', pending: false, profile_outdated: profile ? done.record.profile_sha256 !== profile.sha256 : null } : { state: 'absent', pending: false, profile_outdated: null };
      if (operation === 'remove') otherRecords(result, home, target, details);
      if (done.changed) result.changed.push('permissions');
      return finish(result, EXIT.OK, done.outcome);
    });
  } catch (error) {
    const previewLine = 'kordrun permissions preview' + (remove ? ' --remove' : '') + (details ? locationFlags(ctx, details.target) : '');
    const statusLine = 'kordrun permissions status' + (details ? locationFlags(ctx, details.target) : '');
    if (!(error instanceof KordrunError)) {
      // D013 (4), D016 (1): a file-system failure is reported with its error code only (never a path or message text).
      const code = typeof error?.code === 'string' && /^[A-Z0-9_]{1,40}$/.test(error.code) ? error.code
        : typeof error?.name === 'string' && /^[A-Za-z]{1,40}$/.test(error.name) ? error.name : 'error';
      const write = error !== null && typeof error === 'object' ? error.permissionsWrite : undefined;
      if (!write) {
        // Not during a write (status, preview, reading the target or the record, the home lock): nothing was changed.
        addNext(result, action === 'status' ? statusLine : previewLine);
        return refuse(result, [{ component: COMPONENT, reason: 'permissions-io-failed', message: 'The permissions command could not read or check its files (' + code + '); nothing was changed. Check the access to the Claude settings folder and the Kordrun home, then run it again.' }]);
      }
      if (write.restored) {
        addNext(result, previewLine);
        return refuse(result, [{ component: COMPONENT, reason: 'permissions-write-failed', message: 'The permissions command failed (' + code + '); the Claude settings file and the permissions record were left as they were before this command. Preview again.' }]);
      }
      addNext(result, statusLine);
      addNext(result, previewLine);
      return refuse(result, [{ component: COMPONENT, reason: 'permissions-write-failed', message: 'The permissions command failed (' + code + '); the Claude settings file was not changed, but the permissions record may still be pending. Run kordrun permissions status, then preview again.' }]);
    }
    if (['plan-stale', 'settings-changed', 'record-not-finalized'].includes(error.reason)) addNext(result, previewLine);
    if (error.reason === 'permissions-io-failed') addNext(result, previewLine);
    const refusal = toRefusal(error);
    if (error.recordPending) {
      // D016 (1): a settings-changed refusal whose record restore failed.
      refusal.message += ' The permissions record may still be pending; run kordrun permissions status.';
      result.next.unshift(statusLine);
    }
    if (error.detail === 'number-not-preserved') {
      // D013 (1): never prints the number.
      refusal.detail = error.detail;
      addNext(result, 'edit the number or reformat the settings file, then run ' + previewLine);
    }
    return refuse(result, [refusal], exitForReason(error.reason));
  }
}

function showPlan(result, details, view) {
  details.plan_hash = view.plan_hash;
  details.settings = view.settings_exists ? 'present' : 'absent';
  details.unchanged = view.unchanged;
  planView(details, view.plan);
  details.record = {
    state: view.record_state, pending: view.pending,
    profile_outdated: view.record_state === 'present' && details.profile ? view.record_profile_sha256 !== details.profile.sha256 : null,
  };
  if (details.managed) details.notes.push(...details.managed.notes);
  details.notes.push(LAUNCH_NOTE);
  if (view.plan.drifted.length) {
    warn(result, 'permissions-drifted', view.plan.drifted.length + ' owned ' + (view.plan.drifted.length === 1 ? 'rule was' : 'rules were') + ' edited, moved, removed or duplicated in the settings file and ' + (view.plan.drifted.length === 1 ? 'is' : 'are') + ' kept; see details.permissions.drifted.');
  }
  conflictWarning(result, details);
}

function status(ctx, deps, result, details, home, target, profile) {
  const managed = readManagedPolicy({ platform: ctx.platform, managedRoot: deps.managedRoot, exec: deps.exec, env: ctx.env, profile });
  details.managed = managedView(managed);
  details.notes.push(...managed.notes);
  details.notes.push(LAUNCH_NOTE);
  if (managed.status === 'unreadable') warn(result, 'managed-unreadable', 'A managed Claude settings source exists but could not be read or parsed; apply would refuse.');
  if (managed.rules_only) warn(result, 'managed-rules-only', 'Managed settings set allowManagedPermissionRulesOnly, so Claude ignores user-level permission rules; apply would refuse.');
  let key = null;
  try { key = targetKey(target); } catch (error) {
    if (!(error instanceof KordrunError) || error.reason !== 'settings-dir-missing') throw error;
    warn(result, 'settings-dir-missing', error.message);
  }
  const settingsState = readTarget(target); // settings-invalid refuses (exit 1)
  details.settings = settingsState.exists ? 'present' : 'absent';
  details.notes.push(...settingsNotes(settingsState.settings));
  let record = null;
  if (key !== null) {
    try {
      record = loadRecord(recordPathFor(home, target))?.record ?? null;
      if (record && record.target_key !== key) {
        details.record = { state: 'mismatch', pending: false, profile_outdated: null };
        warn(result, 'record-mismatch', 'The permissions record at this location belongs to another settings file; apply and remove refuse until it is resolved.');
        record = null;
      } else if (record) {
        details.record = { state: 'present', pending: record.pending !== null, profile_outdated: record.profile_sha256 !== profile.sha256 };
      }
    } catch (error) {
      if (!(error instanceof KordrunError) || error.reason !== 'record-invalid') throw error;
      details.record = { state: 'invalid', pending: false, profile_outdated: null };
      warn(result, 'record-invalid', error.message);
    }
  }
  const plan = planApply({ settings: settingsState.settings, record, profile, raw: settingsState.raw, target, targetKey: key });
  planView(details, plan);
  details.applied = plan.add.length === 0 && plan.remove.length === 0;
  if (details.record.pending) addNext(result, 'kordrun permissions preview' + locationFlags(ctx, target));
  else if (details.record.profile_outdated) addNext(result, 'kordrun permissions preview' + locationFlags(ctx, target));
  conflictWarning(result, details);
  otherRecords(result, home, target, details);
  return finish(result, EXIT.OK, 'checked');
}
