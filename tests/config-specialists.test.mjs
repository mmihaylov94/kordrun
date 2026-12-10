// Version 2 `agents.specialists` in the configuration loader (task 2026-12-09-project-skills-agents-testing, plan revision 2 section 3.1,
// acceptance criterion AC3): the document rules, the effective resolution, version 1 and the "no filesystem or git access" boundary.
// Loaded through the real loader with the recording fake git of tests/config-fixtures.mjs; no `.claude/` file is read or needed.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, PROJECT_CONFIG_FILE } from '../tools/workflow/config-loader.mjs';
import { tempDir, json, minimal, fakeGit, assertPlainDeep, assertFrozenDeep, assertGitAllowlisted, expectDiagnostic, findDiagnostics } from './config-fixtures.mjs';

const ROOT = tempDir({ after }, 'kordrun-specialists-');
const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];

function run(config, { platform = 'linux', git = fakeGit({ ignored: ['.dayflow'] }) } = {}) {
  writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), typeof config === 'string' ? config : json(config));
  const result = loadConfig({ repositoryRoot: ROOT, platform, git });
  assertPlainDeep(result, 'result');
  if (result.ok) assertFrozenDeep(result, 'result');
  return result;
}
function good(config, options) {
  const result = run(config, options);
  assert.equal(result.ok, true, (result.diagnostics ?? []).map(d => `${d.code} ${d.pointer} ${d.message}`).join('\n'));
  return result;
}
const codes = result => result.diagnostics.map(d => `${d.code} ${d.pointer}`).join(' | ');
const specialist = (agent, roles, tags, extra = {}) => ({ agent, roles, tags, ...extra });
/** A version 2 document with the given `agents` section (and nothing else beyond the minimal project). */
const v2 = agents => ({ ...minimal(), schema_version: 2, ...(agents === undefined ? {} : { agents }) });
const declared = [
  specialist('android-ui', ['implementer', 'test-writer'], ['compose', 'ui'], { description: 'Compose UI changes' }),
  specialist('ui-reviewer', ['code-reviewer', 'plan-critic'], ['ui'])
];

test('AC3 a valid agents.specialists is accepted and appears in the effective resolution as the declared values only', () => {
  const result = good(v2({ specialists: declared }));
  const effective = result.resolution.effective;
  assert.deepEqual(effective.agents.specialists, [
    { agent: 'android-ui', roles: ['implementer', 'test-writer'], tags: ['compose', 'ui'], description: 'Compose UI changes' },
    { agent: 'ui-reviewer', roles: ['code-reviewer', 'plan-critic'], tags: ['ui'], description: null }
  ], 'declaration order is kept and an omitted description is null');
  assert.ok(effective.agents.profiles, 'the shared default profiles are still resolved next to the specialists');
  for (const entry of effective.agents.specialists) {
    assert.deepEqual(Object.keys(entry).sort(), ['agent', 'description', 'roles', 'tags'], 'no hash and no definition field: the loader never reads .claude/agents');
  }
  assert.ok(!/sha256|definition/.test(JSON.stringify(effective.agents.specialists)));
  // The same list is part of the settled configuration the runtime reads.
  assert.deepEqual(result.config.agents.specialists, effective.agents.specialists);
});

test('AC3 agents may declare profiles only, specialists only, or both; neither is an error', () => {
  good(v2({ profiles: { planner: { model: 'sonnet' } } }));
  const only = good(v2({ specialists: declared }));
  assert.equal(Object.hasOwn(only.config.agents, 'specialists'), true);
  const both = good(v2({ profiles: { planner: { model: 'sonnet' } }, specialists: declared }));
  assert.equal(both.config.agents.profiles.planner.model, 'sonnet');
  assert.equal(both.config.agents.specialists.length, 2);
  const neither = run(v2({}));
  assert.equal(neither.ok, false, 'an empty agents section declares nothing');
  assert.ok(findDiagnostics(neither.diagnostics, { pointer: '/agents' }).length > 0, codes(neither));
});

test('AC3 specialists.duplicate-agent, specialists.kordrun-prefix and specialists.independence are reported with their pointers', () => {
  const duplicate = run(v2({ specialists: [specialist('android-ui', ['implementer'], ['compose']), specialist('other-ui', ['implementer'], ['ui']), specialist('android-ui', ['test-writer'], ['ui'])] }));
  const d1 = expectDiagnostic(duplicate, { code: 'specialists.duplicate-agent', pointer: '/agents/specialists/2/agent' });
  assert.match(d1.message, /android-ui/);
  assert.ok(d1.related.some(item => item.pointer === '/agents/specialists/0/agent'), 'the first declaration is named: ' + JSON.stringify(d1.related));

  for (const agent of ['kordrun-helper', 'kordrunner', 'kordrun']) {
    expectDiagnostic(run(v2({ specialists: [specialist(agent, ['implementer'], ['ui'])] })), { code: 'specialists.kordrun-prefix', pointer: '/agents/specialists/0/agent' });
  }
  // The prefix rule is about the agent name only; a name that merely contains it is fine.
  good(v2({ specialists: [specialist('my-kordrun-helper', ['implementer'], ['ui'])] }));

  for (const roles of [['implementer', 'code-reviewer'], ['plan-critic', 'planner'], ['test-writer', 'bug-investigator', 'plan-critic'], ['docs-updater', 'code-reviewer']]) {
    expectDiagnostic(run(v2({ specialists: [specialist('mixed-agent', roles, ['ui'])] })), { code: 'specialists.independence', pointer: '/agents/specialists/0/roles' });
  }
  // Writers together and independent roles together are consistent.
  good(v2({ specialists: [specialist('writer', ['planner', 'implementer', 'test-writer', 'docs-updater', 'bug-investigator'], ['ui']), specialist('judge', ['code-reviewer', 'plan-critic'], ['ui'])] }));
});

