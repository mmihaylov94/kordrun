// Dependency-free: JSON-line logs on stderr. Callers pass labels and identifiers only, never settings, secrets,
// bodies, query strings, SQL parameters or the Authorization header; values that look like tokens are dropped.
const TOKEN_LIKE = /kordrun-a[kr]1\.|Bearer\s/i;
const ALLOWED = /^[a-z_]{1,40}$/;

function clean(value, depth = 0) {
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return TOKEN_LIKE.test(value) ? '<redacted>' : value.slice(0, 500);
  if (Array.isArray(value) && depth < 2) return value.slice(0, 20).map(item => clean(item, depth + 1));
  if (value && typeof value === 'object' && depth < 2) {
    return Object.fromEntries(Object.entries(value).filter(([key]) => ALLOWED.test(key)).map(([key, item]) => [key, clean(item, depth + 1)]));
  }
  return undefined;
}

export function createLogger({ stream = process.stderr, now = () => new Date().toISOString() } = {}) {
  const write = (level, event, fields = {}) => {
    const entry = { time: now(), level, event };
    for (const [key, value] of Object.entries(fields)) {
      if (!ALLOWED.test(key) || key === 'time' || key === 'level' || key === 'event') continue;
      const cleaned = clean(value);
      if (cleaned !== undefined) entry[key] = cleaned;
    }
    try { stream.write(JSON.stringify(entry) + '\n'); } catch { /* logging never fails a command */ }
  };
  return { info: (event, fields) => write('info', event, fields), warn: (event, fields) => write('warn', event, fields),
    error: (event, fields) => write('error', event, fields) };
}
