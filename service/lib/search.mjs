// review/search (plan D5, D8-D10, D12): project-scoped text, phrase and literal search over the derived index. Every user value
// is a bound parameter; only the SQL structure is generated, from fixed enums. Runs inside the review API's REPEATABLE READ,
// READ ONLY transaction with one time budget for all statements.
import { HttpError } from './errors.mjs';
import { SEARCH_RECORD_TYPES } from './record-view.mjs';
import { VISIBLE, taskIdentity } from './review-scope.mjs';
import { excerpt, MAX_FAILURES, parseQuery, SEARCH_INDEX_VERSION, searchConfig, wordBracketARE } from './search-text.mjs';
import { UUID } from './validate.mjs';

// Generate the literal-mode word class (about 0.1 s) when the service loads, not on the first literal request.
wordBracketARE();

const PARSED = Symbol('kordrun-search-request');
const MAX_WINDOW = 1000;
const MAX_GAPS = 20;
const MIN_REMAINING_MS = 50;
const TYPES = [...SEARCH_RECORD_TYPES];
const NOTICE = 'Search covers indexed, redacted, review-visible text only. An empty or short result is not proof that no evidence exists.';
export const SEARCH_CATEGORIES = Object.freeze(['decisions', 'findings', 'verification', 'followups', 'outcomes', 'plans', 'prompts', 'progress']);
const KEYS = new Set(['query', 'mode', 'revisions', 'source', 'category', 'kind', 'follow_up', 'since', 'until',
  'id', 'task', 'repo', 'pr', 'commit', 'after', 'limit']);
const FILTERS = ['category', 'kind', 'follow_up', 'since', 'until', 'id', 'task', 'repo', 'pr', 'commit'];

// Document categories use the same kind-or-path rules as the existing review operations (set membership).
const DOCUMENT_CATEGORY = {
  decisions: `(d.kind = 'decision' OR d.path ~ '(^|/)decisions[.]md$')`,
  findings: `(d.kind IN ('review', 'agent-result') OR d.path ~ '(^|/)(review|findings)[.]md$')`,
  verification: `(d.kind = 'verification' OR d.path ~ '(^|/)(verification|delivery)[.]md$')`,
  followups: `d.path ~ '(^|/)follow-up[.]md$'`,
  outcomes: `d.kind = 'outcome'`,
  plans: `d.kind = 'plan'`,
  prompts: `d.kind IN ('prompt', 'clarification')`,
  progress: 'false',
};
const RECORD_CATEGORY = { verification: 'delivery', followups: 'follow-up', outcomes: 'outcome', progress: 'checkpoint' };
const CATEGORY_OF_RECORD = { delivery: 'verification', 'follow-up': 'followups', outcome: 'outcomes', checkpoint: 'progress' };
const DOCUMENT_LABELS = [
  ['decisions', (kind, path) => kind === 'decision' || /(^|\/)decisions[.]md$/.test(path)],
  ['findings', (kind, path) => kind === 'review' || kind === 'agent-result' || /(^|\/)(review|findings)[.]md$/.test(path)],
  ['verification', (kind, path) => kind === 'verification' || /(^|\/)(verification|delivery)[.]md$/.test(path)],
  ['followups', (kind, path) => /(^|\/)follow-up[.]md$/.test(path)],
  ['outcomes', kind => kind === 'outcome'],
  ['plans', kind => kind === 'plan'],
  ['prompts', kind => kind === 'prompt' || kind === 'clarification'],
];
/** The response category of a document: the first matching label in the D9 order. */
export const documentCategory = (kind, path) => DOCUMENT_LABELS.find(([, test]) => test(kind, path ?? ''))?.[0] ?? null;

const bad = () => new HttpError(400, 'invalid-request', 'Invalid search parameters.');
const timeout = () => new HttpError(503, 'search-timeout', 'The search exceeded its time budget.');

