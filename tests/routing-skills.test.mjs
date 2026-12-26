// Project skill eligibility, the shared frontmatter parser and skill selection records (task 2026-12-09-project-skills-agents-testing,
// plan revision 2 sections 3.3, 3.4 and 3.6; acceptance criteria AC1, AC2 and AC18).
//
// Every test is a FIXTURE test: isolated temporary git repositories hold `.claude/skills/<name>/SKILL.md` files, the real runtime CLI
// answers `runtime routing` and records the dispatches, and no `.claude/` tree is ever committed to this repository. These tests prove
// what the runtime computes and records from those fixtures. They do not prove that a live Claude session applies a skill, and they say
// nothing about whether a skill's description fits a task (that is coordinator judgement, outside the code).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import * as frontmatter from '../tools/workflow/frontmatter.mjs';
import { parseFrontmatter, maxTurnsOf, scalarText } from '../tools/workflow/frontmatter.mjs';
import { installedProfiles } from '../tools/workflow/project-context.mjs';
import { REPO } from './config-fixtures.mjs';
import {
  routingHarness, skillText, agentText, lfSha, skillPath, agentPath, STANDARD_SKILLS, TRANSLATE_DESCRIPTION, COPYWRITING_PURPOSE
} from './routing-fixtures.mjs';

const KEYS = ['name', 'path', 'purpose', 'user_invocable', 'sha256'];
const byName = list => Object.fromEntries(list.map(item => [item.name, item]));
const byPath = list => Object.fromEntries(list.map(item => [item.path, item]));

// ---------------------------------------------------------------------------------------------------------------
// AC18: the shared frontmatter parser (tools/workflow/frontmatter.mjs, plan revision 2 section 3.6)

test('AC18 parseFrontmatter reads key: value lines, strips a BOM, accepts CRLF and keeps the first occurrence of a key', () => {
  const plain = parseFrontmatter('---\nname: demo\ndescription:   Spaced value  \nmodel: sonnet\nmodel: opus\nempty:\n---\nbody: not frontmatter\n');
  assert.equal(plain.ok, true);
  assert.deepEqual(plain.values, { name: 'demo', description: 'Spaced value', model: 'sonnet', empty: null });
  const crlf = parseFrontmatter('﻿---\r\nname: demo\r\nmaxTurns: 12\r\n---\r\nbody\r\n');
  assert.equal(crlf.ok, true);
  assert.deepEqual(crlf.values, { name: 'demo', maxTurns: '12' });
});

test('AC18 parseFrontmatter fails closed without an opening marker on line 1 or without a closing marker', () => {
  for (const source of ['', 'name: demo\n---\n', '\n---\nname: demo\n---\n', '---\nname: demo\n', '---\nname: demo\ndescription: never closed\n\nbody\n', '--- \nname: demo\n---\n']) {
    const result = parseFrontmatter(source);
    assert.equal(result.ok, false, JSON.stringify(source));
    assert.equal(typeof result.reason, 'string', 'a failure names its reason');
    assert.ok(result.reason.length > 0);
    assert.equal(Object.hasOwn(result, 'values'), false, 'a failure carries no partial values');
  }
});

test('AC18 parseFrontmatter joins > block scalars with spaces and | block scalars with newlines, for any key', () => {
  const folded = parseFrontmatter('---\nname: demo\ndescription: >\n  first line\n  second line\nmodel: sonnet\n---\n');
  assert.equal(folded.ok, true);
  assert.equal(folded.values.description, 'first line second line');
  assert.equal(folded.values.model, 'sonnet', 'the key after the block scalar is still read');
  const literal = parseFrontmatter('---\nnotes: |\n  line one\n  line two\ntools: Read\n---\n');
  assert.equal(literal.ok, true);
  assert.equal(literal.values.notes, 'line one\nline two');
  assert.equal(literal.values.tools, 'Read');
  const crlf = parseFrontmatter('---\r\ndescription: >\r\n  one\r\n  two\r\nname: x\r\n---\r\n');
  assert.equal(crlf.values.description, 'one two');
  assert.equal(crlf.values.name, 'x');
});

