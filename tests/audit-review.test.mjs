// Client acceptance without a checkout, production credentials or network services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer, globalAgent } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { main } from '../tools/cli/main.mjs';
import { reviewer } from '../tools/cli/audit-review.mjs';
import { localStatus } from '../tools/cli/monitor-local.mjs';
import { assertUsage, expectedActivity } from './claude-usage-fixture.mjs';

const project = 'example';
const credential = 'kordrun-ar1.' + 'a'.repeat(16) + '.' + 'b'.repeat(43);
const config = { kind: 'kordrun-review-credential', schema_version: 1, project, credential };
const serverReply = { project, source: 'server', as_of: '2026-01-03T00:00:00Z', unsynced_work: 'unknown', scope: 'audit:read' };

test('monitor reads only matching local queue metadata, with unknown for missing observations', t => {
  const { dir, env } = fixture(t);
  env.KORDRUN_AUDIT_SYNC_HOME = dir;
  const repo = 'example/tools';
  const task = { task_id: 'monitor-demo', audit_id: '4d0fd261-fef2-4990-9131-f60060a3c78c' };
  const read = overrides => localStatus({ project, repo, task, env, ...overrides });
  assert.equal(read(), null);
  const base = join(dir, 'projects', project), tree = join(base, 'tree');
  const sync = join(base, 'sync', task.task_id);
  function write(path, fields) {
    mkdirSync(join(path, '..'), { recursive: true });
    writeFileSync(path, JSON.stringify({ schema_version: 1, ...fields }));
  }
  write(join(dir, 'layout.json'), { kind: 'kordrun-audit-sync-store', machine_id: 'fixture' });
  write(join(base, 'project.json'), { project, repository_slug: repo });
  write(join(tree, 'kordrun-audit-tree.json'), { project, kind: 'kordrun-audit-tree' });
  write(join(base, 'index', task.task_id + '.json'), { task_path: 'docs/tasks/' + task.task_id, audit_id: task.audit_id });
  write(join(tree, 'docs', 'tasks', task.task_id, 'large.md'), { data: 'a'.repeat(2 ** 21) });
  write(join(sync, 'outbox', '000001.json'), {});
  const rev = '000000000001-0123456789ab-0123456789abcdef-01234567';
  write(join(sync, 'journal', rev + '.json'), {});
  assert.equal(read().last_category, null);
  assert.equal(read().pending_revisions, null);
  writeFileSync(join(sync, 'acks.jsonl'), '');
  write(join(sync, 'state.json'), { last_category: 'rejected', rejected: { batch_seq: 1 }, last_error: 'hidden' });
  const status = read();
  assert.equal(status.last_category, 'rejected');
  assert.equal(status.rejected, true);
  assert.equal(status.blocked, 1);
  assert.equal(status.pending_revisions, 1);
  assert.equal(status.outbox_batches, 1);
  assert.ok(Date.parse(status.observed_at));
  assert.doesNotMatch(JSON.stringify(status), /hidden|large\.md|fixture/);
  writeFileSync(join(sync, 'acks.jsonl'), JSON.stringify({ t: 'doc', path: 'example.md', rev }));
  assert.equal(read().pending_revisions, 0);
  assert.equal(read({ task: { ...task, audit_id: 'another' } }), null);
  assert.equal(read({ task: { ...task, task_id: '../monitor-demo' } }), null);
  assert.equal(read({ repo: 'other/tools' }), null);
  write(join(base, 'project.json'), { project: 'another', repository_slug: repo });
  assert.equal(read(), null);
});

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-read-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  const file = join(dir, 'audit-central.json');
  const env = { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: file };
  const configure = (url, extra = {}) => writeFileSync(file, JSON.stringify({
    schema_version: 1, service_url: url, credential_dir: dir, ...extra,
  }));
  mkdirSync(join(dir, 'review'));
  const save = value => writeFileSync(join(dir, 'review', project + '.json'), JSON.stringify(value), { mode: 0o600 });
  save(config);
  const call = reviewer({ project, env });
  return { dir, configure, env, save, call };
}

