// An ephemeral, single-project viewer. No general file server or review proxy.
import { createServer } from 'node:http';
import { once } from 'node:events';
import { parseArgs } from 'node:util';
import { pathOK } from '../workflow/audit-hash.mjs';
import { reviewer } from './audit-review.mjs';
import { createMonitor } from './monitor-report.mjs';
import { html, css, script } from './monitor-ui.mjs';

const assets = new Map([
  ['/', ['text/html', html]],
  ['/monitor.css', ['text/css', css]],
  ['/monitor.js', ['text/javascript', script]],
]);
const errors = new Map([
  ['access', 403], ['invalid', 400], ['missing', 404], ['busy', 429], ['unavailable', 503],
]);
const headers = {
  'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Frame-Options': 'DENY',
  'X-Content-Type-Options': 'nosniff',
};

function allowed(req, host, api) {
  const h = req.headers;
  return req.headersDistinct.host?.length === 1 && h.host === host &&
    (h.origin === undefined || h.origin === 'http://' + host) &&
    (h['sec-fetch-site'] === undefined || h['sec-fetch-site'] === 'same-origin' ||
      (!api && h['sec-fetch-site'] === 'none')) &&
    (!api || h['x-kordrun'] === 'monitor');
}

// Reject duplicate/unknown parameters before doing any work with the review key.
function route(url, monitor) {
  const split = url.indexOf('?');
  const op = split < 0 ? url : url.slice(0, split);
  const fields = new Map([
    ['/api/list', ['task', 'pr', 'after']],
    ['/api/report', ['id']],
    ['/api/evidence', ['id', 'path', 'revision', 'after']],
  ]).get(op);
  if (!fields || url.length > 8192) return null;
  const args = {};
  for (const [k, v] of new URLSearchParams(split < 0 ? '' : url.slice(split + 1))) {
    if (!fields.includes(k) || Object.hasOwn(args, k) || !v || /[\u0000-\u001f\u007f\ufffd]/.test(v)) return null;
    if (['revision', 'pr', 'after'].includes(k)) {
      if (!/^(0|[1-9]\d{0,8})$/.test(v) || (k !== 'after' && v === '0')) return null;
      args[k] = Number(v);
    } else args[k] = v;
  }
  if (op === '/api/list') {
    if (args.task && !/^[a-z0-9][a-z0-9-]{0,199}$/.test(args.task)) return null;
    return () => monitor.list(args);
  }
  if (!args.id || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(args.id)) return null;
  if (op === '/api/report') return () => monitor.report(args.id);
  if (!args.revision || !pathOK(args.path) || args.path.startsWith('evidence/codex-usage/')) return null;
  return () => monitor.evidence(args.id, args.path, args.revision, args.after ?? 0);
}

export async function startMonitor({ project, client, repo, env = process.env }) {
  const call = reviewer({ project, client, env });
  if (!client || !call || !repo || repo.length > 300 || !/^[\w.-]+\/[\w.-]+$/.test(repo) ||
      repo.split('/').some(part => part === '.' || part === '..')) {
    throw Object.assign(new Error('Invalid monitor arguments'), { code: 'usage' });
  }
  const monitor = createMonitor({ project, repo, call, env });
  let active = 0;
  const server = createServer({ headersTimeout: 5000, requestTimeout: 10000 }, async (req, res) => {
    const send = (status, data, mime = 'application/json') => {
      res.writeHead(status, { ...headers, 'Content-Type': mime + '; charset=utf-8' });
      res.end(data);
    };
    const fail = code => send(errors.get(code), JSON.stringify({ error: code }));
    const asset = assets.get(req.url);
    if (!allowed(req, '127.0.0.1:' + req.socket.localPort, !asset)) return fail('access');
    if (req.method !== 'GET') return send(405, '{"error":"invalid"}');
    if (asset) return send(200, asset[1], asset[0]);
    const read = route(req.url, monitor);
    if (!read) return fail('invalid');
    if (active >= 4) return fail('busy');
    active++;
    try {
      send(200, JSON.stringify(await read()));
    } catch (e) {
      fail(errors.has(e?.code) ? e.code : 'unavailable');
    } finally { active--; }
  });
  server.maxConnections = 32;
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return server;
}

export async function monitorCommand(args, { env, out = console.log } = {}) {
  const usage = 'kordrun audit monitor --project ID --client NAME --repo OWNER/NAME';
  if (args.length === 1 && args[0] === '--help') { out(usage); return 0; }
  let parsed;
  try {
    const string = { type: 'string' };
    parsed = parseArgs({ args, tokens: true, options: { project: string, client: string, repo: string } });
  } catch { out(usage); return 2; }
  if (parsed.tokens.length !== 3) { out(usage); return 2; }
  try {
    const server = await startMonitor({ ...parsed.values, env });
    out('Open http://127.0.0.1:' + server.address().port + '/ in your browser. Press Ctrl+C here to stop.');
    return 0;
  } catch (e) {
    if (e?.code === 'usage') { out(usage); return 2; }
    out('Unable to start the local viewer.');
    return 1;
  }
}