test('AC18 quoted values stay raw in parseFrontmatter and only scalarText unquotes them', () => {
  const parsed = parseFrontmatter('---\nname: "quoted-name"\ndescription: \'It\'\'s quoted\'\nmodel: "sonnet"\nplain: bare words\n---\n');
  assert.equal(parsed.ok, true);
  assert.equal(parsed.values.name, '"quoted-name"');
  assert.equal(parsed.values.model, '"sonnet"', 'a quoted model is not an alias: the installed-definition comparison stays literal');
  assert.equal(scalarText(parsed.values.name), 'quoted-name');
  assert.equal(scalarText('"double quoted"'), 'double quoted');
  assert.equal(scalarText("'single quoted'"), 'single quoted');
  assert.equal(scalarText('bare words'), 'bare words');
  assert.equal(scalarText(parsed.values.plain), 'bare words');
});

test('AC18 maxTurnsOf keeps the ^[1-9]\\d*$ safe-integer rule and the raw text', () => {
  assert.deepEqual(maxTurnsOf({ maxTurns: '60' }), { max_turns: 60, max_turns_raw: '60' });
  assert.deepEqual(maxTurnsOf({}), { max_turns: null, max_turns_raw: null });
  assert.deepEqual(maxTurnsOf({ maxTurns: null }), { max_turns: null, max_turns_raw: null });
  for (const raw of ['0', '-3', '07', '1.5', 'sixty', '60 turns', '1e3', '99999999999999999999']) {
    assert.deepEqual(maxTurnsOf({ maxTurns: raw }), { max_turns: null, max_turns_raw: raw }, raw);
  }
});

/** The previous installedProfiles, written out independently of the shared parser (project-context.mjs before this task). */
function previousInstalledProfiles(directory, roles) {
  const frontmatter = source => {
    const lines = String(source).replace(/^﻿/, '').split(/\r?\n/);
    if (lines[0] !== '---') return null;
    const end = lines.indexOf('---', 1);
    if (end < 0) return null;
    const values = {};
    for (const line of lines.slice(1, end)) {
      const match = /^([A-Za-z][A-Za-z0-9_-]*):[ \t]*(.*)$/.exec(line);
      if (match && !Object.hasOwn(values, match[1])) values[match[1]] = match[2].trim() || null;
    }
    return values;
  };
  const profiles = {};
  for (const role of roles) {
    let values = null;
    try { values = frontmatter(readFileSync(join(directory, role + '.md'), 'utf8')); } catch { /* not installed */ }
    const raw = values?.maxTurns ?? null;
    const turns = raw !== null && /^[1-9]\d*$/.test(raw) && Number.isSafeInteger(Number(raw)) ? Number(raw) : null;
    profiles[role] = { model: values?.model ?? null, effort: values?.effort ?? null, max_turns: turns, max_turns_raw: raw };
  }
  return profiles;
}
const ROLES = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];

test('AC18 installedProfiles output is byte-identical to the previous parser on the real definitions and on edge-case definitions', t => {
  const real = installedProfiles(join(REPO, 'plugin', 'agents'));
  assert.equal(JSON.stringify(real), JSON.stringify(previousInstalledProfiles(join(REPO, 'plugin', 'agents'), ROLES)), 'plugin/agents');
  assert.deepEqual(Object.keys(real), ROLES, 'every role is listed, in the fixed order');

  const dir = mkdtempSync(join(tmpdir(), 'kordrun-frontmatter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const cases = {
    planner: agentText('planner', { model: 'opus', effort: 'high', maxTurns: 30 }).replaceAll('\n', '\r\n'),
    'plan-critic': '﻿' + agentText('plan-critic', { maxTurns: 25 }),
    implementer: agentText('implementer', { maxTurns: null }),
    'test-writer': agentText('test-writer', { lines: ['model: haiku', 'maxTurns: 9'] }),
    'code-reviewer': agentText('code-reviewer', { maxTurns: 0 }),
    'docs-updater': agentText('docs-updater', { model: '"sonnet"', maxTurns: '007' })
    // bug-investigator is not installed at all
  };
  for (const [role, text] of Object.entries(cases)) writeFileSync(join(dir, role + '.md'), text);
  assert.equal(JSON.stringify(installedProfiles(dir)), JSON.stringify(previousInstalledProfiles(dir, ROLES)));
  assert.equal(installedProfiles(dir)['bug-investigator'].model, null);
  assert.equal(installedProfiles(dir)['test-writer'].model, 'sonnet', 'the first occurrence of a key wins');
  assert.equal(installedProfiles(dir)['docs-updater'].max_turns, null, 'maxTurns 007 is not a positive integer by the ^[1-9]\\d*$ rule');
});

test('AC18 block-scalar descriptions parse and malformed frontmatter fails closed in installedProfiles', t => {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-frontmatter-'));
  t.after(() => rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 }));
  const block = agentText('planner', { description: '>\n  A folded\n  description.', model: 'opus', effort: 'xhigh', maxTurns: 31 });
  writeFileSync(join(dir, 'planner.md'), block);
  assert.equal(parseFrontmatter(block).values.description, 'A folded description.');
  assert.deepEqual(installedProfiles(dir).planner, { model: 'opus', effort: 'xhigh', max_turns: 31, max_turns_raw: '31' });
  // No closing marker, no opening marker, and an empty file: nothing is read, so the role is unverifiable (all null).
  writeFileSync(join(dir, 'plan-critic.md'), '---\nname: plan-critic\nmodel: opus\neffort: high\nmaxTurns: 25\n\nbody\n');
  writeFileSync(join(dir, 'implementer.md'), 'name: implementer\nmodel: opus\nmaxTurns: 80\n');
  writeFileSync(join(dir, 'test-writer.md'), '');
  for (const role of ['plan-critic', 'implementer', 'test-writer']) {
    assert.deepEqual(installedProfiles(dir)[role], { model: null, effort: null, max_turns: null, max_turns_raw: null }, role);
  }
});

