#!/usr/bin/env node
// Reproducible performance benchmark of the central audit search (task 2026-12-17-audit-search, plan "Benchmark", acceptance
// criterion 19). Not a test and not in any test list. Runs against real PostgreSQL through tests/pg-harness.mjs: a throwaway
// cluster (KORDRUN_TEST_PG_BIN or PGBIN) or a supplied development database (KORDRUN_TEST_PG_CENTRAL_FILE, per-run schema, never
// the `kordrun` database). The service handler and the search indexer run in this process, so perf_hooks measures the event loop
// that serves requests.
//
//   node scripts/audit-search-bench.mjs [--scale small|representative] [--seed N] [--out FILE] [--assert]
//     [--runs N] [--ingest-batches N] [--ingest-interval-ms N] [--prepare-timeout-seconds N]
//
// Phases: setup and migrate; deterministic synthetic dataset bulk-loaded as the migrator; API ingest with the indexer off; the
// in-service catch-up over the whole backlog (the backfill) with paced API ingest, /v1/health probes and event-loop delay;
// steady-state ingest with the indexer on; ANALYZE; sizes; per-class query latency over HTTP, a per-statement breakdown and
// EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) with a plan_uses summary; a redaction check; criterion 19 thresholds (--assert exits 1
// and names the failing metrics). JSON goes to --out (default: <system temp>/kordrun-search-bench/), never into the repository.
// Output and progress lines carry labels, counts and times only: no connection settings, hosts, users, passwords or file paths.
// `--baseline-service DIR` (ingest on a worktree of main) is not implemented; see `limitations` in the JSON.
import { randomBytes } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir, cpus, totalmem } from 'node:os';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { sha256Raw, sha256Utf8Lf } from '../tools/workflow/audit-hash.mjs';
import { REPO_ROOT, SERVICE_DIR, setupPostgres } from '../tests/pg-harness.mjs';

const USAGE = 'Usage: node scripts/audit-search-bench.mjs [--scale small|representative] [--seed N] [--out FILE] [--assert] ' +
  '[--runs N] [--ingest-batches N] [--ingest-interval-ms N] [--prepare-timeout-seconds N]';

const SCALES = {
  // About 1.5k revisions: a smoke run of every phase.
  small: { tasksPerProject: 20, docsPerTask: 10, bigDocs: 2, binaryDocs: 2, nulDocs: 1, secretDocs: 4, runs: 10, ingestBatches: 60 },
  // The plan's representative dataset: 2 projects x 400 tasks x about 25 documents x about 1.9 revisions (about 38k document
  // revisions, about 150 MB) plus about 5.6k record events, 10 documents of 1.5 to 2 MiB, binary, non-UTF-8, NUL and
  // secret-bearing documents and one adversarial redaction document.
  representative: { tasksPerProject: 400, docsPerTask: 25, bigDocs: 10, binaryDocs: 6, nulDocs: 4, secretDocs: 20, runs: 50, ingestBatches: 200 },
};
const PROJECTS = ['bench-a', 'bench-b'];
const SECRET_VALUE = 'bnchsecretvalue';
const RARE = 'zephyrquartz';
const BIG_MIN = 1.5 * 1024 * 1024, BIG_MAX = 2 * 1024 * 1024;
const THRESHOLDS = { event_loop_catch_up_p95_ms: 50, ingest_relative: 0.25, ingest_absolute_ms: 20, min_catch_up_ingest_samples: 20 };

const fail = (code, message) => { process.stderr.write(message + '\n'); process.exit(code); };
const progress = (phase, fields = {}) => process.stderr.write(JSON.stringify({ bench: phase, ...fields }) + '\n');

function options() {
  let values;
  try {
    ({ values } = parseArgs({ args: process.argv.slice(2), strict: true, allowPositionals: false, options: {
      scale: { type: 'string', default: 'small' }, seed: { type: 'string', default: '1' }, out: { type: 'string' },
      assert: { type: 'boolean', default: false }, runs: { type: 'string' }, 'ingest-batches': { type: 'string' },
      'ingest-interval-ms': { type: 'string', default: '100' }, 'prepare-timeout-seconds': { type: 'string', default: '10' },
      'baseline-service': { type: 'string' }, help: { type: 'boolean', default: false },
    } }));
  } catch { fail(2, USAGE); }
  if (values.help) { process.stdout.write(USAGE + '\n'); process.exit(0); }
  if (values['baseline-service'] !== undefined) fail(2, '--baseline-service is not implemented in this benchmark (see limitations in the JSON).');
  if (!SCALES[values.scale]) fail(2, '--scale must be small or representative.');
  const int = (name, value, min, max) => {
    if (value === undefined) return undefined;
    if (!/^\d+$/.test(value) || Number(value) < min || Number(value) > max) fail(2, '--' + name + ' must be an integer from ' + min + ' to ' + max + '.');
    return Number(value);
  };
  const scale = SCALES[values.scale];
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const name = 'audit-search-bench-' + stamp + '-' + values.scale + '-seed' + values.seed + '.json';
  const out = values.out === undefined ? join(tmpdir(), 'kordrun-search-bench', name) : resolve(values.out);
  const rel = relative(REPO_ROOT, out);
  if (!rel.startsWith('..') && !isAbsolute(rel)) fail(2, '--out must be outside the repository.');
  return {
    scaleName: values.scale, scale, seed: int('seed', values.seed, 0, 2 ** 31 - 1), assert: values.assert, out, outLabel: values.out === undefined ? '<system temp>/kordrun-search-bench/' + name : '--out',
    runs: int('runs', values.runs, 1, 1000) ?? scale.runs, ingestBatches: int('ingest-batches', values['ingest-batches'], 1, 5000) ?? scale.ingestBatches,
    ingestIntervalMs: int('ingest-interval-ms', values['ingest-interval-ms'], 0, 10000), prepareSeconds: int('prepare-timeout-seconds', values['prepare-timeout-seconds'], 1, 600),
  };
}

// ---------------------------------------------------------------------------------------------------------------------
// Deterministic generation

// sfc32 (128-bit state) keyed by (seed, stream): streams of different tasks do not overlap, unlike a 32-bit counter generator
// whose per-task streams collide once each task draws millions of values.
function random(seed, stream) {
  let a = seed | 0, b = stream | 0, c = 0x9e3779b9 | 0, d = 0x85ebca6b | 0;
  const next = () => {
    const t = (((a + b) | 0) + d) | 0;
    d = (d + 1) | 0;
    a = b ^ (b >>> 9);
    b = (c + (c << 3)) | 0;
    c = (c << 21) | (c >>> 11);
    c = (c + t) | 0;
    return (t >>> 0) / 4294967296;
  };
  for (let i = 0; i < 24; i++) next();
  return next;
}
const int = (r, n) => Math.floor(r() * n);
const pick = (r, list) => list[int(r, list.length)];
const hex = (r, n) => { let s = ''; while (s.length < n) s += int(r, 0x100000000).toString(16).padStart(8, '0'); return s.slice(0, n); };
function uuid(r) {
  const h = hex(r, 32);
  return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-' + (8 + int(r, 4)).toString(16) + h.slice(17, 20) + '-' + h.slice(20, 32);
}

const EN = ('the audit task review decision index search batch record document revision worker queue change result value check test build ' +
  'branch commit merge release error failure retry timeout config schema table query plan agent prompt report evidence delivery outcome ' +
  'status update field owner process cluster backup restore deploy event token client server request response handler module path file ' +
  'line column limit offset page score rank phrase literal chunk boundary overlap window budget latency throughput memory buffer cache ' +
  'session machine project scope filter category kind source version fingerprint migration upgrade verify verified locking locked stable ' +
  'pending backlog coverage gap notice excerpt reference sequence timestamp was and for with when after before then while because into ' +
  'from this that each every only also not all one two three first second last new old small large fast slow').split(' ');
