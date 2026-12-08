// Step 8 (criteria 1 and 2): the shipped permission profile tools/cli/permission-profile.v1.json.
// Fixture checks only: nothing here touches Claude settings, a Claude session, a service or the network.
//  - the shipped rules equal a frozen copy of the owner-reviewed lists (task evidence/001: 21 allow, 93 deny, 39 ask, in order);
//  - the file holds no settings keys other than the three rule lists (no defaultMode, additionalDirectories, bypass, sandbox, env, hooks);
//  - no path-scoped Read/Edit/Write rules and no user-specific path segments;
//  - Bash and PowerShell deny/ask rules of the named command families come in pairs with identical specifier text;
//  - every rule is syntactically valid and every group has a reason;
//  - the file is listed in package.json `files`, packed by npm and part of the release tarball.
import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO, buildRelease, importProduct, packageFiles, tarballEntries } from './kordrun-fixtures.mjs';

const PROFILE_REL = 'tools/cli/permission-profile.v1.json';
const PROFILE_FILE = join(REPO, ...PROFILE_REL.split('/'));
const readProfileFile = () => JSON.parse(readFileSync(PROFILE_FILE, 'utf8'));
const LISTS = ['allow', 'deny', 'ask'];

// Frozen copy of the owner's reviewed rules (docs/tasks is not packaged, so the test embeds them). Order matters.
const FROZEN_ALLOW = [
  "Bash",
  "PowerShell",
  "Read",
  "Edit",
  "Write",
  "NotebookEdit",
  "Glob",
  "Grep",
  "WebFetch",
  "WebSearch",
  "Skill",
  "mcp__claude-in-chrome",
  "Agent",
  "SendMessage",
  "ToolSearch",
  "TaskStop",
  "Monitor",
  "ListMcpResourcesTool",
  "ReadMcpResourceTool",
  "ReadMcpResourceDirTool",
  "mcp__claude-vscode__getDiagnostics",
];
const FROZEN_DENY = [
  "Bash(ssh)",
  "Bash(ssh *)",
  "PowerShell(ssh)",
  "PowerShell(ssh *)",
  "Bash(scp)",
  "Bash(scp *)",
  "PowerShell(scp)",
  "PowerShell(scp *)",
  "Bash(sftp)",
  "Bash(sftp *)",
  "PowerShell(sftp)",
  "PowerShell(sftp *)",
  "Bash(rsync)",
  "Bash(rsync *)",
  "PowerShell(rsync)",
  "PowerShell(rsync *)",
  "Bash(git reset --hard*)",
  "Bash(git * reset --hard*)",
  "PowerShell(git reset --hard*)",
  "PowerShell(git * reset --hard*)",
  "Bash(git clean -*f*)",
  "Bash(git * clean -*f*)",
  "PowerShell(git clean -*f*)",
  "PowerShell(git * clean -*f*)",
  "Bash(git push -f*)",
  "Bash(git push * -f*)",
  "Bash(git push *--force*)",
  "Bash(git push * +*)",
  "Bash(git push *--delete*)",
  "Bash(git push * -d *)",
  "Bash(git push * :*)",
  "Bash(git push *--mirror*)",
  "Bash(git push *--prune*)",
  "Bash(git * push *--force*)",
  "Bash(git * push * -f*)",
  "PowerShell(git push -f*)",
  "PowerShell(git push * -f*)",
  "PowerShell(git push *--force*)",
  "PowerShell(git push * +*)",
  "PowerShell(git push *--delete*)",
  "PowerShell(git push * -d *)",
  "PowerShell(git push * :*)",
  "PowerShell(git push *--mirror*)",
  "PowerShell(git push *--prune*)",
  "PowerShell(git * push *--force*)",
  "PowerShell(git * push * -f*)",
  "Bash(git reflog expire*)",
  "Bash(git reflog delete*)",
  "Bash(git filter-branch*)",
  "Bash(git filter-repo*)",
  "Bash(git gc --prune=now*)",
  "PowerShell(git reflog expire*)",
  "PowerShell(git reflog delete*)",
  "PowerShell(git filter-branch*)",
  "PowerShell(git filter-repo*)",
  "PowerShell(git gc --prune=now*)",
  "Bash(rm -rf /)",
  "Bash(rm -rf / *)",
  "Bash(rm -rf ~)",
  "Bash(rm -rf ~/)",
  "Bash(rm -rf ~ *)",
  "Bash(rm -rf $HOME*)",
  "Bash(rm -rf /c)",
  "Bash(rm -rf /c/)",
  "Bash(rm -rf C:)",
  "Bash(rm -rf C:/)",
  "Bash(rm -rf .)",
  "Bash(rm -rf ..)",
  "Bash(rm -rf --no-preserve-root*)",
  "PowerShell(Remove-Item C:\\ *)",
  "PowerShell(Remove-Item C:/ *)",
  "PowerShell(Remove-Item ~ *)",
  "PowerShell(Remove-Item $HOME *)",
  "PowerShell(Remove-Item $env:USERPROFILE *)",
  "Bash(mkfs*)",
  "Bash(dd *of=*)",
  "Bash(shred *)",
  "Bash(format *)",
  "Bash(diskpart*)",
  "Bash(cipher /w*)",
  "PowerShell(format *)",
  "PowerShell(diskpart*)",
  "PowerShell(cipher /w*)",
  "PowerShell(Format-Volume*)",
  "PowerShell(Clear-Disk*)",
  "PowerShell(Initialize-Disk*)",
  "PowerShell(Remove-Partition*)",
  "Bash(npm publish*)",
  "PowerShell(npm publish*)",
  "Bash(npm unpublish*)",
  "PowerShell(npm unpublish*)",
  "Bash(gh repo delete*)",
  "PowerShell(gh repo delete*)",
];
const FROZEN_ASK = [
  "Bash(rm -r*)",
  "Bash(rm -fr*)",
  "Bash(rm -R*)",
  "Bash(rm * -r*)",
  "Bash(rmdir /s*)",
  "PowerShell(Remove-Item *-Recurse*)",
  "PowerShell(rm *-r*)",
  "PowerShell(rmdir /s*)",
  "Bash(git checkout -- *)",
  "Bash(git checkout .)",
  "Bash(git checkout -f*)",
  "Bash(git restore *)",
  "Bash(git switch -f*)",
  "Bash(git switch --discard-changes*)",
  "Bash(git stash drop*)",
  "Bash(git stash clear*)",
  "Bash(git branch -D *)",
  "Bash(git worktree remove --force*)",
  "PowerShell(git checkout -- *)",
  "PowerShell(git checkout .)",
  "PowerShell(git checkout -f*)",
  "PowerShell(git restore *)",
  "PowerShell(git switch -f*)",
  "PowerShell(git switch --discard-changes*)",
  "PowerShell(git stash drop*)",
  "PowerShell(git stash clear*)",
  "PowerShell(git branch -D *)",
  "PowerShell(git worktree remove --force*)",
  "Bash(gh release delete*)",
  "Bash(gh issue delete*)",
  "Bash(gh api *-X DELETE*)",
  "Bash(gh api *--method DELETE*)",
  "PowerShell(gh release delete*)",
  "PowerShell(gh issue delete*)",
  "PowerShell(gh api *-X DELETE*)",
  "PowerShell(gh api *--method DELETE*)",
  "Bash(reg delete*)",
  "PowerShell(reg delete*)",
  "PowerShell(Remove-ItemProperty*)",
];

