// Hand-written JSON Schema subset validator for the committed project configuration schema.
// Only the keywords below are implemented; any other keyword makes the schema invalid (fails closed).
import { displayKey, joinPointer } from './config-json.mjs';

export const SUPPORTED_SCHEMA_KEYWORDS = Object.freeze([
  'type', 'properties', 'additionalProperties', 'required', 'enum', 'const', 'pattern', 'minLength', 'minItems',
  'uniqueItems', 'items', 'minimum', 'maximum', 'anyOf', '$ref', 'propertyNames',
]);
export const SCHEMA_CONTAINER_KEYWORDS = Object.freeze(['$defs']);
/** Annotations that are accepted and ignored. The loader never reads `default`. */
export const SCHEMA_ANNOTATION_KEYWORDS = Object.freeze(['$schema', '$comment', 'title', 'default']);

const TYPES = new Set(['object', 'array', 'string', 'integer', 'number', 'boolean', 'null']);
const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);

function schemaError(message, pointer) {
  return Object.assign(new Error(`Invalid configuration schema at ${pointer || '/'}: ${message}`), { code: 'ERR_KORDRUN_DEFAULTS_INVALID' });
}

/** Throws ERR_KORDRUN_DEFAULTS_INVALID when the schema uses an unsupported keyword or a malformed value. */
export function checkSchemaKeywords(schema) {
  const root = schema;
  const defs = isObject(root) && isObject(root.$defs) ? root.$defs : {};
  const visit = (node, segments) => {
    const pointer = joinPointer(segments);
    if (typeof node === 'boolean') return;
    if (!isObject(node)) throw schemaError('a schema must be an object or a boolean', pointer);
    for (const key of Object.keys(node)) {
      const value = node[key];
      const at = [...segments, key];
      if (SCHEMA_ANNOTATION_KEYWORDS.includes(key)) continue;
      if (key === '$defs' || key === 'properties') {
        if (!isObject(value)) throw schemaError(`${key} must be an object`, joinPointer(at));
        for (const name of Object.keys(value)) visit(value[name], [...at, name]);
        continue;
      }
      if (!SUPPORTED_SCHEMA_KEYWORDS.includes(key)) throw schemaError(`unsupported keyword '${key}'`, joinPointer(at));
      switch (key) {
        case 'type':
          if (!TYPES.has(value)) throw schemaError('type must be a single known type name', joinPointer(at));
          break;
        case 'additionalProperties':
        case 'items':
        case 'propertyNames':
          visit(value, at);
          break;
        case 'anyOf':
          if (!Array.isArray(value) || value.length === 0) throw schemaError('anyOf must be a non-empty array', joinPointer(at));
          value.forEach((branch, index) => visit(branch, [...at, index]));
          break;
        case 'required':
          if (!Array.isArray(value) || value.some(item => typeof item !== 'string')) throw schemaError('required must list strings', joinPointer(at));
          break;
        case 'enum':
          if (!Array.isArray(value) || value.length === 0) throw schemaError('enum must be a non-empty array', joinPointer(at));
          break;
        case 'pattern':
          if (typeof value !== 'string') throw schemaError('pattern must be a string', joinPointer(at));
          try { new RegExp(value, 'u'); } catch { throw schemaError('pattern does not compile with the u flag', joinPointer(at)); }
          break;
        case 'minLength':
        case 'minItems':
          if (!Number.isInteger(value) || value < 0) throw schemaError(`${key} must be a non-negative integer`, joinPointer(at));
          break;
        case 'minimum':
        case 'maximum':
          if (typeof value !== 'number' || !Number.isFinite(value)) throw schemaError(`${key} must be a number`, joinPointer(at));
          break;
        case 'uniqueItems':
          if (typeof value !== 'boolean') throw schemaError('uniqueItems must be a boolean', joinPointer(at));
          break;
        case '$ref': {
          const match = typeof value === 'string' ? /^#\/\$defs\/([^/~]+)$/u.exec(value) : null;
          if (!match || !Object.hasOwn(defs, match[1])) throw schemaError('only local #/$defs/<name> references are supported', joinPointer(at));
          break;
        }
        default:
          break;
      }
    }
  };
  if (!isObject(schema)) throw schemaError('the schema root must be an object', '');
  visit(schema, []);
}

