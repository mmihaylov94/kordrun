// Project specialist routing and `dispatch-profile --agent` (task 2026-12-09-project-skills-agents-testing, plan revision 2 sections 3.1
// and 3.3; acceptance criteria AC4, AC5 and AC7). `runtime routing --role <role> --tags <tags>` ranks the declared specialists with
// code; dispatch-profile evaluates the logical role's profile against the specialist's definition.
//
// Every test is a FIXTURE test: isolated temporary git repositories with `.claude/agents/*.md` files and a version 2 configuration
// that declares `agents.specialists`, driven through the real runtime CLI. Nothing here proves how a live Claude session behaves.
// The tests that resume a worker (anchor and --agent) need the recorder fields and run after that slice joined.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  routingHarness, specialistsConfig, mergeConfig, agentText, lfSha, agentPath, STANDARD_AGENTS, STANDARD_SPECIALISTS
} from './routing-fixtures.mjs';

const BUILTIN_KEYS = ['kind', 'schema', 'configured', 'task', 'role', 'agent_type', 'worker_id', 'decision', 'mode', 'call', 'runtime_id', 'agent_parameters', 'profile_evidence',
  'fresh_agent_parameters', 'fresh_profile_evidence', 'reason', 'profile_change', 'config_record', 'fields', 'diagnostics'];
const diagnosticCodes = result => (result.out?.diagnostics ?? []).map(item => item.code);
const names = list => list.map(item => item.agent);
const byAgent = list => Object.fromEntries(list.map(item => [item.agent, item]));

/** Three agents for the ranking tests: equal overlap in a declaration order that differs from the alphabet, and a deeper match declared later. */
function rankingHarness(t, specialists) {
  const files = Object.fromEntries(['zeta-ui', 'alpha-ui', 'ui-deep', 'one-tag'].map(name => [name, agentText(name, { maxTurns: 60 })]));
  return routingHarness(t, { config: specialistsConfig({ specialists }), agents: files });
}
const RANKED = [
  { agent: 'zeta-ui', roles: ['implementer'], tags: ['ui', 'compose'] },
  { agent: 'alpha-ui', roles: ['implementer'], tags: ['ui', 'compose'] },
  { agent: 'ui-deep', roles: ['implementer'], tags: ['compose', 'ui', 'deep'] },
  { agent: 'one-tag', roles: ['implementer'], tags: ['ui'] }
];

/** Every definition problem next to one good specialist: wide declarations over the same role and tag. */
const WIDE = [
  { agent: 'android-ui', roles: ['implementer'], tags: ['compose'] },
  { agent: 'ghost', roles: ['implementer'], tags: ['compose'] },
  { agent: 'draft', roles: ['implementer'], tags: ['compose'] },
  { agent: 'edited', roles: ['implementer'], tags: ['compose'] },
  { agent: 'mismatch', roles: ['implementer'], tags: ['compose'] },
  { agent: 'garbled', roles: ['implementer'], tags: ['compose'] },
  { agent: 'ui-reviewer', roles: ['code-reviewer'], tags: ['compose'] },
  { agent: 'other-tag', roles: ['implementer'], tags: ['data'] }
];
function wideHarness(t) {
  const agents = {
    'android-ui': agentText('android-ui'), edited: agentText('edited'), 'ui-reviewer': agentText('ui-reviewer', { maxTurns: 40 }), 'other-tag': agentText('other-tag'),
    mismatch: agentText('mismatch', { nameLine: 'name: someone-else' }), garbled: 'There is no frontmatter in this file.\n'
  };
  const h = routingHarness(t, { config: specialistsConfig({ specialists: WIDE }), agents });
  h.writeRepo(agentPath('draft'), agentText('draft'));                          // untracked
  h.writeRepo(agentPath('edited'), agentText('edited', { effort: 'low' }));      // tracked, then edited
  return h;
}

// ---------------------------------------------------------------------------------------------------------------
// AC4: candidates, ranking and fallback reasons

