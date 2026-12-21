// The audit store schema against real PostgreSQL (plan revision 005 section 7.2, criteria 2 to 4): migrate/--status through the service
// command, checksums, role_checks, idempotence, drift refusal, the per-schema isolation and the denial matrix for the app role and
// the append-only triggers. Real-PostgreSQL files skip locally without a server; KORDRUN_TEST_PG=require turns skips into failures.
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { isPilotDatabase, setupPostgres } from './pg-harness.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const TEMPLATE = join(root, 'service', 'migrations', '0001_audit_store.sql');

// ---------------------------------------------------------------------------------------------------------------------
// Harness safety (no connection is made)

test('the harness refuses the pilot database name before connecting, in every spelling', async t => {
  assert.equal(isPilotDatabase('kordrun'), true);
  for (const name of [' Kordrun ', 'KORDRUN', '', '   ', undefined, null]) assert.equal(isPilotDatabase(name), true, JSON.stringify(name));
  for (const name of ['kordrun_dev', 'kordrun_test_db', 'kordrun2']) assert.equal(isPilotDatabase(name), false, name);
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-harness-refusal-'));
  const saved = process.env.KORDRUN_TEST_PG_CENTRAL_FILE, savedMode = process.env.KORDRUN_TEST_PG;
  t.after(() => {
    if (saved === undefined) delete process.env.KORDRUN_TEST_PG_CENTRAL_FILE; else process.env.KORDRUN_TEST_PG_CENTRAL_FILE = saved;
    if (savedMode === undefined) delete process.env.KORDRUN_TEST_PG; else process.env.KORDRUN_TEST_PG = savedMode;
    rmSync(dir, { recursive: true, force: true });
  });
  // A host that cannot be reached: if the harness tried to connect, the error would be a connection error instead of the refusal.
  for (const name of ['kordrun', ' KORDRUN ']) {
    const file = join(dir, 'central.json');
    writeFileSync(file, JSON.stringify({ schema_version: 1, database: { host: '203.0.113.1', port: 1, name, sslmode: 'disable', migrator_user: 'm', migrator_password_file: join(dir, 'm'), app_user: 'a', app_password_file: join(dir, 'a') } }));
    process.env.KORDRUN_TEST_PG_CENTRAL_FILE = file;
    delete process.env.KORDRUN_TEST_PG;
    try {
      const attempt = await setupPostgres();
      if (attempt.skip) { t.skip(attempt.skip); return; }
      assert.fail('the pilot database must be refused');
    } catch (error) {
      if (/service dependencies not installed/.test(error.message)) { t.skip('pg is not installed'); return; }
      assert.match(error.message, /refuse the pilot database/);
      assert.ok(!error.message.includes('203.0.113.1'), 'no host in the message');
    }
  }
});

test('the settings matcher flags the port only as a whole number, never inside a checksum, and still matches substrings for the other values (no PostgreSQL)', () => {
  const checksums = ['38f65c01a8f92d6a756bc50883304a5b5fcedcfc3ef143fbc9a783aa3d16bc44', '78f4ae3807b597450f861e8a24ebdd84a44499e8f055b32e13351196787009aa'];
  // Ports that occur inside the fixed migration checksums.
  for (const port of ['50883', '59745', '51196']) {
    const printed = JSON.stringify({ pending: checksums.map((checksum, index) => ({ version: index + 1, checksum })) });
    assert.ok(printed.includes(port), 'the fixture checksums contain ' + port);
    assert.equal(mentionsSetting(printed, port), false, port + ' inside a checksum is not the port');
    assert.equal(mentionsSetting(printed, Number(port)), false, 'a numeric setting value behaves the same');
    for (const printedPort of ['{"port": ' + port + '}', '{"port":' + port + ',"x":1}', 'connect to 127.0.0.1:' + port + ' failed', port, 'port ' + port + '\n', '[' + port + ']'])
      assert.equal(mentionsSetting(printedPort, port), true, printedPort);
    assert.equal(mentionsSetting('a' + port, port), false, 'preceded by a letter');
    assert.equal(mentionsSetting(port + 'b', port), false, 'followed by a letter');
    assert.equal(mentionsSetting('1' + port, port), false, 'preceded by a digit');
    assert.equal(mentionsSetting(port + '7', port), false, 'followed by a digit');
    // A checksum and a real port mention in one text: the mention is still found.
    assert.equal(mentionsSetting(printed + ' port=' + port, port), true);
  }
  // The other settings keep substring matching.
  assert.equal(mentionsSetting('connected to db-audit_test as migrator_x', 'audit_test'), true);
  assert.equal(mentionsSetting('/tmp/pw/migrator.password', '/tmp/pw/migrator.password'), true);
  assert.equal(mentionsSetting('nothing here', 'audit_test'), false);
});

