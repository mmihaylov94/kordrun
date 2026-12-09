// The test writer's cheaper default and how the recorder treats it (task 2026-12-09-project-skills-agents-testing, plan revision 2 section
// 3.5; acceptance criterion AC10): Sonnet at medium effort by default with a project override, no test writer in a lightweight feature,
// exactly one identity in a lightweight bug, repairs that resume the same worker, and the four-part compact handoff in the protocol text.
//
// Every test is a FIXTURE test (isolated temporary repositories, the real runtime CLI). They prove what the runtime computes and records.
// They do not measure tokens or cost and say nothing about how a live Sonnet session behaves at medium effort.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, pluginProfiles } from './config-fixtures.mjs';
import { routingHarness, specialistsConfig, mergeConfig, lightweightRoute } from './routing-fixtures.mjs';

const REFUSED = /route lightweight: record an escalation to full before dispatching kordrun:test-writer/;
const read = rel => readFileSync(join(REPO, ...rel.split('/')), 'utf8');

test('AC10 the installed definition and the shared defaults make the test writer Sonnet at medium effort with 60 turns', () => {
  assert.deepEqual(pluginProfiles()['test-writer'], { model: 'sonnet', effort: 'medium', max_turns: 60 });
  const defaults = JSON.parse(read('tools/workflow/config-defaults.v1.json'));
  assert.deepEqual(defaults.values.agents.profiles['test-writer'], { model: 'sonnet', effort: 'medium', max_turns: 60 });
  // The other roles keep their profiles: only the test writer was lowered.
  assert.deepEqual(defaults.values.agents.profiles.implementer, { model: 'opus', effort: 'high', max_turns: 80 });
  assert.deepEqual(defaults.values.agents.profiles['code-reviewer'], { model: 'opus', effort: 'xhigh', max_turns: 40 });
  // The two sources agree role by role on model, effort and cap.
  for (const [role, profile] of Object.entries(defaults.values.agents.profiles)) assert.deepEqual(pluginProfiles()[role], profile, role);
});

test('AC10 dispatch-profile sends sonnet and medium by default and effort high when the project profile says so', t => {
  const plain = routingHarness(t, { config: specialistsConfig({ specialists: null }) });
  const byDefault = plain.dp('test-writer', 'W-test');
  assert.equal(byDefault.status, 0, byDefault.raw);
  assert.equal(byDefault.out.decision, 'dispatch');
  assert.deepEqual(byDefault.out.agent_parameters, { model: 'sonnet', effort: 'medium' });
  assert.deepEqual(byDefault.out.profile_evidence.requested.max_turns, { value: 60, via: 'definition' });

  const raised = routingHarness(t, { config: specialistsConfig({ specialists: null, patch: { agents: { profiles: { 'test-writer': { effort: 'high' } } } } }), slug: 'raised' });
  const out = raised.dp('test-writer', 'W-test');
  assert.equal(out.status, 0, out.raw);
  assert.deepEqual(out.out.agent_parameters, { model: 'sonnet', effort: 'high' }, 'a project profile raises the effort and keeps the default model');
  assert.equal(out.out.profile_evidence.configured.effort, 'high');
  assert.equal(out.out.profile_evidence.effective.effort, 'high');
  // Other roles are not affected by the test writer's override.
  assert.equal(raised.dp('implementer', 'W-impl').out.agent_parameters.effort, 'high');
  assert.equal(plain.dp('docs-updater', 'W-docs').out.agent_parameters.effort, 'medium');
});

