// Review coverage (issue #22, plan revision 2, AC13; follow-up F001 RF3): a review dispatch may request areas, its result reports per-area coverage, and a
// ready delivery is refused while requested areas are outstanding. An area belongs to the PR of the first delivery recorded after its requesting
// dispatch (a dispatch with no delivery after it belongs to the next PR published), carries across follow-ups, worker replacements and sessions, and
// is resolved only by a later review result that reports it covered; areas of another PR's delivery stay independent. Record-time rules only: the real
// recorder through the library on an unconfigured started task (as tests/route-record.test.mjs does). Nothing here reads a collector or the network.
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
const OTHER_PR = 'https://github.com/example/repo/pull/2';
const NEW_HEAD = 'b'.repeat(40);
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
    publish({ head = HEAD, pr = PR } = {}) { put('delivery/001.md', 'Published.\n'); return rec({ type: 'delivery', state: 'published', evidence_path: 'delivery/001.md', head_sha: head, pr_url: pr, open_items: [] }); },
    ready({ head = HEAD, pr = PR } = {}) { return rec({ type: 'delivery', state: 'ready', evidence_path: 'delivery/001.md', head_sha: head, pr_url: pr, open_items: [] }); },
    /** Start a numbered follow-up with its own lightweight route (it requests no review areas itself). */
    followUp(id = 'F001', session = 'session-2') {
      put(`follow-ups/${id}/prompt.md`, 'Follow-up request.\n');
      rec({ type: 'follow-up', action: 'start', follow_up_id: id, session_id: session, context_mode: 'reconstructed', prompt_path: `follow-ups/${id}/prompt.md` });
      rec({ type: 'route', scope: id, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: `follow-ups/${id}/prompt.md`, quote: null });
    },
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

// Follow-up F001 (finding RF3): an unresolved review area belongs to the delivery (the PR) it was requested for, so it carries forward
// across follow-ups, worker replacements, sessions and new commits of the same PR. Only a later explicit review result that reports the
// area `covered` resolves it. Delivery identity used here: an area belongs to the PR (`pr_url`) of the first delivery record
// (published, ready or merged) recorded after the dispatch that requested it; a dispatch with no delivery record after it belongs to the
// next PR published. The head does not matter: a new head of the same PR is the same delivery.
const outstandingIn = (e, pattern) => assert.match(e.status(), pattern, 'status.md lists the outstanding area');
const noneIn = e => assert.match(e.status(), /Outstanding review areas \([^)]*\): none\./, 'status.md lists no outstanding area');

for (const [name, publishAs] of [['at the same head', {}], ['at a new head', { head: NEW_HEAD }]]) {
  test(`AC13/RF3: an area left not-covered still blocks ready after a follow-up that requests no review areas, for the same PR ${name}`, t => {
    const e = environment(t);
    e.dispatch('D001', 'W-rev', { review_areas: [area('scoped-area')] });
    e.finish('D001', { review_coverage: [cover('scoped-area', 'not-covered', 'Not reviewed.')] });
    e.publish();
    e.refuses(() => e.ready(), /review-coverage-outstanding:/);
    e.followUp();
    e.publish(publishAs);
    outstandingIn(e, /scoped-area/);
    e.refuses(() => e.ready(publishAs), /review-coverage-outstanding:.*scoped-area/);
    assert.equal(e.records().at(-1).event.state, 'published', 'the publication stays the latest delivery record');
  });
}

test('AC13/RF3: an area left not-covered blocks ready after a follow-up even when no delivery was published before it', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('scoped-area')] });
  e.finish('D001', { review_coverage: [cover('scoped-area', 'not-covered', 'Not reviewed.')] });
  e.followUp();
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*scoped-area/);
});

test('AC13/RF3: a partial area carries across a follow-up and blocks ready', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('covered-area'), area('partial-area')] });
  e.finish('D001', { review_coverage: [cover('covered-area'), cover('partial-area', 'partial', 'The storage path was not read.')] });
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:/);
  e.followUp();
  e.publish();
  outstandingIn(e, /partial-area/);
  assert.doesNotMatch(e.status(), /covered-area: /, 'only the unresolved area is listed');
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*partial-area \(partial by D001\)/);
});

test('AC13/RF3: an area whose review result reported no coverage stays outstanding across a follow-up', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('silent-area')] });
  e.finish('D001');
  e.publish();
  e.followUp();
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*silent-area/);
});

