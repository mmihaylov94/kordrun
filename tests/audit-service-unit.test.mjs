// Dependency-free modules of the private audit service (plan revision 005 section 7.2): pg configuration and the PG* scrub, error
// mapping, credential tokens, validation, document kinds and the shared path rules. Service modules are loaded by a computed
// path inside each test, so a missing module fails only its own tests. No PostgreSQL, no pg, no network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { isIP } from 'node:net';
import * as hash from '../tools/workflow/audit-hash.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const load = async name => {
  const path = join(root, 'service', 'lib', name);
  assert.ok(existsSync(path), 'service/lib/' + name + ' exists');
  return import(pathToFileURL(path).href);
};

const DB = { host: 'db.example.test', port: 5432, name: 'kordrun_dev', sslmode: 'verify-full', app_user: 'app', app_password_file: '/x/app.pw',
  migrator_user: 'mig', migrator_password_file: '/x/mig.pw' };
const readPassword = file => (file.endsWith('app.pw') ? 'app-secret' : 'mig-secret');

// ---------------------------------------------------------------------------------------------------------------------
// pg-config

test('buildPgConfig sets every environment-fallback key explicitly and never a connection string', async () => {
  const config = await load('pg-config.mjs');
  const built = config.buildPgConfig(DB, 'app', { readPassword });
  assert.equal(built.connectionString, undefined);
  assert.equal('connectionString' in built, false);
  for (const key of config.PG_CONFIG_KEYS) assert.ok(key in built, 'PG_CONFIG_KEYS lists ' + key + ' but it is not set');
  assert.deepEqual(Object.keys(built).filter(key => !config.PG_CONFIG_KEYS.includes(key)), [], 'a set key is missing from PG_CONFIG_KEYS');
  // Every key named in the fallback table is set (replication is explicit undefined on purpose: pg only reads PGREPLICATION when it is falsy).
  for (const key of Object.keys(config.PG_ENV_FALLBACKS)) {
    if (key === 'passfile') continue;
    assert.ok(key in built, 'the fallback key ' + key + ' is not set explicitly');
  }
  for (const key of ['host', 'port', 'database', 'user', 'password', 'application_name', 'client_encoding', 'options', 'connectionTimeoutMillis']) assert.ok(built[key], key + ' is set to a non-empty value');
  assert.equal(built.host, DB.host);
  assert.equal(built.database, DB.name);
  assert.equal(built.user, 'app');
  assert.equal(built.password, 'app-secret');
});

test('buildPgConfig picks the role user and password file, and the password is always a non-empty string so pgpass is never consulted', async () => {
  const { buildPgConfig } = await load('pg-config.mjs');
  const files = [];
  const read = file => { files.push(file); return readPassword(file); };
  const migrator = buildPgConfig(DB, 'migrator', { readPassword: read });
  assert.equal(migrator.user, 'mig');
  assert.equal(migrator.password, 'mig-secret');
  assert.deepEqual(files, ['/x/mig.pw']);
  for (const bad of ['', null, undefined, 5]) {
    assert.throws(() => buildPgConfig(DB, 'app', { readPassword: () => bad }), error => error.code === 'password-file-invalid' && !String(error.message).includes('/x/app.pw'));
  }
  assert.throws(() => buildPgConfig(DB, 'app', {}), error => /settings/.test(error.code));
  assert.throws(() => buildPgConfig(DB, 'superuser', { readPassword }), error => /settings/.test(error.code));
});

test('buildPgConfig maps sslmode: verify-full verifies (with the CA when set), require does not verify, disable is plain', async () => {
  const { buildPgConfig } = await load('pg-config.mjs');
  const ca = Buffer.from('CA-BYTES');
  const full = buildPgConfig({ ...DB, ca_file: '/x/ca.pem' }, 'app', { readPassword, readFile: path => { assert.equal(path, '/x/ca.pem'); return ca; } });
  assert.equal(full.ssl.rejectUnauthorized, true);
  assert.equal(full.ssl.ca, ca);
  assert.equal(buildPgConfig(DB, 'app', { readPassword }).ssl.rejectUnauthorized, true, 'the default sslmode is verify-full');
  assert.equal(buildPgConfig(DB, 'app', { readPassword }).ssl.ca, undefined);
  const require = buildPgConfig({ ...DB, sslmode: 'require' }, 'app', { readPassword });
  assert.equal(require.ssl.rejectUnauthorized, false);
  assert.equal(buildPgConfig({ ...DB, sslmode: 'disable' }, 'app', { readPassword }).ssl, false);
  assert.throws(() => buildPgConfig({ ...DB, sslmode: 'prefer' }, 'app', { readPassword }), error => error.code === 'settings-invalid');
  assert.throws(() => buildPgConfig({ ...DB, ca_file: '/x/missing.pem' }, 'app', { readPassword, readFile: () => { throw new Error('ENOENT /x/missing.pem'); } }),
    error => error.code === 'ca-file-invalid' && !String(error.message).includes('/x/missing.pem'));
});