// ---------------------------------------------------------------------------------------------------------------
// AC1: `runtime routing` skill eligibility

test('AC1 routing lists the eligible project skills with name, path, purpose, user_invocable and sha256, and excludes the others with a reason', t => {
  const h = routingHarness(t);
  const result = h.routing();
  assert.equal(result.status, 0, result.raw);
  const out = result.out;
  assert.equal(out.kind, 'kordrun-routing');
  assert.equal(out.schema, 1);
  assert.equal(out.configured, true);
  assert.equal(out.task, h.taskPath);
  assert.equal(out.agents, null, 'agents appear only with --role');
  assert.deepEqual(out.recorded, []);
  assert.deepEqual(out.skills.eligible.map(item => item.name), ['copywriting', 'translate'], 'sorted by name');
  for (const item of out.skills.eligible) assert.deepEqual(Object.keys(item).sort(), [...KEYS].sort());
  const eligible = byName(out.skills.eligible);
  assert.deepEqual(eligible.translate, { name: 'translate', path: skillPath('translate'), purpose: TRANSLATE_DESCRIPTION, user_invocable: true, sha256: lfSha(STANDARD_SKILLS.translate) });
  assert.deepEqual(eligible.copywriting, { name: 'copywriting', path: skillPath('copywriting'), purpose: COPYWRITING_PURPOSE, user_invocable: false, sha256: lfSha(STANDARD_SKILLS.copywriting) },
    'user-invocable: false stays eligible (it only hides the skill from the slash menu); a block-scalar description is joined');
  const excluded = byPath(out.skills.excluded);
  assert.deepEqual(Object.keys(excluded).sort(), [skillPath('broken'), skillPath('release-notes')]);
  assert.equal(excluded[skillPath('release-notes')].reason, 'manual-only');
  assert.equal(excluded[skillPath('release-notes')].name, 'release-notes');
  assert.equal(excluded[skillPath('broken')].reason, 'frontmatter-unparsed');
});

