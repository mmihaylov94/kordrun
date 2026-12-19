// @structural
// Contract, drift and static guards for the configuration loader (plan revision 3: AC-1 static scan, AC-4 keyword
// allowlist, AC-8 drift, AC-16/AC-17/AC-18 package facts, AC-20 Q1 pins, AC-21 H-04 field-set guard).
//
// AC-21 notation (how the schema field set is compared with the contract section 3 table):
//   * A path is dotted from the document root. A map of IDs is written `commands.<id>`; the fixed seven roles are
//     written `agents.profiles.<role>` and every role must use the same profile definition.
//   * Object nodes that only group fields (project, repository, tasks, ...) have no row of their own; their leaf
//     fields do. `commands` and `commands.<id>` have rows because the map and its entries are fields themselves.
//   * An array of objects is one leaf written `name[]` (verification.rules[], manual_acceptance[], docs[]); an array
//     of scalars is the plain name (repository.protected_branches, ci.required_checks, commands.<id>.argv).
//   * Platform variants are leaves written `commands.<id>.platforms.windows` and `.linux`; their inner members must
//     appear in the row's type column. The same check applies to the members of array-of-object rows.
//   * `$schema` and `$comment` (including nested ones) are ignored on both sides.
//   * Contract rows may use shorthand: a second code span starting with `.` replaces the last segment of the previous
//     full path (`tasks.branch_prefixes.feature` / `.bug`).
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { REPO, sha256, tempDir } from './config-fixtures.mjs';
import { SUPPORTED_SCHEMA_KEYWORDS, SCHEMA_CONTAINER_KEYWORDS } from '../tools/workflow/config-schema.mjs';
import * as loaderModule from '../tools/workflow/config-loader.mjs';
import * as jsonModule from '../tools/workflow/config-json.mjs';
import * as schemaModule from '../tools/workflow/config-schema.mjs';
import { buildPlugin, verifyPlugin } from '../scripts/plugin-package.mjs';
import { assignmentProblems, packageTestFiles } from '../scripts/test-shards.mjs';

const read = rel => readFileSync(join(REPO, rel), 'utf8');
const lf = text => text.replace(/\r\n/g, '\n');
const SCHEMA_FILE = 'docs/workflow-config/project-config.v1.schema.json';
const provenance = JSON.parse(read('provenance/dayflow-extraction.json'));
const provenanceEntry = path => {
  const entry = findEntry(provenance, path);
  assert.ok(entry, 'provenance entry for ' + path);
  return entry;
};
function findEntry(value, path) {
  if (Array.isArray(value)) { for (const item of value) { const found = findEntry(item, path); if (found) return found; } return undefined; }
  if (value && typeof value === 'object') {
    if (value.destination_path === path && value.extracted_sha256) return value;
    for (const child of Object.values(value)) { const found = findEntry(child, path); if (found) return found; }
  }
  return undefined;
}

// ---------------------------------------------------------------------------------------------------------
// AC-1 static scan of the three configuration modules
// ---------------------------------------------------------------------------------------------------------

const MODULES = ['config-json.mjs', 'config-schema.mjs', 'config-loader.mjs'];

/**
 * Splits JavaScript source into `code` (comments removed, string contents kept: used to read import specifiers) and
 * `bare` (comments removed and string, template and regex literal contents blanked: used for identifier scans).
 */
