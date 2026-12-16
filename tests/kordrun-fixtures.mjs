// Shared fixtures for the step 7 tests (release, CLI, collector switch, recovery, guard).
// Everything runs in isolated temporary directories. Nothing touches the real home, the real Claude directory,
// real services, ports 4319/4320, the user's npm prefix or cache, or the network.
//
// Like config-fixtures.mjs this module imports nothing from tools/ or scripts/ at load time (product modules are
// loaded lazily by the helpers that need them), so a missing or broken product module fails only the tests that use it.
//
// Contents:
//  - generic helpers (ports, health, OTLP, snapshots);
//  - a tar writer for malformed and hand-made archives;
//  - a release builder: a copy of the checkout's package file set, optionally modified (variants T1..T4, CRLF),
//    packed through scripts/release-pack.mjs, cached for the life of the test process;
//  - the "world": isolated locations plus a file-backed fake Task Scheduler whose `run` spawns a REAL supervisor
//    (`node <install>/app/collector.mjs run --config <install>/install.json`), tracks the processes and kills them;
//  - in-process and child-process CLI runners (the child process is used for crash points and for guard tests).
import assert from 'node:assert/strict';
import { suite, test as nodeTest } from 'node:test';
import { createHash, randomUUID } from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import {
  appendFileSync, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { REPO, initRepository, isolatedGitEnv } from './config-fixtures.mjs';
import { requestJson } from '../tools/cli/health-probe.mjs';

export { REPO };
export const FIXTURES_FILE = fileURLToPath(import.meta.url);
export const TEST_PREFIX = 'DayflowTest-';
export const LEGACY_TASK_NAMES = ['DayflowTokenCollector', 'Dayflow\\TokenCollector'];
export const REAL_TMP = realpathSync.native(tmpdir());
export const sha256 = value => createHash('sha256').update(value).digest('hex');
export const sleep = ms => new Promise(accept => setTimeout(accept, ms));
/** Rejects after `ms` unless the promise settles first; the timer never keeps the process alive. */
export async function withTimeout(promise, ms, what) {
  let timer;
  try { return await Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('Timed out: ' + what)), ms); })]); } finally { clearTimeout(timer); }
}
export const product = rel => pathToFileURL(join(REPO, ...rel.split('/'))).href;
export const importProduct = rel => import(product(rel));
export const HEX64 = /^[0-9a-f]{64}$/;
// The step 7 exit codes of the CLI (R1 section 3, R2 section 2).
export const CLI_EXIT = Object.freeze({ OK: 0, REFUSED: 1, USAGE: 2, NOT_INSTALLED: 3, UNHEALTHY: 4, RESTORED: 5, RESTORE_FAILED: 6, UNSUPPORTED: 7 });

// --------------------------------------------------------------------------------------------------
// Generic helpers
// --------------------------------------------------------------------------------------------------
export async function waitFor(check, { timeoutMs = 30000, intervalMs = 100, what = 'condition' } = {}) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const value = await check();
    if (value) return value;
    if (Date.now() > deadline) throw new Error('Timed out waiting for ' + what);
    await sleep(intervalMs);
  }
}

// Test ports (F001 F2). "Bind port 0, close, hand out" raced across concurrently running test files: the OS could give
// the same ephemeral number to another process (or to an outbound connection) before the collector bound it. Ports now
// come from a fixed range below both OS ephemeral ranges (Windows 49152-65535, Linux 32768-60999), each claimed across
// processes by exclusive creation of <claim dir>/<port>.claim holding the claimant's PID, confirmed by a bind, and held
// until this process exits. A claim whose PID is dead (a killed test process) is reclaimed under an exclusive
// <port>.reclaim file, so two reclaimers cannot both win. 4319 and 4320 are never handed out.
export const TEST_PORT_RANGE = Object.freeze({ first: 20000, last: 29999 });
export const PORT_CLAIM_DIR = join(REAL_TMP, 'kordrun-test-port-claims');
const RESERVED_PORTS = new Set([4319, 4320]);
const STALE_CLAIM_MS = 60_000;
const ownClaims = new Map(); // port -> claim file content written by this process
let releaseHooked = false;
const claimHolderAlive = pid => Number.isSafeInteger(pid) && pid > 0 && pidAlive(pid); // pidAlive: defined below (process helpers)
function ageMs(path) {
  try { return Date.now() - lstatSync(path).mtimeMs; } catch { return 0; }
}
function createExclusive(path, content) {
  try { writeFileSync(path, content, { encoding: 'utf8', flag: 'wx' }); return true; } catch (error) {
    if (error?.code === 'EEXIST') return false;
    throw error;
  }
}
/** Whether an existing claim is stale: its PID is dead, or it is unreadable/partly written and older than a minute. */
function staleClaim(path) {
  let text;
  try { text = readFileSync(path, 'utf8'); } catch (error) { return error?.code === 'ENOENT' ? { text: null } : null; }
  let pid = null;
  try { pid = JSON.parse(text).pid; } catch { /* partly written */ }
  if (Number.isSafeInteger(pid)) return claimHolderAlive(pid) ? null : { text };
  return ageMs(path) > STALE_CLAIM_MS ? { text } : null;
}
/** Claim one port across processes; true when this process now holds it. */
function claimPort(port) {
  const file = join(PORT_CLAIM_DIR, port + '.claim');
  const content = JSON.stringify({ pid: process.pid, port, claimed_at: new Date().toISOString() }) + '\n';
  if (createExclusive(file, content)) { ownClaims.set(port, content); return true; }
  const stale = staleClaim(file);
  if (!stale) return false;
  // Reclaim under an exclusive lock; the claim is replaced only while it still holds the bytes judged stale.
  const lock = join(PORT_CLAIM_DIR, port + '.reclaim');
  if (!createExclusive(lock, String(process.pid))) {
    if (ageMs(lock) > STALE_CLAIM_MS) { try { rmSync(lock, { force: true }); } catch { /* another process cleaned it */ } }
    return false;
  }
  try {
    let current = null;
    try { current = readFileSync(file, 'utf8'); } catch (error) { if (error?.code !== 'ENOENT') return false; }
    if (current !== stale.text && current !== null) return false;
    if (current !== null) rmSync(file, { force: true });
    if (!createExclusive(file, content)) return false;
    ownClaims.set(port, content);
    return true;
  } finally { try { rmSync(lock, { force: true }); } catch { /* best effort */ } }
}
/** Release a claim of this process (only while the file still holds this process's bytes). */
function releasePort(port) {
  const content = ownClaims.get(port);
  ownClaims.delete(port);
  const file = join(PORT_CLAIM_DIR, port + '.claim');
  try { if (readFileSync(file, 'utf8') === content) rmSync(file, { force: true }); } catch { /* already gone */ }
}
function canBind(port) {
  return new Promise(accept => {
    const server = createServer();
    server.once('error', () => accept(false));
    server.listen(port, '127.0.0.1', () => server.close(() => accept(true)));
  });
}
/**
 * A free loopback port for a test collector; never 4319 or 4320. Unique across every test process sharing the temporary
 * directory until the claiming process exits (claims are released on exit; a killed process's claims are reclaimed).
 */
