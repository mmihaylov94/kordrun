// R2-11: a configured task recorded by the previous runtime (commit 1a044c8, before the step 5 closeout) is resumed by the
// candidate (after one shared-defaults resolution, decision 003 item 5 below) and still works with the new commands. The task folder under
// tests/fixtures/historical-resume/ is static data created once by that old runtime (see tests/fixtures/README.md for the exact
// commands); it holds no machine path or secret. The test rebuilds the deterministic configured project it was created in
// (same files, same fixed commit), puts the folder on the task branch and runs the candidate's runtime.
import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deterministicConfiguredProject } from './step5-fixtures.mjs';
import { readTree } from './runtime-fixtures.mjs';

const FIXTURES = new URL('./fixtures/historical-resume/', import.meta.url);
const ID = readdirSync(FIXTURES).find(name => /^\d{4}-\d{2}-\d{2}-/.test(name));
const FIXTURE = new URL(ID + '/', FIXTURES);
const TASK = JSON.parse(readFileSync(new URL('task.json', FIXTURE), 'utf8'));
const TASK_PATH = 'work/audit/' + ID;

/** The configured project of the fixture, on the task branch, with the old task folder in place (untracked, as the old start left it). */
function resumedProject(t) {
  const p = deterministicConfiguredProject(t);
  assert.equal(p.git('rev-parse', 'upstream/trunk'), TASK.base_commit, 'the deterministic project reproduces the fixture\'s base commit');
  p.git('switch', '-q', '-c', TASK.branch, 'upstream/trunk');
  cpSync(FIXTURE, join(p.root, ...TASK_PATH.split('/')), { recursive: true });
  return p;
}
const recordNames = (p, folder) => Object.keys(readTree(join(p.root, ...TASK_PATH.split('/'), folder))).sort();

