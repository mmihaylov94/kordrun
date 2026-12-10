// Shared YAML-frontmatter reader for agent definitions and skills (plan revision 2, section 3.6). No local imports,
// no process APIs and no filesystem access: callers pass the file text. It is deliberately not a YAML parser.
// - A leading BOM is stripped and CRLF is accepted; line 1 must be exactly `---` and a later line exactly `---` closes the block.
// - `key: value` lines (key ^[A-Za-z][A-Za-z0-9_-]*, plain, 'single-quoted' or "double-quoted", optional spaces or tabs before the
//   colon) are read; the first occurrence of a key wins; other lines are ignored.
// - modelInvocation() reads `disable-model-invocation` strictly and fails closed (see there); skills use it, not the values map.
// - Values are trimmed raw text; an empty value is null. Quoted values stay raw (installed-definition comparisons are literal,
//   so a quoted model or effort fails closed); scalarText() unquotes and is used only for skill descriptions and names.
// - A value of `>` or `|` (optionally with a chomping and/or indentation indicator) starts a block scalar: the following
//   indented or blank lines are joined, folded with single spaces (`>`) or literal with \n (`|`). Chomping is not modelled.

const KEY_LINE = /^(?:([A-Za-z][A-Za-z0-9_-]*)|'([A-Za-z][A-Za-z0-9_-]*)'|"([A-Za-z][A-Za-z0-9_-]*)")[ \t]*:[ \t]*(.*)$/;
const BLOCK = /^[>|](?:[1-9][+-]?|[+-][1-9]?)?$/;

/** The lines between the delimiters, or { reason } when there is no frontmatter block. */
function blockLines(source) {
  const lines = String(source).replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0] !== '---') return { reason: 'no-opening-delimiter' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { reason: 'unclosed' };
  return { body: lines.slice(1, end) };
}

/** { ok: true, values } or { ok: false, reason: 'no-opening-delimiter'|'unclosed' }. */
export function parseFrontmatter(source) {
  const { body, reason } = blockLines(source);
  if (!body) return { ok: false, reason };
  const values = {};
  for (let index = 0; index < body.length; index++) {
    const match = KEY_LINE.exec(body[index]);
    if (!match) continue;
    const key = match[1] ?? match[2] ?? match[3], rest = match[4];
    const raw = rest.trim();
    let value = raw || null;
    if (BLOCK.test(raw)) {
      const block = [];
      while (index + 1 < body.length && (body[index + 1].trim() === '' || /^[ \t]/.test(body[index + 1]))) block.push(body[++index]);
      value = blockText(block, raw[0] === '|');
    }
    if (!Object.hasOwn(values, key)) values[key] = value;
  }
  return { ok: true, values };
}

function blockText(lines, literal) {
  const content = lines.filter(line => line.trim() !== '');
  if (!content.length) return null;
  const indent = Math.min(...content.map(line => /^[ \t]*/.exec(line)[0].length));
  const stripped = lines.map(line => (line.trim() === '' ? '' : line.slice(indent).replace(/[ \t]+$/, '')));
  while (stripped.length && stripped.at(-1) === '') stripped.pop();
  while (stripped.length && stripped[0] === '') stripped.shift();
  const text = literal ? stripped.join('\n') : stripped.filter(Boolean).join(' ');
  return text.trim() || null;
}

/** Unquoted scalar text: a balanced '...' ('' escapes a quote) or "..." (JSON escapes) is unquoted; anything else is returned as is. */
export function scalarText(value) {
  if (typeof value !== 'string') return null;
  if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) return value.slice(1, -1).replaceAll("''", "'").trim() || null;
  if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
    try { const text = JSON.parse(value); return typeof text === 'string' ? text.trim() || null : value; } catch { return value; }
  }
  return value;
}