test('AC4 the matching specialist is selected first, with the definition hash, the matched tags and the profile decision', t => {
  const h = routingHarness(t);
  const result = h.routing({ role: 'implementer', tags: ['compose'] });
  assert.equal(result.status, 0, result.raw);
  const agents = result.out.agents;
  assert.equal(agents.role, 'implementer');
  assert.deepEqual(agents.tags, ['compose']);
  assert.equal(agents.fallback_reason, null);
  assert.deepEqual(agents.selected, { source: 'project', name: 'android-ui' });
  const [first] = agents.candidates;
  assert.equal(first.agent, 'android-ui');
  assert.equal(first.definition, agentPath('android-ui'));
  assert.equal(first.definition_sha256, lfSha(STANDARD_AGENTS['android-ui']));
  assert.deepEqual(first.roles, ['implementer']);
  assert.deepEqual([...first.tags].sort(), ['compose', 'ui']);
  assert.deepEqual(first.matched_tags, ['compose']);
  assert.equal(first.decision, 'dispatch');
  // Candidate diagnostics keep warnings as dispatch-profile does (decision 004 item 1): the installed cap 60 is lower than the
  // configured 80, which is a warning; the candidate must dispatch and carry no error.
  assert.deepEqual(first.diagnostics.filter(item => item.severity === 'error'), []);
  assert.ok(first.diagnostics.every(item => item.severity === 'warning' && item.code === 'max_turns.installed-lower'), JSON.stringify(first.diagnostics));
  assert.ok(agents.vocabulary.includes('compose') && agents.vocabulary.includes('ui'), 'the vocabulary lists the declared tags the coordinator must choose from');
  assert.deepEqual(agents.vocabulary, [...agents.vocabulary].sort(), 'sorted');
  // The same call from another role: the reviewer specialist answers for code-reviewer, not for implementer.
  const review = h.routing({ role: 'code-reviewer', tags: ['ui'] }).out.agents;
  assert.deepEqual(review.selected, { source: 'project', name: 'ui-reviewer' });
  assert.deepEqual(names(review.candidates), ['ui-reviewer']);
});

test('AC4 ranking is tag overlap descending, then declaration order', t => {
  const h = rankingHarness(t, RANKED);
  const deep = h.routing({ role: 'implementer', tags: ['compose', 'ui', 'deep'] }).out.agents;
  assert.deepEqual(names(deep.candidates), ['ui-deep', 'zeta-ui', 'alpha-ui', 'one-tag'], 'overlap 3, 2, 2, 1; the equal pair keeps declaration order (zeta before alpha)');
  assert.deepEqual(deep.selected, { source: 'project', name: 'ui-deep' });
  assert.deepEqual(byAgent(deep.candidates)['ui-deep'].matched_tags.slice().sort(), ['compose', 'deep', 'ui']);
  const same = h.routing({ role: 'implementer', tags: ['ui'] }).out.agents;
  assert.deepEqual(names(same.candidates), ['zeta-ui', 'alpha-ui', 'ui-deep', 'one-tag'], 'equal overlap everywhere: declaration order, not alphabetical order');
  assert.deepEqual(same.selected, { source: 'project', name: 'zeta-ui' });
  // Tags the coordinator names in another order do not change the ranking.
  assert.deepEqual(names(h.routing({ role: 'implementer', tags: ['deep', 'ui', 'compose'] }).out.agents.candidates), names(deep.candidates));
});

test('AC4 every fallback reason selects the built-in agent: unconfigured, no-specialists-declared, no-tags, no-eligible-specialist, candidates-blocked', t => {
  const builtin = { source: 'builtin', name: 'kordrun:implementer' };
  const withSpecialists = routingHarness(t);

  const bare = routingHarness(t, { bootstrap: true, slug: 'unconfigured' }).routing({ role: 'implementer', tags: ['compose'] });
  assert.equal(bare.out.configured, false);
  assert.deepEqual(bare.out.agents.selected, builtin);
  assert.equal(bare.out.agents.fallback_reason, 'unconfigured');
  assert.deepEqual(bare.out.agents.candidates, []);

  const plain = routingHarness(t, { config: specialistsConfig({ specialists: null }), slug: 'plain' }).routing({ role: 'implementer', tags: ['compose'] });
  assert.equal(plain.out.configured, true);
  assert.deepEqual(plain.out.agents.selected, builtin);
  assert.equal(plain.out.agents.fallback_reason, 'no-specialists-declared');

  const noTags = withSpecialists.routing({ role: 'implementer' });
  assert.equal(noTags.status, 0, noTags.raw);
  assert.deepEqual(noTags.out.agents.selected, builtin);
  assert.equal(noTags.out.agents.fallback_reason, 'no-tags');

  const noOverlap = withSpecialists.routing({ role: 'implementer', tags: ['database'] });
  assert.deepEqual(noOverlap.out.agents.selected, builtin);
  assert.equal(noOverlap.out.agents.fallback_reason, 'no-eligible-specialist');
  assert.deepEqual(noOverlap.out.agents.candidates, []);
  // A role nobody is declared for (planner) behaves the same.
  assert.equal(withSpecialists.routing({ role: 'planner', tags: ['compose'] }).out.agents.fallback_reason, 'no-eligible-specialist');

  const blocked = withSpecialists.routing({ role: 'implementer', tags: ['legacy'] });
  assert.deepEqual(blocked.out.agents.selected, builtin);
  assert.equal(blocked.out.agents.fallback_reason, 'candidates-blocked');
  assert.deepEqual(names(blocked.out.agents.candidates), ['no-maxturns'], 'a blocked candidate is still listed');
});