export function deepEqual(a, b) {
  if (a === b) return true;
  if (Array.isArray(a)) return Array.isArray(b) && a.length === b.length && a.every((item, index) => deepEqual(item, b[index]));
  if (isObject(a)) {
    if (!isObject(b)) return false;
    const ka = Object.keys(a);
    const kb = Object.keys(b);
    return ka.length === kb.length && ka.every(key => Object.hasOwn(b, key) && deepEqual(a[key], b[key]));
  }
  return false;
}

export function typeName(value) {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  if (typeof value === 'number') return Number.isInteger(value) ? 'integer' : 'number';
  return typeof value;
}

function typeMatches(type, value) {
  switch (type) {
    case 'object': return isObject(value);
    case 'array': return Array.isArray(value);
    case 'string': return typeof value === 'string';
    case 'integer': return Number.isInteger(value);
    case 'number': return typeof value === 'number' && Number.isFinite(value);
    case 'boolean': return typeof value === 'boolean';
    case 'null': return value === null;
    default: return false;
  }
}

// Pattern kinds keyed by the exact pattern text of the committed schema.
const ID_EXPECTED = 'an ID (lowercase letters and digits in hyphen-separated groups, starting with a letter)';
const PATTERN_KINDS = new Map([
  ['^[a-z][a-z0-9]*(-[a-z0-9]+)*$', { problem: 'value is not a valid ID', expected: ID_EXPECTED, fix: 'use a lowercase hyphenated ID' }],
  ['^[a-z0-9]+(-[a-z0-9]+)*$', { problem: 'value is not a valid project ID', expected: 'a project ID (lowercase letters and digits in hyphen-separated groups)', fix: 'use a lowercase hyphenated project ID' }],
  ['^[A-Za-z0-9][A-Za-z0-9-]*/[A-Za-z0-9._-]+$', { problem: 'value is not an owner/name slug', expected: 'owner/name', fix: 'use the GitHub owner/name form' }],
  ['^[A-Za-z0-9][A-Za-z0-9._-]*$', { problem: 'value is not a valid remote name', expected: "a remote name (letters, digits, '.', '_' or '-', starting with a letter or digit)", fix: 'use a valid remote name' }],
  ['^(?!.*\\.\\.)[A-Za-z0-9][A-Za-z0-9._/-]*$', { problem: 'value is not a valid branch name', expected: "a branch name (letters, digits, '.', '_', '/' or '-', starting with a letter or digit, without '..')", fix: 'use a valid branch name' }],
  ['^[A-Za-z0-9][A-Za-z0-9._-]*/$', { problem: "value is not a branch prefix ending in '/'", expected: "a prefix ending in '/'", fix: "use a prefix such as feat/ that ends in '/'" }],
  ['^[A-Za-z0-9][A-Za-z0-9._:/@+\\-]{0,255}$', { problem: 'value is not a valid model name', expected: 'a model name (a letter or digit followed by up to 255 of letters, digits and ._:/@+-)', fix: 'use a valid model name' }],
]);
const RELATIVE_PATH_PATTERN = '^(?![A-Za-z]:)(?!\\.\\.?(?:/|$))[^/\\\\\\u0000-\\u001f\\u007f]+(?:/(?!\\.\\.?(?:/|$))[^/\\\\\\u0000-\\u001f\\u007f]+)*$';
const ARG_PATTERN = '^[^\\u0000-\\u001f\\u007f]+$';
const CHECK_NAME_PATTERN = '^\\S(.*\\S)?$';

const PATH_EXPECTED = 'a repository-relative POSIX path';

/** Path-defect classifier (plan revision 3, section 5.2). First defect in table order wins. */
export function classifyPathDefect(value) {
  const segments = value.split('/');
  if (value.startsWith('/') || value.startsWith('\\')) return { detail: 'absolute', problem: 'path is absolute or has a drive letter', fix: 'use a repository-relative path' };
  if (/^[A-Za-z]:/u.test(value)) return { detail: 'drive-letter', problem: 'path is absolute or has a drive letter', fix: 'use a repository-relative path' };
  if (value.includes('\\')) return { detail: 'backslash', problem: 'path contains a backslash', fix: 'use / as the separator' };
  if (segments.includes('..')) return { detail: 'dot-segment', problem: "path contains '..'", fix: "remove '..' segments" };
  if (segments.includes('.')) return { detail: 'dot-segment', problem: "path contains '.'", fix: "remove '.' segments" };
  if (value === '') return { detail: 'empty', problem: 'path is empty', fix: 'set a non-empty path' };
  if (segments.slice(0, -1).includes('')) return { detail: 'empty-segment', problem: 'path has an empty segment', fix: 'remove the empty segment' };
  if (value.endsWith('/')) return { detail: 'trailing-slash', problem: 'path has a trailing slash', fix: 'remove the trailing /' };
  if (/[\u0000-\u001f\u007f]/u.test(value)) return { detail: 'control-character', problem: 'path contains a control character (U+0000-U+001F or U+007F)', fix: 'remove the control character' };
  return null;
}

