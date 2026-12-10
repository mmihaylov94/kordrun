// Migrations: templates with {{schema}} and {{app_role}}, checksums over the template (sha256-utf8-lf-v1),
// schema_migrations inside the target schema, one transaction per migration under a schema-derived advisory lock.
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { sha256Utf8Lf } from '../../tools/workflow/audit-hash.mjs';
import { CommandError } from './errors.mjs';
import { advisoryXactLock, quoteIdent, transaction } from './db.mjs';
import { validateSchemaName } from './config.mjs';

export const MIGRATIONS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
export const CHECKSUM_ALGORITHM = 'sha256-utf8-lf-v1';
const FILE = /^([0-9]{4})_([a-z0-9_]+)\.sql$/;
const PLACEHOLDER = /\{\{([^{}]*)\}\}/g;
export const MIN_SERVER_VERSION = 130000;
export const migrationLockKey = schema => 'kordrun-migrate:' + schema;

/** The bundled migrations, ascending and contiguous from 1: [{version, name, file, template, checksum}]. */
export function loadMigrations(dir = MIGRATIONS_DIR) {
  const migrations = readdirSync(dir).filter(name => FILE.test(name)).sort().map(file => {
    const [, version, name] = FILE.exec(file);
    const bytes = readFileSync(join(dir, file));
    const checksum = sha256Utf8Lf(bytes);
    if (checksum === null) throw new Error('A migration template is not valid UTF-8.');
    return { version: Number(version), name, file, template: bytes.toString('utf8'), checksum };
  });
  migrations.forEach((migration, index) => {
    if (migration.version !== index + 1) throw new Error('Bundled migrations must be numbered contiguously from 0001.');
  });
  return migrations;
}

/** Substitute {{schema}} and {{app_role}} as double-quoted identifiers; any other placeholder is an error. */
export function renderMigration(template, { schema, appRole }) {
  validateSchemaName(schema);
  if (typeof appRole !== 'string' || !appRole.length || Buffer.byteLength(appRole) > 63 || appRole.includes('\0')) {
    throw new CommandError(3, 'settings-invalid', 'The configured app role name is invalid.');
  }
  return template.replace(PLACEHOLDER, (match, name) => {
    if (name === 'schema') return quoteIdent(schema);
    if (name === 'app_role') return quoteIdent(appRole);
    throw new Error('A migration template has an unknown placeholder.');
  });
}

/** Compare applied rows with the bundled list: {applied, pending, problems[]} (problems: unknown, changed, gap). */
export function compareMigrations(applied, bundled) {
  const problems = [];
  const byVersion = new Map(bundled.map(migration => [migration.version, migration]));
  const sorted = [...applied].sort((a, b) => a.version - b.version);
  sorted.forEach((row, index) => {
    const migration = byVersion.get(row.version);
    if (!migration) problems.push({ code: 'migration-unknown', version: row.version });
    else if (row.checksum !== migration.checksum) problems.push({ code: 'migration-changed', version: row.version });
    if (row.version !== index + 1) problems.push({ code: 'migration-gap', version: row.version });
  });
  const appliedVersions = new Set(sorted.map(row => row.version));
  return {
    applied: sorted.map(row => ({ version: row.version, name: row.name, checksum: row.checksum, applied_at: row.applied_at ?? null })),
    pending: bundled.filter(migration => !appliedVersions.has(migration.version)).map(({ version, name, checksum }) => ({ version, name, checksum })),
    problems,
  };
}

/** Applied rows, or null when the schema or its schema_migrations table does not exist (or is not visible). */
export async function readApplied(client, schema) {
  const exists = await client.query("SELECT to_regclass($1) IS NOT NULL AS present", [quoteIdent(schema) + '.schema_migrations']);
  if (!exists.rows[0].present) return null;
  const rows = await client.query('SELECT version, name, checksum, applied_at FROM ' + quoteIdent(schema) + '.schema_migrations ORDER BY version');
  return rows.rows;
}

/** The service's drift check: every bundled migration applied with the same checksum, nothing unknown. */
export async function checkDrift(client, schema, bundled = loadMigrations()) {
  const applied = await readApplied(client, schema);
  if (applied === null) throw new CommandError(3, 'schema-not-migrated', 'The audit schema is not migrated (run migrate).');
  const comparison = compareMigrations(applied, bundled);
  if (comparison.problems.length || comparison.pending.length) {
    throw new CommandError(3, 'schema-drift', 'The applied migrations differ from the bundled ones.',
      { problems: comparison.problems, pending: comparison.pending.map(item => item.version) });
  }
  return bundled.at(-1)?.version ?? 0;
}

async function databaseFacts(client) {
  const result = await client.query(`SELECT current_database() AS database, current_setting('server_version_num')::int AS server_version_num,
      pg_has_role(current_user, d.datdba, 'MEMBER') AS owns_database, has_database_privilege(current_database()::text, 'CREATE') AS create_database,
      COALESCE((SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()), false) AS encrypted
    FROM pg_database d WHERE d.datname = current_database()`);
  return result.rows[0];
}