export async function freePort() {
  mkdirSync(PORT_CLAIM_DIR, { recursive: true });
  if (!releaseHooked) {
    releaseHooked = true;
    process.once('exit', () => { for (const port of [...ownClaims.keys()]) releasePort(port); });
  }
  const size = TEST_PORT_RANGE.last - TEST_PORT_RANGE.first + 1;
  // Start at a random offset so concurrent processes rarely contend for the same claim file.
  const start = Math.floor(Math.random() * size);
  for (let step = 0; step < size; step++) {
    const port = TEST_PORT_RANGE.first + ((start + step) % size);
    if (RESERVED_PORTS.has(port) || ownClaims.has(port) || !claimPort(port)) continue;
    if (await canBind(port)) return port;
    releasePort(port); // used by something outside the tests, or excluded by the OS (for example Hyper-V ranges)
  }
  throw new Error('No free test port in ' + TEST_PORT_RANGE.first + '-' + TEST_PORT_RANGE.last + ' (claims in ' + PORT_CLAIM_DIR + ').');
}

/**
 * The collector's /health or null. A stopped collector refuses the connection at once; the timeout only matters for a
 * busy one (parallel suites on a loaded machine). Built on the CLI's requestJson (tools/cli/health-probe.mjs): its
 * timeout counts only responsive time, so a stall of this test process does not discard an answer that is already
 * there, and requestJson opens a fresh connection each time (no agent, `connection: close`), so a pooled keep-alive
 * socket that the collector closed while this process was stalled is never reused and reset (ECONNRESET), which
 * would report a live collector as gone. A 2xx reply gives its body (null when not JSON); anything else gives null.
 */
export async function getHealth(port, { timeoutMs = 5000 } = {}) {
  const result = await requestJson({ port, path: '/health', timeoutMs });
  return result && result.status >= 200 && result.status < 300 ? result.body : null;
}

export async function postLogs(port, payload) {
  const response = await fetch('http://127.0.0.1:' + port + '/v1/logs', {
    method: 'POST', headers: { 'content-type': 'application/json' },
    body: typeof payload === 'string' ? payload : JSON.stringify(payload), signal: AbortSignal.timeout(5000),
  });
  return response.status;
}

/** A synthetic OTLP log batch with one claude_code.api_request record (no real Claude is involved). */
export function otlpPayload(values = {}) {
  const attrs = {
    'session.id': 'dayflow-test-' + randomUUID(), 'event.name': 'api_request', 'event.timestamp': new Date().toISOString(),
    agent_id: 'agent-1', model: 'claude-opus-5-5', effort: 'high', request_id: 'request-' + randomUUID(),
    input_tokens: 10, output_tokens: 3, cache_read_tokens: 4, cache_creation_tokens: 2, duration_ms: 100, ...values,
  };
  return { resourceLogs: [{ resource: { attributes: [] }, scopeLogs: [{ logRecords: [{
    body: { stringValue: 'claude_code.api_request' },
    attributes: Object.entries(attrs).map(([key, value]) => ({ key, value: typeof value === 'number' ? { doubleValue: value } : { stringValue: value } })),
  }] }] }] };
}

const unxml = text => text.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const xmlTag = (text, name) => text.match(new RegExp(`<${name}>([\\s\\S]*?)</${name}>`))?.[1];

const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
/** The command line of a process, or null (Windows: CIM; elsewhere: /proc). */
async function commandLineOf(pid) {
  if (process.platform !== 'win32') { try { return readFileSync('/proc/' + pid + '/cmdline', 'utf8').split(String.fromCharCode(0)).join(' '); } catch { return null; } }
  return new Promise(done => {
    let out = '';
    const child = spawn('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `(Get-CimInstance Win32_Process -Filter "ProcessId=${Number(pid)}").CommandLine`], { windowsHide: true, stdio: ['ignore', 'pipe', 'ignore'] });
    child.stdout.on('data', chunk => { out += chunk; });
    child.on('error', () => done(null));
    child.on('exit', () => done(out.trim() || null));
  });
}
const slashes = text => String(text).replace(/\\/g, '/').toLowerCase();
const pathNamed = (line, dir) => slashes(line).includes(slashes(dir));

function guardedRemove(target, prefix) {
  const part = relative(REAL_TMP, resolve(target));
  assert.ok(part.startsWith(prefix) && !part.includes(sep) && !part.includes('..'), 'refusing to remove ' + target);
  rmSync(target, { recursive: true, force: true, maxRetries: 12, retryDelay: 250 });
}

/** Relative path to a content hash, 'dir' or 'link' for everything below `dir`; null when `dir` does not exist. */
export function snapshotTree(dir, { ignore = [] } = {}) {
  if (!existsSync(dir)) return null;
  const out = {};
  const visit = (current, prefix) => {
    for (const name of readdirSync(current).sort()) {
      const full = join(current, name), rel = prefix + name;
      if (ignore.some(pattern => pattern.test(rel))) continue;
      const stat = lstatSync(full);
      if (stat.isSymbolicLink()) out[rel] = 'link';
      else if (stat.isDirectory()) { out[rel] = 'dir'; visit(full, rel + '/'); } else out[rel] = sha256(readFileSync(full));
    }
  };
  visit(dir, '');
  return out;
}

export const readJson = path => JSON.parse(readFileSync(path, 'utf8'));
export function deepFreeze(value) {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) { Object.freeze(value); for (const item of Object.values(value)) deepFreeze(item); }
  return value;
}

/** Environment for spawned processes: inherited variables minus anything that could point at the real account. */
export function cleanEnv(extra = {}) {
  const env = {};
  for (const [key, value] of Object.entries(process.env)) {
    if (/^(OTEL_|CLAUDE|DAYFLOW_|KORDRUN_|NODE_TEST_|ANTHROPIC_|XDG_|npm_)/i.test(key)) continue;
    env[key] = value;
  }
  Object.assign(env, extra);
  for (const [key, value] of Object.entries(extra)) if (value === undefined) delete env[key];
  return env;
}

// --------------------------------------------------------------------------------------------------
// tar writer (ustar, pax, GNU long names) for hand-made and malformed archives
// --------------------------------------------------------------------------------------------------
const octal = (value, width) => value.toString(8).padStart(width - 1, '0') + '\0';

/** One 512-byte header block. `type` is the typeflag character. */
export function tarHeader({ name, size = 0, type = '0', prefix = '', mode = 0o644, linkname = '', badChecksum = false }) {
  const block = Buffer.alloc(512);
  const put = (text, offset, width) => block.write(text, offset, Math.min(width, Buffer.byteLength(text)), 'utf8');
  put(name, 0, 100);
  put(octal(mode, 8), 100, 8);
  put(octal(0, 8), 108, 8);
  put(octal(0, 8), 116, 8);
  put(octal(size, 12), 124, 12);
  put(octal(0, 12), 136, 12);
  block.fill(0x20, 148, 156);
  block.write(type, 156, 1, 'latin1');
  put(linkname, 157, 100);
  block.write('ustar\0', 257, 6, 'latin1');
  block.write('00', 263, 2, 'latin1');
  put(prefix, 345, 155);
  let sum = 0;
  for (const byte of block) sum += byte;
  const text = octal(sum + (badChecksum ? 7 : 0), 7);
  block.write(text.slice(0, 6) + '\0 ', 148, 8, 'latin1');
  return block;
}

const padded = data => {
  const rest = data.length % 512;
  return rest === 0 ? data : Buffer.concat([data, Buffer.alloc(512 - rest)]);
};