test('AC1 every exclusion reason, the literal true/false rule, quoted names and descriptions, and a BOM with CRLF', t => {
  const long = 'x'.repeat(300);
  const skills = {
    ...STANDARD_SKILLS,
    'manual-maybe': skillText('manual-maybe', { lines: ['disable-model-invocation: maybe'] }),
    'manual-quoted': skillText('manual-quoted', { lines: ['disable-model-invocation: "true"'] }),
    'manual-false': skillText('manual-false', { lines: ['disable-model-invocation: false'] }),
    'wrong-dir': skillText('wrong-dir', { nameLine: 'name: some-other-name' }),
    'no-description': skillText('no-description', { description: null }),
    'empty-description': skillText('empty-description', { description: '' }),
    'quoted-both': skillText('quoted-both', { nameLine: 'name: "quoted-both"', description: '"Quoted purpose"' }),
    'bom-crlf': '﻿' + skillText('bom-crlf', { description: 'Bom and crlf.' }).replaceAll('\n', '\r\n'),
    'long-description': skillText('long-description', { description: long }),
    'untracked-later': skillText('untracked-later'),
    'modified-later': skillText('modified-later')
  };
  delete skills['untracked-later'];
  const h = routingHarness(t, { skills });
  // Only now: an untracked skill (never committed) and a tracked one with an uncommitted edit.
  h.writeRepo(skillPath('untracked-later'), skillText('untracked-later'));
  h.writeRepo(skillPath('modified-later'), skillText('modified-later', { body: 'Edited after the commit.\n' }));
  const { out } = h.routing();
  const eligible = byName(out.skills.eligible), excluded = byPath(out.skills.excluded);
  const reasonOf = name => excluded[skillPath(name)]?.reason;
  assert.equal(reasonOf('manual-maybe'), 'manual-only-unparsed');
  assert.equal(reasonOf('manual-quoted'), 'manual-only-unparsed', 'only the literal true or false counts; a quoted "true" is not understood');
  assert.ok(eligible['manual-false'], 'disable-model-invocation: false is eligible');
  assert.equal(reasonOf('wrong-dir'), 'name-mismatch');
  assert.equal(reasonOf('no-description'), 'description-missing');
  assert.equal(reasonOf('empty-description'), 'description-missing');
  assert.equal(reasonOf('untracked-later'), 'untracked');
  assert.equal(reasonOf('modified-later'), 'modified');
  assert.ok(eligible['quoted-both'], 'a quoted name equal to the folder name is eligible');
  assert.equal(eligible['quoted-both'].purpose, 'Quoted purpose', 'only scalarText unquotes, and only descriptions and names');
  assert.ok(eligible['bom-crlf'], 'a BOM and CRLF line ends do not make a skill ineligible');
  assert.equal(eligible['bom-crlf'].sha256, lfSha(skills['bom-crlf']), 'the hash is sha256-utf8-lf-v1: CRLF counts as LF');
  assert.ok(eligible['long-description'].purpose.length <= 200, 'the purpose is cut to 200 characters');
  assert.ok(eligible['long-description'].purpose.startsWith('x'.repeat(190)), 'and it is the beginning of the description');
  assert.ok(!Object.hasOwn(eligible, 'untracked-later') && !Object.hasOwn(eligible, 'modified-later'));
  // The hash of an eligible skill is the committed file's: unmodified means working file equals HEAD.
  assert.equal(eligible.translate.sha256, lfSha(h.p.gitRaw('show', 'HEAD:' + skillPath('translate'))));
});

test('AC1 only root .claude/skills/<dir>/SKILL.md files are considered', t => {
  const override = skillText('translate', { description: 'Override the standard skill.' });
  const agent = agentText('android-ui', { maxTurns: 17 });
  const h = routingHarness(t, { skills: { translate: STANDARD_SKILLS.translate }, extra: {
    [skillPath('translate')]: override,
    [agentPath('android-ui')]: agent,
    '.claude/skills/group/nested/SKILL.md': skillText('nested'),
    'packages/app/.claude/skills/deep/SKILL.md': skillText('deep'),
    '.claude/skills/loose.md': skillText('loose'),
    '.claude/skills/empty-dir/README.md': 'no skill file here\n'
  } });
  const { out } = h.routing();
  assert.equal(h.p.git('rev-list', '--all'), h.p.taskJson(h.taskPath).base_commit);
  assert.equal(h.p.gitRaw('show', 'HEAD:' + agentPath('android-ui')), agent);
  assert.deepEqual(out.skills.eligible.map(item => item.name), ['translate']);
  assert.equal(out.skills.eligible[0].sha256, lfSha(override), 'extra files override the seeded definitions');
  const listed = [...out.skills.eligible, ...out.skills.excluded].map(item => item.path);
  for (const path of listed) assert.match(path, /^\.claude\/skills\/[^/]+\/SKILL\.md$/, 'every listed path is a root skill file');
  assert.ok(!listed.some(path => /nested|deep|loose|empty-dir/.test(path)), JSON.stringify(listed));
});

