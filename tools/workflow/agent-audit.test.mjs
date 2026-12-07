import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import {
  existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, symlinkSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import {
  normalizeHook, normalizeOtlp, writeEvent, bindTask, readEvents, readBindings, startServer, telemetryEnv,
  LEGACY_PROJECT_STORE, PROJECT_STORE, SERVICE, SERVICE_IDENTITIES, projectStoreDir, userStoreDir,
} from './agent-audit.mjs';
import { aggregate, exportReport, aggregateSaved, exportSaved, toCsv, toMarkdown, observationKind } from './audit-report.mjs';

const projectRoot = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const collectorUrl = pathToFileURL(join(projectRoot, 'tools/workflow/agent-audit.mjs')).href;
const taskPath = 'docs/tasks/2026-12-03-audit-test';
const timestamp = '2026-12-03T10:00:00.000Z';
const at = seconds => new Date(Date.parse(timestamp) + seconds * 1000).toISOString();

function put(root, path, value) {
  const full = join(root, path);
  mkdirSync(dirname(full), { recursive: true });
  writeFileSync(full, typeof value === 'string' ? value : JSON.stringify(value));
}

function fixture(t) {
  const container = mkdtempSync(join(tmpdir(), 'dayflow-audit-test-'));
  const root = join(container, 'repo');
  mkdirSync(root);
  t.after(() => {
    const target = resolve(container);
    const rel = relative(resolve(tmpdir()), target);
    assert.ok(rel.startsWith('dayflow-audit-test-') && !rel.includes(sep) && !rel.includes('..'));
    rmSync(target, { recursive: true, force: true });
  });
  execFileSync('git', ['init', '--initial-branch=feat/audit'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  });
  put(root, taskPath + '/task.json', { id: '2026-12-03-audit-test', branch: 'feat/audit' });
  put(root, '.claude/agents/dayflow-planner.md',
    '---\nname: dayflow-planner\nmodel: opus\neffort: high\n---\nPlanner.\n');
  return { root, container };
}

function otlp(values = {}, { resource = [], body = 'claude_code.api_request' } = {}) {
  const attrs = {
    'session.id': 'session-1', 'event.name': 'api_request', 'event.timestamp': timestamp,
    agent_id: 'agent-1', model: 'claude-opus-5-5', effort: 'high', request_id: 'request-1',
    input_tokens: 10, output_tokens: 3, cache_read_tokens: 4, cache_creation_tokens: 2,
    duration_ms: 100, ...values,
  };
  return { resourceLogs: [{ resource: { attributes: resource }, scopeLogs: [{ logRecords: [{
    body: { stringValue: body },
    attributes: Object.entries(attrs).filter(([, value]) => value !== undefined).map(([key, value]) => ({
      key, value: typeof value === 'number' ? { doubleValue: value } : { stringValue: value },
    })),
  }] }] }] };
}

function hook(event, seconds, fields = {}) {
  return {
    kind: 'hook', event, session_id: 'session-1', agent_id: 'agent-1',
    timestamp: at(seconds), ...fields,
  };
}

function api(seconds, fields = {}) {
  return {
    kind: 'api_request', event: 'api_request', session_id: 'session-1', agent_id: 'agent-1',
    timestamp: at(seconds), request_id: 'request-' + seconds,
    observed_model: 'claude-opus-5-5', observed_effort: 'high',
    input_tokens: 10, output_tokens: 2, cache_read_tokens: 3, cache_creation_tokens: 0,
    duration_ms: 1000, ...fields,
  };
}
const bindings = [{ session_id: 'session-1', task_path: taskPath, branch: 'feat/audit' }];

function nativeChild(script, args = [], options = {}) {
  return new Promise((accept, reject) => {
    const child = spawn(process.execPath, ['--input-type=module', '-e', script, ...args], {
      ...options, windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('error', reject);
    child.once('close', code => code === 0 ? accept(stdout) : reject(new Error('Child exit ' + code + ': ' + stderr)));
  });
}

test('hook normalization separates configured, requested and observed evidence and drops content/cost/final tokens', t => {
  const { root } = fixture(t);
  const event = normalizeHook(root, {
    hook_event_name: 'PostToolUse', session_id: 'session-1', tool_name: 'Agent', tool_use_id: 'tool-1',
    effort: { level: 'max' }, transcript_path: 'secret-marker', prompt: 'secret-marker',
    tool_input: { subagent_type: 'dayflow-planner', model: 'sonnet', effort: 'medium', prompt: 'secret-marker' },
    tool_response: {
      agentId: 'agent-1', resolvedModel: 'claude-sonnet-5-5', modelsUsed: ['claude-sonnet-5-5'],
      status: 'completed', totalDurationMs: 1250, totalToolUseCount: 2,
      totalTokens: 9999, usage: { input_tokens: 9999 }, cost_usd: 10, credits: 5, content: 'secret-marker',
    },
  }, timestamp);
  assert.equal(event.configured_model, 'opus');
  assert.equal(event.configured_effort, 'high');
  assert.equal(event.requested_model, 'sonnet');
  assert.equal(event.requested_effort, 'medium');
  assert.equal(event.observed_model, 'claude-sonnet-5-5');
  assert.equal(event.observed_effort, null, 'Caller effort is not child runtime evidence');
  assert.equal(event.runtime_duration_ms, 1250);
  assert.equal(event.tool_count, 2);
  assert.equal(event.agent_id, 'agent-1');
  for (const field of ['totalTokens', 'usage', 'cost_usd', 'credits', 'content', 'prompt', 'transcript_path']) {
    assert.ok(!Object.hasOwn(event, field));
  }
  writeEvent(root, { ...event, password: 'secret-marker', cost_usd: 50, totalTokens: 10000 });
  const saved = readEvents(root);
  assert.equal(saved.length, 1);
  assert.ok(!JSON.stringify(saved).includes('secret-marker'));
  assert.ok(!Object.hasOwn(saved[0], 'cost_usd'));
  assert.ok(!Object.hasOwn(saved[0], 'totalTokens'));
  assert.equal(saved[0].schema_version, 1);
});

test('lifecycle hooks retain only their evidence and ignore unrelated tools', t => {
  const { root } = fixture(t);
  const stop = normalizeHook(root, {
    hook_event_name: 'SubagentStop', session_id: 'session-1', agent_id: 'agent-1',
    agent_type: 'dayflow-planner', effort: { level: 'xhigh' }, last_assistant_message: 'secret-marker',
  }, timestamp);
  assert.equal(stop.observed_effort, 'xhigh');
  assert.equal(stop.configured_effort, 'high');
  assert.ok(!JSON.stringify(stop).includes('secret-marker'));
  assert.equal(normalizeHook(root, {
    hook_event_name: 'PostToolUse', session_id: 'session-1', tool_name: 'Bash',
  }, timestamp), null);
  assert.equal(normalizeHook(root, { hook_event_name: 'SubagentStart', session_id: 'session-1' }, timestamp), null);
  assert.equal(normalizeHook(root, { hook_event_name: 'Unknown', session_id: 'session-1' }, timestamp), null);
});

test('OTLP joins session/agent identity and preserves token fields without costs or identity/content extras', () => {
  const payload = otlp({
    'session.id': undefined, parent_agent_id: 'parent-1', query_source: 'subagent',
    input_tokens: '12', output_tokens: '0', cache_read_tokens: 7, cache_creation_tokens: 2,
    cost_usd: '1.99', credits: 10, prompt: 'secret-marker', response: 'secret-marker',
    'user.email': 'secret-marker',
  }, { resource: [{ key: 'session.id', value: { stringValue: 'resource-session' } }] });
  const events = normalizeOtlp(payload, at(99));
  assert.equal(events.length, 1);
  assert.equal(events[0].session_id, 'resource-session');
  assert.equal(events[0].agent_id, 'agent-1');
  assert.equal(events[0].parent_agent_id, 'parent-1');
  assert.equal(events[0].timestamp, timestamp);
  assert.equal(events[0].input_tokens, 12);
  assert.equal(events[0].output_tokens, 0);
  assert.equal(events[0].cache_read_tokens, 7);
  assert.equal(events[0].cache_creation_tokens, 2);
  assert.ok(!JSON.stringify(events).includes('secret-marker'));
  assert.ok(!Object.hasOwn(events[0], 'cost_usd'));
  assert.ok(!Object.hasOwn(events[0], 'credits'));
  assert.deepEqual(normalizeOtlp(otlp({ 'event.name': 'user_prompt' }, { body: 'claude_code.user_prompt' })), []);
});

test('missing or invalid numeric telemetry is null while an actual zero stays zero', () => {
  const [event] = normalizeOtlp(otlp({
    input_tokens: -1, output_tokens: 0, cache_read_tokens: 'n/a', cache_creation_tokens: undefined,
    duration_ms: -10, request_id: undefined, client_request_id: undefined,
  }));
  assert.equal(event.input_tokens, null);
  assert.equal(event.output_tokens, 0);
  assert.equal(event.cache_read_tokens, null);
  assert.equal(event.cache_creation_tokens, null);
  assert.equal(event.duration_ms, null);
  assert.equal(event.request_id, null);
});

test('parallel processes publish complete unique event files without corrupting one another', async t => {
  const { root } = fixture(t);
  const script = [
    'import {writeEvent} from ' + JSON.stringify(collectorUrl) + ';',
    'for (let i=0;i<12;i++) writeEvent(process.argv[1], {kind:"api_request",session_id:"parallel-session",',
    'timestamp:"' + timestamp + '",request_id:process.argv[2]+"-"+i,input_tokens:i});',
  ].join('\n');
  await Promise.all(Array.from({ length: 6 }, (_, index) => nativeChild(script, [root, String(index)])));
  const events = readEvents(root);
  assert.equal(events.length, 72);
  assert.equal(new Set(events.map(event => event.event_id)).size, 72);
  assert.equal(new Set(events.map(event => event.request_id)).size, 72);
  assert.equal(readdirSync(join(root, '.kordrun/agent-audit/events')).filter(name => name.endsWith('.tmp')).length, 0);
});

test('session binding is idempotent and concurrent writers cannot reassign or truncate it', async t => {
  const { root } = fixture(t);
  const script = 'import {bindTask} from ' + JSON.stringify(collectorUrl) + ';' +
    'process.stdout.write(JSON.stringify(bindTask(process.argv[1],process.argv[2],"bound-session")));';
  const results = await Promise.all(Array.from({ length: 5 }, () => nativeChild(script, [root, taskPath])));
  const first = JSON.parse(results[0]);
  for (const value of results) assert.deepEqual(JSON.parse(value), first);
  assert.deepEqual(bindTask(root, taskPath, 'bound-session'), first);
  assert.equal(readBindings(root).length, 1);
  put(root, 'docs/tasks/other-task/task.json', { branch: 'feat/audit' });
  assert.throws(() => bindTask(root, 'docs/tasks/other-task', 'bound-session'), /already bound/);
  assert.deepEqual(readBindings(root), [first]);
  bindTask(root, taskPath, 'resumed-session');
  assert.equal(readBindings(root).length, 2);
});

test('binding rejects traversal, branch mismatch and symlinked task directories', t => {
  const { root, container } = fixture(t);
  for (const path of ['../elsewhere', 'docs/tasks/../escape', '/absolute', 'docs/tasks/a/child']) {
    assert.throws(() => bindTask(root, path, 'session-1'), /docs\/tasks/);
  }
  put(root, 'docs/tasks/wrong-branch/task.json', { branch: 'feat/other' });
  assert.throws(() => bindTask(root, 'docs/tasks/wrong-branch', 'session-1'), /branch does not match/);
  const outside = join(container, 'outside');
  mkdirSync(outside);
  put(outside, 'task.json', { branch: 'feat/audit' });
  symlinkSync(outside, join(root, 'docs/tasks/linked'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => bindTask(root, 'docs/tasks/linked', 'session-1'), /symlinks/);
  assert.equal(readBindings(root).length, 0);
});

test('event storage rejects symlinked output instead of writing outside the checkout', t => {
  const { root, container } = fixture(t);
  const outside = join(container, 'outside-store');
  mkdirSync(outside);
  symlinkSync(outside, join(root, '.kordrun'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => writeEvent(root, api(1)), /symlinks/);
  assert.deepEqual(readdirSync(outside), []);
  // A linked legacy parent that holds an existing store is selected as the legacy store and still refused.
  rmSync(join(root, '.kordrun'), { recursive: false, force: true });
  const legacyOutside = join(container, 'outside-legacy');
  mkdirSync(join(legacyOutside, 'agent-audit'), { recursive: true });
  symlinkSync(legacyOutside, join(root, '.dayflow'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.equal(projectStoreDir(root).label, 'legacy');
  assert.throws(() => writeEvent(root, api(1)), /symlinks/);
  assert.deepEqual(readdirSync(join(legacyOutside, 'agent-audit')), []);
});

test('loopback receiver ingests sanitized JSON and refuses browser origins or wrong media types', async t => {
  const { root } = fixture(t);
  const receiver = await startServer({ root });
  t.after(() => receiver.close());
  assert.equal(receiver.server.address().address, '127.0.0.1');
  const endpoint = 'http://127.0.0.1:' + receiver.port;
  assert.equal((await fetch(endpoint + '/health')).status, 200);
  const response = await fetch(endpoint + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: JSON.stringify(otlp({ prompt: 'secret-marker', cost_usd: 500 })),
  });
  assert.equal(response.status, 200);
  assert.equal(readEvents(root).length, 1);
  assert.ok(!JSON.stringify(readEvents(root)).includes('secret-marker'));
  assert.equal((await fetch(endpoint + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json', origin: 'https://example.invalid' },
    body: JSON.stringify(otlp()),
  })).status, 403);
  assert.equal((await fetch(endpoint + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'text/plain' }, body: 'invalid',
  })).status, 415);
  assert.equal((await fetch(endpoint + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: '{',
  })).status, 400);
  assert.equal(readEvents(root).length, 1);
});

test('native run wrapper supplies a local receiver environment without shell execution or Claude calls', t => {
  const { root } = fixture(t);
  for (const name of ['agent-audit.mjs', 'machine-local.mjs', 'config-json.mjs']) {
    put(root, 'tools/workflow/' + name, readFileSync(join(projectRoot, 'tools/workflow', name), 'utf8'));
  }
  const literal = '$(not-a-command); literal & text';
  const script = [
    'const endpoint=process.env.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT;',
    'const response=await fetch(endpoint,{method:"POST",headers:{"content-type":"application/json"},body:' +
      JSON.stringify(JSON.stringify(otlp())) + '});',
    'console.log(JSON.stringify({endpoint,status:response.status,arg:process.argv[1],',
    'prompts:process.env.OTEL_LOG_USER_PROMPTS,metrics:process.env.OTEL_METRICS_EXPORTER}));',
  ].join('\n');
  const result = spawnSync(process.execPath, [
    join(root, 'tools/workflow/agent-audit.mjs'), 'run', '--', process.execPath,
    '--input-type=module', '-e', script, literal,
  ], { cwd: root, encoding: 'utf8', env: { ...process.env, OTEL_LOG_USER_PROMPTS: '1' }, timeout: 15000 });
  assert.equal(result.status, 0, result.stderr);
  const output = JSON.parse(result.stdout.trim());
  assert.match(output.endpoint, /^http:\/\/127\.0\.0\.1:\d+\/v1\/logs$/);
  assert.equal(output.arg, literal);
  assert.equal(output.status, 200);
  assert.equal(output.prompts, '0');
  assert.equal(output.metrics, 'none');
  assert.equal(readEvents(root).length, 1);
  const env = telemetryEnv(4319);
  assert.equal(env.OTEL_LOG_ASSISTANT_RESPONSES, '0');
  assert.equal(env.OTEL_LOG_RAW_API_BODIES, '0');
});

test('report joins lifecycle and requests by explicit session/agent and preserves mixed profiles and resumes', () => {
  const events = [
    hook('SubagentStart', 0, { agent_type: 'dayflow-planner', configured_model: 'opus', configured_effort: 'high' }),
    api(6, { observed_effort: 'high', duration_ms: 4000 }),
    hook('SubagentStop', 10, { observed_effort: 'xhigh' }),
    hook('SubagentStart', 20),
    api(23, { observed_model: 'claude-sonnet-5-5', observed_effort: 'medium', duration_ms: 3000 }),
    hook('SubagentStop', 30),
    hook('SubagentStart', 5, { agent_id: 'agent-2' }),
    api(12, { agent_id: 'agent-2', duration_ms: 5000 }),
    hook('SubagentStop', 25, { agent_id: 'agent-2' }),
    hook('SubagentStart', 28, { agent_id: 'incomplete-agent' }),
  ];
  const report = aggregate(events, bindings, { taskPath, now: at(40) });
  const first = report.agents.find(row => row.agent_id === 'agent-1');
  const second = report.agents.find(row => row.agent_id === 'agent-2');
  const incomplete = report.agents.find(row => row.agent_id === 'incomplete-agent');
  assert.equal(first.activations, 2);
  assert.equal(first.completed_activations, 2);
  assert.equal(first.active_duration_ms, 20000);
  assert.equal(second.active_duration_ms, 20000);
  assert.equal(report.summary.observed_event_span_ms, 30000, 'Parallel active durations are not summed as task wall time');
  assert.equal(report.summary.api_duration_ms, 12000);
  assert.deepEqual(first.observed_models, ['claude-opus-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(first.observed_request_efforts, ['high', 'medium']);
  assert.deepEqual(first.stop_hook_effort_settings, ['xhigh']);
  assert.deepEqual(first.configured_models, ['opus']);
  assert.equal(incomplete.active_duration_ms, null);
  assert.equal(incomplete.tokens.input_tokens, null);
  assert.equal(incomplete.status, 'incomplete');
  assert.equal(report.is_provisional, true);
});

test('request IDs deduplicate only within their session and agent while no-ID requests stay visible and uncertain', () => {
  const original = api(1);
  const repeated = { ...original, timestamp: at(2) };
  const events = [
    original, repeated,
    api(3, { request_id: null, client_request_id: null }),
    api(3, { request_id: null, client_request_id: null }),
    api(4, { request_id: 'request-1', agent_id: 'agent-2' }),
    api(5, { request_id: 'request-1', session_id: 'session-2' }),
  ];
  const report = aggregate(events, [...bindings, { ...bindings[0], session_id: 'session-2' }], { taskPath });
  assert.equal(report.summary.api_request_count, 5);
  assert.equal(report.summary.duplicate_requests_discarded, 1);
  assert.equal(report.summary.requests_without_identity, 2);
  assert.equal(report.summary.tokens.input_tokens, 50);
  assert.ok(report.agents.some(row => row.warnings.some(warning => /without IDs/.test(warning))));
});

test('conflicting duplicate measurements retain the first with an explicit warning; event replay is not counted twice', () => {
  const original = api(1, { event_id: 'event-1' });
  const report = aggregate([
    original, original, api(2, { request_id: 'request-1', input_tokens: 999 }),
  ], bindings, { taskPath });
  assert.equal(report.coverage.identical_event_records_discarded, 1);
  assert.equal(report.summary.api_request_count, 1);
  assert.equal(report.summary.conflicting_request_duplicates, 1);
  assert.equal(report.summary.tokens.input_tokens, 10);
  assert.ok(report.agents[0].warnings.some(warning => /Conflicting/.test(warning)));
});

test('missing fields remain null with coverage counts rather than becoming zero or a complete total', () => {
  const report = aggregate([api(1, {
    input_tokens: 7, output_tokens: 0, cache_read_tokens: null, cache_creation_tokens: null, duration_ms: null,
  })], bindings, { taskPath });
  assert.equal(report.summary.tokens.input_tokens, 7);
  assert.equal(report.summary.tokens.output_tokens, 0);
  assert.equal(report.summary.tokens.cache_read_tokens, null);
  assert.equal(report.summary.token_field_coverage.cache_read_tokens, 0);
  assert.equal(report.summary.total_tokens, null);
  assert.equal(report.summary.api_duration_ms, null);
  assert.match(toMarkdown(report), /unavailable/);
  const noRequests = aggregate([hook('SubagentStart', 0), hook('SubagentStop', 1)], bindings, { taskPath });
  assert.equal(noRequests.summary.total_tokens, null);
  assert.equal(noRequests.summary.tokens.output_tokens, null);
});

test('coordinator, compaction, unattributed and unbound usage are not silently assigned to an agent', () => {
  const report = aggregate([
    api(1),
    api(2, { agent_id: null, query_source: 'repl_main_thread' }),
    api(3, { agent_id: null, query_source: 'compact' }),
    api(4, { agent_id: null, query_source: 'unknown-background' }),
    api(5, { session_id: 'unbound-session' }),
  ], bindings, { taskPath });
  assert.deepEqual(report.agents.map(row => row.scope).sort(), ['agent', 'compaction', 'coordinator', 'unattributed']);
  assert.equal(report.summary.api_request_count, 4);
  assert.equal(report.summary.tokens.input_tokens, 40);
  assert.equal(report.coverage.unbound_event_records_excluded, 1);
  assert.ok(report.agents.find(row => row.scope === 'unattributed').warnings.some(warning => /not assigned by timing/.test(warning)));
});

const sdkMain = (seconds, fields = {}) => api(seconds, { agent_id: null, query_source: 'sdk', ...fields });
const rowWhere = (report, scope, querySource) =>
  report.agents.find(row => row.scope === scope && row.query_source === querySource);

test('an unattributed-agent main-thread request labelled sdk (VS Code) is reported as coordinator usage', () => {
  const report = aggregate([sdkMain(1)], bindings, { taskPath });
  assert.equal(report.agents.length, 1);
  assert.equal(report.agents[0].scope, 'coordinator');
  assert.equal(report.agents[0].query_source, 'sdk');
  assert.equal(report.summary.coordinator_rows, 1);
  assert.equal(report.summary.other_rows, 0);
  assert.ok(!report.agents[0].warnings.some(warning => /No agent ID or recognized coordinator source/.test(warning)));
});

test('only main-thread labels are coordinator; side labels, compaction and agent_id keep their own rows and every total is preserved', () => {
  const events = [
    sdkMain(1, { input_tokens: 11, output_tokens: 1, cache_read_tokens: 100, cache_creation_tokens: 5 }),
    sdkMain(2, { input_tokens: 13, output_tokens: 2, cache_read_tokens: 200, cache_creation_tokens: 6 }),
    api(3, { agent_id: null, query_source: 'generate_session_title', observed_model: 'claude-haiku-4-5',
      observed_effort: 'low', input_tokens: 17, output_tokens: 3, cache_read_tokens: 0, cache_creation_tokens: 7 }),
    // Same model and effort as the coordinator: only query_source can tell this fork apart.
    api(4, { agent_id: null, query_source: 'prompt_suggestion', input_tokens: 19, output_tokens: 4,
      cache_read_tokens: 300, cache_creation_tokens: 8 }),
    api(5, { agent_id: null, query_source: 'unknown-background', input_tokens: 23, output_tokens: 5,
      cache_read_tokens: 1, cache_creation_tokens: 9 }),
    api(6, { agent_id: null, query_source: null, input_tokens: 29, output_tokens: 6,
      cache_read_tokens: 2, cache_creation_tokens: 10 }),
    api(7, { agent_id: null, query_source: 'compact', input_tokens: 31, output_tokens: 7,
      cache_read_tokens: 3, cache_creation_tokens: 11 }),
    api(8, { agent_id: null, query_source: 'repl_main_thread:outputStyle:Explanatory', input_tokens: 37,
      output_tokens: 8, cache_read_tokens: 4, cache_creation_tokens: 12 }),
    // agent_id always wins over a main-thread-looking label.
    api(9, { agent_id: 'agent-with-sdk-label', query_source: 'sdk', input_tokens: 41, output_tokens: 9,
      cache_read_tokens: 5, cache_creation_tokens: 13 }),
  ];
  const report = aggregate(events, bindings, { taskPath });
  const coordinatorRows = report.agents.filter(row => row.scope === 'coordinator');
  assert.deepEqual(coordinatorRows.map(row => row.query_source).sort(),
    ['repl_main_thread:outputStyle:Explanatory', 'sdk'], 'one coordinator row per source label');
  assert.equal(rowWhere(report, 'coordinator', 'sdk').api_request_count, 2);
  assert.deepEqual(rowWhere(report, 'coordinator', 'sdk').observed_request_efforts, ['high']);
  assert.equal(rowWhere(report, 'coordinator', 'repl_main_thread:outputStyle:Explanatory').api_request_count, 1);
  assert.equal(rowWhere(report, 'compaction', 'compact').api_request_count, 1);
  for (const label of ['generate_session_title', 'prompt_suggestion', 'unknown-background']) {
    assert.equal(rowWhere(report, 'unattributed', label)?.api_request_count, 1, label + ' stays unattributed');
  }
  assert.equal(rowWhere(report, 'unattributed', null)?.api_request_count, 1, 'missing label stays unattributed');
  assert.deepEqual(rowWhere(report, 'unattributed', 'generate_session_title').observed_models, ['claude-haiku-4-5']);
  const agentRow = report.agents.find(row => row.scope === 'agent');
  assert.equal(agentRow.agent_id, 'agent-with-sdk-label');
  assert.equal(agentRow.api_request_count, 1);
  assert.equal(report.summary.agent_rows, 1);
  assert.equal(report.summary.coordinator_rows, 2);
  assert.equal(report.summary.other_rows, 5);
  // Classification only moves requests between rows; it must not add, drop or re-weight any of them.
  assert.equal(report.summary.api_request_count, events.length);
  for (const field of ['input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_creation_tokens']) {
    assert.equal(report.summary.tokens[field], events.reduce((total, event) => total + event[field], 0), field);
    assert.equal(report.summary.token_field_coverage[field], events.length, field + ' coverage');
  }
});

test('sdk coordinator rows stay per bound session and sessions bound to another task are excluded', () => {
  const otherPath = 'docs/tasks/other-audit';
  const report = aggregate([
    sdkMain(1),
    sdkMain(2, { session_id: 'session-2' }),
    sdkMain(3, { session_id: 'session-other' }),
  ], [
    ...bindings,
    { session_id: 'session-2', task_path: taskPath },
    { session_id: 'session-other', task_path: otherPath },
  ], { taskPath });
  const coordinators = report.agents.filter(row => row.scope === 'coordinator');
  assert.deepEqual(coordinators.map(row => row.session_id).sort(), ['session-1', 'session-2']);
  assert.ok(coordinators.every(row => row.task_path === taskPath && row.api_request_count === 1));
  assert.ok(report.agents.every(row => row.session_id !== 'session-other'));
  assert.equal(report.summary.api_request_count, 2);
  assert.equal(report.summary.coordinator_rows, 2);
});

test('guard: one request ID delivered as sdk and as prompt_suggestion is counted once with uncertainty', () => {
  const report = aggregate([
    sdkMain(1, { request_id: 'same-request' }),
    api(2, { agent_id: null, request_id: 'same-request', query_source: 'prompt_suggestion' }),
  ], bindings, { taskPath });
  assert.equal(report.agents.length, 1);
  assert.equal(report.summary.api_request_count, 1);
  assert.equal(report.summary.tokens.input_tokens, 10);
  assert.equal(report.summary.duplicate_requests_discarded, 1);
  assert.equal(report.summary.conflicting_request_duplicates, 1);
});

test('coordinator classification of sdk requests is consistent across CSV, Markdown and saved aggregation', () => {
  const report = aggregate([sdkMain(1)], bindings, { taskPath, now: at(10) });
  // Columns are agent_id, scope, query_source.
  assert.ok(toCsv(report).includes(',"","coordinator","sdk",'), toCsv(report));
  assert.ok(toMarkdown(report).includes(taskPath + ' / coordinator |'), toMarkdown(report));
  const saved = aggregateSaved([{ taskPath, report }], { now: at(20) });
  assert.equal(saved.summary.coordinator_rows, 1);
  assert.equal(saved.summary.other_rows, 0);
  assert.equal(saved.summary.api_request_count, report.summary.api_request_count);
  assert.deepEqual(saved.summary.tokens, report.summary.tokens);
  assert.equal(saved.summary.total_tokens, report.summary.total_tokens);
  assert.equal(saved.agents[0].scope, 'coordinator');
  assert.equal(saved.agents[0].query_source, 'sdk');
});

test('guard: a previously saved unattributed sdk row still validates and is reported unchanged, not reclassified', () => {
  const snapshot = structuredClone(aggregate([sdkMain(1)], bindings, { taskPath, now: at(10) }));
  snapshot.agents[0].scope = 'unattributed';
  snapshot.summary.coordinator_rows = 0;
  snapshot.summary.other_rows = 1;
  const saved = aggregateSaved([{ taskPath, report: snapshot }], { now: at(20) });
  assert.equal(saved.agents.length, 1);
  assert.equal(saved.agents[0].scope, 'unattributed');
  assert.equal(saved.agents[0].query_source, 'sdk');
  assert.equal(saved.summary.coordinator_rows, 0);
  assert.equal(saved.summary.other_rows, 1);
  assert.equal(saved.summary.api_request_count, 1);
  assert.equal(saved.summary.tokens.input_tokens, 10);
});

test('near-miss labels are not coordinator: they stay unattributed under their own label', () => {
  const labels = ['repl_main_threadX', 'sdk-helper', 'sdk:x'];
  const report = aggregate(labels.map((label, index) => api(index + 1, { agent_id: null, query_source: label })),
    bindings, { taskPath });
  assert.equal(report.summary.coordinator_rows, 0);
  assert.deepEqual(report.agents.map(row => row.scope), ['unattributed', 'unattributed', 'unattributed']);
  assert.deepEqual(report.agents.map(row => row.query_source).sort(), [...labels].sort());
  assert.ok(report.agents.every(row => row.api_request_count === 1));
  assert.equal(report.summary.api_request_count, labels.length);
});

test('hook_agent without an agent ID stays unattributed rather than becoming coordinator or an agent', () => {
  const report = aggregate([api(1, { agent_id: null, query_source: 'hook_agent' })], bindings, { taskPath });
  assert.equal(report.agents.length, 1);
  assert.equal(report.agents[0].scope, 'unattributed');
  assert.equal(report.agents[0].query_source, 'hook_agent');
  assert.equal(report.agents[0].agent_id, null);
  assert.equal(report.summary.coordinator_rows, 0);
});

test('exact repl_main_thread and sdk in one session are two coordinator rows, one per source label', () => {
  const report = aggregate([
    api(1, { agent_id: null, query_source: 'repl_main_thread', input_tokens: 10 }),
    sdkMain(2, { input_tokens: 20 }),
    api(3, { agent_id: null, query_source: 'repl_main_thread', input_tokens: 30 }),
  ], bindings, { taskPath });
  const coordinators = report.agents.filter(row => row.scope === 'coordinator');
  assert.deepEqual(coordinators.map(row => row.query_source).sort(), ['repl_main_thread', 'sdk']);
  assert.equal(report.agents.length, 2);
  assert.equal(rowWhere(report, 'coordinator', 'repl_main_thread').api_request_count, 2);
  assert.equal(rowWhere(report, 'coordinator', 'repl_main_thread').tokens.input_tokens, 40);
  assert.equal(rowWhere(report, 'coordinator', 'sdk').api_request_count, 1);
  assert.equal(rowWhere(report, 'coordinator', 'sdk').tokens.input_tokens, 20);
  assert.equal(report.summary.coordinator_rows, 2);
  assert.equal(report.summary.api_request_count, 3);
  assert.equal(report.summary.tokens.input_tokens, 60);
});

test('re-exporting a task over a saved unattributed sdk row replaces it with the coordinator row and preserves every total', t => {
  const { root } = fixture(t);
  bindTask(root, taskPath, 'session-1');
  writeEvent(root, sdkMain(1, { input_tokens: 11, output_tokens: 1, cache_read_tokens: 5, cache_creation_tokens: 2 }));
  writeEvent(root, sdkMain(2, { input_tokens: 13, output_tokens: 2, cache_read_tokens: 6, cache_creation_tokens: 3 }));
  const first = exportReport(root, taskPath, { now: at(10) });
  // Rewrite the saved snapshot into its pre-fix shape: the same requests under unattributed | sdk.
  const legacy = structuredClone(first.report);
  for (const row of legacy.agents) row.scope = 'unattributed';
  legacy.summary.coordinator_rows = 0;
  legacy.summary.other_rows = legacy.agents.length;
  put(root, taskPath + '/metrics/agents.json', JSON.stringify(legacy, null, 2) + '\n');
  assert.deepEqual(legacy.agents.map(row => [row.scope, row.query_source]), [['unattributed', 'sdk']]);
  const refreshed = exportReport(root, taskPath, { now: at(20) });
  assert.equal(refreshed.preserved, false);
  assert.deepEqual(refreshed.report.agents.map(row => [row.session_id, row.scope, row.query_source]),
    [['session-1', 'coordinator', 'sdk']]);
  assert.equal(refreshed.report.summary.coordinator_rows, 1);
  assert.equal(refreshed.report.summary.other_rows, 0);
  assert.equal(refreshed.report.summary.api_request_count, legacy.summary.api_request_count);
  assert.deepEqual(refreshed.report.summary.tokens, legacy.summary.tokens);
  assert.deepEqual(refreshed.report.summary.token_field_coverage, legacy.summary.token_field_coverage);
  assert.equal(refreshed.report.summary.total_tokens, legacy.summary.total_tokens);
  const onDisk = JSON.parse(readFileSync(join(root, taskPath, 'metrics', 'agents.json'), 'utf8'));
  assert.deepEqual(onDisk.agents.map(row => row.scope), ['coordinator']);
  assert.equal(onDisk.summary.api_request_count, 2);
});

test('replayed completed results do not inflate duration and their final-request token fields never enter totals', () => {
  const completed = hook('PostToolUse', 5, {
    result_status: 'completed', tool_use_id: 'tool-1', runtime_duration_ms: 4500, tool_count: 3,
    usage: { input_tokens: 9999 }, totalTokens: 9999,
  });
  const report = aggregate([completed, { ...completed, timestamp: at(6) }, api(3)], bindings, { taskPath });
  const row = report.agents[0];
  assert.equal(row.reported_completed_calls, 1);
  assert.equal(row.reported_run_duration_ms, 4500);
  assert.equal(row.reported_tool_count, 3);
  assert.equal(row.total_tokens, 15);
  assert.equal(report.summary.total_tokens, 15);
});

test('CSV escapes formula-leading text as well as embedded quotes', () => {
  const report = aggregate([api(1, {
    agent_id: '=1+"quoted"', observed_model: '  +SUM(1,2)', query_source: '\t@bad',
  })], bindings, { taskPath });
  const csv = toCsv(report);
  assert.ok(csv.includes('"\'=1+""quoted"""'), csv);
  assert.ok(csv.includes('"\'  +SUM(1,2)"'), csv);
  assert.ok(csv.includes('"\'\t@bad"'), csv);
});

test('exports task and cross-task snapshots with consistent IDs and rejects traversal or linked output', t => {
  const { root, container } = fixture(t);
  bindTask(root, taskPath, 'session-1');
  writeEvent(root, api(1));
  const result = exportReport(root, taskPath, { now: at(10) });
  assert.equal(result.output, join(root, taskPath, 'metrics'));
  const json = JSON.parse(readFileSync(join(result.output, 'agents.json'), 'utf8'));
  assert.equal(json.report_id, result.report.report_id);
  assert.ok(readFileSync(join(result.output, 'agents.csv'), 'utf8').includes(json.report_id));
  assert.ok(readFileSync(join(result.output, 'summary.md'), 'utf8').includes(json.report_id));
  const all = exportReport(root, undefined, { all: true, now: at(10) });
  assert.equal(all.output, join(root, '.kordrun/agent-audit/reports'));
  assert.throws(() => exportReport(root, '../escape'), /repository-relative/);
  assert.throws(() => exportReport(root, taskPath, { all: true }), /not both/);
  put(root, 'docs/tasks/linked-output/task.json', { branch: 'feat/audit' });
  const outside = join(container, 'outside-report');
  mkdirSync(outside);
  symlinkSync(outside, join(root, 'docs/tasks/linked-output/metrics'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => exportReport(root, 'docs/tasks/linked-output'), /not links/);
  assert.deepEqual(readdirSync(outside), []);
});

test('identified request delivered under two source labels is counted once with uncertainty', () => {
  const report = aggregate([
    api(1, { agent_id: null, request_id: 'same-request', query_source: 'repl_main_thread' }),
    api(2, { agent_id: null, request_id: 'same-request', query_source: 'compact' }),
  ], bindings, { taskPath });
  assert.equal(report.summary.api_request_count, 1);
  assert.equal(report.summary.tokens.input_tokens, 10);
  assert.equal(report.summary.duplicate_requests_discarded, 1);
  assert.equal(report.summary.conflicting_request_duplicates, 1);
});

test('fractional request and result durations remain measurable without relaxing integer token counts', () => {
  const report = aggregate([
    api(1, { duration_ms: 12.5 }),
    hook('PostToolUse', 2, { result_status: 'completed', tool_use_id: 'tool-1', runtime_duration_ms: 20.25 }),
  ], bindings, { taskPath, now: at(10) });
  assert.equal(report.summary.api_duration_ms, 12.5);
  assert.equal(report.agents[0].reported_run_duration_ms, 20.25);
  const saved = aggregateSaved([{ taskPath, report }], { now: at(20) });
  assert.equal(saved.summary.api_duration_ms, 12.5);
  assert.equal(saved.agents[0].reported_run_duration_ms, 20.25);
});

test('saved snapshots choose the latest overlapping row and retain source provenance without duplicate totals', () => {
  const older = aggregate([api(1)], bindings, { taskPath, now: at(10) });
  const newer = aggregate([api(1), api(2)], bindings, { taskPath, now: at(20) });
  newer.agents[0].cost_usd = 99;
  newer.agents[0].raw_response = 'secret-marker';
  const otherPath = 'docs/tasks/other-audit';
  const otherBindings = [{ session_id: 'session-2', task_path: otherPath }];
  const other = aggregate([api(3, { session_id: 'session-2', input_tokens: 4 })], otherBindings, {
    taskPath: otherPath, now: at(15),
  });
  const saved = aggregateSaved([
    { taskPath, report: newer }, { taskPath, report: older }, { taskPath: otherPath, report: other },
  ], { now: at(30) });
  assert.equal(saved.agents.length, 2);
  assert.equal(saved.summary.api_request_count, 3);
  assert.equal(saved.summary.tokens.input_tokens, 24);
  assert.equal(saved.coverage.duplicate_rows_discarded, 1);
  assert.equal(saved.agents.find(row => row.task_path === taskPath).source_report_id, newer.report_id);
  assert.equal(saved.agents.find(row => row.task_path === taskPath).source_generated_at, at(20));
  assert.equal(saved.provenance.sources.length, 3);
  assert.ok(!JSON.stringify(saved).includes('secret-marker'));
  assert.ok(!Object.hasOwn(saved.agents[0], 'cost_usd'));
});

test('saved export works on another machine with task snapshots but no raw telemetry', t => {
  const { root } = fixture(t);
  const snapshot = aggregate([api(1)], bindings, { taskPath, now: at(10) });
  put(root, taskPath + '/metrics/agents.json', snapshot);
  const result = exportSaved(root, { now: at(20) });
  assert.equal(result.report.scope.mode, 'saved_snapshots');
  assert.equal(result.report.summary.api_request_count, 1);
  assert.equal(result.report.summary.total_tokens, 15);
  assert.equal(result.output, join(root, '.kordrun/agent-audit/reports'));
  assert.equal(JSON.parse(readFileSync(join(result.output, 'saved-agents.json'), 'utf8')).report_id,
    result.report.report_id);
  assert.deepEqual(readEvents(root), []);
  assert.deepEqual(readBindings(root), []);
});

test('saved reports reject mismatched task identity and symlinked snapshot directories', t => {
  const { root, container } = fixture(t);
  const snapshot = aggregate([api(1)], bindings, { taskPath, now: at(10) });
  assert.throws(() => aggregateSaved([{ taskPath: 'docs/tasks/other-audit', report: snapshot }]), /Invalid saved task/);
  const invalid = structuredClone(snapshot);
  invalid.agents[0].token_field_coverage.input_tokens = 2;
  assert.throws(() => aggregateSaved([{ taskPath, report: invalid }]), /token coverage/);
  const outside = join(container, 'outside-snapshot');
  mkdirSync(outside);
  put(outside, 'agents.json', snapshot);
  symlinkSync(outside, join(root, taskPath, 'metrics'), process.platform === 'win32' ? 'junction' : 'dir');
  assert.throws(() => exportSaved(root), /not links/);
});

function metricFiles(root) {
  return Object.fromEntries(['agents.json', 'agents.csv', 'summary.md'].map(name => [
    name, readFileSync(join(root, taskPath, 'metrics', name), 'utf8'),
  ]));
}

function copyMetrics(fromRoot, toRoot) {
  for (const [name, content] of Object.entries(metricFiles(fromRoot))) {
    put(toRoot, taskPath + '/metrics/' + name, content);
  }
}

function vmSnapshot(t) {
  const source = fixture(t);
  bindTask(source.root, taskPath, 'session-1');
  writeEvent(source.root, api(1));
  const result = exportReport(source.root, taskPath, { now: at(10) });
  return { ...source, report: result.report };
}

test('empty local capture preserves an existing VM snapshot byte-for-byte', t => {
  const vm = vmSnapshot(t);
  const local = fixture(t);
  copyMetrics(vm.root, local.root);
  const before = metricFiles(local.root);
  const result = exportReport(local.root, taskPath, { now: at(20) });
  assert.equal(result.preserved, true);
  assert.equal(result.report.report_id, vm.report.report_id);
  assert.deepEqual(metricFiles(local.root), before);
  assert.equal(result.report.summary.api_request_count, 1);
});

test('export on a new machine preserves earlier disjoint sessions and their provenance', t => {
  const vm = vmSnapshot(t);
  const local = fixture(t);
  copyMetrics(vm.root, local.root);
  bindTask(local.root, taskPath, 'session-2');
  writeEvent(local.root, api(15, { session_id: 'session-2', input_tokens: 7 }));
  const result = exportReport(local.root, taskPath, { now: at(20) });
  assert.deepEqual(result.report.agents.map(row => row.session_id).sort(), ['session-1', 'session-2']);
  assert.equal(result.report.summary.api_request_count, 2);
  assert.equal(result.report.summary.tokens.input_tokens, 17);
  const oldSource = result.report.provenance.sessions.find(entry => entry.session_id === 'session-1');
  assert.equal(oldSource.source_report_id, vm.report.report_id);
  assert.equal(oldSource.source_generated_at, at(10));
  assert.equal(oldSource.source_event_ids.length, 1);
  assert.equal(result.report.provenance.sessions.find(entry => entry.session_id === 'session-2').source_event_ids.length, 1);
});

test('refreshing the same complete local capture replaces its rows without double counting', t => {
  const { root } = fixture(t);
  bindTask(root, taskPath, 'session-1');
  writeEvent(root, api(1));
  exportReport(root, taskPath, { now: at(10) });
  const same = exportReport(root, taskPath, { now: at(20) });
  assert.equal(same.report.summary.api_request_count, 1);
  assert.equal(same.report.summary.tokens.input_tokens, 10);
  writeEvent(root, api(25, { input_tokens: 7 }));
  const grown = exportReport(root, taskPath, { now: at(30) });
  assert.equal(grown.report.summary.api_request_count, 2);
  assert.equal(grown.report.summary.tokens.input_tokens, 17);
  assert.equal(grown.report.agents.length, 1);
  assert.equal(grown.report.provenance.sessions[0].source_event_ids.length, 2);
});

test('loss of earlier local raw events blocks refresh and leaves existing snapshots intact', t => {
  const { root } = fixture(t);
  bindTask(root, taskPath, 'session-1');
  const first = writeEvent(root, api(1));
  writeEvent(root, api(2));
  exportReport(root, taskPath, { now: at(10) });
  const before = metricFiles(root);
  rmSync(join(root, '.kordrun/agent-audit/events', first.event_id + '.json'));
  assert.throws(() => exportReport(root, taskPath, { now: at(20) }));
  assert.deepEqual(metricFiles(root), before);
});

test('incompatible same-session capture on another machine cannot replace a saved snapshot', t => {
  const vm = vmSnapshot(t);
  const local = fixture(t);
  copyMetrics(vm.root, local.root);
  bindTask(local.root, taskPath, 'session-1');
  writeEvent(local.root, api(15, { request_id: 'unrelated-later-request', input_tokens: 500 }));
  const before = metricFiles(local.root);
  assert.throws(() => exportReport(local.root, taskPath, { now: at(20) }));
  assert.deepEqual(metricFiles(local.root), before);
});


test('[efficiency] only unidentified stopped rows without execution evidence become lifecycle observations', () => {
  const stopIds = ['stop-1', 'stop-2', 'stop-3', 'stop-4'];
  const events = [
    ...stopIds.map((agent_id, i) => hook('SubagentStop', i + 1, { agent_id })),
    hook('PostToolUseFailure', 5, { agent_id: 'failed-without-stop', result_status: 'failed' }),
    hook('SubagentStop', 6, { agent_id: 'identified-unmeasured', agent_type: 'dayflow-test-writer' }),
    hook('SubagentStop', 7, { agent_id: 'unknown-with-tokens' }),
    api(8, { agent_id: 'unknown-with-tokens' }),
    hook('SubagentStart', 9, { agent_id: 'unknown-started' }),
    hook('SubagentStop', 10, { agent_id: 'unknown-started' }),
    hook('PostToolUse', 11, { agent_id: 'completed-call', result_status: 'completed', tool_use_id: 'call-1' }),
  ];
  const report = aggregate(events, bindings, { taskPath });
  assert.equal(report.summary.agent_rows, 9, 'the compatibility count still includes every agent row');
  assert.equal(report.summary.unidentified_lifecycle_rows, 4);
  assert.equal(report.summary.api_request_count, 1);
  assert.equal(report.summary.total_tokens, 15);
  for (const row of report.agents) {
    assert.equal(row.scope, 'agent', 'derived display classification does not rewrite measured identity');
    assert.equal(row.observation_kind, stopIds.includes(row.agent_id) ? 'unidentified_lifecycle' : 'agent');
    assert.equal(observationKind(row), row.observation_kind);
    if (stopIds.includes(row.agent_id)) {
      assert.equal(row.total_tokens, null, 'absence of request capture is unavailable, not zero usage');
      assert.equal(row.active_duration_ms, null);
      assert.equal(row.api_request_count, 0);
    }
  }
  assert.equal(report.agents.find(row => row.agent_id === 'failed-without-stop').status, 'lifecycle_missing');
  assert.equal(report.agents.find(row => row.agent_id === 'unknown-started').active_duration_ms, 1000);
});

test('[efficiency] reports separate stop-only records and expose auxiliary request source labels', () => {
  const report = aggregate([
    hook('SubagentStop', 1, { agent_id: 'unidentified-stop' }),
    api(2, { agent_id: null, query_source: 'sdk' }),
    api(3, { agent_id: null, query_source: 'generate_session_title' }),
    api(4, { agent_id: null, query_source: 'prompt_suggestion' }),
  ], bindings, { taskPath });
  const markdown = toMarkdown(report);
  const heading = markdown.search(/^#+ .*unidentified.*lifecycle/im);
  assert.ok(heading >= 0, 'unidentified lifecycle records have their own section');
  assert.ok(!markdown.slice(0, heading).includes(taskPath + ' / agent |'), 'stop-only rows are not ordinary workers');
  assert.match(markdown.slice(heading), /unidentified-stop/);
  assert.match(markdown.slice(heading), /unavailable/);
  for (const source of ['sdk', 'generate_session_title', 'prompt_suggestion']) {
    assert.ok(markdown.slice(0, heading).includes(source), source + ' is visible in the request table');
  }
  assert.match(markdown, /\| Source \|/);
  const csv = toCsv(report).trimEnd().split('\n');
  assert.ok(csv[0].endsWith('"observation_kind"'));
  assert.ok(csv.find(line => line.includes('"unidentified-stop"')).endsWith('"unidentified_lifecycle"'));
  assert.equal(report.summary.api_request_count, 3);
  assert.equal(report.summary.total_tokens, 45);
});

test('[efficiency] old saved rows gain derived lifecycle labels without changing measurements or trusting stale labels', () => {
  const original = aggregate([
    hook('SubagentStop', 1, { agent_id: 'stop-only' }),
    api(2, { agent_id: 'measured-worker' }),
    hook('SubagentStop', 3, { agent_id: 'named-worker', agent_type: 'dayflow-implementer' }),
  ], bindings, { taskPath, now: at(10) });
  const legacy = structuredClone(original);
  for (const row of legacy.agents) delete row.observation_kind;
  delete legacy.summary.unidentified_lifecycle_rows;
  const oldText = JSON.stringify(legacy);
  const saved = aggregateSaved([{ taskPath, report: legacy }], { now: at(20) });
  assert.equal(JSON.stringify(legacy), oldText, 'reading a saved snapshot must not mutate it');
  assert.equal(saved.summary.unidentified_lifecycle_rows, 1);
  assert.equal(saved.summary.agent_rows, original.summary.agent_rows);
  assert.deepEqual(saved.summary.tokens, original.summary.tokens);
  assert.deepEqual(saved.summary.token_field_coverage, original.summary.token_field_coverage);
  assert.equal(saved.summary.api_request_count, original.summary.api_request_count);
  assert.equal(saved.summary.total_tokens, original.summary.total_tokens);
  assert.equal(saved.agents.find(row => row.agent_id === 'named-worker').observation_kind, 'agent');
  assert.equal(saved.agents.find(row => row.agent_id === 'stop-only').observation_kind, 'unidentified_lifecycle');
  for (const row of legacy.agents) row.observation_kind = 'unidentified_lifecycle';
  const stale = aggregateSaved([{ taskPath, report: legacy }], { now: at(30) });
  assert.equal(stale.summary.unidentified_lifecycle_rows, 1, 'derived classification is recomputed from evidence');
  assert.equal(stale.agents.find(row => row.agent_id === 'measured-worker').observation_kind, 'agent');
});

// ---------------------------------------------------------------------------------------------
// Store discovery and the Kordrun rename (clarification C2; task 2026-12-06 revision 3 section 1)
// ---------------------------------------------------------------------------------------------
test('[C2] the project store is the legacy .dayflow/agent-audit while it exists, otherwise .kordrun/agent-audit', t => {
  const { root } = fixture(t);
  assert.equal(LEGACY_PROJECT_STORE, '.dayflow/agent-audit');
  assert.equal(PROJECT_STORE, '.kordrun/agent-audit');
  assert.deepEqual(projectStoreDir(root), { dir: '.kordrun/agent-audit', label: 'canonical' });
  assert.equal(existsSync(join(root, '.kordrun')), false, 'discovery creates nothing');
  mkdirSync(join(root, '.dayflow/agent-audit'), { recursive: true });
  assert.deepEqual(projectStoreDir(root), { dir: '.dayflow/agent-audit', label: 'legacy' });
  bindTask(root, taskPath, 'legacy-session');
  writeEvent(root, api(1));
  assert.equal(readdirSync(join(root, '.dayflow/agent-audit/events')).length, 1);
  assert.equal(readdirSync(join(root, '.dayflow/agent-audit/bindings')).length, 1);
  assert.equal(existsSync(join(root, '.kordrun')), false, 'nothing is written to the canonical store while the legacy one exists');
  assert.equal(readEvents(root).length, 1);
  assert.equal(readBindings(root)[0].session_id, 'legacy-session');
});

test('[C2] both project stores present is ERR_KORDRUN_STORE_CONFLICT and nothing is read or written', t => {
  const { root } = fixture(t);
  mkdirSync(join(root, '.dayflow/agent-audit/events'), { recursive: true });
  mkdirSync(join(root, '.kordrun/agent-audit'), { recursive: true });
  const conflict = error => error.code === 'ERR_KORDRUN_STORE_CONFLICT' && /migrate explicitly/.test(error.message);
  assert.throws(() => projectStoreDir(root), conflict);
  assert.throws(() => writeEvent(root, api(1)), conflict);
  assert.throws(() => readEvents(root), conflict);
  assert.throws(() => readBindings(root), conflict);
  assert.throws(() => bindTask(root, taskPath, 'session-1'), conflict);
  assert.throws(() => exportReport(root, taskPath, { now: at(10) }), conflict);
  assert.deepEqual(readdirSync(join(root, '.dayflow/agent-audit/events')), []);
  assert.deepEqual(readdirSync(join(root, '.kordrun/agent-audit')), []);
  assert.equal(existsSync(join(root, taskPath, 'metrics')), false);
});

test('[C2] an explicit repository-relative storeDir is used by write, read, bind, export and the receiver', async t => {
  const { root } = fixture(t);
  const storeDir = 'custom/audit-store';
  bindTask(root, taskPath, 'session-1', { storeDir });
  writeEvent(root, api(1), { storeDir });
  assert.equal(readEvents(root, { storeDir }).length, 1);
  assert.equal(readBindings(root, { storeDir }).length, 1);
  assert.deepEqual(readEvents(root), [], 'the default store is untouched');
  const result = exportReport(root, undefined, { all: true, now: at(10), storeDir });
  assert.equal(result.output, join(root, 'custom/audit-store/reports'));
  assert.equal(result.report.summary.api_request_count, 1);
  const receiver = await startServer({ root, storeDir });
  t.after(() => receiver.close());
  const response = await fetch('http://127.0.0.1:' + receiver.port + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(otlp({ request_id: 'via-receiver' })),
  });
  assert.equal(response.status, 200);
  assert.equal(readEvents(root, { storeDir }).length, 2);
  for (const bad of ['../escape', '/absolute', 'a/../b', 'a\\b', 'C:/x', '', 'a//b', '.', 'a/.']) {
    assert.throws(() => writeEvent(root, api(2), { storeDir: bad }), /Invalid audit store directory/, JSON.stringify(bad));
  }
  assert.equal(existsSync(join(root, '.kordrun')), false);
});

test('[rename] the receiver reports the canonical service identity and both identities are recognised', async t => {
  const { root } = fixture(t);
  assert.equal(SERVICE, 'kordrun-agent-audit');
  assert.deepEqual([...SERVICE_IDENTITIES], ['kordrun-agent-audit', 'dayflow-agent-audit']);
  const receiver = await startServer({ root });
  t.after(() => receiver.close());
  const health = await (await fetch('http://127.0.0.1:' + receiver.port + '/health')).json();
  assert.equal(health.service, 'kordrun-agent-audit');
});

// userStoreDir: every case uses temporary homes and explicit platform/home; the real store is never consulted.
function userFixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'dayflow-audit-test-'));
  t.after(() => {
    const rel = relative(resolve(tmpdir()), resolve(dir));
    assert.ok(rel.startsWith('dayflow-audit-test-') && !rel.includes(sep) && !rel.includes('..'));
    rmSync(dir, { recursive: true, force: true });
  });
  const home = join(dir, 'home');
  mkdirSync(home);
  const platform = process.platform === 'win32' ? 'win32' : 'linux';
  const env = process.platform === 'win32' ? { LOCALAPPDATA: join(dir, 'local'), APPDATA: join(dir, 'roaming') }
    : { XDG_DATA_HOME: join(dir, 'data'), XDG_CONFIG_HOME: join(dir, 'config') };
  const base = process.platform === 'win32' ? env.LOCALAPPDATA : env.XDG_DATA_HOME;
  const legacy = process.platform === 'win32' ? join(base, 'Dayflow', 'agent-audit') : join(base, 'dayflow', 'agent-audit');
  const canonical = process.platform === 'win32' ? join(base, 'Kordrun', 'agent-audit') : join(base, 'kordrun', 'agent-audit');
  return { dir, home, platform, env, legacy, canonical, opts: { platform, home } };
}
const codeIs = code => error => error.code === code && Array.isArray(error.diagnostics);

test('[C2] userStoreDir: KORDRUN_AUDIT_HOME before DAYFLOW_AUDIT_HOME; equal values agree, different values conflict without values', t => {
  const f = userFixture(t);
  const a = join(f.dir, 'canary-store-a'), b = join(f.dir, 'canary-store-b');
  const guard = { ...f.env, DAYFLOW_REQUIRE_OVERRIDES: '1' };
  assert.equal(userStoreDir({ ...guard, KORDRUN_AUDIT_HOME: a }, f.opts), a);
  assert.equal(userStoreDir({ ...guard, DAYFLOW_AUDIT_HOME: b }, f.opts), b);
  assert.equal(userStoreDir({ ...guard, KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: a + sep }, f.opts), a);
  assert.equal(userStoreDir({ ...guard, KORDRUN_AUDIT_HOME: '', DAYFLOW_AUDIT_HOME: b }, f.opts), b, 'an empty value counts as unset');
  let caught;
  try { userStoreDir({ ...guard, KORDRUN_AUDIT_HOME: a, DAYFLOW_AUDIT_HOME: b }, f.opts); } catch (error) { caught = error; }
  assert.ok(codeIs('ERR_KORDRUN_MACHINE_INVALID')(caught));
  assert.equal(caught.diagnostics[0].code, 'machine.env-conflict');
  assert.match(caught.message, /KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME/);
  assert.ok(!JSON.stringify({ message: caught.message, diagnostics: caught.diagnostics }).includes('canary-store'), 'values never appear');
  assert.throws(() => userStoreDir({ ...guard, KORDRUN_AUDIT_HOME: 'relative-store' }, f.opts),
    error => codeIs('ERR_KORDRUN_MACHINE_INVALID')(error) && error.diagnostics[0].code === 'machine.not-absolute');
});

test('[C2] userStoreDir under either guard name ignores defaults and the default machine file; no store is null', t => {
  const f = userFixture(t);
  mkdirSync(f.legacy, { recursive: true });
  for (const name of ['KORDRUN_REQUIRE_OVERRIDES', 'DAYFLOW_REQUIRE_OVERRIDES']) {
    assert.equal(userStoreDir({ ...f.env, [name]: '1' }, f.opts), null, name);
  }
  const file = process.platform === 'win32' ? join(f.env.APPDATA, 'Kordrun', 'machine.json') : join(f.env.XDG_CONFIG_HOME, 'kordrun', 'machine.json');
  const fromFile = join(f.dir, 'from-file');
  put(dirname(file), 'machine.json', { schema_version: 1, audit_data_dir: fromFile });
  assert.equal(userStoreDir({ ...f.env, KORDRUN_REQUIRE_OVERRIDES: '1' }, f.opts), null, 'the default file location is ignored under the guard');
  assert.equal(userStoreDir({ ...f.env, KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_MACHINE_FILE: file }, f.opts), fromFile, 'an explicit machine file counts');
});

test('[C2] userStoreDir default tier: legacy only wins, both defaults conflict, otherwise the Kordrun default', t => {
  const f = userFixture(t);
  assert.equal(userStoreDir(f.env, f.opts), f.canonical, 'no store yet: the canonical default, created by nobody here');
  assert.equal(existsSync(f.canonical), false);
  mkdirSync(f.legacy, { recursive: true });
  assert.equal(userStoreDir(f.env, f.opts), f.legacy, 'only the legacy default exists');
  mkdirSync(f.canonical, { recursive: true });
  assert.throws(() => userStoreDir(f.env, f.opts), codeIs('ERR_KORDRUN_STORE_CONFLICT'));
  rmSync(f.legacy, { recursive: true });
  assert.equal(userStoreDir(f.env, f.opts), f.canonical);
});

test('[C2][M3] userStoreDir refuses a resolution that would split capture away from an existing legacy store', t => {
  const f = userFixture(t);
  mkdirSync(f.legacy, { recursive: true });
  const elsewhere = join(f.dir, 'canary-elsewhere');
  let caught;
  try { userStoreDir({ ...f.env, KORDRUN_AUDIT_HOME: elsewhere }, f.opts); } catch (error) { caught = error; }
  assert.ok(codeIs('ERR_KORDRUN_STORE_SPLIT')(caught));
  assert.match(caught.message, /env:KORDRUN_AUDIT_HOME/);
  assert.match(caught.message, /\(default\)/);
  assert.ok(!caught.message.includes('canary-elsewhere'));
  assert.equal(userStoreDir({ ...f.env, KORDRUN_AUDIT_HOME: f.legacy }, f.opts), f.legacy, 'pointing at the legacy store is not a split');
  const file = join(f.dir, 'machine.json');
  put(f.dir, 'machine.json', { schema_version: 1, audit_data_dir: elsewhere });
  assert.throws(() => userStoreDir({ ...f.env, KORDRUN_MACHINE_FILE: file }, f.opts),
    error => codeIs('ERR_KORDRUN_STORE_SPLIT')(error) && /machine-local-file/.test(error.message) && !error.message.includes('canary-elsewhere'));
  // A legacy DAYFLOW_AUDIT_HOME store that exists is the legacy resolution even under the guard.
  const legacyEnv = join(f.dir, 'legacy-env');
  mkdirSync(legacyEnv);
  assert.equal(userStoreDir({ ...f.env, DAYFLOW_REQUIRE_OVERRIDES: '1', DAYFLOW_AUDIT_HOME: legacyEnv }, f.opts), legacyEnv);
  assert.equal(userStoreDir({ ...f.env, KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_HOME: elsewhere }, f.opts), elsewhere,
    'under the guard without DAYFLOW_AUDIT_HOME there is no legacy resolution to split from');
});