async function start(t, server) {
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  t.after(() => { server.closeAllConnections(); server.close(); });
  return '127.0.0.1:' + server.address().port;
}

test('no local upload key fallback, no caller-selected project, endpoint, path traversal or ambiguous PR parameters', async t => {
  const { call, configure, save } = fixture(t);
  assert.equal((await call('doctor')).error, 'review-unconfigured');
  assert.equal(reviewer({ project: '../example' }), null);
  assert.equal(reviewer({ project, client: '../user' }), null);
  const id = 'a'.repeat(8) + '-0000-0000-0000-' + 'b'.repeat(12);
  for (const [op, args] of [['admin', {}], ['doctor', { project }], ['doctor', { url: 'https://other.invalid' }],
    ['document', { id, path: '../key' }], ['document', { id, path: 'evidence/check.md', after: 12 }],
    ['find', { pr: 1 }], ['find', { head: 'a'.repeat(40) }], ['records', { id, limit: 41 }]]) {
    assert.equal((await call(op, args)).error, 'invalid-arguments');
  }
  configure('http://127.example.com');
  assert.equal((await call('doctor')).error, 'insecure-service-url');
  save({ ...config, kind: 'kordrun-audit-credential' });
  assert.equal((await call('doctor')).error, 'invalid-review-key');
  save({ ...config, project: 'another' });
  assert.equal((await call('doctor')).error, 'invalid-review-key');
});

test('repeated review reads do not accumulate connect listeners on a pooled socket', async t => {
  const { configure, call } = fixture(t);
  const server = createServer((req, res) => res.end(JSON.stringify(serverReply)));
  server.keepAliveTimeout = 30000;
  const host = await start(t, server);
  configure('http://' + host);
  const key = globalAgent.getName({ host: '127.0.0.1', port: server.address().port });
  assert.equal((await call('doctor')).ok, true);
  const socket = globalAgent.freeSockets[key]?.[0];
  assert.ok(socket);
  const initial = socket.listenerCount('connect');
  for (let i = 0; i < 3; i++) assert.equal((await call('doctor')).ok, true);
  assert.ok(globalAgent.freeSockets[key]?.[0] === socket);
  assert.equal(socket.listenerCount('connect'), initial);
});

test('server-only GET, labeled offline snapshots, no stale result on outage, redirects or untrusted errors', async t => {
  const { configure, call, env } = fixture(t);
  let mode = 200;
  const server = createServer((req, res) => {
    assert.equal(req.method, 'GET');
    assert.equal(req.headers.authorization, 'Bearer ' + credential);
    assert.ok(req.url.startsWith('/v1/projects/example/review/doctor'));
    res.writeHead(mode, { location: 'http://127.0.0.1:1/' });
    res.end(JSON.stringify(mode === 200 ? serverReply : { error: credential }));
  });
  const host = await start(t, server);
  configure('http://' + host);
  assert.equal((await call('doctor')).source, 'server');
  let output;
  const rc = await main(['audit', 'doctor', '--project', project, '--snapshot'], { env, out: value => { output = value; } });
  assert.equal(rc, 0);
  assert.equal(JSON.parse(output).source, 'offline-snapshot');
  assert.equal(JSON.parse(output).freshness, 'unknown');
  for (mode of [302, 401, 503]) {
    const result = await call('doctor');
    assert.equal(result.error, 'http-' + mode);
    assert.ok(!JSON.stringify(result).includes(credential));
  }
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  const offline = await call('doctor');
  assert.equal(offline.source, 'unavailable');
  assert.equal(offline.freshness, 'unknown');
  assert.ok(!JSON.stringify(offline).includes(host));
});

