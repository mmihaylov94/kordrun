// Central audit configuration (plan revision 005 sections 6 and 7.2): config schema version 3 `audit`, the strict central settings
// file audit-central.json (location, precedence, test guard, refusals) and readSecretFile. No PostgreSQL, no network.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, SUPPORTED_SCHEMA_VERSIONS, PROJECT_CONFIG_FILE } from '../tools/workflow/config-loader.mjs';
import { AUDIT_CENTRAL_INVALID, AUDIT_SECRET_INVALID, CENTRAL_FILE_ENV, SYNC_HOME_ENV, centralFileLocation, readCentralFile, readSecretFile, resolveAuditCentral }
  from '../tools/workflow/audit-central-config.mjs';
import { tempDir, put, json, minimal, fakeGit, runGit, isolatedGitEnv } from './config-fixtures.mjs';

const suite = { after };
const WORK = tempDir(suite, 'kordrun-audit-config-');
const POSIX = process.platform !== 'win32';
const GUARD = { KORDRUN_REQUIRE_OVERRIDES: '1' };
let counter = 0;
const file = (name, content) => { const path = join(WORK, name + '-' + (counter += 1)); writeFileSync(path, typeof content === 'string' || Buffer.isBuffer(content) ? content : JSON.stringify(content)); return path; };
const central = body => file('central.json', { schema_version: 1, ...body });
const abs = (...parts) => join(WORK, ...parts);

// ---------------------------------------------------------------------------------------------------------------------
// Config schema version 3

const REPO_ROOT = tempDir(suite, 'kordrun-audit-config-repo-');
put(REPO_ROOT, 'docs/tasks/.keep');
function loadV(version, audit) {
  const config = { ...minimal(), schema_version: version, ...(audit === undefined ? {} : { audit }) };
  writeFileSync(join(REPO_ROOT, PROJECT_CONFIG_FILE), json(config));
  return loadConfig({ repositoryRoot: REPO_ROOT, platform: 'linux', git: fakeGit({ ignored: ['.dayflow', '.kordrun'] }) });
}

test('config version 3 is supported and accepts the audit block, which the loader exposes', () => {
  assert.ok(SUPPORTED_SCHEMA_VERSIONS.includes(3));
  for (const audit of [{ storage: 'central', summary: true }, { storage: 'central', summary: false }, { storage: 'repository', summary: false }]) {
    const result = loadV(3, audit);
    assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
    assert.equal(result.config.audit.storage, audit.storage);
    assert.equal(result.config.audit.summary, audit.summary);
  }
});

test('config version 3 without an audit block resolves like a project that has not opted in', () => {
  const result = loadV(3);
  assert.equal(result.ok, true, result.diagnostics?.map(d => d.message).join('\n'));
  assert.ok(result.config.audit === undefined || result.config.audit.storage === 'repository');
});

test('config version 3 refuses a bad audit block: unknown storage, unknown key, non-boolean summary, null, non-object', () => {
  for (const audit of [{ storage: 'cloud', summary: false }, { storage: 'central', summary: 'yes' }, { storage: 'central', summary: true, extra: 1 },
    { storage: null, summary: false }, null, 'central', []]) {
    const result = loadV(3, audit);
    assert.equal(result.ok, false, JSON.stringify(audit));
    assert.ok(result.diagnostics.some(d => d.pointer?.startsWith('/audit')), JSON.stringify(result.diagnostics.map(d => d.pointer)));
  }
});

