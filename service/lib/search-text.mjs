// Pure, dependency-free search text pipeline (plan D2-D5): redaction, chunking with word-aligned overlaps, locale-independent
// normalization, the text handed to PostgreSQL's parser, literal runs, query parsing and excerpts. Runs inside the preparation
// worker (search-worker.mjs) for indexing and on the request path for queries and excerpts (bounded input only).
import { createHash } from 'node:crypto';
import { HttpError } from './errors.mjs';
import { redact, REDACTION_RULE_SOURCES } from './redact.mjs';
import { eventView, recordSearchText, RECORD_CLIP_CHARS, RECORD_FIELDS, RECORD_OPEN_ITEMS, SEARCH_RECORD_TYPES } from './record-view.mjs';
import { VISIBLE } from './review-scope.mjs';

export const SEARCH_INDEX_VERSION = 2;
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
/**
 * PostgreSQL keeps at most 255 positions per lexeme in a tsvector (MAXNUMPOS) and clamps position values at 16383
 * (MAXENTRYPOS); both verified on PostgreSQL 18. A stored chunk vector with a lexeme at MAX_POSITIONS positions or a position
 * at MAX_POSITION is saturated (phrase matching after it would miss silently) and is split (splitChunk).
 */
export const MAX_POSITIONS = 255;
export const MAX_POSITION = 16383;
/** A saturated chunk of at most this many UTF-16 code units is not split further: its item fails with limit-exceeded. */
export const MIN_SPLIT_CHARS = 500;
const SPLIT_RULE = 'parent-whole-plus-pieces-half-plus-min-overlap-window-quarter-v2';
/** Words of the fts input (positions) scanned for the densest cluster of positive query items in text mode. */
const CLUSTER_WORDS = 40;
/** The longest token PostgreSQL indexes (MAXSTRLEN - 1 bytes); longer words are skipped without taking a position. */
const MAX_TOKEN_BYTES = 2046;
export const WORD =/[\p{L}\p{N}\p{M}]/u;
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
  return chunkRange(body, CHUNK_CHARS);
}

