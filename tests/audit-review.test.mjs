// Client acceptance without a checkout, production credentials or network services.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { createServer as httpsServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable, Writable } from 'node:stream';
import { main } from '../tools/cli/main.mjs';
import { reviewer } from '../tools/cli/audit-review.mjs';

const project = 'example';
const credential = 'kordrun-ar1.' + 'a'.repeat(16) + '.' + 'b'.repeat(43);
const config = { kind: 'kordrun-review-credential', schema_version: 1, project, credential };
const serverReply = { project, source: 'server', as_of: '2026-01-03T00:00:00Z', unsynced_work: 'unknown', scope: 'audit:read' };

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
