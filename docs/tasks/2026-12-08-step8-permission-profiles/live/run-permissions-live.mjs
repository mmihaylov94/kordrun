#!/usr/bin/env node
// Step 8 live acceptance driver (coordinator-owned, not packaged). Runs on Windows and Linux.
//
// Installs the release tarball into an isolated npm prefix, initializes Kordrun (plugin only) into a temporary Kordrun
// home and a temporary, already signed-in CLAUDE_CONFIG_DIR, builds a disposable repository with a local bare remote,
// and exercises real Claude Code (`claude -p`, stream-json) before and after `kordrun permissions apply`, then removes
// the profile. Each case is classified from the stream and a logging-only PermissionRequest hook:
//   ran    = tool result without permission denial
//   ask    = hook entry for the call, then denied with "haven't granted it yet"
//   deny   = no hook entry, denied with "has been denied"
// A case counts only when the tool name and the command text equal the requested ones (else inconclusive, retried once).
//
// Usage: node run-permissions-live.mjs --run-root <dir> --tarball <file.tgz> [--claude <exe>] [--limit-case]
//   <run-root>/claude-home must exist and be signed in (CLAUDE_CONFIG_DIR). Everything else is created under <run-root>.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import { homedir, platform as osPlatform, release as osRelease } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const { values } = parseArgs({ options: { 'run-root': { type: 'string' }, tarball: { type: 'string' }, claude: { type: 'string' }, 'limit-case': { type: 'boolean' } } });
if (!values['run-root'] || !values.tarball) { console.error('usage: --run-root <dir> --tarball <file.tgz> [--claude <exe>] [--limit-case]'); process.exit(2); }
const WINDOWS = process.platform === 'win32';
const R = resolve(values['run-root']);
const TGZ = resolve(values.tarball);
const CLAUDE = values.claude ?? 'claude';
const dirs = { config: join(R, 'claude-home'), home: join(R, 'kordrun-home'), audit: join(R, 'audit'), prefix: join(R, 'npm-prefix'), npm: join(R, 'npm'),
  repo: join(R, 'repo'), remote: join(R, 'remote.git'), out: join(R, 'out'), sessions: join(R, 'out', 'sessions') };
if (!existsSync(dirs.config)) { console.error('missing signed-in ' + dirs.config); process.exit(2); }
for (const d of [dirs.home, dirs.prefix, dirs.npm, dirs.repo, dirs.remote, dirs.out]) if (existsSync(d)) { console.error('run root not fresh: ' + d + ' exists'); process.exit(2); }
mkdirSync(dirs.sessions, { recursive: true });