const FROZEN = { allow: FROZEN_ALLOW, deny: FROZEN_DENY, ask: FROZEN_ASK };
const flatten = (profile, list) => profile.groups.filter(group => group.list === list).flatMap(group => group.rules);
const allRules = profile => LISTS.flatMap(list => flatten(profile, list).map(rule => ({ list, rule })));

// The independent syntax check: a bare tool name, Tool(specifier) with one balanced pair, or an mcp__ rule without parentheses.
function syntaxProblem(rule) {
  if (typeof rule !== 'string' || rule === '') return 'not a non-empty string';
  if (rule !== rule.trim()) return 'leading or trailing whitespace';
  if (/^mcp__[A-Za-z0-9_.*-]+$/.test(rule)) return null;
  if (/^mcp__/.test(rule)) return 'mcp__ rule with parentheses or invalid characters';
  if (/^[A-Za-z][A-Za-z0-9_-]*$/.test(rule)) return null;
  const match = /^([A-Za-z][A-Za-z0-9_-]*)\((.+)\)$/s.exec(rule);
  if (!match) return 'not Tool or Tool(specifier)';
  let depth = 0;
  for (const char of match[2]) {
    if (char === '(') depth += 1;
    if (char === ')') depth -= 1;
    if (depth < 0) return 'unbalanced parentheses';
  }
  return depth === 0 ? null : 'unbalanced parentheses';
}