/** A pax extended header record list as the data of an `x` or `g` entry. */
export function paxData(records) {
  return Buffer.concat(Object.entries(records).map(([key, value]) => {
    const body = ` ${key}=${value}\n`;
    let length = Buffer.byteLength(body) + 1;
    while (String(length).length + Buffer.byteLength(body) !== length) length = String(length).length + Buffer.byteLength(body);
    return Buffer.from(length + body, 'utf8');
  }));
}

/**
 * Builds a tar archive. Entries: { name, data?, type?, prefix?, linkname?, mode?, badChecksum?, size? } where `data` is a
 * string or Buffer. `type` defaults to '0' (regular file); use '5' for a directory, 'x'/'g' for pax (data from paxData),
 * 'L' for a GNU long name, '2' symlink, '1' hard link, '3' character device, '6' FIFO. `size` overrides the header size.
 */
export function buildTar(entries, { trailer = true } = {}) {
  const parts = [];
  for (const entry of entries) {
    const data = entry.data === undefined ? Buffer.alloc(0) : Buffer.from(entry.data);
    parts.push(tarHeader({ ...entry, size: entry.size ?? data.length }));
    if (data.length) parts.push(padded(data));
  }
  if (trailer) parts.push(Buffer.alloc(1024));
  return Buffer.concat(parts);
}

/** A gzip file holding a tar of `files` (relative name to text/Buffer) below `package/`, plus optional extra raw entries. */
export function packageTarball(files, { extra = [], root = 'package', directories = true } = {}) {
  const entries = [];
  if (directories) entries.push({ name: root + '/', type: '5', mode: 0o755 });
  for (const [name, data] of Object.entries(files)) entries.push({ name: root + '/' + name, data });
  return gzipSync(buildTar([...entries, ...extra]));
}

export function writeTemp(dir, name, data) {
  const path = join(dir, name);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  return path;
}

// --------------------------------------------------------------------------------------------------
// Isolated npm
// --------------------------------------------------------------------------------------------------
/** The npm CLI script: npm_execpath when running under npm, otherwise the npm bundled next to this Node. */
export function npmCli() {
  const candidates = [process.env.npm_execpath, join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js'),
    join(dirname(process.execPath), '..', 'lib', 'node_modules', 'npm', 'bin', 'npm-cli.js')];
  const found = candidates.find(path => path && /npm-cli\.js$/.test(path) && existsSync(path));
  assert.ok(found, 'cannot find the npm CLI; run the tests through npm');
  return resolve(found);
}

/** npm environment with its own cache, user config and an unreachable registry (offline). */
export function npmEnvironment(dir) {
  mkdirSync(dir, { recursive: true });
  const config = join(dir, 'empty.npmrc'), globalConfig = join(dir, 'empty-global.npmrc');
  writeFileSync(config, '');
  writeFileSync(globalConfig, '');
  return {
    ...cleanEnv(), npm_config_cache: join(dir, 'npm-cache'), npm_config_userconfig: config, npm_config_globalconfig: globalConfig,
    npm_config_registry: 'http://127.0.0.1:1', npm_config_offline: 'true', npm_config_audit: 'false', npm_config_fund: 'false',
    npm_config_update_notifier: 'false', npm_execpath: npmCli(),
  };
}

export function runNpm(args, { cwd, env, timeout = 180000 } = {}) {
  return spawnSync(process.execPath, [npmCli(), ...args], { cwd, env, encoding: 'utf8', timeout, windowsHide: true });
}

// --------------------------------------------------------------------------------------------------
// Process-lifetime workspace and the release builder
// --------------------------------------------------------------------------------------------------
let workspaceDir = null;
/** A temporary directory that lives for the whole test process and is removed when it exits. */
export function workspace() {
  if (!workspaceDir) {
    workspaceDir = mkdtempSync(join(REAL_TMP, 'kordrun-s7-ws-'));
    process.once('exit', () => { try { guardedRemove(workspaceDir, 'kordrun-s7-ws-'); } catch { /* best effort */ } });
  }
  return workspaceDir;
}

let fileList = null;
/** The checkout's package file set, exactly as `npm pack` selects it (the same call as `npm run pack:local`). */
export function packageFiles() {
  if (!fileList) {
    const result = runNpm(['pack', '--dry-run', '--json', '--ignore-scripts', '--offline'], { cwd: REPO, env: npmEnvironment(join(workspace(), 'npm-list')) });
    assert.equal(result.status, 0, result.stderr || result.error?.message);
    fileList = JSON.parse(result.stdout)[0].files.map(item => item.path);
  }
  return fileList;
}

const bumpVersion = (version, by) => {
  assert.match(version, /\d+$/, 'package version must end in a number to derive T2..T4');
  return version.replace(/(\d+)$/, number => String(Number(number) + by));
};
const replaceOnce = (text, pattern, replacement, what) => {
  assert.match(text, pattern, 'fixture mutation target not found: ' + what);
  return text.replace(pattern, replacement);
};

/**
 * Release variants (R2 section 4, wave 3): `base` is T1 (the checkout as it is). `bump` adds to the last number of the base version.
 * t2 changes an APP_FILES file (distinct collector version), t3 additionally exits at startup, t4 declares only audit layout 2,
 * crlf is the same content with CRLF line endings and BOMs (the release identity must not change).
 */
export const VARIANTS = {
  base: {},
  crlf: { crlf: true },
  t2: { bump: 1, mutate: { 'tools/workflow/collector.mjs': text => text + '\n// step 7 fixture: T2 collector change\n' } },
  t3: { bump: 2, mutate: { 'tools/workflow/collector.mjs': text => text + "\nif (process.argv.includes('run') || process.argv.includes('worker')) process.exit(3); // step 7 fixture: T3 exits at startup\n" } },
  t4: { bump: 3, mutate: { 'tools/cli/compat.mjs': text => replaceOnce(text, /audit_layouts:\s*Object\.freeze\(\[1\]\)|audit_layouts:\s*\[1\]/, 'audit_layouts: [2]', 'audit_layouts') } },
  // Same base version as T1 with a different collector (an equal base version with a different hash).
  t1b: { mutate: { 'tools/workflow/collector.mjs': text => text + '\n// step 7 fixture: T1b collector change\n' } },
};

const TEXT_FILE = /\.(?:mjs|json|md|yml|yaml)$/;
function toCrlf(copy) {
  for (const name of packageFiles()) {
    if (!TEXT_FILE.test(name)) continue;
    const path = join(copy, ...name.split('/'));
    if (!existsSync(path)) continue;
    let text = readFileSync(path, 'utf8').replace(/\r?\n/g, '\r\n');
    // A BOM in front of a shebang is not valid, and the packing scripts must stay runnable.
    if (/\.(?:md|mjs)$/.test(name) && !text.startsWith('#!') && !name.startsWith('scripts/')) text = '﻿' + text;
    writeFileSync(path, text);
  }
}

/** A fresh directory holding a copy of the checkout's package file set (what `npm pack` would pack). */
export function copyPackageFiles(prefix = 'copy') {
  const copy = mkdtempSync(join(workspace(), prefix + '-'));
  for (const rel of packageFiles()) {
    const from = join(REPO, ...rel.split('/'));
    if (!existsSync(from)) continue;
    mkdirSync(dirname(join(copy, ...rel.split('/'))), { recursive: true });
    cpSync(from, join(copy, ...rel.split('/')));
  }
  return copy;
}