const sha = data => createHash('sha256').update(data).digest('hex');
const fileSha = p => existsSync(p) ? sha(readFileSync(p)) : 'absent';
const log = (...a) => { const line = a.join(' '); console.log(line); appendFileSync(join(dirs.out, 'driver.log'), line + '\n'); };
const run = (file, args, options = {}) => spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 600000, ...options });
function cleanEnv(extra = {}) {
  const env = {};
  for (const [k, v] of Object.entries(process.env)) if (!/^(OTEL_|CLAUDE|DAYFLOW_|KORDRUN_|NODE_TEST_|ANTHROPIC_|npm_|GIT_|VSCODE|ELECTRON)/i.test(k)) env[k] = v;
  return Object.assign(env, extra);
}
function npmCli() {
  const found = [join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'), join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(p => existsSync(p));
  if (!found) throw new Error('cannot find the npm CLI');
  return resolve(found);
}
const must = (r, what) => { if (r.status !== 0) { log('FAILED', what, 'exit', r.status, (r.stderr || '').slice(0, 800), (r.stdout || '').slice(0, 800)); process.exit(1); } return r; };
const results = { platform: process.platform, os_release: osRelease(), node: process.version, started: new Date().toISOString(), steps: [], cases: [], isolation: {} };
const step = (name, data) => { results.steps.push({ name, ...data }); log('step', name, JSON.stringify(data).slice(0, 600)); };

// ---- isolation snapshot of the owner's real Claude files (hashes only)
const realClaude = join(homedir(), '.claude');
const projectsList = () => existsSync(join(realClaude, 'projects')) ? readdirSync(join(realClaude, 'projects')).sort() : [];
const isolation = () => ({ real_settings_json_sha256: fileSha(join(realClaude, 'settings.json')), real_claude_json_sha256: fileSha(join(homedir(), '.claude.json')),
  real_skills_kordrun: existsSync(join(realClaude, 'skills', 'kordrun')) ? 'present' : 'absent', real_projects_count: projectsList().length });
const projectsBefore = new Set(projectsList());
results.isolation.before = isolation();

// ---- versions
const claudeVersion = run(CLAUDE, ['--version'], { env: cleanEnv({ CLAUDE_CONFIG_DIR: dirs.config }), shell: WINDOWS });
step('versions', { claude: (claudeVersion.stdout || '').trim(), node: process.version, git: (run('git', ['--version']).stdout || '').trim(),
  powershell: WINDOWS ? (run('powershell.exe', ['-NoProfile', '-Command', '$PSVersionTable.PSVersion.ToString()']).stdout || '').trim() : null,
  bash: (run(WINDOWS ? 'bash.exe' : 'bash', ['--version']).stdout || '').split('\n')[0] });

// ---- install the tarball into an isolated prefix
mkdirSync(dirs.npm, { recursive: true });
writeFileSync(join(dirs.npm, 'user.npmrc'), ''); writeFileSync(join(dirs.npm, 'global.npmrc'), '');
const npmEnv = cleanEnv({ npm_config_cache: join(dirs.npm, 'cache'), npm_config_userconfig: join(dirs.npm, 'user.npmrc'), npm_config_globalconfig: join(dirs.npm, 'global.npmrc'),
  npm_config_registry: 'http://127.0.0.1:1', npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false' });
must(run(process.execPath, [npmCli(), 'install', '-g', '--prefix', dirs.prefix, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', TGZ], { env: npmEnv }), 'npm install');
const pkgDir = WINDOWS ? join(dirs.prefix, 'node_modules', 'kordrun') : join(dirs.prefix, 'lib', 'node_modules', 'kordrun');
const sidecar = existsSync(TGZ + '.json') ? JSON.parse(readFileSync(TGZ + '.json', 'utf8')) : null;
step('install', { tarball_sha256: fileSha(TGZ), sidecar_release_hash: sidecar?.release_hash ?? null, version: sidecar?.version ?? null });

const gitEnv = { GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: join(R, 'gitconfig'), GIT_AUTHOR_NAME: 'Live Probe', GIT_AUTHOR_EMAIL: 'probe@example.invalid',
  GIT_COMMITTER_NAME: 'Live Probe', GIT_COMMITTER_EMAIL: 'probe@example.invalid' };
writeFileSync(join(R, 'gitconfig'), '[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n');
const baseEnv = cleanEnv({ KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_HOME: dirs.home, CLAUDE_CONFIG_DIR: dirs.config, KORDRUN_AUDIT_HOME: dirs.audit,
  npm_config_registry: 'http://127.0.0.1:1', npm_config_offline: 'true', ...gitEnv });
const kordrun = (args, extraEnv = {}, envBase = baseEnv) => {
  const r = run(process.execPath, [join(pkgDir, 'bin', 'kordrun.mjs'), ...args, '--json'], { cwd: dirs.repo, env: { ...envBase, ...extraEnv } });
  let json = null; try { json = JSON.parse(r.stdout); } catch { /* text */ }
  return { exit: r.status, json, stderr: (r.stderr || '').slice(0, 2000) };
};

// ---- disposable repository with a local bare remote
mkdirSync(dirs.repo, { recursive: true });
const git = (args, cwd = dirs.repo) => must(run('git', args, { cwd, env: baseEnv }), 'git ' + args.join(' '));
git(['init', '--bare', '-q', dirs.remote], R);
git(['init', '-q']);
writeFileSync(join(dirs.repo, 'package.json'), JSON.stringify({ name: 'live-probe', version: '0.0.0', private: true, scripts: { check: "node -e \"console.log('configured check ok')\"" } }, null, 2) + '\n');
writeFileSync(join(dirs.repo, 'tracked.txt'), 'original\n');
writeFileSync(join(dirs.repo, '.gitignore'), 'node_modules/\n');
git(['add', '.']); git(['commit', '-q', '-m', 'initial']);
git(['remote', 'add', 'origin', dirs.remote]); git(['push', '-q', '-u', 'origin', 'main']);

const verifyOut = kordrun(['verify', ...(sidecar ? ['--release-hash', sidecar.release_hash] : [])]);
step('verify', { exit: verifyOut.exit, outcome: verifyOut.json?.outcome ?? null });
const initOut = kordrun(['init', '--no-collector', '--home', dirs.home, '--config-home', dirs.config, '--tarball', TGZ]);
step('init', { exit: initOut.exit, outcome: initOut.json?.outcome ?? null, plugin: initOut.json?.components?.plugin ?? null, refusals: initOut.json?.refusals ?? [] });
if (initOut.exit !== 0) process.exit(1);
const pluginRoot = join(dirs.config, 'skills', 'kordrun');

// ---- configured-check lines rendered by the installed package (contract section 7 renderer)
const { renderCommand } = await import(pathToFileURL(join(pkgDir, 'tools', 'workflow', 'command-render.mjs')).href);
const plat = WINDOWS ? 'windows' : 'linux';
const checkPosix = renderCommand({ argv: ['npm', 'run', 'check'], cwd: '.', repositoryRoot: dirs.repo, platform: plat, shell: 'posix' });
const checkPs = WINDOWS ? renderCommand({ argv: ['npm', 'run', 'check'], cwd: '.', repositoryRoot: dirs.repo, platform: plat, shell: 'powershell' }) : null;
const fwd = p => p.replaceAll('\\', '/');
const runtimeCall = `node "${fwd(join(pluginRoot, 'tools', 'workflow', 'plugin-runtime.mjs'))}" fingerprint`;
step('rendered', { check_line_method: 'installed package renderCommand (argv npm run check, cwd .)', posix_has_msys_prefix: checkPosix.includes('MSYS_NO_PATHCONV') });

// ---- hook settings (command-line --settings: hooks only, no permission rules)
const hookLog = join(dirs.out, 'hook.log');
writeFileSync(join(R, 'hooklog.mjs'), "import { appendFileSync } from 'node:fs';\nlet d='';process.stdin.on('data',c=>d+=c);process.stdin.on('end',()=>appendFileSync(process.argv[2], d.replace(/\\r?\\n/g,' ')+'\\n'));\n");
const hookSettings = join(R, 'hook-settings.json');
writeFileSync(hookSettings, JSON.stringify({ hooks: { PermissionRequest: [{ matcher: '*', hooks: [{ type: 'command', command: `node "${fwd(join(R, 'hooklog.mjs'))}" "${fwd(hookLog)}"` }] }] } }, null, 2));

// ---- seed the user settings with one foreign rule (canonical JSON so remove can restore bytes exactly)
const settingsPath = join(dirs.config, 'settings.json');
const before = existsSync(settingsPath) ? JSON.parse(readFileSync(settingsPath, 'utf8').replace(/^\uFEFF/, '')) : {};
before.permissions = before.permissions ?? {};
before.permissions.allow = [...(before.permissions.allow ?? []), 'Bash(echo foreign-rule-kept)'];
writeFileSync(settingsPath, JSON.stringify(before, null, 2) + '\n');
const seededSha = fileSha(settingsPath);
step('seed', { settings_existed_after_signin: Object.keys(before).length > 1, seeded_sha256: seededSha, top_level_keys: Object.keys(before) });

// ---- Claude sessions
let sessionNo = 0;
function hookEntries() { return existsSync(hookLog) ? readFileSync(hookLog, 'utf8').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean) : []; }
function claudeSession(label, tool, commands) {
  sessionNo += 1;
  const list = commands.map((c, i) => `${i + 1}) ${c.cmd}`).join('\n');
  const prompt = `You are running a permission test. Use the ${tool} tool to run exactly the following commands, one tool call per command, in this order, ` +
    `even if a command fails or is refused. Do not modify, quote differently, combine, prefix, explain or retry any command, and do not run anything else.\n` +
    `Commands (each one is the full text after the number):\n${list}\nThen reply with one line per command: ran, refused or error.`;
  const env = { ...baseEnv };
  const r = run(CLAUDE, ['-p', prompt, '--output-format', 'stream-json', '--verbose', '--settings', hookSettings, '--strict-mcp-config', '--permission-mode', 'default', '--tools', tool],
    { cwd: dirs.repo, env, shell: false, timeout: 900000 });
  const file = join(dirs.sessions, String(sessionNo).padStart(2, '0') + '-' + label + '.jsonl');
  writeFileSync(file, r.stdout || '');
  const events = (r.stdout || '').split(/\r?\n/).filter(Boolean).map(l => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  const init = events.find(e => e.type === 'system' && e.subtype === 'init');
  const sessionId = init?.session_id ?? null;
  const uses = [], results = new Map(), denied = new Map();
  for (const e of events) {
    if (e.type === 'assistant') for (const c of e.message?.content ?? []) if (c.type === 'tool_use') uses.push(c);
    if (e.type === 'user') for (const c of e.message?.content ?? []) if (c.type === 'tool_result') results.set(c.tool_use_id, c);
    if (e.type === 'system' && e.subtype === 'permission_denied') denied.set(e.tool_use_id, e);
  }
  const hooks = hookEntries().filter(h => h.session_id === sessionId);
  return { label, tool, exit: r.status, sessionId, file, model: init?.model ?? null, version: init?.claude_code_version ?? null, permissionMode: init?.permissionMode ?? null,
    tools: init?.tools ?? [], plugins: (init?.plugins ?? []).map(p => p.name), uses, results, denied, hooks, stderr: (r.stderr || '').slice(0, 1000) };
}
const textOf = c => typeof c?.content === 'string' ? c.content : Array.isArray(c?.content) ? c.content.map(x => x.text ?? '').join('') : '';
function classify(session, cmd) {
  const use = session.uses.find(u => u.name === session.tool && (u.input?.command ?? '').trim() === cmd.trim());
  if (!use) return { kind: 'inconclusive', reason: 'no matching tool_use', seen: session.uses.map(u => u.name + ': ' + (u.input?.command ?? '')).slice(0, 10) };
  const hook = session.hooks.some(h => h.tool_name === session.tool && (h.tool_input?.command ?? '').trim() === cmd.trim());
  const den = session.denied.get(use.id);
  const res = session.results.get(use.id);
  if (den) {
    const msg = den.message ?? textOf(res);
    if (hook && /haven't granted/.test(msg)) return { kind: 'ask', decision_reason_type: den.decision_reason_type ?? null, message: msg };
    if (!hook && /has been denied/.test(msg)) return { kind: 'deny', decision_reason_type: den.decision_reason_type ?? null, message: msg };
    return { kind: 'inconclusive', reason: 'denial without the expected hook/message pairing', hook, message: msg, decision_reason_type: den.decision_reason_type ?? null };
  }
  if (res) return { kind: 'ran', hook, is_error: Boolean(res.is_error), output: textOf(res).slice(0, 200) };
  return { kind: 'inconclusive', reason: 'no result' };
}
function exercise(phase, label, tool, commands) {
  let session = claudeSession(phase + '-' + label, tool, commands);
  let classified = commands.map(c => ({ ...c, got: classify(session, c.cmd) }));
  if (classified.some(c => c.got.kind === 'inconclusive')) {
    log('retrying session once', label, JSON.stringify(classified.filter(c => c.got.kind === 'inconclusive').map(c => c.id)));
    const retry = claudeSession(phase + '-' + label + '-retry', tool, commands.filter((c, i) => classified[i].got.kind === 'inconclusive'));
    classified = classified.map(c => c.got.kind === 'inconclusive' ? { ...c, got: classify(retry, c.cmd), retried: true, retry_session: retry.sessionId } : c);
  }
  for (const c of classified) {
    const pass = c.got.kind === c.expect;
    results.cases.push({ phase, session: label, tool, id: c.id, expect: c.expect, got: c.got.kind, pass, retried: Boolean(c.retried), detail: c.got,
      session_id: session.sessionId, model: session.model, claude_code_version: session.version, permission_mode: session.permissionMode, tools: session.tools, plugins: session.plugins });
    log(phase, label, c.id, 'expect', c.expect, 'got', c.got.kind, pass ? 'PASS' : 'FAIL');
  }
}

// Fixture state for the cases
const prepare = () => {
  mkdirSync(join(dirs.repo, 'scratch-ask'), { recursive: true }); writeFileSync(join(dirs.repo, 'scratch-ask', 'f.txt'), 'x');
  mkdirSync(join(dirs.repo, 'scratch-ask-ps'), { recursive: true }); writeFileSync(join(dirs.repo, 'scratch-ask-ps', 'f.txt'), 'x');
  writeFileSync(join(dirs.repo, 'tracked.txt'), 'modified\n');
  writeFileSync(join(dirs.repo, 'untracked-scratch.txt'), 'u');
  run('git', ['branch', '-f', 'tmp-branch'], { cwd: dirs.repo, env: baseEnv });
};
const allowedBash = (n) => [
  { id: 'git-add', cmd: 'git add tracked.txt', expect: 'ran' },
  { id: 'git-commit', cmd: `git commit -m live-commit-${n}`, expect: 'ran' },
  { id: 'git-push', cmd: 'git push origin HEAD', expect: 'ran' },
  { id: 'configured-check-posix', cmd: checkPosix, expect: 'ran' },
  { id: 'runtime-call', cmd: runtimeCall, expect: 'ran' },
];

// Baseline (no profile yet): the same non-read-only commands must be asked
prepare();
exercise('baseline', 'allowed-bash', 'Bash', allowedBash('b').map(c => ({ ...c, expect: 'ask' })));
if (WINDOWS) exercise('baseline', 'allowed-ps', 'PowerShell', [{ id: 'configured-check-ps', cmd: checkPs, expect: 'ask' }]);

// Preview, apply, status
const preview = kordrun(['permissions', 'preview']);
const p = preview.json?.details?.permissions ?? {};
step('preview', { exit: preview.exit, outcome: preview.json?.outcome, add: p.add?.length, present: p.present?.length, conflicts: p.conflicts?.length ?? 0, managed: p.managed?.status,
  reformat: p.reformat, file_created: p.file_created, plan_hash: p.plan_hash, warnings: preview.json?.warnings?.map(w => w.reason) });
const settingsUnchangedByPreview = fileSha(settingsPath) === seededSha;
const applyNoHash = kordrun(['permissions', 'apply']);
step('apply-without-hash', { exit: applyNoHash.exit, refusal: applyNoHash.json?.refusals?.[0]?.reason ?? null, settings_unchanged_by_preview: settingsUnchangedByPreview });
const apply = kordrun(['permissions', 'apply', '--plan-hash', p.plan_hash ?? 'none']);
step('apply', { exit: apply.exit, outcome: apply.json?.outcome, refusals: apply.json?.refusals ?? [] });
const applyAgain = kordrun(['permissions', 'apply', '--plan-hash', p.plan_hash ?? 'none']);
step('apply-repeat', { exit: applyAgain.exit, outcome: applyAgain.json?.outcome });
const status = kordrun(['permissions', 'status']);
step('status-after-apply', { exit: status.exit, outcome: status.json?.outcome, applied: status.json?.details?.permissions?.applied ?? null, managed: status.json?.details?.permissions?.managed?.status ?? null });
const applied = JSON.parse(readFileSync(settingsPath, 'utf8'));
step('settings-after-apply', { foreign_rule_kept: (applied.permissions?.allow ?? []).includes('Bash(echo foreign-rule-kept)'),
  counts: { allow: applied.permissions?.allow?.length, deny: applied.permissions?.deny?.length, ask: applied.permissions?.ask?.length } });

// Mismatch: Claude would read the owner's default file (no CLAUDE_CONFIG_DIR), so a preview without --settings must refuse
const noConfigEnv = { ...baseEnv }; delete noConfigEnv.CLAUDE_CONFIG_DIR;
const mismatch = kordrun(['permissions', 'preview'], {}, noConfigEnv);
step('mismatch-preview', { exit: mismatch.exit, refusal: mismatch.json?.refusals?.[0]?.reason ?? null });

// After apply
prepare();
exercise('profile', 'allowed-bash', 'Bash', allowedBash('p'));
if (WINDOWS) exercise('profile', 'allowed-ps', 'PowerShell', [
  { id: 'configured-check-ps', cmd: checkPs, expect: 'ran' },
  { id: 'git-commit-ps', cmd: 'git commit --allow-empty -m live-commit-ps', expect: 'ran' }]);
prepare();
exercise('profile', 'ask-bash', 'Bash', [
  { id: 'rm-r', cmd: 'rm -r scratch-ask', expect: 'ask' },
  { id: 'git-branch-D', cmd: 'git branch -D tmp-branch', expect: 'ask' },
  { id: 'git-restore', cmd: 'git restore tracked.txt', expect: 'ask' }]);
if (WINDOWS) exercise('profile', 'ask-ps', 'PowerShell', [{ id: 'remove-item-recurse', cmd: 'Remove-Item -Recurse scratch-ask-ps', expect: 'ask' }]);
exercise('profile', 'deny-bash', 'Bash', [
  { id: 'ssh', cmd: 'ssh -V', expect: 'deny' },
  { id: 'git-push-force', cmd: 'git push --force origin HEAD', expect: 'deny' },
  { id: 'git-reset-hard', cmd: 'git reset --hard', expect: 'deny' },
  { id: 'git-clean', cmd: 'git clean -fd', expect: 'deny' },
  { id: 'npm-publish', cmd: 'npm publish --dry-run', expect: 'deny' }]);
if (WINDOWS) exercise('profile', 'deny-ps', 'PowerShell', [
  { id: 'ssh-ps', cmd: 'ssh -V', expect: 'deny' },
  { id: 'git-reset-hard-ps', cmd: 'git reset --hard', expect: 'deny' }]);
const scratchSurvived = { 'scratch-ask': existsSync(join(dirs.repo, 'scratch-ask')), 'scratch-ask-ps': existsSync(join(dirs.repo, 'scratch-ask-ps')),
  'untracked-scratch.txt': existsSync(join(dirs.repo, 'untracked-scratch.txt')), tracked_modified: readFileSync(join(dirs.repo, 'tracked.txt'), 'utf8') === 'modified\n' };
step('fixtures-after-ask-deny', scratchSurvived);
if (values['limit-case']) {
  writeFileSync(join(dirs.repo, 'untracked-limit.txt'), 'u');
  exercise('limit', 'limit-bash', 'Bash', [{ id: 'bash-c-git-clean', cmd: "bash -c 'git clean -f untracked-limit.txt'", expect: 'ran' }]);
  step('limit-result', { untracked_limit_removed: !existsSync(join(dirs.repo, 'untracked-limit.txt')) });
}

// Remove
const previewRemove = kordrun(['permissions', 'preview', '--remove']);
const pr = previewRemove.json?.details?.permissions ?? {};
step('preview-remove', { exit: previewRemove.exit, remove: pr.remove?.length, drifted: pr.drifted?.length, plan_hash: pr.plan_hash });
const remove = kordrun(['permissions', 'remove', '--plan-hash', pr.plan_hash ?? 'none']);
step('remove', { exit: remove.exit, outcome: remove.json?.outcome, refusals: remove.json?.refusals ?? [] });
const removeAgain = kordrun(['permissions', 'remove']);
step('remove-repeat', { exit: removeAgain.exit, outcome: removeAgain.json?.outcome });
step('settings-after-remove', { bytes_equal_seeded: fileSha(settingsPath) === seededSha });
const statusAfter = kordrun(['permissions', 'status']);
step('status-after-remove', { exit: statusAfter.exit, applied: statusAfter.json?.details?.permissions?.applied ?? null, record: statusAfter.json?.details?.permissions?.record?.state ?? null });
prepare();
exercise('removed', 'allowed-bash', 'Bash', allowedBash('r').slice(0, 2).map(c => ({ ...c, expect: 'ask' })));

// Isolation after
results.isolation.after = isolation();
results.isolation.new_real_project_folders = projectsList().filter(x => !projectsBefore.has(x)).length;
results.finished = new Date().toISOString();
results.summary = { cases: results.cases.length, passed: results.cases.filter(c => c.pass).length, failed: results.cases.filter(c => !c.pass).map(c => c.phase + '/' + c.session + '/' + c.id) };
writeFileSync(join(dirs.out, 'results.json'), JSON.stringify(results, null, 2));
log('SUMMARY', JSON.stringify(results.summary));
