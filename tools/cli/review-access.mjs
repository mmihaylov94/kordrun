// Owner-operated CLI only. No management credentials are discovered by review or MCP.
import { createHash, randomBytes } from 'node:crypto';
import { lstatSync, realpathSync, writeFileSync } from 'node:fs';
import { join, relative, sep, isAbsolute } from 'node:path';
import { parseArgs } from 'node:util';
import { privateKeyPath, readSecretFile, resolveAuditCentral } from '../workflow/audit-central-config.mjs';
import { httpJson } from '../workflow/audit-sync.mjs';
import { reviewer } from './audit-review.mjs';

const usage = [
  'kordrun audit access <grant|list|revoke> --project ID --manager-file ABSOLUTE_PATH [--json]',
  '  grant   --client NAME                  create or verify the local read key',
  '  list                                   list active managed grants only',
  '  revoke  --client NAME --key-id ID      revoke exactly that grant (keeps local files)',
].join('\n');

const slug = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const keyId = /^[a-f0-9]{16}$/;
const failed = error => ({ ok: false, error });
const errors = ['manager-denied', 'invalid-request', 'grant-mismatch', 'grant-conflict', 'key-unavailable'];

function parse(action, args) {
  const keys = ['project', 'manager-file'];
  if (action !== 'list') keys.push('client');
  if (action === 'revoke') keys.push('key-id');
  if (!['list', 'grant', 'revoke'].includes(action)) return null;
  const options = Object.fromEntries(keys.map(k => [k, { type: 'string' }]));
  const { values, tokens } = parseArgs({ args, options: { ...options, json: { type: 'boolean' } }, tokens: true });
  if (tokens.length !== Object.keys(values).length || !keys.every(k => values[k]) ||
      !slug.test(values.project) || values.project.length > 100 ||
      (values.client && (!slug.test(values.client) || values.client.length > 60)) ||
      (action === 'revoke' && !keyId.test(values['key-id']))) return null;
  return values;
}

function outside(dir, file) {
  const rel = relative(realpathSync.native(dir), realpathSync.native(file));
  return isAbsolute(rel) || rel.startsWith('..' + sep);
}

async function run(action, values, env) {
  const { project, client, 'manager-file': owner } = values;
  const central = resolveAuditCentral({ env });
  const dir = central.credential_dir.value;
  const serviceUrl = central.service_url.value;
  if (!dir || !serviceUrl) return failed('review-unconfigured');
  if (!privateKeyPath(owner) || !outside(dir, owner)) return failed('unsafe-manager-file');
  const manager = JSON.parse(readSecretFile(owner));
  if (manager.kind !== 'kordrun-review-manager' || manager.schema_version !== 1 ||
      manager.project !== project || manager.service_url !== new URL(serviceUrl).href ||
      typeof manager.credential !== 'string' || !/^kordrun-ar1\.manager\.[\w-]{43}$/.test(manager.credential)) {
    return failed('manager-mismatch');
  }
  async function send(payload) {
    try {
      const { status, body } = await httpJson({ serviceUrl, caFile: central.ca_file.value }, 'POST',
        '/v1/projects/' + project + '/review-access', manager.credential, JSON.stringify(payload),
        { connectMs: 2500, deadline: Date.now() + 10000, maxBytes: 1024 * 1024 });
      if (status !== 200) return failed(errors.includes(body?.error) ? body.error : 'http-' + status);
      if (body?.ok !== true || body.project !== project || body.scope !== 'audit:read') return failed('invalid-response');
      return body;
    } catch { return failed('network'); }
  }

  const success = { ok: true, project, scope: 'audit:read' };
  if (action === 'revoke') {
    const key_id = values['key-id'];
    const result = await send({ action, client, key_id });
    if (!result.ok) return result;
    return result.state === 'revoked' ? { ...success, client, key_id, state: 'revoked' } : failed('invalid-response');
  }
  // Authenticate before creating any file. Keep responses on a strict allowlist.
  const list = await send({ action: 'list' });
  if (!list.ok) return list;
  if (!Array.isArray(list.items) || !list.items.every(i => typeof i?.client === 'string' && slug.test(i.client) &&
      i.client.length <= 60 && typeof i.key_id === 'string' && keyId.test(i.key_id))) return failed('invalid-response');
  if (action === 'list') return { ...success, items: list.items.map(({ client, key_id }) => ({ client, key_id })) };

  const path = join(dir, 'review', client, project + '.json');
  const active = list.items.find(i => i.client === client);
  const doctor = reviewer({ project, client, env });
  if (!privateKeyPath(path, { create: true })) return failed('unsafe-review-directory');
  const existing = lstatSync(path, { throwIfNoEntry: false });
  if (!existing) {
    if (active) return failed('grant-conflict');
    const credential = 'kordrun-ar1.' + randomBytes(8).toString('hex') + '.' + randomBytes(32).toString('base64url');
    // Persist first, so a dropped response can be retried with exactly the same ID and digest.
    const file = { schema_version: 1, kind: 'kordrun-review-credential', project, credential,
      managed_client: client, service_url: manager.service_url };
    writeFileSync(path, JSON.stringify(file) + '\n', { flag: 'wx', mode: 0o600, flush: true });
  }
  if (!privateKeyPath(path)) return failed('unsafe-review-file');
  const file = JSON.parse(readSecretFile(path));
  const parsed = typeof file.credential === 'string' && /^kordrun-ar1\.([a-f0-9]{16})\.([\w-]{43})$/.exec(file.credential);
  if (!parsed || file.kind !== 'kordrun-review-credential' || file.schema_version !== 1 || file.project !== project) {
    return failed('invalid-review-key');
  }
  const [, key_id, secret] = parsed;
  if (file.managed_client === undefined) {
    return (await doctor('doctor')).ok ? { ...success, client, key_id, state: 'unmanaged' } : failed('existing-review-file');
  }
  if (file.managed_client !== client || file.service_url !== manager.service_url) return failed('existing-review-file');
  if (active && active.key_id !== key_id) return failed('grant-conflict');
  const secret_sha256 = createHash('sha256').update('read:' + secret).digest('hex');
  const result = await send({ action, client, key_id, secret_sha256 });
  if (!result.ok) return result;
  if (!['granted', 'existing'].includes(result.state)) return failed('invalid-response');
  if (!(await doctor('doctor')).ok) return failed('verification-failed');
  return { ...success, client, key_id, state: result.state };
}

export async function accessCommand([action, ...args], deps = {}) {
  const out = deps.out ?? (line => process.stdout.write(line + '\n'));
  if (!action || action === '--help') { out(usage); return action ? 0 : 2; }
  let values;
  try { values = parse(action, args); } catch { /* never echo arguments */ }
  if (!values) { out(JSON.stringify(failed('usage'))); return 2; }
  let result;
  try { result = await run(action, values, deps.env); } catch { result = failed('settings-or-file-error'); }
  out(JSON.stringify(result));
  return result.ok ? 0 : 1;
}