function timestamp(value) {
  if (value === undefined || value === null) return null;
  if (typeof value !== 'string') throw bad();
  let iso;
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) iso = value + 'T00:00:00.000Z';
  else if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,6})?Z$/.test(value)) iso = value;
  else throw bad();
  const ms = Date.parse(iso);
  if (!Number.isFinite(ms) || new Date(ms).toISOString().slice(0, 19) !== iso.slice(0, 19)) throw bad();
  return iso;
}

const integer = (value, min, max, fallback) => {
  if (value === undefined || value === null) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw bad();
  return value;
};

/**
 * Validate review/search arguments (as produced by the review parser: numbers already converted) and parse the query.
 * Throws HttpError 400 invalid-request or 422 query-unsearchable.
 */
export function parseSearch(args) {
  if (!args || typeof args !== 'object') throw bad();
  if (args[PARSED]) return args;
  for (const key of Object.keys(args)) if (!KEYS.has(key)) throw bad();
  const pick = (key, values, fallback) => {
    const value = args[key] ?? fallback;
    if (!values.includes(value)) throw bad();
    return value;
  };
  const mode = pick('mode', ['text', 'phrase', 'literal'], 'text');
  const revisions = pick('revisions', ['latest', 'all'], 'latest');
  const source = pick('source', ['all', 'document', 'record'], 'all');
  const category = args.category === undefined ? null : pick('category', SEARCH_CATEGORIES);
  const text = (key, pattern, max = 300) => {
    const value = args[key];
    if (value === undefined || value === null) return null;
    if (typeof value !== 'string' || value.length > max || !pattern.test(value)) throw bad();
    return value;
  };
  const kind = text('kind', /^[a-z][a-z0-9-]{0,79}$/);
  const followUp = text('follow_up', /^F[0-9]{3,6}$/);
  const id = text('id', UUID);
  const task = text('task', /^[a-z0-9][a-z0-9-]{0,199}$/);
  const repo = text('repo', /^[a-z0-9_.-]+\/[a-z0-9_.-]+$/i);
  const commit = text('commit', /^[a-f0-9]{40}$/i);
  const pr = integer(args.pr, 1, 999999999, null);
  if (pr && !repo) throw bad();
  const limit = integer(args.limit, 1, 40, 12);
  const after = integer(args.after, 0, MAX_WINDOW, 0);
  if (after + limit > MAX_WINDOW) throw bad();
  const since = timestamp(args.since), until = timestamp(args.until);
  const parsed = parseQuery(mode, args.query);
  const filters = {};
  for (const key of FILTERS) if (args[key] !== undefined && args[key] !== null) filters[key] = args[key];
  return { [PARSED]: true, mode, revisions, source, category, kind, follow_up: followUp, since, until, id, task,
    repo: repo?.toLowerCase() ?? null, pr, commit: commit?.toLowerCase() ?? null, after, limit, parsed, filters };
}

// Positional parameter builder: P(value) -> '$n'.
function parameters() {
  const values = [];
  const P = value => { values.push(value); return '$' + values.length; };
  P.values = values;
  return P;
}

function itemQuery(item, cfg, P) {
  const input = P(item.input) + '::text';
  if (item.kind === 'prefix') return `to_tsquery(${cfg}, ${input} || ':*')`;
  return `${item.kind === 'phrase' ? 'phraseto_tsquery' : 'plainto_tsquery'}(${cfg}, ${input})`;
}

// The copied find() task predicate (review.mjs), with its own parameters. find() itself is unchanged.
function taskCte(q, s, auth, P) {
  const url = s.pr ? 'https://github.com/' + s.repo + '/pull/' + s.pr : null;
  const project = P(auth.projectId), id = P(s.id), task = P(s.task), pr = P(url), commit = P(s.commit), repo = P(s.repo);
  return `st AS (SELECT t.id, ${taskIdentity(q)} AS task_key, t.slug
    FROM ${q}.tasks t JOIN ${q}.projects p ON p.id = t.project_id
    WHERE t.project_id = ${project}::uuid AND (${id}::uuid IS NULL OR t.id = ${id}::uuid)
      AND (${task}::text IS NULL OR ${taskIdentity(q)} = ${task}::text OR t.slug = ${task}::text)
      AND ((${pr}::text IS NULL AND ${commit}::text IS NULL AND (${repo}::text IS NULL OR lower(p.repository_slug) = ${repo}::text))
        OR EXISTS (SELECT 1 FROM ${q}.records dl WHERE dl.task_id = t.id AND dl.event_type = 'delivery'
          AND (${pr}::text IS NULL OR (length(dl.event->>'pr_url') <= 400 AND lower(dl.event->>'pr_url') = ${pr}::text))
          AND (${commit}::text IS NULL OR (length(dl.event->>'head_sha') <= 64 AND lower(dl.event->>'head_sha') = ${commit}::text))
          AND (${repo}::text IS NULL OR split_part(lower(dl.event->>'pr_url'), '/pull/', 1) = 'https://github.com/' || ${repo}::text))))`;
}