// ---------------------------------------------------------------------------------------------------------------------
// Real PostgreSQL

const pg = await setupPostgres();
const skip = pg.skip ? pg.skip : false;
after(async () => { if (!pg.skip) await pg.teardown(); });

const json = text => { try { return JSON.parse(text); } catch { assert.fail('stdout is one JSON object: ' + String(text).slice(0, 300)); } };
const settingsStrings = () => [pg.database.host, pg.database.name, pg.database.migrator_user, pg.database.app_user, pg.database.migrator_password_file, pg.database.app_password_file, String(pg.database.port)]
  .filter(value => value && String(value).length > 3);
/**
 * Whether a printed text contains a configured value. Names, hosts and file paths are matched as substrings; a numeric value (the random
 * port) only as a whole number, not preceded or followed by a letter or digit, because the fixed migration checksums (hex) can contain any
 * run of digits.
 */
export function mentionsSetting(text, value) {
  const item = String(value);
  if (!/^[0-9]+$/.test(item)) return text.includes(item);
  return new RegExp('(?<![A-Za-z0-9])' + item + '(?![A-Za-z0-9])').test(text);
}
const assertNoSettings = (label, text) => { for (const value of settingsStrings()) assert.ok(!mentionsSetting(text, value), label + ' printed a configured value'); };


test('the migration template checksum is the sha256-utf8-lf-v1 of the template file', { skip }, () => {
  const status = pg.cli(['migrate', '--status']);
  assert.equal(status.status, 0, status.stderr.slice(0, 400));
  const out = json(status.stdout);
  assert.equal(out.checksum_algorithm, 'sha256-utf8-lf-v1');
  assert.equal(out.schema, pg.schema);
  assert.equal(out.schema_present, false, 'the harness schema has no migration history yet');
  assert.equal(out.pending.length, 4);
  assert.equal(out.pending[3].version, 4);
  assert.equal(out.pending[2].version, 3);
  assert.equal(out.pending[1].version, 2);
  assert.equal(out.pending[0].version, 1);
  assert.equal(out.pending[0].checksum, sha256Utf8Lf(readFileSync(TEMPLATE)));
});

test('migrate --status changes nothing, prints no settings, and passes every role check', { skip }, async () => {
  const before = (await pg.query('SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1', [pg.schema])).rows[0].n;
  const status = pg.cli(['migrate', '--status']);
  assert.equal(status.status, 0, status.stderr.slice(0, 400));
  assertNoSettings('status stdout', status.stdout);
  assertNoSettings('status stderr', status.stderr);
  const out = json(status.stdout);
  const ids = out.role_checks.map(item => item.id);
  for (const id of ['server-version', 'migrator-create-database', 'app-role-exists', 'app-not-superuser', 'app-can-connect', 'app-no-create-database', 'app-no-create-schema', 'app-not-member-of-migrator', 'app-no-create-public']) {
    assert.ok(ids.includes(id), 'role check ' + id);
  }
  for (const item of out.role_checks) {
    if (item.id === 'connection-encrypted' && pg.database.sslmode === 'disable') assert.equal(item.status, 'fail', 'an unencrypted connection is reported');
    else assert.equal(item.status, 'pass', item.id);
  }
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM information_schema.tables WHERE table_schema = $1', [pg.schema])).rows[0].n, before, '--status created nothing');
});

