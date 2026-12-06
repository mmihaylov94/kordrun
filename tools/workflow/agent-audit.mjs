#!/usr/bin/env node
// Local, allowlisted Claude lifecycle and token telemetry. Never reads transcripts.
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, linkSync, unlinkSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join, relative, resolve, sep, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { STORE_CONFLICT, STORE_ERROR_CODES, resolveAuditDataDir } from './machine-local.mjs';

const ROOT = resolve(fileURLToPath(new URL('../..', import.meta.url)));
/** Project (checkout) stores, repository-relative. The legacy store stays in use while it exists (C2). */
export const LEGACY_PROJECT_STORE = '.dayflow/agent-audit';
export const PROJECT_STORE = '.kordrun/agent-audit';
export const SERVICE = 'kordrun-agent-audit';
/** Health identities accepted from a receiver: the canonical one and the legacy Dayflow one. */
export const SERVICE_IDENTITIES = Object.freeze([SERVICE, 'dayflow-agent-audit']);
const MAX_BODY = 1024 * 1024;
const EFFORTS = new Set(['low', 'medium', 'high', 'xhigh', 'max']);
const HOOKS = new Set(['SessionStart', 'SessionEnd', 'SubagentStart', 'SubagentStop', 'PostToolUse', 'PostToolUseFailure']);
const identifier = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(value) ? value : null;
const model = value => typeof value === 'string' && /^[A-Za-z0-9][A-Za-z0-9._:/@+\-]{0,255}$/.test(value) ? value : null;
const effort = value => EFFORTS.has(value) ? value : null;
const number = value => {
  if (typeof value !== 'number' && !(typeof value === 'string' && /^\d+(?:\.\d+)?$/.test(value))) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= Number.MAX_SAFE_INTEGER ? n : null;
};
const tokens = value => { const n = number(value); return Number.isSafeInteger(n) ? n : null; };
const iso = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T/.test(value)) return null;
  const time = Date.parse(value);
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
};
const digest = value => createHash('sha256').update(value).digest('hex');

function inside(root, target) {
  const part = relative(root, target);
  return part === '' || (!part.startsWith('..' + sep) && part !== '..' && !isAbsolute(part));
}

// Reject symlink/junction components for both reads and writes. Paths are fixed or validated first.
function directory(root, path, create = true) {
  const base = realpathSync(root);
  let current = base;
  for (const component of path.split('/')) {
    if (!component || component === '.' || component === '..') throw new Error('Invalid audit directory.');
    current = join(current, component);
    if (!existsSync(current)) {
      if (!create) return null;
      try { mkdirSync(current); } catch (error) { if (error.code !== 'EEXIST') throw error; }
    }
    const stat = lstatSync(current);
    if (stat.isSymbolicLink() || !stat.isDirectory() || !inside(base, realpathSync(current))) {
      throw new Error('Audit paths must remain inside this checkout without symlinks.');
    }
  }
  return current;
}

function readJson(path) {
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) throw new Error('Invalid audit metadata file.');
  return JSON.parse(readFileSync(path, 'utf8'));
}

function configured(root, role) {
  if (!role || !/^[A-Za-z0-9][A-Za-z0-9-]{0,127}$/.test(role)) return {};
  const folder = directory(root, '.claude/agents', false);
  if (!folder) return {};
  const path = join(folder, role + '.md');
  if (!existsSync(path)) return {};
  const stat = lstatSync(path);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 64 * 1024) return {};
  const frontmatter = readFileSync(path, 'utf8').match(/^---\r?\n([\s\S]*?)\r?\n---/);
  const field = name => frontmatter?.[1].match(new RegExp('^' + name + ': (.+)$', 'm'))?.[1].trim();
  return { configured_model: model(field('model')), configured_effort: effort(field('effort')) };
}

function baseEvent(kind, sessionId, timestamp) {
  return {
    kind, session_id: sessionId, timestamp,
    agent_id: null, agent_type: null, parent_agent_id: null, tool_use_id: null,
    configured_model: null, configured_effort: null, requested_model: null, requested_effort: null,
    observed_model: null, observed_effort: null, models_used: [],
    runtime_duration_ms: null, tool_count: null, result_status: null,
  };
}