function scanSource(source) {
  let code = '';
  let bare = '';
  let previous = '';
  const n = source.length;
  const regexAllowedAfter = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^']);
  let i = 0;
  const readQuoted = quote => {
    const start = i;
    i += 1;
    while (i < n && source[i] !== quote) { if (source[i] === '\\') i += 1; i += 1; }
    i += 1;
    code += source.slice(start, i);
    bare += quote + quote;
    previous = quote;
  };
  const braceStack = [];
  const readTemplateChunk = () => {
    // Reads template text until the closing backtick or the start of an expression.
    const start = i;
    while (i < n && source[i] !== '`' && !(source[i] === '$' && source[i + 1] === '{')) { if (source[i] === '\\') i += 1; i += 1; }
    if (source[i] === '`') { i += 1; code += source.slice(start, i); bare += '``'; previous = '`'; return; }
    code += source.slice(start, i + 2);
    bare += '`${';
    i += 2;
    braceStack.push('template');
  };
  while (i < n) {
    const c = source[i];
    const d = source[i + 1];
    if (c === '/' && d === '/') { while (i < n && source[i] !== '\n') i += 1; continue; }
    if (c === '/' && d === '*') { i = source.indexOf('*/', i + 2); i = i < 0 ? n : i + 2; continue; }
    if (c === '"' || c === "'") { readQuoted(c); continue; }
    if (c === '`') { i += 1; code += '`'; readTemplateChunk(); continue; }
    if (c === '{') { braceStack.push('block'); code += c; bare += c; i += 1; previous = c; continue; }
    if (c === '}') {
      const kind = braceStack.pop();
      code += c; bare += c; i += 1;
      if (kind === 'template') readTemplateChunk(); else previous = c;
      continue;
    }
    if (c === '/' && regexAllowedAfter.has(previous)) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < n && (source[i] !== '/' || inClass)) {
        if (source[i] === '\\') i += 1; else if (source[i] === '[') inClass = true; else if (source[i] === ']') inClass = false;
        i += 1;
      }
      i += 1;
      while (/[a-z]/.test(source[i] ?? '')) i += 1;
      code += source.slice(start, i);
      bare += '/ /';
      previous = '/';
      continue;
    }
    code += c;
    bare += c;
    i += 1;
    if (!/\s/.test(c)) previous = c;
  }
  return { code, bare };
}

const sources = Object.fromEntries(MODULES.map(name => [name, scanSource(read('tools/workflow/' + name))]));

function matchingBrace(text, open) {
  let depth = 0;
  for (let k = open; k < text.length; k += 1) {
    if (text[k] === '{') depth += 1;
    else if (text[k] === '}') { depth -= 1; if (depth === 0) return k; }
  }
  throw new Error('unbalanced braces');
}

function functionBody(bare, name) {
  const at = bare.search(new RegExp(`function\\s+${name}\\b`));
  assert.ok(at >= 0, `function ${name} must exist`);
  const open = bare.indexOf('(', at);
  let depth = 0;
  let close = open;
  for (; close < bare.length; close += 1) {
    if (bare[close] === '(') depth += 1;
    else if (bare[close] === ')') { depth -= 1; if (depth === 0) break; }
  }
  const start = bare.indexOf('{', close);
  return { start, end: matchingBrace(bare, start) };
}

test('AC-1 the static scanner understands the shapes it must scan (self-check)', () => {
  const sample = scanSource("import x from 'node:y'; // process.env\nconst a = `t ${process.cwd()} u`; const re = /process\\.env/g; /* homedir */ const s = \"process.platform\"; const k = 1 / 2;");
  assert.ok(sample.code.includes("'node:y'"));
  assert.ok(!sample.code.includes('homedir') && !sample.bare.includes('homedir'));
  assert.ok(sample.bare.includes('process.cwd()'), 'template expressions are code');
  assert.ok(!sample.bare.includes('process.env') && !sample.bare.includes('process.platform'), 'literals are blanked');
  assert.ok(sample.bare.includes('1 / 2'));
});

