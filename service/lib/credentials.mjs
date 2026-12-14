// Credential administration as the migrator role: issue (token written only to an exclusive --out file),
// revoke (an appended revocation row) and list (key IDs, labels and dates). Secrets and paths are never printed.
import { closeSync, constants, existsSync, fchmodSync, fsyncSync, lstatSync, openSync, unlinkSync, writeSync } from 'node:fs';
import { dirname, isAbsolute } from 'node:path';
import { insideGitRepository } from '../../tools/workflow/audit-central-config.mjs';
import { CommandError } from './errors.mjs';
import { quoteIdent, transaction } from './db.mjs';
import { checkDrift } from './migrate.mjs';
import { credentialFileContent, generateToken, KEY_ID_PATTERN } from './token.mjs';
import { PROJECT_KEY } from './validate.mjs';

const REPOSITORY = /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/;
const text = (value, limit) => typeof value === 'string' && value.trim().length > 0 && value.length <= limit && !value.includes('\0');

/** Validate --out: absolute, not existing, parent is a real directory, outside every Git repository. */
export function checkOutPath(out, platform = process.platform) {
  if (typeof out !== 'string' || !isAbsolute(out)) throw new CommandError(2, 'usage', '--out must be an absolute file path.');
  let parent;
  try { parent = lstatSync(dirname(out)); } catch { parent = null; }
  if (!parent || !parent.isDirectory()) throw new CommandError(1, 'out-directory-missing', 'The directory of the --out file does not exist.');
  if (insideGitRepository(out, platform)) throw new CommandError(1, 'out-inside-repository', 'The --out file must be outside every Git repository.');
  if (existsSync(out)) throw new CommandError(1, 'out-exists', 'The --out file already exists; credentials are never overwritten.');
}