test('AC4 a specialist without maxTurns, or with one above the role cap, is a blocked candidate with its diagnostic', t => {
  const h = routingHarness(t);
  const missing = h.routing({ role: 'implementer', tags: ['legacy'] }).out.agents.candidates[0];
  assert.equal(missing.agent, 'no-maxturns');
  assert.equal(missing.decision, 'blocked');
  assert.match(JSON.stringify(missing.diagnostics), /max_turns\.unverifiable/);
  const high = h.routing({ role: 'implementer', tags: ['bulk'] }).out.agents.candidates[0];
  assert.equal(high.agent, 'too-many-turns');
  assert.equal(high.decision, 'blocked');
  assert.match(JSON.stringify(high.diagnostics), /max_turns\.installed-higher/);
  // A blocked candidate never beats an eligible one, whatever the overlap: no-maxturns shares `legacy` with the request, android-ui `compose`.
  const mixed = h.routing({ role: 'implementer', tags: ['legacy', 'compose'] }).out.agents;
  assert.deepEqual(mixed.selected, { source: 'project', name: 'android-ui' });
  assert.deepEqual(mixed.candidates.map(item => item.decision).sort(), ['blocked', 'dispatch']);
  assert.equal(mixed.fallback_reason, null);
});

test('AC4 definitions that are missing, untracked, modified, name-mismatched or unparsed are excluded with their reason, next to role and tag exclusions', t => {
  const h = wideHarness(t);
  const agents = h.routing({ role: 'implementer', tags: ['compose'] }).out.agents;
  assert.deepEqual(names(agents.candidates), ['android-ui'], 'only the good definition is a candidate');
  const excluded = Object.fromEntries(agents.excluded.map(item => [item.agent, item.reason]));
  assert.deepEqual(excluded, {
    ghost: 'missing', draft: 'untracked', edited: 'modified', mismatch: 'name-mismatch', garbled: 'frontmatter-unparsed',
    'ui-reviewer': 'role-not-declared', 'other-tag': 'no-tag-overlap'
  });
  assert.deepEqual(agents.selected, { source: 'project', name: 'android-ui' });
});

test('AC4 when every declared definition is unusable the built-in agent is selected with no-eligible-specialist', t => {
  const result = routingHarness(t, { config: specialistsConfig({ specialists: [{ agent: 'ghost', roles: ['implementer'], tags: ['broken-only'] }] }), agents: {} });
  const agents = result.routing({ role: 'implementer', tags: ['broken-only'] }).out.agents;
  assert.deepEqual(agents.candidates, []);
  assert.deepEqual(agents.excluded.map(item => item.reason), ['missing']);
  assert.deepEqual(agents.selected, { source: 'builtin', name: 'kordrun:implementer' });
  assert.equal(agents.fallback_reason, 'no-eligible-specialist');
});