// Item filters for documents (aliases v, d, f) and records (aliases r, f); VISIBLE and the type list are re-applied here.
function documentFilters(q, s, P) {
  const parts = [VISIBLE];
  if (s.source === 'record') parts.push('false');
  if (s.revisions === 'latest') {
    parts.push(`NOT EXISTS (SELECT 1 FROM ${q}.document_revisions nv WHERE nv.document_id = v.document_id AND nv.revision > v.revision)`);
  }
  if (s.kind) parts.push(`d.kind = ${P(s.kind)}::text`);
  if (s.category) parts.push(DOCUMENT_CATEGORY[s.category]);
  if (s.follow_up) parts.push(`f.key = ${P(s.follow_up)}::text`);
  if (s.since) parts.push(`COALESCE(v.captured_at, v.ingested_at) >= ${P(s.since)}::timestamptz`);
  if (s.until) parts.push(`COALESCE(v.captured_at, v.ingested_at) < ${P(s.until)}::timestamptz`);
  return parts.join(' AND ');
}

function recordFilters(s, P) {
  const parts = [`r.event_type = ANY(${P(TYPES)}::text[])`];
  if (s.source === 'document') parts.push('false');
  if (s.kind) parts.push(`r.event_type = ${P(s.kind)}::text`);
  if (s.category) parts.push(RECORD_CATEGORY[s.category] ? `r.event_type = ${P(RECORD_CATEGORY[s.category])}::text` : 'false');
  if (s.follow_up) parts.push(`f.key = ${P(s.follow_up)}::text`);
  if (s.since) parts.push(`r.recorded_at >= ${P(s.since)}::timestamptz`);
  if (s.until) parts.push(`r.recorded_at < ${P(s.until)}::timestamptz`);
  return parts.join(' AND ');
}

// The matching chunks (best chunk per item) joined to their metadata: CTEs st, best and items.
function matchedItems(q, s, auth, P, match) {
  const tasks = taskCte(q, s, auth, P);
  const version = P(SEARCH_INDEX_VERSION);
  const source = s.source === 'all' ? '' : `AND c.source = ${P(s.source)}::text`;
  const predicate = match.predicate(P);
  return `WITH ${tasks},
    hits AS (SELECT c.source, c.item_id, c.chunk, ${predicate.score} AS score
      FROM ${q}.search_chunks c
      WHERE c.project_id = ${P(auth.projectId)}::uuid AND c.index_version = ${version}::int AND c.task_id IN (SELECT id FROM st) ${source}
        AND ${predicate.where}),
    best AS (SELECT DISTINCT ON (source, item_id) source, item_id, chunk, score FROM hits ORDER BY source, item_id, score DESC NULLS LAST, chunk),
    items AS (
      SELECT b.source, b.item_id, b.chunk, b.score, st.id AS audit_id, st.task_key, st.slug, f.key AS follow_up, d.path, d.kind,
        v.revision, NOT EXISTS (SELECT 1 FROM ${q}.document_revisions lv WHERE lv.document_id = v.document_id AND lv.revision > v.revision) AS latest,
        NULL::integer AS sequence, v.sha256_raw AS sha256, COALESCE(v.captured_at, v.ingested_at) AS ts, v.captured_at, v.ingested_at
      FROM best b JOIN ${q}.document_revisions v ON v.id = b.item_id JOIN ${q}.documents d ON d.id = v.document_id
        JOIN st ON st.id = d.task_id LEFT JOIN ${q}.follow_ups f ON f.id = d.follow_up_id
      WHERE b.source = 'document' AND ${documentFilters(q, s, P)}
      UNION ALL
      SELECT b.source, b.item_id, b.chunk, b.score, st.id, st.task_key, st.slug, f.key, NULL::text, r.event_type,
        NULL::integer, NULL::boolean, r.sequence, NULL::text, r.recorded_at, NULL::timestamptz, r.ingested_at
      FROM best b JOIN ${q}.records r ON r.id = b.item_id JOIN st ON st.id = r.task_id
        LEFT JOIN ${q}.follow_ups f ON f.id = r.follow_up_id
      WHERE b.source = 'record' AND ${recordFilters(s, P)})`;
}

