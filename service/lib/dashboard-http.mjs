// Single-owner HTTPS boundary. No forwarding headers, cookies, client keys or
// filesystem paths from the request participate in authentication or routing.
import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { readSecretFile } from '../../tools/workflow/audit-central-config.mjs';
import { HttpError } from './errors.mjs';

const headers = {
  'Cache-Control': 'private, no-store',
  'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; img-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'DENY',
  'Strict-Transport-Security': 'max-age=31536000',
};
const operations = new Set(['activity', 'report', 'evidence', 'download']);
const asset = (file, type) => ({ type, body: readFileSync(new URL('../dashboard/' + file, import.meta.url)) });

function pin(path) {
  const value = readSecretFile(path);
  if (!/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/i.test(value)) throw new Error('Invalid owner pin');
  return value.toUpperCase();
}

function authorized(req, pinFile, origin, host) {
  const h = req.headers;
  if (!req.socket.authorized || h.authorization !== undefined || h.host !== host ||
      (h.origin !== undefined && h.origin !== origin) ||
      (h['sec-fetch-site'] !== undefined && !['same-origin', 'none'].includes(h['sec-fetch-site']))) return false;
  try {
    const peer = req.socket.getPeerX509Certificate();
    const now = Date.now();
    return peer && now >= Date.parse(peer.validFrom) && now < Date.parse(peer.validTo) &&
      peer.fingerprint256 === pin(pinFile);
  } catch {
    return false;
  }
}

export function createDashboardServer({ cert, key, ca, origin, pinFile, data }) {
  const url = new URL(origin);
  if (url.protocol !== 'https:' || origin !== url.origin || !cert || !key || !ca) throw new Error('Invalid HTTPS configuration');
  pin(pinFile);
  const assets = new Map([
    ['/', asset('index.html', 'text/html')],
    ['/app.js', asset('app.js', 'text/javascript')],
    ['/style.css', asset('style.css', 'text/css')],
  ]);
  let active = 0;
  const server = createServer({
    cert, key, ca, requestCert: true, rejectUnauthorized: true, minVersion: 'TLSv1.2',
    requestTimeout: 15000, headersTimeout: 10000, maxHeaderSize: 16384,
  }, async (req, res) => {
    function send(status, body, type = 'application/json', download = false) {
      res.writeHead(status, { ...headers, 'Content-Type': type + '; charset=utf-8',
        ...(download ? { 'Content-Disposition': 'attachment; filename="kordrun-report.json"' } : {}) });
      res.end(body);
    }
    const fail = status => send(status, JSON.stringify({ error: status === 503 ? 'unavailable' : 'refused' }));
    if (!authorized(req, pinFile, origin, url.host)) return fail(403);
    if (req.method !== 'GET') return fail(405);
    if (!req.url.startsWith('/') || req.url.length > 8192 || req.url.includes('\\')) return fail(400);
    const path = req.url.split('?', 1)[0];
    const file = assets.get(path);
    if (file) return send(200, file.body, file.type);
    const op = path.slice(5);
    if (!path.startsWith('/api/') || !operations.has(op)) return fail(404);
    if (active >= 12) return fail(503);
    active++;
    try {
      const result = await data(op, new URL(req.url, origin).searchParams);
      // A revoked certificate must not receive a slow result on a reused connection.
      if (!authorized(req, pinFile, origin, url.host)) return fail(403);
      send(200, JSON.stringify(result), 'application/json', op === 'download');
    } catch (error) {
      fail(error instanceof HttpError && [400, 403, 404, 410, 422].includes(error.status) ? error.status : 503);
    } finally {
      active--;
    }
  });
  server.maxConnections = 64;
  return server;
}
