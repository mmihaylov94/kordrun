// Repair rounds (issue #22, plan revision 2, AC11 and AC12; decisions/002: a checkpoint does not close a round). Record-time rules only: every
// case runs the real recorder through the library on an unconfigured started task, as tests/route-record.test.mjs does, and the replay of
// what was recorded must stay valid. Nothing here reads a collector, a session, a credential or the network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createProject } from './runtime-fixtures.mjs';
import { recordTask, readTaskRecords } from '../tools/workflow/task-record.mjs';

const TASKS_ROOT = 'docs/tasks';
const IMPLEMENTER = 'kordrun:implementer';
const REVIEWER = 'kordrun:code-reviewer';
const READ_ONLY = ['READ ONLY'];

/** A started task recorded through the library; `route` is 'full' (an escalation as the first route), 'lightweight' or null. */
function environment(t, { slug = 'repair', route = 'full', workflow = 'feature' } = {}) {
  const p = createProject(t, { config: null, remoteName: 'origin' });
  const started = p.start(slug, workflow === 'bug' ? ['--workflow', 'bug'] : []);
  const taskPath = started.taskPath;
  const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
  const rec = (event, extra = {}) => recordTask(p.root, taskPath, event, { tasksRoot: TASKS_ROOT, adoptLegacy: true, workflow, ...extra });
  const records = () => readTaskRecords(p.root, taskPath, { tasksRoot: TASKS_ROOT });
  const e = {
    p, taskPath, put, rec, records, count: () => records().length,
    status: () => readFileSync(join(p.root, taskPath, 'status.md'), 'utf8'),
    dispatch(id, worker, role = IMPLEMENTER, extra = {}) {
      put(`agents/${id}-prompt.md`, `Prompt ${id}\n`);
      return rec({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode: 'new', role, prompt_path: `agents/${id}-prompt.md`, ...extra });
    },
    finish(id, outcome = 'completed', extra = {}) {
      put(`agents/${id}-result.md`, `Result ${id}\n`);
      return rec({ type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...extra });
    },
    /** A dispatch followed by its result (the worker is idle again). */
    work(id, worker, role = IMPLEMENTER, extra = {}) { e.dispatch(id, worker, role, extra); return e.finish(id); },
    findings(path, text) { put(path, text + '\n'); return path; },
    round(fields = {}) {
      const path = fields.findings_path ?? 'reviews/round-1.md';
      if (!fields.keepFile) e.findings(path, fields.text ?? 'Findings for ' + path);
      const { keepFile, text, ...event } = fields;
      const body = { type: 'repair-round', scope: null, round: 1, findings_path: path, finding_ids: ['f-1', 'f-2', 'f-3', 'f-4'],
        findings_by_owner: { 'W-a': ['f-1', 'f-2'], 'W-b': ['f-3'], 'W-c': ['f-4'] }, reviewer: 'W-rev', ...event };
      return rec(Object.fromEntries(Object.entries(body).filter(([, value]) => value !== undefined)));
    },
    escalate(triggers = ['risk-gate']) {
      put('decisions/001-escalation.md', 'Escalation evidence.\n');
      return e.rec({ type: 'route', scope: null, route: 'full', source: 'escalation', triggers, reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
    },
    /** A refused record leaves the count and the status view exactly as they were. */
    refuses(action, pattern) {
      const before = { count: e.count(), status: e.status() };
      if (pattern) assert.throws(action, pattern); else assert.throws(action);
      assert.equal(e.count(), before.count, 'a refused record writes nothing');
      assert.equal(e.status(), before.status);
    }
  };
  if (route === 'full') e.escalate();
  else if (route === 'lightweight') e.rec({ type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null });
  return e;
}
/** Three implementers and an independent reviewer, all idle. */
function team(e) {
  e.work('D001', 'W-a'); e.work('D002', 'W-b'); e.work('D003', 'W-c');
  e.work('D004', 'W-rev', REVIEWER, { ownership: READ_ONLY });
}

test('AC11: the three-worker repair replay: round 1 with three owners and an independent reviewer, the dispatch rules inside the round, then round 2', t => {
  const e = environment(t);
  team(e);
  // Before any round: no repair_round is needed for ordinary dispatches, and invalid rounds are refused without writing anything.
  e.work('D005', 'W-docs', 'kordrun:docs-updater');
  e.refuses(() => e.round({ round: 2 }), /repair/);
  e.refuses(() => e.round({ reviewer: 'W-a' }), /repair-reviewer-not-independent:/);
  e.refuses(() => e.round({ reviewer: 'W-docs' }), /repair-reviewer-not-independent:/);
  e.refuses(() => e.round({ findings_by_owner: { 'W-a': ['f-1', 'f-2', 'f-3', 'f-4'], 'W-rev': [] }, reviewer: 'W-x' }), 'an owner without findings');
  e.refuses(() => e.round({ findings_by_owner: { 'W-a': ['f-1', 'f-2'], 'W-b': ['f-3'] } }), 'f-4 has no owner');
  e.refuses(() => e.round({ findings_by_owner: { 'W-a': ['f-1', 'f-2', 'f-9'], 'W-b': ['f-3'], 'W-c': ['f-4'] } }), 'an owned finding that is not in finding_ids');
  e.refuses(() => e.round({ findings_by_owner: {} }), 'no owner at all');
  e.refuses(() => e.round({ finding_ids: [] }), 'no findings');
  e.refuses(() => e.round({ finding_ids: Array.from({ length: 51 }, (_, index) => 'f-' + (index + 1)), findings_by_owner: { 'W-a': Array.from({ length: 51 }, (_, index) => 'f-' + (index + 1)) } }), 'more than 50 findings');
  e.refuses(() => e.round({ scope: 'F001' }), 'a scope that is not current');
  e.refuses(() => e.round({ findings_path: '../outside.md', keepFile: true }), 'a path outside the task');
  e.refuses(() => e.round({ findings_path: 'reviews/missing.md', keepFile: true }), 'a findings file that does not exist');
  e.refuses(() => e.round({ reviewer: 'W-a', findings_by_owner: { 'W-b': ['f-1', 'f-2', 'f-3', 'f-4'] } }), /repair-reviewer-not-independent:/);

  const before = e.count();
  e.round();
  assert.equal(e.count(), before + 1);
  const recorded = e.records().at(-1);
  assert.equal(recorded.event.type, 'repair-round');
  assert.equal(recorded.event.round, 1);
  assert.deepEqual(recorded.event.findings_by_owner, { 'W-a': ['f-1', 'f-2'], 'W-b': ['f-3'], 'W-c': ['f-4'] });
  assert.equal(recorded.evidence.path, 'reviews/round-1.md', 'the findings file is hashed as evidence');
  const status = e.status();
  assert.match(status, /reviews\/round-1\.md/);
  for (const owner of ['W-a', 'W-b', 'W-c']) assert.ok(status.includes(owner), 'status.md names the owner ' + owner);

  // While the round is open every writer dispatch to one of its owners carries the round.
  e.refuses(() => e.dispatch('D006', 'W-a', IMPLEMENTER, { mode: 'resume' }), /repair-round-required:/);
  e.refuses(() => e.dispatch('D006', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 2 }), /repair-round-mismatch:/);
  e.refuses(() => e.dispatch('D006', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 0 }));
  e.refuses(() => e.dispatch('D006', 'W-d', IMPLEMENTER, { repair_round: 1 }), /repair-round-mismatch:/);
  e.dispatch('D006', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 1 });
  e.finish('D006');
  e.refuses(() => e.dispatch('D007', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 1 }), /repair/);
  // A worker that owns nothing in the round needs no round (new slices, docs after a clean review).
  e.work('D007', 'W-docs', 'kordrun:docs-updater', { mode: 'resume' });
  // A checkpoint does not close the round (decisions/002).
  e.rec({ type: 'checkpoint', stage: 'repair', next_action: 'Continue the round', open_items: [] });
  e.refuses(() => e.dispatch('D008', 'W-b', IMPLEMENTER, { mode: 'resume' }), /repair-round-required:/);
  e.dispatch('D008', 'W-b', IMPLEMENTER, { mode: 'resume', repair_round: 1 });
  e.finish('D008');
  e.work('D009', 'W-c', IMPLEMENTER, { mode: 'resume', repair_round: 1 });
  // The reviewer of the round: READ ONLY, carrying the round, and only the round's reviewer.
  e.refuses(() => e.dispatch('D010', 'W-rev', REVIEWER, { mode: 'resume', repair_round: 1 }), /repair/i);
  e.refuses(() => e.dispatch('D010', 'W-rev2', REVIEWER, { ownership: READ_ONLY, repair_round: 1 }), /repair-round-mismatch:/);
  e.work('D010', 'W-rev', REVIEWER, { mode: 'resume', ownership: READ_ONLY, repair_round: 1 });

  // Round 2: the identical findings file is no new evidence; a new owner ID is accepted within the round.
  e.refuses(() => e.round({ round: 2, findings_path: 'reviews/round-2.md', text: 'Findings for reviews/round-1.md' }), /repair-no-new-evidence:/);
  e.refuses(() => e.round({ round: 1, findings_path: 'reviews/round-2.md' }), 'round 1 again');
  e.refuses(() => e.round({ round: 3, findings_path: 'reviews/round-2.md' }), 'a round that skips');
  e.round({ round: 2, findings_path: 'reviews/round-2.md', findings_by_owner: { 'W-a': ['f-1', 'f-2'], 'W-new': ['f-3', 'f-4'] } });
  assert.equal(e.records().at(-1).event.round, 2);
  e.refuses(() => e.dispatch('D011', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 1 }), /repair-round-mismatch:/);
  e.work('D011', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 2 });
  e.refuses(() => e.dispatch('D012', 'W-new', IMPLEMENTER), /repair-round-required:/);
  e.work('D012', 'W-new', IMPLEMENTER, { repair_round: 2 });
  // W-b and W-c own nothing in round 2: the round they were in is closed by the later overlapping round.
  e.work('D013', 'W-b', IMPLEMENTER, { mode: 'resume' });
  assert.match(e.status(), /reviews\/round-2\.md/);
});