test('HR-01 the fixture was written by the old runtime: legacy-shaped records, no machine path, no secret', () => {
  assert.equal(TASK.runtime, 'kordrun-bootstrap-v1');
  assert.deepEqual(TASK.configuration, { mode: 'configured', file: 'kordrun.config.json', project_id: 'rt-demo' });
  const record = JSON.parse(readFileSync(new URL('records/000001.json', FIXTURE), 'utf8'));
  assert.deepEqual(Object.keys(record.event).sort(), ['changed_sources', 'note', 'phase', 'project_id', 'resolution_path', 'task_id', 'type']);
  assert.equal(record.event.phase, 'start');
  const tree = readTree(fileURLToPath(FIXTURE));
  const files = Object.keys(tree).sort();
  assert.deepEqual(files, ['agents/execution.md', 'config/001-resolution.json', 'prompts/001.md', 'records/000001.json', 'status.md', 'task.json']);
  for (const [path, bytes] of Object.entries(tree)) {
    const text = bytes.toString('utf8');
    assert.doesNotMatch(text, /[A-Za-z]:[\\/]|\/(?:home|Users|tmp|var)\//, path + ' holds no absolute path');
    assert.doesNotMatch(text, /(?:ghp_|github_pat_|sk-[A-Za-z0-9]{20}|AKIA[0-9A-Z]{16})/, path + ' holds no credential');
  }
});

// Decision 003 item 5 (task 2026-12-09-project-skills-agents-testing): the shared test-writer default changed from high to medium
// effort, so the shared defaults hash differs from the one this fixture recorded. The fixture stays unedited. The first resume appends
// exactly one config-resolution whose only changed source is "shared" (the one-time cost accepted in plan Q3 and documented in
// USER_WORKFLOWS); after that the task resumes as unchanged and the read commands and overrides work on top of the old records.
/** The first resume after the shared-defaults change: one appended resolution (record 2, config/002), changed source "shared" only. */
function resumeOnce(p) {
  const resumed = p.json(['resume', TASK_PATH]);
  assert.equal(resumed.configuration.status, 'appended', 'first resume: ' + JSON.stringify(resumed.configuration));
  assert.deepEqual(resumed.configuration.changed_sources, ['shared']);
  const records = p.records(TASK_PATH);
  assert.deepEqual(records.map(record => [record.event.type, record.event.phase, record.event.changed_sources]),
    [['config-resolution', 'start', []], ['config-resolution', 'resume', ['shared']]]);
  return resumed;
}

test('HR-02 the candidate resumes a task recorded by the 1a044c8 runtime: one shared-defaults resolution is appended, then it is unchanged', t => {
  const p = resumedProject(t);
  const before = { records: recordNames(p, 'records'), config: recordNames(p, 'config'), count: p.records(TASK_PATH).length };
  assert.deepEqual(before.records, ['000001.json']);
  const first = resumeOnce(p);
  assert.deepEqual(first.configuration.overrides ?? { applied: [], superseded: [] }, { applied: [], superseded: [] });
  const after = { records: recordNames(p, 'records'), config: recordNames(p, 'config'), count: p.records(TASK_PATH).length };
  assert.deepEqual(after, { records: ['000001.json', '000002.json'], config: ['001-resolution.json', '002-resolution.json'], count: 2 }, 'exactly one resolution was appended');
  const second = p.json(['resume', TASK_PATH]);
  assert.equal(second.configuration.status, 'unchanged', 'second resume: ' + JSON.stringify(second.configuration));
  assert.deepEqual(second.configuration.overrides ?? { applied: [], superseded: [] }, { applied: [], superseded: [] });
  assert.deepEqual({ records: recordNames(p, 'records'), config: recordNames(p, 'config'), count: p.records(TASK_PATH).length }, after, 'nothing new was recorded');
  assert.equal(p.records(TASK_PATH)[0].event.phase, 'start', 'the old record is untouched');
  assert.equal(p.git('branch', '--show-current'), TASK.branch);
});

test('HR-03 the old records still drive the candidate\'s read commands after the one shared-defaults resume: dispatch-profile, delivery-context and verify context', t => {
  const p = resumedProject(t);
  // Before that resume the read commands report the unresolved shared-defaults change (exit 3) and record nothing.
  const stale = p.run(['dispatch-profile', TASK_PATH, '--role', 'planner', '--worker', 'W-old']);
  assert.equal(stale.status, 3, stale.out);
  assert.equal(JSON.parse(stale.stdout).code, 'config-changed-unresolved');
  assert.deepEqual(JSON.parse(stale.stdout).details.changed_sources, ['shared']);
  resumeOnce(p);
  const profile = p.run(['dispatch-profile', TASK_PATH, '--role', 'planner', '--worker', 'W-old']);
  assert.equal(profile.status, 0, profile.out);
  const decision = JSON.parse(profile.stdout);
  assert.equal(decision.decision, 'dispatch');
  assert.equal(decision.profile_evidence.config_record, 2, 'the dispatch cites the appended configuration record');
  const delivery = p.run(['delivery-context', TASK_PATH]);
  assert.ok([0, 1].includes(delivery.status), delivery.out);
  const context = JSON.parse(delivery.stdout);
  assert.equal(context.configured, true);
  assert.equal(context.delivery_mode, 'pull-request');
  assert.equal(context.configuration.record_sequence, 2);
  const verify = p.run(['verify', 'context', TASK_PATH]);
  assert.equal(verify.status, 0, verify.out);
  assert.deepEqual(p.records(TASK_PATH).length, 2, 'reading recorded nothing');
});

test('HR-04 a task override can be recorded on top of the old records after the one shared-defaults resume, and the next resume is unchanged', t => {
  const p = resumedProject(t);
  resumeOnce(p);
  p.write('.scratch/override.json', JSON.stringify({ pointer: '/concurrency/max_implementers', value: 1, evidence_path: 'prompts/001.md', quote: 'Build a small feature' }));
  const result = p.run(['override', TASK_PATH, '--input', '.scratch/override.json']);
  assert.equal(result.status, 0, result.out);
  assert.deepEqual(p.records(TASK_PATH).map(record => record.event.type), ['config-resolution', 'config-resolution', 'task-override', 'config-resolution']);
  assert.equal(p.records(TASK_PATH)[0].event.phase, 'start', 'the old record is untouched');
  const resumed = p.json(['resume', TASK_PATH]);
  assert.equal(resumed.configuration.status, 'unchanged');
  assert.deepEqual(resumed.configuration.overrides.applied.map(entry => entry.pointer), ['/concurrency/max_implementers']);
  assert.equal(p.records(TASK_PATH).length, 4);
});
