// F001 reproduction (coordinator, read-only against the product code): both reported defects on the committed head.
// Each assertion states the CORRECT behaviour, so a failure here reproduces the defect.
import test from 'node:test';
import assert from 'node:assert/strict';
import { routingHarness, skillText, specialistsConfig, STANDARD_SPECIALISTS, STANDARD_SKILLS, STANDARD_AGENTS } from '../../../../../../tests/routing-fixtures.mjs';

const SKILLS = {
  ...STANDARD_SKILLS,
  'quoted-key': skillText('quoted-key', { description: 'Quoted key manual-only skill.', lines: ['"disable-model-invocation": true'] }),
  'spaced-key': skillText('spaced-key', { description: 'Spaced key manual-only skill.', lines: ['disable-model-invocation : true'] })
};
const NO_DESCRIPTION = ['---', 'name: no-description', 'tools: Read, Glob, Grep, Edit, Write, Bash', 'model: sonnet', 'effort: high', 'maxTurns: 60', '---', '', 'Body.', ''].join('\n');
const AGENTS = { ...STANDARD_AGENTS, 'no-description': NO_DESCRIPTION };
const SPECIALISTS = [...STANDARD_SPECIALISTS, { agent: 'no-description', roles: ['implementer'], tags: ['nodesc'] }];

test('R1 routing excludes the quoted-key and spaced-key manual-only skills', t => {
  const h = routingHarness(t, { skills: SKILLS, agents: AGENTS, config: specialistsConfig({ specialists: SPECIALISTS }) });
  const out = h.routing({ role: 'implementer' }).out;
  const eligible = out.skills.eligible.map(skill => skill.name);
  console.log('R1 eligible:', JSON.stringify(eligible), 'excluded:', JSON.stringify(out.skills.excluded));
  assert.ok(!eligible.includes('quoted-key'), 'quoted-key is reported eligible');
  assert.ok(!eligible.includes('spaced-key'), 'spaced-key is reported eligible');
});

test('R2 the recorder refuses a dispatch that selects the quoted-key skill', t => {
  const h = routingHarness(t, { skills: SKILLS, agents: AGENTS, config: specialistsConfig({ specialists: SPECIALISTS }) });
  const out = h.dp('implementer', 'W-impl').out;
  const event = h.eventFor(out, 'D001', 'W-impl', 'implementer', { skills: [h.skillField('quoted-key', 'Quoted key manual-only skill.')] });
  const result = h.record(event);
  console.log('R2 record exit', result.status, result.out.trim().slice(0, 300));
  assert.notEqual(result.status, 0, 'the recorder accepted the quoted-key manual-only skill');
});

test('R3 a specialist without a description is neither selected nor approved', t => {
  const h = routingHarness(t, { skills: SKILLS, agents: AGENTS, config: specialistsConfig({ specialists: SPECIALISTS }) });
  const routed = h.routing({ role: 'implementer', tags: ['nodesc'] }).out;
  console.log('R3 selected:', JSON.stringify(routed.agents.selected), 'excluded:', JSON.stringify(routed.agents.excluded));
  const dp = h.dp('implementer', 'W-impl', { agent: 'no-description' });
  console.log('R3 dispatch-profile exit', dp.status, 'decision', dp.out?.decision, JSON.stringify(dp.out?.diagnostics ?? []));
  assert.equal(routed.agents.selected.source, 'builtin', 'the description-less specialist was selected');
  assert.notEqual(dp.out?.decision, 'dispatch', 'dispatch-profile approved the description-less specialist');
});