test('AC11: a round 3 is refused without a recorded user authorization; a valid authorization opens it once and cannot be reused', t => {
  const e = environment(t, { slug: 'budget' });
  team(e);
  e.round();
  e.round({ round: 2, findings_path: 'reviews/round-2.md' });
  e.put('prompts/002.md', 'The user said: allow a third repair round for these findings.\n');
  e.put('prompts/003.md', 'The user said: and a fourth round is fine too.\n');
  const third = { round: 3, findings_path: 'reviews/round-3.md' };
  e.refuses(() => e.round(third), /repair-budget-exhausted:/);
  const authorization = { evidence_path: 'prompts/002.md', quote: 'allow a third repair round for these findings' };
  e.refuses(() => e.round({ ...third, authorization: { ...authorization, quote: 'a sentence that is not in the file' } }), /authorization-invalid:/);
  e.refuses(() => e.round({ ...third, authorization: { ...authorization, quote: '' } }), /authorization-invalid:|repair/);
  e.refuses(() => e.round({ ...third, authorization: { ...authorization, quote: 'x'.repeat(501) } }), /authorization-invalid:|repair/);
  e.refuses(() => e.round({ ...third, authorization: { evidence_path: 'agents/D001-result.md', quote: 'Result D001' } }), /authorization-invalid:/);
  e.refuses(() => e.round({ ...third, authorization: { evidence_path: 'prompts/404.md', quote: 'anything' } }), /authorization-invalid:/);
  e.round({ ...third, authorization });
  assert.equal(e.records().at(-1).event.round, 3);
  assert.deepEqual(e.records().at(-1).event.authorization, authorization);
  e.refuses(() => e.round({ round: 4, findings_path: 'reviews/round-4.md', authorization }), /authorization-invalid:/);
  e.round({ round: 4, findings_path: 'reviews/round-4.md', authorization: { evidence_path: 'prompts/003.md', quote: 'a fourth round is fine too' } });
  assert.equal(e.records().at(-1).event.round, 4);
});