const BG = ('задачи решение проверка грешка услуга ключ заключване промяна резултат преглед документ версия индекс търсене заявка отговор ' +
  'сървър клиент данни таблица схема миграция архив възстановяване изпълнение тест клон сливане издание и на за с от в не е са след преди ' +
  'когато това всеки само също нов стар бърз бавен първи втори последен').split(' ');

const sentenceOf = words => words[0][0].toUpperCase() + words.join(' ').slice(1) + '.';
function enSentence(r) {
  const words = [];
  for (let i = 6 + int(r, 12); i > 0; i--) words.push(r() < 0.03 ? 'service' : pick(r, EN));
  return sentenceOf(words);
}
function bgSentence(r) {
  const words = [];
  for (let i = 6 + int(r, 12); i > 0; i--) words.push(r() < 0.6 ? pick(r, BG) : pick(r, EN));
  if (r() < 0.1) words.splice(int(r, words.length), 0, '„задача“');
  return sentenceOf(words);
}
function techSentence(r) {
  switch (int(r, 7)) {
    case 0: return 'Stack: at handler (src/lib/review.mjs:' + (1 + int(r, 400)) + ') in worker_pool_' + int(r, 9) + '.';
    case 1: return 'Command node --test tests/audit-search.test.mjs exited ' + int(r, 3) + ' after ' + int(r, 9000) + ' ms.';
    case 2: return 'Commit ' + hex(r, 40) + ' on branch feat/bench-' + int(r, 99) + '.';
    case 3: return 'SQLSTATE 40001 retried by retry_handler_' + int(r, 9) + ' (ECONNRESET, 0x' + hex(r, 4) + ').';
    case 4: return 'blob ' + Buffer.from(hex(r, 114), 'hex').toString('base64');
    case 5: return 'Config key search.prepare_timeout_ms = ' + int(r, 20000) + '; owner_lock_v2 stays.';
    default: return enSentence(r);
  }
}

/** Text of about `bytes` UTF-8 bytes for a profile, with planted terms. */
function textOf(r, bytes, profile, plant = {}) {
  const parts = [];
  let size = 0;
  const push = s => { parts.push(s); size += Buffer.byteLength(s) + 1; };
  push('# ' + sentenceOf([pick(r, EN), pick(r, EN), pick(r, EN)]));
  if (plant.rare) push('The ' + RARE + ' marker appears here.');
  if (r() < 0.06) push('The rollback was verified after the migration.');
  if (r() < 0.03) push('The owner lock was a stale lock after the restart.');
  if (profile === 'tech' && r() < 0.15) push('The listener raised E_PORT_CONFLICT while starting.');
  if (profile === 'tech' && r() < 0.1) push('Only export_conflict was reported by the exporter.');
  if (r() < 0.01) push('Scratch files live under C:\\Users\\bench\\work\\scratch.');
  while (size < bytes) {
    const s = profile === 'bg' ? (r() < 0.7 ? bgSentence(r) : enSentence(r)) : profile === 'tech' ? (r() < 0.5 ? techSentence(r) : enSentence(r)) : enSentence(r);
    push(r() < 0.12 ? s + '\n' : s);
  }
  let text = parts.join(' ') + '\n';
  if (Buffer.byteLength(text) > BIG_MAX) text = Buffer.from(text).subarray(0, BIG_MAX - 8).toString('utf8').replace(/\uFFFD$/, '') + '\n';
  return text;
}

const VISIBLE_PATHS = n => [
  ['decisions/' + n + '.md'], ['reviews/' + n + '.md'], ['evidence/' + n + '-check.md'], ['outcomes/' + n + '.md'], ['plan/' + n + '.md'],
  ['clarifications/' + n + '.md'], ['agents/' + n + '-implementer-result.md'], ['prompts/' + n + '.md'],
];
const ROOT_VISIBLE = ['decisions.md', 'delivery.md', 'findings.md', 'verification.md'];
const HIDDEN = n => ['agents/' + n + '-implementer-prompt.md', 'config/' + n + '.json', 'notes/' + n + '.md'];
const kindOf = path => {
  if (path.startsWith('prompts/')) return 'prompt';
  if (path.startsWith('clarifications/')) return 'clarification';
  if (path.startsWith('plan/')) return 'plan';
  if (path.startsWith('decisions/')) return 'decision';
  if (/^agents\/[^/]+-prompt\.md$/.test(path)) return 'agent-prompt';
  if (/^agents\/[^/]+-result\.md$/.test(path)) return 'agent-result';
  if (path.startsWith('reviews/')) return 'review';
  if (path.startsWith('evidence/')) return 'verification';
  if (path.startsWith('config/')) return 'config-provenance';
  if (path.startsWith('outcomes/')) return 'outcome';
  if (path.startsWith('records/')) return 'record';
  return 'other';
};
const visiblePath = path => ['decision', 'review', 'verification', 'outcome', 'plan', 'clarification', 'agent-result', 'prompt'].includes(kindOf(path)) ||
  /(^|\/)(decisions|verification|review|delivery|findings|follow-up)[.]md$/.test(path);
const isoDay = (r, base = Date.UTC(2026, 0, 1)) => new Date(base + int(r, 340) * 86400000 + int(r, 86400) * 1000).toISOString();

/** Placement of the special documents: [projectIndex, taskIndex] -> list of specials. Deterministic. */
function specials(scale, tasks) {
  const map = new Map();
  const add = (p, t, item) => { const key = p + ':' + (t % tasks); if (!map.has(key)) map.set(key, []); map.get(key).push(item); };
  for (let i = 0; i < scale.bigDocs; i++) add(i % 2, 5 + i * 37, { type: 'big', n: i });
  for (let i = 0; i < scale.binaryDocs; i++) add(i % 2, 11 + i * 41, { type: 'binary', n: i });
  for (let i = 0; i < scale.nulDocs; i++) add(i % 2, 13 + i * 43, { type: 'nul', n: i });
  for (let i = 0; i < scale.secretDocs; i++) add(i % 2, 17 + i * 19, { type: 'secret', n: i });
  add(0, 2, { type: 'adversarial', n: 0 });
  for (const t of [3, 50, tasks - 1]) add(0, t, { type: 'rare' });
  add(1, 4, { type: 'rare' });
  return map;
}