test('migrate applies the template into the chosen schema only, is idempotent, and records the checksum', { skip }, async () => {
  const first = pg.migrate();
  assert.equal(first.status, 0, first.stderr.slice(0, 600));
  assertNoSettings('migrate stdout', first.stdout);
  assertNoSettings('migrate stderr', first.stderr);
  const out = json(first.stdout);
  assert.equal(out.applied_now.length, 4);
  assert.equal(out.applied_now[0].checksum, sha256Utf8Lf(readFileSync(TEMPLATE)));
  const again = pg.migrate();
  assert.equal(again.status, 0);
  assert.deepEqual(json(again.stdout).applied_now, []);
  const rows = (await pg.query('SELECT version, name, checksum, checksum_algorithm FROM ' + pg.schema + '.schema_migrations ORDER BY version')).rows;
  assert.equal(rows.length, 4);
  assert.equal(rows[0].checksum, sha256Utf8Lf(readFileSync(TEMPLATE)));
  assert.equal(rows[0].checksum_algorithm, 'sha256-utf8-lf-v1');
  const status = json(pg.cli(['migrate', '--status']).stdout);
  assert.deepEqual(status.pending, []);
  assert.equal(status.applied.length, 4);
  // Nothing leaked into other schemas: the audit tables exist only in the per-file schema.
  const tables = (await pg.query("SELECT table_schema FROM information_schema.tables WHERE table_name = 'records' AND table_schema NOT IN ('pg_catalog', 'information_schema')")).rows.map(row => row.table_schema);
  assert.deepEqual(tables, [pg.schema]);
});

test('migrations in different schemas do not block each other (the lock key derives from the schema name)', { skip }, async () => {
  const other = 'kordrun_test_' + 'ab'.repeat(6);
  await pg.query('CREATE SCHEMA ' + other);
  try {
    const run = pg.cli(['migrate', '--schema', other]);
    assert.equal(run.status, 0, run.stderr.slice(0, 400));
    assert.equal(json(run.stdout).schema, other);
  } finally { await pg.query('DROP SCHEMA IF EXISTS ' + other + ' CASCADE'); }
});

test('upgrading a v1 schema preserves an existing project key as a sync credential', { skip }, async () => {
  const schema = 'kordrun_test_' + randomBytes(6).toString('hex');
  await pg.query('CREATE SCHEMA ' + schema);
  try {
    const app = '"' + pg.database.app_user.replaceAll('"', '""') + '"';
    await pg.query(`CREATE TABLE ${schema}.schema_migrations (
      version integer PRIMARY KEY, name text NOT NULL, checksum text NOT NULL, applied_at timestamptz DEFAULT now())`);
    const template = readFileSync(TEMPLATE);
    await pg.query(template.toString('utf8').replaceAll('{{schema}}', schema).replaceAll('{{app_role}}', () => app));
    await pg.query(`INSERT INTO ${schema}.schema_migrations (version, name, checksum) VALUES (1, 'audit_store', $1)`,
      [sha256Utf8Lf(template)]);
    await pg.query(`INSERT INTO ${schema}.projects (key) VALUES ('before-upgrade')`);
    await pg.query(`INSERT INTO ${schema}.api_credentials (project_id, key_id, secret_sha256, label)
      SELECT id, repeat('a',16), repeat('b',64), 'existing' FROM ${schema}.projects`);
    const result = pg.cli(['migrate', '--schema', schema]);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(json(result.stdout).applied_now.map(m => m.version), [2, 3, 4]);
    const rows = (await pg.query(`SELECT key_id, secret_sha256, scope FROM ${schema}.api_credentials`, [], 'app')).rows;
    assert.deepEqual(rows, [{ key_id: 'a'.repeat(16), secret_sha256: 'b'.repeat(64), scope: 'sync' }]);
  } finally { await pg.query('DROP SCHEMA ' + schema + ' CASCADE'); }
});

test('the schema name flag is validated', { skip }, () => {
  for (const name of ['Bad-Name', 'a b', '1abc', 'x'.repeat(64), 'public; drop']) {
    const run = pg.cli(['migrate', '--status', '--schema', name]);
    assert.equal(run.status, 3, name);
    assertNoSettings('refusal', run.stdout + run.stderr);
  }
});

test('migrate refuses a changed applied migration (drift) and applies nothing', { skip }, async () => {
  // schema_migrations is not append-only guarded by a trigger; alter its recorded checksum the way a hand edit would.
  const original = (await pg.query('SELECT checksum FROM ' + pg.schema + '.schema_migrations WHERE version = 1')).rows[0].checksum;
  try {
    await pg.query('UPDATE ' + pg.schema + '.schema_migrations SET checksum = $1 WHERE version = 1', ['0'.repeat(64)]);
    const run = pg.migrate();
    assert.equal(run.status, 3, run.stderr.slice(0, 300));
    assertNoSettings('drift refusal', run.stdout + run.stderr);
    const status = pg.cli(['migrate', '--status']);
    assert.notEqual(json(status.stdout).problems.length, 0, 'status reports the problem');
  } finally {
    await pg.query('UPDATE ' + pg.schema + '.schema_migrations SET checksum = $1 WHERE version = 1', [original]);
  }
  assert.equal(pg.migrate().status, 0, 'the restored history is accepted again');
});