/** Exclusive create; mode 0600 on POSIX. Returns the file descriptor. */
function openExclusive(out, platform) {
  let fd;
  try {
    fd = openSync(out, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  } catch (error) {
    if (error.code === 'EEXIST') throw new CommandError(1, 'out-exists', 'The --out file already exists; credentials are never overwritten.');
    throw new CommandError(1, 'out-unwritable', 'The --out file cannot be created.');
  }
  if (platform !== 'win32') { try { fchmodSync(fd, 0o600); } catch { /* the create mode already applies */ } }
  return fd;
}

export const OUT_WRITE_FAILED = 'out-write-failed';
const FS_IO = Object.freeze({ writeSync, fsyncSync, closeSync });

/** Write every byte, fsync, then close; throws on any failure (the caller revokes the credential). */
function writeFully(fd, content, io) {
  let offset = 0;
  while (offset < content.length) {
    const written = io.writeSync(fd, content, offset, content.length - offset, offset);
    if (!Number.isInteger(written) || written <= 0) throw new Error('short write');
    offset += written;
  }
  io.fsyncSync(fd);
  io.closeSync(fd);
}

/**
 * Issue a credential. options.io ({writeSync, fsyncSync, closeSync}) replaces the file operations used after the commit
 * (tests inject a failing writer to exercise the out-write-failed revocation).
 */
export async function issueCredential(pool, { schema, project, label, out, repository = null, scope = 'sync', platform = process.platform, io = FS_IO }) {
  if (!['sync', 'audit:read'].includes(scope)) throw new CommandError(2, 'usage', 'Invalid credential scope.');
  if (typeof project !== 'string' || project.length > 100 || !PROJECT_KEY.test(project)) throw new CommandError(2, 'usage', '--project must be a project ID.');
  if (!text(label, 200)) throw new CommandError(2, 'usage', '--label must be text of at most 200 characters.');
  if (repository !== null && !REPOSITORY.test(repository)) throw new CommandError(2, 'usage', '--repository must be owner/name.');
  checkOutPath(out, platform);
  const q = quoteIdent(schema);
  const fd = openExclusive(out, platform);
  let committed = false;
  try {
    const result = await transaction(pool, async client => {
      await checkDrift(client, schema);
      await client.query('INSERT INTO ' + q + '.projects (key, repository_slug) VALUES ($1, $2) ON CONFLICT (key) DO NOTHING', [project, repository]);
      const projectRow = (await client.query('SELECT id, repository_slug FROM ' + q + '.projects WHERE key = $1', [project])).rows[0];
      const { token, keyId, secretSha256 } = generateToken(scope);
      const row = (await client.query('INSERT INTO ' + q + '.api_credentials (project_id, key_id, secret_sha256, label, scope) VALUES ($1, $2, $3, $4, $5) RETURNING created_at',
        [projectRow.id, keyId, secretSha256, label, scope])).rows[0];
      return { token, keyId, createdAt: row.created_at, repositoryMatches: repository === null || projectRow.repository_slug === repository };
    });
    committed = true;
    try {
      writeFully(fd, Buffer.from(credentialFileContent(project, result.token, scope)), io);
    } catch {
      // The token never reached durable storage: remove the partial file and revoke the credential so no unusable or
      // half-written secret stays valid. Only the key ID is reported.
      try { closeSync(fd); } catch { /* already closed */ }
      try { unlinkSync(out); } catch { /* nothing to remove */ }
      let revoked = false;
      try {
        await transaction(pool, client => client.query('INSERT INTO ' + q + '.api_credential_revocations (credential_id, reason) SELECT id, $2 FROM ' + q +
          '.api_credentials WHERE key_id = $1 ON CONFLICT (credential_id) DO NOTHING', [result.keyId, OUT_WRITE_FAILED]));
        revoked = true;
      } catch { /* reported below */ }
      throw new CommandError(1, OUT_WRITE_FAILED, revoked
        ? 'The --out file could not be written; the new credential was revoked (reason out-write-failed).'
        : 'The --out file could not be written and the new credential could not be revoked; revoke it with credential revoke --key-id.',
      { key_id: result.keyId, revoked });
    }
    return { ok: true, command: 'credential issue', project, scope, key_id: result.keyId, label, created_at: result.createdAt,
      credential_file: 'written to the --out file', ...(result.repositoryMatches ? {} : { warnings: ['project-repository-unchanged'] }) };
  } catch (error) {
    // Before the commit the file holds nothing: close and remove it. After the commit the write path above has already
    // closed and removed the file and revoked the credential.
    if (!committed) {
      try { closeSync(fd); } catch { /* already closed */ }
      try { unlinkSync(out); } catch { /* nothing to remove */ }
    }
    throw error;
  }
}

export async function revokeCredential(pool, { schema, keyId, reason }) {
  if (typeof keyId !== 'string' || !KEY_ID_PATTERN.test(keyId)) throw new CommandError(2, 'usage', '--key-id must be 16 hex characters.');
  if (!text(reason, 400)) throw new CommandError(2, 'usage', '--reason must be text of at most 400 characters.');
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await checkDrift(client, schema);
    const credential = (await client.query('SELECT c.id, p.key AS project FROM ' + q + '.api_credentials c JOIN ' + q + '.projects p ON p.id = c.project_id WHERE c.key_id = $1', [keyId])).rows[0];
    if (!credential) throw new CommandError(1, 'credential-not-found', 'No credential has that key ID.');
    const inserted = await client.query('INSERT INTO ' + q + '.api_credential_revocations (credential_id, reason) VALUES ($1, $2) ON CONFLICT (credential_id) DO NOTHING RETURNING revoked_at',
      [credential.id, reason]);
    const revokedAt = inserted.rows[0]?.revoked_at ??
      (await client.query('SELECT revoked_at FROM ' + q + '.api_credential_revocations WHERE credential_id = $1', [credential.id])).rows[0].revoked_at;
    return { ok: true, command: 'credential revoke', project: credential.project, key_id: keyId, revoked_at: revokedAt, already_revoked: inserted.rowCount === 0 };
  });
}

export async function listCredentials(pool, { schema, project }) {
  if (typeof project !== 'string' || !PROJECT_KEY.test(project)) throw new CommandError(2, 'usage', '--project must be a project ID.');
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await checkDrift(client, schema);
    const rows = (await client.query(`SELECT c.key_id, c.label, c.scope, c.created_at, r.revoked_at, r.reason
      FROM ${q}.api_credentials c JOIN ${q}.projects p ON p.id = c.project_id
      LEFT JOIN ${q}.api_credential_revocations r ON r.credential_id = c.id
      WHERE p.key = $1 ORDER BY c.created_at, c.key_id`, [project])).rows;
    return { ok: true, command: 'credential list', project,
      credentials: rows.map(row => ({ key_id: row.key_id, label: row.label, scope: row.scope, created_at: row.created_at, revoked: row.revoked_at !== null,
        revoked_at: row.revoked_at, reason: row.reason })) };
  }, { readOnly: true });
}