export function normalizeHook(root, payload, nowISO = new Date().toISOString()) {
  if (!payload || !HOOKS.has(payload.hook_event_name) || !identifier(payload.session_id)) return null;
  const event = payload.hook_event_name;
  const timestamp = iso(nowISO);
  if (!timestamp) throw new Error('Invalid event receipt timestamp.');
  const result = { ...baseEvent('hook', payload.session_id, timestamp), event, timestamp_source: 'hook_received' };
  if (event === 'PostToolUse' || event === 'PostToolUseFailure') {
    if (!['Agent', 'Task'].includes(payload.tool_name)) return null;
    const input = payload.tool_input ?? {};
    const response = payload.tool_response ?? {};
    result.agent_id = identifier(response.agentId);
    result.agent_type = identifier(input.subagent_type);
    result.tool_use_id = identifier(payload.tool_use_id);
    result.requested_model = model(input.model);
    result.requested_effort = effort(input.effort);
    result.observed_model = model(response.resolvedModel);
    result.models_used = Array.isArray(response.modelsUsed) ? response.modelsUsed.map(model).filter(Boolean).slice(0, 100) : [];
    result.result_status = event === 'PostToolUseFailure' ? 'failed'
      : ['completed', 'async_launched'].includes(response.status) ? response.status : null;
    if (result.result_status === 'completed') {
      result.runtime_duration_ms = number(response.totalDurationMs);
      result.tool_count = tokens(response.totalToolUseCount);
    }
    // payload.effort is the caller's setting. response.usage/totalTokens is final-request-only.
  } else if (event === 'SubagentStart' || event === 'SubagentStop') {
    result.agent_id = identifier(payload.agent_id);
    result.agent_type = identifier(payload.agent_type);
    if (!result.agent_id) return null;
    if (event === 'SubagentStop') result.observed_effort = effort(payload.effort?.level);
  } else if (event === 'SessionStart') {
    result.observed_model = model(payload.model);
  }
  return { ...result, ...configured(root, result.agent_type) };
}

function attributes(list) {
  const result = Object.create(null);
  if (!Array.isArray(list)) return result;
  for (const item of list) {
    if (typeof item?.key !== 'string' || !item.value || typeof item.value !== 'object') continue;
    const v = item.value;
    result[item.key] = v.stringValue ?? v.intValue ?? v.doubleValue ?? v.boolValue;
  }
  return result;
}

function eventTime(attrs, record, fallback) {
  const direct = iso(attrs['event.timestamp']);
  if (direct) return [direct, 'event'];
  if (typeof record.timeUnixNano === 'string' && /^\d{1,20}$/.test(record.timeUnixNano)) {
    const millis = Number(BigInt(record.timeUnixNano) / 1000000n);
    if (Number.isSafeInteger(millis) && millis > 0 && millis < 8640000000000000) {
      return [new Date(millis).toISOString(), 'event'];
    }
  }
  return [fallback, 'received'];
}

export function normalizeOtlp(payload, nowISO = new Date().toISOString()) {
  const fallback = iso(nowISO);
  if (!fallback) throw new Error('Invalid event receipt timestamp.');
  const events = [];
  if (!Array.isArray(payload?.resourceLogs)) return events;
  for (const resource of payload.resourceLogs) {
    const common = attributes(resource.resource?.attributes);
    for (const scope of Array.isArray(resource.scopeLogs) ? resource.scopeLogs : []) {
      for (const record of Array.isArray(scope.logRecords) ? scope.logRecords : []) {
        const attrs = Object.assign(Object.create(null), common, attributes(record.attributes));
        if (attrs['event.name'] !== 'api_request' && record.body?.stringValue !== 'claude_code.api_request') continue;
        const session = identifier(attrs['session.id']);
        if (!session) continue;
        const [timestamp, timestampSource] = eventTime(attrs, record, fallback);
        events.push({
          ...baseEvent('api_request', session, timestamp), event: 'api_request', timestamp_source: timestampSource,
          agent_id: identifier(attrs.agent_id), parent_agent_id: identifier(attrs.parent_agent_id),
          observed_model: model(attrs.model), observed_effort: effort(attrs.effort),
          request_id: identifier(attrs.request_id), client_request_id: identifier(attrs.client_request_id),
          query_source: identifier(attrs.query_source),
          input_tokens: tokens(attrs.input_tokens), output_tokens: tokens(attrs.output_tokens),
          cache_read_tokens: tokens(attrs.cache_read_tokens), cache_creation_tokens: tokens(attrs.cache_creation_tokens),
          duration_ms: number(attrs.duration_ms),
        });
      }
    }
  }
  return events;
}

