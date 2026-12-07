// Legacy `/dayflow-*` binding capture by the plugin hook (checklist row 19b, plan revision 3 section 1 "How the hook finds
// bindings"; revision 3 section 5 "Legacy capture parity"): a task bound by the legacy workflow (a task.json without a runtime
// marker, a binding written in the legacy format) is captured by the plugin hook exactly as the legacy hook wrote it, with
// configured_* taken from .claude/agents/<type>.md; no binding is no capture; a project that still enables the legacy hooks
// is suppressed (no duplicate capture). The opt-in parity tests load Dayflow's own agent-audit.mjs and audit-report.mjs from
// the checkout named by KORDRUN_DAYFLOW_CHECKOUT (read only: the files are copied into a temporary project and run there).
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createProject } from './runtime-fixtures.mjs';
import {
  legacyProject, sha256Hex, storeFiles, withoutVolatile, dayflowCheckout, SKIP_DAYFLOW, isolate
} from './step5-fixtures.mjs';
import * as audit from '../tools/workflow/agent-audit.mjs';
import * as report from '../tools/workflow/audit-report.mjs';

const LEGACY = '.dayflow/agent-audit', CANONICAL = '.kordrun/agent-audit';
const STDERR_LINE = 'Kordrun audit: metadata was not captured; inspect coverage.';
const session = 'legacy-session';
const payloads = {
  start: { hook_event_name: 'SubagentStart', session_id: session, agent_id: 'agent-planner', agent_type: 'dayflow-planner' },
  startWriter: { hook_event_name: 'SubagentStart', session_id: session, agent_id: 'agent-writer', agent_type: 'dayflow-test-writer' },
  startUnknown: { hook_event_name: 'SubagentStart', session_id: session, agent_id: 'agent-other', agent_type: 'dayflow-unknown' },
  stop: { hook_event_name: 'SubagentStop', session_id: session, agent_id: 'agent-planner', agent_type: 'dayflow-planner', effort: { level: 'high' } },
  session: { hook_event_name: 'SessionStart', session_id: session, model: 'claude-opus-4' },
  post: {
    hook_event_name: 'PostToolUse', session_id: session, tool_name: 'Agent', tool_use_id: 'toolu_01',
    tool_input: { subagent_type: 'dayflow-planner', model: 'opus', effort: 'high' },
    tool_response: { agentId: 'agent-planner', status: 'completed', resolvedModel: 'claude-opus-4', modelsUsed: ['claude-opus-4'], totalDurationMs: 1200, totalToolUseCount: 3 }
  },
  postFailure: {
    hook_event_name: 'PostToolUseFailure', session_id: session, tool_name: 'Task', tool_use_id: 'toolu_02',
    tool_input: { subagent_type: 'dayflow-test-writer', model: 'sonnet' }, tool_response: { agentId: 'agent-writer' }
  },
  bash: { hook_event_name: 'PostToolUse', session_id: session, tool_name: 'Bash', tool_use_id: 'toolu_03', tool_input: {}, tool_response: {} }
};
const withCwd = (p, payload) => JSON.stringify({ ...payload, cwd: p.root });
const run = (p, payload, options) => p.run(['hook'], { input: withCwd(p, payload), ...options });
const eventsOf = (p, store = LEGACY) => storeFiles(p.root, store, 'events');
const eventFiles = (p, store = LEGACY) => (existsSync(join(p.root, ...store.split('/'), 'events')) ? readdirSync(join(p.root, ...store.split('/'), 'events')).filter(name => name.endsWith('.json')) : []);
const canonical = value => JSON.stringify(Object.fromEntries(Object.entries(value).sort(([a], [b]) => (a < b ? -1 : 1))));
// What the legacy hook stores: the normalized event passed through the sanitizer (schema version and event id added).
const expectedFor = (p, payload) => withoutVolatile(audit.sanitizeEvent(audit.normalizeHook(p.root, payload)));

// ---------------------------------------------------------------------------------------------------------------
// Capture