/** Loader path rules applied on every platform to schema-valid paths. */
export function classifyPathRule(value) {
  const segments = value.split('/');
  if (value.includes(':')) return { detail: 'colon', problem: "path contains ':'" };
  if (segments.some(segment => /[. ]$/u.test(segment))) return { detail: 'trailing-dot-or-space', problem: "path segment ends in '.' or a space" };
  if (segments.some(segment => /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/iu.test(segment))) {
    return { detail: 'reserved-name', problem: 'path segment is a Windows reserved device name' };
  }
  return null;
}

function patternFailure(pattern, value, segments) {
  if (pattern === RELATIVE_PATH_PATTERN) {
    const defect = classifyPathDefect(value) ?? { detail: null, problem: 'path is not a valid repository-relative POSIX path', fix: 'use a repository-relative path' };
    return { detail: defect.detail, problem: defect.problem, expected: PATH_EXPECTED, fix: defect.fix };
  }
  if (pattern === ARG_PATTERN) {
    const index = segments[segments.length - 1];
    if (value === '') {
      return { detail: 'empty', problem: `argv element ${index} is empty; Windows PowerShell 5.1 drops empty arguments`,
        expected: 'a non-empty argument without control characters', fix: 'remove the empty element' };
    }
    return { detail: 'control-character', problem: `argv element ${index} contains a control character (U+0000-U+001F or U+007F)`,
      expected: 'a non-empty argument without control characters', fix: 'remove the control character' };
  }
  if (pattern === CHECK_NAME_PATTERN) {
    return { detail: null, problem: value.trim() === '' ? 'check name is empty' : 'check name has leading or trailing whitespace',
      expected: 'a non-empty check name without leading or trailing whitespace', fix: 'use the exact check name' };
  }
  const kind = PATTERN_KINDS.get(pattern);
  if (kind) return { detail: null, ...kind };
  return { detail: null, problem: 'value does not match the required pattern', expected: `a value matching ${pattern}`, fix: 'correct the value' };
}

function expectedType(schema, node) {
  if (node === true || node === false || !isObject(node)) return 'a valid value';
  if (node.$ref) return expectedType(schema, resolveRef(schema, node.$ref));
  if (node.type) return node.type;
  if (node.enum) return 'one of ' + node.enum.join(', ');
  if (Object.hasOwn(node, 'const')) return typeName(node.const);
  if (node.anyOf) return [...new Set(node.anyOf.map(branch => expectedType(schema, branch)))].join(' or ');
  return 'a valid value';
}

function resolveRef(schema, ref) {
  return schema.$defs[ref.slice('#/$defs/'.length)];
}

const requiredOnly = branch => isObject(branch) && Object.keys(branch).length === 1 && Array.isArray(branch.required);

// Notes for well-known unknown keys (S-03, G-01, G-02).
const UNKNOWN_KEY_FIXES = new Map([
  ['/delivery', 'remove the key; delivery narrowing is a task-only user instruction (/task/delivery_mode)'],
  ['/permissions', 'remove the key; configuration grants no permission'],
  ['/merge', 'remove the key; merging, review and critique cannot be configured'],
  ['/skip_review', 'remove the key; merging, review and critique cannot be configured'],
  ['/critique', 'remove the key; merging, review and critique cannot be configured'],
]);
// Permission-like keys inside a command (G-01b) get the same note as a top-level `permissions`.
const PERMISSION_KEYS = new Set(['allowed_tools', 'allowedtools', 'permissions', 'permission', 'allow', 'deny', 'allowed_commands']);
function unknownKeyFix(segments) {
  const pointer = joinPointer(segments);
  if (UNKNOWN_KEY_FIXES.has(pointer)) return UNKNOWN_KEY_FIXES.get(pointer);
  if (segments.length === 3 && segments[0] === 'commands' && PERMISSION_KEYS.has(String(segments[2]).toLowerCase())) {
    return 'remove the key; configuration grants no permission';
  }
  return 'remove or rename the key';
}