/** Validated v1 record with only allowlisted keys; shared by the checkout and user stores. */
export function sanitizeEvent(event) {
  if (!['hook', 'api_request'].includes(event?.kind) || !identifier(event.session_id) || !iso(event.timestamp)) {
    throw new Error('Invalid normalized audit event.');
  }
  // Serialize only the collector schema, even when called by another local helper.
  const allowed = ['kind', 'event', 'session_id', 'timestamp', 'timestamp_source', 'agent_id', 'agent_type',
    'parent_agent_id', 'tool_use_id', 'configured_model', 'configured_effort', 'requested_model',
    'requested_effort', 'observed_model', 'observed_effort', 'models_used', 'runtime_duration_ms',
    'tool_count', 'result_status', 'request_id', 'client_request_id', 'query_source', 'input_tokens',
    'output_tokens', 'cache_read_tokens', 'cache_creation_tokens', 'duration_ms'];
  const selected = Object.fromEntries(allowed.filter(key => Object.hasOwn(event, key)).map(key => [key, event[key]]));
  return { schema_version: 1, event_id: randomUUID(), recorded_at: new Date().toISOString(), ...selected };
}

const STORE_PART = /^[A-Za-z0-9._-]{1,128}$/;
const coded = (code, message) => Object.assign(new Error(message), { code });

// Exists without following a final link; a linked store is refused later by directory().
function present(root, path) {
  try { lstatSync(join(root, ...path.split('/'))); return true; } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'ENOTDIR') return false;
    throw error;
  }
}

/**
 * The project store of a checkout: the legacy .dayflow/agent-audit while it exists, otherwise
 * .kordrun/agent-audit (created on demand). Both present throws ERR_KORDRUN_STORE_CONFLICT. Reads no
 * configuration; the hook and the runtime share this one rule.
 */
export function projectStoreDir(root) {
  const legacy = present(root, LEGACY_PROJECT_STORE), canonical = present(root, PROJECT_STORE);
  if (legacy && canonical) {
    throw coded(STORE_CONFLICT, 'Two project audit stores exist (' + LEGACY_PROJECT_STORE + ' and ' + PROJECT_STORE +
      '); migrate explicitly in roadmap step 9. Nothing was read or written.');
  }
  return legacy ? { dir: LEGACY_PROJECT_STORE, label: 'legacy' } : { dir: PROJECT_STORE, label: 'canonical' };
}

// A repository-relative store directory: plain components only, no traversal, separators or drive letters.
function storeOf(root, storeDir) {
  if (storeDir === undefined || storeDir === null) return projectStoreDir(root).dir;
  if (typeof storeDir !== 'string' || storeDir.length > 512 ||
      !storeDir.split('/').every(part => STORE_PART.test(part) && part !== '.' && part !== '..' && !/[. ]$/.test(part))) {
    throw new Error('Invalid audit store directory.');
  }
  return storeDir;
}

export function writeEvent(root, event, { storeDir } = {}) {
  const saved = sanitizeEvent(event);
  const folder = directory(root, storeOf(root, storeDir) + '/events');
  const temporary = join(folder, saved.event_id + '.tmp');
  writeFileSync(temporary, JSON.stringify(saved) + '\n', { flag: 'wx', mode: 0o600 });
  renameSync(temporary, join(folder, saved.event_id + '.json'));
  return saved;
}

function records(root, category, storeDir) {
  const folder = directory(root, storeOf(root, storeDir) + '/' + category, false);
  if (!folder) return [];
  return readdirSync(folder).filter(name => name.endsWith('.json')).map(name => readJson(join(folder, name)));
}
export function readEvents(root, { storeDir } = {}) { return records(root, 'events', storeDir); }
export function readBindings(root, { storeDir } = {}) { return records(root, 'bindings', storeDir); }

// A task binding names one lowercase task directory directly under the tasks root (default docs/tasks).
const safeRoot = value => typeof value === 'string' && value.length > 0 && value.length <= 1024 && !/[\\:\0-\x1f]/.test(value) &&
  value.split('/').every(part => part && part !== '.' && part !== '..' && !/[. ]$/.test(part));