// ---------------------------------------------------------------------------------------------------------------------
// Denials (criteria 3 and 4)

const sqlstate = async (promise) => { try { await promise; return null; } catch (error) { return error.code ?? error.message; } };

test('the app role can read everything and insert only into the ingestion tables', { skip }, async () => {
  const S = pg.schema;
  for (const table of ['projects', 'api_credentials', 'api_credential_revocations', 'machines', 'ingestion_batches', 'tasks', 'follow_ups', 'sessions', 'workers', 'documents', 'document_revisions', 'records', 'dispatches', 'requests', 'schema_migrations']) {
    assert.equal((await pg.query('SELECT count(*)::int AS n FROM ' + S + '.' + table, [], 'app')).rows[0].n >= 0, true, 'SELECT ' + table);
  }
  assert.equal(await sqlstate(pg.query('INSERT INTO ' + S + ".projects (key) VALUES ('app-made')", [], 'app')), '42501', 'the app role cannot create projects');
  assert.equal(await sqlstate(pg.query('INSERT INTO ' + S + ".api_credentials (project_id) VALUES (gen_random_uuid())", [], 'app')), '42501', 'the app role cannot mint credentials');
});

test('the app role gets 42501 on DDL, UPDATE, DELETE and TRUNCATE inside the audit schema', { skip }, async () => {
  const S = pg.schema;
  await pg.query('INSERT INTO ' + S + ".projects (key) VALUES ('denials')");
  const statements = [
    'CREATE TABLE ' + S + '.evil (id int)', 'ALTER TABLE ' + S + '.projects ADD COLUMN evil int', 'DROP TABLE ' + S + '.projects', 'CREATE INDEX evil_idx ON ' + S + '.projects (key)',
    'CREATE SCHEMA evil_schema', 'CREATE FUNCTION ' + S + '.evil() RETURNS int LANGUAGE sql AS $$ SELECT 1 $$', 'DROP SCHEMA ' + S + ' CASCADE',
    'UPDATE ' + S + ".projects SET key = 'x'", 'DELETE FROM ' + S + '.projects', 'TRUNCATE ' + S + '.projects', 'UPDATE ' + S + '.records SET recorded_at = now()',
    'DELETE FROM ' + S + '.documents', 'TRUNCATE ' + S + '.requests', 'DROP TRIGGER projects_append_only ON ' + S + '.projects',
  ];
  for (const sql of statements) {
    const code = await sqlstate(pg.query(sql, [], 'app'));
    assert.equal(code, '42501', sql + ' -> ' + code);
  }
});

test('a GRANT by the app role changes nothing: PostgreSQL only warns when the grantor lacks the privilege', { skip }, async () => {
  const S = pg.schema;
  await pg.query('GRANT ALL ON ' + S + '.projects TO PUBLIC', [], 'app').catch(() => {});
  const has = async (grantee, privilege) => (await pg.query('SELECT has_table_privilege($1, $2, $3) AS ok', [grantee, S + '.projects', privilege])).rows[0].ok;
  for (const privilege of ['UPDATE', 'DELETE', 'TRUNCATE', 'INSERT', 'REFERENCES', 'TRIGGER']) {
    assert.equal(await has('public', privilege), false, 'PUBLIC has ' + privilege);
    assert.equal(await has(pg.database.app_user, privilege), false, 'the app role has ' + privilege);
  }
});

test('the append-only triggers block UPDATE, DELETE and TRUNCATE for the migrator too (P0001)', { skip }, async () => {
  const S = pg.schema;
  for (const sql of ['UPDATE ' + S + ".projects SET key = 'changed'", 'DELETE FROM ' + S + '.projects', 'TRUNCATE ' + S + '.requests']) {
    assert.equal(await sqlstate(pg.query(sql)), 'P0001', sql);
  }
  // A table that a foreign key references cannot be truncated at all (0A000); the trigger or the key still keeps the rows.
  assert.ok(['0A000', 'P0001'].includes(await sqlstate(pg.query('TRUNCATE ' + S + '.projects'))));
  assert.equal((await pg.query('SELECT count(*)::int AS n FROM ' + S + ".projects WHERE key = 'denials'")).rows[0].n, 1, 'the row survived');
});

