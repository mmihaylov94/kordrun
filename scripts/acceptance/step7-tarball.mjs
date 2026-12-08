#!/usr/bin/env node
// Opt-in step 7 acceptance of the real tarball (NOT part of `npm test`, NOT packaged: it lives below scripts/acceptance/).
//
//   node scripts/acceptance/step7-tarball.mjs build --repo <path-or-url> --commit <sha> --out <dir> [--keep-clones]
//   node scripts/acceptance/step7-tarball.mjs run --mode windows-service|portable --tarballs <build out dir> --out <dir> [--keep-temp]
//
// build: for every variant a fresh `git clone` of the commit in a temporary directory, packed with the clone's own
//        `npm run release:pack` (isolated npm cache and user config, offline): T1 (the commit, base 0.3.0-dev.0), T1 again from a
//        CRLF-forced clone (AC-02), T2 (next base version, a changed collector app file), T3 (one more base version; its collector
//        exits at startup) and T4 (audit_layouts [2]). The variants are the ones of tests/kordrun-fixtures.mjs. Records release_hash,
//        tarball sha256, plugin and collector versions, scans the tarballs for references to the clones or this checkout (AC-04),
//        and deletes the clones. Writes releases.json, build-results.json and build-results.md.
// run:   installs the tarballs into an isolated npm prefix and drives the INSTALLED `kordrun` from an UNRELATED git repository
//        (with a local bare origin) with KORDRUN_REQUIRE_OVERRIDES=1, a DayflowTest-<id> task name, a free port (never 4319/4320)
//        and temporary KORDRUN_HOME, CLAUDE_CONFIG_DIR, KORDRUN_AUDIT_HOME, npm prefix, npm cache and npm user config.
//        windows-service: the Windows Task Scheduler service lifecycle (init, repeat, T4 refusal, upgrade to T2, a T3 that cannot
//        start, rollback, concurrency, remove). portable: the same tarballs on Linux/WSL without a collector.
//        Synthetic OTLP events are posted to the test collector (no real Claude is involved). Writes results.json and results.md.
//
// Every check is labelled `real-service` (the Windows Task Scheduler or the live machine was involved), `tarball` (the installed
// release package ran) or `fixture` (a scripted precondition). A check that was not run is `not-run`, never passed. Absolute
// paths of the real user never appear in the results: they are replaced by labels such as <run-root>, <checkout> and <user-home>.
// This script does NOT touch the live Dayflow collector, its tasks, ports 4319 and 4320, ~/.claude or the user's npm prefix and
// cache; the isolation snapshot at the start and the end proves it. It is run by the coordinator on the frozen candidate only.
import { spawn, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..');
const sha = data => createHash('sha256').update(data).digest('hex');
const WINDOWS = process.platform === 'win32';
const VARIANT_ORDER = ['base', 'crlf', 't2', 't3', 't4'];
const sleep = ms => new Promise(accept => setTimeout(accept, ms));
const HEX64 = /^[0-9a-f]{64}$/;

// One HTTP request on a FRESH connection (no agent, Connection: close), a 5 s timeout, no retries. The acceptance run talks to a collector that
// was just started or stopped by the real Task Scheduler; a pooled connection of the global fetch can reuse a socket of a previous instance.
function httpOnce(port, { method = 'GET', path, headers = {}, body = null }) {
  return new Promise((accept, reject) => {
    const req = request({ host: '127.0.0.1', port, path, method, agent: false, timeout: 5000, headers: { connection: 'close', ...headers } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => accept({ status: response.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      response.on('error', reject);
    });
    req.on('timeout', () => req.destroy(Object.assign(new Error('timed out after 5 s'), { code: 'ETIMEDOUT' })));
    req.on('error', reject);
    req.end(body);
  });
}
/** The health object of the collector on `port`, or null (refused, timed out, not a 200 with JSON). */
async function getHealth(port) {
  try {
    const response = await httpOnce(port, { path: '/health' });
    return response.status === 200 ? JSON.parse(response.text) : null;
  } catch { return null; }
}
/** POSTs an OTLP logs payload; returns the HTTP status, or throws an error whose message names the error code. */
async function postLogs(port, payload) {
  const body = typeof payload === 'string' ? payload : JSON.stringify(payload);
  try {
    return (await httpOnce(port, { method: 'POST', path: '/v1/logs', headers: { 'content-type': 'application/json', 'content-length': String(Buffer.byteLength(body)) }, body })).status;
  } catch (error) {
    throw new Error('POST /v1/logs failed: ' + (error.code ?? error.name ?? 'error') + ' ' + String(error.message ?? '').split('\n')[0]);
  }
}

// --------------------------------------------------------------------------------------------------
// Environment, processes and paths
// --------------------------------------------------------------------------------------------------
function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) if (!/^(OTEL_|CLAUDE|DAYFLOW_|KORDRUN_|NODE_TEST_|ANTHROPIC_|XDG_|npm_|GIT_)/i.test(key)) env[key] = value;
  return Object.assign(env, extra);
}
function npmCli() {
  const found = [process.env.npm_execpath, join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')].find(path => path && /npm-cli\.js$/.test(path) && existsSync(path));
  if (!found) throw new Error('cannot find the npm CLI');
  return resolve(found);
}
/** npm with its own cache, user and global configuration and an unreachable registry (offline). Never the user's. */
function npmEnv(dir, extra = {}) {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'user.npmrc'), '');
  writeFileSync(join(dir, 'global.npmrc'), '');
  return cleanEnv({ npm_config_cache: join(dir, 'cache'), npm_config_userconfig: join(dir, 'user.npmrc'), npm_config_globalconfig: join(dir, 'global.npmrc'),
    npm_config_registry: 'http://127.0.0.1:1', npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false', npm_config_update_notifier: 'false',
    npm_execpath: npmCli(), ...extra });
}
const run = (file, args, options = {}) => spawnSync(file, args, { encoding: 'utf8', windowsHide: true, timeout: 300000, ...options });
const must = (result, what) => {
  if (result.status !== 0) throw new Error(what + ' failed (exit ' + result.status + '): ' + (result.stderr || result.error?.message || result.stdout).slice(0, 1500));
  return result.stdout;
};
const freePort = () => new Promise((accept, reject) => {
  const server = createServer();
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => { const { port } = server.address(); server.close(() => (port === 4319 || port === 4320 ? freePort().then(accept, reject) : accept(port))); });
});
const real = path => { try { return realpathSync.native(path); } catch { return path; } };