test('AC1 routing is read-only, works without a configuration, and lists nothing when the project has no skills', t => {
  const h = routingHarness(t);
  const before = { snapshot: h.p.snapshot(), task: h.p.taskFiles(h.taskPath) };
  h.routing();
  h.routing({ role: 'implementer', tags: ['compose'] });
  assert.deepEqual(h.p.snapshot(), before.snapshot, 'git state and the working tree are untouched');
  assert.deepEqual(h.p.taskFiles(h.taskPath), before.task, 'no task file is written or changed, and no record is appended');

  const bare = routingHarness(t, { bootstrap: true, slug: 'no-config' });
  assert.equal(bare.p.git('rev-list', '--all'), bare.p.taskJson(bare.taskPath).base_commit);
  const unconfigured = bare.routing();
  assert.equal(unconfigured.status, 0, unconfigured.raw);
  assert.equal(unconfigured.out.configured, false);
  assert.deepEqual(unconfigured.out.skills.eligible.map(item => item.name), ['copywriting', 'translate'], 'skill selection works for projects without a configuration');

  const none = routingHarness(t, { skills: {}, agents: {}, slug: 'no-skills' });
  const empty = none.routing();
  assert.deepEqual(empty.out.skills, { eligible: [], excluded: [] });
});

// ---------------------------------------------------------------------------------------------------------------
// AC2: the recorder and skill selection

const manualOnly = /manual-only/;

test('AC2 dispatches that select eligible skills are recorded as given and an unrelated dispatch without skills is unchanged', t => {
  const h = routingHarness(t);
  const translate = h.skillField('translate'), copywriting = h.skillField('copywriting');
  h.dispatch('D001', 'W-impl', 'implementer', { skills: [translate] });
  h.finish('D001', 'agent-impl');
  h.dispatch('D002', 'W-docs', 'docs-updater', { skills: [copywriting] });
  h.finish('D002', 'agent-docs');
  h.dispatch('D003', 'W-plan', 'planner');
  h.finish('D003', 'agent-plan');
  const [first, second, third] = h.dispatchEvents();
  assert.deepEqual(first.skills, [translate]);
  assert.deepEqual(second.skills, [copywriting]);
  assert.equal(Object.hasOwn(third, 'skills'), false, 'a dispatch recorded without the field stores no key');
  assert.equal(Object.hasOwn(third, 'agent'), false);
  const ledger = h.read('agents/execution.md');
  const lineOf = id => ledger.split('\n').find(line => line.includes(id + ' / ')) ?? '';
  assert.match(lineOf('D001'), /skills: translate/);
  assert.match(lineOf('D002'), /skills: copywriting/);
  assert.doesNotMatch(lineOf('D003'), /skills|agent (project|built-in|inherited)/, 'a dispatch without the fields renders as before');
});

test('AC2 a manual-only skill, an unknown skill, a changed hash and an ineligible file are refused and leave the audit untouched', t => {
  const h = routingHarness(t);
  h.writeRepo(skillPath('untracked-skill'), skillText('untracked-skill'));
  const out = h.dp('implementer', 'W-impl').out;
  const attempt = (skills, promptLines) => h.eventFor(out, 'D001', 'W-impl', 'implementer', { skills, promptLines: promptLines ?? skills.map(skill => 'Skill: ' + skill.path) });
  const sketch = name => ({ name, path: skillPath(name), purpose: 'Does ' + name + '.', sha256: lfSha(h.readRepo(skillPath(name))) });
  const refusedManual = h.reject(attempt([sketch('release-notes')]), /skill release-notes is manual-only/);
  assert.match(refusedManual.out, manualOnly, 'the message says why: manual-only');
  h.reject(attempt([{ name: 'nonexistent', path: skillPath('nonexistent'), purpose: 'Not a skill.', sha256: 'a'.repeat(64) }]), /skill nonexistent is not eligible \(missing\)/);
  h.reject(attempt([{ ...h.skillField('translate'), sha256: 'b'.repeat(64) }]), /skill translate changed: its sha256 differs/);
  h.reject(attempt([sketch('broken')]), /skill broken is not eligible \(frontmatter-unparsed\)/);
  h.reject(attempt([sketch('untracked-skill')]), /skill untracked-skill is not eligible \(untracked\)/);
  // A skill whose file changed after routing was read (committed edit): the recorded hash no longer equals the file.
  const stale = h.skillField('translate');
  h.writeRepo(skillPath('translate'), skillText('translate', { description: TRANSLATE_DESCRIPTION, lines: ['user-invocable: true'], body: 'Changed after routing.\n' }));
  h.commit('Change translate');
  h.reject(attempt([stale]), /skill translate changed: its sha256 differs/);
  assert.equal(h.dispatchEvents().length, 0, 'nothing was recorded');
});

