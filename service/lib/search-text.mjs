// Pure, dependency-free search text pipeline (plan D2-D5): redaction, chunking with word-aligned overlaps, locale-independent
// normalization, the text handed to PostgreSQL's parser, literal runs, query parsing and excerpts. Runs inside the preparation
// worker (search-worker.mjs) for indexing and on the request path for queries and excerpts (bounded input only).
import { createHash } from 'node:crypto';
import { HttpError } from './errors.mjs';
import { redact, REDACTION_RULE_SOURCES } from './redact.mjs';
import { eventView, recordSearchText, RECORD_CLIP_CHARS, RECORD_FIELDS, RECORD_OPEN_ITEMS, SEARCH_RECORD_TYPES } from './record-view.mjs';
import { VISIBLE } from './review-scope.mjs';

export const SEARCH_INDEX_VERSION = 1;
export const CHUNK_CHARS = 8000;
export const MIN_OVERLAP = 202;
export const ALIGN_WINDOW = 1000;
export const FALLBACK_OVERLAP = 256;
export const MAX_QUERY_CHARS = 200;
export const MAX_ITEMS = 16;
export const MAX_PHRASE_WORDS = 12;
export const MIN_PREFIX = 3;
export const MAX_RUN = 255;
export const EXCERPT_CHARS = 320;
/** Characters of context on each side used to re-check the excerpt's redaction. */
export const EXCERPT_CONTEXT = 256;
export const PREPARE_TIMEOUT_MS = 10000;
/** An item is failed (left out of the backlog) after this many distinct indexing attempts. */
export const MAX_FAILURES = 3;
export const MIN_LITERAL = 2;
export const WORD = /[\p{L}\p{N}\p{M}]/u;
const WORD_RUN = /[\p{L}\p{N}\p{M}]+/gu;
const MARKS = /\p{M}/gu;
const NON_FTS = /[^\p{L}0-9]+/gu;
const REFUSED = /[\p{Cc}\p{Co}]/u;
const NORMALIZATION = 'lowercase-then-nfc-v1';
/** The text-search configuration created by migration 0003 (part of the fingerprint). */
export const CONFIG_DDL = Object.freeze([
  'CREATE TEXT SEARCH CONFIGURATION {{schema}}.kordrun_search (COPY = pg_catalog.english);',
  'ALTER TEXT SEARCH CONFIGURATION {{schema}}.kordrun_search ALTER MAPPING FOR word, hword, hword_part WITH pg_catalog.simple;',
]);

/** The text-search configuration of a quoted schema as a regconfig literal (the schema name is validated by settings). */
export const searchConfig = q => `'${q.replaceAll("'", "''")}.kordrun_search'::regconfig`;

const bad = () => new HttpError(400, 'invalid-request', 'Invalid search parameters.');
const unsearchable = () => new HttpError(422, 'query-unsearchable', 'The query has no searchable terms.');

// Code-point helpers: never split a surrogate pair, and classify whole code points.
const isWordCp = cp => cp !== undefined && WORD.test(String.fromCodePoint(cp));
const high = code => code >= 0xd800 && code <= 0xdbff;
const low = code => code >= 0xdc00 && code <= 0xdfff;
const splitsPair = (s, i) => i > 0 && i < s.length && high(s.charCodeAt(i - 1)) && low(s.charCodeAt(i));
function cpBefore(s, i) {
  if (i <= 0) return undefined;
  const c = s.charCodeAt(i - 1);
  if (low(c) && i >= 2 && high(s.charCodeAt(i - 2))) return (s.charCodeAt(i - 2) - 0xd800) * 0x400 + (c - 0xdc00) + 0x10000;
  return c;
}
const cpAt = (s, i) => (i < s.length ? s.codePointAt(i) : undefined);

// A PostgreSQL ARE character-entry escape for one code point.
const areHex = cp => (cp <= 0xffff ? '\\u' + cp.toString(16).padStart(4, '0') : '\\U' + cp.toString(16).padStart(8, '0'));

let bracket = null;
/**
 * The WORD class as the inside of a PostgreSQL ARE bracket expression: code-point ranges written with \uXXXX / \UXXXXXXXX
 * escapes, so the database locale never decides what a word character is. Use as `[...]` or `[^...]`. Computed once.
 */
export function wordBracketARE() {
  if (bracket !== null) return bracket;
  const parts = [];
  let lo = -1;
  for (let cp = 0; cp <= 0x110000; cp++) {
    const word = cp <= 0x10ffff && (cp < 0xd800 || cp > 0xdfff) && WORD.test(String.fromCodePoint(cp));
    if (word && lo < 0) lo = cp;
    else if (!word && lo >= 0) {
      parts.push(lo === cp - 1 ? areHex(lo) : areHex(lo) + '-' + areHex(cp - 1));
      lo = -1;
    }
  }
  bracket = parts.join('');
  return bracket;
}

