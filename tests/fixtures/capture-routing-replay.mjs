// Generator for the routing replay fixture (task 2026-12-09-project-skills-agents-testing, plan revision 2 section 8).
//
// Get the source audit from a checkout of f933c9b432d99e179bf6d8d4ea11642145656b6a.
//   node tests/fixtures/capture-routing-replay.mjs <archive-checkout>          regenerate the committed fixtures.
//   node tests/fixtures/capture-routing-replay.mjs <archive-checkout> --check  verify the committed fixtures.
//
// The source is the read-only audit of PR #16 (docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping). It is read through
// readTaskRecords (every record's evidence hash is verified); nothing is written there. tests/routing-replay.test.mjs reads only the
// two committed files, never the source task, so the replay does not depend on the audit staying in the working tree.
//
// work-items.json: one item per recorded dispatch, in record order, with its scope (null is the task, F001 and F002 are the follow-ups
// that were active when the dispatch was recorded) and a check-runner classification:
//   field  decided by the dispatch's own recorded fields: a test-writer dispatch whose phase names a verify step and whose snapshot is a
//          content fingerprint ran the project checks on that snapshot; every other role and every writing dispatch did not;
//   table  the explicit exceptions below, keyed by dispatch ID, where the fields do not decide.
// source.json: the identity of what was read (task ID, record count, the sha256 of every record file with line ends normalized) and the
// actual dispatch count and per-role counts. The counts are whatever the records hold; they are never adjusted.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readTaskRecords } from '../../tools/workflow/task-record.mjs';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const SOURCE_TASK = 'docs/tasks/2026-12-09-lightweight-default-batched-bookkeeping';
export const OUTPUT_DIR = join(REPO, 'tests', 'fixtures', 'routing-replay');

/** Dispatches whose recorded fields do not decide whether they ran checks. */
export const CHECK_RUNNER_TABLE = Object.freeze({
  D035: { check_runner: false, reason: 'its result is cancelled: it was recorded before a successful dispatch-profile and never ran (D036 replaces it)' }
});

const HASH = /^[0-9a-f]{64}$/;
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

export function capture(root = REPO) {
  const records = readTaskRecords(root, SOURCE_TASK, { tasksRoot: 'docs/tasks' });
  const task = JSON.parse(readFileSync(join(root, ...SOURCE_TASK.split('/'), 'task.json'), 'utf8'));
  const outcomes = new Map();
  for (const record of records) if (record.event.type === 'result') outcomes.set(record.event.dispatch_id, record.event.outcome);

  let scope = null;
  const items = [];
  const seenSnapshots = new Map();
  for (const record of records) {
    const event = record.event;
    if (event.type === 'follow-up') scope = event.action === 'finish' ? null : event.follow_up_id;
    if (event.type !== 'dispatch') continue;
    const fromField = event.role === 'kordrun:test-writer' && HASH.test(event.snapshot ?? '') && /verify/.test(event.phase ?? '');
    const table = Object.hasOwn(CHECK_RUNNER_TABLE, event.dispatch_id) ? CHECK_RUNNER_TABLE[event.dispatch_id] : null;
    const checkRunner = table ? table.check_runner : fromField;
    const item = {
      dispatch_id: event.dispatch_id, worker_id: event.worker_id, role: event.role, mode: event.mode, phase: event.phase, snapshot: event.snapshot,
      scope, outcome: outcomes.get(event.dispatch_id) ?? null, check_runner: checkRunner, classification: table ? 'table' : 'field',
      ...(table ? { classification_reason: table.reason } : {}), repeat_of: null
    };
    if (checkRunner) {
      if (seenSnapshots.has(event.snapshot)) item.repeat_of = seenSnapshots.get(event.snapshot);
      else seenSnapshots.set(event.snapshot, event.dispatch_id);
    }
    items.push(item);
  }

  const perRole = {};
  for (const item of items) perRole[item.role] = (perRole[item.role] ?? 0) + 1;
  const perScope = {};
  for (const item of items) perScope[item.scope ?? 'task'] = (perScope[item.scope ?? 'task'] ?? 0) + 1;
  const workItems = {
    schema_version: 1, kind: 'kordrun-routing-replay-work-items', source_task: SOURCE_TASK,
    source_workflow: task.workflow, source_routes: records.filter(record => record.event.type === 'route').map(record => ({ sequence: record.sequence, ...record.event })),
    check_runner_table: CHECK_RUNNER_TABLE, items
  };
  const names = records.map(record => 'records/' + String(record.sequence).padStart(6, '0') + '.json');
  const source = {
    schema_version: 1, kind: 'kordrun-routing-replay-source', task_id: task.id, record_count: records.length,
    records: records.map((record, index) => ({
      sequence: record.sequence,
      file_sha256: sha256(readFileSync(join(root, ...SOURCE_TASK.split('/'), ...names[index].split('/')), 'utf8').replaceAll('\r\n', '\n'))
    })),
    dispatch_count: items.length, per_role: perRole, per_scope: perScope,
    check_runner_dispatches: items.filter(item => item.check_runner).length,
    check_runner_repeats: items.filter(item => item.repeat_of !== null).length
  };
  return { workItems, source };
}

const render = value => JSON.stringify(value, null, 2) + '\n';

export function main(args = process.argv.slice(2)) {
  const sourceRoots = args.filter(arg => arg !== '--check');
  if (sourceRoots.length !== 1 || sourceRoots[0].startsWith('-')) {
    console.error('Usage: node tests/fixtures/capture-routing-replay.mjs <archive-checkout> [--check]');
    return 2;
  }
  const { workItems, source } = capture(resolve(sourceRoots[0]));
  const files = { 'work-items.json': render(workItems), 'source.json': render(source) };
  if (args.includes('--check')) {
    for (const [name, text] of Object.entries(files)) {
      const path = join(OUTPUT_DIR, name);
      if (!existsSync(path) || readFileSync(path, 'utf8').replaceAll('\r\n', '\n') !== text) { console.error(name + ' differs from the source records; rerun without --check'); return 1; }
    }
    console.log('routing replay fixture matches the source records (' + source.dispatch_count + ' dispatches)');
    return 0;
  }
  mkdirSync(OUTPUT_DIR, { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(join(OUTPUT_DIR, name), text);
  console.log(JSON.stringify({ task_id: source.task_id, record_count: source.record_count, dispatch_count: source.dispatch_count, per_role: source.per_role, per_scope: source.per_scope,
    check_runner_dispatches: source.check_runner_dispatches, check_runner_repeats: source.check_runner_repeats }, null, 2));
  return 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) process.exitCode = main();