test('AC2 shape rules: unique names, at most 8 skills, a canonical path, a purpose of at most 200 characters, and the path must occur in the prompt', t => {
  const skills = {};
  for (let index = 1; index <= 9; index += 1) skills['skill-' + index] = skillText('skill-' + index);
  const h = routingHarness(t, { skills: { ...STANDARD_SKILLS, ...skills } });
  const out = h.dp('implementer', 'W-impl').out;
  const attempt = (list, promptLines) => h.eventFor(out, 'D001', 'W-impl', 'implementer', { skills: list, promptLines: promptLines ?? list.map(skill => 'Skill: ' + skill.path) });
  const translate = h.skillField('translate');
  h.reject(attempt([translate, translate]), /skill names must be unique/);
  h.reject(attempt(Array.from({ length: 9 }, (_, index) => ({ name: 'skill-' + (index + 1), path: skillPath('skill-' + (index + 1)), purpose: 'x', sha256: lfSha(skills['skill-' + (index + 1)]) }))), /skills must list at most 8 skills/);
  h.reject(attempt([{ ...translate, path: '.claude/skills/translate/OTHER.md' }]), /skill translate has the path \.claude\/skills\/translate\/SKILL\.md/);
  h.reject(attempt([{ ...translate, purpose: 'p'.repeat(201) }]), /skill translate has a purpose of at most 200 characters/);
  h.reject(attempt([translate], ['The prompt names no skill file.']), /skill translate: its path \.claude\/skills\/translate\/SKILL\.md must occur in the dispatch prompt/);
  // Control: the same selection with its path in the prompt is accepted, and an empty list ("evaluated, none selected") is a valid record.
  h.dispatch('D001', 'W-impl', 'implementer', { out, skills: [] });
  assert.deepEqual(h.dispatchEvents()[0].skills, []);
  assert.match(h.read('agents/execution.md'), /skills: none selected/);
});

// ---------------------------------------------------------------------------------------------------------------
// Review m2: a skill name is an id, never a git pathspec glob

