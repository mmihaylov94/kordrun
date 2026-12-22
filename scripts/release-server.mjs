// Server sources are deliberately independent of the client's npm files patterns.
// All paths are relative to the same distribution root. No directory walk or dependency bundling.
import { gzipSync } from 'node:zlib';

export const SERVER_FILES = [
  'service/package.json', 'service/package-lock.json',
  'service/bin/kordrun-audit.mjs', 'service/bin/kordrun-dashboard.mjs',
  'service/dashboard-grants.sql', 'service/rollback-claude-usage.sql',
  'service/dashboard/app.js', 'service/dashboard/index.html', 'service/dashboard/style.css',
  'service/lib/review-access-v1.sql',
  ...[
    'config', 'credentials', 'dashboard-data', 'dashboard-http', 'db', 'errors', 'ingest', 'log',
    'migrate', 'pg-config', 'queries', 'record-view', 'redact', 'review-access', 'review-scope',
    'review', 'search-index', 'search-prepare', 'search-text', 'search-worker', 'search',
    'service', 'token', 'validate',
  ].map(name => 'service/lib/' + name + '.mjs'),
  'service/migrations/0001_audit_store.sql',
  'service/migrations/0002_audit_review.sql',
  'service/migrations/0003_audit_search.sql',
  'service/migrations/0004_claude_usage.sql',
  'tools/cli/audit-view.mjs', 'tools/cli/monitor-core.mjs', 'tools/cli/monitor-usage.mjs',
  'tools/workflow/audit-central-config.mjs', 'tools/workflow/audit-hash.mjs',
  'tools/workflow/config-json.mjs', 'tools/workflow/machine-local.mjs',
].sort();

export function checkServer(files) {
  if (files.size !== SERVER_FILES.length || !SERVER_FILES.every(name => files.has(name))) {
    throw new Error('Server sources differ from the explicit distribution inventory.');
  }
  const pkg = JSON.parse(files.get('service/package.json'));
  const lock = JSON.parse(files.get('service/package-lock.json'));
  const pinned = pkg.dependencies?.pg;
  if (pkg.name !== 'kordrun-audit-service' || pkg.private !== true || pkg.scripts ||
      !/^[0-9A-Za-z.+-]+$/.test(pkg.version) || !/^\d+\.\d+\.\d+$/.test(pinned) ||
      lock.name !== pkg.name || lock.version !== pkg.version ||
      lock.packages?.['']?.dependencies?.pg !== pinned || lock.packages?.['node_modules/pg']?.version !== pinned) {
    throw new Error('Expected the private service package and its matching pinned pg lockfile.');
  }
  return pkg.version;
}

// npm pack excludes package-lock.json. Emit just the short regular-file subset of
// ustar that the offline reader accepts, with fixed permissions, uid, gid and time.
export function serverArchive(files) {
  const blocks = [];
  for (const name of SERVER_FILES) {
    const data = Buffer.from(files.get(name));
    const header = Buffer.alloc(512);
    if (Buffer.byteLength('package/' + name) > 100) throw new Error('Server path too long for ustar.');
    header.write('package/' + name);
    header.write('0000644\0' + '0000000\0' + '0000000\0', 100);
    header.write(data.length.toString(8).padStart(11, '0') + '\0', 124);
    header.write('00000000000\0        0', 136);
    header.write('ustar\0' + '00', 257);
    const sum = header.reduce((total, byte) => total + byte, 0);
    header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148);
    blocks.push(header, data, Buffer.alloc((512 - data.length % 512) % 512));
  }
  blocks.push(Buffer.alloc(1024));
  return gzipSync(Buffer.concat(blocks));
}