/** One task with its documents, revisions and records (content as Buffers). */
function makeTask(seed, p, t, scale, specialMap, stats) {
  const r = random(seed, p * 100000 + t);
  const tasks = scale.tasksPerProject;
  const created = Date.UTC(2026, 0, 1) + t * Math.floor(330 * 86400000 / tasks);
  const slug = 'bench-' + (p ? 'b' : 'a') + '-' + String(t).padStart(4, '0');
  const taskId = new Date(created).toISOString().slice(0, 10) + '-' + slug;
  const task = { id: uuid(r), slug, taskId, createdAt: new Date(created).toISOString(), batchId: uuid(r), idempotency: hex(r, 64), documents: [], records: [] };
  const extra = specialMap.get(p + ':' + t) ?? [];
  const plantRare = extra.some(item => item.type === 'rare');
  const paths = [];
  const visible = [...ROOT_VISIBLE];
  for (let n = 1; visible.length < scale.docsPerTask + 8; n++) for (const [path] of VISIBLE_PATHS(String(n).padStart(3, '0'))) visible.push(path);
  const want = scale.docsPerTask;
  const hiddenCount = Math.max(1, Math.round(want * 0.12));
  for (let i = 0; i < want - hiddenCount; i++) paths.push(visible[i]);
  for (let i = 0; i < hiddenCount; i++) paths.push(HIDDEN(String(1 + Math.floor(i / 3)).padStart(3, '0'))[i % 3]);
  const addDoc = (path, revisions) => {
    const doc = { id: uuid(r), path, kind: kindOf(path), revisions: [] };
    revisions.forEach((content, index) => {
      doc.revisions.push({ id: uuid(r), revision: index + 1, content, capturedAt: isoDay(r) });
      stats.revisions += 1; stats.bytes += content.length;
      if (visiblePath(path)) { stats.visible_revisions += 1; stats.visible_bytes += content.length; }
    });
    stats.documents += 1;
    task.documents.push(doc);
    return doc;
  };
  paths.forEach((path, index) => {
    const profile = r() < 0.6 ? 'en' : r() < 0.5 ? 'bg' : 'tech';
    const count = 1 + (r() < 0.6 ? 1 : 0) + (r() < 0.3 ? 1 : 0);
    const size = Math.min(60000, 500 + Math.floor(-Math.log(1 - r()) * 2800));
    const revisions = [];
    for (let k = 0; k < count; k++) revisions.push(Buffer.from(textOf(r, size + k * 300, profile, { rare: plantRare && index === 1 && k === count - 1 })));
    addDoc(path, revisions);
  });
  for (const item of extra) {
    if (item.type === 'big') {
      addDoc('evidence/big-' + item.n + '.md', [Buffer.from(textOf(r, BIG_MIN + int(r, BIG_MAX - BIG_MIN - 65536), pick(r, ['en', 'bg', 'tech'])))]);
      stats.big += 1;
    } else if (item.type === 'binary') {
      const bytes = Buffer.from(hex(r, 2 * (4096 + int(r, 60000))), 'hex');
      bytes[0] = 0xc3; bytes[1] = 0x28; // invalid UTF-8 at the start
      addDoc('evidence/raw-' + item.n + '.bin', [bytes]); stats.binary += 1;
    } else if (item.type === 'nul') {
      addDoc('evidence/nul-' + item.n + '.md', [Buffer.from(textOf(r, 3000, 'en') + '\0' + textOf(r, 1000, 'en'))]); stats.nul += 1;
    } else if (item.type === 'secret') {
      const body = textOf(r, 2500, 'en') + '\npassword=' + SECRET_VALUE + item.n + '\nToken ghp_' + hex(r, 36) + ' and postgres://bench:pw@db.invalid/x\n';
      addDoc('decisions/secret-' + item.n + '.md', [Buffer.from(body)]); stats.secret += 1;
    } else if (item.type === 'adversarial') {
      addDoc('evidence/adversarial.md', [Buffer.from('a-'.repeat(1 << 20))]); stats.adversarial += 1;
    }
  }
  // Records: 3 checkpoints, a delivery, a route and a dispatch, and half the time an outcome and a follow-up.
  const types = ['checkpoint', 'route', 'checkpoint', 'dispatch', 'checkpoint', 'delivery'];
  if (r() < 0.5) types.push('follow-up');
  if (r() < 0.5) types.push('outcome');
  types.forEach((type, index) => {
    const sequence = index + 1;
    const summary = (r() < 0.1 ? 'The rollback was verified. ' : '') + (r() < 0.3 ? bgSentence(r) : enSentence(r));
    const event = { type, summary };
    if (type === 'checkpoint') Object.assign(event, { stage: pick(r, ['planning', 'implementing', 'testing']), state: 'in-progress', next_action: enSentence(r) });
    if (type === 'delivery') Object.assign(event, { state: 'published', pr_url: 'https://github.com/bench/repo-' + (p ? 'b' : 'a') + '/pull/' + (t + 1), head_sha: hex(r, 40) });
    if (type === 'outcome') event.outcome = 'merged';
    if (type === 'follow-up') Object.assign(event, { action: 'start', follow_up_id: 'F001' });
    if (type === 'dispatch') Object.assign(event, { role: 'implementer', model: 'bench-model' });
    if (type === 'route') event.route = 'lightweight';
    const recordedAt = new Date(created + sequence * 3600000).toISOString();
    const file = Buffer.from(JSON.stringify({ schema_version: 1, sequence, recorded_at: recordedAt, event, evidence: null }));
    const doc = addDoc('records/' + String(sequence).padStart(6, '0') + '.json', [file]);
    task.records.push({ id: uuid(r), sequence, type, event, recordedAt, sourceRevisionId: doc.revisions[0].id });
    stats.records += 1;
    if (['delivery', 'outcome', 'follow-up', 'checkpoint'].includes(type)) stats.indexed_record_events += 1;
  });
  return task;
}

// ---------------------------------------------------------------------------------------------------------------------
// Measurement helpers

const round = (n, d = 2) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);
function percentiles(values) {
  if (!values.length) return { n: 0, p50_ms: null, p95_ms: null, max_ms: null, mean_ms: null };
  const sorted = [...values].sort((a, b) => a - b);
  const at = p => sorted[Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1))];
  return { n: sorted.length, p50_ms: round(at(50)), p95_ms: round(at(95)), max_ms: round(sorted.at(-1)), mean_ms: round(sorted.reduce((a, b) => a + b, 0) / sorted.length) };
}
// The histogram records the whole timer interval (resolution included, and on Windows the 15.6 ms timer granularity), so the
// delay is the recorded value minus the resolution; the raw values are kept alongside.
const LOOP_RESOLUTION_MS = 10;
function loopMonitor() {
  const histogram = monitorEventLoopDelay({ resolution: LOOP_RESOLUTION_MS });
  histogram.enable();
  return () => {
    histogram.disable();
    const raw = ns => ns / 1e6;
    const delay = ns => round(Math.max(0, raw(ns) - LOOP_RESOLUTION_MS));
    return { samples: histogram.count, p50_ms: delay(histogram.percentile(50)), p95_ms: delay(histogram.percentile(95)), p99_ms: delay(histogram.percentile(99)),
      max_ms: delay(histogram.max), mean_ms: delay(histogram.mean),
      raw_ms: { resolution: LOOP_RESOLUTION_MS, p50: round(raw(histogram.percentile(50))), p95: round(raw(histogram.percentile(95))), max: round(raw(histogram.max)) } };
  };
}
const sleep = ms => new Promise(done => setTimeout(done, ms));
const MB = 1024 * 1024;

function planSummary(plan) {
  const indexes = new Set(), scans = [];
  let matchedRows = null;
  const walk = node => {
    if (!node || typeof node !== 'object') return;
    if (node['Index Name']) indexes.add(node['Index Name']);
    if (node['Relation Name'] === 'search_chunks') {
      scans.push(node['Node Type'] + (node['Index Name'] ? ' ' + node['Index Name'] : ''));
      // The matching scan (not the primary-key lookup of the best chunk): rows that passed the search predicate.
      if (node['Index Name'] !== 'search_chunks_pkey' && matchedRows === null) matchedRows = (node['Actual Rows'] ?? 0) * (node['Actual Loops'] ?? 1);
    }
    for (const child of node.Plans ?? []) walk(child);
  };
  walk(plan?.Plan);
  return { search_chunks_fts_idx: indexes.has('search_chunks_fts_idx'), search_chunks_lit_idx: indexes.has('search_chunks_lit_idx'),
    search_chunks_scope_idx: indexes.has('search_chunks_scope_idx'), search_chunks_matched_rows: matchedRows,
    search_chunks_seq_scan: scans.some(scan => scan.startsWith('Seq Scan')), search_chunks_scans: scans, indexes: [...indexes].sort(),
    execution_ms: round(plan?.['Execution Time']), planning_ms: round(plan?.['Planning Time']) };
}
// Long strings in plans (the literal patterns are about 26 KB each) are cut so the JSON stays readable.
const trimPlan = value => JSON.parse(JSON.stringify(value, (key, v) => (typeof v === 'string' && v.length > 400 ? v.slice(0, 400) + '...[' + v.length + ' chars]' : v)));

// ---------------------------------------------------------------------------------------------------------------------