test('HTTPS requires a trusted certificate and supports an explicit private CA', async t => {
  const { dir, configure, call } = fixture(t);
  const cert = join(dir, 'cert.pem'), key = join(dir, 'key.pem');
  const create = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1', '-out', cert, '-keyout', key],
    { env: { ...process.env, MSYS2_ARG_CONV_EXCL: '*' }, stdio: 'ignore' });
  if (create.error?.code === 'ENOENT') return t.skip('openssl is unavailable');
  assert.equal(create.status, 0);
  const server = httpsServer({ cert: readFileSync(cert), key: readFileSync(key) }, (_, res) => res.end(JSON.stringify(serverReply)));
  const url = 'https://' + await start(t, server);
  configure(url);
  assert.equal((await call('doctor')).error, 'tls-failed');
  configure(url, { ca_file: cert });
  assert.equal((await call('doctor')).ok, true);
});

test('CLI and existing MCP activity tool preserve task-wide groups on a one-event page', async t => {
  const { configure, env } = fixture(t);
  const id = 'aaaaaaaa-abcd-4123-a567-000000000001';
  const reply = { ...serverReply, task: { audit_id: id }, ...expectedActivity(), items: [{ sequence: 1 }], next_after: 1 };
  for (const key of Object.keys(reply.requests)) reply.requests[key] = Number(reply.requests[key]);
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    assert.equal(url.pathname, '/v1/projects/example/review/activity');
    assert.equal(url.searchParams.get('id'), id);
    assert.equal(url.searchParams.get('limit'), '1');
    res.end(JSON.stringify(reply));
  });
  configure('http://' + await start(t, server));
  let cli, mcp;
  assert.equal(await main(['audit', 'activity', '--project', project, '--id', id, '--limit', '1'],
    { env, out: text => { cli = JSON.parse(text); } }), 0);
  assertUsage(cli, 'api');
  const params = { _meta: { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'fixture', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} },
    name: 'get_agent_activity', arguments: { id, limit: 1 } };
  const input = Readable.from([JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params }) + '\n']);
  const output = new Writable({ write(chunk, _, done) { mcp = JSON.parse(chunk.toString()); done(); } });
  assert.equal(await main(['mcp', 'serve', '--project', project], { env, input, output }), 0);
  assert.deepEqual(JSON.parse(mcp.result.content[0].text), cli);
});

test('isolated MCP sessions expose read tools and sanitized errors even without any service access', async () => {
  const _meta = { 'io.modelcontextprotocol/protocolVersion': '2026-07-28',
    'io.modelcontextprotocol/clientInfo': { name: 'fixture', version: '1' }, 'io.modelcontextprotocol/clientCapabilities': {} };
  const frames = [
    { method: 'server/discover', params: { _meta } },
    { method: 'tools/list', params: { _meta } },
    { method: 'tools/call', params: { _meta, name: 'check_access' } },
    { method: 'tools/call', params: { _meta, name: 'check_access', arguments: { project: 'elsewhere' } } },
    { method: 'tools/call', params: { _meta, name: 'upload' } },
    { method: 'tools/list', params: { _meta: { ..._meta, 'io.modelcontextprotocol/protocolVersion': '2099-01-01' } } },
  ].map((msg, id) => JSON.stringify({ jsonrpc: '2.0', id, ...msg }));
  const input = Readable.from([frames.join('\n') + '\nbroken\n', 'x'.repeat(66000) + '\n']);
  const messages = [];
  const output = new Writable({ write(chunk, _, done) { messages.push(JSON.parse(chunk.toString())); done(); } });
  assert.equal(await main(['mcp', 'serve', '--project', project], { env: { KORDRUN_REQUIRE_OVERRIDES: '1' }, input, output }), 0);
  assert.ok(messages[0].result.supportedVersions.includes('2026-07-28'));
  assert.ok(messages[1].result.tools.some(t => t.name === 'find_task'));
  assert.equal(JSON.parse(messages[2].result.content[0].text).error, 'review-unconfigured');
  assert.equal(JSON.parse(messages[3].result.content[0].text).error, 'invalid-arguments');
  assert.deepEqual(messages.slice(4).map(msg => msg.error.code), [-32602, -32022, -32700, -32600]);
});
