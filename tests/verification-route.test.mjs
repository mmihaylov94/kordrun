// Verification route per content snapshot (plan revision 005, section 3; acceptance criteria 3 to 10): overlapping checks (coverage),
// evidence reuse and its invalidation (one input changed per case), reviewed reuse, reuse chains and forged routes.
//
// Part 1 calls the pure functions of tools/workflow/verification-route.mjs with synthetic manifests and the real loader's effective
// settings (fixed contexts; no clock, no Git). Part 2 drives `verify select --prior/--context` and `verify check` through the runtime CLI
// in one isolated configured project with a version 2 configuration (nothing configured is ever executed).
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { rmSync, unlinkSync, existsSync, writeFileSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig, PROJECT_CONFIG_FILE } from '../tools/workflow/config-loader.mjs';
import { validateDecisions, computeSelection } from '../tools/workflow/verification.mjs';
import {
  NEVER_NEUTRAL, ROUTE_ACTIONS, ROUTE_REASONS, DELTA_REASONS, isNeverNeutral, classifyDelta, coverageClosure, executionContext, computeRoute
} from '../tools/workflow/verification-route.mjs';
import { REPO, tempDir, put, minimal, json, fakeGit } from './config-fixtures.mjs';
import {
  HOST, SHELL, hex, manifestOf, withFiles, BASE_FILES, NEUTRAL_PATHS, PROCEDURES, routeConfig, routeProject, decisionsV2, review, selectV2, checkV2, recordEvidence,
  routeById, actionsOf, copyEvidence, evidenceHash, putFile, diagnosticCodes
} from './verification-v2-fixtures.mjs';

const suite = { after };
const ROOT = tempDir(suite, 'kordrun-route-');
put(ROOT, 'docs/PROCEDURE.md', 'procedure\n');
const SPEC = { neutralPaths: NEUTRAL_PATHS, procedures: PROCEDURES };
const base = manifestOf(BASE_FILES);
const change = (patch, from = base) => classifyDelta(from, manifestOf(withFiles(BASE_FILES, patch)), SPEC);
const entryOf = (delta, path) => delta.entries.find(item => item.path === path);

// ---------------------------------------------------------------------------------------------------------------
// Part 1: pure functions

test('the settled vocabularies are exported exactly (actions, reason codes, delta reasons) and frozen', () => {
  assert.deepEqual([...ROUTE_ACTIONS], ['run', 'covered', 'reused']);
  assert.deepEqual([...ROUTE_REASONS.run], ['no-prior', 'prior-not-passed', 'content-affecting', 'instruction-changed', 'mode-or-link-changed', 'reads-neutral-paths', 'argv-changed',
    'platform-changed', 'shell-changed', 'config-sources-changed', 'tools-changed', 'tools-unrecorded', 'coverage-blocked-extra-args']);
  assert.deepEqual([...ROUTE_REASONS.covered], ['covered-by-run', 'covered-by-reused']);
  assert.deepEqual([...ROUTE_REASONS.reused], ['unchanged-snapshot', 'neutral-delta', 'reviewed-reuse']);
  assert.deepEqual([...DELTA_REASONS], ['neutral-path', 'never-neutral', 'not-declared-neutral', 'extension-mismatch', 'mode-change', 'type-change', 'link-change']);
  for (const value of [ROUTE_ACTIONS, ROUTE_REASONS.run, ROUTE_REASONS.covered, ROUTE_REASONS.reused, DELTA_REASONS, NEVER_NEUTRAL]) assert.ok(Object.isFrozen(value));
});

test('AC6 isNeverNeutral: instruction files and tool folders at any depth, the config file at the root, procedures; case-insensitive', () => {
  const never = ['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', 'SKILL.md', 'docs/AGENTS.md', 'a/b/CLAUDE.md', 'claude.md', 'Docs/Claude.Md', 'plugin/skills/x/SKILL.md',
    '.claude/settings.json', 'a/.claude/x.md', '.claude-plugin/plugin.json', '.github/workflows/ci.yml', 'sub/.github/x', '.GitHub/x', 'kordrun.config.json', 'KORDRUN.CONFIG.JSON',
    '.gitattributes', '.gitignore', '.gitmodules', '.editorconfig', 'a/b/.gitignore', 'a/.EditorConfig'];
  for (const path of never) assert.equal(isNeverNeutral(path), true, path);
  const fine = ['README.md', 'docs/GUIDE.md', 'src/app.kt', 'docs/agents-notes.md', 'sub/kordrun.config.json', 'kordrun.config.json.bak', 'docs/claude.md.txt', 'github/x.md', 'docs/.github-notes.md'];
  for (const path of fine) assert.equal(isNeverNeutral(path), false, path);
  assert.equal(isNeverNeutral('docs/PROCEDURE.md'), false, 'a procedure is never neutral only when it is listed');
  assert.equal(isNeverNeutral('docs/PROCEDURE.md', { procedures: ['docs/PROCEDURE.md'] }), true);
  assert.equal(isNeverNeutral('docs/procedure.MD', { procedures: ['docs/PROCEDURE.md'] }), true);
  assert.equal(isNeverNeutral('docs/other.md', { procedures: ['docs/PROCEDURE.md'] }), false);
});

test('AC6 classifyDelta: an unchanged snapshot has no entries and is neutral-only', () => {
  const same = classifyDelta(base, manifestOf(BASE_FILES), SPEC);
  assert.equal(same.unchanged, true);
  assert.deepEqual(same.entries, []);
  assert.deepEqual([same.neutral, same.affecting, same.neutral_only], [[], [], true]);
  assert.equal(same.before_fingerprint, base.fingerprint);
  assert.equal(same.after_fingerprint, base.fingerprint);
});

test('AC5/AC6 classifyDelta: added, removed and content changes under a declared neutral path are neutral', () => {
  const delta = change({ 'docs/GUIDE.md': '# Guide v2\n', 'docs/new.md': 'new\n', 'docs/notes/a.md': null, 'NOTES.txt': 'changed notes\n', 'assets/logo.bin': 'new logo\n', 'assets/extra/icon.bin': 'icon\n' });
  assert.equal(delta.unchanged, false);
  assert.equal(delta.neutral_only, true);
  assert.deepEqual(delta.affecting, []);
  assert.deepEqual(delta.neutral, ['NOTES.txt', 'assets/extra/icon.bin', 'assets/logo.bin', 'docs/GUIDE.md', 'docs/new.md', 'docs/notes/a.md']);
  assert.deepEqual(delta.entries.map(item => [item.path, item.change, item.neutral, item.reason_code]), [
    ['NOTES.txt', 'content', true, 'neutral-path'], ['assets/extra/icon.bin', 'added', true, 'neutral-path'], ['assets/logo.bin', 'content', true, 'neutral-path'],
    ['docs/GUIDE.md', 'content', true, 'neutral-path'], ['docs/new.md', 'added', true, 'neutral-path'], ['docs/notes/a.md', 'removed', true, 'neutral-path']]);
  assert.notEqual(delta.before_fingerprint, delta.after_fingerprint);
});

test('AC6 classifyDelta: undeclared paths and extension mismatches are affecting', () => {
  const delta = change({ 'src/app.kt': 'changed\n', 'README.md': 'changed\n', 'docs/notes/b.txt': 'changed\n', 'docs/data.json': 'x\n', 'src/added.kt': 'added\n' });
  assert.equal(delta.neutral_only, false);
  assert.deepEqual(delta.neutral, []);
  assert.equal(entryOf(delta, 'src/app.kt').reason_code, 'not-declared-neutral');
  assert.equal(entryOf(delta, 'README.md').reason_code, 'not-declared-neutral');
  assert.equal(entryOf(delta, 'src/added.kt').reason_code, 'not-declared-neutral');
  assert.equal(entryOf(delta, 'docs/notes/b.txt').reason_code, 'extension-mismatch', 'inside a neutral directory but the extension is not listed');
  assert.equal(entryOf(delta, 'docs/data.json').reason_code, 'extension-mismatch');
  assert.ok(delta.entries.every(item => item.neutral === false));
  // The extension is compared case-insensitively.
  const upper = change({ 'docs/NEW.MD': 'x\n', 'docs/Other.Md': 'x\n' });
  assert.equal(upper.neutral_only, true);
  assert.deepEqual(upper.neutral, ['docs/NEW.MD', 'docs/Other.Md']);
});

test('AC6 classifyDelta: a never-neutral file inside a neutral directory stays affecting (instruction files, procedures, tool folders, config)', () => {
  for (const path of ['docs/AGENTS.md', 'CLAUDE.md', '.github/workflows/ci.yml', 'kordrun.config.json', 'docs/PROCEDURE.md']) {
    const delta = change({ [path]: 'changed\n' });
    assert.equal(delta.neutral_only, false, path);
    assert.equal(entryOf(delta, path).reason_code, 'never-neutral', path);
    assert.equal(entryOf(delta, path).neutral, false, path);
  }
  for (const [path, how] of [['docs/CLAUDE.md', 'added'], ['docs/.claude/x.md', 'added'], ['docs/AGENTS.md', 'removed']]) {
    const delta = how === 'added' ? change({ [path]: 'new\n' }) : change({ [path]: null });
    assert.equal(entryOf(delta, path).change, how);
    assert.equal(entryOf(delta, path).reason_code, 'never-neutral', path);
  }
  // Without the procedure declared, the same file is just a document inside the neutral directory.
  const open = classifyDelta(base, manifestOf(withFiles(BASE_FILES, { 'docs/PROCEDURE.md': 'changed\n' })), { neutralPaths: NEUTRAL_PATHS, procedures: [] });
  assert.equal(open.neutral_only, true);
});