async function main() {
  const opt = options();
  const phases = {};
  let phaseStart = performance.now();
  const phase = name => { const now = performance.now(); phases[name] = round((now - phaseStart) / 1000, 1); phaseStart = now; };
  const pg = await setupPostgres();
  if (pg.skip) fail(3, 'PostgreSQL is unavailable: ' + pg.skip);
  const mod = name => import(pathToFileURL(join(SERVICE_DIR, 'lib', name)).href);
  let server = null, pool = null, indexPool = null, adminPool = null, preparer = null, indexer = null, admin = null;
  const result = { benchmark: 'kordrun-audit-search', format: 1, generated_at: new Date().toISOString(), scale: opt.scaleName, seed: opt.seed,
    runs: opt.runs, ingest_batches_per_phase: opt.ingestBatches, ingest_interval_ms: opt.ingestIntervalMs, prepare_timeout_seconds: opt.prepareSeconds,
    environment: { harness_mode: pg.mode, node: process.version, platform: process.platform, arch: process.arch, cpus: cpus().length, memory_gb: round(totalmem() / 1024 ** 3, 1) } };
  try {
    const { createPool, endPool, quoteIdent } = await mod('db.mjs');
    const { createHandler, listen, startupChecks } = await mod('service.mjs');
    const { createPreparer } = await mod('search-prepare.mjs');
    const { createIndexer, indexStatus } = await mod('search-index.mjs');
    const { search } = await mod('search.mjs');
    const { SEARCH_INDEX_VERSION } = await mod('search-text.mjs');
    result.index_version = SEARCH_INDEX_VERSION;
    const schema = pg.schema, q = quoteIdent(schema);
    const readPassword = file => readFileSync(file, 'utf8').replace(/\r?\n$/, '');

    // Setup: migrations, credentials.
    progress('setup', { mode: pg.mode });
    const migrated = pg.migrate();
    if (migrated.status !== 0) throw new Error('migrate failed (exit ' + migrated.status + ').');
    const tokens = {};
    for (const key of PROJECTS) {
      tokens[key] = {};
      for (const scope of ['sync', 'audit:read']) {
        const file = join(pg.scratch, key + '-' + scope.replace(':', '-') + '-' + randomBytes(3).toString('hex') + '.json');
        const run = pg.cli(['credential', 'issue', '--project', key, '--label', 'bench ' + scope, '--out', file, ...(scope === 'sync' ? [] : ['--scope', scope])]);
        if (run.status !== 0) throw new Error('credential issue failed (exit ' + run.status + ').');
        tokens[key][scope] = JSON.parse(readFileSync(file, 'utf8')).credential;
      }
    }
    admin = await pg.connect('migrator');
    const serverVersion = (await admin.query('SHOW server_version_num')).rows[0].server_version_num;
    result.environment.postgres_version_num = Number(serverVersion);
    const projectRows = (await admin.query(`SELECT p.id, p.key, c.id AS credential_id FROM ${q}.projects p JOIN ${q}.api_credentials c ON c.project_id = p.id AND c.scope = 'sync' ORDER BY p.key`)).rows;
    const projectIds = Object.fromEntries(projectRows.map(row => [row.key, row.id]));
    const credentialIds = Object.fromEntries(projectRows.map(row => [row.key, row.credential_id]));
    const machine = uuid(random(opt.seed, 999999));
    await admin.query(`INSERT INTO ${q}.machines (id) VALUES ($1) ON CONFLICT DO NOTHING`, [machine]);
    phase('setup');

    // Bulk load as the migrator (deterministic content, one transaction per group of tasks).
    const stats = { projects: PROJECTS.length, tasks: 0, documents: 0, revisions: 0, visible_revisions: 0, records: 0, indexed_record_events: 0,
      bytes: 0, visible_bytes: 0, big: 0, binary: 0, nul: 0, secret: 0, adversarial: 0 };
    const specialMap = specials(opt.scale, opt.scale.tasksPerProject);
    const sampleTasks = {};
    const GROUP = 20;
    for (let p = 0; p < PROJECTS.length; p++) {
      const key = PROJECTS[p];
      for (let t0 = 0; t0 < opt.scale.tasksPerProject; t0 += GROUP) {
        const group = [];
        for (let t = t0; t < Math.min(opt.scale.tasksPerProject, t0 + GROUP); t++) group.push(makeTask(opt.seed, p, t, opt.scale, specialMap, stats));
        stats.tasks += group.length;
        for (const task of group) if (!sampleTasks[key] && task.slug.endsWith('-0007')) sampleTasks[key] = task.taskId;
        await admin.query('BEGIN');
        try {
          await admin.query(`INSERT INTO ${q}.tasks (id, project_id, slug, workflow, branch, tasks_root, created_at, origin_machine_id, task_json, batch_id)
            SELECT x.id, x.project_id, x.slug, 'feature', 'feat/' || x.slug, 'docs/tasks', x.created_at, x.machine, x.task_json, x.batch_id
            FROM json_to_recordset($1::json) AS x(id uuid, project_id uuid, slug text, created_at timestamptz, machine uuid, task_json jsonb, batch_id uuid)`,
          [JSON.stringify(group.map(task => ({ id: task.id, project_id: projectIds[key], slug: task.slug, created_at: task.createdAt, machine, task_json: { id: task.taskId }, batch_id: task.batchId })))]);
          await admin.query(`INSERT INTO ${q}.ingestion_batches (id, project_id, credential_id, machine_id, task_id, idempotency_key, request_sha256, item_count, result)
            SELECT x.id, x.project_id, x.credential_id, x.machine, x.task_id, x.idem, x.idem, x.items, '{"status":"accepted","bench":true}'::jsonb
            FROM json_to_recordset($1::json) AS x(id uuid, project_id uuid, credential_id uuid, machine uuid, task_id uuid, idem text, items int)`,
          [JSON.stringify(group.map(task => ({ id: task.batchId, project_id: projectIds[key], credential_id: credentialIds[key], machine, task_id: task.id, idem: task.idempotency, items: task.documents.length })))]);
          const docs = group.flatMap(task => task.documents.map(doc => ({ id: doc.id, task_id: task.id, path: doc.path, kind: doc.kind, batch_id: task.batchId })));
          await admin.query(`INSERT INTO ${q}.documents (id, task_id, path, kind, batch_id) SELECT x.id, x.task_id, x.path, x.kind, x.batch_id
            FROM json_to_recordset($1::json) AS x(id uuid, task_id uuid, path text, kind text, batch_id uuid)`, [JSON.stringify(docs)]);
          let rows = [], bytes = 0;
          const flush = async () => {
            if (!rows.length) return;
            await admin.query(`INSERT INTO ${q}.document_revisions (id, document_id, revision, content, size, sha256_raw, sha256_utf8_lf, captured_at, batch_id)
              SELECT x.id, x.document_id, x.revision, decode(x.content, 'base64'), x.size, x.sha, x.lf, x.captured_at, x.batch_id
              FROM json_to_recordset($1::json) AS x(id uuid, document_id uuid, revision int, content text, size int, sha text, lf text, captured_at timestamptz, batch_id uuid)`,
            [JSON.stringify(rows)]);
            rows = []; bytes = 0;
          };
          for (const task of group) {
            for (const doc of task.documents) {
              for (const rev of doc.revisions) {
                rows.push({ id: rev.id, document_id: doc.id, revision: rev.revision, content: rev.content.toString('base64'), size: rev.content.length,
                  sha: sha256Raw(rev.content), lf: sha256Utf8Lf(rev.content), captured_at: rev.capturedAt, batch_id: task.batchId });
                bytes += rev.content.length;
                if (bytes >= 8 * MB) await flush();
              }
            }
          }
          await flush();
          const records = group.flatMap(task => task.records.map(rec => ({ id: rec.id, task_id: task.id, sequence: rec.sequence, type: rec.type, event: rec.event,
            recorded_at: rec.recordedAt, source: rec.sourceRevisionId, batch_id: task.batchId })));
          await admin.query(`INSERT INTO ${q}.records (id, task_id, sequence, event_type, event, recorded_at, source_revision_id, batch_id)
            SELECT x.id, x.task_id, x.sequence, x.type, x.event, x.recorded_at, x.source, x.batch_id
            FROM json_to_recordset($1::json) AS x(id uuid, task_id uuid, sequence int, type text, event jsonb, recorded_at timestamptz, source uuid, batch_id uuid)`,
          [JSON.stringify(records)]);
          await admin.query('COMMIT');
        } catch (error) { await admin.query('ROLLBACK').catch(() => {}); throw error; }
      }
      progress('load', { project: key, tasks: stats.tasks, revisions: stats.revisions, mb: round(stats.bytes / MB, 1) });
    }
    await admin.query(`ANALYZE ${q}.tasks, ${q}.documents, ${q}.document_revisions, ${q}.records`);
    result.dataset = { ...stats, mb: round(stats.bytes / MB, 1), visible_mb: round(stats.visible_bytes / MB, 1),
      searchable_items: stats.visible_revisions + stats.indexed_record_events };
    phase('load');

    // The service in this process: one request pool (max 8, as serve), a handler that can be switched to one with an indexer.
    pool = await createPool(pg.database, 'app', { readPassword, max: 8 });
    adminPool = await createPool(pg.database, 'migrator', { readPassword, max: 1, statementTimeoutMs: 600000 });
    const logEvents = {};
    const logger = Object.fromEntries(['info', 'warn', 'error'].map(level => [level, event => { if (event !== 'request') logEvents[level + ':' + event] = (logEvents[level + ':' + event] ?? 0) + 1; }]));
    const checks = await startupChecks(pool, schema);
    let handler = createHandler({ pool, schema, schemaVersion: checks.schemaVersion, logger, indexer: null });
    const started = await listen({ handler: (req, res) => handler(req, res), tls: null, host: '127.0.0.1', port: 0 });
    server = started.server;
    const base = 'http://127.0.0.1:' + started.port;
    let stopLoop = loopMonitor();
    await sleep(2000);
    const loopIdle = stopLoop();

    // API ingest batches: small sync-like batches on dedicated tasks (two documents and two records each).
    const ingestRandom = random(opt.seed, 777777);
    const ingestTasks = {};
    const doc = (path, text) => {
      const content = Buffer.from(text);
      return { path, content_base64: content.toString('base64'), size: content.length, sha256: sha256Raw(content), sha256_utf8_lf: sha256Utf8Lf(content), captured_at: new Date().toISOString() };
    };
    let ingestCounter = 0;
    async function ingestOne(label) {
      const slot = label + '-' + (ingestCounter % 10);
      ingestCounter += 1;
      if (!ingestTasks[slot]) ingestTasks[slot] = { task: { audit_id: uuid(ingestRandom), slug: 'bench-ingest-' + slot, workflow: 'feature', branch: 'feat/ingest', tasks_root: 'docs/tasks', created_at: new Date().toISOString() }, sequence: 0, n: 0 };
      const entry = ingestTasks[slot];
      entry.n += 1;
      const records = [];
      for (const type of ['checkpoint', 'route']) {
        entry.sequence += 1;
        const body = JSON.stringify({ schema_version: 1, sequence: entry.sequence, recorded_at: new Date().toISOString(), event: { type, summary: enSentence(ingestRandom) }, evidence: null });
        records.push(doc('records/' + String(entry.sequence).padStart(6, '0') + '.json', body));
      }
      const body = { schema_version: 1, idempotency_key: hex(ingestRandom, 64), machine_id: machine, client: { runtime: 'kordrun-bench', version: '1' }, task: entry.task,
        documents: [doc('evidence/' + String(entry.n).padStart(4, '0') + '-ingest.md', textOf(ingestRandom, 4000, 'en')), doc('decisions.md', textOf(ingestRandom, 1500 + entry.n, 'en')), ...records], requests: [] };
      const payload = JSON.stringify(body);
      const wallStart = Date.now();
      const started = performance.now();
      const response = await fetch(base + '/v1/projects/bench-a/batches', { method: 'POST', headers: { authorization: 'Bearer ' + tokens['bench-a'].sync, 'content-type': 'application/json' }, body: payload });
      await response.arrayBuffer();
      const ms = performance.now() - started;
      if (response.status !== 200) throw new Error('ingest batch failed with HTTP ' + response.status + '.');
      lastSample = { ms, wallStart, wallEnd: Date.now(), at: started };
      return ms;
    }
    let lastSample = null;
    async function ingestSeries(label, { isActive = () => true } = {}) {
      const all = [], active = [];
      for (let i = 0; i < opt.ingestBatches; i++) {
        const ms = await ingestOne(label);
        all.push(ms);
        if (isActive()) active.push(ms);
        if (opt.ingestIntervalMs) await sleep(opt.ingestIntervalMs);
      }
      return { all, active };
    }

    // Phase: indexer off.
    progress('ingest-off', { batches: opt.ingestBatches });
    stopLoop = loopMonitor();
    const off = await ingestSeries('off');
    const loopOff = stopLoop();
    phase('ingest_off');

    // Phase: the in-service catch-up over the whole backlog (the backfill), with paced ingest and health probes.
    preparer = createPreparer({ timeoutMs: opt.prepareSeconds * 1000 });
    indexPool = await createPool(pg.database, 'app', { readPassword, max: 1 });
    // The end of the catch-up: the indexer counts the backlog only when a backlog selection comes back empty (repair F3), and
    // then clears its catch-up flag. The index pool is observed (connect() hands out a client whose query() is timed) to
    // see that statement; indexer.idle() is the fallback. Only the indexer uses this pool.
    let catchUpEnd = null;
    const BACKLOG_COUNT = /^SELECT count\(\*\)::int AS n FROM \(/;
    const observedPool = {
      async connect() {
        const client = await indexPool.connect();
        return new Proxy(client, { get(target, prop) {
          if (prop === 'query') {
            return async (...args) => {
              const out = await target.query(...args);
              if (catchUpEnd === null && typeof args[0] === 'string' && BACKLOG_COUNT.test(args[0])) catchUpEnd = performance.now();
              return out;
            };
          }
          const value = target[prop];
          return typeof value === 'function' ? value.bind(target) : value;
        } });
      },
    };
    indexer = createIndexer({ pool: observedPool, schema, logger, preparer });
    handler = createHandler({ pool, schema, schemaVersion: checks.schemaVersion, logger, indexer });
    progress('catch-up', { searchable_items: result.dataset.searchable_items });
    const catchUpStartedAt = new Date();
    const catchUpStart = performance.now();
    stopLoop = loopMonitor();
    indexer.start();
    const idle = indexer.idle().then(() => { catchUpEnd ??= performance.now(); });
    const health = [];
    let probing = false;
    const probe = setInterval(async () => {
      if (probing || catchUpEnd !== null) return;
      probing = true;
      const started = performance.now();
      try { const response = await fetch(base + '/v1/health'); await response.arrayBuffer(); health.push(performance.now() - started); } catch { /* counted as missing */ } finally { probing = false; }
    }, 250);
    // Paced ingest through to the end of the catch-up (at least --ingest-batches batches); every sample keeps its times.
    const catchUpSamples = [];
    let catchUpBatches = 0, loopCatchUp = null;
    while (catchUpEnd === null || catchUpBatches < opt.ingestBatches) {
      await ingestOne('catchup');
      catchUpBatches += 1;
      catchUpSamples.push({ ...lastSample, during: catchUpEnd === null });
      if (catchUpEnd !== null && !loopCatchUp) loopCatchUp = stopLoop(); // the event-loop window ends with the catch-up
      if (opt.ingestIntervalMs) await sleep(opt.ingestIntervalMs);
    }
    loopCatchUp ??= stopLoop();
    clearInterval(probe);
    await idle; // no more kicks: the loop drains and stops
    const catchUpEndedAt = new Date(catchUpStartedAt.getTime() + (catchUpEnd - catchUpStart));
    const catchUpSeconds = (catchUpEnd - catchUpStart) / 1000;
    const during = { active: catchUpSamples.filter(sample => sample.during).map(sample => sample.ms), all: catchUpSamples.map(sample => sample.ms) };
    // Distribution of the during-catch-up samples over tenths of the catch-up.
    const deciles = Array.from({ length: 10 }, (_, index) => {
      const lo = catchUpStart + (index / 10) * (catchUpEnd - catchUpStart), hi = catchUpStart + ((index + 1) / 10) * (catchUpEnd - catchUpStart);
      const values = catchUpSamples.filter(sample => sample.during && sample.at >= lo && sample.at < hi).map(sample => sample.ms);
      const stats = percentiles(values);
      return { tenth: index + 1, n: stats.n, p50_ms: stats.p50_ms, p95_ms: stats.p95_ms, max_ms: stats.max_ms };
    });
    phase('catch_up');
    const afterCatchUp = await indexStatus(adminPool, schema);
    const totals = { documents: { scope: 0, indexed: 0, skipped: 0, failed: 0, backlog: 0 }, records: { scope: 0, indexed: 0, skipped: 0, failed: 0, backlog: 0 } };
    for (const entry of afterCatchUp.projects) for (const source of ['documents', 'records']) for (const k of Object.keys(totals[source])) totals[source][k] += entry[source][k];
    const work = (await admin.query(`SELECT count(*)::int AS items, COALESCE(sum(CASE WHEN si.source = 'document' THEN v.size ELSE 0 END), 0)::bigint AS bytes,
        COALESCE(sum(si.text_chars), 0)::bigint AS chars, COALESCE(sum(si.chunks), 0)::bigint AS chunks
      FROM ${q}.search_items si LEFT JOIN ${q}.document_revisions v ON si.source = 'document' AND v.id = si.item_id
      WHERE si.index_version = $2 AND si.indexed_at <= $1`, [catchUpEndedAt.toISOString(), SEARCH_INDEX_VERSION])).rows[0];
    const timeouts = (await admin.query(`SELECT count(*)::int AS attempts, count(DISTINCT f.item_id)::int AS items,
        count(*) FILTER (WHERE f.failed_at BETWEEN $1 AND $2)::int AS during_catch_up,
        count(*) FILTER (WHERE d.path = 'evidence/adversarial.md')::int AS adversarial_attempts
      FROM ${q}.search_failures f LEFT JOIN ${q}.document_revisions v ON f.source = 'document' AND v.id = f.item_id LEFT JOIN ${q}.documents d ON d.id = v.document_id
      WHERE f.code = 'transform-timeout'`, [catchUpStartedAt.toISOString(), catchUpEndedAt.toISOString()])).rows[0];
    result.backfill = {
      path: 'in-service catch-up (createIndexer.start over the whole backlog: indexPending passes of 50 items sharing one attempt per catch-up, one app connection, the worker preparer)',
      seconds: round(catchUpSeconds, 1), items: Number(work.items), items_per_second: round(Number(work.items) / catchUpSeconds, 1),
      source_mb: round(Number(work.bytes) / MB, 1), mb_per_second: round(Number(work.bytes) / MB / catchUpSeconds, 2),
      text_chars: Number(work.chars), chunks: Number(work.chunks), coverage_after: totals,
      transform_timeouts: { attempts: timeouts.attempts, items: timeouts.items, during_catch_up: timeouts.during_catch_up, adversarial_attempts: timeouts.adversarial_attempts },
      failures_by_code: afterCatchUp.failures_by_code,
      end_detected_by: 'backlog count after an empty selection (observed on the index pool), else indexer.idle()',
    };
    // Ingest samples whose request overlapped a transform-timeout of the adversarial document: the timed-out preparation ran
    // from (failed_at - prepare timeout) to failed_at (same machine clock).
    const windows = (await admin.query(`SELECT (extract(epoch FROM f.failed_at) * 1000)::float8 AS end_ms FROM ${q}.search_failures f
        JOIN ${q}.document_revisions v ON f.source = 'document' AND v.id = f.item_id JOIN ${q}.documents d ON d.id = v.document_id
      WHERE f.code = 'transform-timeout' AND d.path = 'evidence/adversarial.md' ORDER BY f.failed_at`)).rows
      .map(row => ({ start: Number(row.end_ms) - opt.prepareSeconds * 1000, end: Number(row.end_ms) }));
    const overlapping = catchUpSamples.filter(sample => windows.some(window => sample.wallStart < window.end && sample.wallEnd > window.start)).map(sample => sample.ms);
    const catchUpIngest = {
      ...percentiles(during.active), batches_total: catchUpSamples.length, batches_after_catch_up_ended: during.all.length - during.active.length,
      first_sample_s: round(((catchUpSamples.find(sample => sample.during)?.at ?? catchUpStart) - catchUpStart) / 1000, 1),
      last_sample_s: round(((catchUpSamples.filter(sample => sample.during).at(-1)?.at ?? catchUpStart) - catchUpStart) / 1000, 1),
      catch_up_s: round(catchUpSeconds, 1), by_tenth_of_catch_up: deciles,
      overlapping_adversarial_timeout: { windows: windows.length, ...percentiles(overlapping) },
    };
    result.health_during_catch_up = { ...percentiles(health), probes_expected_every_ms: 250 };
    progress('catch-up-done', { seconds: result.backfill.seconds, items: result.backfill.items });

    // Phase: steady state with the indexer on (each batch kicks its new items).
    progress('ingest-steady', { batches: opt.ingestBatches });
    stopLoop = loopMonitor();
    const steady = await ingestSeries('steady');
    await indexer.idle();
    const loopSteady = stopLoop();
    phase('ingest_steady');
    result.event_loop = { definition: 'delay = recorded timer interval - ' + LOOP_RESOLUTION_MS + ' ms resolution; idle is a 2 s idle baseline of this process',
      idle: loopIdle, indexer_off: loopOff, catch_up: loopCatchUp, steady: loopSteady };
    result.ingest = {
      indexer_off: percentiles(off.all),
      indexer_on_catch_up: catchUpIngest,
      indexer_on_steady: percentiles(steady.all),
    };

    // ANALYZE as the operator run does, then sizes.
    await admin.query(`ANALYZE ${q}.search_items, ${q}.search_failures, ${q}.search_chunks`);
    const sizeOf = async name => (await admin.query(`SELECT pg_relation_size(c.oid)::bigint AS heap, COALESCE(pg_total_relation_size(NULLIF(c.reltoastrelid, 0)), 0)::bigint AS toast,
        pg_indexes_size(c.oid)::bigint AS indexes, pg_total_relation_size(c.oid)::bigint AS total FROM pg_class c WHERE c.oid = to_regclass($1)`, [q + '.' + name])).rows[0];
    const sizes = {};
    for (const table of ['search_chunks', 'search_items', 'search_failures', 'document_revisions', 'records']) {
      const row = await sizeOf(table);
      sizes[table] = Object.fromEntries(Object.entries(row).map(([k, v]) => [k + '_mb', round(Number(v) / MB, 2)]));
    }
    for (const index of ['search_chunks_fts_idx', 'search_chunks_lit_idx', 'search_chunks_scope_idx', 'search_chunks_pkey', 'search_items_project_idx']) {
      sizes[index + '_mb'] = round(Number((await admin.query('SELECT pg_relation_size(to_regclass($1))::bigint AS b', [q + '.' + index])).rows[0].b ?? 0) / MB, 2);
    }
    const visibleTextMb = Number(work.chars) / MB;
    sizes.search_total_mb = round(['search_chunks', 'search_items', 'search_failures'].reduce((sum, table) => sum + sizes[table].total_mb, 0), 2);
    sizes.ratio_search_total_to_indexed_text = round(sizes.search_total_mb / visibleTextMb, 2);
    result.sizes = sizes;
    phase('sizes');

    // Queries: HTTP latency over runs, a per-statement breakdown and EXPLAIN per class.
    const read = tokens['bench-a']['audit:read'];
    const task = sampleTasks['bench-a'];
    const classes = {
      common_term: { query: 'service' },
      rare_term: { query: RARE },
      phrase: { query: '"stale lock"' },
      literal_identifier: { query: 'port_conflict', mode: 'literal' },
      bulgarian: { query: 'задача' },
      bulgarian_prefix: { query: 'задач*' },
      task_filter: { query: 'service', task },
      kind_filter: { query: 'rollback', kind: 'decision' },
      category_filter: { query: 'rollback', category: 'verification' },
      record_source: { query: 'rollback', source: 'record' },
      all_revisions: { query: 'rollback', revisions: 'all' },
      page_5: { query: 'service', after: 48, limit: 12 },
    };
    // Unfiltered queries with selective terms: the "ordinary" queries of criterion 19 (common terms and filtered queries may
    // legitimately prefer another plan; their plans are reported, not asserted).
    const ORDINARY_TEXT = ['rare_term', 'phrase', 'bulgarian'];
    const auth = { projectId: projectIds['bench-a'], projectKey: 'bench-a' };
    async function direct(args, { explain = false } = {}) {
      const client = await pool.connect();
      const statements = [];
      try {
        await client.query('BEGIN READ ONLY');
        await client.query('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ');
        let budgetMs = 0;
        const proxy = { query: async (sql, values) => {
          if (/^SELECT set_config\('statement_timeout'/.test(sql)) {
            const started = performance.now();
            try { return await client.query(sql, values); } finally { budgetMs += performance.now() - started; }
          }
          const started = performance.now();
          const out = await client.query(sql, values);
          statements.push({ sql, values, ms: performance.now() - started });
          return out;
        } };
        const callStarted = performance.now();
        const body = await search(proxy, q, auth, { limit: 12, after: 0, ...args });
        const callMs = performance.now() - callStarted;
        // Statement order in search(): reduce (text and phrase), page, count, coverage, gaps, then (index version 2) one
        // confirmation statement for the excerpt anchors when a page has located matches.
        const labels = (args.mode === 'literal' ? [] : ['reduce']).concat(['page', 'count', 'coverage', 'gaps', 'confirm']);
        const timed = Object.fromEntries(statements.map((entry, index) => [labels[index] ?? 'statement_' + index, entry.ms]));
        timed.search_call = callMs;
        // Work in this process outside SQL (parsing, excerpt location and rendering), excluding the set_config round trips.
        timed.outside_sql = Math.max(0, callMs - budgetMs - statements.reduce((sum, entry) => sum + entry.ms, 0));
        let plans = null;
        if (explain) {
          plans = {};
          await client.query("SELECT set_config('statement_timeout', '120000', true)");
          for (const [index, entry] of statements.entries()) {
            const label = labels[index];
            if (!['page', 'count', 'coverage'].includes(label)) continue;
            const plan = (await client.query('EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ' + entry.sql, entry.values)).rows[0]['QUERY PLAN'][0];
            plans[label] = { plan_uses: planSummary(plan), plan: trimPlan(plan) };
          }
        }
        await client.query('COMMIT');
        return { body, timed, plans };
      } catch (error) {
        await client.query('ROLLBACK').catch(() => {});
        throw error;
      } finally { client.release(); }
    }
    result.queries = {};
    for (const [name, args] of Object.entries(classes)) {
      progress('query', { class: name });
      const params = new URLSearchParams(Object.entries(args).map(([k, v]) => [k, String(v)]));
      const url = base + '/v1/projects/bench-a/review/search?' + params;
      const call = async () => {
        const started = performance.now();
        const response = await fetch(url, { headers: { authorization: 'Bearer ' + read } });
        const body = await response.json().catch(() => null);
        return { ms: performance.now() - started, status: response.status, body };
      };
      const warm = await call();
      const latencies = [], statuses = {};
      for (let i = 0; i < opt.runs; i++) {
        const run = await call();
        latencies.push(run.ms);
        statuses[run.status] = (statuses[run.status] ?? 0) + 1;
      }
      const breakdown = {};
      const breakdownRuns = Math.min(opt.runs, 10);
      let explained = null;
      for (let i = 0; i < breakdownRuns; i++) {
        const { timed, plans } = await direct(args, { explain: i === 0 });
        if (plans) explained = plans;
        for (const [label, ms] of Object.entries(timed)) (breakdown[label] ??= []).push(ms);
      }
      result.queries[name] = {
        params: Object.fromEntries(Object.entries(args).map(([k, v]) => [k, k === 'task' ? '<sample task id>' : v])),
        http: { ...percentiles(latencies), statuses },
        total: warm.body?.total ?? null, total_capped: warm.body?.total_capped ?? null, returned: warm.body?.items?.length ?? null, warm_status: warm.status,
        statements: Object.fromEntries(Object.entries(breakdown).map(([label, values]) => [label, percentiles(values)])),
        plan_uses: Object.fromEntries(Object.entries(explained ?? {}).map(([label, entry]) => [label, entry.plan_uses])),
        explain: Object.fromEntries(Object.entries(explained ?? {}).map(([label, entry]) => [label, entry.plan])),
      };
    }
    const coverageRuns = ['coverage', 'gaps'].map(label => result.queries.rare_term.statements[label]);
    result.coverage_alone = { scope: 'project bench-a, no task filter (statements captured from the rare_term class)', coverage: coverageRuns[0], gaps: coverageRuns[1] };
    const projectChunks = Number((await admin.query(`SELECT count(*)::int AS n FROM ${q}.search_chunks WHERE project_id = $1 AND index_version = $2`, [projectIds['bench-a'], SEARCH_INDEX_VERSION])).rows[0].n);
    const access = uses => !uses ? 'not-explained' : uses.search_chunks_seq_scan ? 'seq-scan' : uses.search_chunks_lit_idx ? 'lit_idx'
      : uses.search_chunks_fts_idx ? 'fts_idx' : uses.search_chunks_scope_idx ? 'scope_idx-only' : 'other';
    result.plan_uses = Object.fromEntries(Object.entries(result.queries).map(([name, entry]) => [name, {
      page: entry.plan_uses.page ? { access: access(entry.plan_uses.page), fts: entry.plan_uses.page.search_chunks_fts_idx, lit: entry.plan_uses.page.search_chunks_lit_idx,
        scope: entry.plan_uses.page.search_chunks_scope_idx, seq: entry.plan_uses.page.search_chunks_seq_scan, scans: entry.plan_uses.page.search_chunks_scans,
        matched_chunks: entry.plan_uses.page.search_chunks_matched_rows,
        matched_share_of_project_chunks: projectChunks ? round(entry.plan_uses.page.search_chunks_matched_rows / projectChunks, 3) : null } : null,
      count: entry.plan_uses.count ? { access: access(entry.plan_uses.count), fts: entry.plan_uses.count.search_chunks_fts_idx, lit: entry.plan_uses.count.search_chunks_lit_idx, seq: entry.plan_uses.count.search_chunks_seq_scan } : null,
    }]));
    // Every class grouped by how its page statement reads search_chunks (Seq Scans included, not only the asserted classes).
    result.index_use = { project_chunks: projectChunks, by_access: {} };
    for (const [name, entry] of Object.entries(result.plan_uses)) (result.index_use.by_access[entry.page?.access ?? 'not-explained'] ??= []).push(name);
    phase('queries');

    // Redaction: the planted secret value is not findable in any mode.
    const secretTotals = {};
    for (const mode of ['text', 'phrase', 'literal']) {
      const response = await fetch(base + '/v1/projects/bench-a/review/search?' + new URLSearchParams({ query: SECRET_VALUE + '0', mode }), { headers: { authorization: 'Bearer ' + read } });
      const body = await response.json().catch(() => null);
      secretTotals[mode] = response.status === 200 ? body.total : 'http-' + response.status;
    }
    const secretRows = Number((await admin.query(`SELECT count(*)::int AS n FROM ${q}.search_chunks WHERE norm LIKE $1 OR body LIKE $1`, ['%' + SECRET_VALUE + '%'])).rows[0].n);
    result.checks = { secret_search_totals: secretTotals, secret_rows_in_index: secretRows, log_events: logEvents };

    // Criterion 19.
    const failures = [];
    for (const name of ORDINARY_TEXT) if (!result.queries[name].plan_uses.page?.search_chunks_fts_idx) failures.push('plan_uses.' + name + '.fts_idx');
    if (!result.queries.literal_identifier.plan_uses.page?.search_chunks_lit_idx) failures.push('plan_uses.literal_identifier.lit_idx');
    if (!(loopCatchUp.p95_ms <= THRESHOLDS.event_loop_catch_up_p95_ms)) failures.push('event_loop.catch_up.p95_ms');
    const offP95 = result.ingest.indexer_off.p95_ms;
    const within = p95 => p95 !== null && offP95 !== null && (p95 <= offP95 * (1 + THRESHOLDS.ingest_relative) || p95 <= offP95 + THRESHOLDS.ingest_absolute_ms);
    if (result.ingest.indexer_on_catch_up.n < THRESHOLDS.min_catch_up_ingest_samples) failures.push('ingest.indexer_on_catch_up.samples');
    else if (!within(result.ingest.indexer_on_catch_up.p95_ms)) failures.push('ingest.indexer_on_catch_up.p95_ms');
    // The same ingest rule for the samples that overlapped the adversarial document's timed-out preparation.
    const overlap = result.ingest.indexer_on_catch_up.overlapping_adversarial_timeout;
    if (!(overlap.n >= 1)) failures.push('ingest.indexer_on_catch_up.overlapping_adversarial_timeout.samples');
    else if (!within(overlap.p95_ms)) failures.push('ingest.indexer_on_catch_up.overlapping_adversarial_timeout.p95_ms');
    if (!within(result.ingest.indexer_on_steady.p95_ms)) failures.push('ingest.indexer_on_steady.p95_ms');
    if (!(result.backfill.transform_timeouts.adversarial_attempts >= 1 && result.backfill.transform_timeouts.during_catch_up >= 1)) failures.push('backfill.transform_timeouts.adversarial');
    if (Object.values(secretTotals).some(total => total !== 0) || secretRows !== 0) failures.push('checks.secret');
    result.criterion_19 = {
      thresholds: { ...THRESHOLDS, ordinary_text_classes: ORDINARY_TEXT, literal_class: 'literal_identifier',
        ordinary_text_note: 'The benchmark\'s choice of "ordinary" (unfiltered, selective terms), not a list from the plan. Every other class is reported under index_use, including Seq Scans.',
        ingest_rule: 'indexer-on p95 <= indexer-off p95 x 1.25, or <= indexer-off p95 + 20 ms (catch-up, steady, and catch-up samples overlapping the adversarial timeout)' },
      asserted: opt.assert, passed: failures.length === 0, failures,
    };
    result.phases_seconds = phases;
    result.limitations = [
      '--baseline-service (ingest on a worktree of main) is not implemented; the indexer-off phase of this code is the ingest baseline.',
      'The backfill is the in-service catch-up path; search-index run uses the same indexPending code with unlimited passes and is not timed separately.',
      'Catch-up ingest is paced through to the end of the catch-up, so each catch-up batch also kicks indexing of its own items; the end is detected from the indexer\'s backlog count on the observed index pool.',
      'The client, the HTTP service and the indexer share one process and one machine with PostgreSQL; numbers are comparative, not capacity figures.',
      'ANALYZE runs on the search tables before the query phase (as search-index run does); plans right after an in-service catch-up depend on autovacuum.',
      'Plans and timings come from one run per scale and seed; repeated runs vary with machine load.',
    ];
  } catch (error) {
    // Keep the measured partial result.
    result.error = { code: error?.code ?? null, phase_seconds_so_far: phases };
    try { mkdirSync(join(opt.out, '..'), { recursive: true }); writeFileSync(opt.out, JSON.stringify(result, null, 2) + '\n'); } catch { /* best effort */ }
    throw error;
  } finally {
    try { await indexer?.stop(); } catch { /* best effort */ }
    try { await preparer?.close(); } catch { /* best effort */ }
    if (server) await new Promise(done => { server.close(() => done()); server.closeAllConnections?.(); });
    const { endPool } = await mod('db.mjs');
    await endPool(indexPool); await endPool(pool); await endPool(adminPool);
    await admin?.end().catch(() => {});
    await pg.teardown();
  }

  mkdirSync(join(opt.out, '..'), { recursive: true });
  writeFileSync(opt.out, JSON.stringify(result, null, 2) + '\n');
  const summary = {
    ok: result.criterion_19.passed || !opt.assert, scale: result.scale, seed: result.seed, written_to: opt.outLabel,
    dataset: { revisions: result.dataset.revisions, mb: result.dataset.mb, searchable_items: result.dataset.searchable_items },
    backfill: { seconds: result.backfill.seconds, items_per_second: result.backfill.items_per_second, mb_per_second: result.backfill.mb_per_second, transform_timeouts: result.backfill.transform_timeouts },
    event_loop_p95_ms: { off: result.event_loop.indexer_off.p95_ms, catch_up: result.event_loop.catch_up.p95_ms, steady: result.event_loop.steady.p95_ms },
    ingest_p95_ms: { off: result.ingest.indexer_off.p95_ms, catch_up: result.ingest.indexer_on_catch_up.p95_ms, catch_up_samples: result.ingest.indexer_on_catch_up.n,
      catch_up_by_tenth_n: result.ingest.indexer_on_catch_up.by_tenth_of_catch_up.map(entry => entry.n),
      overlapping_adversarial_timeout: [result.ingest.indexer_on_catch_up.overlapping_adversarial_timeout.n, result.ingest.indexer_on_catch_up.overlapping_adversarial_timeout.p95_ms],
      steady: result.ingest.indexer_on_steady.p95_ms },
    index_use: result.index_use.by_access,
    query_p50_p95_ms: Object.fromEntries(Object.entries(result.queries).map(([name, entry]) => [name, [entry.http.p50_ms, entry.http.p95_ms]])),
    criterion_19: { passed: result.criterion_19.passed, failures: result.criterion_19.failures },
  };
  process.stdout.write(JSON.stringify(summary, null, 2) + '\n');
  if (opt.assert && !result.criterion_19.passed) {
    process.stderr.write('criterion 19 failed: ' + result.criterion_19.failures.join(', ') + '\n');
    process.exitCode = 1;
  }
}

main().catch(error => {
  // Labels only: no SQL text, settings or paths (pg error messages can quote values, so only the code is shown).
  process.stderr.write('benchmark failed: ' + (error?.code ? 'database error ' + error.code : String(error?.message ?? error).replace(/[A-Za-z]:[\\/][^\s'"]*|\/(?:home|Users|tmp|mnt)\/[^\s'"]*/g, '<path>')) + '\n');
  process.exitCode = 1;
});