test('LCAP-01 / 19b the plugin hook captures a legacy-bound task: one event per hook, configured_* from .claude/agents/<type>.md, written to the legacy store', t => {
  const { p } = legacyProject(t, { session });
  const first = run(p, payloads.start);
  assert.equal(first.status, 0, first.out);
  assert.equal(first.stderr.trim(), '', 'the hook prints nothing on success');
  assert.equal(eventFiles(p).length, 1, 'exactly one event for one hook');
  const [event] = eventsOf(p);
  assert.equal(event.kind, 'hook');
  assert.equal(event.event, 'SubagentStart');
  assert.equal(event.session_id, session);
  assert.equal(event.agent_id, 'agent-planner');
  assert.equal(event.agent_type, 'dayflow-planner');
  assert.equal(event.configured_model, 'opus');
  assert.equal(event.configured_effort, 'high');
  assert.equal(event.timestamp_source, 'hook_received');
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'a legacy store stays the only store');

  run(p, payloads.startWriter);
  run(p, payloads.startUnknown);
  assert.equal(eventFiles(p).length, 3, 'each hook adds exactly one event');
  const byAgent = Object.fromEntries(eventsOf(p).map(item => [item.agent_id, item]));
  assert.deepEqual([byAgent['agent-writer'].configured_model, byAgent['agent-writer'].configured_effort], ['sonnet', 'high']);
  assert.deepEqual([byAgent['agent-other'].configured_model, byAgent['agent-other'].configured_effort], [null, null], 'no definition means no configured values');
  // Replaying the same payload is a new hook call and a new event (the legacy hook never de-duplicated either).
  run(p, payloads.start);
  assert.equal(eventFiles(p).length, 4);
});

test('LCAP-02 every captured event equals what the legacy normalizer produces for that payload (ignoring identity and clock fields)', t => {
  const { p } = legacyProject(t, { session });
  const order = ['start', 'stop', 'session', 'post', 'postFailure', 'startWriter'];
  for (const key of order) assert.equal(run(p, payloads[key]).status, 0, key);
  const stored = eventsOf(p).map(withoutVolatile);
  const expected = order.map(key => expectedFor(p, payloads[key]));
  const sort = list => list.map(canonical).sort();
  assert.deepEqual(sort(stored), sort(expected));
  const post = stored.find(item => item.event === 'PostToolUse');
  assert.deepEqual([post.requested_model, post.requested_effort, post.observed_model, post.result_status], ['opus', 'high', 'claude-opus-4', 'completed']);
  assert.deepEqual([post.configured_model, post.configured_effort], ['opus', 'high']);
});

test('LCAP-03 payloads the legacy hook ignores stay ignored: a non-agent tool, an unknown event, an invalid session', t => {
  const { p } = legacyProject(t, { session });
  for (const payload of [payloads.bash, { hook_event_name: 'UserPromptSubmit', session_id: session }, { hook_event_name: 'SubagentStart', session_id: session }]) {
    const result = run(p, payload);
    assert.equal(result.status, 0, result.out);
  }
  assert.equal(eventFiles(p).length, 0);
});

test('LCAP-04 no binding is no capture (the documented gap before bind), silently and with exit 0', t => {
  const { p } = legacyProject(t, { session, bound: false });
  const result = run(p, payloads.start);
  assert.equal(result.status, 0, result.out);
  assert.equal(result.stderr.trim(), '');
  assert.equal(existsSync(join(p.root, ...LEGACY.split('/'), 'events')), false);
  assert.equal(existsSync(join(p.root, '.kordrun')), false, 'no store is created by an unbound hook');
  const other = run(p, { ...payloads.start, session_id: 'another-session' });
  assert.equal(other.status, 0);
  assert.equal(eventFiles(p).length, 0);
});

test('LCAP-05 a binding of another session does not capture this session', t => {
  const fixture = legacyProject(t, { session });
  const result = run(fixture.p, { ...payloads.start, session_id: 'someone-else' });
  assert.equal(result.status, 0, result.out);
  assert.equal(eventFiles(fixture.p).length, 0);
});

test('LCAP-06 the legacy-hooks suppression still holds: a project whose settings enable the legacy hook is not captured twice', t => {
  const { p } = legacyProject(t, { session });
  const hooks = { hooks: { SubagentStart: [{ hooks: [{ type: 'command', command: 'node tools/workflow/agent-audit.mjs hook' }] }] } };
  for (const name of ['.claude/settings.json', '.claude/settings.local.json']) {
    p.write(name, JSON.stringify(hooks));
    const result = run(p, payloads.start);
    assert.equal(result.status, 0, `${name}: ${result.out}`);
    assert.equal(eventFiles(p).length, 0, `${name}: the legacy hook owns capture, the plugin hook adds nothing`);
    writeFileSync(join(p.root, name), JSON.stringify({ autoMemoryEnabled: false }));
  }
  assert.equal(run(p, payloads.start).status, 0);
  assert.equal(eventFiles(p).length, 1, 'once the legacy hooks are gone the plugin hook captures');
});

