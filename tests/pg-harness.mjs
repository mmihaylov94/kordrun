// Real-PostgreSQL test harness for the audit-backend tests (not in the test list; imported by the real-PostgreSQL files).
//
// Modes:
//   supplied  KORDRUN_TEST_PG_CENTRAL_FILE names an absolute audit-central.json of a DEVELOPMENT database. The database name
//             `kordrun` (the pilot database) is refused before connecting and again after connecting. Per test file a schema
//             kordrun_test_<12 hex> is created and always dropped.
//   cluster   a throwaway cluster in a temporary directory, from KORDRUN_TEST_PG_BIN, PGBIN or /usr/lib/postgresql/*/bin.
// Without either, `setupPostgres()` returns { skip: <reason> }; with KORDRUN_TEST_PG=require it throws instead.
//
// `pg` is loaded only here, through createRequire on service/package.json (a computed path), with every /^PG/i variable removed
// first. Settings, hosts, users, passwords and file paths are never printed; messages use labels.
import { spawn, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import net from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const SERVICE_DIR = join(REPO_ROOT, 'service');
export const SERVICE_BIN = join(SERVICE_DIR, 'bin', 'kordrun-audit.mjs');
const EXE = process.platform === 'win32' ? '.exe' : '';
const SCHEMA_PATTERN = /^kordrun_test_[0-9a-f]{12}$/;
const STALE_MS = 24 * 60 * 60 * 1000;

export const requireMode = () => process.env.KORDRUN_TEST_PG === 'require';

/** A copy of an environment without any PG* variable (case-insensitive), which `pg` would otherwise use as fallbacks. */
export function scrubPgEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([key]) => !/^PG/i.test(key)));
}

/** True for the pilot database name; supplied mode never connects to it. */
export const isPilotDatabase = name => typeof name !== 'string' || name.trim() === '' || name.trim().toLowerCase() === 'kordrun';

function unavailable(reason) {
  if (requireMode()) throw new Error('KORDRUN_TEST_PG=require: ' + reason);
  return { skip: reason };
}

// Captured before loadPg() scrubs PG* from this process, so PGBIN keeps working as documented.
const CAPTURED_BIN_DIRS = [process.env.KORDRUN_TEST_PG_BIN, process.env.PGBIN];
let pgModule;
/** Loads `pg` from service/node_modules by a computed path after scrubbing PG* from this process; null when not installed. */
export function loadPg() {
  if (pgModule !== undefined) return pgModule;
  for (const key of Object.keys(process.env)) if (/^PG/i.test(key)) delete process.env[key];
  try { pgModule = createRequire(join(SERVICE_DIR, 'package.json'))('pg'); } catch { pgModule = null; }
  return pgModule;
}

export function locateBinDir() {
  const candidates = [...CAPTURED_BIN_DIRS];
  if (process.platform !== 'win32' && existsSync('/usr/lib/postgresql')) {
    const versions = readdirSync('/usr/lib/postgresql').filter(name => /^\d+$/.test(name)).sort((a, b) => Number(b) - Number(a));
    for (const version of versions) candidates.push('/usr/lib/postgresql/' + version + '/bin');
  }
  for (const dir of candidates) if (dir && isAbsolute(dir) && existsSync(join(dir, 'initdb' + EXE))) return dir;
  return null;
}

export function freePort() {
  return new Promise((resolvePort, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => resolvePort(port)); });
  });
}

const sleep = ms => new Promise(done => setTimeout(done, ms));
async function waitForPort(port, timeoutMs = 20000, child = null) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (child && child.exitCode !== null) return false;
    const open = await new Promise(done => {
      const socket = net.connect({ port, host: '127.0.0.1' }, () => { socket.destroy(); done(true); });
      socket.once('error', () => done(false));
    });
    if (open) return true;
    await sleep(100);
  }
  return false;
}

function sslFor(database, readCa) {
  if (database.sslmode === 'disable') return false;
  if (database.sslmode === 'require') return { rejectUnauthorized: false };
  const ssl = { rejectUnauthorized: true };
  if (database.ca_file) ssl.ca = readCa(database.ca_file);
  return ssl;
}