// Every in-scope item with its index status (coverage and gaps): CTEs st and cov.
function coverageItems(q, s, auth, P) {
  const tasks = taskCte(q, s, auth, P);
  const version = P(SEARCH_INDEX_VERSION);
  const attempts = (source, alias) => `CASE WHEN si.item_id IS NULL THEN (SELECT count(DISTINCT sf.attempt_id) FROM ${q}.search_failures sf
      WHERE sf.index_version = ${version}::int AND sf.source = '${source}' AND sf.item_id = ${alias}.id) ELSE 0 END`;
  return `WITH ${tasks},
    cov AS (
      SELECT 'document'::text AS source, st.id AS audit_id, d.path, v.revision, NULL::integer AS sequence, v.ingested_at,
        si.status, si.reason, si.indexed_at, ${attempts('document', 'v')} AS attempts
      FROM ${q}.document_revisions v JOIN ${q}.documents d ON d.id = v.document_id JOIN st ON st.id = d.task_id
        LEFT JOIN ${q}.follow_ups f ON f.id = d.follow_up_id
        LEFT JOIN ${q}.search_items si ON si.index_version = ${version}::int AND si.source = 'document' AND si.item_id = v.id
      WHERE ${documentFilters(q, s, P)}
      UNION ALL
      SELECT 'record'::text, st.id, NULL::text, NULL::integer, r.sequence, r.ingested_at, si.status, si.reason, si.indexed_at,
        ${attempts('record', 'r')}
      FROM ${q}.records r JOIN st ON st.id = r.task_id LEFT JOIN ${q}.follow_ups f ON f.id = r.follow_up_id
        LEFT JOIN ${q}.search_items si ON si.index_version = ${version}::int AND si.source = 'record' AND si.item_id = r.id
      WHERE ${recordFilters(s, P)})`;
}

function display(item) {
  const text = item.kind === 'phrase' ? '"' + item.input + '"' : item.kind === 'prefix' ? item.input + '*' : item.input;
  return (item.negate ? '-' : '') + text;
}

const order = (prefix, scored) => [...(scored ? [prefix + 'score DESC'] : []), prefix + 'ts DESC', prefix + 'audit_id', prefix + 'source',
  prefix + 'path COLLATE "C" NULLS LAST', prefix + 'revision DESC NULLS LAST', prefix + 'sequence NULLS LAST'].join(', ');

/**
 * Run a search for one project. client: a pg client inside a READ ONLY transaction; q: the quoted schema; auth: {projectId,
 * projectKey}; args: parseSearch input or result. One budget (budgetMs) covers every statement: statement_timeout is set
 * before each one, and an exhausted budget or SQLSTATE 57014 answers 503 search-timeout.
 */