test('AC3 the closed shape: roles from the seven roles, 1 to 8 distinct tags, an id-pattern agent, no unknown key, a non-empty list', () => {
  const entry = (patch = {}) => ({ ...specialist('android-ui', ['implementer'], ['compose']), ...patch });
  const cases = [
    ['an empty list', { specialists: [] }, '/agents/specialists'],
    ['an unknown role', { specialists: [entry({ roles: ['designer'] })] }, '/agents/specialists/0/roles/0'],
    ['no roles', { specialists: [entry({ roles: [] })] }, '/agents/specialists/0/roles'],
    ['repeated roles', { specialists: [entry({ roles: ['implementer', 'implementer'] })] }, ['/agents/specialists/0/roles', '/agents/specialists/0/roles/1']],
    ['no tags', { specialists: [entry({ tags: [] })] }, '/agents/specialists/0/tags'],
    ['repeated tags', { specialists: [entry({ tags: ['ui', 'ui'] })] }, ['/agents/specialists/0/tags', '/agents/specialists/0/tags/1']],
    ['nine tags', { specialists: [entry({ tags: Array.from({ length: 9 }, (_, index) => 'tag-' + index) })] }, '/agents/specialists/0/tags'],
    ['a tag that is not an id', { specialists: [entry({ tags: ['Not An Id'] })] }, '/agents/specialists/0/tags/0'],
    ['an agent that is not an id', { specialists: [entry({ agent: 'Android UI' })] }, '/agents/specialists/0/agent'],
    ['a missing agent', { specialists: [{ roles: ['implementer'], tags: ['ui'] }] }, '/agents/specialists/0/agent'],
    ['a missing tags key', { specialists: [{ agent: 'android-ui', roles: ['implementer'] }] }, '/agents/specialists/0/tags'],
    ['an unknown key', { specialists: [entry({ model: 'opus' })] }, '/agents/specialists/0/model']
  ];
  for (const [label, agents, pointer] of cases) {
    const result = run(v2(agents));
    assert.equal(result.ok, false, label);
    assert.ok(findDiagnostics(result.diagnostics, { pointer }).length > 0, `${label}: no diagnostic at ${[].concat(pointer).join(' or ')}; got ${codes(result)}`);
  }
  // Every one of the seven roles is accepted, one entry each, and eight tags are the limit.
  good(v2({ specialists: ROLES.map((role, index) => specialist('agent-' + index, [role], ['t' + index])) }));
  good(v2({ specialists: [entry({ tags: Array.from({ length: 8 }, (_, index) => 'tag-' + index) })] }));
});

test('AC3 version 1 still rejects specialists as an unknown key', () => {
  const config = { ...minimal(), agents: { specialists: declared } };
  expectDiagnostic(run(config), { code: 'schema.unknown-key', pointer: '/agents/specialists' });
  const withProfiles = { ...minimal(), agents: { profiles: { planner: { model: 'sonnet' } }, specialists: declared } };
  expectDiagnostic(run(withProfiles), { code: 'schema.unknown-key', pointer: '/agents/specialists' });
});

test('AC3 a version 2 document without specialists resolves without any specialists key and adds nothing else', () => {
  const profiles = { planner: { model: 'sonnet', effort: 'low' } };
  const without = good(v2({ profiles }));
  assert.deepEqual(Object.keys(without.config.agents), ['profiles'], 'no specialists key at all, not even an empty list or null');
  assert.deepEqual(Object.keys(without.resolution.effective.agents), ['profiles']);
  assert.equal(JSON.stringify(without.resolution).includes('specialist'), false, 'the resolution does not mention specialists');
  // Determinism, and the only difference declaring specialists makes to the effective values is the specialists list itself.
  const again = good(v2({ profiles }));
  assert.equal(JSON.stringify({ config: again.config, resolution: again.resolution }), JSON.stringify({ config: without.config, resolution: without.resolution }));
  const withList = good(v2({ profiles, specialists: declared }));
  const stripped = structuredClone(withList.resolution.effective);
  delete stripped.agents.specialists;
  assert.deepEqual(stripped, without.resolution.effective, 'effective values are otherwise identical');
  assert.deepEqual(withList.resolution.configured_profiles, without.resolution.configured_profiles);
});

test('AC3 the loader reads no agent definition and runs no git command beyond its allowlist, whatever the specialists declare', () => {
  // None of these agents exists anywhere: the loader must not care (definition checks are runtime checks).
  const git = fakeGit({ ignored: ['.dayflow'] });
  const result = good(v2({ specialists: [specialist('does-not-exist', ['implementer'], ['ui']), specialist('also-missing', ['code-reviewer'], ['ui'])] }), { git });
  assert.equal(result.resolution.effective.agents.specialists.length, 2);
  assertGitAllowlisted(git);
  assert.ok(!git.keys().some(key => /\.claude|ls-tree|status/.test(key)), 'no definition-presence, tracking or modification probe: ' + git.keys().join(' | '));
});