test('LCAP-07 a binding in the Kordrun store is captured into the Kordrun store', t => {
  const { p } = legacyProject(t, { session, store: CANONICAL });
  assert.equal(run(p, payloads.start).status, 0);
  assert.equal(eventFiles(p, CANONICAL).length, 1);
  assert.equal(existsSync(join(p.root, ...LEGACY.split('/'))), false);
});

test('LCAP-08 only genuine legacy tasks are captured: another runtime marker, a binding to a missing task, an invalid binding path capture nothing', t => {
  const fixture = legacyProject(t, { session });
  const { p, taskPath } = fixture;
  // A task.json owned by another runtime (a marker that is not ours) is not ours to capture.
  const taskJson = JSON.parse(p.read(`${taskPath}/task.json`));
  p.write(`${taskPath}/task.json`, JSON.stringify({ ...taskJson, runtime: 'someone-else' }, null, 2) + '\n');
  assert.equal(run(p, payloads.start).status, 0);
  assert.equal(eventFiles(p).length, 0, 'a foreign runtime marker is not captured');
  p.write(`${taskPath}/task.json`, JSON.stringify(taskJson, null, 2) + '\n');
  assert.equal(run(p, payloads.start).status, 0);
  assert.equal(eventFiles(p).length, 1, 'restored: captured');

  // A binding whose task path is not a task directory is refused by the hook (stderr line, nothing written).
  const bad = legacyProject(t, { session: 'bad-binding' });
  mkdirSync(join(bad.p.root, ...LEGACY.split('/'), 'bindings'), { recursive: true });
  bad.p.write(`${LEGACY}/bindings/${sha256Hex('bad-binding')}.json`, JSON.stringify({ schema_version: 1, session_id: 'bad-binding', task_path: '../outside', branch: bad.branch, bound_at: '2026-12-01T10:05:00.000Z' }) + '\n');
  const refused = run(bad.p, { ...payloads.start, session_id: 'bad-binding' });
  assert.equal(refused.status, 0);
  assert.equal(eventFiles(bad.p).length, 0);
});

test('LCAP-09 the capture does not change the project: no tracked file changes, no task files are written, and no absolute path reaches the output', t => {
  const fixture = legacyProject(t, { session });
  const { p } = fixture;
  const before = p.snapshot();
  for (const key of ['start', 'stop', 'post']) {
    const result = run(p, payloads[key]);
    assert.equal(result.status, 0, result.out);
    for (const secret of p.absoluteSecrets()) assert.ok(!result.out.includes(secret), key);
  }
  const after = p.snapshot();
  assert.equal(after.head, before.head);
  assert.equal(after.branch, before.branch);
  assert.deepEqual(after.refs, before.refs);
  const changed = after.status.split('\n').filter(Boolean).filter(line => !line.includes('.dayflow'));
  assert.deepEqual(changed, before.status.split('\n').filter(Boolean).filter(line => !line.includes('.dayflow')));
  assert.ok(!existsSync(join(p.root, fixture.taskPath, 'records')), 'a legacy task gets no task records from the hook');
});

test('LCAP-10 the plugin hook still captures a runtime task through the runtime path, and the legacy path does not take over its bindings', t => {
  const p = createProject(t);
  isolate(p);
  const started = p.start('runtime-task');
  p.ok(['bind', started.taskPath, '--session', 'runtime-session']);
  const result = p.run(['hook'], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: 'runtime-session', agent_id: 'runtime-agent', agent_type: 'kordrun:planner' }) });
  assert.equal(result.status, 0, result.out);
  const events = storeFiles(p.root, CANONICAL, 'events');
  assert.equal(events.length, 1);
  assert.equal(events[0].agent_type, 'kordrun:planner');
  assert.ok(events[0].configured_model, 'configured_* come from the recorded profile of the configured task');
  assert.equal(result.stderr.includes(STDERR_LINE), false);
});

// ---------------------------------------------------------------------------------------------------------------
// Opt-in parity with Dayflow's own legacy hook and report (read-only against the checkout)

const checkout = dayflowCheckout();
const parity = { skip: checkout ? false : SKIP_DAYFLOW };