test('AC10 a repair of an existing test-writer worker is a resume of the same runtime ID; a raised profile asks for a replacement instead', t => {
  const h = routingHarness(t, { config: specialistsConfig({ specialists: null }), workflow: 'bug' });
  h.dispatch('D001', 'W-test', 'test-writer');
  h.finish('D001', 'agent-test-1');
  const repair = h.dp('test-writer', 'W-test');
  assert.equal(repair.out.decision, 'resume');
  assert.equal(repair.out.mode, 'resume');
  assert.equal(repair.out.call, 'send-message');
  assert.equal(repair.out.runtime_id, 'agent-test-1', 'the repair goes back to the same runtime');
  assert.deepEqual(repair.out.agent_parameters, {}, 'a resume sends no profile parameters');
  h.dispatch('D002', 'W-test', 'test-writer', { out: repair.out });
  h.finish('D002', 'agent-test-1');
  const again = h.dp('test-writer', 'W-test');
  assert.equal(again.out.decision, 'resume');
  assert.equal(again.out.runtime_id, 'agent-test-1');
  assert.deepEqual(h.dispatchEvents().map(event => [event.dispatch_id, event.mode, event.runtime_id ?? null]), [['D001', 'new', null], ['D002', 'resume', 'agent-test-1']]);

  // Raising the profile in the committed configuration changes what a resume could honor: a replacement is required, with the change named.
  h.p.commitConfig(mergeConfig(specialistsConfig({ specialists: null }), { agents: { profiles: { 'test-writer': { effort: 'high' } } } }));
  assert.equal(h.resume().configuration.status, 'appended');
  const raised = h.dp('test-writer', 'W-test');
  assert.equal(raised.out.decision, 'replacement-required');
  assert.deepEqual(raised.out.profile_change, [{ field: 'effort', from: 'medium', to: 'high' }]);
  assert.deepEqual(raised.out.agent_parameters, { model: 'sonnet', effort: 'high' });
});

test('AC10 a lightweight feature refuses kordrun:test-writer and still accepts its implementer and reviewer', t => {
  const h = routingHarness(t, { config: specialistsConfig({ specialists: null }), workflow: 'feature' });
  h.recordOk(lightweightRoute());
  const writer = h.dp('test-writer', 'W-test').out;
  assert.equal(writer.decision, 'dispatch', 'dispatch-profile decides the profile, the route rule is the recorder\'s');
  h.reject(h.eventFor(writer, 'D001', 'W-test', 'test-writer'), REFUSED);
  assert.deepEqual(h.dispatchEvents(), []);
  h.dispatch('D001', 'W-impl', 'implementer');
  h.finish('D001', 'agent-impl');
  h.dispatch('D002', 'W-review', 'code-reviewer');
  assert.deepEqual(h.dispatchEvents().map(event => event.role), ['kordrun:implementer', 'kordrun:code-reviewer']);
  // The implementer resumes for repairs (the replay's "a refused test-writer item becomes the implementer's resume").
  h.finish('D002', 'agent-review');
  assert.equal(h.dp('implementer', 'W-impl').out.decision, 'resume');
});

test('AC10 a lightweight bug allows exactly one test-writer identity, its resumes, and refuses a second identity', t => {
  const h = routingHarness(t, { config: specialistsConfig({ specialists: null }), workflow: 'bug' });
  h.recordOk(lightweightRoute());
  h.dispatch('D001', 'W-test-a', 'test-writer');
  h.finish('D001', 'agent-test-a');
  const second = h.dp('test-writer', 'W-test-b').out;
  h.reject(h.eventFor(second, 'D002', 'W-test-b', 'test-writer'), REFUSED);
  const resume = h.dp('test-writer', 'W-test-a').out;
  assert.equal(resume.decision, 'resume');
  h.dispatch('D002', 'W-test-a', 'test-writer', { out: resume });
  assert.deepEqual(h.dispatchEvents().map(event => [event.worker_id, event.mode]), [['W-test-a', 'new'], ['W-test-a', 'resume']]);
  // The same refusal when asked through the recorder for the full route's other roles: a planner is not a lightweight bug role either.
  const planner = h.dp('planner', 'W-plan').out;
  h.reject(h.eventFor(planner, 'D003', 'W-plan', 'planner'), /route lightweight: record an escalation to full before dispatching kordrun:planner/);
});

test('AC10 test-writer.md and WORKFLOW.md carry the four-part compact handoff', () => {
  const parts = [/changed\s+behavio(?:u)?r/i, /relevant\s+files/i, /existing\s+coverage/i, /scoped\s+test\s+command/i];
  for (const rel of ['plugin/agents/test-writer.md', 'plugin/docs/WORKFLOW.md']) {
    const text = read(rel);
    for (const part of parts) assert.match(text, part, `${rel} names ${part}`);
  }
  const agent = read('plugin/agents/test-writer.md');
  assert.match(agent, /four parts|four-part/i, 'the definition says the handoff has four parts');
  assert.match(agent, /resume of the same worker|same worker/i, 'repairs resume the same worker');
  assert.match(agent, /medium/i, 'the default effort is stated');
  assert.doesNotMatch(agent, /^effort: high$/m, 'the definition no longer pins high effort');
});