test('AC6 classifyDelta: a mode, type or link-target change is never neutral', () => {
  const asLink = target => ({ link: target });
  const executable = change({ 'docs/GUIDE.md': { content: '# Guide\n', mode: 0o111 } });
  assert.equal(entryOf(executable, 'docs/GUIDE.md').change, 'mode');
  assert.equal(entryOf(executable, 'docs/GUIDE.md').reason_code, 'mode-change');
  assert.equal(entryOf(executable, 'docs/GUIDE.md').neutral, false);
  assert.equal(executable.neutral_only, false);
  const modeAndContent = change({ 'NOTES.txt': { content: 'other\n', mode: 0o111 } });
  assert.equal(entryOf(modeAndContent, 'NOTES.txt').change, 'mode', 'the mode decides even when the content changed too');
  const type = change({ 'docs/GUIDE.md': asLink('README.md') });
  assert.equal(entryOf(type, 'docs/GUIDE.md').change, 'type');
  assert.equal(entryOf(type, 'docs/GUIDE.md').reason_code, 'type-change');
  const linked = manifestOf(withFiles(BASE_FILES, { 'docs/link': asLink('a.md') }));
  const retargeted = classifyDelta(linked, manifestOf(withFiles(BASE_FILES, { 'docs/link': asLink('b.md') })), SPEC);
  assert.equal(entryOf(retargeted, 'docs/link').change, 'link-target');
  assert.equal(entryOf(retargeted, 'docs/link').reason_code, 'link-change');
  assert.equal(retargeted.neutral_only, false);
  const back = classifyDelta(manifestOf(withFiles(BASE_FILES, { 'docs/GUIDE.md': asLink('README.md') })), base, SPEC);
  assert.equal(entryOf(back, 'docs/GUIDE.md').reason_code, 'type-change', 'link to file is a type change as well');
});

test('AC6 classifyDelta: a mixed change lists neutral and affecting paths separately and is not neutral-only', () => {
  const delta = change({ 'docs/GUIDE.md': '# v2\n', 'src/app.kt': 'changed\n' });
  assert.deepEqual(delta.neutral, ['docs/GUIDE.md']);
  assert.deepEqual(delta.affecting, ['src/app.kt']);
  assert.equal(delta.neutral_only, false);
});

test('AC6 classifyDelta is pure: frozen inputs are accepted and the result is stable', () => {
  const frozenBase = structuredClone(base), frozenAfter = manifestOf(withFiles(BASE_FILES, { 'docs/GUIDE.md': 'x\n' }));
  const deepFreeze = value => { if (value && typeof value === 'object') { Object.freeze(value); Object.values(value).forEach(deepFreeze); } return value; };
  deepFreeze(frozenBase); deepFreeze(frozenAfter);
  const spec = deepFreeze(structuredClone(SPEC));
  assert.deepEqual(classifyDelta(frozenBase, frozenAfter, spec), classifyDelta(frozenBase, frozenAfter, spec));
});

test('AC4 coverageClosure is transitive and never contains the command itself; bad references are reported', () => {
  const closure = commands => coverageClosure(Object.fromEntries(Object.entries(commands).map(([id, covers]) => [id, { covers }])));
  const chain = closure({ a: ['b'], b: ['c'], c: [], d: ['b', 'c'] });
  assert.deepEqual([...chain.closure.get('a')].sort(), ['b', 'c']);
  assert.deepEqual([...chain.closure.get('b')], ['c']);
  assert.deepEqual([...chain.closure.get('c')], []);
  assert.deepEqual([...chain.closure.get('d')].sort(), ['b', 'c']);
  assert.deepEqual(chain.diagnostics, []);
  assert.ok(closure({ a: ['a'] }).diagnostics.some(item => item.code === 'covers.self'));
  assert.ok(closure({ a: ['ghost'] }).diagnostics.some(item => item.code === 'covers.unknown-command'));
  const cycle = closure({ a: ['b'], b: ['a'] });
  assert.ok(cycle.diagnostics.some(item => item.code === 'covers.cycle'));
  for (const id of ['a', 'b']) assert.equal(cycle.closure.get(id).has(id), false);
  assert.deepEqual([...closure({ a: [] }).closure.keys()], ['a']);
});

test('AC5 executionContext records platform, shell, config hashes and runner-reported tools (or null)', () => {
  const reference = { record_sequence: 1, resolution_path: 'config/001-resolution.json', resolution_sha256: hex('9'), project_sha256: hex('1'), shared_label: 'shared:x', shared_sha256: hex('2'), platform: 'windows' };
  assert.deepEqual(executionContext({ reference, shell: 'powershell', tools: { gradle: '8.5', node: '22.1.0' } }),
    { platform: 'windows', shell: 'powershell', project_sha256: hex('1'), shared_sha256: hex('2'), tools: { gradle: '8.5', node: '22.1.0' }, tools_source: 'runner-reported' });
  assert.deepEqual(executionContext({ reference, shell: 'posix', tools: null }),
    { platform: 'windows', shell: 'posix', project_sha256: hex('1'), shared_sha256: hex('2'), tools: null, tools_source: null });
  assert.deepEqual(executionContext({ reference, shell: 'posix' }).tools, null);
  assert.deepEqual(Object.keys(executionContext({ reference, shell: 'posix', tools: { b: '1', a: '2' } }).tools), ['a', 'b'], 'canonical key order');
});

// ---- computeRoute ----------------------------------------------------------------------------------------------------

function effectiveFor(mutate = () => {}) {
  const source = routeConfig();
  const config = { ...minimal(), schema_version: 2, commands: structuredClone(source.commands), verification: structuredClone(source.verification),
    manual_acceptance: structuredClone(source.manual_acceptance), device_acceptance: structuredClone(source.device_acceptance) };
  mutate(config);
  writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), json(config));
  const result = loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit({ ignored: ['.dayflow', '.workflow/scratch'] }) });
  assert.equal(result.ok, true, result.diagnostics.map(item => item.message).join('\n'));
  return result.config;
}
function selectionFor(effective, applying, patch = {}) {
  const { diagnostics, decisions } = validateDecisions(decisionsV2(applying, { docs: [], ...patch }), effective);
  assert.deepEqual(diagnostics, [], JSON.stringify(diagnostics));
  const computed = computeSelection(decisions, effective);
  assert.deepEqual(computed.diagnostics, []);
  return { selection: computed.selection, decisions };
}
const context = (over = {}) => executionContext({
  reference: { platform: over.platform ?? 'linux', project_sha256: over.project ?? hex('1'), shared_sha256: over.shared ?? hex('2') },
  shell: over.shell ?? 'posix', tools: over.tools === undefined ? { node: '22.1.0', gradle: '8.5' } : over.tools
});
function priorOf({ selection, decisions }, { manifest = base, ctx = context(), outcome = 'passed', path = 'evidence/001-verification.json', version = 2, only, edit } = {}) {
  const ids = only ?? selection.commands.map(item => item.command_id);
  const entries = new Map(ids.map(id => {
    const selected = selection.commands.find(item => item.command_id === id);
    const entry = { action: 'run', ran_in: path, ran_in_sha256: hex('e'), ran_in_manifest_path: 'evidence/001-content.json', ran_in_manifest: manifest, ran_in_context: ctx,
      result: { command_id: id, sequence: 1, exit_status: outcome === 'passed' ? 0 : 1, outcome, summary: outcome, counts: null },
      argv_sha256: selected.argv_sha256, cwd: selected.cwd, extra_args: decisions.extra_args[id] ?? [] };
    if (edit) edit(entry, id);
    return [id, entry];
  }));
  return { path, sha256: hex('e'), version, context: ctx, entries };
}
function routeFor(effective, applying, { patch, prior = null, manifest = base, ctx = context() } = {}) {
  const chosen = selectionFor(effective, applying, patch);
  const result = computeRoute({ selection: chosen.selection, decisions: chosen.decisions, effective, context: ctx, current: { manifest }, prior: typeof prior === 'function' ? prior(chosen) : prior });
  return { ...result, chosen, byId: Object.fromEntries(result.route.map(item => [item.command_id, item])) };
}
const manifestAfter = patch => manifestOf(withFiles(BASE_FILES, patch));
const effective = effectiveFor();

test('AC3 coverage: K runs once, C is covered with covered_by and covering_action; Kordrun adds no command', () => {
  const { byId, route, diagnostics } = routeFor(effective, ['code']);
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(route.map(item => [item.command_id, item.action]), [['build', 'run'], ['unit', 'covered'], ['lint-check', 'covered'], ['assemble', 'run']]);
  assert.deepEqual(byId.build.reason_codes, ['no-prior']);
  for (const id of ['unit', 'lint-check']) {
    assert.equal(byId[id].covered_by, 'build', id);
    assert.equal(byId[id].covering_action, 'run', id);
    assert.deepEqual(byId[id].reason_codes, ['covered-by-run'], id);
    assert.equal(byId[id].reuse, null);
    assert.deepEqual(byId[id].satisfies_rules, ['code']);
  }
  assert.equal(byId.assemble.covered_by, null, '`build` covers unit and lint-check, not assemble');
  assert.deepEqual(Object.keys(byId.build).sort(), ['action', 'command_id', 'covered_by', 'covering_action', 'reason_codes', 'reuse', 'satisfies_rules']);
  // Only the selected commands appear: with no `build` selected nothing is added and both commands run.
  const checks = routeFor(effective, ['checks']);
  assert.deepEqual(checks.route.map(item => [item.command_id, item.action]), [['unit', 'run'], ['lint-check', 'run']]);
});