test('ssl.servername is set only for host names, never for IP addresses', async () => {
  const { buildPgConfig } = await load('pg-config.mjs');
  assert.equal(buildPgConfig(DB, 'app', { readPassword }).ssl.servername, DB.host);
  for (const host of ['127.0.0.1', '10.1.2.3', '::1', '2001:db8::1']) {
    assert.notEqual(isIP(host), 0);
    assert.equal(buildPgConfig({ ...DB, host }, 'app', { readPassword }).ssl.servername, undefined, host);
  }
});

test('buildPgConfig refuses missing or invalid settings with labels only', async () => {
  const { buildPgConfig } = await load('pg-config.mjs');
  for (const field of ['host', 'name', 'app_user', 'app_password_file']) {
    assert.throws(() => buildPgConfig({ ...DB, [field]: '' }, 'app', { readPassword }), error => error.code === 'settings-missing' && !error.message.includes('db.example.test') && !error.message.includes('kordrun_dev'), field);
    assert.throws(() => buildPgConfig({ ...DB, [field]: undefined }, 'app', { readPassword }), error => error.code === 'settings-missing', field);
  }
  for (const port of [0, 70000, 1.5, '5432']) assert.throws(() => buildPgConfig({ ...DB, port }, 'app', { readPassword }), error => error.code === 'settings-invalid', String(port));
  assert.throws(() => buildPgConfig(null, 'app', { readPassword }), error => error.code === 'settings-missing');
});

test('the PG* scrub removes every key beginning with PG, in any case, plus NODE_PG_FORCE_NATIVE, and nothing else', async () => {
  const { scrubPgEnv, PG_ENV_PATTERN } = await load('pg-config.mjs');
  const env = { PGHOST: 'a', PGPORT: '1', PGUSER: 'u', PGPASSWORD: 'p', PGDATABASE: 'd', PGSSLMODE: 'disable', PGOPTIONS: 'o', PGPASSFILE: '/f', PGAPPNAME: 'n',
    PGCONNECT_TIMEOUT: '1', PGCLIENTENCODING: 'x', PGBIN: '/bin', pghost: 'lower', PgPort: 'mixed', NODE_PG_FORCE_NATIVE: '1', PATH: '/usr/bin', HOME: '/h', KORDRUN_X: '1', MYPGVAR: 'keep' };
  const removed = scrubPgEnv(env);
  assert.deepEqual(Object.keys(env).sort(), ['HOME', 'KORDRUN_X', 'MYPGVAR', 'PATH']);
  assert.ok(removed.includes('PGPASSWORD') && removed.includes('pghost') && removed.includes('NODE_PG_FORCE_NATIVE'));
  assert.ok(removed.every(name => typeof name === 'string') && !removed.includes('PATH'));
  assert.ok(PG_ENV_PATTERN.test('PGSSLROOTCERT') && PG_ENV_PATTERN.test('pgservice') && !PG_ENV_PATTERN.test('XPG'));
  assert.deepEqual(scrubPgEnv({}), []);
});

