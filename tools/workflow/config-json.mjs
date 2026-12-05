// Strict, dependency-free UTF-8 decoding and JSON parsing for Kordrun configuration files.
// The parser rejects duplicate keys at every depth, reports 1-based line and column positions and returns
// null-prototype objects (so `__proto__` is an ordinary key). Callers convert values to plain objects before
// they leave the configuration modules.

const decoder = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const MAX_DEPTH = 256;

function toBytes(bytes) {
  if (bytes instanceof Uint8Array) return bytes;
  if (bytes instanceof ArrayBuffer) return new Uint8Array(bytes);
  if (ArrayBuffer.isView(bytes)) return new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  throw new TypeError('decodeUtf8 expects a Uint8Array, Buffer or ArrayBuffer.');
}

function firstInvalidUtf8(view) {
  let i = 0;
  while (i < view.length) {
    const b = view[i];
    if (b < 0x80) { i += 1; continue; }
    let need;
    let lo = 0x80;
    let hi = 0xbf;
    if (b >= 0xc2 && b <= 0xdf) need = 1;
    else if (b >= 0xe0 && b <= 0xef) { need = 2; if (b === 0xe0) lo = 0xa0; if (b === 0xed) hi = 0x9f; }
    else if (b >= 0xf0 && b <= 0xf4) { need = 3; if (b === 0xf0) lo = 0x90; if (b === 0xf4) hi = 0x8f; }
    else return i;
    for (let k = 1; k <= need; k += 1) {
      if (i + k >= view.length) return i;
      const c = view[i + k];
      if (c < lo || c > hi) return i;
      lo = 0x80;
      hi = 0xbf;
    }
    i += need + 1;
  }
  return view.length;
}

/** Fatal UTF-8 decode. One leading BOM is stripped and reported; a second one stays in the text. */
export function decodeUtf8(bytes) {
  const view = toBytes(bytes);
  let text;
  try { text = decoder.decode(view); } catch {
    return { ok: false, text: null, bom: false, error: { byteOffset: firstInvalidUtf8(view) } };
  }
  if (text.charCodeAt(0) === 0xfeff) return { ok: true, text: text.slice(1), bom: true };
  return { ok: true, text, bom: false };
}

export function escapePointerSegment(segment) {
  return String(segment).replaceAll('~', '~0').replaceAll('/', '~1');
}

/** RFC 6901 pointer for a list of segments; the document root is the empty string. */
export function joinPointer(segments) {
  return segments.map(segment => '/' + escapePointerSegment(segment)).join('');
}

/** Splits an RFC 6901 pointer into segments; returns null when it is not a valid pointer. */
export function splitPointer(pointer) {
  if (typeof pointer !== 'string') return null;
  if (pointer === '') return [];
  if (!pointer.startsWith('/')) return null;
  const segments = [];
  for (const raw of pointer.slice(1).split('/')) {
    if (/~(?![01])/.test(raw)) return null;
    segments.push(raw.replaceAll('~1', '/').replaceAll('~0', '~'));
  }
  return segments;
}

/** Escapes C0 controls, DEL, U+2028 and U+2029 as \uXXXX so rendered text stays on one line. */
export function escapeControl(text) {
  return String(text).replace(/[\u0000-\u001f\u007f\u2028\u2029]/gu,
    ch => '\\u' + ch.charCodeAt(0).toString(16).padStart(4, '0'));
}

// Heuristic credential shapes (contract section 9). Detection is a documented limit, never a gate.
const CREDENTIAL_PATTERNS = [
  /(?<![A-Za-z0-9])gh[pousr]_[A-Za-z0-9]{36,}/u,
  /github_pat_[A-Za-z0-9_]+/u,
  /(?<![A-Za-z0-9])(?:AKIA|ASIA)[A-Z0-9]{16}(?![A-Za-z0-9])/u,
  /(?<![A-Za-z0-9])bearer\s+[A-Za-z0-9._~+/=-]{20,}/iu,
  /[A-Za-z][A-Za-z0-9+.-]*:\/\/[^\s/:@]+:[^\s/@]+@/u,
  /--(?:token|password|secret)=\S/iu,
  /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/u,
  /(?<![A-Za-z0-9_-])eyJ[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}\.[A-Za-z0-9_-]{2,}/u,
];