/** Applies a variant (version bump, text mutations, CRLF) to a directory that holds a copy of the package files. */
export function applyVariant(copy, name) {
  const spec = VARIANTS[name];
  assert.ok(spec, 'unknown release variant ' + name);
  if (spec.bump) {
    const file = join(copy, 'package.json');
    const pkg = readJson(file);
    pkg.version = bumpVersion(pkg.version, spec.bump);
    writeFileSync(file, JSON.stringify(pkg, null, 2) + '\n');
  }
  for (const [rel, change] of Object.entries(spec.mutate ?? {})) {
    const file = join(copy, ...rel.split('/'));
    assert.ok(existsSync(file), 'fixture mutation target missing: ' + rel);
    writeFileSync(file, change(readFileSync(file, 'utf8')));
  }
  if (spec.crlf) toCrlf(copy);
  return copy;
}

// CLI operations of a world run IN this process. A synchronous build (spawnSync, Atomics.wait) while one is in flight stalls its event loop: its
// health probes time out and a running collector is reported as stopped. Builds therefore happen before the tests start (suiteOf prebuild); this guard
// turns a build inside a running CLI operation into an explicit failure instead of a flaky one.
let cliInFlight = 0;
function assertNoCliInFlight(what) {
  assert.equal(cliInFlight, 0, 'a synchronous release build must not run while a CLI operation is in flight (' + what + '); list the variant in suiteOf(..., { prebuild })');
}

function buildFresh(name) {
  assert.ok(VARIANTS[name], 'unknown release variant ' + name);
  assertNoCliInFlight('building ' + name);
  return packRelease(applyVariant(copyPackageFiles('build-' + name), name), name);
}

/** Runs scripts/release-pack.mjs in `root` (a copy of the package files) and returns the build record. */
export function packRelease(root, name = 'custom') {
  assert.ok(existsSync(join(root, 'scripts', 'release-pack.mjs')), 'scripts/release-pack.mjs does not exist yet');
  const run = spawnSync(process.execPath, [join(root, 'scripts', 'release-pack.mjs')], {
    cwd: root, env: npmEnvironment(join(workspace(), 'npm-' + randomUUID().slice(0, 8))), encoding: 'utf8', timeout: 240000, windowsHide: true,
  });
  assert.equal(run.status, 0, 'release-pack failed: ' + (run.stderr || run.error?.message || run.stdout));
  const line = run.stdout.split(/\r?\n/).map(item => item.trim()).filter(Boolean).at(-1);
  const stdout = JSON.parse(line);
  const tarballs = readdirSync(join(root, 'dist')).filter(item => item.endsWith('.tgz'));
  assert.equal(tarballs.length, 1, 'release-pack must leave exactly one tarball in dist/: ' + tarballs.join(', '));
  const tgz = join(root, 'dist', tarballs[0]);
  const sidecar = tgz + '.json';
  assert.ok(existsSync(sidecar), 'sidecar ' + tarballs[0] + '.json is missing');
  return { name, root, tgz, sidecar, stdout, info: readJson(sidecar), version: stdout.version, release_hash: stdout.release_hash, tarball_sha256: stdout.tarball_sha256, stderr: run.stderr };
}

// --------------------------------------------------------------------------------------------------
// Shared release-build cache (repair round 1, MA5)
// --------------------------------------------------------------------------------------------------
// Test files run in separate processes and each needs the same few release variants. A build takes 10 to 35 s, so the builds are
// kept in the OS temp directory (never in the checkout), keyed by a fingerprint of the sources and the variant:
//   <tmp>/kordrun-s7-build-cache/<key>/{build.json, <tarball>.tgz, <tarball>.tgz.json, package/}
// An entry becomes visible only through ONE atomic rename of a complete staging directory, so a partial build is never used, and a
// `<key>.lock` directory makes concurrent files wait for the first builder instead of building the same variant again. Entries
// older than a day are pruned on a miss. Set KORDRUN_S7_NO_BUILD_CACHE=1 to bypass the cache.
const CACHE_ROOT = join(REAL_TMP, 'kordrun-s7-build-cache');
const CACHE_TTL_MS = 24 * 3600 * 1000;
const LOCK_STALE_MS = 12 * 60 * 1000;
const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