test('the unencrypted-remote helper flags sslmode disable only for non-loopback hosts', async () => {
  const { unencryptedRemote, isLoopbackHost } = await load('pg-config.mjs');
  assert.equal(unencryptedRemote({ ...DB, sslmode: 'disable' }), true);
  for (const host of ['127.0.0.1', 'localhost', '::1']) assert.equal(unencryptedRemote({ host, sslmode: 'disable' }), false, host);
  assert.equal(unencryptedRemote({ ...DB, sslmode: 'require' }), false);
  assert.equal(unencryptedRemote({ ...DB }), false);
  assert.equal(isLoopbackHost('db.example.test'), false);
  assert.equal(isLoopbackHost(undefined), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// the shared path rules and hashes (audit-hash.mjs)

const PATH_VECTORS = [
  ['prompts/001.md', true], ['task.json', true], ['records/000001.json', true], ['a/b/c/d.txt', true], ['agents/001-planner-result.md', true],
  ['dir.with.dots/file', true], ['über/ß.md', true], ['x'.repeat(1024), true],
  ['', false], ['/abs', false], ['a//b', false], ['a/', false], ['./a', false], ['a/./b', false], ['../a', false], ['a/../b', false], ['a/..', false],
  ['a\\b', false], ['C:/x', false], ['a:b', false], ['a\0b', false], ['dir./file', false], ['dir /file', false], ['file.', false], ['file ', false],
  ['con', false], ['CON.txt', false], ['a/nul', false], ['a/Aux.md', false], ['prn', false], ['com1', false], ['LPT9.log', false], ['x'.repeat(1025), false],
  [null, false], [undefined, false], [5, false],
];

test('pathOK accepts and refuses the vector table', () => {
  for (const [value, expected] of PATH_VECTORS) assert.equal(hash.pathOK(value), expected, JSON.stringify(typeof value === 'string' ? value.slice(0, 40) : value));
});

test('the service validator uses the same pathOK function object as audit-hash.mjs and agrees on every vector', async () => {
  const validate = await load('validate.mjs');
  assert.ok(typeof validate.pathOK === 'function', 'service/lib/validate.mjs exports pathOK');
  assert.strictEqual(validate.pathOK, hash.pathOK, 'the same function object');
  for (const [value, expected] of PATH_VECTORS) assert.equal(validate.pathOK(value), expected);
});

test('isTransientAuditFile names the lock, takeover and temporary files the sync never uploads', () => {
  for (const name of ['task.lock', 'a/b.lock', 'x.lock.break', 'x.takeover', 'y.tmp', 'records/000001.json.tmp', 'f.json.tmp-1234-abc9']) assert.equal(hash.isTransientAuditFile(name), true, name);
  for (const name of ['task.json', 'records/000001.json', 'prompts/001.md', 'lock.md', 'a.tmpl', 'notes/tmp.txt', 'locks']) assert.equal(hash.isTransientAuditFile(name), false, name);
  assert.equal(hash.isTransientAuditFile(null), false);
});

test('sha256Raw, sha256Utf8Lf and isUtf8 follow the recorder evidence algorithm', () => {
  assert.equal(hash.sha256Raw(''), 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
  assert.equal(hash.sha256Raw(Buffer.from('a\r\nb')), hash.sha256Raw('a\r\nb'));
  assert.equal(hash.sha256Utf8Lf(Buffer.from('a\r\nb\r\n')), hash.sha256Raw('a\nb\n'));
  assert.equal(hash.sha256Utf8Lf('a\nb\n'), hash.sha256Raw('a\nb\n'));
  assert.notEqual(hash.sha256Raw('a\r\nb'), hash.sha256Utf8Lf('a\r\nb'));
  assert.equal(hash.sha256Utf8Lf(Buffer.from([0xff, 0xfe, 0xfd])), null);
  assert.equal(hash.isUtf8(Buffer.from('héllo')), true);
  assert.equal(hash.isUtf8(Buffer.from([0xc3, 0x28])), false);
  assert.equal(hash.isUtf8(Buffer.from([0xef, 0xbb, 0xbf, 0x41])), true, 'a BOM is allowed');
  assert.equal(hash.sha256Utf8Lf(Buffer.from([0xef, 0xbb, 0xbf, 0x41])), hash.sha256Raw('\ufeffA'), 'the BOM is kept');
});

// ---------------------------------------------------------------------------------------------------------------------
// errors: mapDbError keeps only {code, sqlstate, constraint}

test('mapDbError maps SQLSTATE and network conditions to the documented codes', async () => {
  const { mapDbError, dbErrorStatus } = await load('errors.mjs');
  const code = error => mapDbError(error).code;
  assert.equal(code({ code: '28P01' }), 'db-auth-failed');
  assert.equal(code({ code: '28000' }), 'db-auth-failed');
  for (const errno of ['ECONNREFUSED', 'ETIMEDOUT', 'ENOTFOUND', 'EHOSTUNREACH', 'ECONNRESET']) assert.equal(code({ code: errno }), 'db-unavailable', errno);
  assert.equal(code({ message: 'Connection terminated due to connection timeout' }), 'db-unavailable');
  for (const errno of ['DEPTH_ZERO_SELF_SIGNED_CERT', 'CERT_HAS_EXPIRED', 'ERR_TLS_CERT_ALTNAME_INVALID', 'UNABLE_TO_VERIFY_LEAF_SIGNATURE']) assert.equal(code({ code: errno }), 'db-tls-failed', errno);
  assert.equal(code({ code: '42501' }), 'db-permission-denied');
  assert.equal(code({ code: 'P0001' }), 'db-append-only');
  assert.deepEqual(mapDbError({ code: '23505', constraint: 'tasks_slug_key' }), { code: 'db-error', sqlstate: '23505', constraint: 'tasks_slug_key' });
  assert.deepEqual(mapDbError({ code: '42P01' }), { code: 'db-error', sqlstate: '42P01', constraint: null });
  assert.deepEqual(mapDbError(new Error('anything')), { code: 'db-error', sqlstate: null, constraint: null });
  for (const odd of [null, undefined, 'text', 5, {}]) assert.equal(mapDbError(odd).code, 'db-error');
  assert.equal(dbErrorStatus({ code: 'db-unavailable' }), 503);
  for (const mapped of ['db-auth-failed', 'db-error', 'db-permission-denied', 'db-tls-failed', 'db-append-only']) assert.equal(dbErrorStatus({ code: mapped }), 500, mapped);
});

test('mapDbError output holds only code, sqlstate and constraint: no message, detail, hint, where, query, parameter or address text', async () => {
  const { mapDbError } = await load('errors.mjs');
  const leak = 'LEAK-10.9.8.7-secret_table-p4ssw0rd';
  const error = Object.assign(new Error('connect ECONNREFUSED ' + leak), { code: '23505', detail: 'Key (x)=(' + leak + ')', hint: leak, where: leak, query: 'SELECT ' + leak,
    parameters: [leak], address: '10.9.8.7', port: 5432, host: leak, schema: leak, table: leak, constraint: 'tasks_slug_key', stack: leak });
  const mapped = mapDbError(error);
  assert.deepEqual(Object.keys(mapped).sort(), ['code', 'constraint', 'sqlstate']);
  assert.ok(!JSON.stringify(mapped).includes(leak));
  const network = mapDbError(Object.assign(new Error('connect ECONNREFUSED ' + leak), { code: 'ECONNREFUSED', address: '10.9.8.7', port: 5432 }));
  assert.deepEqual(network, { code: 'db-unavailable', sqlstate: null, constraint: null });
  // A hostile constraint value is dropped instead of being echoed.
  assert.equal(mapDbError({ code: '23505', constraint: 'bad name; DROP' }).constraint, null);
  assert.equal(mapDbError({ code: '23505', constraint: 'x'.repeat(64) }).constraint, null);
});

test('HttpError and CommandError carry their status or exit code and code', async () => {
  const { HttpError, CommandError } = await load('errors.mjs');
  const http = new HttpError(409, 'audit-id-conflict', 'conflict', { a: 1 });
  assert.deepEqual([http.status, http.code, http.details], [409, 'audit-id-conflict', { a: 1 }]);
  assert.ok(http instanceof Error);
  const command = new CommandError(3, 'schema-drift', 'drift');
  assert.deepEqual([command.exitCode, command.code], [3, 'schema-drift']);
});

// ---------------------------------------------------------------------------------------------------------------------
// token

test('generateToken produces kordrun-ak1.<16 hex>.<43 base64url> and a matching sha256 of the secret', async () => {
  const { generateToken, parseToken, hashSecret, TOKEN_PATTERN } = await load('token.mjs');
  const seen = new Set();
  for (let index = 0; index < 20; index += 1) {
    const { token, keyId, secretSha256 } = generateToken();
    assert.match(token, TOKEN_PATTERN);
    assert.match(token, /^kordrun-ak1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
    const parsed = parseToken(token);
    assert.equal(parsed.keyId, keyId);
    assert.equal(hashSecret(parsed.secret), secretSha256);
    assert.match(secretSha256, /^[0-9a-f]{64}$/);
    assert.ok(!token.includes(secretSha256));
    seen.add(token);
  }
  assert.equal(seen.size, 20, 'tokens are random');
});

test('parseToken and parseAuthorization accept only well-formed values', async () => {
  const { generateToken, parseToken, parseAuthorization } = await load('token.mjs');
  const { token } = generateToken();
  assert.ok(parseToken(token));
  for (const bad of [null, undefined, '', 'Bearer ' + token, token + 'x', token.slice(0, -1), token.replace('ak1', 'ak2'), token.toUpperCase(), token.replace(/\.[0-9a-f]{16}\./, '.zzzzzzzzzzzzzzzz.'), 5, {}]) {
    assert.equal(parseToken(bad), null, String(bad).slice(0, 30));
  }
  assert.deepEqual(parseAuthorization('Bearer ' + token), parseToken(token));
  assert.deepEqual(parseAuthorization('  Bearer ' + token + '  '), parseToken(token));
  for (const bad of [null, undefined, '', token, 'bearer ' + token, 'Basic ' + token, 'Bearer', 'Bearer ' + token + ' extra', 'Bearer  ' + token, 'Bearer bad']) assert.equal(parseAuthorization(bad), null, String(bad).slice(0, 30));
});

test('compareSecret accepts only the matching secret and rejects missing or malformed stored hashes', async () => {
  const { generateToken, parseToken, compareSecret, hashSecret } = await load('token.mjs');
  const { token, secretSha256 } = generateToken();
  const { secret } = parseToken(token);
  assert.equal(compareSecret(secret, secretSha256), true);
  assert.equal(compareSecret(secret + 'x', secretSha256), false);
  assert.equal(compareSecret(secret, hashSecret('other')), false);
  for (const stored of [null, undefined, '', 'zz', secretSha256.slice(1), secretSha256.toUpperCase(), 5]) assert.equal(compareSecret(secret, stored), false, String(stored));
  assert.equal(compareSecret('', undefined), false);
});

test('credentialFileContent is one JSON line of the documented credential file', async () => {
  const { credentialFileContent, generateToken, CREDENTIAL_KIND } = await load('token.mjs');
  const { token } = generateToken();
  const text = credentialFileContent('demo', token);
  assert.ok(text.endsWith('\n') && text.indexOf('\n') === text.length - 1, 'one line');
  assert.deepEqual(JSON.parse(text), { schema_version: 1, kind: 'kordrun-audit-credential', project: 'demo', credential: token });
  assert.equal(CREDENTIAL_KIND, 'kordrun-audit-credential');
});

// ---------------------------------------------------------------------------------------------------------------------
// validate.mjs: document kinds, registration, batches

test('documentKind classifies task-relative paths and links follow-up files to their follow-up', async () => {
  const { documentKind } = await load('validate.mjs');
  const cases = [
    ['prompts/001.md', 'prompt', null], ['clarifications/001.md', 'clarification', null], ['plan/README.md', 'plan', null], ['decisions/001-x.md', 'decision', null],
    ['agents/001-planner-prompt.md', 'agent-prompt', null], ['agents/001-planner-result.md', 'agent-result', null], ['agents/execution.md', 'view', null],
    ['reviews/001.md', 'review', null], ['critiques/001.md', 'review', null], ['evidence/001-verify.json', 'verification', null], ['config/001-resolution.json', 'config-provenance', null],
    ['outcomes/001.md', 'outcome', null], ['records/000001.json', 'record', null], ['status.md', 'view', null], ['task.json', 'other', null], ['notes/x.md', 'other', null],
    ['follow-ups/F001/prompts/001.md', 'prompt', 'F001'], ['follow-ups/F012/agents/001-x-result.md', 'agent-result', 'F012'], ['follow-ups/F001/records/000001.json', 'record', 'F001'],
    ['follow-ups/F1/prompts/001.md', 'other', null], ['follow-ups/F001', 'other', null],
  ];
  for (const [path, kind, followUp] of cases) assert.deepEqual(documentKind(path), { kind, followUp }, path);
});

const UUID_A = '11111111-1111-4111-8111-111111111111', UUID_M = '22222222-2222-4222-8222-222222222222';
const TASK = { audit_id: UUID_A, slug: 'demo-task', workflow: 'feature', branch: 'feature/demo', tasks_root: 'docs/tasks', created_at: '2026-01-02T03:04:05Z' };
const doc = (path, text, extra = {}) => {
  const content = Buffer.from(text, 'utf8');
  return { path, content_base64: content.toString('base64'), size: content.length, sha256: hash.sha256Raw(content), sha256_utf8_lf: hash.sha256Utf8Lf(content), captured_at: '2026-01-02T03:04:06Z', ...extra };
};
const record = (sequence, event = { type: 'route' }, evidence = null) => doc('records/' + String(sequence).padStart(6, '0') + '.json',
  JSON.stringify({ schema_version: 1, sequence, recorded_at: '2026-01-02T03:04:05Z', event, evidence }));
const batch = (extra = {}) => ({ schema_version: 1, idempotency_key: 'a'.repeat(64), machine_id: UUID_M, client: { runtime: 'kordrun-bootstrap-v1', version: '0.3.0' },
  task: TASK, documents: [doc('prompts/001.md', 'hello\n'), record(2), record(1)], requests: [], ...extra });
const refusal = async (body, status, code) => {
  const { validateBatch } = await load('validate.mjs');
  assert.throws(() => validateBatch(body), error => error.status === status && error.code === code, code + ' ' + status);
};

test('validateBatch accepts a well-formed batch, decodes content and orders records by sequence', async () => {
  const { validateBatch } = await load('validate.mjs');
  const valid = validateBatch(batch({ requests: [{ source_key: 'b'.repeat(64), input_tokens: 5, observed_model: 'm' }] }));
  assert.equal(valid.idempotencyKey, 'a'.repeat(64));
  assert.deepEqual(valid.records.map(item => item.record.sequence), [1, 2]);
  assert.equal(valid.documents.find(item => item.path === 'prompts/001.md').content.toString('utf8'), 'hello\n');
  assert.equal(valid.documents[0].kind, 'prompt');
  assert.equal(valid.requests[0].input_tokens, 5);
  assert.equal(valid.requests[0].output_tokens, null, 'absent token fields stay null');
  assert.equal(valid.task.slug, 'demo-task');
  const withSequence = validateBatch(batch({ batch_seq: 3, batch_uuid: '33333333-3333-4333-8333-333333333333' }));
  assert.equal(withSequence.batchSeq, 3);
});

test('validateBatch refuses bad shapes with 400 invalid-batch and bad hashes with 422 hash-mismatch, all or nothing', async () => {
  await refusal(null, 400, 'invalid-batch');
  await refusal(batch({ schema_version: 2 }), 400, 'invalid-batch');
  await refusal(batch({ idempotency_key: 'zz' }), 400, 'invalid-batch');
  await refusal(batch({ machine_id: 'not-a-uuid' }), 400, 'invalid-batch');
  await refusal(batch({ surprise: 1 }), 400, 'invalid-batch');
  await refusal(batch({ documents: 'x' }), 400, 'invalid-batch');
  await refusal(batch({ task: { ...TASK, workflow: 'other' } }), 400, 'invalid-batch');
  await refusal(batch({ task: { ...TASK, audit_id: 'x' } }), 400, 'invalid-batch');
  await refusal(batch({ task: { ...TASK, slug: 'Bad Slug' } }), 400, 'invalid-batch');
  await refusal(batch({ batch_seq: 0 }), 400, 'invalid-batch');
  await refusal(batch({ documents: [doc('prompts/001.md', 'x'), doc('prompts/001.md', 'y')] }), 400, 'invalid-batch');
  await refusal(batch({ requests: [{ source_key: 'b'.repeat(64) }, { source_key: 'b'.repeat(64) }] }), 400, 'invalid-batch');
  await refusal(batch({ requests: [{ source_key: 'b'.repeat(64), input_tokens: -1 }] }), 400, 'invalid-batch');
  await refusal(batch({ requests: [{ source_key: 'b'.repeat(64), unknown_field: 1 }] }), 400, 'invalid-batch');
  await refusal(batch({ documents: [doc('prompts/001.md', 'x', { sha256: '0'.repeat(64) })] }), 422, 'hash-mismatch');
  await refusal(batch({ documents: [doc('prompts/001.md', 'x', { sha256_utf8_lf: '0'.repeat(64) })] }), 422, 'hash-mismatch');
  await refusal(batch({ documents: [doc('prompts/001.md', 'x', { size: 99 })] }), 422, 'hash-mismatch');
  await refusal(batch({ documents: [doc('prompts/001.md', 'x', { content_base64: 'not base64!' })] }), 400, 'invalid-batch');
});

test('validateBatch refuses unsafe, transient and malformed document paths', async () => {
  for (const path of ['../x', 'a/../x', '/abs', 'a\\b', 'C:/x', 'con', 'a/NUL.md', 'dir./f', '', 'a//b', 'task.lock', 'records/x.lock.break', 'a/b.tmp', 'f.takeover']) {
    await refusal(batch({ documents: [doc(path, 'x')] }), 400, 'invalid-batch');
  }
});

test('validateBatch checks records: file name, schema_version, sequence, evidence shape, and records only in the task records folder', async () => {
  const { documentKind } = await load('validate.mjs');
  assert.equal(documentKind('records/000001.json').kind, 'record');
  const recordDoc = (path, value) => doc(path, typeof value === 'string' ? value : JSON.stringify(value));
  const good = { schema_version: 1, sequence: 1, recorded_at: '2026-01-02T03:04:05Z', event: { type: 'route' }, evidence: null };
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, sequence: 2 })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, schema_version: 2 })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', '{not json')] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, extra: 1 })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, event: {} })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, recorded_at: 'yesterday' })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, evidence: { path: 'prompts/001.md', sha256: 'a'.repeat(64) } })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/000001.json', { ...good, evidence: { path: '../x', algorithm: 'sha256-utf8-lf-v1', sha256: 'a'.repeat(64) } })] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('records/1.json', good)] }), 422, 'invalid-record');
  await refusal(batch({ documents: [recordDoc('follow-ups/F001/records/000001.json', good)] }), 422, 'invalid-record');
  const { validateBatch } = await load('validate.mjs');
  const withEvidence = validateBatch(batch({ documents: [recordDoc('records/000001.json', { ...good, evidence: { path: 'prompts/001.md', algorithm: 'sha256-utf8-lf-v1', sha256: 'a'.repeat(64) } })] }));
  assert.deepEqual(withEvidence.records[0].record.evidence, { path: 'prompts/001.md', algorithm: 'sha256-utf8-lf-v1', sha256: 'a'.repeat(64) });
});