const INVOCATION_MENTION = /disable-model-invocation/i;
const INVOCATION_LINE = /^(?:disable-model-invocation|'disable-model-invocation'|"disable-model-invocation")[ \t]*:[ \t]+(true|True|TRUE|false|False|FALSE)(?:[ \t]+#.*)?[ \t]*$/;
// A column-0 key that could spell or set any name in another way: complex (`? `), flow (`{`, `[`), tagged (`!`), anchored (`&`),
// aliased (`*`), a merge key (`<<`, `'<<'`, `"<<"`), or a double-quoted key containing an escape.
const OPAQUE_KEY = /^(?:[?{[!&*]|<<|'<<'|"<<"|"[^"]*\\)/;

/**
 * The skill invocation setting `disable-model-invocation`, read strictly from the frontmatter lines (never the body):
 * - 'true' or 'false': exactly one frontmatter line mentions the setting (case-insensitive), and it is a column-0 key line (plain,
 *   'single-' or "double-quoted" key, optional spaces or tabs before `:`, then a space or tab) whose plain value is true|True|TRUE or
 *   false|False|FALSE, optionally followed by whitespace and a `#` comment, with no indented continuation line after it;
 * - 'absent': no frontmatter line mentions it and no line holds an opaque key (OPAQUE_KEY);
 * - 'undetermined': everything else (fail closed), including a missing or unclosed frontmatter block.
 */
export function modelInvocation(source) {
  const { body } = blockLines(source);
  if (!body) return 'undetermined';
  let result = 'absent', mentions = 0;
  for (let index = 0; index < body.length; index++) {
    const line = body[index];
    if (OPAQUE_KEY.test(line)) return 'undetermined';
    if (!INVOCATION_MENTION.test(line)) continue;
    if (++mentions > 1) return 'undetermined';
    const match = INVOCATION_LINE.exec(line);
    if (!match) return 'undetermined';
    // An indented line before the next column-0 line continues the plain scalar ("false\n  true" is a string).
    for (let next = index + 1; next < body.length && (body[next].trim() === '' || /^[ \t]/.test(body[next])); next++) {
      if (body[next].trim() !== '') return 'undetermined';
    }
    result = match[1].toLowerCase();
  }
  return result;
}

const QUOTED_DESCRIPTION = /^("(?:[^"\\]|\\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?[ \t]*$/;
/**
 * The description of an agent definition or skill from its parsed raw value, or null when it counts as missing (shared rule):
 * - a value starting with a quote must be one balanced '...' or "..." scalar, optionally followed by a ` #` comment (otherwise it
 *   is missing); the quoted part is unquoted and trimmed (scalarText); blank is missing;
 * - otherwise, after dropping a ` #` comment, an empty value, `~`, null/Null/NULL or text starting with `#` (a comment: YAML null) is
 *   missing, and text starting with `[`, `{`, `!`, `&` or `*` (flow, tag, anchor or alias) is missing too (fail closed);
 * - a present plain value is returned as is (the purpose keeps its raw text).
 * A description continued on indented lines below an empty key line is not read (null); only the key line or a >/| block counts.
 */
export function descriptionOf(raw) {
  if (typeof raw !== 'string') return null;
  if (/^['"]/.test(raw)) {
    // One balanced quoted scalar, optionally followed by a comment; anything else (unbalanced, trailing text) is missing.
    const quoted = QUOTED_DESCRIPTION.exec(raw);
    return quoted ? scalarText(quoted[1]) : null;
  }
  const plain = raw.replace(/[ \t]+#.*$/, '').trim();
  if (plain === '' || plain === '~' || /^(?:null|Null|NULL)$/.test(plain) || /^[#[{!&*]/.test(plain)) return null;
  return raw;
}

/** maxTurns of parsed values: a positive safe integer only when the raw text matches ^[1-9]\d*$, else null; the raw text is kept. */
export function maxTurnsOf(values) {
  const raw = values?.maxTurns ?? null;
  const turns = raw !== null && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
  return { max_turns: turns, max_turns_raw: raw };
}