test('AC4 without covers nothing is collapsed, whatever the command names or descriptions say', () => {
  const { route } = routeFor(effective, ['all']);
  assert.deepEqual(route.map(item => [item.command_id, item.action]), [['build-all', 'run'], ['unit', 'run']]);
  const none = effectiveFor(config => { for (const command of Object.values(config.commands)) delete command.covers; });
  assert.deepEqual(routeFor(none, ['code']).route.map(item => item.action), ['run', 'run', 'run', 'run']);
});

test('AC4 extra arguments on the covered command or on the covering command block coverage', () => {
  const onCovered = routeFor(effective, ['code'], { patch: { extra_args: { unit: ['--test-name-pattern', 'x'] } } });
  assert.equal(onCovered.byId.unit.action, 'run', 'extra arguments on C');
  assert.deepEqual(onCovered.byId.unit.reason_codes, ['no-prior', 'coverage-blocked-extra-args']);
  assert.equal(onCovered.byId['lint-check'].action, 'covered', 'other covered commands are unaffected');
  const permissive = effectiveFor(config => { config.commands.build.extra_args = true; });
  const onCovering = routeFor(permissive, ['code'], { patch: { extra_args: { build: ['--info'] } } });
  assert.equal(onCovering.byId.build.action, 'run');
  assert.equal(onCovering.byId.unit.action, 'run', 'extra arguments on K');
  assert.equal(onCovering.byId['lint-check'].action, 'run');
  assert.ok(onCovering.byId.unit.reason_codes.includes('coverage-blocked-extra-args'));
  assert.ok(!onCovering.byId.build.reason_codes.includes('coverage-blocked-extra-args'), 'informational on the blocked command only');
});

test('AC4 coverage works across exclusive groups and is transitive; K is the first selected command that is not itself covered', () => {
  const groups = effectiveFor(config => { config.commands.build.exclusive_group = 'g1'; config.commands.unit.exclusive_group = 'g2'; delete config.commands['lint-check'].exclusive_group; });
  const crossed = routeFor(groups, ['code']);
  assert.deepEqual(crossed.route.map(item => item.action), ['run', 'covered', 'covered', 'run']);
  const chained = effectiveFor(config => {
    config.commands.build.covers = ['unit']; config.commands.unit.covers = ['lint-check']; delete config.commands.unit.extra_args;
  });
  const { byId } = routeFor(chained, ['code']);
  assert.equal(byId.unit.covered_by, 'build');
  assert.equal(byId['lint-check'].covered_by, 'build', 'transitive: covered by the first selected command that is not itself covered, not by unit');
  assert.equal(byId['lint-check'].covering_action, 'run');
  // Selection order decides K when two selected commands cover the same one: the first one that is not itself covered wins.
  const both = effectiveFor(config => { config.commands['build-all'].covers = ['lint-check']; });
  const picked = routeFor(both, ['code', 'all']);
  assert.deepEqual(picked.route.map(item => item.command_id), ['build', 'unit', 'lint-check', 'assemble', 'build-all'], 'selection follows the rule order');
  assert.equal(picked.byId['lint-check'].covered_by, 'build');
  const flipped = effectiveFor(config => { config.commands['build-all'].covers = ['lint-check']; config.verification.rules.unshift(config.verification.rules.splice(2, 1)[0]); });
  const other = routeFor(flipped, ['code', 'all']);
  assert.deepEqual(other.route.map(item => item.command_id), ['build-all', 'unit', 'build', 'lint-check', 'assemble']);
  assert.equal(other.byId['lint-check'].covered_by, 'build-all', 'the first in selection order');
});

test('AC4/AC5 a covered command whose K was reused gets covered-by-reused', () => {
  const next = manifestAfter({ 'docs/GUIDE.md': '# Guide v2\n' });
  const { byId, route } = routeFor(effective, ['code'], { manifest: next, prior: chosen => priorOf(chosen) });
  assert.deepEqual(route.map(item => item.action), ['reused', 'covered', 'covered', 'reused']);
  for (const id of ['unit', 'lint-check']) {
    assert.equal(byId[id].covered_by, 'build');
    assert.equal(byId[id].covering_action, 'reused');
    assert.deepEqual(byId[id].reason_codes, ['covered-by-reused']);
  }
});