function readPassword(file) { return readFileSync(file, 'utf8').replace(/\r?\n$/, ''); }

/** Opens a pg client for the migrator or app role from a `database` settings object. Labels only in errors. */
async function connect(database, role) {
  const pg = loadPg();
  const user = role === 'app' ? database.app_user : database.migrator_user;
  const passwordFile = role === 'app' ? database.app_password_file : database.migrator_password_file;
  const client = new pg.Client({ host: database.host, port: database.port, database: database.name, user, password: readPassword(passwordFile),
    ssl: sslFor(database, file => readFileSync(file)), application_name: 'kordrun-test-harness', connectionTimeoutMillis: 15000 });
  client.on('error', () => {});
  try { await client.connect(); } catch (error) { throw new Error('Could not connect to the test database as the ' + role + ' role (' + (error.code ?? error.name) + ').'); }
  return client;
}

async function precondition(database, admin) {
  const fail = message => { throw new Error(message); };
  const one = async (sql, params = []) => (await admin.query(sql, params)).rows[0];
  const version = Number((await one('SHOW server_version_num')).server_version_num);
  if (!(version >= 130000)) fail('The configured server is older than PostgreSQL 13.');
  const migratorCreate = (await one("SELECT has_database_privilege(current_user, current_database(), 'CREATE') AS ok")).ok;
  if (!migratorCreate) fail('Supplied-server mode needs CREATE on the configured database for the migrator role to create and drop kordrun_test_<hex> schemas. As the database owner run: GRANT CREATE ON DATABASE kordrun_dev TO kordrun_migrator;');
  const app = database.app_user;
  const connectOk = await one("SELECT has_database_privilege($1, current_database(), 'CONNECT') AS ok", [app]).catch(() => ({ ok: false }));
  if (!connectOk.ok) fail('The app role cannot connect to the configured database (GRANT CONNECT …).');
  const over = [];
  const role = await one('SELECT rolsuper FROM pg_roles WHERE rolname = $1', [app]);
  if (role?.rolsuper) over.push('superuser');
  if ((await one("SELECT has_database_privilege($1, current_database(), 'CREATE') AS ok", [app])).ok) over.push('CREATE on the database');
  if ((await one("SELECT pg_has_role($1, $2, 'MEMBER') AS ok", [app, database.migrator_user])).ok) over.push('member of the migrator role');
  if (over.length) fail('The app role has more privileges than the audit store allows (' + over.join(', ') + '); remove them before running these tests.');
  if ((await one("SELECT has_schema_privilege($1, 'public', 'CREATE') AS ok", [app])).ok) {
    fail('The app role can create objects in schema public (PostgreSQL 13/14 default); as the owner of schema public run: REVOKE CREATE ON SCHEMA public FROM PUBLIC;');
  }
}

const quote = name => { if (!SCHEMA_PATTERN.test(name)) throw new Error('Refusing to drop a schema that is not a harness schema.'); return '"' + name + '"'; };

async function sweepStale(admin) {
  const { rows } = await admin.query("SELECT n.nspname AS name, obj_description(n.oid, 'pg_namespace') AS comment FROM pg_namespace n WHERE n.nspname ~ '^kordrun_test_[0-9a-f]{12}$'");
  for (const row of rows) {
    const match = /^kordrun-test-run (\S+)$/.exec(row.comment ?? '');
    const at = match ? Date.parse(match[1]) : NaN;
    if (Number.isFinite(at) && Date.now() - at > STALE_MS) await admin.query('DROP SCHEMA ' + quote(row.name) + ' CASCADE');
  }
}

function readDevFile(path) {
  if (!isAbsolute(path)) throw new Error('KORDRUN_TEST_PG_CENTRAL_FILE must be an absolute path.');
  let data;
  try { data = JSON.parse(readFileSync(path, 'utf8').replace(/^﻿/, '')); } catch { throw new Error('KORDRUN_TEST_PG_CENTRAL_FILE could not be read as JSON.'); }
  const database = data?.database;
  if (!database || typeof database !== 'object') throw new Error('The supplied central file has no database settings.');
  return database;
}