test('validateBatch enforces the size and count limits with 413 too-large', async () => {
  const { LIMITS } = await load('validate.mjs');
  assert.deepEqual([LIMITS.documentBytes, LIMITS.documents, LIMITS.requests], [2 * 1024 * 1024, 500, 5000]);
  await refusal(batch({ documents: [doc('big.bin', 'x'.repeat(2 * 1024 * 1024 + 1))] }), 413, 'too-large');
  const exact = doc('exact.bin', 'x'.repeat(2 * 1024 * 1024));
  const { validateBatch } = await load('validate.mjs');
  assert.equal(validateBatch(batch({ documents: [exact] })).documents[0].size, 2 * 1024 * 1024);
  await refusal(batch({ requests: Array.from({ length: 5001 }, (_, index) => ({ source_key: index.toString(16).padStart(64, '0') })) }), 413, 'too-large');
});

test('validateRegistration accepts the startup body and refuses bad identities', async () => {
  const { validateRegistration } = await load('validate.mjs');
  const ok = validateRegistration({ ...TASK, machine_id: UUID_M });
  assert.equal(ok.machineId, UUID_M);
  assert.equal(ok.task.audit_id, UUID_A);
  for (const body of [null, [], { ...TASK, audit_id: 'x' }, { ...TASK, slug: '' }, { ...TASK, workflow: 'x' }, { ...TASK, machine_id: 'x' }, { ...TASK, extra: 1 }]) {
    assert.throws(() => validateRegistration(body), error => error.code === 'invalid-request' && [400, 422].includes(error.status), JSON.stringify(body)?.slice(0, 40));
  }
});