test('AC4 routing exits: 0 for an answer, 2 for invalid input, 3 for a changed unresolved configuration', t => {
  const h = routingHarness(t);
  assert.equal(h.routing({ role: 'implementer', tags: ['compose'] }).status, 0);
  const invalid = h.run(['routing', h.taskPath, '--role', 'designer']);
  assert.equal(invalid.status, 2, invalid.out);
  assert.match(JSON.parse(invalid.stdout).diagnostics[0].code, /^usage/);
  const unknown = h.run(['routing', h.taskPath, '--no-such-flag']);
  assert.equal(unknown.status, 2, unknown.out);
  assert.equal(JSON.parse(unknown.stdout).kind, 'kordrun-diagnostics');
  const missingTask = h.run(['routing']);
  assert.equal(missingTask.status, 2, missingTask.out);

  h.p.commitConfig(mergeConfig(specialistsConfig(), { project: { name: 'Renamed' } }));
  const changed = h.run(['routing', h.taskPath, '--role', 'implementer', '--tags', 'compose']);
  assert.equal(changed.status, 3, changed.out);
  const precondition = JSON.parse(changed.stdout);
  assert.equal(precondition.kind, 'kordrun-precondition');
  assert.equal(precondition.code, 'config-changed-unresolved');
  h.resume();
  assert.equal(h.routing({ role: 'implementer', tags: ['compose'] }).status, 0, 'after runtime resume the same question is answered');
});

// ---------------------------------------------------------------------------------------------------------------
// AC5: dispatch-profile --agent

test('AC5 --agent on a new worker sends the logical role profile and verifies maxTurns against the specialist definition', t => {
  const h = routingHarness(t);
  const builtin = h.dp('implementer', 'W-builtin');
  assert.equal(builtin.status, 0, builtin.raw);
  const project = h.dp('implementer', 'W-impl', { agent: 'android-ui' });
  assert.equal(project.status, 0, project.raw);
  const out = project.out;
  assert.equal(out.decision, 'dispatch');
  assert.equal(out.mode, 'new');
  assert.equal(out.agent_type, 'android-ui');
  assert.deepEqual(out.agent, { source: 'project', name: 'android-ui', definition: agentPath('android-ui'), definition_sha256: lfSha(STANDARD_AGENTS['android-ui']) });
  assert.deepEqual(out.agent_parameters, builtin.out.agent_parameters, 'the logical role\'s resolved model and effort are sent, not the specialist\'s own (sonnet/high)');
  assert.deepEqual(out.profile_evidence.requested.model, builtin.out.profile_evidence.requested.model);
  assert.deepEqual(out.profile_evidence.requested.max_turns, { value: 60, via: 'definition' }, 'maxTurns comes from the specialist definition (60), not the built-in one (80)');
  assert.deepEqual(out.profile_evidence.installed, { model: 'sonnet', effort: 'high', max_turns: 60, definition: agentPath('android-ui'), definition_sha256: lfSha(STANDARD_AGENTS['android-ui']) });
  const row = out.fields.find(item => item.field === 'max_turns');
  assert.equal(row.installed, 60);
  assert.equal(row.value, 60);
});

test('AC5 an agent that is not declared for the role in the latest resolution is exit 2 usage.agent; kordrun:<role> names the built-in (decision 005 item 1)', t => {
  const h = routingHarness(t);
  const builtinNew = h.dp('implementer', 'W-new', { agent: 'kordrun:implementer' });
  assert.equal(builtinNew.status, 0, builtinNew.raw);
  assert.equal(builtinNew.out.decision, 'dispatch');
  assert.equal(builtinNew.out.agent_type, 'kordrun:implementer');
  assert.equal(builtinNew.out.agent, undefined);
  assert.equal(h.dp('code-reviewer', 'W-new2', { agent: 'kordrun:implementer' }).out.diagnostics[0].code, 'usage.agent', 'another role built-in is not this role');
  for (const agent of ['ui-reviewer', 'nonexistent', 'planner']) {
    const result = h.dp('implementer', 'W-impl', { agent });
    assert.equal(result.status, 2, `${agent}: ${result.raw}`);
    assert.equal(result.out.kind, 'kordrun-diagnostics');
    assert.equal(result.out.diagnostics[0].code, 'usage.agent', agent);
  }
  // Declared for the role it is asked for: accepted. The reviewer specialist is not an implementer, and the reverse holds too.
  assert.equal(h.dp('code-reviewer', 'W-review', { agent: 'ui-reviewer' }).status, 0);
  assert.equal(h.dp('code-reviewer', 'W-review', { agent: 'android-ui' }).out.diagnostics[0].code, 'usage.agent');
  // Nothing was recorded by any of these.
  assert.deepEqual(h.dispatchEvents(), []);
});