test('criterion 1: the frozen copy has the reviewed counts (21 allow, 93 deny, 39 ask) and no duplicates', () => {
  assert.equal(FROZEN_ALLOW.length, 21);
  assert.equal(FROZEN_DENY.length, 93);
  assert.equal(FROZEN_ASK.length, 39);
  for (const list of LISTS) assert.equal(new Set(FROZEN[list]).size, FROZEN[list].length, list + ' has duplicates in the reviewed copy');
});

test('criterion 1: the shipped profile, flattened per list, equals the reviewed lists rule for rule in order', () => {
  const profile = readProfileFile();
  for (const list of LISTS) assert.deepEqual(flatten(profile, list), FROZEN[list], list + ' list differs from the reviewed rules');
  assert.equal(allRules(profile).length, 21 + 93 + 39);
});

test('criterion 1: loadProfile exposes the same rules, a version, a sha256 over the LF-normalised text and each rule\'s group', async () => {
  const { loadProfile } = await importProduct('tools/cli/permissions-settings.mjs');
  const loaded = await loadProfile(REPO);
  const file = readProfileFile();
  assert.equal(loaded.version, file.profile_version);
  assert.match(loaded.sha256, /^[0-9a-f]{64}$/);
  const lf = readFileSync(PROFILE_FILE, 'utf8').replace(/\r\n/g, '\n');
  assert.equal(loaded.sha256, createHash('sha256').update(Buffer.from(lf, 'utf8')).digest('hex'));
  for (const list of LISTS) assert.deepEqual(loaded.rules.filter(item => item.list === list).map(item => item.rule), FROZEN[list]);
  const groupIds = new Set(file.groups.map(group => group.id));
  for (const item of loaded.rules) assert.ok(groupIds.has(item.group), 'rule ' + item.rule + ' names an unknown group ' + item.group);
});

test('criterion 1: the file holds only the documented top-level and group keys, and no settings keys other than rule lists', () => {
  const profile = readProfileFile();
  assert.equal(profile.schema_version, 1);
  assert.equal(typeof profile.profile_version, 'string');
  assert.ok(profile.profile_version.length > 0);
  assert.equal(typeof profile.source, 'string');
  assert.deepEqual(Object.keys(profile).sort(), ['groups', 'profile_version', 'schema_version', 'source']);
  const forbidden = /^(defaultMode|additionalDirectories|env|hooks|sandbox|permissions|allowManaged\w*|disableBypassPermissionsMode|disableAutoMode|denyInsteadOfPrompting|apiKeyHelper|otelHeadersHelper|bypass\w*|skipDangerousModePermissionPrompt)$/i;
  const seen = [];
  const visit = (value, path) => {
    if (Array.isArray(value)) return value.forEach((item, index) => visit(item, path + '[' + index + ']'));
    if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) { seen.push(path + '.' + key); assert.ok(!forbidden.test(key), 'forbidden key ' + path + '.' + key); visit(item, path + '.' + key); }
  };
  visit(profile, '$');
  assert.ok(seen.length > 0);
  assert.ok(Array.isArray(profile.groups) && profile.groups.length > 0);
  const ids = new Set();
  for (const group of profile.groups) {
    assert.deepEqual(Object.keys(group).sort(), ['id', 'list', 'reason', 'rules'], 'group keys');
    assert.match(group.id, /^[a-z][a-z0-9-]*$/);
    assert.ok(!ids.has(group.id), 'duplicate group id ' + group.id);
    ids.add(group.id);
    assert.ok(LISTS.includes(group.list), 'group ' + group.id + ' list');
    assert.ok(Array.isArray(group.rules) && group.rules.length > 0, 'group ' + group.id + ' has rules');
    assert.ok(group.rules.every(rule => typeof rule === 'string'));
  }
  // The profile text itself must not smuggle in a bypass or sandbox switch under another name.
  const text = readFileSync(PROFILE_FILE, 'utf8');
  for (const word of ['bypassPermissions', 'defaultMode', 'additionalDirectories', 'sandbox', 'dangerously']) assert.ok(!text.includes(word), 'the profile mentions ' + word);
});

test('criterion 1: every group has a reason (a non-empty sentence)', () => {
  for (const group of readProfileFile().groups) {
    assert.equal(typeof group.reason, 'string', group.id);
    assert.ok(group.reason.trim().length >= 10, 'group ' + group.id + ' has no real reason');
    assert.ok(!/^\s|\s$/.test(group.reason), group.id + ' reason has outer whitespace');
  }
});