/** Copy Dayflow's own legacy audit tools into the temporary project at tools/workflow, where its ROOT is the project. */
function installDayflowTools(p, source) {
  const folder = join(p.root, 'tools', 'workflow');
  mkdirSync(folder, { recursive: true });
  for (const name of ['agent-audit.mjs', 'audit-store.mjs', 'audit-report.mjs']) copyFileSync(join(source, 'tools', 'workflow', name), join(folder, name));
  return folder;
}
const legacyHook = (p, payload) => {
  const result = p.run(['hook'], { input: JSON.stringify(payload), runtime: join(p.root, 'tools', 'workflow', 'agent-audit.mjs') });
  assert.equal(result.status, 0, result.out);
  return result;
};

test('LCAP-11 / parity the same payloads through Dayflow\'s own legacy hook and through the plugin hook give equal events, ignoring identity and clock fields', parity, t => {
  const legacy = legacyProject(t, { session }).p;
  installDayflowTools(legacy, checkout);
  const plugin = legacyProject(t, { session }).p;
  const order = ['start', 'startWriter', 'startUnknown', 'stop', 'session', 'post', 'postFailure', 'bash'];
  for (const key of order) {
    legacyHook(legacy, payloads[key]);
    assert.equal(run(plugin, payloads[key]).status, 0, key);
  }
  const normalize = list => list.map(item => canonical(withoutVolatile(item))).sort();
  const legacyEvents = eventsOf(legacy), pluginEvents = eventsOf(plugin);
  assert.equal(legacyEvents.length, order.length - 1, 'the legacy hook captured one event per accepted hook');
  assert.deepEqual(normalize(pluginEvents), normalize(legacyEvents));
});

test('LCAP-12 / parity Dayflow\'s audit-report aggregate over the captured events equals this repository\'s', parity, async t => {
  const legacy = legacyProject(t, { session }).p;
  installDayflowTools(legacy, checkout);
  for (const key of ['start', 'startWriter', 'stop', 'session', 'post', 'postFailure']) legacyHook(legacy, payloads[key]);
  const dayflowReport = await import(pathToFileURL(join(legacy.root, 'tools', 'workflow', 'audit-report.mjs')).href);
  const dayflowAudit = await import(pathToFileURL(join(legacy.root, 'tools', 'workflow', 'agent-audit.mjs')).href);
  const events = dayflowAudit.readEvents(legacy.root), bindings = dayflowAudit.readBindings(legacy.root);
  assert.ok(events.length >= 5 && bindings.length === 1);
  const now = new Date('2026-12-06T12:00:00.000Z');
  const taskPath = 'docs/tasks/2026-12-01-legacy-fixture';
  const theirs = dayflowReport.aggregate(events, bindings, { taskPath, now });
  const ours = report.aggregate(events, bindings, { taskPath, now });
  assert.deepEqual(JSON.parse(JSON.stringify(ours)), JSON.parse(JSON.stringify(theirs)));
  assert.equal(ours.report_id, theirs.report_id, 'the report identity (a hash of the sources) is unchanged by the rename');
  // The CSV and Markdown renderings are not compared: this repository has since added columns (follow_up_id, measurement) that the
  // Dayflow checkout's older report does not have. Every column of the older CSV header must still exist, in order.
  const header = text => text.split('\n')[0].split(',').map(name => name.replaceAll('"', ''));
  const older = header(dayflowReport.toCsv(theirs)), newer = header(report.toCsv(ours));
  assert.deepEqual(newer.filter(name => older.includes(name)), older, 'no older column was removed or reordered');
});

test('LCAP-13 / parity the legacy binding format written by Dayflow\'s own bind equals the fixture format the tests use', parity, t => {
  const fixture = legacyProject(t, { session, bound: false });
  installDayflowTools(fixture.p, checkout);
  const result = fixture.p.run(['bind', fixture.taskPath, '--session', session], { runtime: join(fixture.p.root, 'tools', 'workflow', 'agent-audit.mjs') });
  assert.equal(result.status, 0, result.out);
  const [theirs] = storeFiles(fixture.p.root, LEGACY, 'bindings');
  const ours = legacyProject(t, { session }).p;
  const [mine] = storeFiles(ours.root, LEGACY, 'bindings');
  const { bound_at: _theirTime, ...theirFields } = theirs;
  const { bound_at: _myTime, ...myFields } = mine;
  assert.deepEqual(Object.keys(theirs), Object.keys(mine));
  assert.deepEqual(theirFields, myFields);
});