export function bindTask(root, taskPath, sessionId, { tasksRoot, storeDir } = {}) {
  const base = tasksRoot ?? 'docs/tasks';
  const store = storeOf(root, storeDir);
  if (!safeRoot(base)) throw new Error('Unsafe tasks root.');
  if (!identifier(sessionId)) throw new Error('Provide the actual Claude session ID.');
  const normalized = typeof taskPath === 'string' ? taskPath.replaceAll('\\', '/') : '';
  if (!normalized.startsWith(base + '/') || !/^[a-z0-9][a-z0-9-]*$/.test(normalized.slice(base.length + 1))) {
    throw new Error('Use ' + base + '/<task-id> inside this checkout.');
  }
  const taskDir = directory(root, normalized, false);
  if (!taskDir) throw new Error('Task record does not exist.');
  const task = readJson(join(taskDir, 'task.json'));
  const branch = execFileSync('git', ['branch', '--show-current'], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  if (!branch || task.branch !== branch) throw new Error('Task branch does not match the current checkout.');
  const folder = directory(root, store + '/bindings');
  const destination = join(folder, digest(sessionId) + '.json');
  const binding = { schema_version: 1, session_id: sessionId, task_path: normalized, branch, bound_at: new Date().toISOString() };
  const temporary = join(folder, randomUUID() + '.tmp');
  writeFileSync(temporary, JSON.stringify(binding) + '\n', { flag: 'wx', mode: 0o600 });
  try {
    // A hard link publishes a fully written file without replacing an existing binding.
    linkSync(temporary, destination);
    return binding;
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    const previous = readJson(destination);
    if (previous.session_id !== sessionId || previous.task_path !== normalized || previous.branch !== branch) {
      throw new Error('This session is already bound to another task. Start a fresh conversation.');
    }
    return previous;
  } finally {
    unlinkSync(temporary);
  }
}

export function telemetryEnv(port) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error('Invalid receiver port.');
  return {
    CLAUDE_CODE_ENABLE_TELEMETRY: '1',
    OTEL_LOGS_EXPORTER: 'otlp', OTEL_METRICS_EXPORTER: 'none', OTEL_TRACES_EXPORTER: 'none',
    OTEL_EXPORTER_OTLP_LOGS_PROTOCOL: 'http/json',
    OTEL_EXPORTER_OTLP_LOGS_ENDPOINT: 'http://127.0.0.1:' + port + '/v1/logs',
    OTEL_EXPORTER_OTLP_LOGS_COMPRESSION: 'none',
    OTEL_METRICS_INCLUDE_SESSION_ID: 'true', OTEL_METRICS_INCLUDE_ACCOUNT_UUID: 'false',
    OTEL_LOGS_EXPORT_INTERVAL: '1000',
    OTEL_LOG_USER_PROMPTS: '0', OTEL_LOG_ASSISTANT_RESPONSES: '0', OTEL_LOG_TOOL_DETAILS: '0',
    OTEL_LOG_RAW_API_BODIES: '0',
  };
}

