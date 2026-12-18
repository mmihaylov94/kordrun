import test from 'node:test';
import assert from 'node:assert/strict';
import { dispatchProfileMain, evaluateCodex } from '../tools/workflow/dispatch-profile.mjs';

const role = 'test-writer', session = 'codex.parent';
const resolution = {
  // The merged values include provider defaults. Only explicit settings apply to Codex.
  configured_profiles: { [role]: { model: 'opus', effort: 'high', max_turns: 50 } },
  explicit_profiles: { [role]: { effort: 'high' } },
};
const evaluate = options => evaluateCodex({ role, session, resolution, ...options });
const initial = evaluate({});
const worker = { role: 'kordrun:' + role, runtime_id: 'codex-agent', active: false };
const resume = { anchor: { dispatch_id: 'D001', codex_profile: initial.codex_profile }, reuseContext: { worker } };

test('Codex requests only explicit settings and preserves full reviewer context', () => {
  assert.equal(initial.decision, 'dispatch');
  assert.equal(initial.call, 'spawn_agent');
  assert.deepEqual(initial.agent_parameters, { fork_turns: 'none', reasoning_effort: 'high' });
  assert.deepEqual(initial.codex_profile.requested, initial.agent_parameters);
  assert.deepEqual(evaluate({ role: 'code-reviewer' }).agent_parameters, { fork_turns: 'all' });
  assert.deepEqual(evaluate({ resolution: null }).agent_parameters, { fork_turns: 'all' });
  const preview = evaluate({ preview: true, session: null });
  assert.deepEqual(preview.agent_parameters, initial.agent_parameters);
  assert.equal(preview.codex_profile, null);
  const override = { layer: 'task', pointer: '/agents/profiles/test-writer/effort', value: 'xhigh' };
  assert.equal(evaluate({ resolution: { ...resolution, applied_overrides: [override] } }).agent_parameters.reasoning_effort, 'xhigh');
});

test('unsupported project, task and specialist requirements fail closed even when equal to defaults', () => {
  const profile = settings => ({ resolution: { explicit_profiles: { [role]: settings } } });
  for (const options of [
    { session: null }, { resolution: {} }, profile({ model: 'opus' }), profile({ max_turns: 50 }), profile({ effort: 'max' }),
    { role: 'code-reviewer', resolution: { explicit_profiles: { 'code-reviewer': { effort: 'low' } } } },
    { resolution: { ...resolution, applied_overrides: [{ layer: 'task', pointer: '/agents/profiles/test-writer/max_turns', value: 10 }] } },
    { installed: { model: 'sonnet' } }, { installed: { max_turns_raw: 'invalid' } }, { installed: { effort: 'low' } },
  ]) {
    const result = evaluate(options);
    assert.equal(result.decision, 'blocked', JSON.stringify(options));
    assert.equal(result.codex_profile, null);
    assert.equal(result.call, null);
    assert.ok(result.diagnostics[0].message);
  }
});

test('Codex resumes known workers only within the same session and stable profile', () => {
  const continued = evaluate(resume);
  assert.equal(continued.runtime_id, worker.runtime_id);
  assert.equal(continued.call, 'followup_task');
  assert.deepEqual(continued.agent_parameters, {});
  assert.deepEqual(continued.codex_profile.requested, initial.codex_profile.requested);
  for (const change of [
    { session: 'codex-another' }, { anchor: null }, { reuseContext: { worker: { ...worker, runtime_id: null } } },
    { resolution: { explicit_profiles: {} } }, { installed: { definition_sha256: 'a'.repeat(64) } },
  ]) {
    const result = evaluate({ ...resume, ...change });
    assert.equal(result.decision, 'replacement-required');
    assert.equal(result.mode, 'replacement');
    assert.equal(result.runtime_id, null);
    assert.ok(result.reason);
  }
});

const run = ({ profile = resolution, anchor, specialist, agent, sessionId = session, ...deps } = {}) => dispatchProfileMain(
  ['docs/tasks/example', '--role', role, '--worker', 'W1', ...(agent ? ['--agent', agent] : [])], {
    taskConfiguration: () => ({ configured: true, latest: { sequence: 1, resolution: profile } }),
    readTaskRecords: () => [],
    workerState: () => ({ workers: anchor ? { W1: { ...worker, anchor } } : {}, latest_config_record: 1 }),
    inspectAgent: () => specialist, codexSession: () => sessionId, env: { CLAUDE_CODE_EFFORT_LEVEL: 'max' }, ...deps,
  });

test('dispatch-profile separates provider evidence and supports pre-adapter explicit configuration', async () => {
  const { output, exitCode } = await run({ profile: {}, explicitProfiles: () => resolution.explicit_profiles });
  assert.equal(exitCode, 0);
  assert.equal(output.provider, 'codex');
  assert.equal(output.codex_profile.config_record, 1);
  assert.equal(output.agent_parameters.reasoning_effort, 'high');
  assert.deepEqual(output.diagnostics, []);
  assert.ok(!Object.hasOwn(output, 'profile_evidence'));
  assert.equal((await run({ profile: {} })).exitCode, 1);
  assert.equal((await run({ taskConfiguration: () => ({ configured: false }) })).output.decision, 'dispatch');
  const claude = await run({ sessionId: null, taskConfiguration: () => ({ configured: false }) });
  assert.equal(claude.output.call, 'agent');
  assert.ok(!Object.hasOwn(claude.output, 'codex_profile'));
});

test('project specialists use verified definitions, retain dispatch identity and require replacement on change', async () => {
  const agent = 'qa';
  const specialist = { status: 'ok', definition: '.claude/agents/qa.md', definition_sha256: 'a'.repeat(64), model: 'inherit' };
  const profile = { ...resolution, effective: { agents: { specialists: [{ agent, roles: [role] }] } } };
  const { output } = await run({ agent, specialist, profile });
  assert.equal(output.decision, 'dispatch');
  assert.equal(output.codex_profile.definition_sha256, specialist.definition_sha256);
  assert.equal((await run({ agent, specialist: { ...specialist, status: 'modified' }, profile })).exitCode, 1);
  const anchor = { dispatch_id: 'D001', codex_profile: output.codex_profile, agent: output.agent };
  assert.equal((await run({ anchor, specialist, profile })).output.decision, 'resume');
  assert.equal((await run({ anchor, specialist })).output.decision, 'blocked');
  const change = await run({ anchor, agent: 'kordrun:' + role });
  assert.equal(change.output.decision, 'replacement-required');
  assert.match(change.output.reason, /agent changed/);
});