test('criterion 1: no rule appears twice in the profile, and no rule sits in two lists', () => {
  const profile = readProfileFile();
  const all = allRules(profile).map(item => item.rule);
  assert.equal(new Set(all).size, all.length, 'a rule is listed twice (within or across lists)');
});

test('criterion 1: no path-scoped Read, Edit or Write rules and no user-specific path segments', () => {
  const profile = readProfileFile();
  for (const { list, rule } of allRules(profile)) {
    assert.ok(!/^(Read|Edit|Write|NotebookEdit|MultiEdit)\(/.test(rule), list + ' rule ' + rule + ' is path-scoped');
    assert.ok(!/(^|[^A-Za-z])Users[\\/]/.test(rule), list + ' rule ' + rule + ' has a Users segment');
    assert.ok(!/(^|[^A-Za-z0-9])\/home\//.test(rule), list + ' rule ' + rule + ' has a /home/ segment');
    assert.ok(!/AppData|\.claude|OneDrive/i.test(rule), list + ' rule ' + rule + ' names a machine-specific folder');
  }
  // The six personal Read(~/...) allows and additionalDirectories of the owner stay out of the shipped profile.
  assert.deepEqual(flatten(profile, 'allow').filter(rule => rule.includes('(')), []);
});

test('criterion 1: git, gh, npm, ssh, scp, sftp, rsync, reg, format, diskpart and cipher deny/ask rules come as Bash and PowerShell pairs with identical specifier text', () => {
  const profile = readProfileFile();
  const families = new Set(['git', 'gh', 'npm', 'ssh', 'scp', 'sftp', 'rsync', 'reg', 'format', 'diskpart', 'cipher']);
  for (const list of ['deny', 'ask']) {
    const rules = flatten(profile, list);
    const specifiers = tool => new Set(rules.filter(rule => rule.startsWith(tool + '(')).map(rule => rule.slice(tool.length + 1, -1)));
    const bash = specifiers('Bash'), powershell = specifiers('PowerShell');
    const family = specifier => /^[A-Za-z][A-Za-z0-9-]*/.exec(specifier)?.[0].toLowerCase();
    for (const specifier of bash) if (families.has(family(specifier))) assert.ok(powershell.has(specifier), list + ' Bash(' + specifier + ') has no PowerShell twin');
    for (const specifier of powershell) if (families.has(family(specifier))) assert.ok(bash.has(specifier), list + ' PowerShell(' + specifier + ') has no Bash twin');
  }
  // The pairing check must be able to fail: the families are really present.
  const deny = flatten(profile, 'deny');
  for (const name of ['ssh', 'scp', 'sftp', 'rsync', 'git reset --hard*', 'npm publish*', 'gh repo delete*', 'diskpart*', 'cipher /w*']) {
    assert.ok(deny.some(rule => rule.startsWith('Bash(' + name)) && deny.some(rule => rule.startsWith('PowerShell(' + name)), name + ' pair is missing');
  }
});

test('criterion 1: every rule string passes the independent syntax check and validateRule', async () => {
  const { validateRule } = await importProduct('tools/cli/permissions-settings.mjs');
  for (const { list, rule } of allRules(readProfileFile())) {
    assert.equal(syntaxProblem(rule), null, list + ' rule ' + rule);
    assert.equal(validateRule(rule), null, 'validateRule rejected ' + rule);
  }
});

test('criterion 1: validateRule accepts valid shapes and reports a problem for malformed ones (the check can fail)', async () => {
  const { validateRule } = await importProduct('tools/cli/permissions-settings.mjs');
  for (const good of ['Bash', 'PowerShell', 'mcp__server', 'mcp__claude-vscode__getDiagnostics', 'Bash(git status)', 'Bash(rm -rf $HOME*)', 'WebFetch(domain:example.com)', 'PowerShell(Remove-Item C:\\ *)']) {
    assert.equal(validateRule(good), null, good);
  }
  for (const bad of ['', ' ', ' Bash', 'Bash ', 'Bash(', 'Bash(x', 'Bash)', '(x)', 'Bash (x)', 'Ba sh', 'mcp__server(x)', 'Bash(x))', 'Bash((x)', null, undefined, 5, {}, ['Bash']]) {
    const problem = validateRule(bad);
    assert.ok(problem !== null && problem !== undefined && problem !== false, 'validateRule accepted ' + JSON.stringify(bad));
    assert.ok(syntaxProblem(bad) !== null, 'the independent check also accepted ' + JSON.stringify(bad));
  }
});

test('criterion 1: loadProfile refuses a profile file that is not valid (profile-invalid), without reading outside the package root', async t => {
  const { loadProfile } = await importProduct('tools/cli/permissions-settings.mjs');
  const { mkdirSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const root = mkdtempSync(join(tmpdir(), 'kordrun-profile-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'tools', 'cli'), { recursive: true });
  const file = join(root, 'tools', 'cli', 'permission-profile.v1.json');
  const good = readProfileFile();
  const variants = {
    'invalid JSON': '{ "schema_version": 1, ',
    'unknown schema_version': JSON.stringify({ ...good, schema_version: 2 }),
    'a group without a reason': JSON.stringify({ ...good, groups: good.groups.map((group, index) => (index === 0 ? { id: group.id, list: group.list, rules: group.rules } : group)) }),
    'a malformed rule': JSON.stringify({ ...good, groups: [{ id: 'x', list: 'deny', reason: 'A reason that is long enough.', rules: ['Bash('] }] }),
    'an unknown list': JSON.stringify({ ...good, groups: [{ id: 'x', list: 'permit', reason: 'A reason that is long enough.', rules: ['Bash'] }] }),
    'a duplicate rule': JSON.stringify({ ...good, groups: [{ id: 'x', list: 'deny', reason: 'A reason that is long enough.', rules: ['Bash(ssh)', 'Bash(ssh)'] }] }),
    'a defaultMode key': JSON.stringify({ ...good, defaultMode: 'bypassPermissions' }),
  };
  for (const [name, text] of Object.entries(variants)) {
    writeFileSync(file, text);
    await assert.rejects(async () => loadProfile(root), error => error?.reason === 'profile-invalid', name + ' must be refused as profile-invalid');
  }
  writeFileSync(file, JSON.stringify(good));
  const loaded = await loadProfile(root);
  assert.equal(loaded.rules.length, 153);
});

// ---------------------------------------------------------------------------------------------------
// Criterion 2: packaging
// ---------------------------------------------------------------------------------------------------
test('criterion 2: package.json files lists the profile explicitly (tools/cli/*.mjs does not match a .json file)', () => {
  const pkg = JSON.parse(readFileSync(join(REPO, 'package.json'), 'utf8'));
  assert.ok(pkg.files.includes(PROFILE_REL), 'package.json files must list ' + PROFILE_REL);
  assert.equal(pkg.private, true, 'private stays true');
  for (const hook of ['preinstall', 'install', 'postinstall', 'prepare']) assert.equal(pkg.scripts?.[hook], undefined);
});

test('criterion 2: npm packs the profile, and packs no settings or permission record file', () => {
  const files = packageFiles();
  assert.ok(files.includes(PROFILE_REL), 'npm pack --dry-run does not list ' + PROFILE_REL);
  for (const name of ['tools/cli/permissions-settings.mjs', 'tools/cli/permissions.mjs']) assert.ok(files.includes(name), name + ' is packed');
  for (const name of files) {
    // The inactive Dayflow template settings (templates/dayflow/.claude/settings.json) have always shipped; user settings never.
    assert.ok(!/(^|\/)settings(\.local)?\.json$/.test(name) || name === 'templates/dayflow/.claude/settings.json', 'a settings file is packed: ' + name);
    assert.ok(!/(^|\/)permissions\/[0-9a-f]{16}\.json$/.test(name), 'a permission record is packed: ' + name);
  }
});

test('criterion 2: the release tarball contains the profile unchanged and no settings or permission record file', async () => {
  buildRelease('base');
  const entries = await tarballEntries('base');
  const names = [...entries.keys()].map(name => name.replace(/^package\//, ''));
  assert.ok(names.includes(PROFILE_REL), 'the release tarball does not contain ' + PROFILE_REL);
  const packed = entries.get('package/' + PROFILE_REL) ?? entries.get(PROFILE_REL);
  assert.equal(createHash('sha256').update(packed).digest('hex'), createHash('sha256').update(readFileSync(PROFILE_FILE)).digest('hex'), 'the packed profile differs from the checkout');
  for (const name of names) {
    assert.ok(!/(^|\/)settings(\.local)?\.json$/.test(name) || name === 'templates/dayflow/.claude/settings.json', 'a settings file is in the release: ' + name);
    assert.ok(!/(^|\/)permissions\/[0-9a-f]{16}\.json$/.test(name), 'a permission record is in the release: ' + name);
  }
});