let fingerprint = null;
/** A hash of every source file of the checkout that can end up in a tarball (everything but VCS data, dependencies, outputs and task audits). */
function sourceFingerprint() {
  if (fingerprint) return fingerprint;
  const hash = createHash('sha256');
  hash.update(process.version + '\0');
  const skip = new Set(['.git', 'node_modules', 'dist']);
  const walk = (dir, rel) => {
    for (const entry of readdirSync(dir, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
      const next = rel ? rel + '/' + entry.name : entry.name;
      if (skip.has(entry.name) || next === 'docs/tasks' || entry.name.endsWith('.tgz')) continue;
      if (entry.isDirectory()) walk(join(dir, entry.name), next);
      else if (entry.isFile()) { hash.update(next + '\0'); hash.update(readFileSync(join(dir, entry.name))); hash.update('\0'); }
    }
  };
  walk(REPO, '');
  fingerprint = hash.digest('hex');
  return fingerprint;
}
const variantKey = name => createHash('sha256')
  .update(sourceFingerprint() + '\0' + name + '\0' + JSON.stringify(VARIANTS[name], (key, value) => (typeof value === 'function' ? value.toString() : value)))
  .digest('hex').slice(0, 24);

function renameDirectory(from, to) {
  for (let attempt = 0; ; attempt += 1) {
    try { renameSync(from, to); return true; } catch (error) {
      if (existsSync(to)) return false; // another process published the same entry first
      if (attempt >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(error.code)) throw error;
      sleepSync(150);
    }
  }
}
function readEntry(dir) {
  const meta = readJson(join(dir, 'build.json'));
  const tgz = join(dir, meta.file);
  return { name: meta.name, root: null, tgz, sidecar: tgz + '.json', stdout: meta.stdout, info: readJson(tgz + '.json'), version: meta.stdout.version, release_hash: meta.stdout.release_hash,
    tarball_sha256: meta.stdout.tarball_sha256, stderr: '', cached: true, cacheDir: dir };
}
function pruneCache() {
  try {
    for (const entry of readdirSync(CACHE_ROOT)) {
      const path = join(CACHE_ROOT, entry);
      if (Date.now() - lstatSync(path).mtimeMs > CACHE_TTL_MS) rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
    }
  } catch { /* best effort: another process may be pruning too */ }
}
/** One line per use of the cache (hit, miss with the build time, wait) for measuring; best effort. */
function logCache(event, name, ms) {
  try { appendFileSync(join(CACHE_ROOT, 'cache.log'), JSON.stringify({ at: new Date().toISOString(), pid: process.pid, event, variant: name, ms }) + '\n'); } catch { /* best effort */ }
}
/**
 * A PRIVATE copy of a cache entry (tarball and sidecar, a few MB) in this process's workspace. Nothing of the process points into the
 * shared cache after this, so a concurrent prune, rebuild or a deletion of the cache directory cannot break a test that is running.
 */
function snapshotEntry(dir) {
  const entry = readEntry(dir);
  const own = join(workspace(), 'build-' + entry.name + '-' + randomUUID().slice(0, 8));
  mkdirSync(own, { recursive: true });
  const file = entry.tgz.split(/[\\/]/).pop();
  cpSync(entry.tgz, join(own, file));
  cpSync(entry.sidecar, join(own, file + '.json'));
  return { ...entry, tgz: join(own, file), sidecar: join(own, file + '.json'), cacheDir: undefined };
}

function buildCached(name) {
  assert.ok(VARIANTS[name], 'unknown release variant ' + name);
  const key = variantKey(name);
  const final = join(CACHE_ROOT, key), lock = final + '.lock';
  const ready = () => existsSync(join(final, 'build.json'));
  const started = Date.now();
  let unreadable = 0;
  for (;;) {
    mkdirSync(CACHE_ROOT, { recursive: true }); // the directory may have been deleted meanwhile
    if (ready()) {
      try {
        const entry = snapshotEntry(final);
        logCache(Date.now() - started > 600 ? 'wait-hit' : 'hit', name, Date.now() - started);
        return entry;
      } catch {
        // Deleted or replaced while it was read: look again, and drop an entry that stays unreadable.
        unreadable += 1;
        if (unreadable >= 3) rmSync(final, { recursive: true, force: true });
        continue;
      }
    }
    try { mkdirSync(lock); break; } catch (error) {
      if (error.code === 'ENOENT') continue; // the cache directory vanished: it is created again at the top
      if (error.code !== 'EEXIST') throw error;
      let age = 0;
      try { age = Date.now() - lstatSync(lock).mtimeMs; } catch { continue; }
      if (age > LOCK_STALE_MS || Date.now() - started > LOCK_STALE_MS) { rmSync(lock, { recursive: true, force: true }); continue; }
      assertNoCliInFlight('waiting for the build cache lock');
      sleepSync(500); // another test file is building this variant
    }
  }
  const staging = join(CACHE_ROOT, '.staging-' + randomUUID());
  try {
    if (ready()) { try { return snapshotEntry(final); } catch { /* build it below */ } }
    pruneCache();
    const built = Date.now();
    const record = buildFresh(name);
    logCache('miss', name, Date.now() - built);
    // Publishing is best effort: the build itself (in this process's workspace) is what the caller uses, so a cache that vanished or
    // was replaced meanwhile only costs the next file a rebuild.
    try {
      mkdirSync(CACHE_ROOT, { recursive: true });
      mkdirSync(staging);
      const file = record.tgz.split(/[\\/]/).pop();
      cpSync(record.tgz, join(staging, file));
      cpSync(record.sidecar, join(staging, file + '.json'));
      writeFileSync(join(staging, 'build.json'), JSON.stringify({ name, file, stdout: record.stdout }));
      if (!renameDirectory(staging, final)) rmSync(staging, { recursive: true, force: true });
    } catch { /* not published */ }
    return record;
  } finally {
    rmSync(staging, { recursive: true, force: true });
    rmSync(lock, { recursive: true, force: true });
  }
}

const builds = new Map();
/** The build of a variant: from the shared cache when it exists, built (once, atomically published) otherwise; memoized per process. */
export function buildRelease(name = 'base') {
  if (!builds.has(name)) builds.set(name, process.env.KORDRUN_S7_NO_BUILD_CACHE === '1' ? buildFresh(name) : buildCached(name));
  return builds.get(name);
}

/** A second, independent build of a variant (a different directory), for rebuild equality. */
export function rebuildRelease(name = 'base') { return buildFresh(name); }

/** Writes the entries of a tarball below `dest` (the `package/` prefix is removed) and returns `dest`. */
export async function extractTarball(tgz, dest) {
  const { readTarball } = await importProduct('tools/cli/tar.mjs');
  const { entries } = readTarball(tgz);
  for (const [name, bytes] of entries) {
    const rel = name.replace(/^package\//, '');
    if (!rel || rel.endsWith('/')) continue;
    assert.ok(!rel.split('/').includes('..') && !rel.startsWith('/'), 'unsafe entry ' + name);
    writeTemp(dest, rel, bytes);
  }
  return dest;
}

const extracted = new Map();
/** The installed-package equivalent of a variant (its tarball extracted once per process, into the workspace; treat it as read-only, or copy it). */
export async function packageRoot(name = 'base') {
  if (!extracted.has(name)) {
    const build = buildRelease(name);
    extracted.set(name, extractTarball(build.tgz, join(workspace(), 'pkg-' + name + '-' + randomUUID().slice(0, 8))));
  }
  return extracted.get(name);
}

/** A writable copy of an extracted package. */
export async function copyPackage(name, dest) {
  cpSync(await packageRoot(name), dest, { recursive: true });
  return dest;
}

/** Entries of a variant's tarball as a Map of relative name to Buffer (read by the product reader). */
export async function tarballEntries(name = 'base') {
  const { readTarball } = await importProduct('tools/cli/tar.mjs');
  return readTarball(buildRelease(name).tgz).entries;
}

/** Writes a tarball from entries of a Map (name relative to package/ or already prefixed), replacing `edit` results. */
export function rewriteTarball(entries, dest, edit = map => map) {
  const map = edit(new Map(entries));
  const files = {};
  for (const [name, bytes] of map) {
    if (name.endsWith('/')) continue;
    files[name.replace(/^package\//, '')] = bytes;
  }
  writeFileSync(dest, packageTarball(files));
  return dest;
}

// --------------------------------------------------------------------------------------------------
// File-backed fake Task Scheduler with real supervisors
// --------------------------------------------------------------------------------------------------
/**
 * A scheduler whose state lives in `<dir>/tasks.json`, calls in `<dir>/calls.jsonl`, spawned PIDs in `<dir>/pids.json` and
 * armed faults in `<dir>/faults.json`, so the parent test process and crash child processes see the same world.
 * `run` starts `node <installDir>/app/collector.mjs run --config <installDir>/install.json` as a real process.
 * Faults: { create: n, run: n, enable: n, disable: n, remove: n } make the next n calls of that kind throw;
 * { skipSpawn: true } makes `run` succeed without starting anything (a task that never becomes healthy).
 */
export function createFileScheduler({ dir, installDir, dataDir, env }) {
  mkdirSync(dir, { recursive: true });
  const tasksFile = join(dir, 'tasks.json'), callsFile = join(dir, 'calls.jsonl'), pidsFile = join(dir, 'pids.json'), faultsFile = join(dir, 'faults.json');
  const read = (file, fallback) => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return fallback; } };
  const tasks = () => read(tasksFile, {});
  const save = value => writeFileSync(tasksFile, JSON.stringify(value));
  const quick = path => { try { return sha256(readFileSync(path)).slice(0, 12); } catch { return null; } };
  const installVersion = () => read(join(installDir, 'install.json'), {}).version ?? null;
  const record = (op, name) => {
    appendFileSync(callsFile, JSON.stringify({
      op, name, at: Date.now(), app: quick(join(installDir, 'app', 'collector.mjs')), install_version: installVersion(),
      lock: existsSync(join(dataDir, 'collector', 'instance.lock')), marker: existsSync(join(installDir, 'install.previous.json')),
      app_old: existsSync(join(installDir, 'app.old')),
    }) + '\n');
  };
  const fault = kind => {
    const faults = read(faultsFile, {});
    if (typeof faults[kind] === 'number' && faults[kind] > 0) {
      faults[kind] -= 1;
      writeFileSync(faultsFile, JSON.stringify(faults));
      throw new Error(kind + ' failed (injected)');
    }
  };
  const need = name => {
    assert.ok(typeof name === 'string' && name.startsWith(TEST_PREFIX) && !name.includes('\\'), 'the fake scheduler refuses the task name ' + name);
    return name;
  };
  const spawnSupervisor = () => {
    const child = spawn(process.execPath, [join(installDir, 'app', 'collector.mjs'), 'run', '--config', join(installDir, 'install.json')], {
      cwd: dir, env, windowsHide: true, stdio: 'ignore', detached: process.platform !== 'win32',
    });
    child.on('error', () => {});
    child.unref();
    if (child.pid) {
      writeFileSync(pidsFile, JSON.stringify([...read(pidsFile, []), child.pid]));
      // The supervisors of this world that have not exited (live.json). pids.json keeps the whole history; a PID that exited can be
      // reused by another world's process, so the exec stub vouches for and kills only the pids listed here.
      const liveFile = join(dir, 'live.json');
      writeFileSync(liveFile, JSON.stringify([...read(liveFile, []).filter(pid => pid !== child.pid), child.pid]));
      child.on('exit', () => { try { writeFileSync(liveFile, JSON.stringify(read(liveFile, []).filter(pid => pid !== child.pid))); } catch { /* the world is gone */ } });
    }
  };
  return {
    create(name, xml) { need(name); record('create', name); fault('create'); const all = tasks(); all[name] = { xml, enabled: true }; save(all); },
    run(name) {
      need(name); record('run', name); fault('run');
      const task = tasks()[name];
      assert.ok(task, 'run of a missing task ' + name);
      if (task.enabled && !read(faultsFile, {}).skipSpawn) spawnSupervisor();
    },
    end(name) { need(name); record('end', name); },
    enable(name) { need(name); record('enable', name); fault('enable'); const all = tasks(); assert.ok(all[name], 'enable of a missing task'); all[name].enabled = true; save(all); },
    disable(name) { need(name); record('disable', name); fault('disable'); const all = tasks(); assert.ok(all[name], 'disable of a missing task'); all[name].enabled = false; save(all); },
    remove(name) { need(name); record('remove', name); fault('remove'); const all = tasks(); delete all[name]; save(all); },
    query(name) {
      record('query', name);
      const task = tasks()[name];
      if (!task) return { exists: false };
      return { exists: true, enabled: task.enabled, actionCommand: (unxml(xmlTag(task.xml, 'Command') ?? '') + ' ' + unxml(xmlTag(task.xml, 'Arguments') ?? '')).trim() };
    },
    list: prefix => Object.keys(tasks()).filter(name => name.startsWith(prefix)),
  };
}

/** A scheduler for tests that must never reach the machine: queries say "absent", every change throws. Calls are recorded. */
export function createDenyScheduler({ dir }) {
  mkdirSync(dir, { recursive: true });
  const callsFile = join(dir, 'calls.jsonl');
  const record = (op, name) => appendFileSync(callsFile, JSON.stringify({ op, name }) + '\n');
  const deny = op => name => { record(op, name); throw new Error('the scheduler must not be reached: ' + op + ' ' + name); };
  return { create: deny('create'), run: deny('run'), end: deny('end'), enable: deny('enable'), disable: deny('disable'), remove: deny('remove'),
    query(name) { record('query', name); return { exists: false }; }, list(prefix = '') { record('list', prefix); return []; } };
}

export const readCalls = dir => {
  try { return readFileSync(join(dir, 'calls.jsonl'), 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)); } catch { return []; }
};

/** Stub for child_process.execFileSync as the collector uses it: no git, no real taskkill, no PowerShell. */
export function createExecStub({ dir, installDir, onKill } = {}) {
  // Live supervisors of THIS world only: listed in live.json and still running. A PID that exited may belong to another world's process by now.
  const liveSupervisors = () => {
    let listed = [];
    try { listed = JSON.parse(readFileSync(join(dir, 'live.json'), 'utf8')); } catch { /* none */ }
    return listed.filter(pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } });
  };
  const calls = [];
  const stub = (file, args = [], options = {}) => {
    const name = String(file).replace(/^.*[\\/]/, '').toLowerCase();
    calls.push([name, ...args]);
    if (name === 'git') throw new Error('git is not available in the fixture');
    if (name === 'taskkill.exe' || name === 'taskkill') {
      const pid = Number(args[args.indexOf('/PID') + 1]);
      if (!liveSupervisors().includes(pid)) {
        // Not a live supervisor of this world (it exited, its PID may be reused by another world's process): never kill it.
        return '';
      }
      onKill?.(pid);
      try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ }
      return '';
    }
    if (name === 'powershell.exe') {
      const pid = Number(options?.env?.DAYFLOW_PID);
      if (!liveSupervisors().includes(pid)) return 'null';
      return JSON.stringify({ commandLine: `"${process.execPath}" "${join(installDir, 'app', 'collector.mjs')}" run --config "${join(installDir, 'install.json')}"`,
        created: new Date(Date.now() - 600000).toISOString(), children: [] });
    }
    if (args.includes('--version')) return process.version;
    return '';
  };
  stub.calls = calls;
  return stub;
}