// With `sink`, sanitized storage is the caller's job and `root`/`storeDir` are unused. `health()` adds fields
// to /health. Optional `control({ method, url, headers })` answers /control/* requests with { status, body } or
// null (404). Without `storeDir` the checkout's project store (projectStoreDir) is used.
export async function startServer({ root, storeDir, port = 0, sink, health, control }) {
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw new Error('Invalid receiver port.');
  for (const [name, value] of Object.entries({ sink, health, control })) {
    if (value !== undefined && typeof value !== 'function') throw new Error('Invalid receiver option: ' + name);
  }
  const dir = sink ? null : storeOf(root, storeDir);
  if (!sink) directory(root, dir + '/events');
  const store = sink ?? (event => { writeEvent(root, event, { storeDir: dir }); });
  const server = createServer((request, response) => {
    const reply = (status, data) => {
      if (!response.writableEnded) {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(data));
      }
    };
    if (request.headers.origin) { request.resume(); reply(403, { error: 'Browser requests are not accepted.' }); return; }
    if (request.method === 'GET' && request.url === '/health') {
      let extra = {};
      try { extra = health ? health() ?? {} : {}; } catch { reply(500, { error: 'Health is unavailable.' }); return; }
      reply(200, { service: SERVICE, schema_version: 1, ...extra });
      return;
    }
    if (control && request.url?.startsWith('/control/')) {
      request.resume();
      Promise.resolve()
        .then(() => control({ method: request.method, url: request.url, headers: request.headers }))
        .then(result => result ? reply(result.status ?? 200, result.body ?? {}) : reply(404, { error: 'Unknown endpoint.' }),
          () => reply(500, { error: 'Control request failed.' }));
      return;
    }
    if (request.method !== 'POST' || request.url !== '/v1/logs') { request.resume(); reply(404, { error: 'Unknown endpoint.' }); return; }
    if (!/^application\/json(?:;|$)/i.test(request.headers['content-type'] ?? '') ||
        !['', 'identity'].includes(request.headers['content-encoding'] ?? '')) {
      request.resume(); reply(415, { error: 'Use uncompressed OTLP JSON.' }); return;
    }
    const chunks = [];
    let size = 0;
    request.on('data', chunk => {
      size += chunk.length;
      if (size > MAX_BODY) { chunks.length = 0; reply(413, { error: 'Telemetry batch too large.' }); }
      else if (!response.writableEnded) chunks.push(chunk);
    });
    request.on('end', async () => {
      if (response.writableEnded) return;
      let events;
      try { events = normalizeOtlp(JSON.parse(Buffer.concat(chunks).toString('utf8'))); }
      catch { reply(400, { error: 'Invalid OTLP JSON.' }); return; }
      try {
        for (const event of events) await store(event);
        reply(200, {});
      } catch { reply(500, { error: 'Could not save audit metadata.' }); }
    });
    request.on('error', () => reply(400, { error: 'Incomplete telemetry request.' }));
  });
  server.requestTimeout = 10000;
  server.headersTimeout = 10000;
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', accept);
  });
  return {
    server, port: server.address().port,
    close: () => new Promise((accept, reject) => {
      server.close(error => error ? reject(error) : accept());
      server.closeIdleConnections();
    }),
  };
}

// User store location through machine-local.mjs: KORDRUN_AUDIT_HOME, then DAYFLOW_AUDIT_HOME (equal values
// warn, different values are machine.env-conflict), then the machine-local file, then the default (the legacy
// Dayflow location while only it exists; both defaults present is ERR_KORDRUN_STORE_CONFLICT). The split guard
// refuses a resolution that differs from an existing legacy store (ERR_KORDRUN_STORE_SPLIT). Under the test
// guard (KORDRUN_REQUIRE_OVERRIDES or DAYFLOW_REQUIRE_OVERRIDES = 1) only the environment and an explicitly
// located machine file count; otherwise null. Errors carry .code and .diagnostics and never include values.
export function userStoreDir(env = process.env, { platform, home, machineFile } = {}) {
  return resolveAuditDataDir({ env, platform, home, machineFile }).dir;
}

// Loaded only when a user store directory exists, so the legacy path never imports the new module.
async function openUserStore() {
  const dir = userStoreDir();
  if (!dir || !existsSync(dir)) return null;
  const api = await import('./audit-store.mjs');
  const store = api.openStore(dir, { create: false });
  return store ? { store, api } : null;
}

const storeFailure = error => STORE_ERROR_CODES.includes(error?.code);

// Returns true only after the event is stored in the user store; the caller writes legacy otherwise.
async function writeUserStore(event) {
  const opened = await openUserStore();
  if (!opened || !opened.store.projectFor(ROOT)) return false;
  opened.store.registerSession({ sessionId: event.session_id, worktreeRoot: ROOT, source: 'hook' });
  opened.store.writeEvent(event);
  return true;
}