test('AC5 a definition that is not usable blocks the decision with agent.definition-<status>; the others block through maxTurns', t => {
  const h = wideHarness(t);
  const expected = { ghost: 'missing', draft: 'untracked', edited: 'modified', mismatch: 'name-mismatch', garbled: 'frontmatter-unparsed' };
  for (const [agent, status] of Object.entries(expected)) {
    const result = h.dp('implementer', 'W-' + agent, { agent });
    assert.equal(result.status, 1, `${agent}: ${result.raw}`);
    assert.equal(result.out.decision, 'blocked');
    assert.ok(diagnosticCodes(result).includes('agent.definition-' + status), `${agent}: ${diagnosticCodes(result)}`);
    assert.equal(result.out.profile_evidence, null);
  }
  const good = routingHarness(t);
  const noCap = good.dp('implementer', 'W-a', { agent: 'no-maxturns' });
  assert.equal(noCap.status, 1);
  assert.ok(diagnosticCodes(noCap).includes('max_turns.unverifiable'), diagnosticCodes(noCap).join());
  const tooHigh = good.dp('implementer', 'W-b', { agent: 'too-many-turns' });
  assert.equal(tooHigh.status, 1);
  assert.ok(diagnosticCodes(tooHigh).includes('max_turns.installed-higher'), diagnosticCodes(tooHigh).join());
});

test('AC5 without a project agent the output is byte-identical: the same keys in the same order, no agent field, the built-in agent type', t => {
  const h = routingHarness(t);
  const first = h.dp('implementer', 'W-impl');
  assert.deepEqual(Object.keys(first.out), BUILTIN_KEYS);
  assert.equal(first.out.agent_type, 'kordrun:implementer');
  assert.equal(first.out.profile_evidence.installed.definition, undefined);
  assert.deepEqual(Object.keys(first.out.profile_evidence.installed), ['model', 'effort', 'max_turns']);
  assert.equal(h.dp('implementer', 'W-impl').stdout, first.stdout, 'deterministic');
  // The same keys for a configured project that declares no specialists at all, and for an unconfigured one.
  const plain = routingHarness(t, { config: specialistsConfig({ specialists: null }), slug: 'plain' }).dp('implementer', 'W-impl');
  assert.deepEqual(Object.keys(plain.out), BUILTIN_KEYS);
  const bare = routingHarness(t, { bootstrap: true, slug: 'bare' }).dp('implementer', 'W-impl');
  assert.deepEqual(Object.keys(bare.out), BUILTIN_KEYS);
});

test('AC5 --agent on a worker anchored to the built-in is a replacement-required for the specialist, with a generated reason (decision 004 item 3)', t => {
  const h = routingHarness(t);
  h.dispatch('D001', 'W-impl', 'implementer');
  h.finish('D001', 'agent-impl');
  const resume = h.dp('implementer', 'W-impl');
  assert.equal(resume.out.decision, 'resume');
  assert.equal(resume.out.agent, undefined, 'a built-in anchor adds no agent field');
  const other = h.dp('implementer', 'W-impl', { agent: 'android-ui' });
  assert.equal(other.status, 0, other.raw);
  assert.equal(other.out.decision, 'replacement-required');
  assert.equal(other.out.mode, 'replacement');
  assert.equal(other.out.call, 'agent');
  assert.match(other.out.reason, /kordrun:implementer/, 'the reason names the old agent');
  assert.match(other.out.reason, /android-ui/, 'the reason names the new agent');
  assert.equal(other.out.agent_type, 'android-ui');
  assert.equal(other.out.agent.name, 'android-ui');
  assert.equal(other.out.agent.definition_sha256, lfSha(STANDARD_AGENTS['android-ui']));
  assert.ok(other.out.fresh_agent_parameters && other.out.fresh_profile_evidence, 'the fresh parameters and evidence are evaluated for the new agent');
  assert.equal(other.out.fresh_profile_evidence.installed.max_turns, 60);
  assert.equal(other.out.usage, undefined);
  // An undeclared agent is still a usage error.
  const undeclared = h.dp('implementer', 'W-impl', { agent: 'ghost' });
  assert.equal(undeclared.status, 2, undeclared.raw);
  assert.equal(undeclared.out.diagnostics[0].code, 'usage.agent');
});