/** Read-only role preflight: [{id, status: 'pass'|'fail', label}]; labels only, no names or settings. */
export async function roleChecks(client, { schema, appRole }) {
  const facts = await databaseFacts(client);
  const checks = [];
  const add = (id, pass, label) => checks.push({ id, status: pass ? 'pass' : 'fail', label });
  add('server-version', facts.server_version_num >= MIN_SERVER_VERSION, 'The configured server is PostgreSQL 13 or later.');
  add('connection-encrypted', facts.encrypted === true, 'The connection to the configured database is encrypted.');
  add('migrator-create-database', facts.owns_database || facts.create_database, 'The migrator role owns the configured database or has CREATE on it.');
  const role = (await client.query('SELECT rolsuper FROM pg_roles WHERE rolname = $1', [appRole])).rows[0];
  add('app-role-exists', Boolean(role), 'The app role exists.');
  if (!role) return { checks, facts };
  const app = (await client.query(`SELECT
      has_database_privilege($1::name, current_database()::text, 'CONNECT') AS can_connect,
      has_database_privilege($1::name, current_database()::text, 'CREATE') AS create_database,
      pg_has_role($1::name, current_user, 'MEMBER') AS member_of_migrator,
      (SELECT has_schema_privilege($1::name, n.oid, 'CREATE') OR pg_has_role($1::name, n.nspowner, 'MEMBER') FROM pg_namespace n WHERE n.nspname = $2::name) AS create_schema,
      (SELECT has_schema_privilege($1::name, n.oid, 'CREATE') FROM pg_namespace n WHERE n.nspname = 'public') AS create_public`, [appRole, schema])).rows[0];
  add('app-not-superuser', role.rolsuper === false, 'The app role is not a superuser.');
  add('app-can-connect', app.can_connect === true, 'The app role can connect to the configured database.');
  add('app-no-create-database', app.create_database === false, 'The app role has no CREATE on the configured database.');
  add('app-no-create-schema', app.create_schema !== true, 'The app role has no CREATE on (and does not own) the audit schema.');
  add('app-not-member-of-migrator', app.member_of_migrator === false, 'The app role is not a member of the migrator role.');
  add('app-no-create-public', app.create_public !== true, 'The app role has no CREATE on schema public (PostgreSQL 13/14: REVOKE CREATE ON SCHEMA public FROM PUBLIC).');
  return { checks, facts };
}

function assertDatabase(facts, configuredName) {
  if (facts.database !== configuredName) throw new CommandError(3, 'database-mismatch', 'The connected database is not the configured database.');
}

/** migrate --status: read-only; applied and pending versions, problems and role_checks. */
export async function migrationStatus(pool, { schema, appRole, databaseName, warnings = [] }) {
  const bundled = loadMigrations();
  return transaction(pool, async client => {
    const { checks, facts } = await roleChecks(client, { schema, appRole });
    assertDatabase(facts, databaseName);
    const applied = await readApplied(client, schema);
    const comparison = compareMigrations(applied ?? [], bundled);
    return {
      ok: comparison.problems.length === 0,
      command: 'migrate --status',
      schema,
      checksum_algorithm: CHECKSUM_ALGORITHM,
      schema_present: applied !== null,
      applied: comparison.applied,
      pending: comparison.pending,
      problems: comparison.problems,
      role_checks: checks,
      warnings,
    };
  }, { readOnly: true });
}

/** migrate: apply pending migrations, one transaction each, refusing changed/unknown/gapped history. */
export async function migrate(pool, { schema, appRole, databaseName, warnings = [] }) {
  const bundled = loadMigrations();
  const facts = await transaction(pool, client => databaseFacts(client), { readOnly: true });
  assertDatabase(facts, databaseName);
  if (facts.server_version_num < MIN_SERVER_VERSION) throw new CommandError(3, 'server-too-old', 'The configured server is older than PostgreSQL 13.');
  if (!facts.owns_database && !facts.create_database) {
    throw new CommandError(3, 'migrator-lacks-create', 'The migrator role neither owns the configured database nor has CREATE on it.');
  }
  const appliedNow = [];
  for (;;) {
    const step = await transaction(pool, async client => {
      await advisoryXactLock(client, migrationLockKey(schema));
      const q = quoteIdent(schema);
      await client.query('CREATE SCHEMA IF NOT EXISTS ' + q);
      await client.query('CREATE TABLE IF NOT EXISTS ' + q + `.schema_migrations (
        version integer PRIMARY KEY, name text NOT NULL, checksum text NOT NULL,
        checksum_algorithm text NOT NULL DEFAULT '${CHECKSUM_ALGORITHM}',
        applied_at timestamptz NOT NULL DEFAULT now(), applied_by text NOT NULL DEFAULT current_user)`);
      const comparison = compareMigrations(await readApplied(client, schema) ?? [], bundled);
      if (comparison.problems.length) {
        throw new CommandError(3, 'schema-drift', 'The applied migrations differ from the bundled ones; nothing was applied.', { problems: comparison.problems });
      }
      const next = comparison.pending[0];
      if (!next) return null;
      const migration = bundled.find(item => item.version === next.version);
      await client.query(renderMigration(migration.template, { schema, appRole }));
      await client.query('INSERT INTO ' + q + '.schema_migrations (version, name, checksum) VALUES ($1, $2, $3)',
        [migration.version, migration.name, migration.checksum]);
      return { version: migration.version, name: migration.name, checksum: migration.checksum };
    });
    if (!step) break;
    appliedNow.push(step);
  }
  return { ok: true, command: 'migrate', schema, checksum_algorithm: CHECKSUM_ALGORITHM, applied_now: appliedNow,
    current_version: bundled.at(-1)?.version ?? 0, warnings };
}