async function stdinJson() {
  const chunks = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > MAX_BODY) throw new Error('Hook payload exceeds the audit limit.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function main(argv = process.argv.slice(2)) {
  const [command, ...rest] = argv;
  if (command === 'hook') {
    try {
      const event = normalizeHook(ROOT, await stdinJson());
      if (event) {
        // Exactly one destination: the user store for a registered repository, otherwise (or on any
        // failure before that write completes) the legacy checkout store, as before.
        // Store conflicts, a split store and invalid machine-local input propagate: nothing is written.
        let written = false;
        try { written = await writeUserStore(event); } catch (error) { if (storeFailure(error)) throw error; written = false; }
        if (!written) writeEvent(ROOT, event);
      }
    } catch { process.stderr.write('Kordrun audit: metadata was not captured; inspect audit coverage.\n'); }
    return; // Observational hooks never change permissions or block the task.
  }
  if (command === 'bind') {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { session: { type: 'string' } } });
    if (positionals.length !== 1) throw new Error('Usage: bind docs/tasks/<id> --session <actual-id>');
    // The user store is optional for binding; an unusable store keeps the legacy-only behaviour.
    let opened = null, registered = false, previous = null;
    try {
      opened = await openUserStore();
      registered = Boolean(opened?.store.projectFor(ROOT));
      if (registered) previous = opened.store.sessionRecord(values.session);
    } catch (error) {
      if (storeFailure(error)) {
        process.stderr.write('Kordrun audit: ' + error.message + '\nNothing was bound.\n');
        throw error;
      }
      process.stderr.write('Kordrun audit: user audit store unavailable; binding in this checkout only.\n');
    }
    if (previous && opened.api.pathKey(previous.worktree_root) !== opened.api.pathKey(ROOT)) {
      process.stderr.write('Kordrun audit: this session is registered to a different worktree; nothing was bound.\n');
      throw new Error('Session is registered to a different worktree.');
    }
    const binding = bindTask(ROOT, positionals[0], values.session);
    // Covers a missed hook; the session root is this checkout, never derived from the branch.
    if (registered) {
      try { opened.store.registerSession({ sessionId: values.session, worktreeRoot: ROOT, source: 'bind' }); }
      catch (error) {
        if (error.code === 'SESSION_CONFLICT') {
          process.stderr.write('Kordrun audit: the binding was saved, but another worktree registered this session meanwhile; its user-store events are excluded from export.\n');
          throw error;
        }
        // The binding is persisted; a later hook or a rerun of bind registers the session.
        process.stderr.write('Kordrun audit: binding saved, but the session was not registered in the user audit store; rerun bind to retry.\n');
      }
    }
    console.log(JSON.stringify(binding));
    return;
  }
  if (command === 'serve' || command === 'env') {
    const { values, positionals } = parseArgs({ args: rest, allowPositionals: true, options: { port: { type: 'string' } } });
    if (positionals.length) throw new Error('Unexpected arguments.');
    const port = values.port === undefined ? 4319 : Number(values.port);
    if (command === 'env') { console.log(JSON.stringify(telemetryEnv(port), null, 2)); return; }
    const receiver = await startServer({ root: ROOT, port });
    console.log('Local token receiver: http://127.0.0.1:' + receiver.port + '/v1/logs');
    console.log('Keep this terminal open. Load the matching env command output before launching Claude or VS Code.');
    const stop = async () => { await receiver.close(); process.exitCode = 0; };
    process.once('SIGINT', stop);
    process.once('SIGTERM', stop);
    return;
  }
  if (command === 'run') {
    if (rest[0] !== '--' || rest.length < 2) throw new Error('Usage: run -- <native-executable> [arguments...]');
    const receiver = await startServer({ root: ROOT });
    let child;
    const forward = signal => { if (child && !child.killed) child.kill(signal); };
    const interrupt = () => forward('SIGINT');
    const terminate = () => forward('SIGTERM');
    process.on('SIGINT', interrupt);
    process.on('SIGTERM', terminate);
    try {
      const outcome = await new Promise((accept, reject) => {
        child = spawn(rest[1], rest.slice(2), {
          cwd: ROOT, env: { ...process.env, ...telemetryEnv(receiver.port) }, stdio: 'inherit',
          shell: false, windowsHide: true,
        });
        child.once('error', reject);
        child.once('exit', (code, signal) => accept({ code, signal }));
      });
      // Exporters are asynchronous; this bounded drain reduces, but cannot prove absence of, dropped events.
      await new Promise(accept => setTimeout(accept, 1500));
      process.exitCode = outcome.code ?? (outcome.signal ? 130 : 1);
    } finally {
      process.off('SIGINT', interrupt);
      process.off('SIGTERM', terminate);
      await receiver.close();
    }
    return;
  }
  console.log('Kordrun agent audit:');
  console.log('  bind docs/tasks/<id> --session <actual-Claude-session-id>');
  console.log('  serve [--port 4319]       keep open for extension sessions');
  console.log('  env [--port 4319]         JSON environment for a fresh Claude/VS Code process');
  console.log('  run -- <executable> ...   local receiver plus native child, no shell');
  if (command && !['help', '--help'].includes(command)) throw new Error('Unknown audit command.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch(() => {
    console.error('Kordrun audit command failed. Check arguments, local paths, port and native executable; no payload was printed.');
    process.exitCode = 1;
  });
}