test('AC5 automatic reuse requires every condition: neutral-only change, equal context with recorded tools, passed prior; reused_results carry the prior result', () => {
  const unchanged = routeFor(effective, ['code'], { prior: chosen => priorOf(chosen) });
  assert.deepEqual(unchanged.route.map(item => item.action), ['reused', 'covered', 'covered', 'reused']);
  assert.deepEqual(unchanged.byId.build.reason_codes, ['unchanged-snapshot']);
  assert.deepEqual(unchanged.byId.build.reuse, { basis: 'automatic', ran_in: 'evidence/001-verification.json', ran_in_sha256: hex('e'), ran_in_manifest_path: 'evidence/001-content.json',
    delta: { neutral: [], affecting: [] }, reviewer: null, rationale: null });
  const neutral = routeFor(effective, ['code'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n', 'NOTES.txt': 'n2\n' }), prior: chosen => priorOf(chosen) });
  assert.deepEqual(neutral.byId.assemble.reason_codes, ['neutral-delta']);
  assert.deepEqual(neutral.byId.assemble.reuse.delta, { neutral: ['NOTES.txt', 'docs/GUIDE.md'], affecting: [] });
  assert.deepEqual(neutral.reused_results.map(item => [item.command_id, item.ran_in, item.result.outcome]),
    [['build', 'evidence/001-verification.json', 'passed'], ['assemble', 'evidence/001-verification.json', 'passed']]);
  assert.deepEqual(neutral.diagnostics, []);
});

/** One input changed per case: [code, expected primary reason, options]. */
const INVALIDATIONS = [
  ['no-prior', 'no-prior', { prior: null }],
  ['no-prior (the prior has no entry for the command)', 'no-prior', { prior: chosen => priorOf(chosen, { only: ['lint-check'] }) }],
  ['prior-not-passed', 'prior-not-passed', { prior: chosen => priorOf(chosen, { outcome: 'failed' }) }],
  ['content-affecting', 'content-affecting', { manifest: manifestAfter({ 'src/app.kt': 'changed\n' }) }],
  ['content-affecting (an undeclared document)', 'content-affecting', { manifest: manifestAfter({ 'README.md': 'changed\n' }) }],
  ['content-affecting (extension mismatch)', 'content-affecting', { manifest: manifestAfter({ 'docs/notes/b.txt': 'changed\n' }) }],
  ['content-affecting (an added source file)', 'content-affecting', { manifest: manifestAfter({ 'src/added.kt': 'new\n' }) }],
  ['instruction-changed (CLAUDE.md)', 'instruction-changed', { manifest: manifestAfter({ 'CLAUDE.md': 'changed\n' }) }],
  ['instruction-changed (a never-neutral file inside a neutral directory)', 'instruction-changed', { manifest: manifestAfter({ 'docs/AGENTS.md': 'changed\n' }) }],
  ['instruction-changed (a manual acceptance procedure)', 'instruction-changed', { manifest: manifestAfter({ 'docs/PROCEDURE.md': 'changed\n' }) }],
  ['instruction-changed (a tool folder)', 'instruction-changed', { manifest: manifestAfter({ '.github/workflows/ci.yml': 'changed\n' }) }],
  ['mode-or-link-changed (a mode change on a neutral file)', 'mode-or-link-changed', { manifest: manifestAfter({ 'docs/GUIDE.md': { content: '# Guide\n', mode: 0o111 } }) }],
  ['mode-or-link-changed (a type change)', 'mode-or-link-changed', { manifest: manifestAfter({ 'docs/GUIDE.md': { link: 'README.md' } }) }],
  ['mode-or-link-changed (a link target change)', 'mode-or-link-changed', { manifest: manifestAfter({ 'docs/link': { link: 'b.md' } }), prior: chosen => priorOf(chosen, { manifest: manifestOf(withFiles(BASE_FILES, { 'docs/link': { link: 'a.md' } })) }) }],
  ['platform-changed', 'platform-changed', { prior: chosen => priorOf(chosen, { ctx: context({ platform: 'windows' }) }) }],
  ['shell-changed', 'shell-changed', { prior: chosen => priorOf(chosen, { ctx: context({ shell: 'powershell' }) }) }],
  ['config-sources-changed (project file)', 'config-sources-changed', { prior: chosen => priorOf(chosen, { ctx: context({ project: hex('3') }) }) }],
  ['config-sources-changed (shared defaults)', 'config-sources-changed', { prior: chosen => priorOf(chosen, { ctx: context({ shared: hex('4') }) }) }],
  ['tools-changed', 'tools-changed', { prior: chosen => priorOf(chosen, { ctx: context({ tools: { node: '22.1.0', gradle: '8.6' } }) }) }],
  ['tools-changed (a tool added)', 'tools-changed', { prior: chosen => priorOf(chosen, { ctx: context({ tools: { node: '22.1.0' } }) }) }],
  ['tools-unrecorded (the prior side)', 'tools-unrecorded', { prior: chosen => priorOf(chosen, { ctx: context({ tools: null }) }) }],
  ['tools-unrecorded (the current side)', 'tools-unrecorded', { ctx: context({ tools: null }) }],
  ['tools-unrecorded (both sides)', 'tools-unrecorded', { ctx: context({ tools: null }), prior: chosen => priorOf(chosen, { ctx: context({ tools: null }) }) }],
  ['argv-changed (extra arguments)', 'argv-changed', { applying: ['checks'], patch: { extra_args: { unit: ['--only', 'x'] } },
    prior: chosen => priorOf({ ...chosen, decisions: { ...chosen.decisions, extra_args: {} } }, { edit: (entry, id) => { if (id === 'unit') entry.argv_sha256 = hex('7'); } }), id: 'unit' }],
  ['argv-changed (cwd)', 'argv-changed', { applying: ['checks'], prior: chosen => priorOf(chosen, { edit: entry => { entry.cwd = 'other'; } }), id: 'unit' }]
];
for (const [name, primary, options] of INVALIDATIONS) {
  test(`AC6 invalidation, one input changed: ${name} gives run with ${primary} as the primary code`, () => {
    const applying = options.applying ?? ['code'];
    const { byId, route } = routeFor(effective, applying, { patch: options.patch, manifest: options.manifest ?? base, ctx: options.ctx ?? context(),
      prior: options.prior === undefined ? chosen => priorOf(chosen) : options.prior });
    const id = options.id ?? 'build';
    assert.equal(byId[id].action, 'run', JSON.stringify(route));
    assert.equal(byId[id].reason_codes[0], primary);
    assert.equal(byId[id].reuse, null);
    // Exactly one input changed, so exactly one failure code is reported (never two).
    assert.deepEqual(byId[id].reason_codes.filter(code => code !== 'coverage-blocked-extra-args'), [primary]);
    if (applying[0] === 'code') {
      // Coverage does not rescue a command whose K runs: C is covered by a run, not reused.
      assert.equal(byId.unit.action, 'covered');
      assert.equal(byId.unit.covering_action, 'run');
    }
  });
}

test('AC6 the primary reason is the first failure in the documented order when several inputs changed', () => {
  const both = routeFor(effective, ['code'], { manifest: manifestAfter({ 'src/app.kt': 'x\n', 'CLAUDE.md': 'x\n' }), prior: chosen => priorOf(chosen, { ctx: context({ tools: null }) }) });
  assert.deepEqual(both.byId.build.reason_codes, ['tools-unrecorded', 'instruction-changed', 'content-affecting']);
  const modeAndSource = routeFor(effective, ['code'], { manifest: manifestAfter({ 'src/app.kt': 'x\n', 'docs/GUIDE.md': { content: '# Guide\n', mode: 0o111 } }), prior: chosen => priorOf(chosen) });
  assert.deepEqual(modeAndSource.byId.build.reason_codes, ['mode-or-link-changed', 'content-affecting']);
});

test('AC7 a command with reads_neutral_paths is rerun after a neutral file is deleted, added or changed; the others are reused', () => {
  for (const [what, patch] of [['deleted', { 'docs/notes/a.md': null }], ['changed', { 'docs/GUIDE.md': 'v2\n' }], ['added', { 'docs/new.md': 'new\n' }]]) {
    const { byId } = routeFor(effective, ['code', 'documents'], { manifest: manifestAfter(patch), prior: chosen => priorOf(chosen) });
    assert.equal(byId.validate.action, 'run', what);
    assert.deepEqual(byId.validate.reason_codes, ['reads-neutral-paths'], what);
    assert.equal(byId.build.action, 'reused', what);
    assert.equal(byId.assemble.action, 'reused', what);
    assert.deepEqual(byId.build.reason_codes, ['neutral-delta'], what);
  }
  const unchanged = routeFor(effective, ['code', 'documents'], { prior: chosen => priorOf(chosen) });
  assert.equal(unchanged.byId.validate.action, 'reused', 'an unchanged snapshot reuses even a command that reads neutral files');
  assert.deepEqual(unchanged.byId.validate.reason_codes, ['unchanged-snapshot']);
  // Without the flag the same deletion is reused.
  const plain = effectiveFor(config => { delete config.commands.validate.reads_neutral_paths; });
  assert.equal(routeFor(plain, ['code', 'documents'], { manifest: manifestAfter({ 'docs/notes/a.md': null }), prior: chosen => priorOf(chosen) }).byId.validate.action, 'reused');
  // reads-neutral-paths is reported next to a content change, never instead of it.
  const mixed = routeFor(effective, ['documents'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n', 'src/app.kt': 'x\n' }), prior: chosen => priorOf(chosen) });
  assert.deepEqual(mixed.byId.validate.reason_codes, ['content-affecting', 'reads-neutral-paths']);
});

// Repair round 1, review nit: the loader keeps its own copy of the never-neutral lists (it cannot import the route module); the two must agree.
test('the never-neutral lists of config-loader.mjs and verification-route.mjs agree (declared lists and behavior on a path corpus)', () => {
  const loaderSource = readFileSync(join(REPO, 'tools/workflow/config-loader.mjs'), 'utf8');
  const quoted = text => [...text.matchAll(/'([^']+)'/g)].map(match => match[1]);
  const names = quoted(/const NEVER_NEUTRAL_NAMES = new Set\(\[([^\]]*)\]\)/.exec(loaderSource)?.[1] ?? '');
  const folders = quoted(/const NEVER_NEUTRAL_FOLDERS = new Set\(\[([^\]]*)\]\)/.exec(loaderSource)?.[1] ?? '');
  const root = quoted(/const NEVER_NEUTRAL_ROOT = ('[^']+')/.exec(loaderSource)?.[1] ?? '');
  assert.ok(names.length > 0 && folders.length > 0 && root.length === 1, 'the loader declares names, folders and a root: ' + JSON.stringify({ names, folders, root }));
  const ofKind = match => NEVER_NEUTRAL.filter(rule => rule.match === match).map(rule => rule.path.toLowerCase()).sort();
  assert.deepEqual(names.map(item => item.toLowerCase()).sort(), ofKind('name'), 'file names');
  assert.deepEqual(folders.map(item => item.toLowerCase()).sort(), ofKind('folder'), 'tool folders');
  assert.deepEqual(root.map(item => item.toLowerCase()), ofKind('root'), 'root file');
  assert.equal(NEVER_NEUTRAL.length, names.length + folders.length + root.length, 'no rule exists on one side only');

  // Behavior: for every corpus path the loader refuses a neutral entry exactly when isNeverNeutral says the path is never neutral.
  const corpus = ['AGENTS.md', 'docs/CLAUDE.md', 'CLAUDE.local.md', 'plugin/skills/x/SKILL.md', 'claude.md', 'Docs/Claude.Md', '.claude/settings.json', 'a/.claude/x.md',
    '.claude-plugin/plugin.json', '.github/workflows/ci.yml', 'sub/.github/x', '.GitHub/x', 'kordrun.config.json', 'KORDRUN.CONFIG.JSON', '.gitattributes', '.gitignore',
    '.gitmodules', '.editorconfig', 'a/b/.gitignore', 'a/.EditorConfig',
    'README.md', 'docs/GUIDE.md', 'src/app.kt', 'docs/agents-notes.md', 'sub/kordrun.config.json', 'kordrun.config.json.bak', 'docs/claude.md.txt', 'github/x.md', 'docs/.github-notes.md'];
  const refused = path => {
    const source = routeConfig();
    const config = { ...minimal(), schema_version: 2, commands: structuredClone(source.commands), verification: { ...structuredClone(source.verification), neutral_paths: [{ path, kind: 'file' }] },
      manual_acceptance: structuredClone(source.manual_acceptance), device_acceptance: structuredClone(source.device_acceptance) };
    writeFileSync(join(ROOT, PROJECT_CONFIG_FILE), json(config));
    const result = loadConfig({ repositoryRoot: ROOT, platform: 'linux', git: fakeGit({ ignored: ['.dayflow', '.workflow/scratch'] }) });
    return result.ok === false && result.diagnostics.some(item => item.code === 'neutral.never-neutral');
  };
  for (const path of corpus) assert.equal(refused(path), isNeverNeutral(path), path);
  // Manual acceptance procedures are never neutral on both sides.
  assert.equal(isNeverNeutral('docs/PROCEDURE.md', { procedures: PROCEDURES }), true);
  assert.equal(refused('docs/PROCEDURE.md'), true);
});

// Repair round 1, review M1: a covering command is reused only when nothing it covers reads neutral paths.
const coveringCheck = (mutate = () => {}) => effectiveFor(config => {
  config.commands.check = { description: 'Runs the validation itself', argv: ['node', 'check.mjs'], covers: ['validate'] };
  config.verification.rules.find(rule => rule.id === 'documents').commands = ['check', 'validate'];
  mutate(config);
});

test('M1 a command that covers a reads_neutral_paths command is itself rerun after a neutral change; the covered command is covered-by-run', () => {
  const direct = coveringCheck();
  const docsOnly = routeFor(direct, ['documents'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['check'] }) });
  assert.deepEqual(docsOnly.route.map(item => [item.command_id, item.action]), [['check', 'run'], ['validate', 'covered']]);
  assert.deepEqual(docsOnly.byId.check.reason_codes, ['reads-neutral-paths'], 'the covering command runs because what it covers reads neutral files');
  assert.deepEqual(docsOnly.byId.validate.reason_codes, ['covered-by-run']);
  assert.equal(docsOnly.byId.validate.covered_by, 'check');
  assert.equal(docsOnly.byId.validate.covering_action, 'run');
  assert.equal(docsOnly.byId.check.reuse, null);
  assert.deepEqual(docsOnly.reused_results, []);
  // Every kind of neutral change (deleted, added, changed) has the same effect.
  for (const patch of [{ 'docs/notes/a.md': null }, { 'docs/new.md': 'new\n' }, { 'NOTES.txt': 'changed notes\n' }]) {
    const result = routeFor(direct, ['documents'], { manifest: manifestAfter(patch), prior: chosen => priorOf(chosen, { only: ['check'] }) });
    assert.deepEqual(result.byId.check.reason_codes, ['reads-neutral-paths'], JSON.stringify(patch));
    assert.deepEqual(result.byId.validate.reason_codes, ['covered-by-run'], JSON.stringify(patch));
  }
  // An unchanged snapshot (an empty change list) is still reused, and the covered command is covered-by-reused.
  const unchanged = routeFor(direct, ['documents'], { prior: chosen => priorOf(chosen, { only: ['check'] }) });
  assert.deepEqual(unchanged.byId.check.reason_codes, ['unchanged-snapshot']);
  assert.deepEqual(unchanged.byId.validate.reason_codes, ['covered-by-reused']);
  // Reviewed reuse is allowed for reads-neutral-paths (AC8), so a recorded reviewer can still accept the covering command.
  const reviewed = routeFor(direct, ['documents'], { patch: { reuse_reviews: [review('check')] }, manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['check'] }) });
  assert.deepEqual(reviewed.byId.check.reason_codes, ['reviewed-reuse']);
  assert.deepEqual(reviewed.byId.validate.reason_codes, ['covered-by-reused']);
});

