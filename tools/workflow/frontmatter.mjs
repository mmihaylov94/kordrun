// Shared YAML-frontmatter reader for agent definitions and skills (plan revision 2, section 3.6). No local imports,
// no process APIs and no filesystem access: callers pass the file text. It is deliberately not a YAML parser.
// - A leading BOM is stripped and CRLF is accepted; line 1 must be exactly `---` and a later line exactly `---` closes the block.
// - `key: value` lines (key ^[A-Za-z][A-Za-z0-9_-]*) are read; the first occurrence of a key wins; other lines are ignored.
// - Values are trimmed raw text; an empty value is null. Quoted values stay raw (installed-definition comparisons are literal,
//   so a quoted model or effort fails closed); scalarText() unquotes and is used only for skill descriptions and names.
// - A value of `>` or `|` (optionally with a chomping and/or indentation indicator) starts a block scalar: the following
//   indented or blank lines are joined, folded with single spaces (`>`) or literal with \n (`|`). Chomping is not modelled.

const KEY_LINE = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/;
const BLOCK = /^[>|](?:[1-9][+-]?|[+-][1-9]?)?$/;

/** { ok: true, values } or { ok: false, reason: 'no-opening-delimiter'|'unclosed' }. */
export function parseFrontmatter(source) {
  const lines = String(source).replace(/^﻿/, '').split(/\r?\n/);
  if (lines[0] !== '---') return { ok: false, reason: 'no-opening-delimiter' };
  const end = lines.indexOf('---', 1);
  if (end < 0) return { ok: false, reason: 'unclosed' };
  const values = {};
  const body = lines.slice(1, end);
  for (let index = 0; index < body.length; index++) {
    const match = KEY_LINE.exec(body[index]);
    if (!match) continue;
    const [, key, rest] = match;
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

/** maxTurns of parsed values: a positive safe integer only when the raw text matches ^[1-9]\d*$, else null; the raw text is kept. */
export function maxTurnsOf(values) {
  const raw = values?.maxTurns ?? null;
  const turns = raw !== null && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
  return { max_turns: turns, max_turns_raw: raw };
}
