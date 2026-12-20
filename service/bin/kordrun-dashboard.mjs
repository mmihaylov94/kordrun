#!/usr/bin/env node
// Run as a separate operating-system identity, with only the dashboard settings.
import { once } from 'node:events';
import { readFileSync } from 'node:fs';
import { isIP } from 'node:net';
import { isAbsolute } from 'node:path';
import { insideGitRepository, readSecretFile } from '../../tools/workflow/audit-central-config.mjs';
import { loadSettings, passwordReader } from '../lib/config.mjs';
import { createPool, endPool } from '../lib/db.mjs';
import { scrubPgEnv } from '../lib/pg-config.mjs';
import { createDashboardServer } from '../lib/dashboard-http.mjs';
import { checkDashboardRole, createDashboardData } from '../lib/dashboard-data.mjs';

function privateAddress(host) {
  if (isIP(host) === 6) return host === '::1' || /^f[cd][0-9a-f]{2}:/i.test(host);
  if (isIP(host) !== 4) return false;
  const [a, b] = host.split('.').map(Number);
  return a === 127 || a === 10 || (a === 192 && b === 168) ||
    (a === 172 && b >= 16 && b <= 31) || (a === 100 && b >= 64 && b <= 127);
}

function publicFile(path) {
  if (!isAbsolute(path) || insideGitRepository(path)) throw new Error('Invalid certificate location');
  return readFileSync(path);
}

let pool;
try {
  scrubPgEnv();
  const env = process.env;
  const file = env.KORDRUN_DASHBOARD_SETTINGS;
  if (!file || env.KORDRUN_DASHBOARD_SCOPE !== 'all-projects' || process.argv.length !== 2) {
    throw new Error('Explicit dashboard settings and scope required');
  }
  // Do not fall back to the ingestion service's settings, flags or credentials.
  const { database, service } = loadSettings({ env: { KORDRUN_AUDIT_CENTRAL_FILE: file } });
  if (database.migrator_user || database.migrator_password_file || !privateAddress(service.listen_host) ||
      !(database.sslmode === 'verify-full' || (database.sslmode === 'disable' &&
        (database.host === '127.0.0.1' || database.host === '::1')))) throw new Error('Unsafe dashboard settings');
  pool = await createPool(database, 'app', { readPassword: passwordReader(), statementTimeoutMs: 10000 });
  await checkDashboardRole(pool, database.schema);
  const server = createDashboardServer({
    cert: publicFile(service.tls_cert_file), key: readSecretFile(service.tls_key_file),
    ca: publicFile(env.KORDRUN_DASHBOARD_CLIENT_CA), pinFile: env.KORDRUN_DASHBOARD_OWNER_PIN,
    origin: env.KORDRUN_DASHBOARD_ORIGIN, data: createDashboardData(pool, database.schema),
  });
  server.listen(service.listen_port, service.listen_host);
  await once(server, 'listening');
  console.log('Owner dashboard listening.');
  const stop = () => {
    server.close(() => endPool(pool));
    server.closeAllConnections();
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  server.on('error', () => { process.exitCode = 1; stop(); });
} catch {
  await endPool(pool);
  console.error('Dashboard startup refused. Check private settings, TLS, database access and listener.');
  process.exitCode = 3;
}