// --------------------------------------------------------------------------------------------------
// The world: isolated locations for one CLI scenario
// --------------------------------------------------------------------------------------------------
/**
 * Creates the isolated locations of one scenario (nothing is created inside home, installDir or dataDir; init does that):
 * Kordrun home, Claude directory, collector install directory, audit data directory, a profile whose LOCALAPPDATA, APPDATA,
 * HOME and USERPROFILE are redirected, a free port and a DayflowTest- task base name. `t.after` stops every process and
 * removes the directory.
 */
/** `layout: 'default'` is the default Windows shape: install directory `<home>/collector` and data directory `<home>/agent-audit`, both inside the home
 * (the scheduler, the environment and the init arguments are all bound to those paths). */
export async function createWorld(t, { port, layout } = {}) {
  const dir = mkdtempSync(join(REAL_TMP, 'kordrun-s7-world-'));
  const world = {
    dir, home: join(dir, 'kordrun-home'), configHome: join(dir, 'claude-config'), installDir: join(dir, 'collector-install'), dataDir: join(dir, 'audit-data'),
    profile: join(dir, 'profile'), local: join(dir, 'profile', 'local'), roaming: join(dir, 'profile', 'roaming'), stateDir: join(dir, 'fixture-state'),
    port: port ?? await freePort(), taskBase: TEST_PREFIX + randomUUID().slice(0, 8), children: 0,
  };
  if (layout === 'default') { world.installDir = join(world.home, 'collector'); world.dataDir = join(world.home, 'agent-audit'); }
  world.settings = join(world.configHome, 'settings.json');
  for (const path of [world.local, world.roaming, world.stateDir]) mkdirSync(path, { recursive: true });
  writeFileSync(join(world.profile, '.gitconfig'), '[user]\n\tname = Fixture\n\temail = fixture@example.invalid\n[init]\n\tdefaultBranch = main\n');
  world.env = cleanEnv({
    HOME: world.profile, USERPROFILE: world.profile, LOCALAPPDATA: world.local, APPDATA: world.roaming,
    XDG_DATA_HOME: join(world.profile, 'xdg-data'), XDG_CONFIG_HOME: join(world.profile, 'xdg-config'),
    KORDRUN_REQUIRE_OVERRIDES: '1', KORDRUN_HOME: world.home, CLAUDE_CONFIG_DIR: world.configHome, KORDRUN_AUDIT_HOME: world.dataDir,
    KORDRUN_COLLECTOR_HOME: world.installDir, GIT_CONFIG_GLOBAL: join(world.profile, '.gitconfig'), GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0',
  });
  world.scheduler = createFileScheduler({ dir: world.stateDir, installDir: world.installDir, dataDir: world.dataDir, env: world.env });
  world.exec = createExecStub({ dir: world.stateDir, installDir: world.installDir });
  world.fault = (kind, value = 1) => {
    const file = join(world.stateDir, 'faults.json');
    const faults = existsSync(file) ? readJson(file) : {};
    faults[kind] = value;
    writeFileSync(file, JSON.stringify(faults));
  };
  world.clearFaults = () => rmSync(join(world.stateDir, 'faults.json'), { force: true });
  world.calls = () => readCalls(world.stateDir);
  world.ops = () => world.calls().filter(call => call.op !== 'query').map(call => call.op + ':' + call.name);
  world.clearCalls = () => rmSync(join(world.stateDir, 'calls.jsonl'), { force: true });
  world.tasks = () => { try { return readJson(join(world.stateDir, 'tasks.json')); } catch { return {}; } };
  world.taskNames = () => Object.keys(world.tasks());
  world.health = () => getHealth(world.port);
  world.pids = () => { try { return readJson(join(world.stateDir, 'pids.json')); } catch { return []; } };
  world.installJson = () => readJson(join(world.installDir, 'install.json'));
  world.stateFile = () => readJson(join(world.home, 'installation.json'));
  world.hasState = () => existsSync(join(world.home, 'installation.json'));
  /** Standard `init` arguments with every location explicit. `extra` is appended. */
  world.initArgs = (...extra) => ['init', '--home', world.home, '--config-home', world.configHome, '--install-dir', world.installDir, '--data-dir', world.dataDir,
    '--port', String(world.port), '--task-name', world.taskBase, '--wait-seconds', '25', ...extra];
  /** Snapshot of everything a lifecycle command may change (collector runtime files are ignored: heartbeats and logs). */
  world.snapshot = () => ({
    home: snapshotTree(world.home), configHome: snapshotTree(world.configHome), installDir: snapshotTree(world.installDir),
    dataDir: snapshotTree(world.dataDir, { ignore: [/^collector(\/|$)/] }), tasks: JSON.stringify(world.tasks()),
  });
  world.killAll = async () => {
    // A busy machine can miss one probe: ask up to three times before deciding that nothing runs on this world's port.
    let health = null;
    for (let attempt = 0; attempt < 3 && !health; attempt++) { health = await getHealth(world.port); if (!health && attempt < 2) await new Promise(done => setTimeout(done, 400)); }
    // Only the processes that answer on THIS world's port right now. The spawned PIDs recorded in pids.json are not killed by number: a
    // finished supervisor's PID may have been reused by another world's collector (suites run side by side), and killing it would kill that one.
    const pids = [...(health?.pid ? [health.pid] : []), ...(health?.supervisor_pid ? [health.supervisor_pid] : [])];
    for (const pid of new Set(pids)) {
      if (process.platform === 'win32') await new Promise(done => { const kill = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); kill.on('error', done); kill.on('exit', done); });
      else { try { process.kill(-pid, 'SIGKILL'); } catch { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } } }
    }
    await waitFor(async () => (await getHealth(world.port)) === null, { timeoutMs: 15000, what: 'the fixture collector to stop' }).catch(() => {});
  };
  /** The processes this world spawned (live.json, pids.json) that are still alive. */
  const spawnedAlive = () => {
    const listed = new Set();
    for (const file of ['live.json', 'pids.json']) { try { for (const pid of readJson(join(world.stateDir, file))) if (Number.isInteger(pid)) listed.add(pid); } catch { /* none */ } }
    return [...listed].filter(pidAlive);
  };
  world.cleanup = async () => {
    await world.killAll();
    try { guardedRemove(dir, 'kordrun-s7-world-'); } catch (error) {
      if (error?.code !== 'EPERM' && error?.code !== 'EBUSY') throw error;
      // A process of this world still holds a file or its working directory (hosted Windows: the supervisor of a restarted collector).
      // Wait, boundedly, for the processes this world spawned to exit; a PID is only ever killed after its command line is seen to name this
      // world's directory (PIDs are reused, also by other worlds' collectors), never by number alone.
      await world.killAll();
      const deadline = Date.now() + 30000;
      while (spawnedAlive().length && Date.now() < deadline) await new Promise(done => setTimeout(done, 500));
      const holders = [];
      for (const pid of spawnedAlive()) {
        const line = await commandLineOf(pid);
        if (line && pathNamed(line, dir)) {
          holders.push(pid);
          if (process.platform === 'win32') await new Promise(done => { const kill = spawn('taskkill', ['/PID', String(pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' }); kill.on('error', done); kill.on('exit', done); });
          else { try { process.kill(pid, 'SIGKILL'); } catch { /* gone */ } }
        }
      }
      if (holders.length) await new Promise(done => setTimeout(done, 1500));
      try { rmSync(dir, { recursive: true, force: true, maxRetries: 40, retryDelay: 500 }); } catch (again) {
        // Never fail a test for a leftover temporary folder: say so, and try again when the process exits.
        process.stderr.write('kordrun fixtures: could not remove ' + dir + ' (' + (again?.code ?? 'error') + '); holders still alive: ' + (spawnedAlive().join(', ') || 'none known') + '; it is removed at exit if possible' + String.fromCharCode(10));
        process.once('exit', () => { try { rmSync(dir, { recursive: true, force: true }); } catch { /* best effort */ } });
      }
    }
    // A collector of this world that still answers on its port is a real failure, whatever happened to the folder.
    assert.equal(await getHealth(world.port), null, 'a fixture collector still answers on port ' + world.port + ' after the cleanup');
  };
  t.after(() => world.cleanup());
  return world;
}

/** An unrelated Claude configuration: unrelated settings, another plugin and a non-Kordrun skills/kordrun (when asked). */
export function seedForeignClaude(world, { foreignKordrun = false } = {}) {
  mkdirSync(world.configHome, { recursive: true });
  writeFileSync(world.settings, JSON.stringify({ theme: 'dark', permissions: { allow: ['Bash(echo:*)'] }, env: { FOO: 'bar' } }, null, 2) + '\n');
  writeTemp(world.configHome, 'skills/other-plugin/SKILL.md', '# Other plugin\n');
  if (foreignKordrun) writeTemp(world.configHome, 'skills/kordrun/SKILL.md', '# Not managed by Kordrun\n');
  return { settings: world.settings, other: join(world.configHome, 'skills', 'other-plugin'), kordrun: join(world.configHome, 'skills', 'kordrun') };
}

/** A real git repository with one commit under the world's directory, using only isolated git configuration. */
export function makeProjectRepo(world, name = 'project') {
  const root = join(world.dir, 'repos', name);
  initRepository(root, isolatedGitEnv(world.dir));
  return root;
}

// --------------------------------------------------------------------------------------------------
// CLI runners
// --------------------------------------------------------------------------------------------------
const cliCache = new Map();
/** The `main` of the CLI inside an extracted package root (one module instance per package root). */
export async function loadMain(pkgRoot) {
  if (!cliCache.has(pkgRoot)) cliCache.set(pkgRoot, import(pathToFileURL(join(pkgRoot, 'tools', 'cli', 'main.mjs')).href));
  return (await cliCache.get(pkgRoot)).main;
}

const parseResult = (lines, json) => {
  if (!json) return null;
  try { return JSON.parse(lines.join('\n')); } catch { return null; }
};

/**
 * Runs `main(argv, deps)` of the package at `pkgRoot` in this process with the world's scheduler, exec stub and environment
 * (`platform: 'win32'` is injected so the Windows paths run on Linux CI). `--json` is appended unless `json: false`.
 * Returns { code, result, out, err, text }.
 */
export async function runCli(world, pkgRoot, args, { json = true, env, deps = {}, checkpoint, waitMs = 25000 } = {}) {
  const main = await loadMain(pkgRoot);
  const out = [], err = [];
  cliInFlight += 1;
  let code;
  try {
    code = await main([...args, ...(json ? ['--json'] : [])], {
      pkgRoot, env: env ?? world.env, platform: 'win32', scheduler: world.scheduler, exec: world.exec, waitMs,
      out: line => out.push(String(line)), err: line => err.push(String(line)), ...(checkpoint ? { checkpoint } : {}), ...deps,
    });
  } finally { cliInFlight -= 1; }
  return { code, result: parseResult(out, json), out, err, text: [...out, ...err].join('\n') };
}

const RESULT_MARKER = '@@kordrun-fixture-result@@';

/**
 * Runs the CLI of `pkgRoot` in a CHILD process. `crashAt` makes `checkpoint(step)` call process.exit(99) at that step (the
 * crash fixtures of R2 D3; there is no fault switch in product code). `scheduler` is 'file' (the world's scheduler, shared
 * with the parent) or 'deny' (nothing may reach the machine). `env` replaces the world environment. Returns
 * { code, crashed, result, out, err, text }; for a crash `result` is null.
 */
export async function runCliChild(world, pkgRoot, args, { json = true, crashAt, scheduler = 'file', env, waitMs = 25000, timeout = 180000, platform = 'win32' } = {}) {
  const spec = { pkgRoot, args: [...args, ...(json ? ['--json'] : [])], crashAt: crashAt ?? null, scheduler, waitMs, platform,
    stateDir: world.stateDir, installDir: world.installDir, dataDir: world.dataDir, collectorEnv: world.env };
  const specFile = join(world.dir, 'child-' + (world.children += 1) + '.json');
  writeFileSync(specFile, JSON.stringify(spec));
  const childEnv = env ?? world.env;
  const run = await new Promise(accept => {
    const child = spawn(process.execPath, [FIXTURES_FILE, 'child', specFile], { cwd: world.dir, env: childEnv, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '', stderr = '';
    const timer = setTimeout(() => child.kill('SIGKILL'), timeout);
    child.stdout.on('data', chunk => { stdout += chunk; });
    child.stderr.on('data', chunk => { stderr += chunk; });
    child.once('exit', code => { clearTimeout(timer); accept({ code, stdout, stderr }); });
  });
  const marker = run.stdout.lastIndexOf(RESULT_MARKER);
  const payload = marker >= 0 ? JSON.parse(run.stdout.slice(marker + RESULT_MARKER.length).trim().split('\n')[0]) : null;
  const out = payload?.out ?? [], err = payload?.err ?? [];
  return {
    code: payload ? payload.code : run.code, crashed: run.code === 99 && payload === null, exit: run.code, result: payload ? parseResult(out, json) : null,
    out, err, text: [...out, ...err, run.stderr].join('\n'), stderr: run.stderr,
  };
}

async function childMain(specFile) {
  const spec = JSON.parse(readFileSync(specFile, 'utf8'));
  const { main } = await import(pathToFileURL(join(spec.pkgRoot, 'tools', 'cli', 'main.mjs')).href);
  const scheduler = spec.scheduler === 'deny'
    ? createDenyScheduler({ dir: spec.stateDir })
    : createFileScheduler({ dir: spec.stateDir, installDir: spec.installDir, dataDir: spec.dataDir, env: spec.collectorEnv });
  const exec = createExecStub({ dir: spec.stateDir, installDir: spec.installDir });
  const out = [], err = [];
  const deps = { pkgRoot: spec.pkgRoot, platform: spec.platform, scheduler, exec, waitMs: spec.waitMs, out: line => out.push(String(line)), err: line => err.push(String(line)) };
  if (spec.crashAt) deps.checkpoint = step => { if (step === spec.crashAt) process.exit(99); };
  const code = await main(spec.args, deps);
  process.stdout.write('\n' + RESULT_MARKER + JSON.stringify({ code, out, err }) + '\n', () => process.exit(0));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href && process.argv[2] === 'child') {
  childMain(process.argv[3]).catch(error => { process.stderr.write(String(error?.stack ?? error) + '\n'); process.exit(1); });
}

// --------------------------------------------------------------------------------------------------
// Assertions shared by the CLI tests
// --------------------------------------------------------------------------------------------------
/** Asserts a refused command: exit 1 (or `exit`), ok false, and the reason among the result's refusals. */
export function assertRefused(run, reason, { exit = CLI_EXIT.REFUSED, component } = {}) {
  assert.ok(run.result, 'no JSON result; output was: ' + run.text);
  assert.equal(run.code, exit, run.text);
  assert.equal(run.result.exit, exit);
  assert.equal(run.result.ok, false);
  const match = run.result.refusals.find(item => item.reason === reason);
  assert.ok(match, `expected refusal ${reason}, got ${JSON.stringify(run.result.refusals)}`);
  if (component) assert.equal(match.component, component);
  assert.equal(typeof match.message, 'string');
  return match;
}

// --------------------------------------------------------------------------------------------------
// Concurrent test suites (repair round 1, MA5)
// --------------------------------------------------------------------------------------------------
/**
 * The scenarios of one file are independent worlds (own directories, own free port, own fake scheduler), so they can run side by
 * side. `const { test, flush } = suiteOf('name')`: register tests with `test(...)` like node:test, call `flush()` once at the end of the
 * file. KORDRUN_S7_TEST_CONCURRENCY=1 restores strictly sequential runs (use it when chasing a flaky scenario); the default is 2.
 */
export function suiteOf(name, { concurrency = Number(process.env.KORDRUN_S7_TEST_CONCURRENCY) || 2, prebuild = [] } = {}) {
  const queue = [];
  return {
    test: (...args) => { queue.push(args); },
    flush: () => {
      // The release builds and the lock waits of the build cache are SYNCHRONOUS and the CLI runs in this process: a build inside one test
      // would stall the event loop of the test next to it (its health probes time out and report a running collector as stopped). The
      // variants the file uses are therefore built and extracted here, before any test starts.
      for (const variant of prebuild) { buildRelease(variant); packageRoot(variant); }
      return suite(name, { concurrency }, () => { for (const args of queue) nodeTest(...args); });
    },
  };
}
