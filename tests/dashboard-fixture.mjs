// Synthetic HTTPS and PostgreSQL fixture. Never uses a supplied database or client certificate.
// For a browser run use clientCertificates: [{origin: f.origin, ...f.client}] with the
// disposable CA f.ca. Call await f.close() in finally, even after a failed browser run.
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID, X509Certificate } from 'node:crypto';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { freePort, SERVICE_DIR, setupPostgres } from './pg-harness.mjs';
import { at, snapshot } from './monitor-fixtures.mjs';
import { events, usageRequests } from './claude-usage-fixture.mjs';

const hash = text => createHash('sha256').update(text).digest('hex');

export function certificates(cwd) {
  function openssl(...args) {
    execFileSync('openssl', args, { cwd, stdio: 'ignore', timeout: 30000, windowsHide: true });
  }
  const read = name => readFileSync(join(cwd, name));
  const keyArgs = ['-newkey', 'rsa:2048', '-nodes'];
  openssl('req', '-x509', ...keyArgs, '-days', '2', '-subj', '/CN=Disposable dashboard CA',
    '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', 'ca.key', '-out', 'ca.pem');
  function issue(name, purpose) {
    writeFileSync(join(cwd, 'extensions'), 'basicConstraints=critical,CA:FALSE\nextendedKeyUsage=' + purpose +
      '\nsubjectAltName=IP:127.0.0.1,DNS:localhost\n');
    openssl('req', '-new', ...keyArgs, '-subj', '/CN=' + name, '-keyout', name + '.key', '-out', 'request.csr');
    openssl('x509', '-req', '-in', 'request.csr', '-CA', 'ca.pem', '-CAkey', 'ca.key', '-CAcreateserial',
      '-days', '2', '-extfile', 'extensions', '-out', name + '.pem');
    return { cert: read(name + '.pem'), key: read(name + '.key') };
  }
  const server = issue('localhost', 'serverAuth'), client = issue('owner', 'clientAuth'), other = issue('other', 'clientAuth');
  const pinFile = join(cwd, 'owner.pin');
  writeFileSync(pinFile, new X509Certificate(client.cert).fingerprint256, { mode: 0o600 });
  return { server, ca: read('ca.pem'), client, other, pinFile };
}

async function provision(ctx) {
  const migration = ctx.migrate();
  if (migration.status !== 0) throw new Error('Disposable dashboard migration failed: ' + migration.stderr);
  await applyDashboardGrants(ctx, SERVICE_DIR);
}

export async function applyDashboardGrants(ctx, serviceDir) {
  for (const path of ['lib/review-access-v1.sql', 'dashboard-grants.sql']) {
    await ctx.query(readFileSync(join(serviceDir, path), 'utf8')
      .replaceAll('{{schema}}', '"' + ctx.schema + '"')
      .replaceAll('{{app_role}}', '"kordrun_app"')
      .replaceAll('{{dashboard_role}}', '"dashboard_reader"'));
  }
}