/** Lowercase, then NFC: JavaScript Unicode, independent of the database locale. */
export const normalize = s => s.toLowerCase().normalize('NFC');

// [from, to) of norm without a partial leading and/or trailing WORD run.
function edgeBounds(norm, dropLeading, dropTrailing) {
  let from = 0, to = norm.length;
  if (dropLeading) {
    while (from < to) {
      const cp = norm.codePointAt(from);
      if (!isWordCp(cp)) break;
      from += cp > 0xffff ? 2 : 1;
    }
  }
  if (dropTrailing) {
    while (to > from) {
      const cp = cpBefore(norm, to);
      if (!isWordCp(cp)) break;
      to -= cp > 0xffff ? 2 : 1;
    }
  }
  return [from, to];
}

/**
 * The only text PostgreSQL's parser sees: marks removed, every character that is not a letter or an ASCII digit replaced by a
 * space, spaces collapsed. dropLeading/dropTrailing leave out a partial edge run (complete in the neighboring chunk).
 */
export function ftsInput(norm, { dropLeading = false, dropTrailing = false } = {}) {
  const [from, to] = edgeBounds(norm, dropLeading, dropTrailing);
  return norm.slice(from, to).replace(MARKS, '').replace(NON_FTS, ' ').trim();
}

/** Distinct maximal WORD runs of norm (no empty strings, none over MAX_RUN, no partial edge runs). */
export function literalRuns(norm, { dropLeading = false, dropTrailing = false } = {}) {
  const [from, to] = edgeBounds(norm, dropLeading, dropTrailing);
  const runs = new Set();
  for (const match of norm.slice(from, to).matchAll(WORD_RUN)) if (match[0].length <= MAX_RUN) runs.add(match[0]);
  return [...runs];
}

/**
 * Split text into chunks of at most CHUNK_CHARS UTF-16 code units: [{chunk, start, startBoundary, endBoundary, body}].
 * Ends prefer a newline, then whitespace, in the last ALIGN_WINDOW characters; the next chunk starts after a non-WORD character
 * between end - MIN_OVERLAP and end - ALIGN_WINDOW, else unaligned at end - FALLBACK_OVERLAP.
 */
export function chunkText(body) {
  const n = body.length;
  const chunks = [];
  if (!n) return chunks;
  let start = 0;
  for (let index = 0; ; index++) {
    let end;
    if (n - start <= CHUNK_CHARS) end = n;
    else {
      const limit = start + CHUNK_CHARS;
      let newline = -1, space = -1;
      for (let i = limit - 1; i >= limit - ALIGN_WINDOW; i--) {
        const c = body[i];
        if (c === '\n') { newline = i; break; }
        if (space < 0 && /\s/.test(c)) space = i;
      }
      if (newline >= 0) end = newline + 1;
      else if (space >= 0) end = space + 1;
      else end = splitsPair(body, limit) ? limit - 1 : limit;
    }
    chunks.push({ chunk: index, start, startBoundary: start === 0 || !isWordCp(cpBefore(body, start)),
      endBoundary: end === n || !isWordCp(cpAt(body, end)), body: body.slice(start, end) });
    if (end >= n) return chunks;
    let next = -1;
    for (let p = end - MIN_OVERLAP; p >= end - ALIGN_WINDOW && p > start; p--) {
      if (!splitsPair(body, p) && !isWordCp(cpBefore(body, p))) { next = p; break; }
    }
    if (next < 0) next = splitsPair(body, end - FALLBACK_OVERLAP) ? end - FALLBACK_OVERLAP - 1 : end - FALLBACK_OVERLAP;
    start = next;
  }
}

function prepareBody(body) {
  const chunks = chunkText(body).map(chunk => {
    const norm = normalize(chunk.body);
    const edges = { dropLeading: !chunk.startBoundary, dropTrailing: !chunk.endBoundary };
    return { ...chunk, norm, ftsInput: ftsInput(norm, edges), runs: literalRuns(norm, edges) };
  });
  return { status: 'indexed', chars: body.length, chunks };
}

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });

/** A document revision: skipped (non-utf8, nul-byte) exactly where the document operation answers 422, else the redacted text. */
export function prepareDocument(content) {
  const bytes = content instanceof Uint8Array ? content : new Uint8Array(content);
  let text;
  try { text = utf8.decode(bytes); } catch { return { status: 'skipped', reason: 'non-utf8' }; }
  if (text.includes('\0')) return { status: 'skipped', reason: 'nul-byte' };
  return prepareBody(redact(text));
}

