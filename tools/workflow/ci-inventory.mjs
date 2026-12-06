// CI workflow inventory derived from the workflow files at the intended commit (contract section 15 amendment).
// A deliberately small YAML subset scanner: no YAML dependency, no process APIs and no imports. Git is reached only
// through the injected read-only helper (ls-tree and cat-file). Anything outside the subset makes the dependent fact
// `undeterminable`; the coordinator may then record an audited decision, otherwise readiness stays unverified.

export const INVENTORY_KIND = 'kordrun-ci-inventory';
export const WORKFLOW_FILE = /^\.github\/workflows\/[^/]+\.ya?ml$/;
const MAX_WORKFLOW_BYTES = 1024 * 1024;
const GLOB = /[*?+[\]!]/;
const EXPRESSION = '${{';
const MATRIX_REFERENCE = /\$\{\{\s*matrix\.([A-Za-z_][A-Za-z0-9_-]*)\s*\}\}/g;
const PR_FILTERS = new Set(['branches', 'branches-ignore', 'paths', 'paths-ignore', 'types']);
const PUSH_FILTERS = new Set(['branches', 'branches-ignore', 'tags', 'tags-ignore', 'paths', 'paths-ignore']);
const NULL_WORDS = new Set(['', '~', 'null', 'Null', 'NULL']);
const AMBIGUOUS_WORDS = /^(?:y|Y|yes|Yes|YES|n|N|no|No|NO|true|True|TRUE|false|False|FALSE|on|On|ON|off|Off|OFF)$/;

class Unsupported extends Error {
  constructor(reason, line) { super(reason + (line ? ' (line ' + line + ')' : '')); this.reason = reason; this.line = line ?? null; }
}

// ---------------------------------------------------------------------------------------------------------
// Scanner

/**
 * Remove a trailing comment outside quotes; returns null when a quote is left open on the line.
 * A quote opens a quoted scalar only at the start of a value: at the line start (after indentation), after a
 * sequence marker `- `, after a mapping indicator `: `, or after `[`, `{` or `,` inside a flow collection. Anywhere
 * else (for example `a-'b #c'`) it is a plain character, so a following ` #` still starts a comment.
 */
function stripComment(text) {
  let quote = null;
  let atStart = true;
  let flow = 0;
  for (let i = 0; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") { if (c === "'") { if (text[i + 1] === "'") i += 1; else { quote = null; atStart = false; } } continue; }
    if (quote === '"') { if (c === '\\') i += 1; else if (c === '"') { quote = null; atStart = false; } continue; }
    const spaceAfter = text[i + 1] === undefined || /\s/.test(text[i + 1]);
    if (c === '#' && (i === 0 || /\s/.test(text[i - 1]))) return text.slice(0, i).replace(/\s+$/, '');
    if (/\s/.test(c)) continue;
    if (c === "'" || c === '"') { if (atStart) quote = c; else atStart = false; continue; }
    if (c === '-' && atStart && spaceAfter) continue;
    if (c === ':' && spaceAfter) { atStart = true; continue; }
    if ((c === '[' || c === '{') && (atStart || flow > 0)) { flow += 1; atStart = true; continue; }
    if (flow > 0 && (c === ']' || c === '}')) { flow -= 1; atStart = false; continue; }
    if (flow > 0 && c === ',') { atStart = true; continue; }
    atStart = false;
  }
  return quote ? null : text.replace(/\s+$/, '');
}

const scalar = (value, { quoted = false, block = false } = {}) => ({ type: 'scalar', value, quoted, block });
const opaque = reason => ({ type: 'opaque', reason });

function parseQuoted(text, line) {
  const quote = text[0];
  let value = '';
  let i = 1;
  for (; i < text.length; i += 1) {
    const c = text[i];
    if (quote === "'") {
      if (c === "'") { if (text[i + 1] === "'") { value += "'"; i += 1; continue; } break; }
      value += c;
    } else {
      if (c === '\\') {
        const next = text[i + 1];
        const simple = { '"': '"', '\\': '\\', '/': '/', n: '\n', t: '\t' }[next];
        if (simple === undefined) throw new Unsupported('double-quoted escape', line);
        value += simple; i += 1; continue;
      }
      if (c === '"') break;
      value += c;
    }
  }
  if (i >= text.length) throw new Unsupported('multi-line quoted scalar', line);
  if (text.slice(i + 1).trim() !== '') throw new Unsupported('text after a quoted scalar', line);
  return scalar(value, { quoted: true });
}