test('M1 the flag counts through the whole coverage closure, and a covering command that covers nothing flagged is reused', () => {
  const transitive = coveringCheck(config => {
    config.commands.outer = { description: 'Covers the check', argv: ['node', 'outer.mjs'], covers: ['check'] };
    config.verification.rules.find(rule => rule.id === 'documents').commands = ['outer', 'check', 'validate'];
  });
  const result = routeFor(transitive, ['documents'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['outer'] }) });
  assert.deepEqual(result.route.map(item => [item.command_id, item.action]), [['outer', 'run'], ['check', 'covered'], ['validate', 'covered']]);
  assert.deepEqual(result.byId.outer.reason_codes, ['reads-neutral-paths'], 'validate is covered by check, which outer covers');
  // The flag on a command that is not selected does not matter: a covering command over unflagged commands is reused.
  const covered = routeFor(effective, ['code'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['build', 'assemble'] }) });
  assert.deepEqual(covered.byId.build.reason_codes, ['neutral-delta'], 'build covers unit and lint-check, neither reads neutral paths');
  assert.deepEqual(covered.byId.unit.reason_codes, ['covered-by-reused']);
});

test('M1 without the flag on the covered command the covering command is reused and the covered command is covered-by-reused', () => {
  const plain = coveringCheck(config => { delete config.commands.validate.reads_neutral_paths; });
  const result = routeFor(plain, ['documents'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['check'] }) });
  assert.deepEqual(result.route.map(item => [item.command_id, item.action]), [['check', 'reused'], ['validate', 'covered']]);
  assert.deepEqual(result.byId.check.reason_codes, ['neutral-delta']);
  assert.deepEqual(result.byId.validate.reason_codes, ['covered-by-reused']);
  assert.equal(result.byId.validate.covering_action, 'reused');
  assert.deepEqual(result.reused_results.map(item => item.command_id), ['check']);
  // The flag on the covering command itself is the existing rule (AC7).
  const own = coveringCheck(config => { delete config.commands.validate.reads_neutral_paths; config.commands.check.reads_neutral_paths = true; });
  const ownResult = routeFor(own, ['documents'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: chosen => priorOf(chosen, { only: ['check'] }) });
  assert.deepEqual(ownResult.byId.check.reason_codes, ['reads-neutral-paths']);
});

test('AC8 reviewed reuse is accepted only for tools-unrecorded, content-affecting and reads-neutral-paths', () => {
  const reviews = ids => ({ reuse_reviews: ids.map(id => review(id)) });
  const accepted = [
    ['tools-unrecorded', { ctx: context({ tools: null }), manifest: base }],
    ['tools-unrecorded (neutral delta)', { ctx: context({ tools: null }), manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }) }],
    ['content-affecting', { manifest: manifestAfter({ 'src/app.kt': 'changed\n' }) }],
    ['tools-unrecorded and content-affecting together', { ctx: context({ tools: null }), manifest: manifestAfter({ 'src/app.kt': 'changed\n' }) }]
  ];
  for (const [name, options] of accepted) {
    const { byId, route, diagnostics } = routeFor(effective, ['code'], { patch: reviews(['build', 'assemble']), prior: chosen => priorOf(chosen), ...options });
    assert.deepEqual(diagnostics, [], name);
    assert.deepEqual(route.map(item => item.action), ['reused', 'covered', 'covered', 'reused'], name);
    assert.deepEqual(byId.build.reason_codes, ['reviewed-reuse'], name);
    assert.equal(byId.build.reuse.basis, 'reviewed');
    assert.equal(byId.build.reuse.reviewer, 'Fixture Reviewer');
    assert.match(byId.build.reuse.rationale, /documentation only/);
    assert.equal(byId.unit.reason_codes[0], 'covered-by-reused');
  }
  const reads = routeFor(effective, ['documents'], { patch: reviews(['validate']), manifest: manifestAfter({ 'docs/notes/a.md': null }), prior: chosen => priorOf(chosen) });
  assert.deepEqual(reads.diagnostics, []);
  assert.deepEqual(reads.byId.validate.reason_codes, ['reviewed-reuse'], 'reads-neutral-paths');
  // A review never changes an automatic reuse into a reviewed one.
  const automatic = routeFor(effective, ['code'], { patch: reviews(['build']), prior: chosen => priorOf(chosen) });
  assert.equal(automatic.byId.build.reuse.basis, 'automatic');
  assert.equal(automatic.byId.build.reuse.reviewer, null);
});

const REFUSED = [
  ['argv-changed', { applying: ['checks'], prior: chosen => priorOf(chosen, { edit: entry => { entry.cwd = 'other'; } }), id: 'unit' }],
  ['platform-changed', { prior: chosen => priorOf(chosen, { ctx: context({ platform: 'windows' }) }) }],
  ['shell-changed', { prior: chosen => priorOf(chosen, { ctx: context({ shell: 'powershell' }) }) }],
  ['config-sources-changed', { prior: chosen => priorOf(chosen, { ctx: context({ project: hex('3') }) }) }],
  ['tools-changed', { prior: chosen => priorOf(chosen, { ctx: context({ tools: { node: '1' } }) }) }],
  ['instruction-changed', { manifest: manifestAfter({ 'CLAUDE.md': 'changed\n' }) }],
  ['mode-or-link-changed', { manifest: manifestAfter({ 'docs/GUIDE.md': { content: '# Guide\n', mode: 0o111 } }) }],
  ['prior-not-passed', { prior: chosen => priorOf(chosen, { outcome: 'failed' }) }],
  ['content-affecting together with instruction-changed', { manifest: manifestAfter({ 'src/app.kt': 'x\n', 'CLAUDE.md': 'x\n' }) }],
  ['content-affecting together with tools-changed', { manifest: manifestAfter({ 'src/app.kt': 'x\n' }), prior: chosen => priorOf(chosen, { ctx: context({ tools: { node: '1' } }) }) }]
];
for (const [code, options] of REFUSED) {
  test(`AC8 a review is refused for ${code}: decisions.reuse-review-not-allowed and the command runs`, () => {
    const id = options.id ?? 'build';
    const applying = options.applying ?? ['code'];
    const { byId, diagnostics } = routeFor(effective, applying, { patch: { reuse_reviews: [review(id)] }, manifest: options.manifest ?? base, prior: options.prior ?? (chosen => priorOf(chosen)) });
    assert.ok(diagnostics.some(item => item.code === 'decisions.reuse-review-not-allowed'), JSON.stringify(diagnostics));
    assert.equal(byId[id].action, 'run');
    assert.equal(byId[id].reuse, null);
    assert.ok(byId[id].reason_codes.includes(code.split(' ')[0]), byId[id].reason_codes.join());
  });
}

test('AC8 a review for a covered command, an unselected command or a command without a prior is refused', () => {
  const covered = routeFor(effective, ['code'], { patch: { reuse_reviews: [review('unit')] }, prior: chosen => priorOf(chosen) });
  assert.ok(covered.diagnostics.some(item => item.code === 'decisions.reuse-review-not-allowed'), 'unit is covered by build');
  const unselected = routeFor(effective, ['code'], { patch: { reuse_reviews: [review('validate')] }, prior: chosen => priorOf(chosen) });
  assert.ok(unselected.diagnostics.some(item => item.code === 'decisions.reuse-review-not-allowed'));
  const noPrior = routeFor(effective, ['code'], { patch: { reuse_reviews: [review('build')] } });
  assert.ok(noPrior.diagnostics.some(item => item.code === 'decisions.reuse-review-not-allowed'));
  assert.equal(noPrior.byId.build.action, 'run');
});

test('AC8 a version 1 prior has no recorded tools, so it can be used only through reviewed reuse', () => {
  const v1 = chosen => priorOf(chosen, { version: 1, ctx: context({ tools: null }) });
  const auto = routeFor(effective, ['code'], { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: v1 });
  assert.deepEqual(auto.byId.build.reason_codes, ['tools-unrecorded']);
  assert.equal(auto.byId.build.action, 'run');
  const reviewed = routeFor(effective, ['code'], { patch: { reuse_reviews: [review('build'), review('assemble')] }, manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }), prior: v1 });
  assert.equal(reviewed.byId.build.reuse.basis, 'reviewed');
  assert.deepEqual(reviewed.diagnostics, []);
});