test('AC5 resume evaluates the anchor specialist definition without --agent, accepts an equal --agent; another agent or the built-in is a generated replacement, a blocked profile wins', t => {
  const h = routingHarness(t, {
    config: specialistsConfig({ specialists: [...STANDARD_SPECIALISTS, { agent: 'android-alt', roles: ['implementer'], tags: ['compose'] }] }),
    agents: { ...STANDARD_AGENTS, 'android-alt': agentText('android-alt', { maxTurns: 50 }) }
  });
  h.dispatch('D001', 'W-impl', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', ['compose']) });
  h.finish('D001', 'agent-impl');
  const implicit = h.dp('implementer', 'W-impl');
  assert.equal(implicit.status, 0, implicit.raw);
  assert.equal(implicit.out.decision, 'resume', 'no false replacement-required: ' + JSON.stringify(implicit.out.reason));
  assert.equal(implicit.out.mode, 'resume');
  assert.equal(implicit.out.runtime_id, 'agent-impl');
  assert.equal(implicit.out.call, 'send-message');
  assert.equal(implicit.out.reason, null);
  assert.equal(implicit.out.agent_type, 'android-ui');
  assert.equal(implicit.out.agent.name, 'android-ui');
  assert.equal(implicit.out.profile_evidence.in_effect_from, 'D001');
  assert.equal(implicit.out.profile_evidence.requested, null);
  // The same flag as the anchor's agent gives the same answer byte for byte.
  const explicit = h.dp('implementer', 'W-impl', { agent: 'android-ui' });
  assert.equal(explicit.stdout, implicit.stdout);
  // A different usable declared agent replaces the worker with a reason naming both agents.
  const other = h.dp('implementer', 'W-impl', { agent: 'android-alt' });
  assert.equal(other.status, 0, other.raw);
  assert.equal(other.out.decision, 'replacement-required');
  assert.equal(other.out.mode, 'replacement');
  assert.match(other.out.reason, /android-ui/);
  assert.match(other.out.reason, /android-alt/);
  assert.equal(other.out.agent.name, 'android-alt');
  // A blocked profile takes precedence over replacement (decision 005 item 2): no maxTurns in the definition cannot be verified.
  const blocked = h.dp('implementer', 'W-impl', { agent: 'no-maxturns' });
  assert.equal(blocked.out.decision, 'blocked', blocked.raw);
  assert.ok(diagnosticCodes(blocked).includes('max_turns.unverifiable'), diagnosticCodes(blocked).join());
  // The built-in is named explicitly with kordrun:<role>, and replaces the specialist in the same way.
  const builtin = h.dp('implementer', 'W-impl', { agent: 'kordrun:implementer' });
  assert.equal(builtin.status, 0, builtin.raw);
  assert.equal(builtin.out.decision, 'replacement-required');
  assert.equal(builtin.out.mode, 'replacement');
  assert.match(builtin.out.reason, /android-ui/);
  assert.match(builtin.out.reason, /kordrun:implementer/);
  assert.equal(builtin.out.agent, undefined, 'the built-in target carries no project agent field');
  assert.equal(builtin.out.agent_type, 'kordrun:implementer');
  // The retired usage code is never produced.
  assert.ok(![other, builtin].some(result => JSON.stringify(result.out).includes('usage.agent-anchor')));
  // Another role's agent is still a usage error: it is not declared for this role.
  const wrongRole = h.dp('implementer', 'W-impl', { agent: 'ui-reviewer' });
  assert.equal(wrongRole.status, 2, wrongRole.raw);
  assert.equal(wrongRole.out.diagnostics[0].code, 'usage.agent');
});

// ---------------------------------------------------------------------------------------------------------------
// AC7: independence with specialists

test('AC7 a worker keeps its role: a specialist implementer cannot be asked as a reviewer, and the recorder refuses the change', t => {
  const h = routingHarness(t);
  h.dispatch('D001', 'W-impl', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', ['compose']) });
  h.finish('D001', 'agent-impl');
  const asked = h.dp('code-reviewer', 'W-impl', { agent: 'ui-reviewer' });
  assert.equal(asked.status, 2, asked.raw);
  assert.equal(asked.out.diagnostics[0].code, 'worker.role');
  // Recorded anyway as a replacement of the same worker with another role: refused with the existing rule.
  const reviewer = h.dp('code-reviewer', 'W-review', { agent: 'ui-reviewer' }).out;
  const event = h.eventFor(reviewer, 'D002', 'W-impl', 'code-reviewer', { agent: h.agentField('ui-reviewer', ['ui']), extra: { mode: 'replacement', reason: 'Switch the writer to a reviewer.' } });
  delete event.runtime_id;
  h.reject(event, /retain its role/i);
  // The reviewer specialist, on its own worker identity, is accepted and holds a different identity from the writer.
  h.dispatch('D003', 'W-review', 'code-reviewer', { agentName: 'ui-reviewer', agent: h.agentField('ui-reviewer', ['ui']) });
  const roles = Object.fromEntries(h.dispatchEvents().map(item => [item.worker_id, item.role]));
  assert.deepEqual(roles, { 'W-impl': 'kordrun:implementer', 'W-review': 'kordrun:code-reviewer' });
});

test('AC7 a specialist cannot be declared for both a writer and a reviewer role: the configuration does not load', t => {
  const h = routingHarness(t);
  h.p.commitConfig(specialistsConfig({ specialists: [...STANDARD_SPECIALISTS, { agent: 'both-ways', roles: ['implementer', 'code-reviewer'], tags: ['ui'] }] }));
  const result = h.run(['resume', h.taskPath]);
  assert.notEqual(result.status, 0, 'the invalid configuration stops resume: ' + result.out);
  assert.match(result.out, /specialists\.independence|writer roles|independent roles/);
  // Routing answers nothing from an invalid configuration either.
  assert.notEqual(h.run(['routing', h.taskPath, '--role', 'implementer', '--tags', 'ui']).status, 0);
});

// ---------------------------------------------------------------------------------------------------------------
// Review m3: an anchored specialist that is no longer declared

test('AC5 an anchored specialist that is no longer declared is blocked with agent.not-declared, and kordrun:<role> is the way back to the built-in', t => {
  const h = routingHarness(t);
  h.dispatch('D001', 'W-impl', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', ['compose']) });
  h.finish('D001', 'agent-impl');
  assert.equal(h.dp('implementer', 'W-impl').out.decision, 'resume', 'control: while it is declared the worker resumes');
  // The project drops android-ui from agents.specialists; the new resolution is appended by resume.
  h.p.commitConfig(specialistsConfig({ specialists: STANDARD_SPECIALISTS.filter(item => item.agent !== 'android-ui') }));
  h.resume();
  const blocked = h.dp('implementer', 'W-impl');
  assert.equal(blocked.status, 1, blocked.raw);
  assert.equal(blocked.out.decision, 'blocked');
  const diagnostic = blocked.out.diagnostics.find(item => item.code === 'agent.not-declared');
  assert.ok(diagnostic, diagnosticCodes(blocked).join());
  assert.equal(diagnostic.severity, 'error');
  assert.match(diagnostic.message, /^project agent android-ui \(the agent of D001\) is no longer a specialist declared for implementer in the latest configuration resolution; rerun dispatch-profile with --agent kordrun:implementer /, 'the message names the agent and points to the built-in way back');
  assert.equal(blocked.out.mode, null, 'a blocked answer offers neither resume nor replacement');
  // Naming the anchor's own specialist again is the same block (only the anchor's agent reaches this check undeclared); any other
  // undeclared agent is a usage error; naming the built-in replaces the worker with a generated reason.
  const again = h.dp('implementer', 'W-impl', { agent: 'android-ui' });
  assert.equal(again.status, 1, again.raw);
  assert.equal(again.out.decision, 'blocked');
  assert.ok(diagnosticCodes(again).includes('agent.not-declared'), diagnosticCodes(again).join());
  const ghost = h.dp('implementer', 'W-impl', { agent: 'ghost' });
  assert.equal(ghost.status, 2, ghost.raw);
  assert.equal(ghost.out.diagnostics[0].code, 'usage.agent');
  const builtin = h.dp('implementer', 'W-impl', { agent: 'kordrun:implementer' });
  assert.equal(builtin.status, 0, builtin.raw);
  assert.equal(builtin.out.decision, 'replacement-required');
  assert.equal(builtin.out.reason, 'agent changed since D001: android-ui→kordrun:implementer; a resume cannot change the agent');
  assert.equal(builtin.out.agent, undefined);
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 (F2): a specialist definition needs a non-empty description

/** An agent definition with `name` and `maxTurns` whose description line is `descriptionLines` (none when empty). */
const describedAgent = (name, descriptionLines) => ['---', 'name: ' + name, ...descriptionLines, 'tools: Read, Glob, Grep, Edit, Write, Bash', 'model: sonnet', 'effort: high',
  'maxTurns: 60', '---', '', 'Fixture body.', ''].join('\n');
const NO_DESCRIPTION = {
  'no-description': [],
  'empty-description': ['description:'],
  'quoted-empty': ['description: ""'],
  'blank-quoted': ["description: '   '"],
  'empty-block': ['description: >'],
  // F001 repair 1 (M1): forms YAML reads as null, and flow or tag forms (fail closed).
  'tilde-description': ['description: ~'],
  'null-description': ['description: null'],
  'todo-description': ['description: # TODO'],
  'flow-description': ['description: [Compose, UI]'],
  'tag-description': ['description: !!str Compose UI'],
  // F001 repair 2: an empty quoted description followed by a comment.
  'quoted-todo': ['description: "" # TODO']
};
function descriptionHarness(t) {
  const agents = { 'android-ui': agentText('android-ui'), ...Object.fromEntries(Object.entries(NO_DESCRIPTION).map(([name, lines]) => [name, describedAgent(name, lines)])) };
  const specialists = Object.keys(agents).map(agent => ({ agent, roles: ['implementer'], tags: agent === 'android-ui' ? ['compose'] : ['compose', 'docs'] }));
  return routingHarness(t, { config: specialistsConfig({ specialists }), agents });
}

test('F001 F2 a specialist whose description is missing or blank is excluded as description-missing; the valid one is still selected', t => {
  const h = descriptionHarness(t);
  // The description-less agents share more tags than android-ui, so a ranking that ignored the description would pick one of them.
  const agents = h.routing({ role: 'implementer', tags: ['compose', 'docs'] }).out.agents;
  assert.deepEqual(names(agents.candidates), ['android-ui']);
  assert.deepEqual(agents.selected, { source: 'project', name: 'android-ui' });
  const excluded = Object.fromEntries(agents.excluded.map(item => [item.agent, item.reason]));
  for (const name of Object.keys(NO_DESCRIPTION)) assert.equal(excluded[name], 'description-missing', name);
  // With only description-less agents matching, the dispatch falls back to the built-in agent.
  const only = h.routing({ role: 'implementer', tags: ['docs'] }).out.agents;
  assert.deepEqual(only.candidates, []);
  assert.deepEqual(only.selected, { source: 'builtin', name: 'kordrun:implementer' });
  assert.equal(only.fallback_reason, 'no-eligible-specialist');
});

test('F001 F2 dispatch-profile --agent blocks a description-less specialist with agent.definition-description-missing and the recorder refuses it; a valid one dispatches and records', t => {
  const h = descriptionHarness(t);
  for (const name of Object.keys(NO_DESCRIPTION)) {
    const result = h.dp('implementer', 'W-' + name, { agent: name });
    assert.equal(result.status, 1, `${name}: ${result.raw}`);
    assert.equal(result.out.decision, 'blocked');
    const diagnostic = result.out.diagnostics.find(item => item.code === 'agent.definition-description-missing');
    assert.ok(diagnostic, `${name}: ${diagnosticCodes(result)}`);
    assert.match(diagnostic.message, /description/);
    assert.equal(result.out.profile_evidence, null);
  }
  // The recorder refuses the agent even with evidence computed as for a valid definition: the built-in answer plus the agent field.
  const builtin = h.dp('implementer', 'W-forged').out;
  const forged = h.eventFor(builtin, 'D001', 'W-forged', 'implementer', { agent: h.agentField('no-description', ['compose']) });
  h.reject(forged, /project agent no-description definition \.claude\/agents\/no-description\.md is description-missing/);
  assert.deepEqual(h.dispatchEvents(), []);
  // Control: the valid specialist dispatches and records as before.
  const { event } = h.dispatch('D001', 'W-impl', 'implementer', { agentName: 'android-ui', agent: h.agentField('android-ui', ['compose']) });
  assert.equal(event.agent.name, 'android-ui');
  assert.deepEqual(h.dispatchEvents().map(item => item.agent?.name), ['android-ui']);
});