/**
 * Validates `value` against `schema`. Returns raw errors:
 * { code, detail, segments, pointer, problem, expected, fix, offset, seq, blocks }
 * `blocks` marks type-like failures whose descendants were not validated.
 */
export function validateAgainstSchema(schema, value, positions = new Map()) {
  const out = [];
  const regexCache = new Map();
  const regex = pattern => {
    if (!regexCache.has(pattern)) regexCache.set(pattern, new RegExp(pattern, 'u'));
    return regexCache.get(pattern);
  };
  const offsetOf = (segments, parentSegments) => {
    const own = positions.get(joinPointer(segments));
    if (own) return own.key ?? own.value;
    const parent = positions.get(joinPointer(parentSegments ?? segments.slice(0, -1)));
    return parent ? parent.value : 0;
  };
  const push = (sink, entry, parentSegments) => {
    sink.push({ detail: null, blocks: false, ...entry, pointer: joinPointer(entry.segments),
      offset: offsetOf(entry.segments, parentSegments) });
  };

  const validate = (node, data, segments, sink) => {
    if (node === true) return;
    if (node === false) {
      push(sink, { code: 'schema.unknown-key', segments, problem: 'value is not allowed here', expected: 'no value', fix: 'remove the value' });
      return;
    }
    if (data === null) {
      push(sink, { code: 'schema.type', segments, blocks: true, problem: 'null is invalid (there is no deletion marker)',
        expected: expectedType(schema, node), fix: 'remove the key to use the default, or set a valid value' });
      return;
    }
    if (node.$ref) {
      const before = sink.length;
      validate(resolveRef(schema, node.$ref), data, segments, sink);
      if (sink.slice(before).some(error => error.blocks && error.pointer === joinPointer(segments))) return;
    }
    if (node.type && !typeMatches(node.type, data)) {
      push(sink, { code: 'schema.type', segments, blocks: true, problem: `wrong type (found ${typeName(data)})`,
        expected: node.type, fix: `use a value of type ${node.type}` });
      return;
    }
    if (node.enum && !node.enum.some(item => deepEqual(item, data))) {
      push(sink, { code: 'schema.enum', segments, blocks: true, problem: 'value is not one of the allowed values',
        expected: 'one of ' + node.enum.join(', '), fix: 'use one of the allowed values' });
      return;
    }
    if (Object.hasOwn(node, 'const') && !deepEqual(node.const, data)) {
      push(sink, { code: 'schema.const', segments, blocks: true, problem: 'value is not the required constant',
        expected: JSON.stringify(node.const), fix: `set ${JSON.stringify(node.const)}` });
      return;
    }
    if (typeof data === 'string') {
      if (Number.isInteger(node.minLength) && [...data].length < node.minLength) {
        push(sink, { code: 'schema.min-length', segments, problem: 'string is empty', expected: 'a non-empty string', fix: 'set a non-empty value' });
      } else if (typeof node.pattern === 'string' && !regex(node.pattern).test(data)) {
        push(sink, { code: 'schema.pattern', segments, ...patternFailure(node.pattern, data, segments) });
      }
    }
    if (typeof data === 'number') {
      if (typeof node.minimum === 'number' && data < node.minimum) {
        push(sink, { code: 'schema.minimum', segments, problem: `${data} is below the minimum`,
          expected: `an integer at least ${node.minimum}`, fix: `use a value of at least ${node.minimum}` });
      }
      if (typeof node.maximum === 'number' && data > node.maximum) {
        push(sink, { code: 'schema.maximum', segments, problem: `${data} is above the maximum`,
          expected: `an integer at most ${node.maximum}`, fix: `use a value of at most ${node.maximum}` });
      }
    }
    if (isObject(data)) validateObject(node, data, segments, sink);
    if (Array.isArray(data)) validateArray(node, data, segments, sink);
    if (Array.isArray(node.anyOf)) validateAnyOf(node, data, segments, sink);
  };

  const validateObject = (node, data, segments, sink) => {
    const properties = isObject(node.properties) ? node.properties : {};
    for (const key of node.required ?? []) {
      if (!Object.hasOwn(data, key)) {
        push(sink, { code: 'schema.required', segments: [...segments, key], problem: `required key '${key}' is missing`,
          expected: `'${key}' (required)`, fix: `add '${key}'` }, segments);
      }
    }
    for (const key of Object.keys(data)) {
      const child = [...segments, key];
      if (node.propertyNames !== undefined) {
        const sub = [];
        validate(node.propertyNames, key, child, sub);
        if (sub.length > 0) {
          push(sink, { code: 'schema.property-name', segments: child, blocks: true, problem: `key '${displayKey(key)}' is not a valid command ID`,
            expected: '$comment or ' + ID_EXPECTED, fix: 'rename the key to a valid ID' });
          continue;
        }
      }
      if (Object.hasOwn(properties, key)) validate(properties[key], data[key], child, sink);
      else if (node.additionalProperties === false) {
        push(sink, { code: 'schema.unknown-key', segments: child, blocks: true, problem: `unknown key '${displayKey(key)}'`,
          expected: 'one of ' + Object.keys(properties).join(', '), fix: unknownKeyFix(child) });
      } else if (node.additionalProperties !== undefined) validate(node.additionalProperties, data[key], child, sink);
    }
  };

  const validateArray = (node, data, segments, sink) => {
    if (Number.isInteger(node.minItems) && data.length < node.minItems) {
      push(sink, { code: 'schema.min-items', segments, problem: data.length === 0 ? 'array is empty' : `array has ${data.length} items`,
        expected: node.minItems === 1 ? 'a non-empty array' : `at least ${node.minItems} items`, fix: 'add the missing items' });
    }
    if (node.uniqueItems === true) {
      // Primitives (every list the committed schema marks unique) use a map, so large lists stay linear.
      const primitive = item => item === null || typeof item !== 'object';
      const firstIndex = new Map();
      for (let j = 0; j < data.length; j += 1) {
        let i = -1;
        if (primitive(data[j])) {
          const key = typeof data[j] + ':' + String(data[j]);
          if (firstIndex.has(key)) i = firstIndex.get(key); else firstIndex.set(key, j);
        } else {
          i = data.findIndex((item, index) => index < j && deepEqual(item, data[j]));
        }
        if (i >= 0) {
          push(sink, { code: 'schema.unique-items', segments: [...segments, j], problem: `item ${j} duplicates item ${i}`,
            expected: 'unique items', fix: 'remove the duplicate item' });
        }
      }
    }
    if (node.items !== undefined) data.forEach((item, index) => validate(node.items, item, [...segments, index], sink));
  };

  const validateAnyOf = (node, data, segments, sink) => {
    const branches = node.anyOf;
    if (branches.every(requiredOnly)) {
      if (!isObject(data)) return;
      if (branches.some(branch => branch.required.every(key => Object.hasOwn(data, key)))) return;
      const alternatives = branches.map(branch => branch.required.join(' and '));
      push(sink, { code: 'schema.any-of-required', segments, problem: `at least one of ${alternatives.join(', ')} is required`,
        expected: `at least one of ${alternatives.join(', ')}`, fix: `add ${alternatives.join(' or ')}` });
      return;
    }
    const attempts = branches.map(branch => {
      const sub = [];
      validate(branch, data, segments, sub);
      return { branch, sub };
    });
    if (attempts.some(attempt => attempt.sub.length === 0)) return;
    const informative = attempts.find(attempt => !(isObject(attempt.branch) && Object.hasOwn(attempt.branch, 'const'))) ?? attempts[0];
    for (const error of informative.sub) sink.push(error);
  };

  validate(schema, value, [], out);
  out.forEach((error, seq) => { error.seq = seq; });
  return out;
}

/** True when `segments` names a location the schema can describe (used to classify task pointers). */
export function schemaDescribes(schema, segments) {
  const step = (node, rest) => {
    if (rest.length === 0) return true;
    if (!isObject(node)) return false;
    if (node.$ref) return step(resolveRef(schema, node.$ref), rest);
    if (Array.isArray(node.anyOf) && node.anyOf.some(branch => !requiredOnly(branch) && step(branch, rest))) return true;
    const [head, ...tail] = rest;
    if (isObject(node.properties) && Object.hasOwn(node.properties, head)) return step(node.properties[head], tail);
    if (isObject(node.additionalProperties)) return step(node.additionalProperties, tail);
    if (node.items !== undefined && /^(?:0|[1-9][0-9]*)$/u.test(head)) return step(node.items, tail);
    return false;
  };
  return step(schema, segments);
}