/** Single-line flow sequence of scalars; nested collections are opaque. Returns null when the brackets do not close. */
function parseFlowSequence(text, line) {
  if (!text.endsWith(']')) return null;
  const inner = text.slice(1, -1).trim();
  if (inner === '') return { type: 'seq', items: [] };
  if (/[[\]{}]/.test(inner.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, ''))) return opaque('nested flow collection');
  const items = [];
  let current = '', quote = null;
  for (let i = 0; i < inner.length; i += 1) {
    const c = inner[i];
    if (quote) { current += c; if (c === quote && (quote === '"' ? inner[i - 1] !== '\\' : true)) quote = null; continue; }
    if ((c === '"' || c === "'") && current.trim() === '') { quote = c; current += c; continue; }
    if (c === ',') { items.push(current.trim()); current = ''; continue; }
    current += c;
  }
  if (quote) throw new Unsupported('unterminated quoted flow item', line);
  if (current.trim() !== '' || items.length === 0) items.push(current.trim());
  return { type: 'seq', items: items.map(item => {
    if (item === '') throw new Unsupported('empty flow sequence item', line);
    if (item[0] === '"' || item[0] === "'") return parseQuoted(item, line);
    if (/^[&*!|>%@`]/.test(item) || /:(\s|$)/.test(item)) throw new Unsupported('unsupported flow sequence item', line);
    return scalar(NULL_WORDS.has(item) ? null : item);
  }) };
}

function plainScalar(text, line) {
  if (/^[&*!]/.test(text)) throw new Unsupported('anchor, alias or tag', line);
  if (/^[%@`]/.test(text) || text.startsWith('? ')) throw new Unsupported('reserved indicator', line);
  if (/:(\s|$)/.test(text)) throw new Unsupported('mapping value inside a plain scalar', line);
  return scalar(NULL_WORDS.has(text) ? null : text);
}

/** Split "key: rest" outside quotes; null when the line is not a mapping entry. */
function splitKey(text, line) {
  let key, rest;
  if (text[0] === '"' || text[0] === "'") {
    const quote = text[0];
    let i = 1;
    for (; i < text.length; i += 1) {
      if (quote === "'" && text[i] === "'" && text[i + 1] === "'") { i += 1; continue; }
      if (quote === '"' && text[i] === '\\') { i += 1; continue; }
      if (text[i] === quote) break;
    }
    if (i >= text.length || text[i + 1] !== ':' || (text[i + 2] !== undefined && text[i + 2] !== ' ')) return null;
    key = parseQuoted(text.slice(0, i + 1), line).value;
    rest = text.slice(i + 2).trim();
  } else {
    const match = /^([^\s#][^#]*?)\s*:(?:\s+(.*))?$/.exec(text);
    if (!match || /:\s/.test(match[1])) return null;
    key = match[1];
    rest = (match[2] ?? '').trim();
    if (/^[&*!|>%@`[\]{},?-]/.test(key) && !/^-[^\s]/.test(key)) throw new Unsupported('unsupported mapping key', line);
  }
  if (key === '<<') throw new Unsupported('merge key', line);
  return { key, rest };
}

/** Parse workflow text into nodes. Throws Unsupported when the document leaves the subset. */
export function scanWorkflow(source) {
  const raw = String(source).replace(/^\uFEFF/, '').split(/\r?\n/);
  const lines = raw.map((text, index) => ({ number: index + 1, raw: text }));
  let index = 0;
  let started = false;

  const significant = () => {
    while (index < lines.length) {
      const line = lines[index];
      if (line.text === undefined) {
        const stripped = stripComment(line.raw);
        if (stripped === null) throw new Unsupported('unterminated quoted scalar', line.number);
        // Tabs are rejected outside block scalar content (which is skipped before it is inspected) and comments.
        if (/\t/.test(stripped)) throw new Unsupported('tab character', line.number);
        line.indent = line.raw.length - line.raw.replace(/^ +/, '').length;
        line.text = stripped.slice(line.indent);
      }
      if (line.text === '') { index += 1; continue; }
      if (line.indent === 0 && /^(?:---|\.\.\.)(?:\s|$)/.test(line.text)) {
        if (line.text.startsWith('---') && !started && line.text.trim() === '---') { index += 1; started = true; continue; }
        throw new Unsupported('multiple documents or document markers', line.number);
      }
      if (line.indent === 0 && line.text.startsWith('%')) throw new Unsupported('directive', line.number);
      started = true;
      return line;
    }
    return null;
  };

  const skipBlockScalar = parentIndent => {
    while (index < lines.length) {
      const text = lines[index].raw;
      const indent = text.length - text.replace(/^ +/, '').length;
      if (text.trim() !== '' && indent <= parentIndent) break;
      index += 1;
    }
  };

  // Value written after "key:" or "- " on the same line; parentIndent is the indentation of the owning key or item.
  const inlineValue = (rest, parentIndent, line) => {
    if (/^[|>]/.test(rest)) {
      if (!/^[|>](?:[1-9][+-]?|[+-][1-9]?)?$/.test(rest)) throw new Unsupported('block scalar header', line.number);
      index += 1;
      skipBlockScalar(parentIndent);
      return scalar(null, { block: true });
    }
    if (/^[&*!]/.test(rest)) throw new Unsupported('anchor, alias or tag', line.number);
    let node;
    if (rest[0] === '{') {
      if (rest === '{}') node = { type: 'map', entries: new Map() };
      else if (!rest.endsWith('}')) throw new Unsupported('multi-line flow mapping', line.number);
      else node = opaque('flow mapping');
    } else if (rest[0] === '[') {
      node = parseFlowSequence(rest, line.number);
      if (node === null) throw new Unsupported('multi-line flow sequence', line.number);
    } else if (rest[0] === '"' || rest[0] === "'") node = parseQuoted(rest, line.number);
    else node = plainScalar(rest, line.number);
    index += 1;
    // A more-indented line after a scalar continues a multi-line plain scalar: the value is not a literal.
    const next = significant();
    if (next && next.indent > parentIndent) {
      if (node.type !== 'scalar' || node.quoted) throw new Unsupported('unexpected indentation', next.number);
      while (true) {
        const more = significant();
        if (!more || more.indent <= parentIndent) break;
        index += 1;
      }
      return opaque('multi-line plain scalar');
    }
    return node;
  };

  const parseNode = indent => {
    const line = significant();
    if (!line || line.indent < indent) return scalar(null);
    if (line.text === '-' || line.text.startsWith('- ')) return parseSequence(line.indent);
    if (splitKey(line.text, line.number)) return parseMap(line.indent);
    throw new Unsupported('unsupported block content', line.number);
  };

  const parseMap = indent => {
    const entries = new Map();
    while (true) {
      const line = significant();
      if (!line || line.indent < indent) break;
      if (line.indent > indent) throw new Unsupported('unexpected indentation', line.number);
      if (line.text === '-' || line.text.startsWith('- ')) break; // a sequence at the owning key's indentation ends here
      const entry = splitKey(line.text, line.number);
      if (!entry) throw new Unsupported('expected a mapping key', line.number);
      if (entries.has(entry.key)) throw new Unsupported('duplicate key ' + entry.key, line.number);
      let value;
      if (entry.rest === '') {
        index += 1;
        const next = significant();
        if (next && next.indent > indent) value = parseNode(next.indent);
        else if (next && next.indent === indent && (next.text === '-' || next.text.startsWith('- '))) value = parseSequence(indent);
        else value = scalar(null);
      } else value = inlineValue(entry.rest, indent, line);
      entries.set(entry.key, value);
    }
    return { type: 'map', entries };
  };

  const parseSequence = indent => {
    const items = [];
    while (true) {
      const line = significant();
      if (!line || line.indent < indent) break;
      if (line.indent > indent) throw new Unsupported('unexpected indentation', line.number);
      if (!(line.text === '-' || line.text.startsWith('- '))) break;
      if (line.text === '-') {
        index += 1;
        const next = significant();
        items.push(next && next.indent > indent ? parseNode(next.indent) : scalar(null));
        continue;
      }
      const rest = line.text.slice(1).replace(/^ +/, '');
      const offset = line.text.length - rest.length;
      if (rest === '-' || rest.startsWith('- ') || splitKey(rest, line.number)) {
        // "- key: value" or "- - item": continue as a nested block whose first line starts after the dash.
        line.indent += offset;
        line.text = rest;
        items.push(rest === '-' || rest.startsWith('- ') ? parseSequence(line.indent) : parseMap(line.indent));
      } else items.push(inlineValue(rest, indent, line));
    }
    return { type: 'seq', items };
  };

  const first = significant();
  if (!first) throw new Unsupported('empty document');
  if (first.indent !== 0) throw new Unsupported('document does not start at column 0', first.number);
  const document = parseMap(0);
  const trailing = significant();
  if (trailing) throw new Unsupported('content after the top-level mapping', trailing.number);
  return document;
}

// ---------------------------------------------------------------------------------------------------------
// Facts

const get = (node, key) => (node?.type === 'map' ? node.entries.get(key) : undefined);
const isNull = node => node === undefined || (node.type === 'scalar' && node.value === null && !node.block);
/** A literal string: a single-line scalar without expressions. */
function literal(node) {
  if (node?.type !== 'scalar' || node.block || node.value === null) return null;
  return node.value.includes(EXPRESSION) ? null : node.value;
}
/** A literal list of strings (a single scalar counts as one item); null when any item is not literal. */
function literalList(node) {
  if (node?.type === 'scalar') { const value = literal(node); return value === null ? null : [value]; }
  if (node?.type !== 'seq') return null;
  const values = node.items.map(literal);
  return values.some(value => value === null) ? null : values;
}

/**
 * True when YAML may type this plain (unquoted) scalar as something other than a string: null, booleans in YAML 1.1 or
 * 1.2 forms (the matrix-value guard), integers in any base, floats, infinities, NaN, sexagesimal numbers and dates.
 * Its rendered text could then differ from the file text (`1.10` becomes `1.1`).
 */
function typedPlain(text) {
  if (NULL_WORDS.has(text) || AMBIGUOUS_WORDS.test(text)) return true;
  return /^[-+]?(?:[0-9][0-9_]*)?(?:\.[0-9_]*)?(?:[eE][-+]?[0-9]+)?$/.test(text) && /[0-9]/.test(text) ||
    /^[-+]?0(?:x[0-9a-fA-F_]+|o[0-7_]+|b[01_]+)$/.test(text) ||
    /^[-+]?\.(?:inf|Inf|INF)$|^\.(?:nan|NaN|NAN)$/.test(text) ||
    /^[-+]?[0-9][0-9_]*(?::[0-5]?[0-9])+(?:\.[0-9_]*)?$/.test(text) ||
    /^[0-9]{4}-[0-9]{1,2}-[0-9]{1,2}(?:$|[Tt ])/.test(text);
}
/** A workflow or job name: a literal string whose plain form YAML keeps as that string. */
function nameLiteral(node) {
  const value = literal(node);
  if (value === null) return null;
  return !node.quoted && typedPlain(value) ? null : value;
}

function nameFact(document) {
  const node = get(document, 'name');
  if (node === undefined) return { status: 'absent', value: null };
  const value = nameLiteral(node);
  return value === null ? { status: 'undeterminable', value: null } : { status: 'literal', value };
}

/** Trigger events and the pull_request filter summary. */
function triggerFact(document) {
  const undeterminable = reason_code => ({ fact: { status: 'undeterminable', events: [], pull_request: null }, reason_code, configs: null });
  const on = get(document, 'on') ?? get(document, 'true');
  if (on === undefined) return undeterminable('on-missing');
  const configs = new Map();
  if (on.type === 'scalar' || on.type === 'seq') {
    const events = literalList(on);
    if (!events || !events.length) return undeterminable('on-not-literal');
    for (const event of events) configs.set(event, null);
  } else if (on.type === 'map') {
    for (const [event, value] of on.entries) {
      if (isNull(value)) configs.set(event, null);
      else if (value.type === 'map') configs.set(event, value);
      else if (event === 'pull_request' || event === 'push' || event === 'pull_request_target') return undeterminable(event + '-config-not-literal');
      else configs.set(event, null);
    }
  } else return undeterminable('on-not-literal');
  let pullRequest = null;
  for (const event of ['pull_request', 'push']) {
    if (!configs.has(event) || configs.get(event) === null) continue;
    const allowed = event === 'pull_request' ? PR_FILTERS : PUSH_FILTERS;
    for (const [key, value] of configs.get(event).entries) {
      if (!allowed.has(key)) return undeterminable(event + '-unknown-filter');
      if (!literalList(value)) return undeterminable(event + '-filter-not-literal');
    }
  }
  if (configs.has('pull_request')) {
    const config = configs.get('pull_request');
    const list = key => (config ? literalList(get(config, key)) ?? null : null);
    pullRequest = { branches: list('branches'), types: list('types'),
      paths_filtered: Boolean(config && (get(config, 'paths') !== undefined || get(config, 'paths-ignore') !== undefined)) };
  }
  return { fact: { status: 'derived', events: [...configs.keys()], pull_request: pullRequest }, reason_code: null, configs };
}

/**
 * Applicability to a pull request into the default branch (plan revision 3 section 3). A push trigger applies to the
 * head only through its branch filter: derived only when every listed branch is a literal without glob characters and
 * the head branch is known (listed: applicable; not listed: not applicable).
 */
function applicabilityFact(trigger, defaultBranch, headBranch) {
  const result = (status, applicable, reason_code) => ({ status, applicable, reason_code });
  if (trigger.fact.status !== 'derived') return result('undeterminable', null, trigger.reason_code ?? 'triggers-undeterminable');
  const configs = trigger.configs;
  if (configs.has('pull_request')) {
    const config = configs.get('pull_request');
    const branches = config ? literalList(get(config, 'branches')) : null;
    const types = config ? literalList(get(config, 'types')) : null;
    if (config && get(config, 'branches-ignore') !== undefined) return result('undeterminable', null, 'pull-request-branches-ignore');
    if (config && (get(config, 'paths') !== undefined || get(config, 'paths-ignore') !== undefined)) return result('undeterminable', null, 'pull-request-paths-filter');
    if (config && get(config, 'types') !== undefined && !types.includes('synchronize')) return result('undeterminable', null, 'pull-request-types-without-synchronize');
    if (config && get(config, 'branches') !== undefined) {
      if (branches.some(branch => GLOB.test(branch))) return result('undeterminable', null, 'pull-request-branch-glob');
      if (!defaultBranch) return result('undeterminable', null, 'default-branch-unknown');
      if (!branches.includes(defaultBranch)) return result('undeterminable', null, 'pull-request-branches-exclude-default');
    }
    return result('derived', true, 'pull-request-default-branch');
  }
  if (configs.has('pull_request_target')) return result('undeterminable', null, 'pull-request-target');
  if (configs.has('push')) {
    const config = configs.get('push');
    if (!config || get(config, 'branches') === undefined) return result('undeterminable', null, 'push-without-literal-branches');
    const keys = [...config.entries.keys()];
    if (keys.some(key => key !== 'branches' && key !== 'tags')) return result('undeterminable', null, 'push-filters');
    const branches = literalList(get(config, 'branches'));
    if (branches.some(branch => GLOB.test(branch))) return result('undeterminable', null, 'push-branch-glob');
    if (typeof headBranch !== 'string' || headBranch === '') return result('undeterminable', null, 'head-branch-unknown');
    return branches.includes(headBranch) ? result('derived', true, 'push-head-branch-listed') : result('derived', false, 'push-branches-exclude-head');
  }
  return result('derived', false, 'no-pull-request-or-push-trigger');
}

/** Literal matrix combinations, or { reason_code } when the matrix is outside the subset. */
function matrixCombinations(matrix) {
  if (matrix?.type !== 'map') return { reason_code: 'matrix-not-literal' };
  const keys = [...matrix.entries.keys()];
  if (keys.includes('exclude')) return { reason_code: 'matrix-exclude' };
  const word = node => {
    if (node?.type !== 'scalar' || node.block || node.value === null || node.value.includes(EXPRESSION)) return null;
    if (node.quoted) return node.value;
    // Plain scalars must keep their exact text through YAML typing: words and integers only.
    if (AMBIGUOUS_WORDS.test(node.value) || !/^(?:0|[1-9][0-9]*|[A-Za-z_][A-Za-z0-9_. -]*)$/.test(node.value)) return null;
    return node.value;
  };
  if (keys.includes('include')) {
    if (keys.length !== 1) return { reason_code: 'matrix-include-with-keys' };
    const include = matrix.entries.get('include');
    if (include?.type !== 'seq' || !include.items.length) return { reason_code: 'matrix-not-literal' };
    const combinations = [];
    for (const item of include.items) {
      if (item?.type !== 'map' || !item.entries.size) return { reason_code: 'matrix-not-literal' };
      const combination = {};
      for (const [key, value] of item.entries) {
        const text = word(value);
        if (text === null) return { reason_code: 'matrix-not-literal' };
        combination[key] = text;
      }
      combinations.push(combination);
    }
    return { combinations };
  }
  if (!keys.length) return { reason_code: 'matrix-not-literal' };
  let combinations = [{}];
  for (const key of keys) {
    const list = matrix.entries.get(key);
    if (list?.type !== 'seq' || !list.items.length) return { reason_code: 'matrix-not-literal' };
    const values = list.items.map(word);
    if (values.some(value => value === null)) return { reason_code: 'matrix-not-literal' };
    combinations = combinations.flatMap(combination => values.map(value => ({ ...combination, [key]: value })));
  }
  return { combinations };
}

function jobFacts(document) {
  const jobs = get(document, 'jobs');
  if (jobs === undefined || jobs.type !== 'map') return { jobs: [], reason_code: jobs === undefined ? 'jobs-missing' : 'jobs-not-literal' };
  const out = [];
  for (const [key, job] of jobs.entries) {
    const fail = reason_code => out.push({ key, status: 'undeterminable', check_names: [], reason_code });
    if (job?.type !== 'map') { fail('job-not-literal'); continue; }
    if (job.entries.has('uses')) { fail('job-reusable-workflow'); continue; }
    if (job.entries.has('if')) { fail('job-condition'); continue; }
    const nameNode = job.entries.get('name');
    const strategy = job.entries.get('strategy');
    const matrix = strategy?.type === 'map' ? strategy.entries.get('matrix') : undefined;
    if (strategy !== undefined && strategy.type !== 'map') { fail('strategy-not-literal'); continue; }
    if (matrix === undefined) {
      if (nameNode === undefined) { out.push({ key, status: 'derived', check_names: [key], reason_code: 'job-key' }); continue; }
      const name = nameLiteral(nameNode);
      if (name === null) { fail('job-name-not-literal'); continue; }
      out.push({ key, status: 'derived', check_names: [name], reason_code: 'job-name' });
      continue;
    }
    if (nameNode === undefined) { fail('matrix-without-name'); continue; }
    if (nameNode.type !== 'scalar' || nameNode.block || nameNode.value === null) { fail('job-name-not-literal'); continue; }
    const template = nameNode.value;
    const references = [...template.matchAll(MATRIX_REFERENCE)].map(match => match[1]);
    if (template.replace(MATRIX_REFERENCE, '').includes(EXPRESSION)) { fail('job-name-expression'); continue; }
    if (!references.length) { fail('matrix-name-without-substitution'); continue; }
    const expanded = matrixCombinations(matrix);
    if (expanded.reason_code) { fail(expanded.reason_code); continue; }
    if (expanded.combinations.some(combination => references.some(name => !Object.hasOwn(combination, name)))) { fail('matrix-key-missing'); continue; }
    const names = expanded.combinations.map(combination => template.replace(MATRIX_REFERENCE, (_all, name) => combination[name]));
    out.push({ key, status: 'derived', check_names: [...new Set(names)], reason_code: 'matrix-literal' });
  }
  return { jobs: out, reason_code: null };
}

/** Rough job keys when the document cannot be scanned: first-level keys under a column-0 `jobs:` line. */
function fallbackJobKeys(source) {
  const lines = String(source).split(/\r?\n/);
  const start = lines.findIndex(line => /^jobs:\s*(?:#.*)?$/.test(line));
  if (start < 0) return [];
  const keys = [];
  let indent = null;
  for (const line of lines.slice(start + 1)) {
    if (/^\S/.test(line)) break;
    if (/^ *\t/.test(line)) return [];
    // Plain, single-quoted or double-quoted (no escapes) keys, with optional spaces before the colon (`build :`).
    const match = /^( +)(?:"([^"\\]*)"|'([^']*)'|([A-Za-z_][A-Za-z0-9_-]*)) *:(?:\s|$)/.exec(line);
    if (!match) continue;
    const key = match[2] ?? match[3] ?? match[4];
    if (!key) continue;
    indent ??= match[1].length;
    if (match[1].length === indent && !keys.includes(key)) keys.push(key);
  }
  return keys;
}

/**
 * Facts for one workflow text. options.defaultBranch decides branch-filtered pull_request triggers; options.headBranch
 * (the task's branch, whose head is evaluated) decides branch-filtered push triggers.
 */
export function workflowFacts(source, { defaultBranch = null, headBranch = null } = {}) {
  let document;
  try { document = scanWorkflow(source); } catch (error) {
    if (!(error instanceof Unsupported)) throw error;
    const reason_code = 'scanner-unsupported';
    return {
      scan: { status: 'unsupported', reason_code, detail: error.message },
      name: { status: 'undeterminable', value: null },
      triggers: { status: 'undeterminable', events: [], pull_request: null },
      applicability: { status: 'undeterminable', applicable: null, reason_code },
      jobs: fallbackJobKeys(source).map(key => ({ key, status: 'undeterminable', check_names: [], reason_code })),
    };
  }
  const trigger = triggerFact(document);
  const jobs = jobFacts(document);
  return {
    scan: { status: 'parsed', reason_code: jobs.reason_code, detail: null },
    name: nameFact(document),
    triggers: trigger.fact,
    applicability: applicabilityFact(trigger, defaultBranch, headBranch),
    jobs: jobs.jobs,
  };
}

/**
 * Inventory of the top-level .github/workflows/*.yml|*.yaml files at `head`.
 * git: (...args) => stdout of a read-only git command in the repository; it throws when git fails. The listing may be a
 * string or a Buffer; `cat-file blob` must return the raw bytes as a Buffer (untrimmed, undecoded). Anything else, a blob
 * above the size limit (raw bytes) or invalid UTF-8 makes that file unreadable, so its applicable facts stay unverified.
 * options.headBranch: the task branch whose head is evaluated (decides branch-filtered push triggers).
 * Throws when the tree cannot be listed (the caller reports the head as unavailable).
 */
export function deriveInventory(git, head, { defaultBranch = null, headBranch = null } = {}) {
  const listing = String(git('ls-tree', '-z', head, '--', '.github/workflows/'));
  const workflows = [];
  for (const entry of listing.split('\0')) {
    const match = /^(\d{6}) (\w+) ([0-9a-f]{40,64})\t(.+)$/.exec(entry.replace(/^\s+/, ''));
    if (!match || !WORKFLOW_FILE.test(match[4])) continue;
    const [, mode, type, sha, file] = match;
    if (type !== 'blob') continue;
    const unreadable = reason_code => ({
      file, blob_sha: sha, scan: { status: 'unreadable', reason_code, detail: null },
      name: { status: 'undeterminable', value: null }, triggers: { status: 'undeterminable', events: [], pull_request: null },
      applicability: { status: 'undeterminable', applicable: null, reason_code }, jobs: [],
    });
    if (mode === '120000') { workflows.push(unreadable('workflow-file-is-a-link')); continue; }
    let text;
    try {
      const bytes = git('cat-file', 'blob', sha);
      // A decoded string may already have lost bytes (replacement characters, trimming): only raw bytes are scanned.
      if (!(bytes instanceof Uint8Array)) { workflows.push(unreadable('blob-not-raw-bytes')); continue; }
      if (bytes.length > MAX_WORKFLOW_BYTES) { workflows.push(unreadable('workflow-file-too-large')); continue; }
      text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch { workflows.push(unreadable('blob-unreadable')); continue; }
    workflows.push({ file, blob_sha: sha, ...workflowFacts(text, { defaultBranch, headBranch }) });
  }
  workflows.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return { kind: INVENTORY_KIND, head, default_branch: defaultBranch, head_branch: headBranch, workflows };
}

// ---------------------------------------------------------------------------------------------------------
// Decisions

const text = value => typeof value === 'string' && value.trim().length > 0 && value.length <= 2000;
const diag = (code, pointer, message) => ({ code, pointer, message });

/** Shape of bundle.decisions (exit 2 bundle-decisions diagnostics). */
export function validateDecisionShapes(decisions) {
  if (decisions === undefined) return [];
  if (!Array.isArray(decisions)) return [diag('bundle-decisions', '/decisions', 'decisions must be an array')];
  const out = [];
  decisions.forEach((item, index) => {
    const at = '/decisions/' + index;
    const problem = message => out.push(diag('bundle-decisions', at, message));
    if (item === null || typeof item !== 'object' || Array.isArray(item)) { problem('decision entries must be objects'); return; }
    const job = typeof item.fact === 'string' && /^job:[A-Za-z_][A-Za-z0-9_-]*$/.test(item.fact);
    const allowed = job ? ['file', 'fact', 'expected_checks', 'reason'] : item.fact === 'name' ? ['file', 'fact', 'name', 'reason'] : ['file', 'fact', 'applicable', 'reason'];
    for (const key of Object.keys(item)) if (!allowed.includes(key)) problem('unknown decision key ' + key + ' for fact ' + String(item.fact));
    if (typeof item.file !== 'string' || !WORKFLOW_FILE.test(item.file)) problem('file must be .github/workflows/<name>.yml or .yaml');
    if (item.fact !== 'applicability' && item.fact !== 'name' && !job) problem("fact must be 'applicability', 'name' or 'job:<job key>'");
    if (item.fact === 'applicability' && typeof item.applicable !== 'boolean') problem('an applicability decision needs applicable true or false');
    if (item.fact === 'name' && !text(item.name)) problem('a name decision needs name, the exact workflow name runs are reported under');
    if (job && (!Array.isArray(item.expected_checks) || !item.expected_checks.every(name => text(name)))) problem('a job decision needs expected_checks, an array of exact check names');
    if (!text(item.reason)) problem('reason must explain the decision');
  });
  return out;
}

/**
 * Apply audited decisions to undeterminable facts. Returns
 * { diagnostics (exit 2), workflows: [{ file, name, applicable, expected_checks, note }] for readiness,
 *   unresolved: [{ file, fact, code, message }], decisions: echoed decisions }.
 * applicable is true, false or null (unresolved); expected_checks lists derived and decided check names.
 */
export function applyDecisions(inventory, decisions = []) {
  const diagnostics = [];
  const byFile = new Map(inventory.workflows.map(wf => [wf.file, wf]));
  const seen = new Set();
  const chosen = new Map();
  decisions.forEach((item, index) => {
    const at = '/decisions/' + index;
    const key = item.file + '\0' + item.fact;
    if (seen.has(key)) { diagnostics.push(diag('decision-duplicate', at, 'duplicate decision for ' + item.file + ' ' + item.fact)); return; }
    seen.add(key);
    const wf = byFile.get(item.file);
    if (!wf) { diagnostics.push(diag('decision-unknown-file', at, item.file + ' is not a workflow file at the intended head')); return; }
    if (item.fact === 'applicability') {
      if (wf.applicability.status === 'derived') {
        diagnostics.push(diag('decision-for-derived-fact', at, item.file + ' applicability is derived from the file (' + wf.applicability.reason_code + '); remove the decision'));
        return;
      }
    } else if (item.fact === 'name') {
      if (wf.name.status !== 'undeterminable') {
        diagnostics.push(diag('decision-for-derived-fact', at, item.file + ' name is derived from the file (' + (wf.name.status === 'literal' ? wf.name.value : 'absent: the file path') + '); remove the decision'));
        return;
      }
    } else {
      const job = wf.jobs.find(entry => 'job:' + entry.key === item.fact);
      // A file the scanner cannot parse has only rough fallback job keys: any job key may be decided there (the shape check
      // already requires a reason). A parseable file lists its jobs exactly, so an unknown job is refused.
      if (!job && wf.scan.status !== 'unsupported') { diagnostics.push(diag('decision-unknown-fact', at, item.file + ' has no job ' + item.fact.slice(4) + ' that the scanner could identify')); return; }
      if (job?.status === 'derived') {
        diagnostics.push(diag('decision-for-derived-fact', at, item.file + ' ' + item.fact + ' check names are derived from the file (' + job.check_names.join(', ') + '); remove the decision'));
        return;
      }
    }
    chosen.set(key, item);
  });
  const workflows = [];
  const unresolved = [];
  for (const wf of inventory.workflows) {
    const decided = chosen.get(wf.file + '\0applicability');
    const applicable = wf.applicability.status === 'derived' ? wf.applicability.applicable : decided ? decided.applicable : null;
    const decidedName = chosen.get(wf.file + '\0name');
    const name = wf.name.status === 'literal' ? wf.name.value : wf.name.status === 'absent' ? wf.file : decidedName ? decidedName.name : null;
    if (wf.scan.status === 'unreadable') {
      unresolved.push({ file: wf.file, fact: 'file', code: 'inventory-unreadable', message: 'workflow file ' + wf.file + ' could not be read at the intended head (' + wf.scan.reason_code + ')' });
    } else if (applicable === null) {
      unresolved.push({ file: wf.file, fact: 'applicability', code: 'inventory-undeterminable',
        message: 'applicability of ' + wf.file + ' cannot be derived (' + wf.applicability.reason_code + ') and no decision is recorded' });
    }
    const expected = [];
    if (applicable === true) {
      if (name === null) unresolved.push({ file: wf.file, fact: 'name', code: 'inventory-undeterminable', message: 'the workflow name of ' + wf.file + ' is not a literal, so its runs cannot be matched' });
      if (wf.scan.status === 'parsed' && wf.scan.reason_code) {
        unresolved.push({ file: wf.file, fact: 'jobs', code: 'inventory-undeterminable', message: 'the jobs of ' + wf.file + ' cannot be listed (' + wf.scan.reason_code + ')' });
      }
      // Decided job keys of an unparseable file that the fallback key list missed (quoted keys, `build :` and similar).
      const extraJobs = wf.scan.status === 'unsupported'
        ? [...chosen.keys()].filter(key => key.startsWith(wf.file + '\0job:')).map(key => key.slice((wf.file + '\0job:').length))
          .filter(jobKey => !wf.jobs.some(entry => entry.key === jobKey)).map(jobKey => ({ key: jobKey, status: 'undeterminable', check_names: [], reason_code: wf.scan.reason_code }))
        : [];
      if (wf.scan.status === 'unsupported' && !wf.jobs.length && !extraJobs.length) {
        unresolved.push({ file: wf.file, fact: 'jobs', code: 'inventory-undeterminable', message: 'the jobs of ' + wf.file + ' cannot be listed (' + wf.scan.reason_code + ')' });
      }
      for (const job of [...wf.jobs, ...extraJobs]) {
        const decision = chosen.get(wf.file + '\0job:' + job.key);
        const names = job.status === 'derived' ? job.check_names : decision ? decision.expected_checks : null;
        if (names === null) {
          unresolved.push({ file: wf.file, fact: 'job:' + job.key, code: 'inventory-undeterminable',
            message: 'check names of ' + wf.file + ' job ' + job.key + ' cannot be derived (' + job.reason_code + ') and no decision is recorded' });
          continue;
        }
        for (const check of names) if (!expected.includes(check)) expected.push(check);
      }
    }
    // Each audited decision is echoed with the `decision: ` prefix (applicability first, then the name).
    const notes = [];
    if (decided) notes.push('decision: ' + decided.reason);
    else if (applicable === false) notes.push('derived: ' + wf.applicability.reason_code);
    if (decidedName) notes.push('decision: ' + decidedName.reason);
    const note = notes.length ? notes.join('; ') : null;
    workflows.push({ file: wf.file, name, applicable, expected_checks: expected, note });
  }
  return { diagnostics, workflows, unresolved, decisions: decisions.map(item => ({ ...item, ...(item.expected_checks ? { expected_checks: [...item.expected_checks] } : {}) })) };
}