test('config versions 1 and 2 do not accept an audit block and still load without one', () => {
  for (const version of [1, 2]) {
    assert.equal(loadV(version).ok, true, 'version ' + version + ' without audit');
    const withAudit = loadV(version, { storage: 'central', summary: true });
    assert.equal(withAudit.ok, false, 'version ' + version + ' with audit');
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// audit-central.json location

test('the location is KORDRUN_AUDIT_CENTRAL_FILE when absolute, and a relative value is refused', () => {
  const path = abs('x', 'audit-central.json');
  const posix = { platform: 'linux', env: { [CENTRAL_FILE_ENV]: '/etc/kordrun/audit-central.json' }, home: '/home/u' };
  assert.deepEqual(centralFileLocation(posix), { path: '/etc/kordrun/audit-central.json', source: 'env:' + CENTRAL_FILE_ENV });
  assert.equal(centralFileLocation({ platform: process.platform, env: { [CENTRAL_FILE_ENV]: path }, home: WORK }).path, path);
  assert.throws(() => centralFileLocation({ platform: 'linux', env: { [CENTRAL_FILE_ENV]: 'relative/audit-central.json' }, home: '/home/u' }), error => error.code === AUDIT_CENTRAL_INVALID);
});

test('the default location is %APPDATA%\\Kordrun on Windows and $XDG_CONFIG_HOME/kordrun on POSIX, with the documented fallbacks', () => {
  assert.equal(centralFileLocation({ platform: 'win32', env: { APPDATA: 'C:\\Users\\u\\AppData\\Roaming' }, home: 'C:\\Users\\u' }).path, 'C:\\Users\\u\\AppData\\Roaming\\Kordrun\\audit-central.json');
  assert.equal(centralFileLocation({ platform: 'win32', env: {}, home: 'C:\\Users\\u' }).path, 'C:\\Users\\u\\AppData\\Roaming\\Kordrun\\audit-central.json');
  assert.equal(centralFileLocation({ platform: 'linux', env: { XDG_CONFIG_HOME: '/xdg' }, home: '/home/u' }).path, '/xdg/kordrun/audit-central.json');
  assert.equal(centralFileLocation({ platform: 'linux', env: {}, home: '/home/u' }).path, '/home/u/.config/kordrun/audit-central.json');
  assert.equal(centralFileLocation({ platform: 'linux', env: {}, home: '/home/u' }).source, 'default');
});

test('under the test guard the default location is ignored, but an explicit variable still applies', () => {
  for (const guard of ['KORDRUN_REQUIRE_OVERRIDES', 'DAYFLOW_REQUIRE_OVERRIDES']) {
    assert.deepEqual(centralFileLocation({ platform: 'linux', env: { [guard]: '1' }, home: '/home/u' }), { path: null, source: 'none' }, guard);
  }
  assert.equal(centralFileLocation({ platform: 'linux', env: { ...GUARD, [CENTRAL_FILE_ENV]: '/a/b.json' }, home: '/home/u' }).path, '/a/b.json');
});

// ---------------------------------------------------------------------------------------------------------------------
// audit-central.json reading

test('an absent central file is not an error', () => {
  assert.deepEqual(readCentralFile(abs('does-not-exist.json')), { present: false, settings: null, diagnostics: [] });
  const resolved = resolveAuditCentral({ env: { ...GUARD, [CENTRAL_FILE_ENV]: abs('does-not-exist.json') }, platform: process.platform, home: WORK });
  assert.equal(resolved.file.path, null);
  assert.equal(resolved.sync_dir.value, null);
});

test('a valid central file with every key is read into settings', () => {
  const full = { schema_version: 1, sync_dir: abs('sync'), credential_dir: abs('cred'), service_url: 'http://127.0.0.1:4330', ca_file: abs('ca.pem'),
    service: { listen_host: '127.0.0.1', listen_port: 4330, tls_cert_file: abs('c.pem'), tls_key_file: abs('k.pem') },
    database: { host: 'db.example', port: 5432, name: 'kordrun_dev', schema: 'kordrun_audit', sslmode: 'verify-full', ca_file: abs('ca.pem'),
      app_user: 'app', app_password_file: abs('app.pw'), migrator_user: 'mig', migrator_password_file: abs('mig.pw') } };
  const read = readCentralFile(file('full.json', full), { platform: process.platform });
  assert.deepEqual(read.diagnostics, []);
  assert.deepEqual(read.settings, full);
  assert.equal(read.present, true);
});

test('the central file refuses unknown keys, nulls, bad values, a missing schema_version and non-objects, naming keys and never values', () => {
  const secret = 'S3CRET-VALUE-9f2';
  const cases = [
    [{ schema_version: 1, surprise: secret }, 'central.unknown-key', '/surprise'],
    [{ schema_version: 1, database: { password: secret } }, 'central.unknown-key', '/database/password'],
    [{ schema_version: 1, sync_dir: null }, 'central.malformed', '/sync_dir'],
    [{ schema_version: 1, database: null }, 'central.malformed', '/database'],
    [{ schema_version: 1, sync_dir: 'relative/' + secret }, 'central.malformed', '/sync_dir'],
    [{ schema_version: 1, service_url: 'http://user:' + secret + '@host/' }, 'central.malformed', '/service_url'],
    [{ schema_version: 1, service_url: 'ftp://host/' }, 'central.malformed', '/service_url'],
    [{ schema_version: 1, database: { sslmode: 'prefer' } }, 'central.malformed', '/database/sslmode'],
    [{ schema_version: 1, database: { port: 70000 } }, 'central.malformed', '/database/port'],
    [{ schema_version: 1, database: { schema: 'Bad-Schema' } }, 'central.malformed', '/database/schema'],
    [{ schema_version: 1, service: { listen_port: '4330' } }, 'central.malformed', '/service/listen_port'],
    [{ sync_dir: abs('s') }, 'central.malformed', '/schema_version'],
    [{ schema_version: 2 }, 'central.malformed', '/schema_version'],
  ];
  for (const [body, code, pointer] of cases) {
    const read = readCentralFile(file('bad.json', body), { platform: process.platform });
    assert.equal(read.settings, null, JSON.stringify(Object.keys(body)));
    assert.ok(read.diagnostics.some(d => d.code === code && d.pointer === pointer), pointer + ' -> ' + JSON.stringify(read.diagnostics.map(d => d.code + d.pointer)));
    assert.ok(!JSON.stringify(read.diagnostics).includes(secret), 'a diagnostic printed a value');
  }
  for (const text of ['[]', '"x"', 'null', '{"schema_version":1,"schema_version":1}', '{bad', '\ufeff{"schema_version":1}x']) {
    const read = readCentralFile(file('bad.json', text), { platform: process.platform });
    assert.equal(read.settings, null, text);
    assert.ok(read.diagnostics.length > 0, text);
  }
});

test('the central file is refused when it is oversize, a link, a directory, or inside a repository', () => {
  assert.ok(readCentralFile(file('big.json', JSON.stringify({ schema_version: 1, service_url: 'http://127.0.0.1/' }) + ' '.repeat(65 * 1024))).diagnostics.length > 0, 'oversize');
  const directory = abs('a-directory.json');
  mkdirSync(directory, { recursive: true });
  assert.ok(readCentralFile(directory).diagnostics.length > 0, 'directory');
  const target = central({});
  const link = abs('link.json');
  let linked = true;
  try { symlinkSync(target, link); } catch { linked = false; }
  if (linked) assert.ok(readCentralFile(link).diagnostics.length > 0, 'link');
  const repo = tempDir(suite, 'kordrun-audit-config-gitrepo-');
  runGit(repo, ['init', '-q'], isolatedGitEnv(repo));
  const inside = join(repo, 'audit-central.json');
  writeFileSync(inside, JSON.stringify({ schema_version: 1 }));
  assert.ok(readCentralFile(inside).diagnostics.some(d => d.code === 'central.file-in-repository'));
  assert.ok(readCentralFile(target, { repositoryRoot: WORK }).diagnostics.some(d => d.code === 'central.file-in-repository'), 'a declared repository root');
});

// ---------------------------------------------------------------------------------------------------------------------
// resolution and precedence

test('every database and service leaf resolves with a source, and the documented value defaults apply', () => {
  const resolved = resolveAuditCentral({ env: { ...GUARD, [CENTRAL_FILE_ENV]: central({}) }, platform: process.platform, home: WORK });
  assert.equal(resolved.file.source, 'env:' + CENTRAL_FILE_ENV);
  assert.deepEqual(resolved.database.schema, { value: 'kordrun_audit', source: 'default' });
  assert.deepEqual(resolved.database.sslmode, { value: 'verify-full', source: 'default' });
  assert.deepEqual(resolved.database.port, { value: 5432, source: 'default' });
  assert.deepEqual(resolved.service.listen_host, { value: '127.0.0.1', source: 'default' });
  assert.deepEqual(resolved.service.listen_port, { value: 4330, source: 'default' });
  assert.deepEqual(resolved.database.host, { value: null, source: 'none' });
  assert.deepEqual(resolved.service_url, { value: null, source: 'none' });
  for (const name of ['host', 'port', 'name', 'schema', 'sslmode', 'ca_file', 'app_user', 'app_password_file', 'migrator_user', 'migrator_password_file']) assert.ok(name in resolved.database, name);
  for (const name of ['listen_host', 'listen_port', 'tls_cert_file', 'tls_key_file']) assert.ok(name in resolved.service, name);
});

test('flags beat the file for database.schema and the service listener; the file beats defaults', () => {
  const path = central({ database: { schema: 'from_file' }, service: { listen_port: 4400 } });
  const base = { env: { ...GUARD, [CENTRAL_FILE_ENV]: path }, platform: process.platform, home: WORK };
  const fromFile = resolveAuditCentral(base);
  assert.deepEqual(fromFile.database.schema, { value: 'from_file', source: 'audit-central-file' });
  assert.deepEqual(fromFile.service.listen_port, { value: 4400, source: 'audit-central-file' });
  const flagged = resolveAuditCentral({ ...base, flags: { 'database.schema': 'from_flag', 'service.listen_port': 4401, 'service.listen_host': '127.0.0.2' } });
  assert.deepEqual(flagged.database.schema, { value: 'from_flag', source: 'flag:--schema' });
  assert.deepEqual(flagged.service.listen_port, { value: 4401, source: 'flag:--listen-port' });
  assert.deepEqual(flagged.service.listen_host, { value: '127.0.0.2', source: 'flag:--listen-host' });
});

test('flags are validated: an unsupported flag leaf or an invalid value is refused', () => {
  const env = { ...GUARD, [CENTRAL_FILE_ENV]: central({}) };
  assert.throws(() => resolveAuditCentral({ env, platform: process.platform, home: WORK, flags: { 'database.host': 'x' } }), error => error.code === AUDIT_CENTRAL_INVALID);
  assert.throws(() => resolveAuditCentral({ env, platform: process.platform, home: WORK, flags: { 'database.schema': 'Bad Schema' } }), error => error.code === AUDIT_CENTRAL_INVALID);
  assert.throws(() => resolveAuditCentral({ env, platform: process.platform, home: WORK, flags: { 'service.listen_port': 0 } }), error => error.code === AUDIT_CENTRAL_INVALID);
});

test('sync_dir precedence is KORDRUN_AUDIT_SYNC_HOME, then the file, then the platform default; credential_dir is the file, then the default', () => {
  const sync = abs('sync-env'), fileSync = abs('sync-file'), cred = abs('cred-file');
  const path = central({ sync_dir: fileSync, credential_dir: cred });
  const base = { platform: process.platform, home: WORK };
  const envWins = resolveAuditCentral({ ...base, env: { [CENTRAL_FILE_ENV]: path, [SYNC_HOME_ENV]: sync } });
  assert.deepEqual(envWins.sync_dir, { value: sync, source: 'env:' + SYNC_HOME_ENV });
  assert.deepEqual(envWins.credential_dir, { value: cred, source: 'audit-central-file' });
  assert.deepEqual(resolveAuditCentral({ ...base, env: { [CENTRAL_FILE_ENV]: path } }).sync_dir, { value: fileSync, source: 'audit-central-file' });
  // The default location is absent on this machine for these fictitious homes, so only the defaults are exercised.
  const posix = { platform: 'linux', home: '/home/u', env: {} };
  assert.equal(resolveAuditCentral(posix).sync_dir.value, '/home/u/.local/share/kordrun/audit-sync');
  assert.equal(resolveAuditCentral(posix).credential_dir.value, '/home/u/.config/kordrun/credentials');
  assert.equal(resolveAuditCentral({ ...posix, env: { ...posix.env, XDG_DATA_HOME: '/data', XDG_CONFIG_HOME: '/cfg' } }).sync_dir.value, '/data/kordrun/audit-sync');
  assert.equal(resolveAuditCentral({ ...posix, env: { ...posix.env, XDG_DATA_HOME: '/data', XDG_CONFIG_HOME: '/cfg' } }).credential_dir.value, '/cfg/kordrun/credentials');
  const windows = resolveAuditCentral({ platform: 'win32', home: 'C:\\Users\\u', env: { LOCALAPPDATA: 'C:\\Users\\u\\AppData\\Local', APPDATA: 'C:\\Users\\u\\AppData\\Roaming' } });
  assert.equal(windows.sync_dir.value, 'C:\\Users\\u\\AppData\\Local\\Kordrun\\audit-sync');
  assert.equal(windows.credential_dir.value, 'C:\\Users\\u\\AppData\\Roaming\\Kordrun\\credentials');
});

test('under the test guard there are no sync_dir or credential_dir defaults', () => {
  const resolved = resolveAuditCentral({ env: { ...GUARD }, platform: 'linux', home: '/home/u' });
  assert.deepEqual(resolved.sync_dir, { value: null, source: 'none' });
  assert.deepEqual(resolved.credential_dir, { value: null, source: 'none' });
  assert.equal(resolveAuditCentral({ env: GUARD, platform: 'linux', home: '/home/u' }).file.path, null);
});

test('a relative KORDRUN_AUDIT_SYNC_HOME or an invalid central file makes resolution throw with labels only', () => {
  assert.throws(() => resolveAuditCentral({ env: { ...GUARD, [CENTRAL_FILE_ENV]: central({}), [SYNC_HOME_ENV]: 'relative' }, platform: process.platform, home: WORK }), error => error.code === AUDIT_CENTRAL_INVALID);
  const secret = 'TOPSECRET-7731';
  const bad = central({ database: { name: secret, unknown_key: secret } });
  try { resolveAuditCentral({ env: { ...GUARD, [CENTRAL_FILE_ENV]: bad }, platform: process.platform, home: WORK }); assert.fail('expected a throw'); }
  catch (error) { assert.equal(error.code, AUDIT_CENTRAL_INVALID); assert.ok(!error.message.includes(secret)); assert.ok(!error.message.includes(WORK), 'no file path'); }
});

// ---------------------------------------------------------------------------------------------------------------------
// readSecretFile

function secret(content, mode = 0o600, name = 'secret') {
  const path = file(name, content);
  if (POSIX) chmodSync(path, mode);
  return path;
}

test('readSecretFile returns the whole file minus one trailing newline', () => {
  assert.equal(readSecretFile(secret('hunter2\n')), 'hunter2');
  assert.equal(readSecretFile(secret('hunter2\r\n')), 'hunter2');
  assert.equal(readSecretFile(secret('hunter2')), 'hunter2');
  assert.equal(readSecretFile(secret('hunter2\n\n')), 'hunter2\n');
  assert.equal(readSecretFile(secret(' sp ace \n')), ' sp ace ');
});

test('readSecretFile refuses empty, oversize, non-UTF-8, link, directory, relative and missing files with the label and never the secret', () => {
  const label = 'the app password file';
  const value = 'LEAKY-PASSWORD-123';
  const refused = (path, pattern) => assert.throws(() => readSecretFile(path, { label }), error => error.code === AUDIT_SECRET_INVALID && error.message.includes(label) && !error.message.includes(value) && pattern.test(error.message));
  refused(secret(''), /empty/);
  refused(secret('\n'), /empty/);
  refused(secret(value + 'x'.repeat(4097)), /larger/);
  refused(secret(Buffer.from([0xff, 0xfe, 0x41])), /UTF-8/);
  refused(abs('missing-secret'), /not exist/);
  refused('relative/secret', /absolute/);
  const directory = abs('secret-dir');
  mkdirSync(directory, { recursive: true });
  refused(directory, /regular file/);
  const target = secret(value);
  const link = abs('secret-link');
  let linked = true;
  try { symlinkSync(target, link); } catch { linked = false; }
  if (linked) refused(link, /regular file/);
});

test('readSecretFile refuses files inside a Git repository', () => {
  const repo = tempDir(suite, 'kordrun-audit-config-secretrepo-');
  runGit(repo, ['init', '-q'], isolatedGitEnv(repo));
  const inside = join(repo, 'pw');
  writeFileSync(inside, 'pw\n');
  if (POSIX) chmodSync(inside, 0o600);
  assert.throws(() => readSecretFile(inside), error => error.code === AUDIT_SECRET_INVALID && /Git repository/.test(error.message));
});

test('readSecretFile refuses group or other permission bits on POSIX and ignores them on Windows semantics', { skip: !POSIX && 'POSIX modes only' }, () => {
  for (const mode of [0o640, 0o604, 0o660, 0o644, 0o666, 0o610]) {
    assert.throws(() => readSecretFile(secret('pw\n', mode)), error => error.code === AUDIT_SECRET_INVALID && /group or others/.test(error.message), mode.toString(8));
  }
  assert.equal(readSecretFile(secret('pw\n', 0o400)), 'pw');
  assert.equal(readSecretFile(secret('pw\n', 0o600)), 'pw');
  assert.equal(readSecretFile(secret('pw\n', 0o700)), 'pw');
});