// The chunking rule for a chunk size: the alignment window is min(ALIGN_WINDOW, size / 4) (ALIGN_WINDOW for CHUNK_CHARS), so
// every chunk but the last is at least 3/4 of size long. The next start is an aligned position no later than end - MIN_OVERLAP
// and no earlier than end - window (only possible while the window is at least MIN_OVERLAP, so below a size of 808 starts are
// never aligned), else end - FALLBACK_OVERLAP. It therefore advances by at least min(size / 2, 3/4 of size - FALLBACK_OVERLAP),
// which is positive (at least 118) for every size of MIN_SPLIT_CHARS or more, so chunking terminates.
function chunkRange(body, size) {
  const window = Math.min(ALIGN_WINDOW, Math.floor(size / 4));
  const n = body.length;
  const chunks = [];
  if (!n) return chunks;
  let start = 0;
  for (let index = 0; ; index++) {
    let end;
    if (n - start <= size) end = n;
    else {
      const limit = start + size;
      let newline = -1, space = -1;
      for (let i = limit - 1; i >= limit - window; i--) {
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
    for (let p = end - MIN_OVERLAP; p >= end - window && p > start; p--) {
      if (!splitsPair(body, p) && !isWordCp(cpBefore(body, p))) { next = p; break; }
    }
    if (next < 0) next = splitsPair(body, end - FALLBACK_OVERLAP) ? end - FALLBACK_OVERLAP - 1 : end - FALLBACK_OVERLAP;
    start = next;
  }
}

function prepareChunk(chunk) {
  const norm = normalize(chunk.body);
  const edges = { dropLeading: !chunk.startBoundary, dropTrailing: !chunk.endBoundary };
  return { ...chunk, norm, ftsInput: ftsInput(norm, edges), runs: literalRuns(norm, edges) };
}

function prepareBody(body) {
  return { status: 'indexed', chars: body.length, chunks: chunkText(body).map(prepareChunk) };
}

/** The chunk size used to split a saturated chunk of `length` code units, or null when it is not split further. */
export function splitSize(length) {
  return length <= MIN_SPLIT_CHARS ? null : Math.max(MIN_SPLIT_CHARS, Math.floor(length / 2) + MIN_OVERLAP);
}

/**
 * Split one saturated chunk ({start, body, startBoundary, endBoundary}) with the chunking rule at splitSize(body.length):
 * the same overlaps and alignment, edge flags from the chunk's own text inside and inherited at its outer edges, offsets in
 * the item's text. Every piece is shorter than the chunk, so repeated splitting terminates. Returns the prepared pieces
 * (without chunk numbers), or null when the chunk is not split further (MIN_SPLIT_CHARS).
 */
export function splitChunk(parent) {
  const size = splitSize(parent.body.length);
  if (size === null) return null;
  const pieces = chunkRange(parent.body, size);
  return pieces.map((piece, i) => {
    const { chunk: _, ...rest } = prepareChunk({ ...piece, startBoundary: i === 0 ? parent.startBoundary : piece.startBoundary,
      endBoundary: i === pieces.length - 1 ? parent.endBoundary : piece.endBoundary });
    return { ...rest, start: parent.start + piece.start };
  });
}

/** The worker's split job: {parts: [pieces or null per chunk]} for chunks [{start, body, startBoundary, endBoundary}]. */
export function prepareSplit(chunks) {
  if (!Array.isArray(chunks)) throw new TypeError('chunks');
  return { parts: chunks.map(chunk => {
    if (!chunk || typeof chunk.body !== 'string' || !Number.isInteger(chunk.start)) throw new TypeError('chunk');
    return splitChunk({ start: chunk.start, body: chunk.body, startBoundary: chunk.startBoundary === true, endBoundary: chunk.endBoundary === true });
  }) };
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

const ASCII_WORD = /[a-z0-9]+/g;
const FTS_WORD =/[\p{L}0-9][\p{L}0-9\p{M}]*/gu;
const SPACE = /\s/u;
const SEGMENT = /\s+|\S+/gu;
const CLUSTER = /[^\p{M}]\p{M}*|\p{M}+/gsu;
// normalize() of short clusters, memoized (bounded): text reuses a small set of clusters.
const clusterCache = new Map();
const normalizeCluster = cluster => {
  let out = clusterCache.get(cluster);
  if (out === undefined) {
    out = normalize(cluster);
    if (clusterCache.size >= 8192) clusterCache.clear();
    clusterCache.set(cluster, out);
  }
  return out;
};
const ASCII = /^[\x00-\x7f]*$/;
const utf8Length = text => {
  let bytes = 0;
  for (const ch of text) {
    const cp = ch.codePointAt(0);
    bytes += cp < 0x80 ? 1 : cp < 0x800 ? 2 : cp < 0x10000 ? 3 : 4;
  }
  return bytes;
};

/**
 * The body offset of norm offset x, where norm = normalize(body), through an explicit segment map built up to x: body
 * segments are whitespace runs and whitespace-delimited words (lowercasing and NFC never act across whitespace), each verified
 * to normalize to the next part of norm. ASCII words and whitespace map one to one; inside another word the map has one
 * segment per code point with its marks when that reproduces the word's normalization (verified), else x maps to the word
 * start (Final_Sigma, conjoining jamo). Returns null when a segment does not verify (the caller falls back).
 */
export function bodyOffset(body, norm, x) {
  if (body.length === norm.length && ASCII.test(body)) return x <= body.length ? x : null;
  let m = 0;
  for (const { 0: segment, index: b } of body.matchAll(SEGMENT)) {
    const ascii = ASCII.test(segment);
    const out = ascii ? segment.toLowerCase() : normalize(segment);
    if (!norm.startsWith(out, m)) return null;
    if (x >= m + out.length) { m += out.length; continue; }
    if ((ascii || SPACE.test(segment[0])) && out.length === segment.length) return b + (x - m);
    let at = m;
    for (const { 0: cluster, index } of segment.matchAll(CLUSTER)) {
      const part = cluster.length === 1 && cluster.charCodeAt(0) < 0x80 ? cluster.toLowerCase() : normalizeCluster(cluster);
      if (!out.startsWith(part, at - m)) return b;
      if (x < at + part.length) return b + index;
      at += part.length;
    }
    return b;
  }
  return x === m && m === norm.length ? body.length : null;
}

/**
 * The words of ftsInput(norm, edges) with their offsets in norm: [{text, at}]. Word k (0-based) of the result is the word that
 * takes PostgreSQL position k + 1, counting only words PostgreSQL indexes (at most MAX_TOKEN_BYTES UTF-8 bytes); `position` is
 * that 1-based position, or 0 for a skipped word. Verified against ftsInput: null on any difference.
 */
export function ftsWordSpans(norm, edges = {}) {
  const [from, to] = edgeBounds(norm, edges.dropLeading === true, edges.dropTrailing === true);
  const spans = [];
  let position = 0;
  const slice = norm.slice(from, to);
  // ASCII text (norm is lowercase): the words are the [a-z0-9] runs, which is ftsInput's rule for ASCII, so no check is needed.
  const ascii = ASCII.test(slice);
  // Marks are removed before the parser sees the text: they neither belong to nor break a word.
  for (const match of slice.matchAll(ascii ? ASCII_WORD : FTS_WORD)) {
    const text = ascii ? match[0] : match[0].replace(MARKS, '');
    spans.push({ text, at: from + match.index, position: (ascii ? text.length : utf8Length(text)) <= MAX_TOKEN_BYTES ? ++position : 0 });
  }
  return ascii || spans.map(span => span.text).join(' ') === ftsInput(norm, edges) ? spans : null;
}

// The first literal match in norm that respects the chunk's edges: a match starting (ending) with a word character cannot start
// (end) at a chunk edge that cuts a word.
function literalMatch(norm, literal, edges) {
  const pattern = new RegExp(literal.jsPattern, 'gu');
  const startsWord = isWordCp(literal.norm.codePointAt(0));
  const endsWord = isWordCp(cpBefore(literal.norm, literal.norm.length));
  for (const match of norm.matchAll(pattern)) {
    if (startsWord && match.index === 0 && edges.dropLeading) continue;
    if (endsWord && match.index + match[0].length === norm.length && edges.dropTrailing) continue;
    return match.index;
  }
  return null;
}

// Without database positions: the first exact surface occurrence of a positive item in the fts words (no stemming).
function surfaceMatch(spans, items) {
  let best = null;
  for (const item of items ?? []) {
    if (item.negate) continue;
    const parts = item.input.split(' ');
    for (let i = 0; i < spans.length && (best === null || i < best); i++) {
      const hit = item.kind === 'prefix' ? spans[i].text.startsWith(item.input)
        : parts.every((part, k) => spans[i + k]?.text === part);
      if (hit) { best = i; break; }
    }
  }
  return best === null ? null : spans[best].at;
}

/**
 * The match anchor from PostgreSQL lexemes (no stemming in JS). plan: one entry per positive query item {group, kind,
 * lexemes: [[lexeme, [relative positions]]]} as produced by to_tsvector of the item's input; hits: [[lexeme, [positions]]] of
 * the chunk's stored vector for those lexemes. Phrase mode anchors on the first full phrase occurrence, text mode on the
 * earliest occurrence of the window of CLUSTER_WORDS positions that covers the most query groups. Returns {position, checks:
 * [[position, lexeme]]} (the words to verify) or null.
 */
export function anchorPosition(plan, hits, mode) {
  const at = new Map((hits ?? []).map(([lexeme, positions]) => [lexeme, positions]));
  const sets = new Map();
  const has = (lexeme, position) => {
    if (!sets.has(lexeme)) sets.set(lexeme, new Set(at.get(lexeme) ?? []));
    return sets.get(lexeme).has(position);
  };
  const occurrences = [];
  for (const item of plan ?? []) {
    const pairs = [];
    for (const [lexeme, positions] of item.lexemes ?? []) for (const position of positions) pairs.push([lexeme, position]);
    if (!pairs.length) continue;
    pairs.sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
    if (item.kind === 'prefix') {
      const stem = pairs[0][0];
      for (const [lexeme, positions] of at) {
        if (lexeme.startsWith(stem)) for (const position of positions) occurrences.push({ position, group: item.group, checks: [[position, lexeme]] });
      }
      continue;
    }
    const [firstLexeme, firstRel] = pairs[0];
    for (const position of at.get(firstLexeme) ?? []) {
      const base = position - firstRel;
      if (pairs.every(([lexeme, rel]) => has(lexeme, base + rel))) {
        occurrences.push({ position, group: item.group, checks: pairs.map(([lexeme, rel]) => [base + rel, lexeme]) });
      }
    }
  }
  if (!occurrences.length) return null;
  occurrences.sort((a, b) => a.position - b.position || a.group - b.group);
  if (mode === 'phrase') return occurrences[0];
  let best = null, bestGroups = 0;
  const counts = new Map();
  let groups = 0;
  for (let i = 0, j = 0; i < occurrences.length; i++) {
    while (j < occurrences.length && occurrences[j].position < occurrences[i].position + CLUSTER_WORDS) {
      const g = occurrences[j++].group;
      counts.set(g, (counts.get(g) ?? 0) + 1);
      if (counts.get(g) === 1) groups++;
    }
    if (groups > bestGroups) { best = occurrences[i]; bestGroups = groups; }
    const g = occurrences[i].group;
    counts.set(g, counts.get(g) - 1);
    if (counts.get(g) === 0) groups--;
  }
  return best;
}

/** The fts words at PostgreSQL positions: {position: span}. */
export function spansAtPositions(spans) {
  const out = new Map();
  for (const span of spans ?? []) if (span.position) out.set(span.position, span);
  return out;
}

/**
 * An excerpt of at most EXCERPT_CHARS from chunkBody around the match: {text, offset}, offset into chunkBody.
 *
 * Location: literal mode uses the boundary-aware pattern on chunkNorm; phrase and text mode use `position`, a PostgreSQL
 * position of the match in the chunk's stored vector already verified by the caller, else (no database) the first exact
 * surface occurrence of a positive item. The normalized offset is mapped back to the body with bodyOffset. When the match
 * cannot be located or the map cannot be verified, the excerpt deterministically starts at the chunk start. edges:
 * {dropLeading, dropTrailing} of the chunk (its partial edge words are not part of the stored vector); spans: the caller's
 * ftsWordSpans(chunkNorm, edges), computed here when omitted.
 *
 * The stored body is already the redacted document text, so the excerpt is normally the exact slice, a substring of what the
 * document operation serves at ref.after. Defense in depth: redaction is re-checked on a wider window that starts and ends at
 * whitespace (so a slice edge such as `port=` cut out of `transport=` cannot match a rule on its own). Only when that window is
 * not stable under redaction is the slice itself redacted again; then the excerpt may differ from the served text.
 */
export function excerpt(chunkBody, chunkNorm, parsed, { edges = {}, position = null, spans: known } = {}) {
  let normAt = null;
  if (parsed.literal) normAt = literalMatch(chunkNorm, parsed.literal, edges);
  else {
    const spans = known === undefined ? ftsWordSpans(chunkNorm, edges) : known;
    if (spans) normAt = position !== null ? spansAtPositions(spans).get(position)?.at ?? null : surfaceMatch(spans, parsed.items);
  }
  let at = normAt === null ? null : bodyOffset(chunkBody, chunkNorm, normAt);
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
 * ftsInput classes, chunk constants, the saturation split rule, the normalization and the configuration DDL. Unicode tables are
 * not included.
 */
export function indexFingerprint() {
  const inputs = {
    redaction: REDACTION_RULE_SOURCES, visible: VISIBLE,
    record: { fields: RECORD_FIELDS, types: SEARCH_RECORD_TYPES, clip: RECORD_CLIP_CHARS, open_items: RECORD_OPEN_ITEMS, joiner: '\\n' },
    classes: { word: WORD.source + '/' + WORD.flags, marks: MARKS.source, fts: NON_FTS.source },
    chunk: { CHUNK_CHARS, MIN_OVERLAP, ALIGN_WINDOW, FALLBACK_OVERLAP, MAX_RUN },
    split: { MAX_POSITIONS, MAX_POSITION, MIN_SPLIT_CHARS, rule: SPLIT_RULE },
    normalization: NORMALIZATION, config: CONFIG_DDL,
  };
  return createHash('sha256').update(JSON.stringify(inputs)).digest('hex');
}