test('computeRoute is deterministic and does not modify its inputs', () => {
  const chosen = selectionFor(effective, ['code']);
  const prior = priorOf(chosen);
  const input = { selection: chosen.selection, decisions: chosen.decisions, effective, context: context(), current: { manifest: manifestAfter({ 'docs/GUIDE.md': 'v2\n' }) }, prior };
  const before = JSON.stringify({ ...input, prior: { ...prior, entries: [...prior.entries] } });
  const first = computeRoute(input), second = computeRoute(input);
  assert.deepEqual(first, second);
  assert.equal(JSON.stringify({ ...input, prior: { ...prior, entries: [...prior.entries] } }), before);
});

// ---------------------------------------------------------------------------------------------------------------
// Part 2: through the runtime CLI (one isolated configured project)

test('AC3/AC5-AC10 verify select --prior/--context and verify check on a version 2 configuration', async t => {
  const { p, taskPath } = routeProject(t);
  const TOOLS = { node: '22.1.0', gradle: '8.5' };
  const touched = new Set();
  const edit = (rel, content) => { touched.add(rel); putFile(p, rel, content); };
  const remove = rel => { touched.add(rel); unlinkSync(join(p.root, rel)); };
  const restore = () => {
    for (const rel of touched) {
      if (p.gitTry('ls-files', '--error-unmatch', rel).status === 0) p.git('checkout', '--', rel);
      else rmSync(join(p.root, rel), { force: true });
    }
    touched.clear();
  };
  const step = (title, fn) => t.test(title, fn);
  const dec = decisionsV2(['code']);
  const select = (decisions, options = {}) => selectV2(p, taskPath, decisions, { tools: TOOLS, ...options });
  const ok = (result, label = '') => { assert.equal(result.status, 0, label + result.raw); return result; };
  const reasons = (selected, id) => routeById(selected, id).reason_codes;
  const E1 = 'evidence/001-code.json';
  let e1;

  await step('AC3 coverage: build runs once, unit and lint-check are covered, verify check needs results only for the covering commands', async () => {
    const selected = ok(select(dec));
    assert.deepEqual(actionsOf(selected), { build: 'run', unit: 'covered', 'lint-check': 'covered', assemble: 'run' });
    assert.deepEqual(selected.out.run.map(item => [item.command_id, item.sequence]), [['build', 1], ['assemble', 2]], 'rendered lines for run entries only');
    assert.equal(selected.out.selection.commands.length, 4, 'the selection itself is unchanged');
    assert.deepEqual(reasons(selected, 'build'), ['no-prior']);
    assert.equal(routeById(selected, 'unit').covered_by, 'build');
    assert.equal(routeById(selected, 'unit').covering_action, 'run');
    const template = selected.out.evidence_template;
    assert.equal(template.schema_version, 2);
    assert.equal(template.prior, null);
    assert.deepEqual(template.reused_results, []);
    assert.deepEqual(template.execution_context, { platform: HOST, shell: SHELL, project_sha256: template.execution_context.project_sha256, shared_sha256: template.execution_context.shared_sha256, tools: TOOLS, tools_source: 'runner-reported' });
    assert.match(template.execution_context.project_sha256, /^[a-f0-9]{64}$/);
    e1 = recordEvidence(p, taskPath, selected, { name: '001-code.json' });
    assert.deepEqual(e1.evidence.results.map(item => item.command_id), ['build', 'assemble']);
    const checked = ok(checkV2(p, taskPath, e1.rel));
    assert.equal(checked.out.status, 'current');
    assert.equal(checked.out.verdict, 'passed');
    assert.deepEqual(checked.out.route_summary, { run: 2, covered: 2, reused_automatic: 0, reused_reviewed: 0 });
    assert.equal(checked.out.explanations.length, 4);
    for (const item of checked.out.explanations) { assert.equal(typeof item.text, 'string'); assert.ok(item.text.length > 10, item.command_id); assert.ok(item.reason_codes.length >= 1); }
    assert.equal(checked.out.explanations.find(item => item.command_id === 'unit').action, 'covered');
    assert.equal(checked.out.device_status, 'not-applicable');
  });

  await step('AC3 a failed covering command fails the verdict; a missing result for it is invalid evidence; results for covered commands are refused', async () => {
    const selected = ok(select(dec));
    const failed = recordEvidence(p, taskPath, selected, { name: '001b-failed.json', outcomes: { build: 'failed' }, manifestName: '001b-content.json' });
    const r = checkV2(p, taskPath, failed.rel);
    assert.equal(r.status, 1, r.raw);
    assert.equal(r.out.verdict, 'failed', 'a covered command is not satisfied when its covering command failed');
    const missing = copyEvidence(p, taskPath, e1.rel, 'evidence/001c-missing.json', e => { e.results = e.results.filter(item => item.command_id !== 'build'); });
    assert.ok(missing);
    assert.ok(diagnosticCodes(checkV2(p, taskPath, 'evidence/001c-missing.json')).includes('evidence.results-coverage'));
    copyEvidence(p, taskPath, e1.rel, 'evidence/001d-extra.json', e => { e.results.push({ command_id: 'unit', sequence: 3, exit_status: 0, outcome: 'passed', summary: 'passed', counts: null }); });
    assert.ok(diagnosticCodes(checkV2(p, taskPath, 'evidence/001d-extra.json')).includes('evidence.results-coverage'), 'a covered command has no result of its own');
  });

  await step('select warns about evidence already recorded for the current snapshot (existing-evidence-for-snapshot)', async () => {
    const again = ok(select(dec));
    assert.ok(JSON.stringify(again.out.warnings).includes('existing-evidence-for-snapshot'), JSON.stringify(again.out.warnings));
    assert.ok(JSON.stringify(again.out.warnings).includes('001-code.json'));
  });

  await step('AC5 an unchanged snapshot is reused automatically: zero runs, verdict passed (never review-only), route_summary shows the reuse', async () => {
    const selected = ok(select(dec, { prior: E1 }));
    assert.deepEqual(actionsOf(selected), { build: 'reused', unit: 'covered', 'lint-check': 'covered', assemble: 'reused' });
    assert.deepEqual(reasons(selected, 'build'), ['unchanged-snapshot']);
    assert.deepEqual(reasons(selected, 'unit'), ['covered-by-reused']);
    assert.deepEqual(selected.out.run, []);
    assert.equal(selected.out.evidence_template.prior.path, E1);
    assert.equal(selected.out.evidence_template.prior.sha256, evidenceHash(p, taskPath, E1));
    assert.deepEqual(selected.out.evidence_template.reused_results.map(item => [item.command_id, item.ran_in]), [['build', E1], ['assemble', E1]]);
    const recorded = recordEvidence(p, taskPath, selected, { name: '002-unchanged.json' });
    const checked = ok(checkV2(p, taskPath, recorded.rel));
    assert.equal(checked.out.verdict, 'passed');
    assert.deepEqual(checked.out.route_summary, { run: 0, covered: 2, reused_automatic: 2, reused_reviewed: 0 });
  });

  await step('AC5 a neutral-only change with equal recorded tools reuses automatically (neutral-delta) and records the delta', async () => {
    edit('docs/GUIDE.md', '# Guide, reworded\n');
    edit('NOTES.txt', 'notes, reworded\n');
    const selected = ok(select(dec, { prior: E1 }));
    assert.deepEqual(actionsOf(selected), { build: 'reused', unit: 'covered', 'lint-check': 'covered', assemble: 'reused' });
    assert.deepEqual(reasons(selected, 'assemble'), ['neutral-delta']);
    const reuse = routeById(selected, 'assemble').reuse;
    assert.equal(reuse.basis, 'automatic');
    assert.equal(reuse.ran_in, E1);
    assert.deepEqual(reuse.delta, { neutral: ['NOTES.txt', 'docs/GUIDE.md'], affecting: [] });
    const recorded = recordEvidence(p, taskPath, selected, { name: '003-neutral.json' });
    assert.deepEqual(recorded.evidence.results, [], 'nothing ran in this snapshot');
    const checked = ok(checkV2(p, taskPath, recorded.rel));
    assert.equal(checked.out.status, 'current');
    assert.equal(checked.out.verdict, 'passed');
    assert.deepEqual(checked.out.route_summary, { run: 0, covered: 2, reused_automatic: 2, reused_reviewed: 0 });
    assert.deepEqual(checked.out.explanations.filter(item => item.action === 'reused').map(item => item.reason_codes), [['neutral-delta'], ['neutral-delta']]);
    restore();
  });

  await step('AC6 invalidation through the CLI: each case changes one input and the prior evidence is not reused', async () => {
    const cases = [
      ['content-affecting', () => edit('src/app.kt', 'fun main() { println("x") }\n')],
      ['content-affecting', () => edit('README.md', '# Readme, changed\n')],
      ['content-affecting', () => edit('docs/notes/b.txt', 'b changed\n')],
      ['content-affecting', () => { edit('src/extra.kt', 'added\n'); }],
      ['instruction-changed', () => edit('CLAUDE.md', 'changed instructions\n')],
      ['instruction-changed', () => edit('docs/AGENTS.md', 'changed nested instructions\n')],
      ['instruction-changed', () => edit('docs/PROCEDURE.md', '# Procedure changed\n')],
      ['instruction-changed', () => edit('.github/workflows/ci.yml', 'name: changed\n')]
    ];
    for (const [expected, mutate] of cases) {
      mutate();
      const selected = ok(select(dec, { prior: E1 }));
      assert.deepEqual(actionsOf(selected), { build: 'run', unit: 'covered', 'lint-check': 'covered', assemble: 'run' }, expected);
      assert.deepEqual(reasons(selected, 'build'), [expected], [...touched].join());
      assert.deepEqual(reasons(selected, 'unit'), ['covered-by-run']);
      assert.deepEqual(selected.out.run.map(item => item.command_id), ['build', 'assemble']);
      restore();
    }
    // A neutral change next to an affecting one is not neutral-only.
    edit('docs/GUIDE.md', 'v2\n'); edit('src/app.kt', 'changed\n');
    const mixed = ok(select(dec, { prior: E1 }));
    assert.deepEqual(reasons(mixed, 'build'), ['content-affecting']);
    restore();
    // Tools: a different version, none recorded on this run, shell, and a failed prior.
    assert.deepEqual(reasons(ok(select(dec, { prior: E1, tools: { ...TOOLS, gradle: '8.6' } })), 'build'), ['tools-changed']);
    const unrecorded = ok(selectV2(p, taskPath, dec, { prior: E1 }));
    assert.deepEqual(reasons(unrecorded, 'build'), ['tools-unrecorded']);
    assert.equal(unrecorded.out.evidence_template.execution_context.tools, null);
    assert.equal(unrecorded.out.evidence_template.execution_context.tools_source, null);
    const otherShell = SHELL === 'powershell' ? 'posix' : 'powershell';
    assert.deepEqual(reasons(ok(select(dec, { prior: E1, shell: otherShell })), 'build'), ['shell-changed']);
    const failedSelect = ok(select(dec));
    const failed = recordEvidence(p, taskPath, failedSelect, { name: '004-failed-assemble.json', outcomes: { assemble: 'failed' }, manifestName: '004-content.json' });
    const afterFailure = ok(select(dec, { prior: failed.rel }));
    assert.equal(routeById(afterFailure, 'build').action, 'reused', 'build passed there');
    assert.deepEqual(reasons(afterFailure, 'assemble'), ['prior-not-passed']);
    assert.deepEqual(afterFailure.out.run.map(item => item.command_id), ['assemble']);
  });

  await step('AC6 extra arguments change the argv hash: argv-changed, and extra arguments block coverage', async () => {
    const checksSelect = ok(select(decisionsV2(['checks'])));
    assert.deepEqual(actionsOf(checksSelect), { unit: 'run', 'lint-check': 'run' });
    const checks = recordEvidence(p, taskPath, checksSelect, { name: '005-checks.json', manifestName: '005-content.json' });
    const withArgs = ok(select(decisionsV2(['checks'], { extra_args: { unit: ['--test-name-pattern', 'x'] } }), { prior: checks.rel }));
    assert.deepEqual(reasons(withArgs, 'unit'), ['argv-changed']);
    assert.equal(routeById(withArgs, 'lint-check').action, 'reused');
    const blocked = ok(select(decisionsV2(['code'], { extra_args: { unit: ['--test-name-pattern', 'x'] } })));
    assert.deepEqual(actionsOf(blocked), { build: 'run', unit: 'run', 'lint-check': 'covered', assemble: 'run' });
    assert.ok(reasons(blocked, 'unit').includes('coverage-blocked-extra-args'));
  });

  await step('AC7 a command that reads neutral files reruns after a neutral file is deleted; the others are reused', async () => {
    const decisions = decisionsV2(['code', 'documents']);
    const selected = ok(select(decisions));
    assert.deepEqual(actionsOf(selected), { build: 'run', unit: 'covered', 'lint-check': 'covered', assemble: 'run', validate: 'run' });
    const docs = recordEvidence(p, taskPath, selected, { name: '006-docs.json', manifestName: '006-content.json' });
    const unchanged = ok(select(decisions, { prior: docs.rel }));
    assert.equal(routeById(unchanged, 'validate').action, 'reused', 'unchanged snapshot');
    remove('docs/notes/a.md');
    const after = ok(select(decisions, { prior: docs.rel }));
    assert.deepEqual(actionsOf(after), { build: 'reused', unit: 'covered', 'lint-check': 'covered', assemble: 'reused', validate: 'run' });
    assert.deepEqual(reasons(after, 'validate'), ['reads-neutral-paths']);
    assert.deepEqual(reasons(after, 'build'), ['neutral-delta']);
    const recorded = recordEvidence(p, taskPath, after, { name: '007-after-delete.json' });
    const checked = ok(checkV2(p, taskPath, recorded.rel));
    assert.deepEqual(checked.out.route_summary, { run: 1, covered: 2, reused_automatic: 2, reused_reviewed: 0 });
    assert.equal(checked.out.verdict, 'passed');
    restore();
  });

  await step('AC8 reviewed reuse: accepted for tools-unrecorded, refused for every other failure', async () => {
    const first = ok(selectV2(p, taskPath, dec));
    const noTools = recordEvidence(p, taskPath, first, { name: '008-no-tools.json', manifestName: '008-content.json' });
    edit('docs/GUIDE.md', '# Guide, reviewed\n');
    const unreviewed = ok(selectV2(p, taskPath, dec, { prior: noTools.rel }));
    assert.deepEqual(reasons(unreviewed, 'build'), ['tools-unrecorded']);
    assert.equal(unreviewed.out.run.length, 2);
    const reviewed = ok(selectV2(p, taskPath, decisionsV2(['code'], { reuse_reviews: [review('build'), review('assemble')] }), { prior: noTools.rel }));
    assert.deepEqual(actionsOf(reviewed), { build: 'reused', unit: 'covered', 'lint-check': 'covered', assemble: 'reused' });
    assert.deepEqual(reasons(reviewed, 'build'), ['reviewed-reuse']);
    assert.equal(routeById(reviewed, 'build').reuse.basis, 'reviewed');
    assert.equal(routeById(reviewed, 'build').reuse.reviewer, 'Fixture Reviewer');
    assert.ok(routeById(reviewed, 'build').reuse.rationale.length > 10);
    const recorded = recordEvidence(p, taskPath, reviewed, { name: '009-reviewed.json' });
    const checked = ok(checkV2(p, taskPath, recorded.rel));
    assert.deepEqual(checked.out.route_summary, { run: 0, covered: 2, reused_automatic: 0, reused_reviewed: 2 });
    assert.equal(checked.out.verdict, 'passed');
    restore();
    // content-affecting and reads-neutral-paths are reviewable (against evidence with recorded tools).
    edit('src/app.kt', 'fun main() { /* changed */ }\n');
    const content = ok(select(decisionsV2(['code'], { reuse_reviews: [review('build')] }), { prior: E1 }));
    assert.deepEqual(reasons(content, 'build'), ['reviewed-reuse']);
    assert.deepEqual(reasons(content, 'assemble'), ['content-affecting'], 'only the reviewed command is reused');
    restore();
    // Refused: every other code gives decisions.reuse-review-not-allowed (exit 2) and nothing is selected.
    const refusal = (label, mutate, options = {}) => {
      mutate();
      const r = select(decisionsV2(options.rules ?? ['code'], { reuse_reviews: [review(options.id ?? 'build')], ...(options.patch ?? {}) }), { prior: options.prior ?? E1, ...(options.select ?? {}) });
      assert.equal(r.status, 2, label + ': ' + r.raw);
      assert.ok(diagnosticCodes(r).includes('decisions.reuse-review-not-allowed'), label + ': ' + r.raw);
      restore();
    };
    refusal('instruction-changed', () => edit('CLAUDE.md', 'changed\n'));
    refusal('content-affecting together with instruction-changed', () => { edit('CLAUDE.md', 'changed\n'); edit('src/app.kt', 'changed\n'); });
    refusal('tools-changed', () => {}, { select: { tools: { ...TOOLS, node: '99.0.0' } } });
    refusal('shell-changed', () => {}, { select: { shell: SHELL === 'powershell' ? 'posix' : 'powershell' } });
    refusal('argv-changed', () => {}, { rules: ['checks'], id: 'unit', prior: 'evidence/005-checks.json', patch: { extra_args: { unit: ['--x'] } } });
    refusal('prior-not-passed', () => {}, { prior: 'evidence/004-failed-assemble.json', id: 'assemble' });
    refusal('a covered command', () => {}, { id: 'unit' });
    refusal('no prior entry', () => {}, { id: 'validate', rules: ['code', 'documents'] });
  });

  await step('prior and context are validated: prior.invalid, unreadable context, and the version 1 usage error', async () => {
    const missing = select(dec, { prior: 'evidence/does-not-exist.json' });
    assert.equal(missing.status, 2, missing.raw);
    assert.ok(diagnosticCodes(missing).includes('prior.invalid'), missing.raw);
    writeFileSync(join(p.root, ...taskPath.split('/'), 'evidence', 'broken.json'), '{ nope');
    const broken = select(dec, { prior: 'evidence/broken.json' });
    assert.equal(broken.status, 2);
    assert.ok(diagnosticCodes(broken).includes('prior.invalid'));
    for (const bad of ['../outside.json', '/abs/evidence.json', 'notes/x.json']) {
      const r = select(dec, { prior: bad });
      assert.equal(r.status, 2, bad);
      assert.ok(diagnosticCodes(r).includes('prior.invalid') || diagnosticCodes(r).includes('usage'), bad + ': ' + r.raw);
    }
    // A prior that fails inspection (a tampered file) is invalid, not silently ignored.
    copyEvidence(p, taskPath, E1, 'evidence/tampered.json', e => { e.selection.commands[0].argv_sha256 = hex('0'); });
    const tampered = select(dec, { prior: 'evidence/tampered.json' });
    assert.equal(tampered.status, 2, tampered.raw);
    assert.ok(diagnosticCodes(tampered).includes('prior.invalid'), tampered.raw);
    // Execution context file limits.
    const bad = (value, label) => {
      mkdirSync(join(p.root, '.scratch'), { recursive: true });
      writeFileSync(join(p.root, '.scratch', 'bad-context.json'), typeof value === 'string' ? value : JSON.stringify(value));
      const r = selectV2(p, taskPath, dec, { contextFile: '.scratch/bad-context.json' });
      assert.equal(r.status, 2, label + ': ' + r.raw);
    };
    bad('{ nope', 'not JSON');
    bad({ tools: { 'Bad Name': '1' } }, 'tool name');
    bad({ tools: { node: 'x'.repeat(201) } }, 'version length');
    bad({ tools: Object.fromEntries(Array.from({ length: 51 }, (_, index) => ['tool' + index, '1'])) }, 'more than 50 entries');
    bad({ tools: { node: 1 } }, 'version type');
    bad({ tools: { node: ['1'] } }, 'version array');
    bad({ tools: { node: 'C:\\Users\\someone\\node' } }, 'the leak scan applies');
    bad({ tools: { node: '1' }, surprise: true }, 'unknown member');
  });

  await step('AC10 forged routes are rejected: every route diagnostic is triggered by forged evidence', async () => {
    const neutralRel = 'evidence/003-neutral.json';
    const forge = (name, from, edit) => { copyEvidence(p, taskPath, from, 'evidence/' + name, edit); return checkV2(p, taskPath, 'evidence/' + name); };
    const expectCode = (result, code) => { assert.equal(result.status, 2, result.raw); assert.ok(diagnosticCodes(result).includes(code), `${code} in ${diagnosticCodes(result)}`); };
    assert.equal(checkV2(p, taskPath, E1).status, 0, 'sanity: with the tree restored the first evidence is current and valid');
    expectCode(forge('f01-route-action.json', E1, e => { e.route[1].action = 'run'; e.route[1].reason_codes = ['no-prior']; e.route[1].covered_by = null; e.route[1].covering_action = null; }), 'evidence.route-mismatch');
    expectCode(forge('f02-route-reason.json', E1, e => { e.route[0].reason_codes = ['content-affecting']; }), 'evidence.route-mismatch');
    expectCode(forge('f03-route-covered-by.json', E1, e => { e.route[1].covered_by = 'assemble'; }), 'evidence.route-mismatch');
    expectCode(forge('f04-reuse-without-prior.json', E1, e => { e.route[0].action = 'reused'; e.route[0].reason_codes = ['unchanged-snapshot']; }), 'evidence.route-mismatch');
    expectCode(forge('f05-prior-hash.json', neutralRel, e => { e.prior.sha256 = hex('b'); }), 'evidence.prior-mismatch');
    expectCode(forge('f06-reused-result.json', neutralRel, e => { e.reused_results[0].result.summary = 'forged summary'; }), 'evidence.reused-result-mismatch');
    expectCode(forge('f07-reused-result-outcome.json', neutralRel, e => { e.reused_results[0].result = { ...e.reused_results[0].result, outcome: 'failed', exit_status: 1 }; }), 'evidence.reused-result-mismatch');
    expectCode(forge('f08-results-missing.json', E1, e => { e.results.pop(); }), 'evidence.results-coverage');
    expectCode(forge('f09-results-extra.json', E1, e => { e.results.push({ ...e.results[0], command_id: 'lint-check' }); }), 'evidence.results-coverage');
    expectCode(forge('f10-results-sequence.json', E1, e => { e.results[1].sequence = 4; }), 'evidence.results-sequence');
    expectCode(forge('f11-results-sequence-selection-position.json', E1, e => { e.results.forEach((item, index) => { item.sequence = [1, 4][index]; }); }), 'evidence.results-sequence');
    expectCode(forge('f12-context-sources.json', E1, e => { e.execution_context.project_sha256 = hex('f'); }), 'evidence.execution-context');
    expectCode(forge('f13-context-platform.json', E1, e => { e.execution_context.platform = HOST === 'windows' ? 'linux' : 'windows'; }), 'evidence.execution-context');
    expectCode(forge('f14-context-shell.json', E1, e => { e.execution_context.shell = SHELL === 'powershell' ? 'posix' : 'powershell'; }), 'evidence.execution-context');
    // The valid siblings of the forged files are accepted.
    assert.equal(checkV2(p, taskPath, neutralRel).out.verdict, 'passed');
  });

  await step('AC9 chains: a chain deeper than 10 fails with evidence.reuse-depth and a loop fails with evidence.reuse-cycle', async () => {
    const decisions = decisionsV2(['documents']);
    const one = ok(select(decisions));
    const first = recordEvidence(p, taskPath, one, { name: 'c01.json', manifestName: 'c-content.json' });
    const ran = first.evidence.results[0];
    let previous = first.rel;
    const forged = [first.rel];
    for (let k = 2; k <= 12; k += 1) {
      const rel = `evidence/c${String(k).padStart(2, '0')}.json`;
      const priorRel = previous;
      copyEvidence(p, taskPath, first.rel, rel, e => {
        e.prior = { path: priorRel, sha256: evidenceHash(p, taskPath, priorRel) };
        e.results = [];
        e.route = [{ command_id: 'validate', action: 'reused', reason_codes: ['unchanged-snapshot'], covered_by: null, covering_action: null, satisfies_rules: ['documents'],
          reuse: { basis: 'automatic', ran_in: priorRel, ran_in_sha256: evidenceHash(p, taskPath, priorRel), ran_in_manifest_path: first.evidence.content.manifest_path,
            delta: { neutral: [], affecting: [] }, reviewer: null, rationale: null } }];
        e.reused_results = [{ command_id: 'validate', ran_in: priorRel, result: ran }];
      });
      previous = rel;
      forged.push(rel);
    }
    const deep = checkV2(p, taskPath, forged.at(-1));
    assert.equal(deep.status, 2, deep.raw);
    assert.ok(diagnosticCodes(deep).includes('evidence.reuse-depth'), diagnosticCodes(deep).join());
    // Reuse compares against the manifest where the command actually ran: an honest second link records ran_in = the first evidence.
    const honest = ok(select(decisions, { prior: first.rel }));
    assert.equal(routeById(honest, 'validate').reuse.ran_in, first.rel);
    const second = recordEvidence(p, taskPath, honest, { name: 'h02.json' });
    const third = ok(select(decisions, { prior: second.rel }));
    assert.equal(routeById(third, 'validate').reuse.ran_in, first.rel, 'the chain is followed to the evidence where the command actually ran');
    assert.equal(routeById(third, 'validate').reuse.ran_in_manifest_path, first.evidence.content.manifest_path);
    // A loop: evidence naming itself as its own prior.
    const loop = forge2('c-loop.json', first.rel, e => { e.prior = { path: 'evidence/c-loop.json', sha256: hex('a') }; });
    assert.equal(loop.status, 2, loop.raw);
    assert.ok(diagnosticCodes(loop).includes('evidence.reuse-cycle'), diagnosticCodes(loop).join());
    function forge2(name, from, edit) { copyEvidence(p, taskPath, from, 'evidence/' + name, edit); return checkV2(p, taskPath, 'evidence/' + name); }
  });

  await step('AC6 config-sources-changed: a configuration change after the prior evidence invalidates reuse (reported next to the never-neutral file change)', async () => {
    const config = JSON.parse(p.read('kordrun.config.json'));
    config.verification.rules[0].applies_when = 'code changes (reworded)';
    p.commitConfig(config, 'Reword a rule');
    const resumed = p.run(['resume', taskPath]);
    assert.equal(resumed.status, 0, resumed.out);
    const selected = ok(select(dec, { prior: E1 }));
    assert.equal(routeById(selected, 'build').action, 'run');
    assert.equal(reasons(selected, 'build')[0], 'config-sources-changed', reasons(selected, 'build').join());
    assert.ok(reasons(selected, 'build').includes('instruction-changed'), 'kordrun.config.json is a never-neutral file as well');
  });

  assert.ok(existsSync(join(p.root, '.git')));
});

test('AC5 --prior and --context are usage errors with a version 1 configuration (usage.v2-only, exit 2)', async t => {
  const { verificationProject, standardDecisions, selectCli } = await import('./verification-fixtures.mjs');
  const { p, taskPath } = verificationProject(t);
  const plain = selectCli(p, taskPath, standardDecisions());
  assert.equal(plain.status, 0, plain.raw);
  assert.equal(plain.out.evidence_template.schema_version, 1, 'version 1 configurations still produce a version 1 template');
  const { writeScratch, parsed } = await import('./verification-fixtures.mjs');
  const file = writeScratch(p, 'decisions.json', standardDecisions());
  const shell = process.platform === 'win32' ? 'powershell' : 'posix';
  for (const extra of [['--prior', 'evidence/001.json'], ['--context', writeScratch(p, 'context.json', { tools: { node: '22' } })]]) {
    const r = parsed(p.run(['verify', 'select', taskPath, '--decisions', file, '--shell', shell, ...extra]));
    assert.equal(r.status, 2, r.raw);
    assert.ok(diagnosticCodes(r).includes('usage.v2-only'), r.raw);
  }
});