/** A record event: the allowlisted, redacted eventView projection; the raw event is never part of the result. */
export function prepareRecord(event) {
  const text = recordSearchText(eventView({ event }).event).replaceAll('\0', ' ');
  return prepareBody(typeof text.toWellFormed === 'function' ? text.toWellFormed() : text);
}

// ------------------------------------------------------------------------------------------------------------------
// Queries

function tokenize(query) {
  const tokens = [];
  const n = query.length;
  let i = 0;
  while (i < n) {
    while (i < n && /\s/.test(query[i])) i++;
    if (i >= n) break;
    let negate = false;
    if (query[i] === '-' && i + 1 < n && !/\s/.test(query[i + 1])) { negate = true; i++; }
    if (query[i] === '"') {
      const close = query.indexOf('"', i + 1);
      const end = close < 0 ? n : close; // an unbalanced quote is closed at the end of the query
      tokens.push({ quoted: true, negate, text: query.slice(i + 1, end) });
      i = end + 1;
    } else {
      let j = i;
      while (j < n && !/\s/.test(query[j])) j++;
      tokens.push({ quoted: false, negate, text: query.slice(i, j) });
      i = j;
    }
  }
  return tokens;
}

function words(input) {
  const count = input.split(' ').length;
  if (count > MAX_PHRASE_WORDS) throw bad();
  return count;
}

function textItem(token) {
  if (!token.quoted && token.text.endsWith('*')) {
    const input = ftsInput(normalize(token.text.replace(/\*+$/, '')));
    if (!input) return null;
    if (input.includes(' ') || [...input].length < MIN_PREFIX) throw bad();
    return { kind: 'prefix', input, negate: token.negate };
  }
  const input = ftsInput(normalize(token.text));
  if (!input) return null;
  const count = words(input);
  return { kind: token.quoted || count > 1 ? 'phrase' : 'term', input, negate: token.negate };
}

// ASCII letters and digits stay literal, other ASCII characters get a backslash (never alphanumeric, so never an escape), and
// every non-ASCII character becomes a \uXXXX / \UXXXXXXXX character-entry escape, so no server locale can turn it into one.
function escapeARE(text) {
  let out = '';
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    out += cp >= 0x80 ? areHex(cp) : /[a-z0-9]/i.test(ch) ? ch : '\\' + ch;
  }
  return out;
}
// Only syntax characters may be escaped under the u flag.
const escapeJS = text => text.replace(/[\\^$.*+?()[\]{}|/]/g, '\\$&');

function literalQuery(query) {
  if ([...query].length < MIN_LITERAL) throw bad();
  const norm = normalize(query);
  const runs = literalRuns(norm);
  if (!runs.length) throw unsearchable();
  const W = wordBracketARE();
  const startsWord = isWordCp(norm.codePointAt(0));
  const endsWord = isWordCp(cpBefore(norm, norm.length));
  const escaped = escapeARE(norm);
  const pre = { boundary: startsWord ? `(^|[^${W}])` : '', none: startsWord ? `[^${W}]` : '' };
  const post = { boundary: endsWord ? `($|[^${W}])` : '', none: endsWord ? `[^${W}]` : '' };
  const patterns = { both: pre.boundary + escaped + post.boundary, start: pre.boundary + escaped + post.none,
    end: pre.none + escaped + post.boundary, none: pre.none + escaped + post.none };
  const jsPattern = (startsWord ? '(?<![\\p{L}\\p{N}\\p{M}])' : '') + escapeJS(norm) + (endsWord ? '(?![\\p{L}\\p{N}\\p{M}])' : '');
  return { norm, tokens: runs.map(run => `'${run}'`).join(' & '), patterns, jsPattern };
}

/**
 * Parse a search query (plan D5). mode: text | phrase | literal. Returns
 * {mode, items: [{kind: 'term'|'phrase'|'prefix', input, negate, group}], literal?: {norm, tokens, patterns, jsPattern}}.
 * Throws HttpError 400 invalid-request (bounds, syntax) or 422 query-unsearchable (nothing searchable).
 */