test('AC11: an open round is closed by an outcome record, not by a checkpoint; a dispatch needs no round afterwards', t => {
  const e = environment(t, { slug: 'close' });
  team(e);
  e.round();
  e.rec({ type: 'checkpoint', stage: 'repair', next_action: 'Continue', open_items: [] });
  e.refuses(() => e.dispatch('D005', 'W-a', IMPLEMENTER, { mode: 'resume' }), /repair-round-required:/);
  e.put('outcomes/001.md', 'The work is complete for now.\n');
  e.rec({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' });
  e.work('D005', 'W-a', IMPLEMENTER, { mode: 'resume' });
  assert.equal(e.records().filter(record => record.event.type === 'dispatch').length, 5);
});

test('AC12: a replacement or another worker cannot reset the budget; one replacement is allowed after a failed or cancelled result', t => {
  const e = environment(t, { slug: 'replace' });
  team(e);
  e.round();
  e.dispatch('D005', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 1 });
  e.finish('D005', 'failed');
  e.dispatch('D006', 'W-a', IMPLEMENTER, { mode: 'replacement', reason: 'The worker ran out of turns.', repair_round: 1 });
  e.finish('D006');
  e.refuses(() => e.dispatch('D007', 'W-a', IMPLEMENTER, { mode: 'resume', repair_round: 1 }), /repair/);
  e.round({ round: 2, findings_path: 'reviews/round-2.md' });
  // Round 3 with brand-new owners and a brand-new reviewer is still round 3: identity and mode never reset the count.
  e.refuses(() => e.round({ round: 3, findings_path: 'reviews/round-3.md', findings_by_owner: { 'W-z': ['f-1', 'f-2', 'f-3', 'f-4'] }, reviewer: 'W-rev-3' }), /repair-budget-exhausted:/);
  e.refuses(() => e.round({ round: 1, findings_path: 'reviews/round-3.md', findings_by_owner: { 'W-z': ['f-1', 'f-2', 'f-3', 'f-4'] }, reviewer: 'W-rev-3' }), /repair/);
});

test('AC12: resume after two rounds in a new reconstructed session: overlapping finding IDs and a declared prior_rounds cannot open another round', t => {
  const e = environment(t, { slug: 'session' });
  team(e);
  e.round();
  e.round({ round: 2, findings_path: 'reviews/round-2.md' });
  e.put('follow-ups/F001/prompt.md', 'Follow-up: the same findings are still open.\n');
  e.rec({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: 'session-2', context_mode: 'reconstructed', prompt_path: 'follow-ups/F001/prompt.md' });
  e.rec({ type: 'route', scope: 'F001', route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'follow-ups/F001/prompt.md', quote: null });
  const inScope = fields => e.round({ scope: 'F001', findings_path: 'follow-ups/F001/round-1.md', findings_by_owner: { 'W-n': ['f-1', 'f-2', 'f-3', 'f-4'] }, reviewer: 'W-rev-n', ...fields });
  e.refuses(() => e.round({ scope: null, round: 3, findings_path: 'reviews/round-3.md' }), 'the task scope is not the current scope any more');
  e.refuses(() => inScope({ round: 1 }), /repair/);
  e.refuses(() => inScope({ round: 2 }), /repair/);
  e.refuses(() => inScope({ round: 3 }), /repair-budget-exhausted:/);

  // The same budget through a declaration: a fresh finding set that declares two earlier rounds is round 3, which needs an authorization.
  const fresh = fields => inScope({ finding_ids: ['g-1', 'g-2'], findings_by_owner: { 'W-n': ['g-1', 'g-2'] }, prior_rounds: 2, prior_evidence_path: 'follow-ups/F001/prompt.md', ...fields });
  e.refuses(() => fresh({ round: 1 }), /repair/);
  e.refuses(() => fresh({ round: 3 }), /repair-budget-exhausted:/);
  e.refuses(() => fresh({ round: 3, prior_evidence_path: undefined }), 'prior_rounds needs its evidence file');
  e.refuses(() => fresh({ round: 3, prior_rounds: 3 }), 'prior_rounds is at most 2');
  e.refuses(() => fresh({ round: 3, prior_evidence_path: 'follow-ups/F001/missing.md' }), 'the evidence file must exist');
  // prior_rounds 0 is a plain first round of a new finding set.
  fresh({ round: 1, prior_rounds: 0, prior_evidence_path: undefined });
  assert.equal(e.records().at(-1).event.scope, 'F001');
  assert.equal(e.records().at(-1).event.round, 1);
  // prior_rounds only on the first round of a finding set.
  e.refuses(() => fresh({ round: 2, findings_path: 'follow-ups/F001/round-2.md' }), /repair/);
});

test('AC12: escalating to the full route does not reset the count; a repair-exhausted escalation needs round 2 once the scope has repair rounds', t => {
  const e = environment(t, { slug: 'escalate', route: 'lightweight' });
  e.work('D001', 'W-impl');
  e.work('D002', 'W-rev', REVIEWER, { ownership: READ_ONLY });
  const owners = { 'W-impl': ['f-1', 'f-2'] };
  const base = { finding_ids: ['f-1', 'f-2'], findings_by_owner: owners };
  e.round({ ...base });
  e.work('D003', 'W-impl', IMPLEMENTER, { mode: 'resume', repair_round: 1 });
  e.refuses(() => e.escalate(['repair-exhausted']), 'only one round is recorded: the escalation is not warranted yet');
  e.round({ ...base, round: 2, findings_path: 'reviews/round-2.md' });
  e.work('D004', 'W-impl', IMPLEMENTER, { mode: 'resume', repair_round: 2 });
  e.escalate(['repair-exhausted']);
  assert.equal(e.records().at(-1).event.route, 'full');
  e.refuses(() => e.round({ ...base, round: 3, findings_path: 'reviews/round-3.md', findings_by_owner: { 'W-impl-2': ['f-1', 'f-2'] }, reviewer: 'W-rev-2' }), /repair-budget-exhausted:/);
  e.refuses(() => e.round({ ...base, round: 1, findings_path: 'reviews/round-3.md', findings_by_owner: { 'W-impl-2': ['f-1', 'f-2'] }, reviewer: 'W-rev-2' }), /repair/);
  // A repair-exhausted escalation of a scope without any repair round is not blocked by this rule.
  const plain = environment(t, { slug: 'plain', route: 'lightweight' });
  plain.escalate(['repair-exhausted']);
  assert.equal(plain.records().at(-1).event.route, 'full');
});