function tool(bin, name, args, env, options = {}) {
  const result = spawnSync(join(bin, name + EXE), args, { env, encoding: 'utf8', ...options });
  if (result.status !== 0) throw new Error(name + ' failed (exit ' + result.status + '): ' + String(result.stderr || result.error?.message || '').split('\n').slice(0, 3).join(' ').replace(/\S*password\S*/gi, '<redacted>'));
  return result;
}

function opensslCertificate(dir) {
  const key = join(dir, 'server.key'), cert = join(dir, 'server.crt');
  const result = spawnSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1', '-keyout', key, '-out', cert], { encoding: 'utf8' });
  if (result.status !== 0) return null;
  try { chmodSync(key, 0o600); } catch { /* Windows */ }
  return { key, cert };
}

/** The initdb locale: C by default. KORDRUN_TEST_PG_LOCALE selects another (a plain locale name such as en-US or en_US.UTF-8). */
function clusterLocale() {
  const value = process.env.KORDRUN_TEST_PG_LOCALE;
  if (value === undefined || value === '') return 'C';
  if (!/^[A-Za-z][A-Za-z0-9_.@-]{0,63}$/.test(value)) throw new Error('KORDRUN_TEST_PG_LOCALE is not a plain locale name.');
  return value;
}

async function startCluster(bin, { tls, dashboard }) {
  const base = scrubPgEnv(process.env);
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-pg-'));
  const data = join(dir, 'data');
  const superPassword = randomBytes(12).toString('hex'), migratorPassword = randomBytes(12).toString('hex'), appPassword = randomBytes(12).toString('hex');
  const files = { super: join(dir, 'super.pw'), migrator: join(dir, 'migrator.pw'), app: join(dir, 'app.pw') };
  writeFileSync(files.super, superPassword + '\n', { mode: 0o600 });
  writeFileSync(files.migrator, migratorPassword + '\n', { mode: 0o600 });
  writeFileSync(files.app, appPassword + '\n', { mode: 0o600 });
  const port = await freePort();
  let stopped = false;
  const stop = () => {
    if (stopped) return;
    stopped = true;
    spawnSync(join(bin, 'pg_ctl' + EXE), ['stop', '-m', 'immediate', '-w', '-D', data], { env: base, stdio: 'ignore' });
    rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  process.once('exit', stop);
  try {
    tool(bin, 'initdb', ['-D', data, '-U', 'kordrun_super', '--auth=scram-sha-256', '--pwfile=' + files.super, '-E', 'UTF8', '--locale=' + clusterLocale()], base, { timeout: 180000 });
    let conf = '\nport = ' + port + "\nlisten_addresses = '127.0.0.1'\nunix_socket_directories = ''\nfsync = off\n";
    let certificate = null;
    if (tls) {
      certificate = opensslCertificate(dir);
      if (!certificate) { stop(); return unavailable('openssl is required for the TLS cluster tests and was not found.'); }
      conf += "ssl = on\nssl_cert_file = '" + certificate.cert.replace(/\\/g, '/') + "'\nssl_key_file = '" + certificate.key.replace(/\\/g, '/') + "'\n";
    }
    writeFileSync(join(data, 'postgresql.conf'), readFileSync(join(data, 'postgresql.conf'), 'utf8') + conf);
    // No pipes: on Windows the started postgres.exe inherits pg_ctl's stdout/stderr handles and keeps them open, so a
    // piped spawnSync would wait for the server to exit. The server writes to server.log; the timeout turns any other hang
    // into a failure.
    tool(bin, 'pg_ctl', ['start', '-w', '-t', '60', '-D', data, '-l', join(dir, 'server.log')], base, { stdio: 'ignore', timeout: 120000 });
  } catch (error) {
    // pg_ctl's own output is not captured (see above), so keep the end of server.log before stop() removes the directory.
    let tail = '';
    try { tail = readFileSync(join(dir, 'server.log'), 'utf8').split('\n').filter(Boolean).slice(-5).join(' | ').replace(/\S*password\S*/gi, '<redacted>'); } catch { /* no log yet */ }
    stop();
    if (tail) error.message += ' (server.log: ' + tail + ')';
    throw error;
  }
  const sslmode = tls ? 'verify-full' : 'disable';
  const common = { host: '127.0.0.1', port, sslmode, ...(tls ? { ca_file: certificate_ca(dir) } : {}) };
  const superDb = { ...common, name: 'postgres', migrator_user: 'kordrun_super', migrator_password_file: files.super, app_user: 'kordrun_super', app_password_file: files.super };
  const dashboardPassword = dashboard ? randomBytes(24).toString('hex') : null;
  const root = await connect(superDb, 'migrator');
  try {
    await root.query("CREATE ROLE kordrun_migrator LOGIN PASSWORD '" + migratorPassword + "'");
    await root.query("CREATE ROLE kordrun_app LOGIN PASSWORD '" + appPassword + "'");
    if (dashboard) await root.query("CREATE ROLE dashboard_reader LOGIN PASSWORD '" + dashboardPassword + "'");
    await root.query('CREATE DATABASE kordrun_test_db OWNER kordrun_migrator');
    await root.query('REVOKE CREATE ON DATABASE kordrun_test_db FROM PUBLIC');
  } finally { await root.end().catch(() => {}); }
  const database = { ...common, name: 'kordrun_test_db', migrator_user: 'kordrun_migrator', migrator_password_file: files.migrator, app_user: 'kordrun_app', app_password_file: files.app };
  const rootDb = await connect({ ...superDb, name: 'kordrun_test_db' }, 'migrator');
  try {
    await rootDb.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
    await rootDb.query('GRANT CONNECT ON DATABASE kordrun_test_db TO kordrun_app');
  } finally { await rootDb.end().catch(() => {}); }
  return { dir, database, stop, dashboardPassword };
}
const certificate_ca = dir => join(dir, 'server.crt');

/**
 * fetch on its own connection, which the service closes after the response (`connection: close`). The tests run CLI commands
 * with spawnSync, which blocks this event loop past the service's idle keep-alive close (keepAliveTimeout 5 s plus the 1 s
 * buffer); undici's idle timer only advances while the loop runs and the service's FIN is only read when it runs, so a pooled
 * socket closed during the block would be written to and reset (ECONNRESET), and a POST cannot be retried safely. Without
 * idle pooled sockets nothing stale is ever reused, so no request is retried and no reset is hidden.
 */
export async function fetchRetrySocket(url, init = {}) {
  // new Headers accepts a plain object, an array of pairs and a Headers instance alike; a spread would drop entries of the last two.
  const headers = new Headers(init.headers);
  headers.set('connection', 'close');
  return fetch(url, { ...init, headers });
}

/**
 * Starts (or selects) the PostgreSQL environment for one test file. Returns { skip } when unavailable.
 * The returned context owns a fresh kordrun_test_<hex> schema; call `await ctx.teardown()` in `after()`.
 */
export async function setupPostgres({ tls = false, dashboard = false } = {}) {
  if (!loadPg()) return unavailable('service dependencies not installed (run `npm ci --ignore-scripts --prefix service`).');
  // Creating a dashboard login is a cluster-wide operation. Never touch a supplied server for these tests.
  const suppliedFile = dashboard ? null : process.env.KORDRUN_TEST_PG_CENTRAL_FILE;
  let dashboardPool;
  let database, scratch, stopCluster = () => {}, supplied = false, centralFile;
  scratch = mkdtempSync(join(tmpdir(), 'kordrun-pgtest-'));
  const cleanups = [];
  const cleanupAll = async () => { for (const fn of cleanups.splice(0).reverse()) await Promise.resolve().then(fn).catch(() => {}); };
  try {
    if (suppliedFile) {
      supplied = true;
      database = readDevFile(suppliedFile);
      if (isPilotDatabase(database.name)) throw new Error('Supplied-server tests refuse the pilot database; point KORDRUN_TEST_PG_CENTRAL_FILE at a file for the development database.');
      centralFile = suppliedFile;
    } else {
      const bin = locateBinDir();
      if (!bin) { rmSync(scratch, { recursive: true, force: true }); return unavailable('no PostgreSQL server binaries (set KORDRUN_TEST_PG_BIN, or KORDRUN_TEST_PG_CENTRAL_FILE for a supplied server).'); }
      const cluster = await startCluster(bin, { tls, dashboard });
      if (cluster.skip) { rmSync(scratch, { recursive: true, force: true }); return cluster; }
      database = cluster.database;
      stopCluster = cluster.stop;
      cleanups.push(stopCluster);
      if (dashboard) {
        const { createPool } = await import('../service/lib/db.mjs');
        const passwordFile = join(scratch, 'dashboard.pass');
        writeFileSync(passwordFile, cluster.dashboardPassword, { mode: 0o600 });
        dashboardPool = await createPool({ ...database, app_user: 'dashboard_reader', app_password_file: passwordFile },
          'app', { readPassword });
        cleanups.push(() => dashboardPool.end());
      }
      centralFile = join(scratch, 'audit-central.json');
      writeFileSync(centralFile, JSON.stringify({ schema_version: 1, database }, null, 2), { mode: 0o600 });
    }
    const schema = 'kordrun_test_' + randomBytes(6).toString('hex');
    const admin = await connect(database, 'migrator');
    cleanups.push(() => admin.end());
    if (supplied) {
      const current = (await admin.query('SELECT current_database() AS name')).rows[0].name;
      if (isPilotDatabase(current)) throw new Error('Supplied-server tests refuse the pilot database; the connection reached it and nothing was created.');
    }
    await precondition(database, admin);
    if (supplied) await sweepStale(admin);
    await admin.query('CREATE SCHEMA ' + quote(schema));
    await admin.query('COMMENT ON SCHEMA ' + quote(schema) + " IS 'kordrun-test-run " + new Date().toISOString() + "'");
    let dropped = false;
    const dropSync = () => {
      if (dropped || !supplied) return;
      dropped = true;
      spawnSync(process.execPath, ['--input-type=module', '-e',
        'import(process.argv[1]).then(m => m.dropSchemaStandalone(process.argv[2], process.argv[3])).then(() => process.exit(0), () => process.exit(1))',
        pathToFileURL(fileURLToPath(import.meta.url)).href, suppliedFile, schema], { env: scrubPgEnv(process.env), stdio: 'ignore', timeout: 30000 });
    };
    process.once('exit', dropSync);
    const onSignal = () => process.exit(130);
    process.once('SIGINT', onSignal);
    process.once('SIGTERM', onSignal);
    cleanups.push(async () => {
      if (!dropped) { dropped = true; await admin.query('DROP SCHEMA IF EXISTS ' + quote(schema) + ' CASCADE').catch(() => {}); }
      process.off('exit', dropSync); process.off('SIGINT', onSignal); process.off('SIGTERM', onSignal);
    });
    const ctx = {
      mode: supplied ? 'supplied' : 'cluster', schema, tls, centralFile, scratch, database, dashboardPool,
      /** Runs SQL as the migrator (admin) or the app role; the role connection is opened and closed per call. */
      async query(sql, params = [], role = 'migrator') {
        if (role === 'migrator') return admin.query(sql, params);
        const client = await connect(database, role);
        try { return await client.query(sql, params); } finally { await client.end().catch(() => {}); }
      },
      connect: role => connect(database, role),
      /** Environment for service/runtime children: no PG*, the test guard, and this harness's central file. */
      childEnv(extra = {}) {
        return { ...scrubPgEnv(process.env), KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_AUDIT_CENTRAL_FILE: centralFile, ...extra };
      },
      /** Runs the service CLI synchronously; stdout and stderr are returned (they must contain no settings). */
      cli(args, { env = {}, input } = {}) {
        const result = spawnSync(process.execPath, [SERVICE_BIN, ...args, ...(args.includes('--schema') ? [] : ['--schema', schema])], { env: ctx.childEnv(env), encoding: 'utf8', input, timeout: 120000 });
        return { status: result.status, stdout: result.stdout ?? '', stderr: result.stderr ?? '' };
      },
      migrate() { return ctx.cli(['migrate']); },
      /** Starts `serve` on a free loopback port; resolves { url, port, stop(), logs() }. */
      async serve({ env = {}, extraArgs = [] } = {}) {
        const port = await freePort();
        const child = spawn(process.execPath, [SERVICE_BIN, 'serve', '--schema', schema, '--listen-host', '127.0.0.1', '--listen-port', String(port), ...extraArgs],
          { env: ctx.childEnv(env), stdio: ['ignore', 'pipe', 'pipe'] });
        let out = '', err = '';
        child.stdout.on('data', chunk => { out += chunk; });
        child.stderr.on('data', chunk => { err += chunk; });
        const stop = () => new Promise(done => { if (child.exitCode !== null) return done(); child.once('exit', () => done()); child.kill(); setTimeout(() => { child.kill('SIGKILL'); done(); }, 5000).unref(); });
        cleanups.push(stop);
        if (!(await waitForPort(port, 30000, child))) { await stop(); throw new Error('The service did not start listening (exit ' + child.exitCode + '): ' + err.split('\n').slice(0, 2).join(' ').slice(0, 300)); }
        return { port, url: 'http://127.0.0.1:' + port, stop, logs: () => ({ stdout: out, stderr: err }), exited: () => child.exitCode !== null };
      },
      async teardown() { await cleanupAll(); rmSync(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); },
    };
    return ctx;
  } catch (error) {
    await cleanupAll();
    rmSync(scratch, { recursive: true, force: true });
    throw error;
  }
}

/** Standalone schema drop used by the synchronous exit handler (supplied mode only; refuses anything but harness schemas). */
export async function dropSchemaStandalone(centralFile, schema) {
  const database = readDevFile(centralFile);
  if (isPilotDatabase(database.name)) throw new Error('refused');
  const admin = await connect(database, 'migrator');
  try { await admin.query('DROP SCHEMA IF EXISTS ' + quote(schema) + ' CASCADE'); } finally { await admin.end().catch(() => {}); }
}

/** A temporary audit-central.json for runtime clients (no secrets): sync_dir, credential_dir, service_url, optional ca_file. */
export function writeRuntimeCentralFile(dir, { syncDir, credentialDir, serviceUrl, caFile } = {}) {
  mkdirSync(dir, { recursive: true });
  const path = join(dir, 'audit-central.json');
  const body = { schema_version: 1, ...(syncDir ? { sync_dir: syncDir } : {}), ...(credentialDir ? { credential_dir: credentialDir } : {}),
    ...(serviceUrl ? { service_url: serviceUrl } : {}), ...(caFile ? { ca_file: caFile } : {}) };
  writeFileSync(path, JSON.stringify(body, null, 2));
  return path;
}

// ---------------------------------------------------------------------------------------------------------------------
// Shared helpers of the end-to-end files: a central project (repository, runtime client settings, credential) and an async runtime.

/** Environment that makes a runtime child believe it is `days` days in the past (negative) or future (see tests/fake-clock.mjs). */
export const clockOffset = days => ({ NODE_OPTIONS: '--import ' + pathToFileURL(join(REPO_ROOT, 'tests', 'fake-clock.mjs')).href, KORDRUN_TEST_CLOCK_OFFSET_DAYS: String(days) });

const RUNTIME_FILE = join(REPO_ROOT, 'tools', 'workflow', 'plugin-runtime.mjs');

/** Runs the runtime CLI as a child process without blocking this process (the service answers from other children). */
export function runtimeAsync(project, args, { env = {}, input, cwd = project.root, timeoutMs = 180000 } = {}) {
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [RUNTIME_FILE, ...args], { cwd, env: { ...project.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    // A bound, so a process that keeps the pipes open fails this call instead of hanging the whole test file (decision 009).
    const timer = setTimeout(() => { stderr += '\n[runtimeAsync] killed after ' + timeoutMs + ' ms'; child.kill(); }, timeoutMs);
    child.on('close', status => { clearTimeout(timer); resolvePromise({ status, stdout, stderr, out: stdout + '\n' + stderr }); });
    child.stdin.end(input ?? '');
  });
}

/**
 * A central project for the e2e files: a fixture repository whose config opts in (version 3, audit.storage central), a temporary
 * audit-central.json for the runtime (sync_dir, credential_dir, service_url only), and a credential issued by the service CLI.
 * `ctx` is a setupPostgres() context; `service` is the running service ({ url }); `fixtures` is tests/runtime-fixtures.mjs.
 */
export async function centralProject(t, ctx, service, fixtures, { projectId, name, summary = true, collectorHome = null } = {}) {
  const { createProject, defaultConfig, mergeConfig } = fixtures;
  const { tempDir } = await import('./config-fixtures.mjs');
  const dir = tempDir(t, 'kordrun-e2e-');
  const syncDir = join(dir, 'sync store'), credDir = join(dir, 'credentials');
  mkdirSync(credDir, { recursive: true });
  const credentialFile = join(credDir, projectId + '.json');
  const issued = ctx.cli(['credential', 'issue', '--project', projectId, '--label', 'e2e ' + name, '--out', credentialFile]);
  if (issued.status !== 0) throw new Error('credential issue failed (exit ' + issued.status + ').');
  const centralFile = join(dir, 'audit-central.json');
  let currentUrl = service.url;
  const setUrl = url => { currentUrl = url; writeFileSync(centralFile, JSON.stringify({ schema_version: 1, sync_dir: syncDir, credential_dir: credDir, service_url: url })); };
  setUrl(service.url);
  const config = mergeConfig({ ...defaultConfig(), schema_version: 3, audit: { storage: 'central', summary } }, { project: { id: projectId, name } });
  const p = createProject(t, { config, name });
  const env = { KORDRUN_AUDIT_CENTRAL_FILE: centralFile, ...(collectorHome ? { KORDRUN_AUDIT_HOME: collectorHome } : {}) };
  const credential = JSON.parse(readFileSync(credentialFile, 'utf8')).credential;
  const w = {
    p, dir, syncDir, centralFile, setUrl, token: credential, projectId, projectDir: join(syncDir, 'projects', projectId),
    rt: (args, options = {}) => runtimeAsync(p, args, { ...options, env: { ...env, ...(options.env ?? {}) } }),
    async start(slug, extra = [], options = {}) {
      const run = await w.rt(['start', slug, '--prompt-file', p.prompt, ...extra], options);
      if (run.status !== 0) throw new Error('start failed: ' + run.out.slice(0, 500));
      const started = JSON.parse(run.stdout);
      w.taskPath = started.taskPath;
      w.taskId = started.taskPath.split('/').at(-1);
      w.tree = join(w.projectDir, 'tree', ...started.taskPath.split('/'));
      w.scratch = started.audit.scratch_dir;
      return started;
    },
    /** Writes a file below the task directory in the audit tree. */
    put(rel, content) {
      const target = join(w.tree, ...rel.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    },
    async record(input) {
      mkdirSync(w.scratch, { recursive: true });
      const file = join(w.scratch, 'input-' + randomBytes(4).toString('hex') + '.json');
      writeFileSync(file, JSON.stringify(input));
      return w.rt(['record', w.taskPath, '--input', file, '--adopt-legacy']);
    },
    auditId: () => JSON.parse(readFileSync(join(w.projectDir, 'index', w.taskId + '.json'), 'utf8')).audit_id,
    async api(path, { token = w.token, project = projectId } = {}) {
      const response = await fetchRetrySocket(currentUrl.replace(/\/$/, '') + '/v1/projects/' + project + path, { headers: { authorization: 'Bearer ' + token } });
      const bytes = Buffer.from(await response.arrayBuffer());
      let body = null;
      if (/json/.test(response.headers.get('content-type') ?? '')) { try { body = JSON.parse(bytes.toString('utf8')); } catch { body = null; } }
      return { status: response.status, bytes, body, text: bytes.toString('utf8'), headers: response.headers };
    },
    gitStatus: () => p.gitTry('status', '--porcelain', '--ignored', '--untracked-files=all').stdout.split('\n').filter(Boolean),
  };
  return w;
}