export function parseQuery(mode, query) {
  if (!['text', 'phrase', 'literal'].includes(mode)) throw bad();
  if (typeof query !== 'string' || !query.length || [...query].length > MAX_QUERY_CHARS || REFUSED.test(query)) throw bad();
  if (mode === 'literal') return { mode, items: [], literal: literalQuery(query) };
  if (mode === 'phrase') {
    const input = ftsInput(normalize(query));
    if (!input) throw unsearchable();
    words(input);
    return { mode, items: [{ kind: 'phrase', input, negate: false, group: 0 }] };
  }
  const items = [];
  let group = -1, join = false;
  for (const token of tokenize(query)) {
    if (!token.quoted && !token.negate && token.text === 'OR') {
      join = items.length > 0 && !items.at(-1).negate;
      continue;
    }
    const item = textItem(token);
    if (item) {
      item.group = join && !item.negate ? group : ++group;
      items.push(item);
      if (items.length > MAX_ITEMS) throw bad();
    }
    join = false;
  }
  if (!items.some(item => !item.negate)) throw unsearchable();
  return { mode, items };
}

// ------------------------------------------------------------------------------------------------------------------
// Excerpts

function firstMatch(norm, parsed) {
  if (parsed.literal) {
    const match = new RegExp(parsed.literal.jsPattern, 'u').exec(norm);
    if (match) return match.index;
    const index = norm.indexOf(parsed.literal.norm);
    return index >= 0 ? index : null;
  }
  const needles = [];
  for (const item of parsed.items ?? []) if (!item.negate) needles.push(...item.input.split(' '));
  let best = null;
  const find = word => {
    const match = new RegExp('(?<![\\p{L}\\p{N}\\p{M}])' + escapeJS(word), 'u').exec(norm);
    return match ? match.index : null;
  };
  for (const word of needles) {
    let at = find(word);
    // Stemming can match another form: fall back to the word's stem-like prefix.
    if (at === null && [...word].length > MIN_PREFIX + 1) at = find(word.slice(0, Math.max(MIN_PREFIX, word.length - 3)));
    if (at !== null && (best === null || at < best)) best = at;
  }
  return best;
}

/**
 * An excerpt of at most EXCERPT_CHARS from chunkBody around the first match: {text, offset}, offset into chunkBody. Falls back
 * to the chunk start when normalization changed the length.
 *
 * The stored body is already the redacted document text, so the excerpt is normally the exact slice, a substring of what the
 * document operation serves at ref.after. Defense in depth: redaction is re-checked on a wider window that starts and ends at
 * whitespace (so a slice edge such as `port=` cut out of `transport=` cannot match a rule on its own). Only when that window is
 * not stable under redaction is the slice itself redacted again; then the excerpt may differ from the served text.
 */
export function excerpt(chunkBody, chunkNorm, parsed) {
  let at = chunkNorm.length === chunkBody.length ? firstMatch(chunkNorm, parsed) : null;
  if (at === null) at = 0;
  let start = Math.max(0, at - 80);
  let end = Math.min(chunkBody.length, start + EXCERPT_CHARS);
  start = Math.max(0, end - EXCERPT_CHARS);
  if (splitsPair(chunkBody, start)) start++;
  if (splitsPair(chunkBody, end)) end--;
  const slice = chunkBody.slice(start, end);
  let from = Math.max(0, start - EXCERPT_CONTEXT), to = Math.min(chunkBody.length, end + EXCERPT_CONTEXT);
  if (from > 0) {
    const space = chunkBody.slice(from, start).search(/\s/);
    if (space >= 0) from += space + 1;
  }
  if (to < chunkBody.length) {
    const tail = chunkBody.slice(end, to);
    const last = Math.max(tail.lastIndexOf(' '), tail.lastIndexOf('\n'), tail.lastIndexOf('\t'), tail.lastIndexOf('\r'));
    if (last >= 0) to = end + last;
  }
  const window = chunkBody.slice(from, to);
  return { text: redact(window) === window ? slice : redact(slice), offset: start };
}

/**
 * sha256 over everything that decides the indexed content: redaction rules, VISIBLE, the record view and types, the WORD and
 * ftsInput classes, chunk constants, the normalization and the configuration DDL. Unicode tables are not included.
 */
export function indexFingerprint() {
  const inputs = {
    redaction: REDACTION_RULE_SOURCES, visible: VISIBLE,
    record: { fields: RECORD_FIELDS, types: SEARCH_RECORD_TYPES, clip: RECORD_CLIP_CHARS, open_items: RECORD_OPEN_ITEMS, joiner: '\\n' },
    classes: { word: WORD.source + '/' + WORD.flags, marks: MARKS.source, fts: NON_FTS.source },
    chunk: { CHUNK_CHARS, MIN_OVERLAP, ALIGN_WINDOW, FALLBACK_OVERLAP, MAX_RUN },
    normalization: NORMALIZATION, config: CONFIG_DDL,
  };
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}
