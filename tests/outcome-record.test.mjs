import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tempDir } from './config-fixtures.mjs';
import { recordTask, readTaskRecords, renderTask } from '../tools/workflow/task-record.mjs';

function fixture(t, tasksRoot = 'docs/tasks') {
  const root = tempDir(t, 'kordrun-outcome-');
  const task = tasksRoot + '/2026-12-05-outcome';
  const put = (path, content) => { const full = join(root, task, path); mkdirSync(dirname(full), { recursive: true }); writeFileSync(full, content); };
  put('task.json', JSON.stringify({ id: '2026-12-05-outcome' }));
  return { root, task, put, read: path => readFileSync(join(root, task, path), 'utf8'),
    record: event => recordTask(root, task, event, { tasksRoot }),
    records: () => readTaskRecords(root, task, { tasksRoot }),
    render: () => renderTask(root, task, { tasksRoot }) };
}
const outcome = (path = 'outcomes/001.md', follow_up_id = null, status = 'completed') =>
  ({ type: 'outcome', follow_up_id, outcome: status, evidence_path: path });
const followUp = (id, action, fields) => ({ type: 'follow-up', follow_up_id: id, action, ...fields });
const context = { session_id: 'actual-session', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' };

test('outcome: exact report is hashed, linked and corrected by append without certifying delivery', t => {
  const f = fixture(t);
  const report = '# Outcome\r\n\r\nImplemented. Checks passed; CI pending.\r\n';
  f.put('outcomes/001.md', report);
  const first = f.record(outcome());
  assert.equal(f.read('outcomes/001.md'), report);
  assert.match(first.record.evidence.sha256, /^[a-f0-9]{64}$/);
  assert.match(first.status, /Final outcome \(task, reported completed\)/);
  assert.doesNotMatch(first.status, /Delivery observed|Local work complete/);
  const recordBytes = f.read('records/000001.json');
  f.put('outcomes/002.md', '# Correction\nCI is still pending; one check was not run.\n');
  const second = f.record(outcome('outcomes/002.md', null, 'blocked'));
  assert.match(second.status, /outcomes\/002\.md/);
  assert.equal(f.read('records/000001.json'), recordBytes);
  assert.equal(f.records().length, 2);
  f.put('outcomes/001.md', report.replaceAll('\r\n', '\n'));
  assert.equal(f.records().length, 2, 'normal checkout newline conversion is accepted');
  f.put('outcomes/001.md', 'Rewritten history');
  assert.throws(f.records, /changed audit evidence/);
});

test('outcome: wrong numbering, scope, unsafe paths and empty reports cannot append', t => {
  const f = fixture(t);
  for (const path of ['outcomes/000.md', 'outcomes/002.md', 'outcomes/001.txt', '../outside.md', 'status.md']) {
    if (!path.includes('..') && path !== 'status.md') f.put(path, 'Report\n');
    assert.throws(() => f.record(outcome(path)));
    assert.equal(f.records().length, 0);
  }
  f.put('outcomes/001.md', '  \n');
  assert.throws(() => f.record(outcome()), /empty/);
  f.put('outcomes/001.md', 'Report\n');
  assert.throws(() => f.record({ ...outcome(), outcome: 'ready' }), /Invalid final outcome/);
  f.record(outcome());
  assert.throws(() => f.record(outcome()), /sequential/);
  assert.equal(f.records().length, 1);
});

test('outcome: active workers must be reconciled before the final report', t => {
  const f = fixture(t);
  f.put('agents/prompt.md', 'Investigate\n'); f.put('agents/result.md', 'Cancelled by user\n'); f.put('outcomes/001.md', 'Cancelled; no changes made.\n');
  f.record({ type: 'dispatch', dispatch_id: 'D001', worker_id: 'W1', mode: 'new', role: 'reviewer', prompt_path: 'agents/prompt.md' });
  assert.throws(() => f.record(outcome()), /Join active dispatches/);
  f.record({ type: 'result', dispatch_id: 'D001', outcome: 'cancelled', result_path: 'agents/result.md' });
  f.record(outcome('outcomes/001.md', null, 'cancelled'));
  assert.equal(f.records().at(-1).event.outcome, 'cancelled');
});

test('outcome: follow-ups have independent numbering and old task output is not presented as the new round result', t => {
  const f = fixture(t, 'work/audit');
  f.put('outcomes/001.md', 'Initial work complete\n'); f.record(outcome());
  f.put(context.prompt_path, 'Fix the review findings\n');
  const started = f.record(followUp('F001', 'start', context));
  assert.match(started.status, /Final outcome: not recorded for F001/);
  f.put('outcomes/002.md', 'Wrong scope\n');
  assert.throws(() => f.record(outcome('outcomes/002.md')), /current task or latest follow-up/);
  const path = 'follow-ups/F001/outcomes/001.md';
  f.put(path, 'Fixed. Checks passed; publication pending.\n');
  f.record(outcome(path, 'F001'));
  f.record(followUp('F001', 'finish', { outcome: 'completed', evidence_path: path }));
  const late = 'follow-ups/F001/outcomes/002.md';
  f.put(late, 'Additional observed publication evidence.\n');
  assert.match(f.record(outcome(late, 'F001')).status, /outcomes\/002\.md/);
  f.put('follow-ups/F002/outcomes/001.md', 'Unknown round\n');
  assert.throws(() => f.record(outcome('follow-ups/F002/outcomes/001.md', 'F002')), /latest follow-up/);
});

test('outcome: legacy records remain readable and outcomes do not replace delivery or remaining gates', t => {
  const f = fixture(t);
  f.put('evidence/checks.md', 'Observed checks\n');
  const remote = { head_sha: 'a'.repeat(40), pr_url: 'https://github.com/example/project/pull/1', evidence_path: 'evidence/checks.md', open_items: ['Owner review'] };
  f.record({ type: 'delivery', state: 'published', ...remote });
  const old = f.read('records/000001.json');
  assert.match(f.render().status, /Final outcome: not recorded/);
  f.put('outcomes/001.md', 'Published; owner review remains.\n');
  const saved = f.record(outcome());
  assert.match(saved.status, /Delivery observed: published/);
  assert.match(saved.status, /Owner review/);
  assert.equal(f.read('records/000001.json'), old);
  assert.equal(f.records().length, 2);
});
