// Review coverage (issue #22, plan revision 2, AC13): a review dispatch may request areas, its result reports per-area coverage, and a ready
// delivery is refused while requested areas are outstanding in the current scope. Record-time rules only: the real recorder through the
// library on an unconfigured started task (as tests/route-record.test.mjs does). Nothing here reads a collector or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject } from './runtime-fixtures.mjs';
import { recordTask, readTaskRecords } from '../tools/workflow/task-record.mjs';

const TASKS_ROOT = 'docs/tasks';
const REVIEWER = 'kordrun:code-reviewer';
const READ_ONLY = ['READ ONLY'];
const HEAD = 'a'.repeat(40);
const PR = 'https://github.com/example/repo/pull/1';
const area = (id, description = 'Review of ' + id) => ({ id, description });
const cover = (areaId, status = 'covered', note = null) => ({ area: areaId, status, note });

function environment(t, { slug = 'coverage' } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const { taskPath } = p.start(slug);
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  const rec = (event, extra = {}) => recordTask(p.root, taskPath, event, { tasksRoot: TASKS_ROOT, adoptLegacy: true, workflow: 'feature', ...extra });
  const records = () => readTaskRecords(p.root, taskPath, { tasksRoot: TASKS_ROOT });
  put('decisions/001-escalation.md', 'full route\n');
  rec({ type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
  const e = {
    p, taskPath, put, rec, records, count: () => records().length,
    status: () => readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'),
    dispatch(id, worker, { mode = 'new', role = REVIEWER, ownership = READ_ONLY, ...extra } = {}) {
      put(`agents/${id}-prompt.md`, `Prompt ${id}\n`);
      return rec({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode, role, ownership, prompt_path: `agents/${id}-prompt.md`, ...extra });
    },
    finish(id, extra = {}) {
      put(`agents/${id}-result.md`, `Result ${id}\n`);
      return rec({ type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, ...extra });
    },
    publish() { put('delivery/001.md', 'Published.\n'); return rec({ type: 'delivery', state: 'published', evidence_path: 'delivery/001.md', head_sha: HEAD, pr_url: PR, open_items: [] }); },
    ready() { return rec({ type: 'delivery', state: 'ready', evidence_path: 'delivery/001.md', head_sha: HEAD, pr_url: PR, open_items: [] }); },
    refuses(action, pattern) {
      const before = { count: e.count(), status: e.status() };
      if (pattern) assert.throws(action, pattern); else assert.throws(action);
      assert.equal(e.count(), before.count, 'a refused record writes nothing');
      assert.equal(e.status(), before.status);
    }
  };
  return e;
}

test('AC13: a partial area keeps ready out and is listed in status.md; a re-review that covers it lets ready through', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('covered-area'), area('partial-area')] });
  e.finish('D001', { review_coverage: [cover('covered-area'), cover('partial-area', 'partial', 'The storage path was not read.')] });
  assert.match(e.status(), /partial-area/, 'status.md lists the outstanding area');
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:/);
  assert.equal(e.records().at(-1).event.state, 'published');

  // The re-review requests the outstanding area again; a dispatch resets delivery, so publication is recorded again.
  e.dispatch('D002', 'W-rev', { mode: 'resume', review_areas: [area('partial-area')] });
  e.finish('D002', { review_coverage: [cover('partial-area')] });
  e.publish();
  e.ready();
  assert.equal(e.records().at(-1).event.state, 'ready');
});

test('AC13: a review result without coverage leaves its areas outstanding, and the latest status of an area decides', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('only-area')] });
  e.finish('D001');
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:/);
  e.dispatch('D002', 'W-rev', { mode: 'resume', review_areas: [area('only-area')] });
  e.finish('D002', { review_coverage: [cover('only-area')] });
  e.publish();
  e.ready();

  const later = environment(t, { slug: 'later' });
  later.dispatch('D001', 'W-rev', { review_areas: [area('a-area')] });
  later.finish('D001', { review_coverage: [cover('a-area')] });
  later.dispatch('D002', 'W-rev', { mode: 'resume', review_areas: [area('a-area')] });
  later.finish('D002', { review_coverage: [cover('a-area', 'not-covered', 'The second pass found the area unreadable.')] });
  later.publish();
  later.refuses(() => later.ready(), /review-coverage-outstanding:/);
});

test('AC13: a task without review_areas reaches ready as before', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev');
  e.finish('D001');
  e.publish();
  e.ready();
  assert.equal(e.records().at(-1).event.state, 'ready');
  assert.doesNotMatch(e.status(), /outstanding review/i);
});