test('AC1/AC2 a glob-like skill directory name is excluded from routing and refused by the recorder; it never takes another skill\'s git state', t => {
  const h = routingHarness(t);
  // `[tr]anslate` is a legal directory name everywhere, and as an unescaped git pathspec it would match `translate`.
  const glob = '[tr]anslate';
  h.writeRepo(skillPath(glob), skillText('translate', { description: TRANSLATE_DESCRIPTION, lines: ['user-invocable: true'], body: 'A lookalike.\n' }));
  h.commit('Add a glob-like skill directory');
  const { out } = h.routing();
  assert.deepEqual(out.skills.eligible.map(item => item.name).sort(), ['copywriting', 'translate'], 'only id-named skills are eligible, the real translate included');
  const excluded = byPath(out.skills.excluded);
  assert.equal(excluded[skillPath(glob)]?.reason, 'name-invalid', 'the glob-like directory is excluded for its name, not for another file\'s state');
  assert.equal(excluded[skillPath(glob)].name, glob);
  assert.equal(byName(out.skills.eligible).translate.sha256, lfSha(h.readRepo(skillPath('translate'))), 'translate keeps its own hash');
  // The recorder refuses it too (shape or live check), whether or not the name can exist on this file system (`*` cannot on Windows).
  const dispatchOut = h.dp('implementer', 'W-impl').out;
  const attempt = name => h.eventFor(dispatchOut, 'D001', 'W-impl', 'implementer', {
    skills: [{ name, path: skillPath(name), purpose: 'Looks like translate.', sha256: lfSha(h.readRepo(skillPath('translate'))) }], promptLines: ['Skill: ' + skillPath(name)] });
  h.reject(attempt(glob), /a skill name matches/);
  h.reject(attempt('trans*'), /a skill name matches/);
  h.reject(attempt('t?anslate'), /a skill name matches/);
  assert.equal(h.dispatchEvents().length, 0, 'nothing was recorded');
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 (F1): the invocation setting in YAML's other key forms, and fail-closed reading

const front = lines => ['---', 'name: demo', 'description: Does demo.', ...lines, '---', '', 'Body.', ''].join('\n');

test('F001 F1 parseFrontmatter reads quoted keys and keys with spaces or tabs before the colon', () => {
  const parsed = parseFrontmatter(front(['"quoted": one', "'single': two", 'spaced : three', 'tabbed\t: four', '"name": later']));
  assert.equal(parsed.ok, true);
  assert.equal(parsed.values.quoted, 'one');
  assert.equal(parsed.values.single, 'two');
  assert.equal(parsed.values.spaced, 'three');
  assert.equal(parsed.values.tabbed, 'four');
  assert.equal(parsed.values.name, 'demo', 'the first occurrence of a key still wins, in any key form');
});

test('F001 F1 modelInvocation: one column-0 key line with a plain boolean decides; no mention is absent; everything else is undetermined', () => {
  const { modelInvocation } = frontmatter;
  assert.equal(typeof modelInvocation, 'function', 'frontmatter.mjs exports modelInvocation');
  const cases = {
    absent: [[], ['user-invocable: false']],
    true: [['disable-model-invocation: true'], ['disable-model-invocation: True'], ['disable-model-invocation: TRUE'], ['"disable-model-invocation": true'],
      ["'disable-model-invocation': true"], ['disable-model-invocation : true'], ['disable-model-invocation\t:\ttrue'], ['disable-model-invocation: true # manual only'],
      ['disable-model-invocation: true  ']],
    false: [['disable-model-invocation: false'], ['disable-model-invocation: False'], ['disable-model-invocation: FALSE'], ['"disable-model-invocation": false'],
      ['disable-model-invocation : false # model may invoke']],
    undetermined: [
      ['disable-model-invocation: "true"'], ["disable-model-invocation: 'false'"], ['disable-model-invocation: yes'], ['disable-model-invocation: tRue'],
      ['disable-model-invocation:'], ['disable-model-invocation: null'], ['disable-model-invocation: ~'], ['disable-model-invocation:', '  true'],
      ['disable-model-invocation: >', '  true'], ['disable-model-invocation:true'], ['disable-model-invocation: true#x'], ['  disable-model-invocation: true'],
      ['disable-model-invocation: false', 'disable-model-invocation: true'], ['disable-model-invocation: false', '  true'],
      ['? disable-model-invocation', ': true'], ['{disable-model-invocation: true}'], ['"disable-model\\u002dinvocation": true'], ['"disable-model-invocation\\t": true'],
      ['Disable-Model-Invocation: true'], ['notes: see disable-model-invocation below', 'disable-model-invocation: false'], ['x-disable-model-invocation: true'],
      // F001 repair 1 (M2): a merge key can set the flag without spelling it.
      ['<<: {"disable-model\\u002dinvocation": true}'], ['defaults: &d {"disable-model\\u002dinvocation": true}', '<<: *d'],
      ["'<<': *d"], ['"<<" : *d']
    ]
  };
  for (const [expected, list] of Object.entries(cases)) {
    for (const lines of list) assert.equal(modelInvocation(front(lines)), expected, JSON.stringify(lines));
  }
  assert.equal(modelInvocation(front([]).replace('Body.', 'Body mentions disable-model-invocation: true.')), 'absent', 'only frontmatter lines count');
  assert.equal(modelInvocation('---\r\nname: demo\r\n"disable-model-invocation" : true\r\n---\r\n'), 'true', 'CRLF');
  for (const broken of ['', 'name: demo\n', '---\nname: demo\ndisable-model-invocation: false\n']) assert.equal(modelInvocation(broken), 'undetermined', JSON.stringify(broken));
});

test('F001 F1 quoted-key and spaced-key manual-only skills are excluded, further undetermined forms are manual-only-unparsed, ordinary and explicit false stay eligible', t => {
  const skills = {
    ...STANDARD_SKILLS,
    'quoted-key': skillText('quoted-key', { lines: ['"disable-model-invocation": true'] }),
    'single-quoted-key': skillText('single-quoted-key', { lines: ["'disable-model-invocation': true"] }),
    'spaced-key': skillText('spaced-key', { lines: ['disable-model-invocation : true'] }),
    'capital-true': skillText('capital-true', { lines: ['disable-model-invocation: True'] }),
    'next-line': skillText('next-line', { lines: ['disable-model-invocation:', '  true'] }),
    'no-space': skillText('no-space', { lines: ['disable-model-invocation:true'] }),
    'repeated': skillText('repeated', { lines: ['disable-model-invocation: false', 'disable-model-invocation: true'] }),
    'complex-key': skillText('complex-key', { lines: ['? disable-model-invocation', ': true'] }),
    'escaped-key': skillText('escaped-key', { lines: ['"disable-model\\u002dinvocation": true'] }),
    'explicit-false': skillText('explicit-false', { lines: ['disable-model-invocation: false'] }),
    'capital-false': skillText('capital-false', { lines: ['disable-model-invocation: False'] }),
    'quoted-key-false': skillText('quoted-key-false', { lines: ['"disable-model-invocation": false'] }),
    ordinary: skillText('ordinary')
  };
  const h = routingHarness(t, { skills });
  const { out } = h.routing();
  const eligible = byName(out.skills.eligible), excluded = byPath(out.skills.excluded);
  const reasonOf = name => excluded[skillPath(name)]?.reason;
  for (const name of ['quoted-key', 'single-quoted-key', 'spaced-key', 'capital-true']) {
    assert.equal(reasonOf(name), 'manual-only', name);
    assert.ok(!eligible[name], name + ' is not eligible');
  }
  for (const name of ['next-line', 'no-space', 'repeated', 'complex-key', 'escaped-key']) assert.equal(reasonOf(name), 'manual-only-unparsed', name);
  for (const name of ['explicit-false', 'capital-false', 'quoted-key-false', 'ordinary', 'translate', 'copywriting']) {
    assert.ok(eligible[name], name + ' stays eligible');
    assert.equal(eligible[name].sha256, lfSha(skills[name]));
  }
  assert.equal(reasonOf('release-notes'), 'manual-only', 'the plain form is unchanged');
});

// ---------------------------------------------------------------------------------------------------------------
// Follow-up F001 repair 1 (M1): one description rule for agents and skills; forms YAML reads as null count as missing

test('F001 M1 descriptionOf: empty, ~, null/Null/NULL, a comment, and flow, tag, anchor or alias forms are missing; quoted values are unquoted and trimmed', () => {
  const { descriptionOf } = frontmatter;
  assert.equal(typeof descriptionOf, 'function', 'frontmatter.mjs exports descriptionOf');
  for (const raw of [null, undefined, '', '~', 'null', 'Null', 'NULL', '# TODO', '#', 'null # placeholder', '~ # placeholder', '[Compose, UI]', '{a: b}', '!!str Compose',
    '&anchor text', '*alias', '""', "'   '", '"" # TODO', "'' # x", '"   " # x', '"abc', '"Compose" UI']) {
    assert.equal(descriptionOf(raw), null, JSON.stringify(raw));
  }
  assert.equal(descriptionOf('Does demo.'), 'Does demo.');
  assert.equal(descriptionOf('Does demo # with a note'), 'Does demo # with a note', 'a present description keeps its raw text (the purpose is unchanged)');
  assert.equal(descriptionOf('"null"'), 'null', 'a quoted null is text');
  assert.equal(descriptionOf('"Compose UI" # note'), 'Compose UI', 'a comment after a quoted description is dropped');
  assert.equal(descriptionOf("'It''s quoted' # note"), "It's quoted");
  assert.equal(descriptionOf("'# not a comment'"), '# not a comment');
  assert.equal(descriptionOf('nullable values'), 'nullable values');
  assert.equal(descriptionOf('A folded description.'), 'A folded description.');
});

test('F001 M1 a skill whose description YAML reads as null, or is a flow or tag form, is excluded as description-missing; a quoted "null" stays eligible', t => {
  const forms = { 'tilde-description': '~', 'null-description': 'null', 'upper-null': 'NULL', 'todo-description': '# TODO', 'flow-description': '[Translate, copy]',
    'tag-description': '!!str Translate' };
  const skills = { ...STANDARD_SKILLS, ...Object.fromEntries(Object.entries(forms).map(([name, raw]) => [name, skillText(name, { description: raw })])),
    'quoted-null': skillText('quoted-null', { description: '"null"' }) };
  const h = routingHarness(t, { skills });
  const { out } = h.routing();
  const eligible = byName(out.skills.eligible), excluded = byPath(out.skills.excluded);
  for (const name of Object.keys(forms)) assert.equal(excluded[skillPath(name)]?.reason, 'description-missing', name);
  assert.equal(eligible['quoted-null']?.purpose, 'null');
  assert.deepEqual(out.skills.eligible.map(item => item.name), ['copywriting', 'quoted-null', 'translate']);
  assert.equal(eligible.translate.purpose, TRANSLATE_DESCRIPTION);
  assert.equal(eligible.copywriting.purpose, COPYWRITING_PURPOSE);
});