test('AC-1 no process.platform, process.cwd, process.env (outside the default adapter), homedir or other process access', () => {
  for (const name of MODULES) {
    let { bare } = sources[name];
    if (name === 'config-loader.mjs') {
      const allowed = /createGitAdapter\(\s*\{\s*env\s*:\s*process\.env\s*\}\s*\)/g;
      assert.ok(allowed.test(bare), 'the default adapter must be createGitAdapter({ env: process.env })');
      bare = bare.replace(allowed, 'DEFAULT_ADAPTER');
    }
    assert.ok(!/\bprocess\b/.test(bare), `${name}: process is referenced`);
    assert.ok(!/\bhomedir\b/.test(bare), `${name}: homedir is referenced`);
    assert.ok(!/\bglobalThis\b/.test(bare), `${name}: globalThis is referenced`);
    assert.ok(!/\beval\s*\(|new\s+Function\b/.test(bare), `${name}: dynamic code evaluation`);
    for (const specifier of [...sources[name].code.matchAll(/(?:from|import\s*\()\s*['"]([^'"]+)['"]/g)].map(match => match[1])) {
      assert.ok(!/^(?:node:)?process$/.test(specifier), `${name} imports ${specifier}`);
    }
  }
});

test('AC-1 the default adapter is built at one place and sets GIT_OPTIONAL_LOCKS and GIT_TERMINAL_PROMPT', () => {
  const { code, bare } = sources['config-loader.mjs'];
  assert.equal([...bare.matchAll(/process\.env/g)].length, 1);
  assert.ok(/GIT_OPTIONAL_LOCKS/.test(code) && /GIT_TERMINAL_PROMPT/.test(code));
  const body = functionBody(bare, 'createGitAdapter');
  assert.ok(body.end > body.start);
});

test('AC-1 child_process is imported only by config-loader.mjs and used only inside createGitAdapter', () => {
  for (const name of ['config-json.mjs', 'config-schema.mjs']) assert.ok(!/child_process/.test(sources[name].code), name);
  const { code, bare } = sources['config-loader.mjs'];
  const imports = [...code.matchAll(/import\s+([^;]*?)\s+from\s+['"](?:node:)?child_process['"]/g)];
  assert.equal(imports.length, 1, 'exactly one child_process import');
  const clause = imports[0][1];
  const locals = [];
  const named = /\{([^}]*)\}/.exec(clause);
  if (named) for (const part of named[1].split(',')) { const piece = part.trim(); if (piece) locals.push(piece.split(/\s+as\s+/).pop().trim()); }
  const star = /\*\s+as\s+([A-Za-z_$][\w$]*)/.exec(clause);
  if (star) locals.push(star[1]);
  const def = /^([A-Za-z_$][\w$]*)\s*(?:,|$)/.exec(clause.trim());
  if (def) locals.push(def[1]);
  assert.ok(locals.length > 0, 'imported names: ' + clause);
  assert.ok(!/require\s*\(|import\s*\(/.test(bare), 'no dynamic imports or require in the loader');
  const body = functionBody(bare, 'createGitAdapter');
  const importStatement = /import\s+[^;]*?from\s*(?:''|``|"")\s*;?/g;
  let scan = bare.replace(importStatement, match => ' '.repeat(match.length));
  for (const local of locals) {
    for (const match of scan.matchAll(new RegExp(`(?<![\\w$.])${local.replace('$', '\\$')}(?![\\w$])`, 'g'))) {
      assert.ok(match.index > body.start && match.index < body.end, `${local} is used outside createGitAdapter at offset ${match.index}`);
    }
  }
  assert.ok(locals.some(local => new RegExp(`(?<![\\w$.])${local}(?![\\w$])`).test(scan.slice(body.start, body.end))), 'createGitAdapter uses child_process');
});

test('AC-1 the configuration modules import nothing from audit-store, agent-audit, collector, start-task, plugin-runtime or each other beyond config-*', () => {
  for (const name of MODULES) {
    const specifiers = [...sources[name].code.matchAll(/(?:\bfrom|\bimport\s*\()\s*['"]([^'"]+)['"]/g)].map(match => match[1]);
    for (const specifier of specifiers) {
      assert.ok(!/(audit-store|agent-audit|collector|start-task|plugin-runtime|task-record|fingerprint|validate)/.test(specifier), `${name} imports ${specifier}`);
      if (specifier.startsWith('.')) {
        assert.match(specifier, /^\.\/config-(?:json|schema|loader)\.mjs$/, `${name} relative import ${specifier}`);
        assert.ok(existsSync(join(REPO, 'tools/workflow', specifier)), specifier);
      }
    }
  }
});

test('AC-1 the exported interface is exactly the settled one', () => {
  assert.deepEqual(Object.keys(loaderModule).sort(), ['PROJECT_CONFIG_FILE', 'SUPPORTED_PLATFORMS', 'SUPPORTED_SCHEMA_VERSIONS', 'createGitAdapter', 'defaultMachineLocal', 'formatDiagnostic', 'loadConfig', 'platformFromNode', 'resolveCommandArgv', 'sourceHash']);
  for (const name of ['decodeUtf8', 'parseJson', 'escapePointerSegment', 'joinPointer']) assert.equal(typeof jsonModule[name], 'function', name);
  assert.ok(Array.isArray(schemaModule.SUPPORTED_SCHEMA_KEYWORDS) || schemaModule.SUPPORTED_SCHEMA_KEYWORDS instanceof Set);
  assert.deepEqual([...schemaModule.SCHEMA_CONTAINER_KEYWORDS], ['$defs']);
});

// ---------------------------------------------------------------------------------------------------------
// AC-4 keyword allowlist: fail closed, and the committed schema passes it
// ---------------------------------------------------------------------------------------------------------

const ANNOTATIONS = ['$schema', '$comment', 'title', 'default'];
const SCHEMA_MAPS = new Set(['properties', '$defs']);
const SCHEMA_VALUED = new Set(['items', 'additionalProperties', 'propertyNames']);

function schemaKeywords(schema) {
  const used = new Map();
  const visit = (node, path) => {
    if (!node || typeof node !== 'object' || Array.isArray(node)) return;
    for (const [key, value] of Object.entries(node)) {
      used.set(key, [...(used.get(key) ?? []), path || '/']);
      if (SCHEMA_MAPS.has(key)) for (const [name, child] of Object.entries(value)) visit(child, `${path}/${key}/${name}`);
      else if (SCHEMA_VALUED.has(key)) visit(value, `${path}/${key}`);
      else if (key === 'anyOf') value.forEach((child, index) => visit(child, `${path}/anyOf/${index}`));
    }
  };
  visit(schema, '');
  return used;
}

test('AC-4 the committed schema uses only supported keywords, containers and annotations', () => {
  const schema = JSON.parse(read(SCHEMA_FILE));
  const allowed = new Set([...SUPPORTED_SCHEMA_KEYWORDS, ...SCHEMA_CONTAINER_KEYWORDS, ...ANNOTATIONS]);
  const unsupported = [...schemaKeywords(schema).keys()].filter(key => !allowed.has(key));
  assert.deepEqual(unsupported, [], 'schema keywords the validator does not implement');
  assert.deepEqual([...SCHEMA_CONTAINER_KEYWORDS], ['$defs']);
});

test('AC-4 the allowlist fails closed: nothing outside the documented keyword set is supported', () => {
  const documented = ['type', 'properties', 'additionalProperties', 'required', 'enum', 'const', 'pattern', 'minLength', 'minItems', 'uniqueItems', 'items', 'minimum', 'maximum', 'anyOf', '$ref', 'propertyNames'];
  assert.deepEqual([...SUPPORTED_SCHEMA_KEYWORDS].sort(), [...documented].sort());
  for (const keyword of ['format', 'oneOf', 'allOf', 'not', 'if', 'then', 'else', 'patternProperties', 'dependentRequired', 'contains', 'maxItems', 'maxLength', 'multipleOf', 'exclusiveMinimum', '$dynamicRef', '$id', 'definitions']) {
    assert.ok(![...SUPPORTED_SCHEMA_KEYWORDS].includes(keyword), keyword);
  }
});

// ---------------------------------------------------------------------------------------------------------
// AC-20 Q1 pins
// ---------------------------------------------------------------------------------------------------------

// Copied from base commit 9fb106b: `git show 9fb106b:docs/workflow-config/project-config.v1.schema.json`.
const PINNED_TITLE = 'Workflow project configuration, schema version 1 (design only; not implemented)';
const PINNED_COMMENT = 'Design only; not implemented. No workflow tool reads this schema or any project configuration file yet. Contract: docs/WORKFLOW_CONFIG_CONTRACT.md. Rules that need more than one field, the file system or Git (cross-field conflicts, unique IDs, command references, git-ignored scratch_dir, .bat/.cmd argument rules, resolved-path containment, layer permissions) are validator rules defined in the contract, not in this schema.';

test('AC-20(a) restoring the two original strings reproduces the extracted schema byte for byte (only title and root $comment changed)', () => {
  const lines = lf(read(SCHEMA_FILE)).split('\n');
  const titleAt = lines.findIndex(line => /^ {2}"title": "(?:[^"\\]|\\.)*",$/.test(line));
  const commentAt = lines.findIndex(line => /^ {2}"\$comment": "(?:[^"\\]|\\.)*",$/.test(line));
  assert.ok(titleAt >= 0 && commentAt >= 0, 'the root title and $comment must stay on single lines');
  lines[titleAt] = `  "title": ${JSON.stringify(PINNED_TITLE)},`;
  lines[commentAt] = `  "\$comment": ${JSON.stringify(PINNED_COMMENT)},`;
  const restored = lines.join('\n');
  assert.equal(sha256(Buffer.from(restored, 'utf8')), provenanceEntry(SCHEMA_FILE).extracted_sha256);
});

test('AC-20(a) the root title and $comment no longer say "not implemented" and were actually changed', () => {
  const schema = JSON.parse(read(SCHEMA_FILE));
  for (const [name, value, original] of [['title', schema.title, PINNED_TITLE], ['$comment', schema.$comment, PINNED_COMMENT]]) {
    assert.equal(typeof value, 'string', name);
    assert.ok(!/not implemented/i.test(value), `${name}: ${value}`);
    assert.notEqual(value, original, name);
    assert.ok(value.length > 20, name);
  }
  assert.match(schema.$comment, /validator rules/i, 'the validator-rule sentence stays');
  assert.match(schema.$comment, /WORKFLOW_CONFIG_CONTRACT\.md/);
});

test('AC-20(a) the pinned strings equal the base commit when it is available', t => {
  const exists = spawnSync('git', ['cat-file', '-e', '9fb106b^{commit}'], { cwd: REPO });
  if (exists.status !== 0) return t.skip('base commit 9fb106b is not available in this clone (shallow checkout)');
  const shown = spawnSync('git', ['show', `9fb106b:${SCHEMA_FILE}`], { cwd: REPO, encoding: 'utf8' });
  assert.equal(shown.status, 0, shown.stderr);
  const original = JSON.parse(shown.stdout);
  assert.equal(original.title, PINNED_TITLE);
  assert.equal(original.$comment, PINNED_COMMENT);
});

test('AC-20(b) both examples are byte-identical to the extraction (LF-normalised sha256 equals provenance)', () => {
  for (const name of ['dayflow.example.json', 'hypothetical-notes-cli.example.json']) {
    const path = 'docs/workflow-config/examples/' + name;
    assert.equal(sha256(Buffer.from(lf(read(path)), 'utf8')), provenanceEntry(path).extracted_sha256, name);
  }
  assert.equal(provenanceEntry('docs/workflow-config/examples/dayflow.example.json').extracted_sha256.slice(0, 8), 'b8296cc2');
  assert.equal(provenanceEntry('docs/workflow-config/examples/hypothetical-notes-cli.example.json').extracted_sha256.slice(0, 8), '0192e6e4');
});

// ---------------------------------------------------------------------------------------------------------
// AC-21 H-04 field-set guard
// ---------------------------------------------------------------------------------------------------------

const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];
const isAnnotation = key => key === '$schema' || key === '$comment';

function schemaFieldSet(schema) {
  const fields = new Set();
  const inner = new Map();
  const resolve = node => {
    if (node?.$ref) {
      assert.match(node.$ref, /^#\/\$defs\/[A-Za-z]+$/);
      return { ...schema.$defs[node.$ref.slice('#/$defs/'.length)], ...Object.fromEntries(Object.entries(node).filter(([key]) => key !== '$ref')) };
    }
    return node;
  };
  const members = node => Object.keys(node.properties ?? {}).filter(key => !isAnnotation(key));
  const walk = (raw, path) => {
    const node = resolve(raw);
    if (node.type === 'array') {
      const items = resolve(node.items);
      if (items.type === 'object') { fields.add(path + '[]'); inner.set(path + '[]', members(items)); } else fields.add(path);
      return;
    }
    if (node.type === 'object' && node.properties) {
      for (const key of members(node)) walk(node.properties[key], path ? `${path}.${key}` : key);
      return;
    }
    fields.add(path);
  };
  for (const key of members(schema)) {
    const node = resolve(schema.properties[key]);
    if (key === 'commands') {
      fields.add('commands');
      fields.add('commands.<id>');
      const command = resolve(node.additionalProperties);
      for (const member of members(command)) {
        const memberNode = resolve(command.properties[member]);
        if (member === 'platforms') {
          for (const platform of members(memberNode)) {
            const variant = resolve(memberNode.properties[platform]);
            fields.add(`commands.<id>.platforms.${platform}`);
            inner.set(`commands.<id>.platforms.${platform}`, members(variant));
          }
        } else walk(command.properties[member], `commands.<id>.${member}`);
      }
    } else if (key === 'agents') {
      const profiles = resolve(node.properties.profiles);
      const roles = members(profiles);
      assert.deepEqual([...roles].sort(), [...ROLES].sort(), 'the fixed seven roles');
      const first = JSON.stringify(resolve(profiles.properties[roles[0]]));
      for (const role of roles) assert.equal(JSON.stringify(resolve(profiles.properties[role])), first, `role ${role} uses the shared profile definition`);
      walk(profiles.properties[roles[0]], 'agents.profiles.<role>');
    } else walk(schema.properties[key], key);
  }
  return { fields, inner };
}

function contractTable() {
  const text = lf(read('docs/WORKFLOW_CONFIG_CONTRACT.md'));
  const start = text.indexOf('\n## 3.');
  const end = text.indexOf('\n## 4.');
  assert.ok(start > 0 && end > start, 'contract section 3 must be found');
  const section = text.slice(start, end);
  const fields = new Set();
  const types = new Map();
  for (const line of section.split('\n').filter(item => item.startsWith('| `'))) {
    const cells = line.split('|').map(cell => cell.trim());
    const spans = [...cells[1].matchAll(/`([^`]+)`/g)].map(match => match[1]);
    const paths = [];
    for (const span of spans) paths.push(span.startsWith('.') ? paths.at(-1).replace(/[^.]+$/, span.slice(1)) : span);
    for (const path of paths) {
      if (isAnnotation(path)) continue;
      fields.add(path);
      types.set(path, cells[2] ?? '');
    }
  }
  const roleLine = section.split('\n').find(line => line.includes('is one of the fixed seven'));
  assert.ok(roleLine, 'the contract lists the fixed seven roles');
  return { fields, types, roles: [...roleLine.matchAll(/`([a-z-]+)`/g)].map(match => match[1]).filter(name => name !== 'role') };
}

test('AC-21 / H-04 the schema field set equals the contract section 3 catalogue (in both directions)', () => {
  const schema = JSON.parse(read(SCHEMA_FILE));
  const { fields } = schemaFieldSet(schema);
  const contract = contractTable();
  const missingFromContract = [...fields].filter(field => !contract.fields.has(field));
  const missingFromSchema = [...contract.fields].filter(field => !fields.has(field));
  assert.deepEqual(missingFromContract, [], 'schema fields with no contract row');
  assert.deepEqual(missingFromSchema, [], 'contract rows with no schema field');
  assert.ok(fields.size >= 25, 'sanity: ' + fields.size);
  assert.deepEqual([...contract.roles].sort(), [...ROLES].sort());
});

test('AC-21 members of array-of-object rows and platform variants appear in the contract type column', () => {
  const schema = JSON.parse(read(SCHEMA_FILE));
  const { inner } = schemaFieldSet(schema);
  const contract = contractTable();
  assert.deepEqual([...inner.keys()].sort(), ['commands.<id>.platforms.linux', 'commands.<id>.platforms.windows', 'docs[]', 'manual_acceptance[]', 'verification.rules[]']);
  for (const [path, names] of inner) {
    const type = contract.types.get(path);
    assert.ok(type, path);
    for (const name of names) assert.match(type, new RegExp(`\\b${name}\\b`), `${path} lists ${name}`);
  }
});

test('AC-21 the guard really detects drift in both directions', () => {
  const schema = JSON.parse(read(SCHEMA_FILE));
  const extra = structuredClone(schema);
  extra.properties.concurrency.properties.max_extra = { type: 'integer' };
  const contract = contractTable();
  assert.ok([...schemaFieldSet(extra).fields].some(field => !contract.fields.has(field)));
  const reduced = structuredClone(schema);
  delete reduced.properties.concurrency.properties.max_implementers;
  assert.ok([...contract.fields].some(field => !schemaFieldSet(reduced).fields.has(field)));
});

// ---------------------------------------------------------------------------------------------------------
// AC-16 / AC-17 / AC-18 package and repository facts
// ---------------------------------------------------------------------------------------------------------

test('AC-16 / AC-18 package.json ships the defaults, runs the new tests and stays private without lifecycle scripts or dependencies', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.private, true);
  for (const field of ['dependencies', 'devDependencies', 'optionalDependencies', 'peerDependencies', 'bundleDependencies']) assert.equal(pkg[field], undefined, field);
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare', 'prepublish', 'prepublishOnly', 'prepack', 'postpack']) assert.equal(pkg.scripts[hook], undefined, hook);
  assert.ok(pkg.files.includes('tools/workflow/config-defaults.v1.json'));
  assert.ok(pkg.files.includes('tools/workflow/*.mjs') && pkg.files.includes('docs/workflow-config/'));
  const tests = packageTestFiles(REPO);
  for (const file of ['tests/config-json.test.mjs', 'tests/config-loader.test.mjs', 'tests/config-contract.test.mjs', 'tests/config-runtime.test.mjs',
    'tests/package.test.mjs', 'tests/plugin.test.mjs', 'tests/check-order.test.mjs', 'tests/audit-invariants.test.mjs']) assert.ok(tests.includes(file), file);
  assert.equal(pkg.scripts.check, 'npm run validate && npm run test:shards && node scripts/test-shards.mjs run-ordered');
  assert.equal(pkg.scripts['test:shards'], 'node scripts/test-shards.mjs check');
  assert.deepEqual(assignmentProblems(REPO), []);
  assert.ok(existsSync(join(REPO, 'tools/workflow/config-defaults.v1.json')));
});

test('AC-17 only the repository root opts Kordrun into central audit', () => {
  const config = JSON.parse(read('kordrun.config.json'));
  assert.equal(config.schema_version, 3);
  assert.equal(config.project.id, 'kordrun');
  assert.deepEqual(config.audit, { storage: 'central', summary: false });
  assert.equal(existsSync(join(REPO, 'docs/kordrun.config.json')), false);
  assert.ok(!readdirSync(join(REPO, 'plugin')).includes('kordrun.config.json'));
});

test('AC-17 / D-a the plugin artifact ships the loader, defaults, schema and version metadata but no configuration or task audits', t => {
  const dir = tempDir(t, 'kordrun-config-plugin-');
  const built = buildPlugin({ output: join(dir, 'artifact') });
  const names = Object.keys(verifyPlugin(built.destination).files);
  assert.ok(names.length > 5);
  for (const name of ['tools/workflow/config-loader.mjs', 'tools/workflow/config-schema.mjs', 'tools/workflow/config-json.mjs', 'tools/workflow/project-context.mjs',
    'tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json', 'package.json']) assert.ok(names.includes(name), name + ' is in the artifact');
  for (const name of names) {
    assert.doesNotMatch(name, /(?:^|\/)kordrun\.config\.json$/, name);
    assert.doesNotMatch(name, /(?:^|\/)docs\/tasks(?:\/|$)/, name);
  }
  const metadata = JSON.parse(readFileSync(join(built.destination, 'package.json'), 'utf8'));
  assert.deepEqual(metadata, { name: 'kordrun', version: JSON.parse(read('package.json')).version, private: true });
});