test('AC13: outstanding areas belong to their scope: a follow-up scope without areas reaches ready', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('scoped-area')] });
  e.finish('D001', { review_coverage: [cover('scoped-area', 'not-covered', 'Not reviewed.')] });
  e.put('follow-ups/F001/prompt.md', 'Follow-up request.\n');
  e.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-2', context_mode: 'reconstructed', prompt_path: 'follow-ups/F001/prompt.md' });
  e.rec({ type: 'route', scope: 'F001', route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'follow-ups/F001/prompt.md', quote: null });
  e.publish();
  e.ready();
  assert.equal(e.records().at(-1).event.state, 'ready');
});

test('AC13: review_areas are accepted only on READ ONLY dispatches, 1 to 30 distinct areas with a description of at most 500 characters', t => {
  const e = environment(t);
  const areas = count => Array.from({ length: count }, (_, index) => area('area-' + (index + 1)));
  e.refuses(() => e.dispatch('D001', 'W-w1', { role: 'kordrun:implementer', ownership: ['src/a'], review_areas: areas(1) }), 'a writer dispatch');
  e.refuses(() => e.dispatch('D001', 'W-w2', { role: 'kordrun:implementer', ownership: [], review_areas: areas(1) }), 'an empty ownership is a writer');
  e.refuses(() => e.dispatch('D001', 'W-w3', { ownership: ['READ ONLY', 'src/a'], review_areas: areas(1) }), 'READ ONLY plus a path is a writer');
  e.refuses(() => e.dispatch('D001', 'W-r1', { review_areas: [] }), 'no area');
  e.refuses(() => e.dispatch('D001', 'W-r2', { review_areas: areas(31) }), 'more than 30 areas');
  e.refuses(() => e.dispatch('D001', 'W-r3', { review_areas: [area('dup'), area('dup')] }), 'duplicate area IDs');
  e.refuses(() => e.dispatch('D001', 'W-r4', { review_areas: [area('long', 'x'.repeat(501))] }), 'a description over 500 characters');
  e.refuses(() => e.dispatch('D001', 'W-r5', { review_areas: [{ id: 'no-description' }] }), 'an area without a description');
  e.refuses(() => e.dispatch('D001', 'W-r6', { review_areas: [{ description: 'no id' }] }), 'an area without an id');
  e.refuses(() => e.dispatch('D001', 'W-r7', { review_areas: 'everything' }), 'areas that are not a list');
  e.dispatch('D001', 'W-ok', { review_areas: areas(30) });
  e.finish('D001', { review_coverage: areas(30).map(item => cover(item.id)) });
  e.dispatch('D002', 'W-ok2', { review_areas: [area('boundary', 'x'.repeat(500))] });
  assert.equal(e.records().filter(record => record.event.type === 'dispatch').length, 2);
});

test('AC13: review_coverage must list exactly the requested areas, partial and not-covered need a note, and only review dispatches may report it', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('area-a'), area('area-b')] });
  const result = coverage => () => e.finish('D001', { review_coverage: coverage });
  e.refuses(result([cover('area-a')]), 'an area is missing');
  e.refuses(result([cover('area-a'), cover('area-b'), cover('area-c')]), 'an unrequested area');
  e.refuses(result([cover('area-a'), cover('area-a')]), 'the same area twice');
  e.refuses(result([cover('area-a'), cover('area-b', 'partial')]), 'partial without a note');
  e.refuses(result([cover('area-a'), cover('area-b', 'not-covered')]), 'not-covered without a note');
  e.refuses(result([cover('area-a'), cover('area-b', 'mostly')]), 'an unknown status');
  e.refuses(result([cover('area-a'), { area: 'area-b', status: 'covered' }]), 'a missing note member');
  e.refuses(result([]), 'an empty list for a dispatch with areas');
  e.finish('D001', { review_coverage: [cover('area-a'), cover('area-b', 'partial', 'Only half of it.')] });

  // A result of a dispatch that requested no areas cannot report coverage: a focused test pass or an implementer never satisfies it.
  e.dispatch('D002', 'W-impl', { role: 'kordrun:implementer', ownership: [] });
  e.refuses(() => e.finish('D002', { review_coverage: [cover('area-b')] }), 'a writer result with coverage');
  e.finish('D002');
  e.dispatch('D003', 'W-rev-2', { });
  e.refuses(() => e.finish('D003', { review_coverage: [cover('area-b')] }), 'a review dispatch that requested no areas');
  e.finish('D003');
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:/);
});
