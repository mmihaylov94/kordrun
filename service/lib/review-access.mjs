// The operator enables a project once. The request handler uses only the app pool.
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { privateKeyPath } from '../../tools/workflow/audit-central-config.mjs';
import { checkOutPath } from './credentials.mjs';
import { advisoryXactLock, quoteIdent, transaction } from './db.mjs';
import { CommandError, HttpError } from './errors.mjs';
import { checkDrift, migrationLockKey, renderMigration, roleChecks } from './migrate.mjs';
import { isLoopbackHost } from './pg-config.mjs';
import { hashSecret } from './token.mjs';
import { PROJECT_KEY } from './validate.mjs';

export const ACCESS_ROUTE = '/v1/projects/{p}/review-access';
const proof = token => hashSecret('review-manager:' + token);
const deny = () => { throw new HttpError(403, 'manager-denied', 'Review management is unavailable or unauthorized.'); };
const invalid = () => { throw new HttpError(400, 'invalid-request', 'Invalid review access request.'); };

function endpoint(value) {
  let url;
  try { url = new URL(value); } catch { /* refused below */ }
  if (!url || url.username || url.password || url.search || url.hash || value.length > 1024 ||
      !(url.protocol === 'https:' || (url.protocol === 'http:' && isLoopbackHost(url.hostname)))) {
    throw new CommandError(2, 'usage', 'Provide the trusted HTTPS or loopback service URL used by the operator.');
  }
  return url.href;
}

export async function configureManager(pool, { schema, appRole, project, out, serviceUrl, disable }) {
  if (!PROJECT_KEY.test(project) || project.length > 100) throw new CommandError(2, 'usage', 'Invalid project.');
  const q = quoteIdent(schema);
  return transaction(pool, async client => {
    await advisoryXactLock(client, migrationLockKey(schema));
    await checkDrift(client, schema);
    const row = (await client.query('SELECT id FROM ' + q + '.projects WHERE key = $1', [project])).rows[0];
    if (!row) throw new CommandError(1, 'unknown-project', 'Register the project first.');
    if (disable) {
      const result = await client.query('DELETE FROM ' + q + '.review_managers WHERE project_id = $1', [row.id]);
      return { ok: true, project, disabled: result.rowCount === 1 };
    }
    const url = endpoint(serviceUrl);
    checkOutPath(out);
    if (!privateKeyPath(out, { create: true })) throw new CommandError(1, 'unsafe-output', 'Use a private owner-only directory.');
    const { checks } = await roleChecks(client, { schema, appRole });
    if (checks.some(c => c.id.startsWith('app-') && c.id !== 'app-no-create-public' && c.status !== 'pass')) {
      throw new CommandError(3, 'unsafe-app-role', 'Verify the application role with migrate --status.');
    }
    const template = readFileSync(new URL('./review-access-v1.sql', import.meta.url), 'utf8');
    await client.query(renderMigration(template, { schema, appRole }));
    const token = 'kordrun-ar1.manager.' + randomBytes(32).toString('base64url');
    const inserted = await client.query('INSERT INTO ' + q +
      '.review_managers(project_id, verifier) VALUES ($1, $2) ON CONFLICT DO NOTHING', [row.id, hashSecret(proof(token))]);
    if (!inserted.rowCount) throw new CommandError(1, 'manager-exists', 'Disable the existing manager before replacing it.');
    // Write before COMMIT. A failed write rolls back authority. Never unlink an unknown file on a lost response.
    try {
      writeFileSync(out, JSON.stringify({ schema_version: 1, kind: 'kordrun-review-manager', project,
        service_url: url, credential: token }) + '\n', { mode: 0o600, flag: 'wx', flush: true });
    } catch { throw new CommandError(1, 'out-write-failed', 'Cannot create manager file. Access was not enabled.'); }
    if (!privateKeyPath(out)) throw new CommandError(1, 'unsafe-output', 'Manager file is not private. No manager enabled.');
    return { ok: true, project, enabled: true };
  });
}

// No ordinary sync or review bearer can enter this route. The database independently
// checks the project and manager proof before it can touch a managed review grant.
export async function manageReview(pool, schema, project, header, getBody) {
  const match = /^Bearer (kordrun-ar1\.manager\.[A-Za-z0-9_-]{43})$/.exec(header ?? '');
  if (!match || !PROJECT_KEY.test(project) || project.length > 100) deny();
  const body = await getBody();
  const fields = { grant: ['action', 'client', 'key_id', 'secret_sha256'], list: ['action'], revoke: ['action', 'client', 'key_id'] };
  const action = body?.action;
  if (typeof action !== 'string' || !Object.hasOwn(fields, action) ||
      Object.keys(body).length !== fields[action].length ||
      !fields[action].every(key => Object.hasOwn(body, key) && typeof body[key] === 'string')) invalid();
  if (action !== 'list' && (!PROJECT_KEY.test(body.client) || body.client.length > 60 || !/^[0-9a-f]{16}$/.test(body.key_id))) invalid();
  if (action === 'grant' && !/^[0-9a-f]{64}$/.test(body.secret_sha256)) invalid();
  let result;
  try {
    result = (await pool.query('SELECT ' + quoteIdent(schema) + '.manage_review_v1($1,$2,$3,$4,$5,$6) AS result',
      [project, proof(match[1]), action, body.client ?? null, body.key_id ?? null, body.secret_sha256 ?? null])).rows[0].result;
  } catch (e) {
    if (['42883', '42501', '42P01'].includes(e.code)) deny();
    throw e;
  }
  if (result.error === 'manager-denied') deny();
  if (result.error === 'invalid-request') invalid();
  if (result.error) throw new HttpError(409, result.error, 'Check the active managed grant before retrying.');
  return { ok: true, project, scope: 'audit:read', ...result };
}