test('recordsPage parses after and limit within bounds', async () => {
  const { recordsPage, LIMITS } = await load('validate.mjs');
  assert.deepEqual(recordsPage(new URLSearchParams('')), { after: 0, limit: LIMITS.recordsPage });
  assert.deepEqual(recordsPage(new URLSearchParams('after=5&limit=10')), { after: 5, limit: 10 });
  for (const query of ['limit=0', 'limit=1001', 'after=-1', 'after=x', 'limit=1.5']) assert.throws(() => recordsPage(new URLSearchParams(query)), error => error.status === 400, query);
});

// ---------------------------------------------------------------------------------------------------------------------
// config.mjs: settings come only from the central file and flags

test('loadSettings reads the central file only, applies defaults and lets flags win', async () => {
  const { loadSettings, validateSchemaName } = await load('config.mjs');
  const { mkdtempSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-service-config-'));
  try {
    const file = join(dir, 'audit-central.json');
    writeFileSync(file, JSON.stringify({ schema_version: 1, database: { host: 'h.example', name: 'kordrun_dev', schema: 'from_file', app_user: 'a', migrator_user: 'm',
      app_password_file: join(dir, 'a'), migrator_password_file: join(dir, 'm') }, service: { listen_port: 4400 } }));
    const env = { KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: file };
    const fromFile = loadSettings({ env });
    assert.equal(fromFile.database.schema, 'from_file');
    assert.equal(fromFile.database.port, 5432);
    assert.equal(fromFile.database.sslmode, 'verify-full');
    assert.equal(fromFile.service.listen_host, '127.0.0.1');
    assert.equal(fromFile.service.listen_port, 4400);
    const flagged = loadSettings({ env, flags: { schema: 'from_flag', listenPort: 4500, listenHost: '127.0.0.2' } });
    assert.equal(flagged.database.schema, 'from_flag');
    assert.equal(flagged.service.listen_port, 4500);
    assert.equal(flagged.service.listen_host, '127.0.0.2');
    assert.throws(() => loadSettings({ env, flags: { schema: 'Bad-Name' } }), error => error.exitCode === 3 && error.code === 'schema-invalid');
    assert.throws(() => validateSchemaName('x'.repeat(64)), error => error.exitCode === 3);
    // A machine.json next to the central file is never consulted.
    writeFileSync(join(dir, 'machine.json'), JSON.stringify({ schema_version: 2, audit_central: { database: { host: 'machine-json-host' } } }));
    assert.equal(loadSettings({ env: { ...env, KORDRUN_MACHINE_FILE: join(dir, 'machine.json') } }).database.host, 'h.example');
    writeFileSync(file, '{ "schema_version": 1, "bogus": 1 }');
    assert.throws(() => loadSettings({ env }), error => error.exitCode === 3 && error.code === 'audit-central-invalid' && !error.message.includes(dir));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('passwordReader returns the secret and reports a missing or invalid file with a label only', async () => {
  const { passwordReader } = await load('config.mjs');
  const { mkdtempSync, writeFileSync, rmSync, chmodSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-service-pw-'));
  try {
    const good = join(dir, 'pw');
    writeFileSync(good, 'sekrit\n');
    if (process.platform !== 'win32') chmodSync(good, 0o600);
    assert.equal(passwordReader()(good), 'sekrit');
    assert.throws(() => passwordReader()(join(dir, 'missing')), error => error.code === 'password-file-invalid' && !error.message.includes(dir));
    if (process.platform !== 'win32') {
      chmodSync(good, 0o644);
      assert.throws(() => passwordReader()(good), error => error.code === 'password-file-invalid' && !error.message.includes('sekrit'));
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

// ---------------------------------------------------------------------------------------------------------------------
// credentials: the --out file written after the commit (review minor 7)

async function credentialWorld() {
  const fs = await import('node:fs');
  const os = await import('node:os');
  const credentials = await load('credentials.mjs');
  const migrate = await load('migrate.mjs');
  const bundled = migrate.loadMigrations().map(({ version, name, checksum }) => ({ version, name, checksum, applied_at: null }));
  const revocations = [];
  const client = {
    async query(sql, params = []) {
      if (/^(BEGIN|COMMIT|ROLLBACK)/.test(sql)) return { rows: [] };
      if (sql.includes('to_regclass')) return { rows: [{ present: true }] };
      if (sql.includes('FROM') && sql.includes('schema_migrations')) return { rows: bundled };
      if (sql.startsWith('INSERT INTO') && sql.includes('.projects')) return { rows: [] };
      if (sql.startsWith('SELECT id, repository_slug')) return { rows: [{ id: 7, repository_slug: null }] };
      if (sql.includes('api_credential_revocations')) { revocations.push(params); return { rows: [] }; }
      if (sql.startsWith('INSERT INTO') && sql.includes('.api_credentials')) return { rows: [{ created_at: '2026-12-10T00:00:00Z' }] };
      throw new Error('unexpected query: ' + sql.slice(0, 80));
    },
    release() {},
  };
  const pool = { connect: async () => client };
  const dir = fs.mkdtempSync(join(os.tmpdir(), 'kordrun-cred-'));
  return { fs, credentials, pool, dir, revocations, out: join(dir, 'credential.json'), cleanup: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

test('credential issue fsyncs the --out file once and never returns the token', async t => {
  const w = await credentialWorld();
  t.after(w.cleanup);
  let fsyncs = 0;
  const io = { writeSync: w.fs.writeSync, fsyncSync: fd => { fsyncs++; w.fs.fsyncSync(fd); }, closeSync: w.fs.closeSync };
  const result = await w.credentials.issueCredential(w.pool, { schema: 'kordrun_audit', project: 'proj-a', label: 'unit', out: w.out, io });
  assert.equal(fsyncs, 1);
  const file = JSON.parse(w.fs.readFileSync(w.out, 'utf8'));
  assert.match(file.credential, /^kordrun-ak1\.[0-9a-f]{16}\.[A-Za-z0-9_-]{43}$/);
  assert.equal(file.credential.split('.')[1], result.key_id);
  assert.ok(!JSON.stringify(result).includes(file.credential.split('.')[2]), 'the result never holds the secret');
  assert.deepEqual(w.revocations, []);
});

for (const [name, fail] of [['write', 'writeSync'], ['fsync', 'fsyncSync']]) {
  test('credential issue: a failing ' + name + ' after the commit removes the file and revokes the credential (out-write-failed)', async t => {
    const w = await credentialWorld();
    t.after(w.cleanup);
    const io = { writeSync: w.fs.writeSync, fsyncSync: w.fs.fsyncSync, closeSync: w.fs.closeSync,
      [fail]: () => { throw Object.assign(new Error('disk full'), { code: 'ENOSPC' }); } };
    let caught;
    await assert.rejects(w.credentials.issueCredential(w.pool, { schema: 'kordrun_audit', project: 'proj-a', label: 'unit', out: w.out, io }),
      error => { caught = error; return true; });
    assert.equal(caught.code, 'out-write-failed');
    assert.equal(caught.exitCode, 1);
    assert.deepEqual(Object.keys(caught.details).sort(), ['key_id', 'revoked']);
    assert.equal(caught.details.revoked, true);
    assert.match(caught.details.key_id, /^[0-9a-f]{16}$/);
    assert.ok(!caught.message.includes('kordrun-ak1.'), 'the message holds no token');
    assert.equal(w.fs.existsSync(w.out), false, 'the partial file is removed');
    assert.equal(w.revocations.length, 1);
    assert.deepEqual(w.revocations[0], [caught.details.key_id, 'out-write-failed']);
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// F1: request identity (follow-up F001)

test('requestSourceKey: request_id first, then client_request_id, then the full canonical event', async () => {
  const { createHash } = await import('node:crypto');
  const sha = text => createHash('sha256').update(text, 'utf8').digest('hex');
  const byRequest = sha('kordrun-request-v1\nrequest:req-1');
  const byClient = sha('kordrun-request-v1\nclient:cli-1');
  assert.equal(hash.requestSourceKey({ request_id: 'req-1' }), byRequest);
  assert.equal(hash.requestSourceKey({ request_id: 'req-1', client_request_id: 'cli-1' }), byRequest, 'request_id wins over client_request_id');
  assert.equal(hash.requestSourceKey({ client_request_id: 'cli-1' }), byClient);
  assert.equal(hash.requestSourceKey({ request_id: '', client_request_id: 'cli-1' }), byClient, 'an empty request_id is no identity');
  assert.equal(hash.requestSourceKey({ request_id: 7, client_request_id: 'cli-1' }), byClient, 'a non-text request_id is no identity');
  // The same request seen twice, with other collector event IDs, receive times, tokens or sessions, is one key.
  const first = { request_id: 'req-1', event_id: 'e1', received_at: '2026-01-02T03:04:05Z', input_tokens: 1, session_id: 's1' };
  const second = { request_id: 'req-1', event_id: 'e2', received_at: '2026-01-03T03:04:05Z', input_tokens: 99, session_id: 's2' };
  assert.equal(hash.requestSourceKey(first), hash.requestSourceKey(second));
  assert.notEqual(hash.requestSourceKey({ request_id: 'req-2' }), byRequest);
  assert.notEqual(hash.requestSourceKey({ client_request_id: 'req-1' }), byRequest, 'the two namespaces do not collide');
  // Without an identity the whole event is the observation: different events are different keys, key order does not matter.
  const loose = { kind: 'api_request', session_id: 's1', timestamp: '2026-01-02T03:04:05Z', event_id: 'e1' };
  assert.equal(hash.requestSourceKey(loose), hash.sha256Raw(hash.canonicalJson(loose)));
  assert.equal(hash.requestSourceKey(loose), hash.requestSourceKey({ event_id: 'e1', timestamp: '2026-01-02T03:04:05Z', session_id: 's1', kind: 'api_request' }));
  assert.notEqual(hash.requestSourceKey(loose), hash.requestSourceKey({ ...loose, event_id: 'e2' }));
  assert.match(hash.requestSourceKey({}), /^[0-9a-f]{64}$/);
});

// ---------------------------------------------------------------------------------------------------------------------
// The restart drop-in (task 2026-12-16-sync-resilience, plan revision 003 section 3.8, AC18): exactly the reviewed keys and no
// machine values.

test('the kordrun-audit.service restart drop-in has exactly the reviewed keys and no machine values', async () => {
  const { readFileSync, readdirSync } = await import('node:fs');
  const dir = join(root, 'service', 'deploy', 'systemd', 'kordrun-audit.service.d');
  assert.ok(existsSync(dir), 'the drop-in directory exists');
  assert.deepEqual(readdirSync(dir), ['10-resilience.conf'], 'one drop-in file');
  const text = readFileSync(join(dir, '10-resilience.conf'), 'utf8');
  const sections = {};
  let current = null;
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || line.startsWith(';')) continue;
    const header = /^\[(\w+)\]$/.exec(line);
    if (header) { current = header[1]; sections[current] = []; continue; }
    assert.ok(current, 'a key outside a section: ' + line);
    sections[current].push(line);
  }
  assert.deepEqual(sections, { Unit: ['StartLimitIntervalSec=0'], Service: ['Restart=always', 'RestartSec=5s', 'RestartSteps=8', 'RestartMaxDelaySec=5min'] });
  assert.ok(!/(^|\s)(\/|[A-Za-z]:\\)|~|\$HOME|@|ExecStart|ExecStop|User=|Group=|Environment|WorkingDirectory|After=|Wants=|Requires=|postgres/i.test(text.split('\n').filter(line => !/^\s*[#;]/.test(line)).join('\n')),
    'no path, user, host, environment or unit ordering appears in the effective lines');
  assert.ok(!/[A-Za-z0-9._-]+\.(local|lan|internal)\b/.test(text), 'no host name');
});