export function looksLikeCredential(text) {
  return typeof text === 'string' && CREDENTIAL_PATTERNS.some(pattern => pattern.test(text));
}

/** Safe rendering of a key name inside a diagnostic problem. */
export function displayKey(key) {
  return looksLikeCredential(key) ? '<redacted>' : escapeControl(key);
}

class ParseStop extends Error {}

/**
 * Hand-written RFC 8259 parser.
 * Returns { ok, value, positions, errors }. positions maps RFC 6901 pointers ('' for the root) to
 * { key?, value } UTF-16 offsets into `text`. errors use codes parse.syntax and parse.duplicate-key.
 */
export function parseJson(text) {
  if (typeof text !== 'string') throw new TypeError('parseJson expects a string.');
  const positions = new Map();
  const errors = [];
  const n = text.length;
  let i = 0;
  let lineStarts = null;

  const locate = offset => {
    if (!lineStarts) {
      lineStarts = [0];
      for (let k = 0; k < n; k += 1) {
        const c = text.charCodeAt(k);
        if (c === 10) lineStarts.push(k + 1);
        else if (c === 13) {
          if (text.charCodeAt(k + 1) === 10) k += 1;
          lineStarts.push(k + 1);
        }
      }
    }
    let lo = 0;
    let hi = lineStarts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (lineStarts[mid] <= offset) lo = mid; else hi = mid - 1;
    }
    const column = [...text.slice(lineStarts[lo], offset)].length + 1;
    return { line: lo + 1, column };
  };
  const displayPointer = segments => joinPointer(segments) || '/';
  const fail = (offset, segments, problem, expected, fix) => {
    const { line, column } = locate(offset);
    errors.push({ code: 'parse.syntax', pointer: displayPointer(segments), line, column, offset,
      problem: `${problem} at line ${line}, column ${column}`, expected, fix });
    throw new ParseStop();
  };
  const skipWs = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 32 || c === 9 || c === 10 || c === 13) i += 1; else break;
    }
  };
  const failAt = (segments, context) => {
    if (i >= n) {
      if (n === 0 || /^[ \t\r\n]*$/.test(text)) fail(i, segments, 'the file is empty', 'a JSON object', 'add the configuration object');
      fail(i, segments, 'unexpected end of input', context, 'complete or remove the truncated content');
    }
    const ch = text[i];
    if (ch === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) {
      fail(i, segments, 'comments are not allowed in JSON', 'JSON without comments', 'remove the comment and use $comment for notes');
    }
    if (ch === '\uFEFF') {
      fail(i, segments, 'unexpected byte order mark (only one leading BOM is allowed)', context, 'remove the extra byte order mark');
    }
    if (/[A-Za-z_$]/u.test(ch)) {
      const word = /[A-Za-z_$][A-Za-z0-9_$]*/uy;
      word.lastIndex = i;
      const found = word.exec(text)[0];
      const known = ['NaN', 'Infinity', 'undefined', 'True', 'False', 'None', 'NULL'].includes(found);
      fail(i, segments, known ? `invalid literal ${found}` : 'invalid literal',
        'a JSON value (string, number, object, array, true, false or null)', 'use a valid JSON value');
    }
    fail(i, segments, 'unexpected character', context, 'correct the JSON syntax');
  };

  const parseString = segments => {
    const start = i;
    i += 1;
    let out = '';
    let chunk = i;
    while (true) {
      if (i >= n) fail(start, segments, 'unterminated string', 'a closing quote', 'close the string');
      const c = text.charCodeAt(i);
      if (c === 34) { out += text.slice(chunk, i); i += 1; return out; }
      if (c < 0x20) fail(i, segments, 'raw control character in a string', 'an escape sequence such as \\n', 'escape the control character');
      if (c === 92) {
        out += text.slice(chunk, i);
        const e = text[i + 1];
        const simple = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
        if (e !== undefined && Object.hasOwn(simple, e)) { out += simple[e]; i += 2; }
        else if (e === 'u' && /^[0-9A-Fa-f]{4}$/u.test(text.slice(i + 2, i + 6))) {
          out += String.fromCharCode(parseInt(text.slice(i + 2, i + 6), 16));
          i += 6;
        } else fail(i, segments, 'invalid escape sequence in a string', 'a valid JSON escape', 'correct the escape sequence');
        chunk = i;
        continue;
      }
      i += 1;
    }
  };

  const numberPattern = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
  const parseNumber = segments => {
    numberPattern.lastIndex = i;
    const match = numberPattern.exec(text);
    const next = match ? text[i + match[0].length] : undefined;
    if (!match || (next !== undefined && /[0-9A-Za-z.+-]/u.test(next))) {
      fail(i, segments, 'invalid number', 'a JSON number', 'write the number in JSON form');
    }
    i += match[0].length;
    return Number(match[0]);
  };

  const parseValue = (segments, depth, keyOffset) => {
    skipWs();
    const pointer = joinPointer(segments);
    const start = i;
    if (!positions.has(pointer)) positions.set(pointer, keyOffset === undefined ? { value: start } : { key: keyOffset, value: start });
    if (i >= n) failAt(segments, 'a JSON value');
    const ch = text[i];
    if (ch === '{' || ch === '[') {
      if (depth >= MAX_DEPTH) fail(i, segments, 'nesting is too deep', `at most ${MAX_DEPTH} nested levels`, 'flatten the structure');
      return ch === '{' ? parseObject(segments, depth) : parseArray(segments, depth);
    }
    if (ch === '"') return parseString(segments);
    if (ch === '-' || (ch >= '0' && ch <= '9')) return parseNumber(segments);
    for (const [word, value] of [['true', true], ['false', false], ['null', null]]) {
      if (text.startsWith(word, i) && !/[A-Za-z0-9_$]/u.test(text[i + word.length] ?? '')) { i += word.length; return value; }
    }
    return failAt(segments, 'a JSON value');
  };

  const parseObject = (segments, depth) => {
    const object = Object.create(null);
    const seen = new Map();
    i += 1;
    skipWs();
    if (text[i] === '}') { i += 1; return object; }
    let afterComma = false;
    while (true) {
      skipWs();
      if (text[i] !== '"') {
        if (afterComma && text[i] === '}') fail(i, segments, 'trailing comma', 'another member after \',\'', 'remove the trailing comma');
        failAt(segments, 'a string key');
      }
      const keyOffset = i;
      const key = parseString(segments);
      const childSegments = [...segments, key];
      skipWs();
      if (text[i] !== ':') failAt(childSegments, '\':\' after the key');
      i += 1;
      const value = parseValue(childSegments, depth + 1, keyOffset);
      if (seen.has(key)) {
        const here = locate(keyOffset);
        const first = locate(seen.get(key));
        errors.push({ code: 'parse.duplicate-key', pointer: joinPointer(childSegments), line: here.line, column: here.column,
          offset: keyOffset,
          problem: `duplicate key '${displayKey(key)}' at line ${here.line}, column ${here.column} (first at line ${first.line}, column ${first.column})`,
          expected: 'unique keys in each object', fix: 'remove or rename one of the duplicate keys' });
      } else {
        seen.set(key, keyOffset);
        object[key] = value;
      }
      skipWs();
      if (text[i] === ',') { i += 1; afterComma = true; continue; }
      if (text[i] === '}') { i += 1; return object; }
      failAt(segments, '\',\' or \'}\'');
    }
  };

  const parseArray = (segments, depth) => {
    const array = [];
    i += 1;
    skipWs();
    if (text[i] === ']') { i += 1; return array; }
    while (true) {
      skipWs();
      if (array.length > 0 && text[i] === ']') fail(i, segments, 'trailing comma', 'another element after \',\'', 'remove the trailing comma');
      array.push(parseValue([...segments, array.length], depth + 1));
      skipWs();
      if (text[i] === ',') { i += 1; continue; }
      if (text[i] === ']') { i += 1; return array; }
      failAt(segments, '\',\' or \']\'');
    }
  };

  let value = null;
  try {
    value = parseValue([], 0);
    skipWs();
    if (i < n) {
      if (text[i] === '/' && (text[i + 1] === '/' || text[i + 1] === '*')) failAt([], 'the end of the document');
      fail(i, [], 'unexpected content after the JSON value', 'the end of the document', 'remove the extra content');
    }
  } catch (error) {
    if (!(error instanceof ParseStop)) throw error;
  }
  const ok = errors.length === 0;
  return { ok, value: ok ? value : null, positions, errors };
}