test('the app role cannot create objects in schema public, and cannot create schemas or objects in the database', { skip }, async () => {
  assert.equal(await sqlstate(pg.query('CREATE TABLE public.kordrun_app_made (id int)', [], 'app')), '42501');
  assert.equal(await sqlstate(pg.query('CREATE SCHEMA kordrun_app_made_schema', [], 'app')), '42501');
  const reachable = (await pg.query("SELECT has_schema_privilege($1, 'public', 'CREATE') AS ok", [pg.database.app_user])).rows[0].ok;
  assert.equal(reachable, false);
  const status = json(pg.cli(['migrate', '--status']).stdout);
  assert.equal(status.role_checks.find(item => item.id === 'app-no-create-public').status, 'pass');
});

test('the app role has no UPDATE, DELETE, TRUNCATE, REFERENCES or TRIGGER privilege on any audit table, and no CREATE on the schema', { skip }, async () => {
  const S = pg.schema;
  const { rows } = await pg.query("SELECT table_name, privilege_type FROM information_schema.role_table_grants WHERE grantee = $1 AND table_schema = $2", [pg.database.app_user, S]);
  const allowed = new Set(['SELECT', 'INSERT']);
  assert.deepEqual(rows.filter(row => !allowed.has(row.privilege_type)), []);
  assert.equal((await pg.query("SELECT has_schema_privilege($1, $2, 'CREATE') AS ok", [pg.database.app_user, S])).rows[0].ok, false);
  assert.equal((await pg.query("SELECT has_schema_privilege($1, $2, 'USAGE') AS ok", [pg.database.app_user, S])).rows[0].ok, true);
  assert.equal((await pg.query("SELECT has_schema_privilege('public', $1, 'USAGE') AS ok", [S])).rows[0].ok, false, 'PUBLIC has no access to the audit schema');
});

test('the audit tables carry the plan columns: no search column, and separate configured, requested and observed model and effort', { skip }, async () => {
  const columns = async table => (await pg.query('SELECT column_name FROM information_schema.columns WHERE table_schema = $1 AND table_name = $2', [pg.schema, table])).rows.map(row => row.column_name);
  const all = [];
  for (const table of ['projects', 'tasks', 'documents', 'document_revisions', 'records', 'dispatches', 'requests']) all.push(...(await columns(table)));
  assert.ok(!all.includes('search'), 'search lives in the derived search_* tables (migration 0003), never as a column of an evidence table');
  const requests = await columns('requests');
  for (const name of ['configured_model', 'configured_effort', 'requested_model', 'requested_effort', 'observed_model', 'observed_effort', 'input_tokens', 'output_tokens', 'cache_read_tokens', 'cache_write_tokens', 'ingested_at']) {
    assert.ok(requests.includes(name), 'requests.' + name);
  }
  const nullable = (await pg.query("SELECT column_name, is_nullable FROM information_schema.columns WHERE table_schema = $1 AND table_name = 'requests' AND column_name = ANY($2)", [pg.schema, ['input_tokens', 'output_tokens', 'observed_model']])).rows;
  for (const row of nullable) assert.equal(row.is_nullable, 'YES', row.column_name + ' is NULL when unknown');
});

test('F4: a task slug is not unique; the audit ID is the identity, and slug lookups use a plain index', { skip }, async () => {
  const unique = (await pg.query(`SELECT c.conname, pg_get_constraintdef(c.oid) AS def FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid JOIN pg_namespace n ON n.oid = t.relnamespace
    WHERE n.nspname = $1 AND t.relname = 'tasks' AND c.contype IN ('u', 'p')`, [pg.schema])).rows;
  for (const row of unique) assert.ok(!/slug/.test(row.def), 'no unique or primary key constraint involves the slug: ' + row.conname + ' ' + row.def);
  const uniqueIndexes = (await pg.query(`SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = 'tasks' AND indexdef ILIKE 'CREATE UNIQUE%'`, [pg.schema])).rows;
  for (const row of uniqueIndexes) assert.ok(!/slug/.test(row.indexdef), 'no unique index involves the slug: ' + row.indexdef);
  const lookup = (await pg.query(`SELECT indexdef FROM pg_indexes WHERE schemaname = $1 AND tablename = 'tasks' AND indexdef ILIKE '%slug%'`, [pg.schema])).rows;
  assert.ok(lookup.length >= 1 && lookup.every(row => !/UNIQUE/i.test(row.indexdef)), 'a non-unique slug index serves the lookups');
});