test('AC13/RF3: a later explicit re-review in the follow-up that reports the area covered lets ready through, and only then', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('open-area'), area('other-area')] });
  e.finish('D001', { review_coverage: [cover('open-area', 'not-covered', 'Not reviewed.'), cover('other-area', 'partial', 'Half read.')] });
  e.publish();
  e.followUp();
  // A re-review of one area leaves the other outstanding.
  e.dispatch('D002', 'W-rev-2', { review_areas: [area('open-area')] });
  e.finish('D002', { review_coverage: [cover('open-area')] });
  e.publish();
  outstandingIn(e, /other-area/);
  assert.doesNotMatch(e.status(), /open-area: /, 'the resolved area is no longer listed');
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*other-area/);
  // A re-review that again reports not-covered resolves nothing.
  e.dispatch('D003', 'W-rev-3', { review_areas: [area('other-area')] });
  e.finish('D003', { review_coverage: [cover('other-area', 'not-covered', 'Still not read.')] });
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*other-area \(not-covered by D003\)/);
  e.dispatch('D004', 'W-rev-4', { review_areas: [area('other-area')] });
  e.finish('D004', { review_coverage: [cover('other-area')] });
  e.publish();
  noneIn(e);
  e.ready();
  assert.equal(e.records().at(-1).event.state, 'ready');
});

test('AC13/RF3: neither a follow-up continuation, a replacement reviewer nor a new follow-up session resolves an outstanding area', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('stuck-area')] });
  e.finish('D001', { review_coverage: [cover('stuck-area', 'not-covered', 'Not reviewed.')] });
  e.publish();
  e.followUp('F001', 'session-2');
  // The follow-up continues in a new session.
  e.rec({ type: 'follow-up', action: 'continue', follow_up_id: 'F001', session_id: 'session-3', context_mode: 'continued', prompt_path: 'follow-ups/F001/prompt.md' });
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*stuck-area/);
  // A replacement reviewer without coverage (it requests no areas, so it cannot report any).
  e.dispatch('D002', 'W-rev', { mode: 'replacement', reason: 'the first reviewer ran out of context' });
  e.finish('D002');
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*stuck-area/);
  // A new review dispatch that requests no areas is not an explicit re-review either.
  e.dispatch('D003', 'W-rev-3');
  e.finish('D003');
  e.publish();
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*stuck-area/);
  // The follow-up ends and the next one starts in a fresh session.
  e.put('follow-ups/F001/finish.md', 'Finished.\n');
  e.rec({ type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path: 'follow-ups/F001/finish.md' });
  e.followUp('F002', 'session-4');
  e.publish();
  outstandingIn(e, /stuck-area/);
  e.refuses(() => e.ready(), /review-coverage-outstanding:.*stuck-area/);
  // Only an explicit covered result resolves it.
  e.dispatch('D004', 'W-rev-4', { review_areas: [area('stuck-area')] });
  e.finish('D004', { review_coverage: [cover('stuck-area')] });
  e.publish();
  noneIn(e);
  e.ready();
});

test('AC13/RF3: an area outstanding for a delivery of another PR does not block ready of the new PR', t => {
  const e = environment(t);
  e.dispatch('D001', 'W-rev', { review_areas: [area('first-pr-area')] });
  e.finish('D001', { review_coverage: [cover('first-pr-area', 'not-covered', 'Not reviewed.')] });
  e.publish({ pr: PR });
  e.refuses(() => e.ready({ pr: PR }), /review-coverage-outstanding:/);
  // The follow-up delivers a different PR: the area belongs to the first PR's delivery.
  e.followUp();
  e.publish({ pr: OTHER_PR, head: NEW_HEAD });
  noneIn(e);
  e.ready({ pr: OTHER_PR, head: NEW_HEAD });
  assert.equal(e.records().at(-1).event.state, 'ready');
  // Control: the first PR is still blocked by its own area when it is published again in the same follow-up.
  const same = environment(t, { slug: 'same-pr' });
  same.dispatch('D001', 'W-rev', { review_areas: [area('first-pr-area')] });
  same.finish('D001', { review_coverage: [cover('first-pr-area', 'not-covered', 'Not reviewed.')] });
  same.publish({ pr: PR });
  same.followUp();
  same.publish({ pr: PR, head: NEW_HEAD });
  same.refuses(() => same.ready({ pr: PR, head: NEW_HEAD }), /review-coverage-outstanding:.*first-pr-area/);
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