/** Replaces known absolute paths by labels (both slash styles, case-insensitive) in every string of a value. */
function makeRedactor(pairs) {
  const forms = [];
  for (const [path, label] of pairs) {
    if (!path || path.length < 4) continue;
    for (const form of new Set([path, path.replace(/\\/g, '/'), path.replace(/\//g, '\\'), real(path), real(path).replace(/\\/g, '/')])) forms.push([form, label]);
  }
  forms.sort((a, b) => b[0].length - a[0].length); // longest path first
  const text = value => {
    let result = String(value);
    for (const [form, label] of forms) result = result.split(new RegExp(form.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), WINDOWS ? 'gi' : 'g')).join(label);
    return result;
  };
  const deep = value => (typeof value === 'string' ? text(value) : Array.isArray(value) ? value.map(deep)
    : value && typeof value === 'object' ? Object.fromEntries(Object.entries(value).map(([key, item]) => [key, deep(item)])) : value);
  return { text, deep };
}

// --------------------------------------------------------------------------------------------------
// Isolation snapshot (R2 AC-08, read-only): the live Dayflow collector, its install and store, and the owner's Claude files
// --------------------------------------------------------------------------------------------------
function treeHash(dir) {
  if (!existsSync(dir)) return 'absent';
  const hash = createHash('sha256');
  const visit = current => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name), stat = lstatSync(full);
      hash.update(full.slice(dir.length) + '\0');
      if (stat.isDirectory()) visit(full);
      else if (stat.isFile()) hash.update(readFileSync(full));
      else hash.update('link');
    }
  };
  visit(dir);
  return hash.digest('hex');
}
const fileHash = path => (existsSync(path) ? sha(readFileSync(path)) : 'absent');

export function isolationSnapshot() {
  const local = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local');
  const dayflow = join(local, 'Dayflow');
  const task = name => {
    if (!WINDOWS) return 'not-windows';
    const result = run('schtasks.exe', ['/Query', '/TN', name, '/XML']); // read-only
    return result.status === 0 ? sha(result.stdout) : 'absent';
  };
  const store = join(dayflow, 'agent-audit');
  return {
    task_DayflowTokenCollector_xml_sha256: task('DayflowTokenCollector'),
    task_Dayflow_TokenCollector_xml_sha256: task('Dayflow\\TokenCollector'),
    dayflow_collector_tree_sha256: treeHash(join(dayflow, 'collector')),
    live_store_layout_json_sha256: fileHash(join(store, 'layout.json')),
    live_store_projects_tree_sha256: treeHash(join(store, 'projects')),
    claude_skills_kordrun_tree_sha256: treeHash(join(homedir(), '.claude', 'skills', 'kordrun')),
    claude_settings_json_sha256: fileHash(join(homedir(), '.claude', 'settings.json')),
  };
}

// --------------------------------------------------------------------------------------------------
// Evidence
// --------------------------------------------------------------------------------------------------
class Evidence {
  constructor(title, meta, redact) { this.title = title; this.meta = meta; this.redact = redact; this.checks = []; }
  /** kind: 'real-service' | 'tarball' | 'fixture'. */
  async check(id, ac, kind, description, fn) {
    const entry = { id, ac, kind, description, status: 'failed', ms: 0, detail: null };
    const started = Date.now();
    try { entry.detail = (await fn()) ?? null; entry.status = 'passed'; } catch (error) { entry.detail = String(error?.message ?? error).slice(0, 2500); }
    entry.ms = Date.now() - started;
    entry.detail = this.redact.deep(entry.detail);
    this.checks.push(entry);
    process.stderr.write(`[${entry.status}] ${id} (${entry.ms} ms)\n`);
    return entry.status === 'passed' ? (entry.detail ?? true) : false;
  }
  notRun(id, ac, kind, description, why) { this.checks.push({ id, ac, kind, description, status: 'not-run', ms: 0, detail: why }); }
  /** A check proven elsewhere (named): recorded as `reference`, which is neither passed nor failed. */
  reference(id, ac, kind, description, where) { this.checks.push({ id, ac, kind, description, status: 'reference', ms: 0, detail: 'asserted by ' + where + '; not repeated here' }); }
  write(dir, name) {
    mkdirSync(dir, { recursive: true });
    const document = this.redact.deep({ title: this.title, generated_at: new Date().toISOString(), node: process.version, platform: process.platform, ...this.meta, summary: this.summary(), checks: this.checks });
    writeFileSync(join(dir, name + '.json'), JSON.stringify(document, null, 2) + '\n');
    const lines = [`# ${document.title}`, '', ...Object.entries(this.meta).map(([key, value]) => `- ${key}: \`${this.redact.text(typeof value === 'string' ? value : JSON.stringify(value))}\``), '',
      `Summary: ${JSON.stringify(document.summary)}`, '',
      '| Check | AC | Kind | Status | ms | Description |', '| --- | --- | --- | --- | --- | --- |',
      ...document.checks.map(item => `| ${item.id} | ${item.ac} | ${item.kind} | ${item.status} | ${item.ms} | ${item.description} |`), ''];
    const problems = document.checks.filter(item => item.status !== 'passed');
    if (problems.length) lines.push('## Checks that did not pass', '', ...problems.map(item => `- ${item.id} (${item.status}): ${typeof item.detail === 'string' ? item.detail : JSON.stringify(item.detail)}`), '');
    writeFileSync(join(dir, name + '.md'), lines.join('\n'));
    return document;
  }
  summary() {
    const count = status => this.checks.filter(item => item.status === status).length;
    return { passed: count('passed'), failed: count('failed'), 'not-run': count('not-run'), reference: count('reference') };
  }
  get ok() { return this.checks.every(item => item.status === 'passed' || item.status === 'reference'); }
}

// --------------------------------------------------------------------------------------------------
// Build phase
// --------------------------------------------------------------------------------------------------
function walk(dir, visit) {
  for (const name of readdirSync(dir)) {
    const full = join(dir, name);
    if (lstatSync(full).isDirectory()) walk(full, visit); else visit(full);
  }
}