// The same slug, task ID, event time and PR number occur in two different projects.
// The third project's failed event arrived last but occurred earlier.
async function seed(ctx) {
  const { documentKind } = await import('../service/lib/validate.mjs');
  let snapshotPath;
  const q = ctx.schema, ids = {}, machine = randomUUID();
  await ctx.query(`INSERT INTO ${q}.machines(id) VALUES ($1)`, [machine]);
  async function insert(table, fields) {
    const values = Object.values(fields).map((_, i) => '$' + (i + 1));
    return (await ctx.query(`INSERT INTO ${q}.${table} (${Object.keys(fields)}) VALUES (${values}) RETURNING id`,
      Object.values(fields))).rows[0].id;
  }
  for (const key of ['dayflow', 'kordrun', 'gamma']) {
    const repo = 'synthetic/' + key;
    const project_id = await insert('projects', { key, repository_slug: repo });
    const credential_id = await insert('api_credentials', { project_id, label: 'synthetic',
      key_id: hash(key).slice(0, 16), secret_sha256: hash(key) });
    const failed = key === 'gamma';
    const slug = failed ? 'late-arrival' : 'shared-release';
    const task = '2026-01-01-' + slug;
    const task_id = ids[key] = await insert('tasks', { id: randomUUID(), project_id, slug, created_at: at(0),
      workflow: 'feature', tasks_root: 'docs/tasks/', task_json: { id: task, extra: 'private-config' } });
    const batch_id = await insert('ingestion_batches', { id: randomUUID(), project_id, task_id, credential_id,
      machine_id: machine, idempotency_key: hash(key), request_sha256: hash(key), item_count: 1,
      result: {}, received_at: at(failed ? 200 : 100) });

    async function document(path, ...texts) {
      const { kind } = documentKind(path);
      const document_id = await insert('documents', { task_id, batch_id, path, kind });
      const revisions = [];
      for (const text of texts) {
        const content = Buffer.from(text);
        revisions.push(await insert('document_revisions', { document_id, batch_id, revision: revisions.length + 1,
          content, size: content.length, sha256_raw: hash(content) }));
      }
      return revisions[0];
    }
    const source_revision_id = await document('records/000001.json', 'private-records');
    await document('records.jsonl', 'private-other');
    const evidence = await document('plan/001.md', '<b>synthetic ' + key + '</b> password=private-marker',
      'corrected ' + key);
    const record = (sequence, event_type, event, time) => insert('records', {
      batch_id, task_id, sequence, source_revision_id, event_type, event, recorded_at: at(time),
      evidence_revision_id: sequence === 1 ? evidence : null });
    await record(1, 'checkpoint', { stage: 'review', next_action: 'private-action' }, 1);
    if (failed) {
      // Existing history without precomputed dispatch links. Keep the final failure
      // and its original time so activity ordering and state remain independently tested.
      for (const [i, event] of events.entries()) {
        const last = i === events.length - 1;
        await record(i + 2, event.type, last ? { ...event, status: 'failed' } : event, last ? 10 : i + 2);
      }
      const requests = usageRequests();
      const session_id = await insert('sessions', { project_id, task_id, batch_id, session_key: requests[0].session_id });
      for (const request of requests) await insert('requests', { ...request, project_id, task_id, batch_id, session_id });
      await ctx.query(`INSERT INTO ${q}.tasks(id, project_id, slug, workflow, tasks_root)
        SELECT gen_random_uuid(), $1, 'unknown-' || n, 'bug', 'docs/tasks/' FROM generate_series(1,11) n`, [project_id]);
      continue;
    }
    await record(2, 'delivery', { state: 'ready', pr_url: 'https://github.com/' + repo + '/pull/18',
      head_sha: hash(key).slice(0, 40) }, 20);
    await insert('requests', { project_id, task_id, batch_id, source_key: hash(task),
      raw: { data: 'private-request' }, input_tokens: key === 'dayflow' ? 100 : 200,
      output_tokens: 17, cache_read_tokens: 4, cache_write_tokens: 2, duration_ms: 20 });
    if (key === 'kordrun') {
      const usage = snapshot({ task_id: task, audit_id: task_id, document: (path, text) => ({ path, text }) },
        1, { change: data => { data.identity = hash(JSON.stringify([key, 'docs/tasks/' + task, task_id])); } });
      snapshotPath = usage.path;
      await document(usage.path, usage.text);
      await document('plan/002.md', 'x'.repeat(11995) + ' Bearer private-split\nend');
    }
  }
  return { ids, snapshotPath };
}

/** Returns {skip}, or an owner client, pinFile, ca, origin, ctx, pool, ids by project and async close(). */
export async function startDashboardFixture() {
  const ctx = await setupPostgres({ dashboard: true });
  if (ctx.skip) return ctx;
  let server;
  async function close() {
    if (server?.listening) {
      const closed = once(server, 'close');
      server.close();
      server.closeAllConnections();
      await closed;
    }
    await ctx.teardown();
  }
  try {
    const { checkDashboardRole, createDashboardData } = await import('../service/lib/dashboard-data.mjs');
    const { createDashboardServer } = await import('../service/lib/dashboard-http.mjs');
    await provision(ctx);
    const pool = ctx.dashboardPool;
    await checkDashboardRole(pool, ctx.schema);
    const { ids, snapshotPath } = await seed(ctx);
    const { server: identity, ca, pinFile, client, other } = certificates(ctx.scratch);
    const port = await freePort(), origin = 'https://127.0.0.1:' + port;
    server = createDashboardServer({ ...identity, ca, pinFile, origin, data: createDashboardData(pool, ctx.schema) });
    server.listen(port, '127.0.0.1');
    await once(server, 'listening');
    return { ctx, pool, origin, ca, client, other, pinFile, ids, snapshotPath, close };
  } catch (error) {
    await close();
    throw error;
  }
}