export async function search(client, q, auth, args, { budgetMs = 8000 } = {}) {
  const s = parseSearch(args);
  const deadline = Date.now() + budgetMs;
  const cfg = searchConfig(q);
  const run = async (sql, values) => {
    const remaining = Math.floor(deadline - Date.now());
    if (remaining < MIN_REMAINING_MS) throw timeout();
    try {
      await client.query("SELECT set_config('statement_timeout', $1, true)", [String(remaining)]);
      return await client.query(sql, values);
    } catch (error) {
      if (error?.code === '57014') throw timeout();
      throw error;
    }
  };

  // F10: reduce every text item; items without lexemes after stop-word reduction are dropped, and a query without a positive
  // item that still has lexemes is refused.
  let items = s.parsed.items;
  if (s.mode !== 'literal') {
    const P = parameters();
    const nodes = (await run(`SELECT ARRAY[${items.map(item => `numnode(${itemQuery(item, cfg, P)})`).join(', ')}]::int[] AS nodes`, P.values)).rows[0]?.nodes ?? [];
    items = items.filter((_, index) => Number(nodes[index]) > 0);
    if (!items.some(item => !item.negate)) throw new HttpError(422, 'query-unsearchable', 'The query has no searchable terms.');
  }
  const match = {
    predicate(P) {
      if (s.mode === 'literal') {
        const { tokens, patterns } = s.parsed.literal;
        return { score: 'NULL::real', where: `c.lit @@ ${P(tokens)}::tsquery AND c.norm ~ (CASE WHEN c.start_boundary AND c.end_boundary THEN ${P(patterns.both)}::text
          WHEN c.start_boundary THEN ${P(patterns.start)}::text WHEN c.end_boundary THEN ${P(patterns.end)}::text ELSE ${P(patterns.none)}::text END)` };
      }
      const groups = new Map();
      for (const item of items.filter(entry => !entry.negate)) {
        if (!groups.has(item.group)) groups.set(item.group, []);
        groups.get(item.group).push(itemQuery(item, cfg, P));
      }
      const positive = [...groups.values()].map(group => '(' + group.join(' || ') + ')').join(' && ');
      const negative = items.filter(entry => entry.negate).map(item => itemQuery(item, cfg, P));
      const exclusion = negative.length ? ` AND NOT EXISTS (SELECT 1 FROM ${q}.search_chunks n WHERE n.index_version = c.index_version
          AND n.source = c.source AND n.item_id = c.item_id AND n.fts @@ (${negative.join(' || ')}))` : '';
      return { score: `ts_rank_cd(c.fts, ${positive}, 1)`, where: `c.fts @@ (${positive})${exclusion}` };
    },
  };
  const scored = s.mode !== 'literal';

  const pageP = parameters();
  const pageCte = matchedItems(q, s, auth, pageP, match);
  const pageRows = (await run(`${pageCte},
    page AS (SELECT * FROM items ORDER BY ${order('', scored)} LIMIT ${pageP(s.limit + 1)}::int OFFSET ${pageP(s.after)}::int)
    SELECT page.*, bc.body AS chunk_body, bc.norm AS chunk_norm, bc.start_offset,
      CASE WHEN page.source = 'record' THEN (SELECT count(*)::int FROM ${q}.records r2 WHERE r2.task_id = page.audit_id
        AND r2.event_type = page.kind AND r2.sequence < page.sequence) END AS record_after
    FROM page JOIN ${q}.search_chunks bc ON bc.index_version = ${pageP(SEARCH_INDEX_VERSION)}::int AND bc.source = page.source
      AND bc.item_id = page.item_id AND bc.chunk = page.chunk
    ORDER BY ${order('page.', scored)}`, pageP.values)).rows;

  const countP = parameters();
  const count = Number((await run(`${matchedItems(q, s, auth, countP, match)}
    SELECT count(*)::int AS n FROM (SELECT 1 FROM items LIMIT ${countP(MAX_WINDOW + 1)}::int) x`, countP.values)).rows[0]?.n ?? 0);

  const coverageP = parameters();
  const coverageRows = (await run(`${coverageItems(q, s, auth, coverageP)}
    SELECT source, count(*)::int AS scope, count(*) FILTER (WHERE status = 'indexed')::int AS indexed,
      count(*) FILTER (WHERE status = 'skipped')::int AS skipped,
      count(*) FILTER (WHERE status IS NULL AND attempts >= ${coverageP(MAX_FAILURES)}::int)::int AS failed,
      count(*) FILTER (WHERE status IS NULL AND attempts < ${coverageP(MAX_FAILURES)}::int)::int AS backlog,
      max(indexed_at) AS last_indexed_at,
      min(ingested_at) FILTER (WHERE status IS NULL AND attempts < ${coverageP(MAX_FAILURES)}::int) AS oldest_backlog_at
    FROM cov GROUP BY source`, coverageP.values)).rows;

  const gapsP = parameters();
  const gapRows = (await run(`${coverageItems(q, s, auth, gapsP)}
    SELECT source, audit_id, path, revision, sequence,
      CASE WHEN status = 'skipped' THEN reason WHEN attempts >= ${gapsP(MAX_FAILURES)}::int THEN 'failed' ELSE 'backlog' END AS reason
    FROM cov WHERE status IS DISTINCT FROM 'indexed'
    ORDER BY source, audit_id, path COLLATE "C" NULLS LAST, revision NULLS LAST, sequence NULLS LAST
    LIMIT ${gapsP(MAX_GAPS + 1)}::int`, gapsP.values)).rows;

  const stats = source => {
    const row = coverageRows.find(entry => entry.source === source) ?? {};
    return { scope: row.scope ?? 0, indexed: row.indexed ?? 0, skipped: row.skipped ?? 0, failed: row.failed ?? 0, backlog: row.backlog ?? 0 };
  };
  const documents = stats('document'), records = stats('record');
  const complete = [documents, records].every(entry => !entry.backlog && !entry.failed && !entry.skipped);
  const times = key => coverageRows.map(row => row[key]).filter(Boolean).sort();
  const total = Math.min(count, MAX_WINDOW);

  const results = pageRows.slice(0, s.limit).map(row => {
    const document = row.source === 'document';
    const cut = excerpt(row.chunk_body ?? '', row.chunk_norm ?? '', { ...s.parsed, items });
    return {
      source: row.source, project: auth.projectKey, audit_id: row.audit_id, task_id: row.task_key ?? null, slug: row.slug ?? null,
      follow_up: row.follow_up ?? null, path: document ? row.path : null, kind: row.kind,
      category: document ? documentCategory(row.kind, row.path) : CATEGORY_OF_RECORD[row.kind] ?? null,
      revision: document ? row.revision : null, latest: document ? row.latest : null, sequence: document ? null : row.sequence,
      sha256: document ? row.sha256 : null, timestamp: row.ts, captured_at: document ? row.captured_at ?? null : null,
      ingested_at: row.ingested_at, score: row.score === null || row.score === undefined ? null : Number(Number(row.score).toFixed(6)),
      excerpt: cut.text,
      ref: document
        ? { operation: 'document', id: row.audit_id, path: row.path, revision: row.revision, after: (row.start_offset ?? 0) + cut.offset }
        : { operation: 'records', id: row.audit_id, type: row.kind, after: row.record_after ?? 0, limit: 1, sequence: row.sequence },
    };
  });

  return {
    query: { mode: s.mode, revisions: s.revisions, source: s.source,
      items: s.mode === 'literal' ? [s.parsed.literal.norm] : items.map(display), filters: s.filters },
    index: {
      version: SEARCH_INDEX_VERSION, complete, documents, records,
      last_indexed_at: times('last_indexed_at').at(-1) ?? null, oldest_backlog_at: times('oldest_backlog_at')[0] ?? null,
      gaps: gapRows.slice(0, MAX_GAPS).map(row => ({ source: row.source, audit_id: row.audit_id, path: row.path ?? null,
        revision: row.revision ?? null, sequence: row.sequence ?? null, reason: row.reason })),
      gaps_truncated: gapRows.length > MAX_GAPS,
      notice: NOTICE,
    },
    total, total_capped: count > MAX_WINDOW, empty_result: total > 0 ? null : complete ? 'complete-index' : 'incomplete-index',
    next_after: pageRows.length > s.limit && s.after + s.limit < MAX_WINDOW ? s.after + s.limit : null,
    items: results,
  };
}