async function build(values) {
  if (!values.repo || !values.commit || !values.out) throw new Error('build needs --repo, --commit and --out');
  const fixtures = await import(pathToFileURL(join(REPO, 'tests', 'kordrun-fixtures.mjs')).href);
  const out = resolve(values.out);
  mkdirSync(join(out, 'tarballs'), { recursive: true });
  const work = mkdtempSync(join(tmpdir(), 'kordrun-s7-acc-build-'));
  const redact = makeRedactor([[work, '<build-root>'], [REPO, '<checkout>'], [resolve(values.repo), '<source-repo>'], [out, '<out>'], [homedir(), '<user-home>']]);
  const evidence = new Evidence('Step 7 tarball acceptance: build phase', { commit: values.commit, repo_kind: existsSync(values.repo) ? 'local path' : 'url' }, redact);
  const clones = [];
  const built = {};
  const clone = (name, extra = []) => {
    const dir = join(work, name);
    must(run('git', ['clone', '--quiet', '--no-hardlinks', ...extra, values.repo, dir]), 'git clone');
    must(run('git', ['-C', dir, 'checkout', '--quiet', '--detach', values.commit]), 'git checkout');
    const head = must(run('git', ['-C', dir, 'rev-parse', 'HEAD']), 'git rev-parse').trim();
    if (!head.startsWith(values.commit) && values.commit !== head) throw new Error('the clone is not at the requested commit');
    clones.push(dir);
    return dir;
  };
  // The clone's own `npm run release:pack`, isolated and offline; the result is the last JSON line on stdout.
  const pack = (dir, name) => {
    const env = npmEnv(join(work, 'npm-' + name));
    const result = run(process.execPath, [npmCli(), 'run', '--silent', 'release:pack'], { cwd: dir, env });
    const line = must(result, 'npm run release:pack').split(/\r?\n/).map(item => item.trim()).filter(Boolean).at(-1);
    const stdout = JSON.parse(line);
    const tarballs = readdirSync(join(dir, 'dist')).filter(item => item.endsWith('.tgz'));
    if (tarballs.length !== 1) throw new Error('release:pack must leave exactly one tarball in dist/: ' + tarballs.join(', '));
    return { tgz: join(dir, 'dist', tarballs[0]), sidecar: join(dir, 'dist', tarballs[0] + '.json'), stdout };
  };
  try {
    for (const name of VARIANT_ORDER) {
      await evidence.check('build-' + name, name === 'crlf' ? 'AC-02' : 'AC-01', 'tarball', 'npm run release:pack of variant ' + name + ' in a fresh clone', () => {
        const dir = clone(name, name === 'crlf' ? ['-c', 'core.autocrlf=true'] : []);
        fixtures.applyVariant(dir, name === 'crlf' ? 'base' : name); // the committed T1 for base and crlf; T2 to T4 mutate the clone
        const record = pack(dir, name);
        const file = basename(record.tgz);
        mkdirSync(join(out, 'tarballs', name), { recursive: true });
        cpSync(record.tgz, join(out, 'tarballs', name, file));
        cpSync(record.sidecar, join(out, 'tarballs', name, basename(record.sidecar)));
        const bytes = readFileSync(record.tgz);
        if (record.stdout.tarball_sha256 !== sha(bytes)) throw new Error('release:pack reported another sha256 than the file has');
        built[name] = { version: record.stdout.version, base_version: record.stdout.base_version ?? record.stdout.version.replace(/\.r[0-9a-f]{12}$/, ''), release_hash: record.stdout.release_hash,
          tarball_sha256: sha(bytes), plugin_source_hash: record.stdout.plugin_source_hash, plugin_version: record.stdout.plugin_version, collector_version: record.stdout.collector_version,
          file_count: record.stdout.file_count, file };
        return built[name];
      });
    }
    await evidence.check('base-versions', 'AC-10', 'tarball', 'T1, T2 and T3 have the increasing base versions 0.3.0-dev.0 (or the commit version), +1 and +2', () => {
      const bases = ['base', 't2', 't3'].map(name => built[name].base_version);
      if (new Set(bases).size !== 3) throw new Error('base versions are not distinct: ' + bases.join(', '));
      return bases;
    });
    await evidence.check('identity-crlf', 'AC-02', 'tarball', 'the default and the CRLF-forced clone give the same release_hash and plugin_source_hash (tarball sha256 equality is recorded only)', () => {
      if (built.base.release_hash !== built.crlf.release_hash || built.base.plugin_source_hash !== built.crlf.plugin_source_hash) throw new Error('identity differs');
      return { release_hash: built.base.release_hash, tarball_sha256_equal: built.base.tarball_sha256 === built.crlf.tarball_sha256 };
    });
    await evidence.check('distinct-collector-versions', 'AC-10', 'tarball', 'T1, T2 and T3 collector versions are distinct', () => {
      const versions = [built.base, built.t2, built.t3].map(item => item.collector_version);
      if (new Set(versions).size !== 3) throw new Error('not distinct: ' + versions.join(', '));
      return versions;
    });
    await evidence.check('no-clone-references', 'AC-04', 'tarball', 'no packed file mentions a clone, the checkout or the user home path', async () => {
      const markers = [work, REPO, homedir()].flatMap(path => [path, path.replace(/\\/g, '/'), path.replace(/\//g, '\\')]).filter(item => item.length > 3);
      const hits = [];
      for (const name of VARIANT_ORDER) {
        const dest = mkdtempSync(join(work, 'scan-'));
        await fixtures.extractTarball(join(out, 'tarballs', name, built[name].file), dest);
        walk(dest, file => {
          const text = readFileSync(file).toString('latin1');
          for (const marker of markers) if (text.toLowerCase().includes(marker.toLowerCase())) hits.push(name + ': ' + file.slice(dest.length + 1));
        });
        rmSync(dest, { recursive: true, force: true });
      }
      if (hits.length) throw new Error('references found in: ' + [...new Set(hits)].slice(0, 10).join(', '));
      return { scanned: VARIANT_ORDER.length };
    });
  } finally {
    if (!values['keep-clones']) rmSync(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
  }
  await evidence.check('clones-deleted', 'AC-04', 'fixture', 'every clone is deleted after the build', () => {
    if (values['keep-clones']) throw new Error('--keep-clones was given');
    const left = clones.filter(existsSync);
    if (left.length) throw new Error('clones remain: ' + left.length);
    return { deleted: clones.length };
  });
  evidence.meta.releases = built;
  evidence.write(out, 'build-results');
  writeFileSync(join(out, 'releases.json'), JSON.stringify(built, null, 2) + '\n');
  return evidence.ok ? 0 : 1;
}

// --------------------------------------------------------------------------------------------------
// Run phase
// --------------------------------------------------------------------------------------------------
async function runPhase(values) {
  const mode = values.mode;
  if (!['windows-service', 'portable'].includes(mode)) throw new Error('run needs --mode windows-service|portable');
  if (mode === 'windows-service' && !WINDOWS) throw new Error('windows-service mode needs Windows');
  if (mode === 'portable' && WINDOWS) throw new Error('portable mode runs on Linux or WSL');
  if (!values.tarballs || !values.out) throw new Error('run needs --tarballs and --out');
  const fixtures = await import(pathToFileURL(join(REPO, 'tests', 'kordrun-fixtures.mjs')).href);
  const tarballs = resolve(values.tarballs), out = resolve(values.out);
  const releases = JSON.parse(readFileSync(join(tarballs, 'releases.json'), 'utf8'));
  const tgz = name => join(tarballs, 'tarballs', name, releases[name].file);
  const root = mkdtempSync(join(tmpdir(), 'kordrun-s7-acc-run-'));
  const id = randomUUID().slice(0, 8);
  const dirs = { prefix: join(root, 'npm prefix'), home: join(root, 'kordrun-home'), config: join(root, 'claude-config'), data: join(root, 'audit-data'),
    install: join(root, 'collector-install'), repo: join(root, 'unrelated-repo'), origin: join(root, 'origin.git'), foreign: join(root, 'foreign'), npm: join(root, 'npm') };
  const redact = makeRedactor([[root, '<run-root>'], [tarballs, '<tarballs>'], [REPO, '<checkout>'], [out, '<out>'], [homedir(), '<user-home>'], [tmpdir(), '<tmp>']]);
  const port = await freePort();
  const taskBase = 'DayflowTest-' + id;
  const otherTask = 'DayflowTest-' + id + '-other';
  const gitConfig = join(root, 'git.config');
  mkdirSync(root, { recursive: true });
  writeFileSync(gitConfig, '');
  const gitEnv = { GIT_CONFIG_GLOBAL: gitConfig, GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0', GIT_AUTHOR_NAME: 'Acceptance', GIT_AUTHOR_EMAIL: 'acceptance@example.invalid',
    GIT_COMMITTER_NAME: 'Acceptance', GIT_COMMITTER_EMAIL: 'acceptance@example.invalid' };
  // Never the user's configuration: guard on, every location temporary.
  const env = cleanEnv({ KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_HOME: dirs.home, CLAUDE_CONFIG_DIR: dirs.config, KORDRUN_AUDIT_HOME: dirs.data, ...gitEnv });
  const pkgDir = WINDOWS ? join(dirs.prefix, 'node_modules', 'kordrun') : join(dirs.prefix, 'lib', 'node_modules', 'kordrun');
  const kordrun = (args, { cwd = dirs.repo, extraEnv = {} } = {}) => {
    const result = run(process.execPath, [join(pkgDir, 'bin', 'kordrun.mjs'), ...args, '--json'], { cwd, env: { ...env, ...extraEnv } });
    let json = null;
    try { json = JSON.parse(result.stdout); } catch { /* not JSON */ }
    return { code: result.status, json, stderr: result.stderr, stdout: result.stdout };
  };
  const brief = result => JSON.stringify({ code: result.code, outcome: result.json?.outcome, refusals: result.json?.refusals, warnings: result.json?.warnings, next: result.json?.next, stderr: result.stderr?.slice(0, 300) });
  const expect = (result, code, what) => { if (result.code !== code) throw new Error(`${what}: expected exit ${code}, got ${brief(result)}`); return result.json; };
  const expectRefusal = (result, reason, what, code = 1) => {
    expect(result, code, what);
    if (!result.json?.refusals?.some(item => item.reason === reason)) throw new Error(`${what}: expected refusal ${reason}, got ${brief(result)}`);
    return result.json;
  };
  const npmInstall = name => must(run(process.execPath, [npmCli(), 'install', '-g', '--prefix', dirs.prefix, '--offline', '--ignore-scripts', '--no-audit', '--no-fund', tgz(name)], { cwd: root, env: npmEnv(dirs.npm) }), 'npm install ' + name);
  /** Runs the npm command a result printed in `next`, in a shell, with the isolated npm environment. */
  const printedCommand = json => {
    const command = json?.next?.find(line => /^npm install -g --offline /.test(line));
    if (!command) throw new Error('no printed npm command in next: ' + JSON.stringify(json?.next));
    const result = run(command, [], { shell: true, cwd: root, env: npmEnv(dirs.npm) });
    must(result, 'the printed npm command');
    return command.replace(/--prefix "[^"]*"/, '--prefix "<prefix>"').replace(/"[^"]*\.tgz"/, '"<tarball>"');
  };
  const versionIs = name => { const json = expect(kordrun(['version']), 0, 'version'); if (json.cli.version !== releases[name].version) throw new Error('kordrun is ' + json.cli.version + ', expected ' + name); return json; };
  const initArgs = ['init', '--home', dirs.home, '--config-home', dirs.config, '--install-dir', dirs.install, '--data-dir', dirs.data, '--port', String(port), '--task-name', taskBase, '--wait-seconds', '40'];
  // check before init has no installation record: it needs the collector location (windows-service) or no collector at all (portable).
  const checkLocation = mode === 'windows-service' ? ['--install-dir', dirs.install] : ['--no-collector'];
  const manifestPlugin = name => releases[name].plugin_source_hash;
  const pluginHash = () => JSON.parse(readFileSync(join(dirs.config, 'skills', 'kordrun', 'kordrun-install.json'), 'utf8')).source_hash;
  const taskXml = name => { const result = run('schtasks.exe', ['/Query', '/TN', name, '/XML']); return result.status === 0 ? sha(result.stdout) : 'absent'; };
  const myTasks = () => {
    if (!WINDOWS) return [];
    const result = run('schtasks.exe', ['/Query', '/FO', 'CSV', '/NH']);
    return (result.stdout ?? '').split(/\r?\n/).map(line => /^"\\?([^"]*)"/.exec(line)?.[1]).filter(name => name && name.startsWith('DayflowTest-' + id));
  };
  const evidence = new Evidence('Step 7 tarball acceptance: run phase (' + mode + ')', { mode, task_base: taskBase, port, releases }, redact);
  const before = isolationSnapshot();
  evidence.meta.isolation_before = before;
  const service = mode === 'windows-service' ? 'real-service' : 'tarball';

  // Plugin runtime (installed copy first; the package copy is a recorded fallback).
  let sessionId = null, taskPath = null, runtimeSource = null;
  const runtimeCli = (args, cwd = dirs.repo) => {
    const installedRuntime = join(dirs.config, 'skills', 'kordrun', 'tools', 'workflow', 'plugin-runtime.mjs');
    const attempts = [['installed plugin', installedRuntime], ['package copy (fallback)', join(pkgDir, 'tools', 'workflow', 'plugin-runtime.mjs')]];
    let last = null;
    for (const [label, file] of attempts) {
      if (!existsSync(file)) continue;
      if (runtimeSource === 'package copy (fallback)' && label === 'installed plugin') continue;
      const result = run(process.execPath, [file, ...args], { cwd, env });
      if (result.status === 0) { runtimeSource ??= label; return result.stdout; }
      last = result;
      if (label === 'installed plugin') runtimeSource = null; // try the fallback and record it
    }
    throw new Error('plugin runtime ' + args[0] + ' failed: ' + (last?.stderr || last?.stdout || 'no runtime file').slice(0, 800));
  };
  let events = 0;
  const reportCount = () => {
    const result = kordrun(['report', taskPath]);
    expect(result, 0, 'report');
    return result.json.details.api_request_count ?? 0;
  };
  const postEvent = async () => {
    const status = await postLogs(port, fixtures.otlpPayload({ 'session.id': sessionId }));
    if (status < 200 || status >= 300) throw new Error('the collector answered ' + status + ' to a synthetic event');
    events += 1;
  };
  const waitCount = async (atLeast, what) => {
    let count = 0;
    for (let attempt = 0; attempt < 30; attempt += 1) { count = reportCount(); if (count >= atLeast) return count; await sleep(1000); }
    throw new Error(`${what}: kordrun report shows api_request_count ${count}, expected at least ${atLeast}`);
  };

  try {
    // ---- fixtures: an unrelated repository with a local bare origin --------------------------------
    await evidence.check('repo-setup', 'AC-04', 'fixture', 'an unrelated git repository with a local bare origin (no relation to the checkout)', () => {
      mkdirSync(dirs.origin, { recursive: true });
      must(run('git', ['init', '--bare', '--quiet', '--initial-branch=trunk'], { cwd: dirs.origin, env: { ...env } }), 'git init --bare');
      must(run('git', ['clone', '--quiet', dirs.origin, dirs.repo], { cwd: root, env: { ...env } }), 'git clone');
      writeFileSync(join(dirs.repo, 'README.md'), '# Unrelated project\n');
      for (const args of [['add', 'README.md'], ['commit', '-q', '-m', 'Initial'], ['push', '-q', '-u', 'origin', 'trunk'], ['remote', 'set-head', 'origin', '--auto']]) must(run('git', args, { cwd: dirs.repo, env: { ...env } }), 'git ' + args[0]);
      if (resolve(dirs.repo).startsWith(REPO)) throw new Error('the repository is inside the checkout');
    });

    // ---- install and identity of T1 -----------------------------------------------------------------
    await evidence.check('tarball-identity', 'AC-01', 'tarball', 'the tarball files have the sha256 and the release identity recorded by the build', () => {
      for (const name of VARIANT_ORDER) if (sha(readFileSync(tgz(name))) !== releases[name].tarball_sha256) throw new Error(name + ' differs from the build record');
      for (const name of VARIANT_ORDER) if (!HEX64.test(releases[name].release_hash)) throw new Error(name + ' has no release_hash');
    });
    await evidence.check('install-t1', 'AC-03', 'tarball', 'offline npm prefix install of T1', () => { npmInstall('base'); if (!existsSync(join(pkgDir, 'bin', 'kordrun.mjs'))) throw new Error('bin missing'); });
    await evidence.check('no-checkout-references', 'AC-04', 'tarball', 'the installed package has no reference to this checkout, the build clones or the user home', () => {
      const markers = [REPO, homedir()].flatMap(path => [path, path.replace(/\\/g, '/'), path.replace(/\//g, '\\')]).filter(item => item.length > 3);
      const hits = [];
      walk(pkgDir, file => { const text = readFileSync(file).toString('latin1').toLowerCase(); for (const marker of markers) if (text.includes(marker.toLowerCase())) hits.push(file.slice(pkgDir.length + 1)); });
      if (hits.length) throw new Error('references in: ' + [...new Set(hits)].slice(0, 10).join(', '));
    });
    await evidence.check('version', 'AC-03', 'tarball', 'kordrun version names T1, released:true, and the release hash', () => {
      const json = versionIs('base');
      if (json.cli.released !== true || json.cli.release_hash !== releases.base.release_hash) throw new Error('unexpected: ' + JSON.stringify(json.cli));
    });
    await evidence.check('verify', 'AC-03', 'tarball', 'verify --release-hash passes; a wrong hash is release-mismatch', () => {
      expect(kordrun(['verify', '--release-hash', releases.base.release_hash]), 0, 'verify');
      expectRefusal(kordrun(['verify', '--release-hash', '0'.repeat(64)]), 'release-mismatch', 'wrong hash');
    });
    await evidence.check('check-sha256', 'AC-03', 'tarball', 'check <tarball> --sha256 passes; a wrong sha256 is tarball-sha256-mismatch', () => {
      expect(kordrun(['check', tgz('base'), '--sha256', releases.base.tarball_sha256, '--data-dir', dirs.data, ...checkLocation]), 0, 'check');
      expectRefusal(kordrun(['check', tgz('base'), '--sha256', 'f'.repeat(64), '--data-dir', dirs.data, ...checkLocation]), 'tarball-sha256-mismatch', 'wrong sha256');
    });
    await evidence.check('content-changed', 'AC-03', 'tarball', 'an edited installed file gives content-changed and the file is restored afterwards', () => {
      const file = join(pkgDir, 'tools', 'workflow', 'fingerprint.mjs');
      const original = readFileSync(file);
      try {
        writeFileSync(file, Buffer.concat([original, Buffer.from('\n// edited by the acceptance run\n')]));
        expectRefusal(kordrun(['verify']), 'content-changed', 'edited file');
      } finally { writeFileSync(file, original); }
      expect(kordrun(['verify']), 0, 'verify after restoring');
    });
    await evidence.check('foreign-plugin-refused', 'AC-08', 'tarball', 'a skills/kordrun that Kordrun did not write is refused and left untouched (separate temporary directories)', () => {
      const foreignConfig = join(dirs.foreign, 'claude'), foreignHome = join(dirs.foreign, 'home');
      mkdirSync(join(foreignConfig, 'skills', 'kordrun'), { recursive: true });
      writeFileSync(join(foreignConfig, 'skills', 'kordrun', 'SKILL.md'), '# Not managed by Kordrun\n');
      const snapshot = treeHash(foreignConfig);
      const result = kordrun(['init', '--no-collector', '--home', foreignHome, '--config-home', foreignConfig, '--data-dir', join(dirs.foreign, 'data')]);
      if (result.code !== 1 || !result.json?.refusals?.some(item => item.component === 'plugin')) throw new Error('not refused: ' + brief(result));
      if (treeHash(foreignConfig) !== snapshot) throw new Error('the foreign plugin changed');
      if (existsSync(foreignHome)) throw new Error('a refused init created the home');
    });
    await evidence.check('check-legacy-plugin', 'AC-05', 'tarball', 'check refuses a schema 1 (legacy) plugin before npm install and changes nothing (decision 005, MA3)', () => {
      const legacyConfig = join(dirs.foreign, 'legacy-claude'), legacyHome = join(dirs.foreign, 'legacy-home');
      const target = join(legacyConfig, 'skills', 'kordrun');
      const files = { '.claude-plugin/plugin.json': JSON.stringify({ name: 'kordrun', version: '0.2.0-dev.0.2c26b796b737' }, null, 2) + '\n', 'skills/task/SKILL.md': '# Legacy task\n' };
      for (const [name, text] of Object.entries(files)) { mkdirSync(dirname(join(target, name)), { recursive: true }); writeFileSync(join(target, name), text); }
      writeFileSync(join(target, 'kordrun-install.json'), JSON.stringify({ owner: 'kordrun', schema_version: 1, source_hash: '2c26b796b737'.padEnd(64, '0'), version: '0.2.0-dev.0.2c26b796b737',
        files: Object.fromEntries(Object.entries(files).map(([name, text]) => [name, sha(text)])) }, null, 2) + '\n');
      const snapshot = treeHash(legacyConfig);
      const result = kordrun(['check', tgz('t2'), '--home', legacyHome, '--data-dir', join(dirs.foreign, 'legacy-data'), ...checkLocation], { extraEnv: { CLAUDE_CONFIG_DIR: legacyConfig } });
      if (result.code !== 1 || !result.json?.refusals?.some(item => item.component === 'plugin')) throw new Error('not refused: ' + brief(result));
      if (treeHash(legacyConfig) !== snapshot) throw new Error('the legacy plugin folder changed');
      if (existsSync(legacyHome)) throw new Error('a refused check created the home');
      versionIs('base');
    });
    // Foreign state in the main configuration: settings, another plugin.
    mkdirSync(join(dirs.config, 'skills', 'other-plugin'), { recursive: true });
    writeFileSync(join(dirs.config, 'skills', 'other-plugin', 'SKILL.md'), '# Another plugin\n');
    const foreignSettings = JSON.stringify({ theme: 'dark', permissions: { allow: ['Bash(echo:*)'] }, env: { FOO: 'bar' } }, null, 2) + '\n';
    writeFileSync(join(dirs.config, 'settings.json'), foreignSettings);
    const otherBefore = treeHash(join(dirs.config, 'skills', 'other-plugin'));

    if (mode === 'windows-service') {
      let t1Health = null, t2Health = null, otherXml = null;
      await evidence.check('init-t1', 'AC-06', 'real-service', 'init (with --tarball) installs the plugin and a healthy DayflowTest- task at the T1 collector version', async () => {
        const result = kordrun([...initArgs, '--tarball', tgz('base')]);
        const json = expect(result, 0, 'init');
        if (json.outcome !== 'installed' || !json.components.collector?.healthy) throw new Error('init: ' + brief(result));
        if (!json.components.collector.task_name.startsWith('DayflowTest-')) throw new Error('unexpected task name');
        if (pluginHash() !== manifestPlugin('base')) throw new Error('the installed plugin is not the release plugin');
        t1Health = await getHealth(port);
        if (t1Health?.service !== 'kordrun-agent-audit' || t1Health.collector_version !== releases.base.collector_version) throw new Error('health: ' + JSON.stringify(t1Health));
        if (!myTasks().length) throw new Error('the scheduled task does not exist');
        return { outcome: json.outcome, collector_version: t1Health.collector_version, tasks: myTasks().length };
      });
      await evidence.check('foreign-state-preserved', 'AC-08', 'real-service', 'foreign settings.json and skills/other-plugin are unchanged after init', () => {
        if (readFileSync(join(dirs.config, 'settings.json'), 'utf8') !== foreignSettings) throw new Error('settings.json changed');
        if (treeHash(join(dirs.config, 'skills', 'other-plugin')) !== otherBefore) throw new Error('the other plugin changed');
      });
      await evidence.check('init-repeat', 'AC-07', 'real-service', 'a repeated init is unchanged and the same collector process keeps serving', async () => {
        const json = expect(kordrun(initArgs), 0, 'init again');
        if (json.outcome !== 'unchanged' || json.changed.length) throw new Error(JSON.stringify(json.changed));
        if ((await getHealth(port))?.instance_id !== t1Health.instance_id) throw new Error('the collector was restarted');
      });
      await evidence.check('status-doctor-service', 'AC-09', 'real-service', 'status, doctor and service status are healthy with exit 0', () => {
        for (const args of [['status'], ['doctor'], ['service', 'status']]) expect(kordrun([...args, '--home', dirs.home]), 0, args.join(' '));
      });
      await evidence.check('project-register', 'AC-09', 'real-service', 'project register adds the unrelated repository to the test collector store; list shows it', () => {
        expect(kordrun(['project', 'register', dirs.repo, '--home', dirs.home]), 0, 'register');
        const json = expect(kordrun(['project', 'list', '--home', dirs.home]), 0, 'list');
        if (json.details.projects.length !== 1) throw new Error('projects: ' + JSON.stringify(json.details.projects));
      });
      await evidence.check('check-t4', 'AC-05', 'tarball', 'check refuses T4 (audit layout 2) once the audit store exists, before npm install, and kordrun version is unchanged', () => {
        // Without a store there is no layout to refuse (layout null): the refusal needs <data>/layout.json, which the project registration above created.
        if (!existsSync(join(dirs.data, 'layout.json'))) throw new Error('the audit store does not exist yet: no layout.json');
        const refused = kordrun(['check', tgz('t4'), '--home', dirs.home, '--data-dir', dirs.data, ...(mode === 'windows-service' ? [] : ['--no-collector'])]);
        expectRefusal(refused, 'incompatible-audit-layout', 'T4');
        versionIs('base');
      });
      await evidence.check('runtime-start-bind', 'AC-11', 'tarball', 'the installed plugin runtime starts a task in the unrelated repository and binds a session to the registered store', () => {
        runtimeCli(['prepare']);
        mkdirSync(join(dirs.repo, '.kordrun'), { recursive: true });
        writeFileSync(join(dirs.repo, '.kordrun', 'prompt.md'), 'Acceptance run task.');
        const started = JSON.parse(runtimeCli(['start', 'acceptance', '--prompt-file', '.kordrun/prompt.md']));
        taskPath = started.taskPath;
        sessionId = 'dayflow-test-session-' + id;
        const bound = runtimeCli(['bind', taskPath, '--session', sessionId]);
        return { runtime: runtimeSource, bind_output: bound.slice(0, 400) };
      });
      let countBefore = 0;
      await evidence.check('event-before-upgrade', 'AC-11', 'real-service', 'a synthetic OTLP event is recorded and kordrun report counts it', async () => {
        await postEvent();
        countBefore = await waitCount(1, 'before the upgrade');
        return { api_request_count: countBefore };
      });
      await evidence.check('check-t2', 'AC-10', 'tarball', 'check accepts T2 before npm install', () => { expect(kordrun(['check', tgz('t2'), '--sha256', releases.t2.tarball_sha256, '--home', dirs.home, '--data-dir', dirs.data]), 0, 'check T2'); });
      await evidence.check('second-task', 'AC-10', 'real-service', 'a second, unrelated DayflowTest- task is created to prove it stays untouched', () => {
        const result = run('schtasks.exe', ['/Create', '/TN', otherTask, '/TR', 'cmd.exe /c exit 0', '/SC', 'DAILY', '/ST', '03:00', '/F']);
        must(result, 'schtasks /Create');
        otherXml = taskXml(otherTask);
        if (otherXml === 'absent') throw new Error('the second task was not created');
      });
      await evidence.check('npm-install-t2', 'AC-10', 'tarball', 'offline npm install of T2 replaces the CLI; the active release is still T1 (cli-differs-from-active)', () => {
        npmInstall('t2');
        versionIs('t2');
        const status = kordrun(['status', '--home', dirs.home]);
        if (!status.json?.warnings?.some(item => item.reason === 'cli-differs-from-active')) throw new Error('no cli-differs-from-active warning: ' + brief(status));
      });
      await evidence.check('init-use-update', 'AC-07', 'tarball', 'init with the T2 CLI while T1 is active is use-update and changes nothing', () => {
        expectRefusal(kordrun(initArgs), 'use-update', 'init with another active release');
        if ((existsSync(join(dirs.config, 'settings.json')) ? readFileSync(join(dirs.config, 'settings.json'), 'utf8') : '') !== foreignSettings) throw new Error('settings changed');
      });
      await evidence.check('update-t2', 'AC-10', 'real-service', 'update --tarball T2: healthy at the T2 collector with a new instance_id and started_at, plugin replaced, T1 retained, the second task untouched', async () => {
        const json = expect(kordrun(['update', '--home', dirs.home, '--wait-seconds', '40', '--tarball', tgz('t2')]), 0, 'update');
        if (json.outcome !== 'upgraded' || !json.components.collector.healthy) throw new Error('update: ' + JSON.stringify(json.outcome));
        t2Health = await getHealth(port);
        if (t2Health?.collector_version !== releases.t2.collector_version) throw new Error('health version ' + t2Health?.collector_version);
        if (t2Health.instance_id === t1Health.instance_id || t2Health.started_at === t1Health.started_at) throw new Error('the instance did not change');
        if (pluginHash() !== manifestPlugin('t2')) throw new Error('the plugin was not replaced');
        const status = expect(kordrun(['status', '--home', dirs.home]), 0, 'status');
        const retained = Object.fromEntries(status.details.releases.map(item => [item.version, item]));
        if (!retained[releases.base.version]?.has_tarball || !retained[releases.t2.version]?.current) throw new Error('T1 or T2 not retained as expected: ' + JSON.stringify(status.details.releases));
        if (taskXml(otherTask) !== otherXml) throw new Error('the second task changed');
        return { from: t1Health.collector_version, to: t2Health.collector_version, scheduler_order: 'asserted by tests/collector-upgrade.test.mjs (the real scheduler does not record calls)' };
      });
      evidence.reference('update-call-order', 'AC-10', 'fixture', 'scheduler call order disable, stop, swap, recreate, enable, run', 'tests/collector-upgrade.test.mjs');
      await evidence.check('event-after-upgrade', 'AC-11', 'real-service', 'events from before the upgrade are still counted; a new event is recorded and reported', async () => {
        const kept = await waitCount(countBefore, 'after the upgrade');
        await postEvent();
        const now = await waitCount(countBefore + 1, 'new event after the upgrade');
        return { before: countBefore, after_upgrade: kept, with_new_event: now };
      });
      let countT3 = 0;
      await evidence.check('update-t3-restore', 'AC-12', 'real-service', 'a T3 collector that exits at startup: update exit 5, T2 healthy again, plugin back, state unchanged, the printed npm command restores the CLI', async () => {
        npmInstall('t3');
        versionIs('t3');
        const result = kordrun(['update', '--home', dirs.home, '--wait-seconds', '12', '--tarball', tgz('t3')]);
        const json = expect(result, 5, 'update T3');
        if (json.outcome !== 'restored') throw new Error('outcome ' + json.outcome);
        let health = null;
        for (let attempt = 0; attempt < 30 && health?.collector_version !== releases.t2.collector_version; attempt += 1) { await sleep(1000); health = await getHealth(port); }
        if (health?.collector_version !== releases.t2.collector_version) throw new Error('T2 collector is not healthy: ' + JSON.stringify(health?.collector_version));
        if (pluginHash() !== manifestPlugin('t2')) throw new Error('the T2 plugin is not back');
        const command = printedCommand(json);
        versionIs('t2');
        const status = expect(kordrun(['status', '--home', dirs.home]), 0, 'status');
        if (status.warnings.some(item => item.reason === 'cli-differs-from-active')) throw new Error('cli-differs-from-active after restoring the CLI');
        if (!status.details.releases.some(item => item.version === releases.t2.version && item.current)) throw new Error('state changed');
        await postEvent();
        countT3 = await waitCount(countBefore + 2, 'after the failed T3 update');
        return { printed_command: command, api_request_count: countT3 };
      });
      await evidence.check('use-rollback', 'AC-14', 'tarball', 'an older CLI (T1, lower base version) update is use-rollback; the T2 CLI is restored afterwards', () => {
        npmInstall('base');
        versionIs('base');
        expectRefusal(kordrun(['update', '--home', dirs.home]), 'use-rollback', 'older CLI');
        npmInstall('t2');
        versionIs('t2');
      });
      await evidence.check('rollback', 'AC-14', 'real-service', 'rollback --to unknown is release-not-retained; rollback to T1 restores T1 plugin and collector, and the printed command restores the T1 CLI', async () => {
        expectRefusal(kordrun(['rollback', '--home', dirs.home, '--to', '9.9.9']), 'release-not-retained', 'unknown release');
        const result = kordrun(['rollback', '--home', dirs.home, '--wait-seconds', '40']);
        const json = expect(result, 0, 'rollback');
        if (json.outcome !== 'rolled-back' || !json.components.collector.healthy) throw new Error('rollback: ' + brief(result));
        const health = await getHealth(port);
        if (health?.collector_version !== releases.base.collector_version) throw new Error('collector version ' + health?.collector_version);
        if (pluginHash() !== manifestPlugin('base')) throw new Error('the T1 plugin is not back');
        const command = printedCommand(json);
        versionIs('base');
        const status = expect(kordrun(['status', '--home', dirs.home]), 0, 'status');
        if (status.warnings.some(item => item.reason === 'cli-differs-from-active')) throw new Error('cli-differs-from-active after the CLI restore');
        const kept = await waitCount(countT3, 'after the rollback');
        return { printed_command: command, api_request_count: kept };
      });
      await evidence.check('lock-concurrency', 'AC-23', 'tarball', 'while another lifecycle command holds the home lock, update and service stop are kordrun-locked and change nothing', async () => {
        const holder = spawn(process.execPath, ['--input-type=module', '-e',
          `const m = await import(${JSON.stringify(pathToFileURL(join(pkgDir, 'tools', 'cli', 'state.mjs')).href)});` +
          `await m.withHomeLock(${JSON.stringify(dirs.home)}, 'update', async () => { console.log('held'); await new Promise(done => setTimeout(done, 20000)); });`],
        { env, stdio: ['ignore', 'pipe', 'ignore'], windowsHide: true });
        try {
          await new Promise((accept, reject) => { holder.stdout.once('data', accept); holder.once('error', reject); holder.once('exit', () => reject(new Error('the lock holder exited'))); setTimeout(() => reject(new Error('the lock was not taken')), 15000).unref(); });
          expectRefusal(kordrun(['update', '--home', dirs.home]), 'kordrun-locked', 'update while locked');
          expectRefusal(kordrun(['service', 'stop', '--home', dirs.home]), 'kordrun-locked', 'service stop while locked');
          if ((await getHealth(port))?.collector_version !== releases.base.collector_version) throw new Error('the collector changed');
        } finally { holder.kill(); }
      });
      await evidence.check('remove', 'AC-15', 'real-service', 'remove deletes the managed task, install folder, plugin and home entries; keeps the data and registrations, foreign state and the second task', async () => {
        const dataBefore = treeHash(join(dirs.data, 'projects'));
        const json = expect(kordrun(['remove', '--home', dirs.home]), 0, 'remove');
        if (json.outcome !== 'removed') throw new Error(json.outcome);
        if (existsSync(join(dirs.config, 'skills', 'kordrun'))) throw new Error('the plugin remains');
        if (existsSync(join(dirs.install, 'app'))) throw new Error('the install folder remains');
        if (existsSync(join(dirs.home, 'installation.json'))) throw new Error('the installation state remains');
        if (myTasks().some(name => name !== otherTask)) throw new Error('a managed task remains: ' + myTasks().join(', '));
        if (await getHealth(port)) throw new Error('the collector still answers');
        if (!existsSync(join(dirs.data, 'layout.json')) || treeHash(join(dirs.data, 'projects')) !== dataBefore) throw new Error('data or registrations changed');
        if (readFileSync(join(dirs.config, 'settings.json'), 'utf8') !== foreignSettings) throw new Error('settings.json changed');
        if (treeHash(join(dirs.config, 'skills', 'other-plugin')) !== otherBefore) throw new Error('the other plugin changed');
        if (taskXml(otherTask) !== otherXml) throw new Error('the second task changed');
      });
      await evidence.check('init-after-remove', 'AC-15', 'real-service', 'a later init sees the kept data and registrations; remove again', async () => {
        expect(kordrun([...initArgs, '--tarball', tgz('base')]), 0, 'init after remove');
        const json = expect(kordrun(['project', 'list', '--home', dirs.home]), 0, 'project list');
        if (json.details.projects.length !== 1) throw new Error('the registration was lost');
        expect(kordrun(['remove', '--home', dirs.home]), 0, 'remove again');
      });
    } else {
      await evidence.check('init-no-collector', 'AC-19', 'tarball', 'init --no-collector (with --tarball) installs the plugin; a repeated init is unchanged', () => {
        const json = expect(kordrun([...initArgs, '--no-collector', '--tarball', tgz('base')]), 0, 'init');
        if (json.components.collector !== null || pluginHash() !== manifestPlugin('base')) throw new Error('unexpected components');
        if (expect(kordrun([...initArgs, '--no-collector']), 0, 'init again').outcome !== 'unchanged') throw new Error('not unchanged');
      });
      await evidence.check('service-unsupported', 'AC-09', 'tarball', 'service start/stop/status on Linux are exit 7', () => {
        for (const action of ['status', 'start', 'stop']) expect(kordrun(['service', action, '--home', dirs.home]), 7, 'service ' + action);
      });
      await evidence.check('status-doctor', 'AC-09', 'tarball', 'status and doctor report the plugin-only installation with exit 0', () => { for (const command of ['status', 'doctor']) expect(kordrun([command, '--home', dirs.home]), 0, command); });
      await evidence.check('project', 'AC-09', 'tarball', 'project register and list use the audit data directory without a service', () => {
        expect(kordrun(['project', 'register', dirs.repo, '--home', dirs.home, '--data-dir', dirs.data]), 0, 'register');
        if (expect(kordrun(['project', 'list', '--home', dirs.home, '--data-dir', dirs.data]), 0, 'list').details.projects.length !== 1) throw new Error('not listed');
      });
      await evidence.check('check-t4', 'AC-05', 'tarball', 'check refuses T4 (audit layout 2) once the audit store exists, before npm install, and kordrun version is unchanged', () => {
        // Without a store there is no layout to refuse (layout null): the refusal needs <data>/layout.json, which the project registration above created.
        if (!existsSync(join(dirs.data, 'layout.json'))) throw new Error('the audit store does not exist yet: no layout.json');
        const refused = kordrun(['check', tgz('t4'), '--home', dirs.home, '--data-dir', dirs.data, ...(mode === 'windows-service' ? [] : ['--no-collector'])]);
        expectRefusal(refused, 'incompatible-audit-layout', 'T4');
        versionIs('base');
      });
      await evidence.check('report', 'AC-19', 'tarball', 'the installed plugin runtime starts and binds a task and kordrun report runs (no collector: no events)', () => {
        runtimeCli(['prepare']);
        mkdirSync(join(dirs.repo, '.kordrun'), { recursive: true });
        writeFileSync(join(dirs.repo, '.kordrun', 'prompt.md'), 'Acceptance run task.');
        taskPath = JSON.parse(runtimeCli(['start', 'acceptance', '--prompt-file', '.kordrun/prompt.md'])).taskPath;
        runtimeCli(['bind', taskPath, '--session', 'dayflow-test-session-' + id]);
        const json = expect(kordrun(['report', taskPath]), 0, 'report');
        return { runtime: runtimeSource, api_request_count: json.details.api_request_count };
      });
      await evidence.check('plugin-update-rollback', 'AC-14', 'tarball', 'plugin-only update to T2 and rollback to T1 (no collector component)', () => {
        npmInstall('t2');
        versionIs('t2');
        const up = expect(kordrun(['update', '--home', dirs.home, '--tarball', tgz('t2')]), 0, 'update');
        if (up.outcome !== 'upgraded' || up.components.collector !== null || pluginHash() !== manifestPlugin('t2')) throw new Error('update: ' + JSON.stringify(up.components));
        const back = expect(kordrun(['rollback', '--home', dirs.home]), 0, 'rollback');
        if (back.outcome !== 'rolled-back' || pluginHash() !== manifestPlugin('base')) throw new Error('rollback: ' + JSON.stringify(back.components));
        printedCommand(back);
        versionIs('base');
      });
      await evidence.check('foreign-state-preserved', 'AC-08', 'tarball', 'foreign settings.json and skills/other-plugin are unchanged', () => {
        if (readFileSync(join(dirs.config, 'settings.json'), 'utf8') !== foreignSettings) throw new Error('settings.json changed');
        if (treeHash(join(dirs.config, 'skills', 'other-plugin')) !== otherBefore) throw new Error('the other plugin changed');
      });
      await evidence.check('remove', 'AC-15', 'tarball', 'remove deletes the plugin and the home entries and keeps the data directory', () => {
        expect(kordrun(['remove', '--home', dirs.home]), 0, 'remove');
        if (existsSync(join(dirs.config, 'skills', 'kordrun')) || existsSync(join(dirs.home, 'installation.json'))) throw new Error('managed pieces remain');
        if (!existsSync(join(dirs.data, 'layout.json'))) throw new Error('the data directory was not kept');
      });
    }
  } finally {
    // The collector log of the run (last 60 lines, redacted) goes into the results: read before the cleanup stops the collector and the temp folder is deleted.
    if (mode === 'windows-service') {
      try { evidence.meta.collector_log_tail = redact.text(readFileSync(join(dirs.data, 'collector', 'collector.log'), 'utf8')).split(/\r?\n/).filter(Boolean).slice(-60); } catch (error) { evidence.meta.collector_log_tail = ['unavailable: ' + (error.code ?? 'error')]; }
    }
    // Cleanup: every DayflowTest-<id> task this run created, and any test collector still bound to the run's port.
    await evidence.check('cleanup', 'AC-22', mode === 'windows-service' ? 'real-service' : 'fixture', 'every scheduled task and process this run created is removed', async () => {
      const removed = [];
      for (const name of myTasks()) { run('schtasks.exe', ['/Delete', '/TN', name, '/F']); removed.push(name); }
      const health = await getHealth(port);
      if (health) {
        for (const pid of new Set([health.pid, health.supervisor_pid].filter(Number.isInteger))) {
          if (WINDOWS) run('taskkill.exe', ['/PID', String(pid), '/T', '/F']); else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        }
        await sleep(1500);
      }
      if (myTasks().length) throw new Error('tasks remain: ' + myTasks().join(', '));
      if (await getHealth(port)) throw new Error('a test collector still answers on the run port');
      return { tasks_removed: removed.length };
    });
    const after = isolationSnapshot();
    evidence.meta.isolation_after = after;
    const same = JSON.stringify(before) === JSON.stringify(after);
    evidence.checks.push({ id: 'isolation', ac: 'AC-08', kind: 'real-service', description: 'the live Dayflow collector tasks, its install and store and the owner Claude files are unchanged', status: same ? 'passed' : 'failed', ms: 0,
      detail: same ? null : Object.keys(before).filter(key => before[key] !== after[key]) });
    evidence.meta.not_covered = ['AC-20 and AC-24 (hosted CI line and accepted release_hash) are recorded from the pull request by the coordinator, not by this script',
      'the scheduler call order of the upgrade is asserted by the fixture tests'];
    if (!values['keep-temp']) rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 });
    evidence.write(out, 'results');
  }
  return evidence.ok ? 0 : 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: { repo: { type: 'string' }, commit: { type: 'string' }, out: { type: 'string' }, mode: { type: 'string' },
    tarballs: { type: 'string' }, 'keep-clones': { type: 'boolean' }, 'keep-temp': { type: 'boolean' } } });
  const phase = positionals[0];
  (phase === 'build' ? build(values) : phase === 'run' ? runPhase(values) : Promise.reject(new Error('Use build or run.')))
    .then(code => { process.exitCode = code; }, error => { console.error(error.message); process.exitCode = 2; });
}
