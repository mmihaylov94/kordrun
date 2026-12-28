// Crash-safe owner locks (bug 2026-12-16, plan revision 003 sections 3.1 to 3.3): one synchronous module for the audit sync
// locks (sync.lock, journal.lock) and the sync launcher's single-instance lock. Self-contained: it imports only node:
// builtins, so the pinned launcher closure can carry it.
//
// A lock is a JSON record published atomically: a fully written temporary file `<lock>.tmp-<pid>-<random>` hard-linked into
// place, so no new runtime ever publishes an empty or partial lock. On a file system without hard links the record is created
// exclusively and then confirmed under the guard chain of its file identity (as verify-coordination.mjs confirmLock does).
//
// Recovery (adapted from verify-coordination.mjs, which stays unchanged): only a lock whose owner is proven dead (the verdict
// table below) or an invalid lock whose file identity stayed unchanged for INVALID_STALE_MS is recovered, and never solely
// because it is old. Recovery is serialized by a guard chain `<lock>.break-<hash of the instance key>-<k>`; each guard records
// the same owner identity as a lock, and a guard has ended when the same verdict function finds its owner dead. Under its
// guard the recoverer re-reads the lock and renames it aside (`<lock>.stale-<pid>-<random>`), then deletes it, only while it is
// still the judged instance (same token, or the same file identity with invalid content). A sharing violation on the rename
// (EBUSY, EPERM, EACCES) is retried under the guard for up to guardWaitMs and then reported as `error` with the code.
//
// Verdict order (decision 003 C-1; the first matching row wins; only `dead` is recovered):
//   1 invalid record -> invalid rule; 2 platform or host differs or is missing -> unverifiable another-machine-or-os;
//   3 linux: both boot IDs present and different -> dead previous-boot; 4 linux: PID namespace differs or is missing ->
//   unverifiable other-pid-namespace; 5 kill(pid, 0) gives ESRCH -> dead no-such-process; 6 own PID: schema 2 exact start
//   equality -> live, otherwise dead; schema 1 own start > created_at + 1 s -> dead, otherwise unverifiable; 7 linux, PID
//   alive: schema 2 start ticks equal -> live, different -> dead pid-reused; schema 1 -> unverifiable pid-alive-unproven;
//   8 win32/darwin, PID alive (expensive process-table lookup, one-sided): schema 2 creation > owner_start_ms + 5 s -> dead,
//   otherwise live; schema 1 creation > created_at + 1 s -> dead, otherwise unverifiable; 9 lookup unavailable ->
//   unverifiable process-table-unavailable.
// Rows 1 to 7 are cheap and decided at once. Row 8 is deferred: with waitMs > 0 the lock is first polled for release; then the
// lookup runs once (expensive: true) or the call reports `unverified` (expensive: false). Expensive live and unverifiable
// verdicts are cached by token for the process lifetime; dead is never cached. On linux row 7 reads /proc/<pid>/stat through
// deps.processStart, which is cheap there. A holder instance (file and token) judged live or deferred that has outlasted a
// whole waitMs poll is not polled again by this process: later calls report it busy at once (still re-judged each call).
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { closeSync, fstatSync, linkSync, openSync, readFileSync, readdirSync, readlinkSync, renameSync, statSync, unlinkSync, writeFileSync, writeSync } from 'node:fs';
import { hostname, uptime } from 'node:os';
import { basename, dirname, join } from 'node:path';

export const OWNER_LOCK_SCHEMA = 2;
export const GUARD_KIND = 'kordrun-owner-lock-guard';
/** An invalid lock (no owner named) is recoverable once its file identity stayed unchanged this long. */
export const INVALID_STALE_MS = 5000;
const START_TOLERANCE_MS = 5000;
const LEGACY_TOLERANCE_MS = 1000;
const GUARD_CHAIN_MAX = 64;
const LOOKUP_TIMEOUT_MS = 20000;
const ROUND_LIMIT = 100000;
/** Rename and unlink codes that mean "another process holds a handle" (Windows sharing violations). */
export const SHARING_CODES = new Set(['EBUSY', 'EPERM', 'EACCES']);
/** Hard links unsupported by this file system (or not here): fall back to exclusive creation plus confirmation. */
const NO_HARD_LINKS = new Set(['EPERM', 'ENOTSUP', 'EOPNOTSUPP', 'ENOSYS', 'EXDEV', 'EISDIR', 'EINVAL']);
const PID_NAMESPACE = /^pid:\[\d+\]$/;

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const text = value => (typeof value === 'string' && value.length > 0 ? value : null);
const sha256 = value => createHash('sha256').update(value).digest('hex');
const randomPart = () => randomBytes(4).toString('hex');
const unlinkQuietly = path => { try { unlinkSync(path); } catch { /* gone already, or held open */ } };
const hostHashOf = host => (typeof host === 'string' ? sha256('kordrun-host:' + host).slice(0, 16) : null);

// ------------------------------------------------------------------------------------------------------------------
// Default dependencies (the real machine). Every field can be injected for tests.

function readTrim(path) { try { return readFileSync(path, 'utf8').trim() || null; } catch { return null; } }
function readLink(path) { try { return readlinkSync(path); } catch { return null; } }
/** Field 22 (starttime, clock ticks since boot) of /proc/<which>/stat; null when the process does not exist; 'unknown' otherwise. */
function procStartTicks(which) {
  let content;
  try { content = readFileSync('/proc/' + which + '/stat', 'utf8'); } catch (error) { return error?.code === 'ENOENT' || error?.code === 'ESRCH' ? null : 'unknown'; }
  const fields = content.slice(content.lastIndexOf(')') + 2).split(' ');
  const ticks = Number(fields[19]);
  return Number.isSafeInteger(ticks) ? ticks : 'unknown';
}
function isFile(path) { try { return statSync(path).isFile(); } catch { return false; } }
/**
 * An exact UTC instant in the round-trip form `yyyy-MM-ddTHH:mm:ss[.fffffff]Z` (always with Z) as epoch milliseconds
 * (fraction truncated to ms), or null for anything else. Pure; no local-time interpretation.
 */
export function parseUtcInstant(text) {
  const match = typeof text === 'string' ? /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,7}))?Z$/.exec(text) : null;
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1, 7).map(Number);
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59 || second > 59) return null;
  const ms = Date.UTC(year, month - 1, day, hour, minute, second, Number((match[7] ?? '').padEnd(3, '0').slice(0, 3)));
  const check = new Date(ms);
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null; // e.g. 31 Feb
  return Number.isSafeInteger(ms) && ms > 0 ? ms : null;
}
/**
 * The output of the Windows creation-time script (one line): `none` -> null (no such process); `start <UTC instant>` (exact,
 * Process.StartTime) or `start-cim <UTC instant>` (the conservative CIM fallback) -> { ms }, where <UTC instant> is exactly
 * the form parseUtcInstant accepts; anything else (`unknown`, unparsable, extra lines) -> 'unknown'. Pure.
 */
export function parseWindowsProcessStart(output) {
  const text = typeof output === 'string' ? output.trim() : '';
  if (text === 'none') return null;
  const match = /^start(?:-cim)? (\S+)$/.exec(text);
  const ms = match ? parseUtcInstant(match[1]) : null;
  return ms === null ? 'unknown' : { ms };
}
const PS_UTC = "'yyyy-MM-ddTHH:mm:ss.fffffffZ', [System.Globalization.CultureInfo]::InvariantCulture";
/**
 * The Windows PowerShell script for one PID (exported for review and tests; it is only run by the real lookup).
 * 1. Process.get_StartTime() is DateTime.FromFileTime(creation FILETIME), which keeps .NET's ambiguous-DST flag, so
 *    ToUniversalTime() is exact also in the daylight-saving fall-back hour -> `start <UTC>`. GetProcessById throws
 *    ArgumentException for no such process -> `none`.
 * 2. Only when StartTime is refused with access denied (Win32Exception 5, as for SYSTEM and protected processes), the CIM
 *    Win32_Process CreationDate (a local time) is used: inside an ambiguous local hour the earliest UTC instant of all its
 *    offsets is printed (it can only make the one-sided rule less likely to say dead), otherwise the local time with its
 *    offset -> `start-cim <UTC>`. No CIM instance -> `none`.
 * 3. Anything else -> `unknown`; never a guessed time.
 */
export function windowsStartScript(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) throw new TypeError('a positive integer PID is required');
  return "$ErrorActionPreference = 'Stop'; $ProgressPreference = 'SilentlyContinue'; " +
    'try { $p = [System.Diagnostics.Process]::GetProcessById(' + pid + ") } catch [System.ArgumentException] { [Console]::Out.WriteLine('none'); exit 0 } " +
    "$denied = $false; " +
    "try { $t = $p.get_StartTime().ToUniversalTime(); [Console]::Out.WriteLine('start ' + $t.ToString(" + PS_UTC + ')); exit 0 } ' +
    'catch { $e = $_.Exception; while ($e) { if ($e -is [System.ComponentModel.Win32Exception] -and $e.NativeErrorCode -eq 5) { $denied = $true }; $e = $e.InnerException } } ' +
    "if (-not $denied) { [Console]::Out.WriteLine('unknown'); exit 0 } " +
    'try { ' +
    '$c = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=' + pid + '"; ' +
    "if ($null -eq $c) { [Console]::Out.WriteLine('none'); exit 0 } " +
    "if ($null -eq $c.CreationDate) { [Console]::Out.WriteLine('unknown'); exit 0 } " +
    "$d = $c.CreationDate; $u = [DateTime]::SpecifyKind($d, 'Unspecified'); " +
    'if ([TimeZoneInfo]::Local.IsAmbiguousTime($u)) { ' +
    "$utc = $null; foreach ($o in [TimeZoneInfo]::Local.GetAmbiguousTimeOffsets($u)) { $x = [DateTime]::SpecifyKind($u - $o, 'Utc'); if ($null -eq $utc -or $x -lt $utc) { $utc = $x } } " +
    '} else { $utc = ([DateTimeOffset]$d).UtcDateTime } ' +
    "if ($null -eq $utc) { [Console]::Out.WriteLine('unknown'); exit 0 } " +
    "[Console]::Out.WriteLine('start-cim ' + $utc.ToString(" + PS_UTC + ')) ' +
    "} catch { [Console]::Out.WriteLine('unknown') }";
}
/** Windows: the creation instant of one process through one Windows PowerShell process (windowsStartScript). */
function windowsProcessStart(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  const systemRoot = process.env.SystemRoot ?? process.env.SYSTEMROOT ?? 'C:' + String.fromCharCode(92) + 'Windows';
  const executable = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!isFile(executable)) return 'unknown';
  const script = windowsStartScript(pid);
  let output;
  try {
    output = execFileSync(executable, ['-NoLogo', '-NoProfile', '-NonInteractive', '-OutputFormat', 'Text', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
      { windowsHide: true, shell: false, stdio: ['ignore', 'pipe', 'ignore'], timeout: LOOKUP_TIMEOUT_MS, maxBuffer: 64 * 1024, encoding: 'utf8' });
  } catch { return 'unknown'; }
  return parseWindowsProcessStart(output);
}
/** darwin: `ps -o lstart= -p <pid>` (local time, whole seconds). */
function darwinProcessStart(pid) {
  let output;
  try {
    output = execFileSync('ps', ['-o', 'lstart=', '-p', String(pid)], { shell: false, stdio: ['ignore', 'pipe', 'ignore'], timeout: LOOKUP_TIMEOUT_MS, encoding: 'utf8',
      env: { ...process.env, LC_ALL: 'C', LANG: 'C' } }).trim();
  } catch (error) {
    if (error?.status === 1 && !String(error?.stdout ?? '').trim()) return null; // no such process
    return 'unknown';
  }
  if (!output) return null;
  const ms = Date.parse(output);
  return Number.isFinite(ms) ? { ms } : 'unknown';
}
function defaultProcessStart(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  try {
    if (process.platform === 'linux') { const ticks = procStartTicks(String(pid)); return ticks === null || ticks === 'unknown' ? ticks : { ticks }; }
    if (process.platform === 'win32') return windowsProcessStart(pid);
    if (process.platform === 'darwin') return darwinProcessStart(pid);
  } catch { /* fall through */ }
  return 'unknown';
}
/** false only when kill(pid, 0) proves the process does not exist (ESRCH); EPERM and anything else count as alive. */
function defaultAlive(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code !== 'ESRCH'; }
}
const sleepCell = new Int32Array(new SharedArrayBuffer(4));
const defaultPause = ms => { if (ms > 0) Atomics.wait(sleepCell, 0, 0, ms); };

let defaults = null;
function defaultDeps() {
  if (defaults) return defaults;
  const platform = process.platform;
  let host = null;
  try { host = hostname(); } catch { host = null; }
  const linux = platform === 'linux';
  const ticks = linux ? procStartTicks('self') : null;
  defaults = Object.freeze({
    platform, hostname: host, hostHash: hostHashOf(host), bootId: linux ? readTrim('/proc/sys/kernel/random/boot_id') : null,
    pidNamespace: linux ? readLink('/proc/self/ns/pid') : null,
    self: Object.freeze({ pid: process.pid, startMs: Math.round(performance.timeOrigin), startTicks: Number.isSafeInteger(ticks) ? ticks : null }),
    alive: defaultAlive, processStart: defaultProcessStart, now: () => Date.now(), monotonic: () => performance.now(), pause: defaultPause,
    testExit: () => {}, testSignal: () => {},
  });
  return defaults;
}
/**
 * The dependencies of this module for the real machine, with `overrides` applied (any field; `self` is merged). A `hostname`
 * override without `hostHash` derives the hash from it.
 */
export function ownerLockDeps(overrides = {}) {
  const base = defaultDeps();
  const given = isObject(overrides) ? overrides : {};
  const merged = { ...base, ...given, self: { ...base.self, ...(isObject(given.self) ? given.self : {}) } };
  if (given.hostname !== undefined && given.hostHash === undefined) merged.hostHash = hostHashOf(given.hostname);
  return merged;
}
const resolveDeps = deps => (deps ? ownerLockDeps(deps) : defaultDeps());

/**
 * The legacy `process_space` value of schema-1 locks, computed exactly like task-record.mjs lockProcessSpace() (linux: platform,
 * host, boot_id, pid_namespace; win32 and darwin: platform, host, booted_at in seconds; otherwise null). Without arguments it
 * describes this process; with resolved deps it describes the injected machine.
 */
export function legacyProcessSpace(deps = null) {
  const ctx = resolveDeps(deps);
  const platform = ctx.platform, host = ctx.hostname;
  if (platform === 'linux') {
    const bootId = ctx.bootId, pidNamespace = ctx.pidNamespace;
    if (!bootId || typeof pidNamespace !== 'string' || !PID_NAMESPACE.test(pidNamespace)) return null;
    return { platform, host, boot_id: bootId, pid_namespace: pidNamespace };
  }
  if (platform === 'win32' || platform === 'darwin') {
    const bootedAt = Math.round(ctx.now() / 1000 - uptime());
    return Number.isSafeInteger(bootedAt) ? { platform, host, booted_at: bootedAt } : null;
  }
  return null;
}

/** A schema-2 owner record of this process (also the content of a guard, with kind GUARD_KIND). */
export function ownerRecord({ kind, token = randomUUID(), deps = null } = {}) {
  const ctx = resolveDeps(deps);
  return { kind, schema_version: OWNER_LOCK_SCHEMA, pid: ctx.self.pid, token, created_at: new Date(ctx.now()).toISOString(),
    owner_start_ms: Number.isFinite(ctx.self.startMs) ? ctx.self.startMs : null, owner_start_ticks: Number.isSafeInteger(ctx.self.startTicks) ? ctx.self.startTicks : null,
    machine: { platform: text(ctx.platform), host_hash: text(ctx.hostHash), boot_id: text(ctx.bootId), pid_namespace: text(ctx.pidNamespace) },
    process_space: legacyProcessSpace(ctx) };
}

// ------------------------------------------------------------------------------------------------------------------
// Reading and judging

/** A valid record: JSON, the expected kind, a safe integer pid above 0 and a string token. Anything else is invalid. */
function parseRecord(content, kind) {
  let value;
  try { value = JSON.parse(content); } catch { return null; }
  return isObject(value) && value.kind === kind && Number.isSafeInteger(value.pid) && value.pid > 0 && typeof value.token === 'string' ? value : null;
}
/** The lock read once: { missing } | { error: code } | { invalid } | { holder }. */
function readLock(file, kind) {
  let content;
  try { content = readFileSync(file, 'utf8'); } catch (error) { return error?.code === 'ENOENT' ? { missing: true } : { error: error?.code ?? 'error' }; }
  const holder = parseRecord(content, kind);
  return holder ? { holder } : { invalid: true };
}
const identityOfStat = stat => 'i-' + stat.dev + '-' + stat.ino + '-' + stat.birthtimeNs;
/** { identity, mtimeMs } of `file`, null when it does not exist, 'error' when it cannot be checked now. */
function statInfo(file, failure) {
  try {
    const stat = statSync(file, { bigint: true });
    return { identity: identityOfStat(stat), mtimeMs: Number(stat.mtimeMs) };
  } catch (error) {
    if (failure) failure.code = error?.code;
    return error?.code === 'ENOENT' ? null : 'error';
  }
}
function identityOf(file) { const info = statInfo(file); return info === null || info === 'error' ? info : info.identity; }

/** The owner identity of a valid record: schema 2 from `machine`, otherwise (schema 1) from `process_space` only. */
function recordIdentity(record) {
  if (record.schema_version === OWNER_LOCK_SCHEMA) {
    const machine = record.machine;
    if (!isObject(machine)) return null;
    return { schema: 2, platform: text(machine.platform), host: text(machine.host_hash), bootId: text(machine.boot_id), pidNamespace: text(machine.pid_namespace) };
  }
  const space = record.process_space;
  if (!isObject(space)) return null;
  return { schema: 1, platform: text(space.platform), host: text(space.host), bootId: text(space.boot_id), pidNamespace: text(space.pid_namespace) };
}
const verdictOf = (verdict, reason) => ({ verdict, reason });
/** Rows 2 to 7 (cheap): { verdict: dead | live | unverifiable, reason } or { verdict: 'deferred' } (row 8). */
function judgeCheap(record, ctx) {
  const id = recordIdentity(record);
  const localHost = id?.schema === 2 ? text(ctx.hostHash) : text(ctx.hostname);
  if (!id || !id.platform || !id.host || !text(ctx.platform) || !localHost || id.platform !== ctx.platform || id.host !== localHost) return verdictOf('unverifiable', 'another-machine-or-os');
  const linux = ctx.platform === 'linux';
  if (linux) {
    if (id.bootId && text(ctx.bootId) && id.bootId !== ctx.bootId) return verdictOf('dead', 'previous-boot');
    if (!id.bootId || !text(ctx.bootId) || !id.pidNamespace || !text(ctx.pidNamespace) || id.pidNamespace !== ctx.pidNamespace) return verdictOf('unverifiable', 'other-pid-namespace');
  }
  if (ctx.alive(record.pid) === false) return verdictOf('dead', 'no-such-process');
  if (record.pid === ctx.self.pid) {
    if (id.schema === 2) {
      if (!Number.isFinite(record.owner_start_ms) || !Number.isFinite(ctx.self.startMs)) return verdictOf('unverifiable', 'pid-alive-unproven');
      return record.owner_start_ms === ctx.self.startMs ? verdictOf('live', 'own-process') : verdictOf('dead', 'pid-reused');
    }
    const created = Date.parse(record.created_at);
    if (Number.isFinite(created) && Number.isFinite(ctx.self.startMs) && ctx.self.startMs > created + LEGACY_TOLERANCE_MS) return verdictOf('dead', 'pid-reused');
    return verdictOf('unverifiable', 'pid-alive-unproven');
  }
  if (linux) {
    if (id.schema !== 2 || !Number.isSafeInteger(record.owner_start_ticks)) return verdictOf('unverifiable', 'pid-alive-unproven');
    let start;
    try { start = ctx.processStart(record.pid); } catch { start = 'unknown'; }
    if (start === null) return verdictOf('dead', 'no-such-process');
    if (isObject(start) && Number.isSafeInteger(start.ticks)) return start.ticks === record.owner_start_ticks ? verdictOf('live', 'owner-alive') : verdictOf('dead', 'pid-reused');
    return verdictOf('unverifiable', 'process-table-unavailable');
  }
  if (id.schema === 2 ? !Number.isFinite(record.owner_start_ms) : !Number.isFinite(Date.parse(record.created_at))) return verdictOf('unverifiable', 'pid-alive-unproven');
  return { verdict: 'deferred', reason: null };
}
/** Row 8 and 9 (expensive): the owner's creation time against the record, one-sided (decision 002 B2). */
function judgeExpensive(record, ctx) {
  let start;
  try { start = ctx.processStart(record.pid); } catch { start = 'unknown'; }
  if (start === null) return verdictOf('dead', 'no-such-process');
  if (!isObject(start) || !Number.isFinite(start.ms)) return verdictOf('unverifiable', 'process-table-unavailable');
  if (recordIdentity(record)?.schema === 2) return start.ms > record.owner_start_ms + START_TOLERANCE_MS ? verdictOf('dead', 'pid-reused') : verdictOf('live', 'owner-alive');
  return start.ms > Date.parse(record.created_at) + LEGACY_TOLERANCE_MS ? verdictOf('dead', 'pid-reused') : verdictOf('unverifiable', 'pid-alive-unproven');
}

/** Expensive live and unverifiable verdicts by lock file and token, for the process lifetime (only ever more conservative). */
const verdictCache = new Map();
const cacheKey = (file, token) => file + '\0' + token;
/** Lock instances (file and token) this process already polled for the whole waitMs: not polled again. */
const polledTokens = new Set();
/** First monotonic observation of an invalid file identity in this process. */
const invalidSeen = new Map();
/** Test support: forget the cached expensive verdicts and invalid-lock observations of this process. */
export function resetOwnerLockCache() { verdictCache.clear(); polledTokens.clear(); invalidSeen.clear(); }

/** The invalid rule: the identity unchanged for INVALID_STALE_MS, by mtime age or by this process's own observation. */
function invalidStale(info, ctx) {
  const now = ctx.now(), seen = ctx.monotonic();
  if (!invalidSeen.has(info.identity)) invalidSeen.set(info.identity, seen);
  if (info.mtimeMs <= now && now - info.mtimeMs >= INVALID_STALE_MS) return true;
  return seen - invalidSeen.get(info.identity) >= INVALID_STALE_MS;
}

// ------------------------------------------------------------------------------------------------------------------
// Publication, guards and recovery

// Lock and guard publication share the caller's poll interval and sharing limit.
function publicationContext(deps, guardWaitMs, pollMs) {
  const delay = Math.min(guardWaitMs, pollMs);
  return { ...resolveDeps(deps), openRetryMs: Number.isFinite(delay) ? delay : 0 };
}

/**
 * Exclusive creation with the full content: a written temporary file hard-linked into place. `point` names the test crash
 * point after the temporary file is written. -> { status: 'created' | 'exists' } | { status: 'created-unlinked', identity }
 * (no hard links: created exclusively, to be confirmed) | { status: 'error', code }.
 */
function createExclusive(path, content, ctx, point = null) {
  const temporary = path + '.tmp-' + ctx.self.pid + '-' + randomPart();
  try { writeFileSync(temporary, content, { flag: 'wx' }); } catch (error) { return { status: 'error', stage: 'temporary-write', code: error?.code ?? 'error', open_attempts: 0 }; }
  try {
    if (point) ctx.testExit(point);
    linkSync(temporary, path);
    return { status: 'created' };
  } catch (error) {
    if (error?.code === 'EEXIST') return { status: 'exists', open_attempts: 0 };
    if (!NO_HARD_LINKS.has(error?.code)) return { status: 'error', stage: 'hard-link', code: error?.code ?? 'error', open_attempts: 0 };
    const fallback = { link_code: error.code, open_attempts: 0 };
    let fd;
    // Windows contention can outlast two back-to-back exclusive opens. Only
    // after EPERM on the link and both opens, allow one poll before a final
    // exclusive attempt. EEXIST always returns to normal owner/guard checks.
    const retry = ctx.platform === 'win32' && error.code === 'EPERM';
    for (let attempt = 0; ; attempt++) {
      fallback.open_attempts = attempt + 1;
      try { fd = openSync(path, 'wx'); break; } catch (second) {
        if (second?.code === 'EEXIST') return { status: 'exists', ...fallback };
        if (retry && second?.code === 'EPERM') {
          if (attempt === 0) continue;
          if (attempt === 1 && ctx.openRetryMs > 0) { ctx.pause(ctx.openRetryMs); continue; }
        }
        return { status: 'error', stage: 'exclusive-create', code: second?.code ?? 'error', ...fallback };
      }
    }
    let result, stage = 'exclusive-stat';
    try {
      const identity = identityOfStat(fstatSync(fd, { bigint: true }));
      stage = 'exclusive-write';
      const data = Buffer.from(content);
      for (let at = 0; at < data.length;) at += writeSync(fd, data, at, data.length - at);
      result = { status: 'created-unlinked', identity, ...fallback };
    } catch (third) {
      result = { status: 'error', stage, code: third?.code ?? 'error', ...fallback };
    } finally {
      // As before, a failed close takes precedence over any earlier stat or write failure.
      try { closeSync(fd); } catch (failure) {
        const code = typeof failure?.code === 'string' && failure.code ? failure.code : 'error';
        result = { status: 'error', stage: 'exclusive-close', code, ...fallback };
      }
    }
    return result;
  } finally { unlinkQuietly(temporary); }
}
const chainPrefix = (file, key) => file + '.break-' + sha256(key).slice(0, 16) + '-';
/** The names next to the lock that start with `prefix`, never a lock file. */
function siblingsWith(file, prefix) {
  try { return readdirSync(dirname(file)).filter(name => name.startsWith(prefix) && !name.endsWith('.lock')).map(name => join(dirname(file), name)); } catch { return []; }
}
// A contender writes <guard>.tmp-<pid>-<random> before linking it. Finishing
// the chain only makes its published, numbered guards disposable.
function deleteChain(file, key) {
  const prefix = basename(chainPrefix(file, key));
  for (const path of siblingsWith(file, prefix)) {
    if (/^[1-9]\d*$/.test(basename(path).slice(prefix.length))) unlinkQuietly(path);
  }
}
/**
 * Whether a guard has ended: true, or 'live' / 'unverifiable' / 'deferred' (row 8 not looked up). The guard's identity is
 * judged first by the verdict function: it has ended only when its owner is dead, or when it is this very process (`live`
 * with reason own-process: same machine and the exact start; the module is synchronous, so such a guard is a leftover of
 * this process). A guard with our PID but another platform, host, namespace or start is judged like any other. An invalid
 * guard has ended once unchanged for INVALID_STALE_MS.
 */
function guardEnded(path, ctx, allowExpensive, observation) {
  let content;
  try { content = readFileSync(path, 'utf8'); } catch (error) {
    if (error?.code === 'ENOENT') return true;
    Object.assign(observation, { guard_stage: 'owner-read', guard_reason: 'fs-error', code: error?.code });
    return 'live'; // Conservative block only. The guard owner was not observed.
  }
  const guard = parseRecord(content, GUARD_KIND);
  if (!guard) {
    const info = statInfo(path, observation);
    if (info === null) return true;
    if (info !== 'error' && invalidStale(info, ctx)) return true;
    Object.assign(observation, info === 'error'
      ? { guard_stage: 'owner-stat', guard_reason: 'fs-error' }
      : { guard_verdict: 'invalid-young', guard_reason: 'invalid-record' });
    return 'live';
  }
  let verdict = judgeCheap(guard, ctx);
  if (verdict.verdict === 'live' && verdict.reason === 'own-process') return true;
  if (verdict.verdict === 'deferred') {
    const cached = verdictCache.get(cacheKey(path, guard.token));
    if (cached) verdict = cached;
    else if (!allowExpensive) {
      Object.assign(observation, { guard_verdict: 'unverified', guard_reason: 'lookup-deferred' });
      return 'deferred';
    } else {
      verdict = judgeExpensive(guard, ctx);
      if (verdict.verdict !== 'dead') verdictCache.set(cacheKey(path, guard.token), verdict);
    }
  }
  if (verdict.verdict === 'dead') return true;
  Object.assign(observation, { guard_verdict: verdict.verdict, guard_reason: verdict.reason });
  return verdict.verdict === 'unverifiable' ? 'unverifiable' : 'live';
}
/**
 * Take a guard in the chain of `key`: the first free k after every existing lower guard was judged ended.
 * -> { guard: path } | { blocked: { unverifiable, deferred } } | { error: code }.
 */
function takeGuard(file, key, guardText, ctx, allowExpensive) {
  const prefix = chainPrefix(file, key);
  for (let k = 1, vanished = 0; k <= GUARD_CHAIN_MAX; k++) {
    const path = prefix + k;
    const created = createExclusive(path, guardText, ctx);
    if (created.status === 'created' || created.status === 'created-unlinked') return { guard: path };
    const diagnostic = { guard_stage: created.stage ?? 'owner-check', open_attempts: created.open_attempts, link_code: created.link_code };
    if (created.status === 'error') return { error: created.code, diagnostic: { ...diagnostic, reason: 'fs-error', code: created.code } };
    const ended = guardEnded(path, ctx, allowExpensive, diagnostic);
    if (ended === true) {
      // A guard that vanished meanwhile (its chain was finished and deleted): try this name again.
      if (identityOf(path) === null) {
        if (++vanished > GUARD_CHAIN_MAX) return { blocked: { unverifiable: false, deferred: false }, diagnostic: { ...diagnostic, reason: 'guard-limit' } };
        k--;
      }
      continue;
    }
    // The control flow also uses 'live' for a failed read or an incomplete guard.
    // These observations do not establish that another recovery is running.
    if (diagnostic.guard_verdict !== 'live') diagnostic.reason = diagnostic.guard_reason;
    return { blocked: { unverifiable: ended === 'unverifiable', deferred: ended === 'deferred' }, diagnostic };
  }
  return { blocked: { unverifiable: true, deferred: false }, diagnostic: { reason: 'guard-limit', open_attempts: null, link_code: null } };
}
/** Whether the lock is provably still the judged instance: the same token, or the same file identity with invalid content. */
function stillJudged(file, judged, kind) {
  if (judged.token !== undefined) return readLock(file, kind).holder?.token === judged.token;
  if (typeof judged.identity !== 'string' || !judged.identity.startsWith('i-')) return false; // 'error' is never proof
  return identityOf(file) === judged.identity && readLock(file, kind).invalid === true && identityOf(file) === judged.identity;
}
/** Whether the judged instance is finished for good: gone, replaced, or (invalid instance) now a valid lock. */
function instanceFinished(file, judged, kind) {
  if (judged.token !== undefined) {
    const state = readLock(file, kind);
    return state.missing === true || (state.holder !== undefined && state.holder.token !== judged.token);
  }
  const identity = identityOf(file);
  if (identity === null) return true;
  if (identity === 'error') return false;
  return identity !== judged.identity || readLock(file, kind).holder !== undefined;
}
/**
 * Remove an instance judged recoverable, under its guard and only while it is still that instance (renamed aside, then
 * deleted). A sharing violation on the rename is retried under the guard for up to guardWaitMs.
 * -> { progressed, retry: null | { code, attempts, waited_ms }, failure: null | code } | { blocked } | { error: code }
 */
function breakLock(file, judged, kind, guardText, ctx, { guardWaitMs, pollMs, allowExpensive }) {
  const name = basename(file);
  const taken = takeGuard(file, judged.key, guardText, ctx, allowExpensive);
  if (!taken.guard) return taken;
  ctx.testExit('guard-taken:' + name);
  let gone = false, retry = null, failure = null;
  try {
    if (stillJudged(file, judged, kind)) {
      const aside = file + '.stale-' + ctx.self.pid + '-' + randomPart();
      const begin = ctx.monotonic();
      let moved = false;
      for (;;) {
        try { renameSync(file, aside); moved = true; break; } catch (error) {
          const code = error?.code ?? 'error';
          if (code === 'ENOENT') break;
          if (!SHARING_CODES.has(code)) { failure = code; break; }
          if (retry === null) { retry = { code, attempts: 0, waited_ms: 0 }; try { ctx.testSignal('retry-' + name); } catch { /* test support only */ } } else retry.code = code;
          const waited = ctx.monotonic() - begin;
          retry.waited_ms = Math.max(0, Math.round(waited));
          if (waited >= guardWaitMs) { failure = code; break; }
          ctx.pause(Math.max(1, Math.min(pollMs, guardWaitMs - waited)));
          if (!stillJudged(file, judged, kind)) break;
          retry.attempts += 1;
        }
      }
      if (retry) retry.waited_ms = Math.max(0, Math.round(ctx.monotonic() - begin));
      if (moved) { ctx.testExit('aside:' + name); unlinkQuietly(aside); }
    }
    gone = instanceFinished(file, judged, kind);
  } finally {
    // A finished instance never comes back, so its chain is done; otherwise only our own guard is released.
    if (gone) deleteChain(file, judged.key); else unlinkQuietly(taken.guard);
  }
  return { progressed: gone, retry, failure: gone ? null : failure };
}
/** Fallback publication (no hard links): confirm our file under the guard chain of its identity. -> 'held' | 'lost' | { unconfirmed: true, diagnostic } | { error: code, diagnostic } */
function confirmLock(file, identity, token, kind, guardText, ctx, deadline, pollMs) {
  for (;;) {
    const taken = takeGuard(file, identity, guardText, ctx, false);
    if (taken.error) return taken;
    let state;
    if (taken.guard) {
      state = readLock(file, kind);
      if (state.holder?.token === token) { deleteChain(file, identity); return 'held'; }
      if (instanceFinished(file, { identity }, kind)) { deleteChain(file, identity); return 'lost'; }
      unlinkQuietly(taken.guard);
    }
    const left = deadline - ctx.monotonic();
    if (left <= 0) return { unconfirmed: true, diagnostic: taken.diagnostic ?? {
      stage: 'confirmation', reason: state?.error ? 'fs-error' : state?.invalid ? 'invalid-record' : 'unconfirmed', code: state?.error,
    } };
    ctx.pause(Math.max(1, Math.min(pollMs, left)));
  }
}
/**
 * After a lock is held: published guards and moved-aside files of other instances are leftovers, and so are lock or guard
 * publication files whose owner is proven dead by the cheap rules (a complete record), or, with incomplete content,
 * whose PID from the name is dead (ESRCH). Others stay.
 */
function sweepLeftovers(file, token, kind, ctx) {
  const name = basename(file);
  const keep = basename(chainPrefix(file, 't-' + token));
  for (const path of siblingsWith(file, name + '.stale-')) unlinkQuietly(path);
  for (const path of [...siblingsWith(file, name + '.break-'), ...siblingsWith(file, name + '.tmp-')]) {
    const leaf = basename(path);
    if (leaf.startsWith(keep)) continue;
    const suffix = leaf.slice(name.length);
    if (/^\.break-[0-9a-f]{16}-[1-9]\d*$/.test(suffix)) {
      unlinkQuietly(path);
      continue;
    }
    const match = /^(?:\.break-[0-9a-f]{16}-[1-9]\d*)?\.tmp-(\d+)-[0-9a-z]+$/.exec(suffix);
    if (!match) continue;
    const pid = Number(match[1]);
    if (!Number.isSafeInteger(pid) || pid <= 0 || pid === ctx.self.pid) continue;
    let content;
    try { content = readFileSync(path, 'utf8'); } catch { continue; }
    const record = parseRecord(content, suffix.startsWith('.break-') ? GUARD_KIND : kind);
    if (record) {
      if (record.pid === pid && judgeCheap(record, ctx).verdict === 'dead') unlinkQuietly(path);
      continue;
    }
    // Incomplete content: the PID in the name is proven dead (ESRCH), so nobody links this file any more. (A writer elsewhere
    // whose temporary file is removed only fails its own link; it never becomes a second owner.)
    if (ctx.alive(pid) === false) unlinkQuietly(path);
  }
}
function releaseLock(file, kind, token) {
  try { if (readLock(file, kind).holder?.token === token) unlinkSync(file); } catch { /* gone, or recovered later as dead */ }
}

// ------------------------------------------------------------------------------------------------------------------
// Reports

// The operator report carries private unlock data. Project only these facts into
// consumer diagnostics, including when reading an older or untrusted log.
const STAGES = new Set(['temporary-write', 'hard-link', 'exclusive-create', 'exclusive-stat', 'exclusive-write', 'exclusive-close', 'owner-read', 'owner-stat',
  'owner-check', 'recovery-guard', 'confirmation-guard', 'confirmation', 'displacement', 'home-takeover', 'home-check']);
const VERDICTS = new Set(['live', 'unverifiable', 'unverified', 'invalid-young', 'invalid-stale', 'dead']);
const REASONS = new Set(['own-process', 'owner-alive', 'another-machine-or-os', 'other-pid-namespace', 'pid-alive-unproven',
  'process-table-unavailable', 'lookup-deferred', 'invalid-record', 'previous-boot', 'no-such-process', 'pid-reused',
  'recovery-in-progress', 'guard-unverifiable', 'guard-limit', 'unconfirmed', 'fs-error', 'round-limit',
  'process-space-unknown', 'other-process-space', 'process-check-failed', 'process-denied', 'lock-changed', 'home-appeared']);
const FS_CODES = new Set(['EACCES', 'EBUSY', 'EDQUOT', 'EEXIST', 'EIO', 'EISDIR', 'EINVAL', 'ELOOP', 'EMFILE', 'ENAMETOOLONG',
  'ENFILE', 'ENOENT', 'ENOSPC', 'ENOSYS', 'ENOTDIR', 'ENOTSUP', 'EOPNOTSUPP', 'EPERM', 'EROFS', 'ESTALE', 'ETIMEDOUT', 'EXDEV']);
const allowed = (set, value) => set.has(value) ? value : null;
const bounded = (value, max, min = 0) => Number.isSafeInteger(value) && value >= min && value <= max ? value : null;
const flag = value => typeof value === 'boolean' ? value : null;
export function lockDiagnostic(input) {
  const d = isObject(input) ? input : {};
  return {
    stage: allowed(STAGES, d.stage), verdict: allowed(VERDICTS, d.verdict), reason: allowed(REASONS, d.reason),
    owner_reason: allowed(REASONS, d.owner_reason), code: allowed(FS_CODES, d.code), link_code: allowed(FS_CODES, d.link_code),
    guard_stage: allowed(STAGES, d.guard_stage), guard_verdict: allowed(VERDICTS, d.guard_verdict), guard_reason: allowed(REASONS, d.guard_reason),
    publication: bounded(d.publication, ROUND_LIMIT, 1), open_attempts: bounded(d.open_attempts, 3),
    waited_ms: bounded(d.waited_ms, 86400000), displacement_retries: bounded(d.displacement_retries, ROUND_LIMIT),
    displacement_waited_ms: bounded(d.displacement_waited_ms, 86400000),
    recovery_attempted: flag(d.recovery_attempted), blocked: flag(d.blocked), unconfirmed: flag(d.unconfirmed),
  };
}

// A refusal's timings belong to this call, even when the owner verdict was cached.
// Keep them out of the legacy enumerable report. Consumers opt in explicitly.
function diagnosed(report, facts) {
  const diagnostic = lockDiagnostic({
    verdict: report.verdict, reason: report.reason, code: report.code, owner_reason: VERDICTS.has(report.verdict) ? report.reason : null,
    recovery_attempted: false, blocked: false, unconfirmed: false, ...facts,
  });
  return Object.defineProperty(report, 'diagnostic', { value: diagnostic });
}

function elapsedSince(ctx, started) {
  try { return Math.max(0, Math.round(ctx.monotonic() - started)); } catch { return null; }
}

function recoveryFacts(broken, verdict, ownerReason) {
  const owner = { verdict, owner_reason: ownerReason, recovery_attempted: true, blocked: true };
  if (broken.failure) {
    return { ...owner, stage: 'displacement', reason: 'fs-error', code: broken.failure,
      displacement_retries: broken.retry?.attempts ?? 0, displacement_waited_ms: broken.retry?.waited_ms ?? null };
  }
  return { ...owner, stage: 'recovery-guard', ...broken.diagnostic };
}

function ageSeconds(holder, info, ctx) {
  const created = holder ? Date.parse(holder.created_at) : Number.NaN;
  const base = Number.isFinite(created) ? created : info && info !== 'error' ? info.mtimeMs : Number.NaN;
  return Number.isFinite(base) ? Math.max(0, Math.floor((ctx.now() - base) / 1000)) : null;
}
function guidanceFor(report) {
  const owner = report.holder_pid === null ? 'an unknown process' : 'PID ' + report.holder_pid;
  switch (report.verdict) {
    case 'live': return report.label + ' is held by ' + owner + ', a live process; wait for it to finish';
    case 'unverifiable':
    case 'unverified':
      return report.label + ' is held by ' + owner + ' on another machine or OS, or its owner cannot be verified (' + report.reason + '); remove it only if no process that uses this lock runs anywhere, naming token ' + report.token;
    case 'dead': return report.label + ' was left by an ended process (' + report.reason + '); the next acquisition recovers it';
    case 'invalid-young': return report.label + ' is incomplete or being created; it is recovered once unchanged for ' + INVALID_STALE_MS / 1000 + ' s';
    case 'invalid-stale': return report.label + ' is incomplete and names no owner; the next acquisition recovers it';
    case 'recovering': return report.label + (report.reason === 'unconfirmed' ? ' could not be confirmed. Retry shortly.' : ' recovery is blocked. Retry shortly.');
    default:
      return report.reason === 'in-use'
        ? report.label + ' could not be acquired or recovered (' + report.code + '). Check permissions and open handles, then retry.'
        : report.label + ' could not be checked or recovered (' + (report.code ?? 'error') + '); try again later';
  }
}
// Close errors previously reached the outer catch directly. Do not let a prior
// displacement retry or holder change their legacy classification or instance key.
function failureFields(code, stage, retry, fields) {
  return stage === 'exclusive-close' ? errorFields(code) : { ...fields, ...errorFields(code, { retry }) };
}

function makeReport(label, fields) {
  const report = { label, verdict: 'error', reason: null, holder_pid: null, age_seconds: null, token: null, identity: null, schema_version: null, code: null, guidance: null, retry: null, ...fields };
  report.guidance = guidanceFor(report);
  return report;
}
function holderFields(holder, info, ctx) {
  return { holder_pid: holder.pid, age_seconds: ageSeconds(holder, info, ctx), token: holder.token, identity: info && info !== 'error' ? info.identity : null,
    schema_version: Number.isSafeInteger(holder.schema_version) ? holder.schema_version : null };
}
const errorFields = (code, extra = {}) => ({ verdict: 'error', reason: SHARING_CODES.has(code) && extra.retry ? 'in-use' : 'fs-error', code: code ?? 'error', ...extra });

// ------------------------------------------------------------------------------------------------------------------
// Public API

/**
 * Acquire an owner lock (synchronous). waitMs: how long to poll a live or deferred holder for release (0: one attempt);
 * guardWaitMs: how long to wait for a recovery in progress (a live guard) and to retry a sharing violation; expensive: false
 * never runs the row-8 process-table lookup (the holder is reported `unverified`). Exceptions never escape.
 * -> { held: true, token, release(), retry } | { held: false, report: LockReport }
 */
export function acquireOwnerLock({ file, label, kind, waitMs = 0, guardWaitMs = 5000, pollMs = 50, expensive = true, deps } = {}) {
  try {
    const ctx = publicationContext(deps, guardWaitMs, pollMs);
    const name = basename(file);
    const started = ctx.monotonic();
    const token = randomUUID();
    const content = JSON.stringify(ownerRecord({ kind, token, deps: ctx })) + '\n';
    const guardText = JSON.stringify(ownerRecord({ kind: GUARD_KIND, token, deps: ctx })) + '\n';
    let facts, recoveryAttempted = false;
    const refuse = (report, detail = facts) => ({
      held: false,
      report: diagnosed(report, { waited_ms: elapsedSince(ctx, started), recovery_attempted: recoveryAttempted, ...detail }),
    });
    let last = null, guardUntil = null, retry = null, expensiveGuardTried = false, blockedDeferred = false, polling = false;
    let liveKey = null, liveSince = 0; // the cheap-live holder instance last seen in this call and when it was first seen
    for (let round = 0; round < ROUND_LIMIT; round++) {
      const created = createExclusive(file, content, ctx, 'publish:' + name);
      if (created.status === 'created' || created.status === 'created-unlinked') {
        if (created.status === 'created-unlinked') {
          const confirmed = confirmLock(file, created.identity, token, kind, guardText, ctx, started + Math.max(waitMs, guardWaitMs), pollMs);
          if (confirmed === 'lost') continue;
          // Failure leaves publication unconfirmed, including a failed confirmation guard.
          // The file is never removed unguarded.
          if (confirmed.error || confirmed.unconfirmed) {
            const fields = confirmed.error ? failureFields(confirmed.error, confirmed.diagnostic.guard_stage, retry) : { verdict: 'recovering', reason: 'unconfirmed', retry };
            return refuse(makeReport(label, fields), {
              publication: round + 1, stage: confirmed.error ? 'confirmation-guard' : 'confirmation',
              open_attempts: created.open_attempts, link_code: created.link_code, unconfirmed: true, blocked: true, ...confirmed.diagnostic,
            });
          }
        }
        sweepLeftovers(file, token, kind, ctx);
        return { held: true, token, retry, release: () => releaseLock(file, kind, token) };
      }
      // Only a failed publication pays for diagnostics. Never infer the cause or the current
      // attempt count from retry, which can describe an earlier successful displacement.
      const publication = { publication: round + 1, open_attempts: created.open_attempts, link_code: created.link_code };
      if (created.status === 'error') return refuse(makeReport(label, failureFields(created.code, created.stage, retry)), {
        ...publication, stage: created.stage, reason: 'fs-error', unconfirmed: ['exclusive-stat', 'exclusive-write', 'exclusive-close'].includes(created.stage),
      });
      const state = readLock(file, kind);
      if (state.missing) continue;
      const elapsed = ctx.monotonic() - started;
      let judged = null, roundLive = false;
      polling = false;
      facts = { ...publication, stage: state.error ? 'owner-read' : 'owner-check' };
      if (state.error) last = makeReport(label, errorFields(state.error));
      else if (state.invalid) {
        const info = statInfo(file, facts);
        if (info === null) continue;
        if (info === 'error') {
          facts.stage = 'owner-stat';
          last = makeReport(label, errorFields('stat-failed'));
        } else if (invalidStale(info, ctx)) judged = { key: info.identity, identity: info.identity, reason: 'invalid-record' };
        else last = makeReport(label, { verdict: 'invalid-young', reason: 'invalid-record', identity: info.identity, age_seconds: ageSeconds(null, info, ctx) });
      } else {
        const holder = state.holder;
        const info = statInfo(file);
        let verdict = judgeCheap(holder, ctx), immediate = verdict.verdict === 'unverifiable';
        if (verdict.verdict === 'live') {
          const key = cacheKey(file, holder.token);
          roundLive = true;
          // A live instance first met in round 0 has held the lock since this call started; a later one, from now.
          if (key !== liveKey) { liveKey = key; liveSince = round === 0 ? started : ctx.monotonic(); }
          if (polledTokens.has(key)) immediate = true; // this instance already outlasted a whole poll: busy at once
        } else liveKey = null;
        if (verdict.verdict === 'deferred') {
          const key = cacheKey(file, holder.token);
          const cached = verdictCache.get(key);
          if (cached) { verdict = cached; immediate = true; }
          else if (waitMs > 0 && elapsed < waitMs && !polledTokens.has(key)) verdict = null; // poll for release before any lookup
          else {
            if (waitMs > 0) polledTokens.add(key); // this instance outlasted a whole poll: later calls go straight to the decision
            if (!expensive) { verdict = verdictOf('unverified', 'lookup-deferred'); immediate = true; }
            else {
              verdict = judgeExpensive(holder, ctx);
              if (verdict.verdict !== 'dead') { verdictCache.set(key, verdict); immediate = true; }
            }
          }
        }
        if (verdict === null) polling = true;
        if (verdict === null) last = makeReport(label, { verdict: 'unverified', reason: 'lookup-deferred', ...holderFields(holder, info, ctx) });
        else if (verdict.verdict === 'dead') judged = { key: 't-' + holder.token, token: holder.token, holder, info, reason: verdict.reason };
        else {
          last = makeReport(label, { verdict: verdict.verdict, reason: verdict.reason, ...holderFields(holder, info, ctx) });
          if (immediate) return refuse(last);
        }
      }
      blockedDeferred = false;
      if (judged) {
        // A guard whose owner needs the row-8 lookup is first waited for; the lookup runs once, when the guard wait has expired.
        const allowExpensive = expensive && !expensiveGuardTried && guardUntil !== null && ctx.monotonic() >= guardUntil;
        if (allowExpensive) expensiveGuardTried = true;
        recoveryAttempted = true;
        const broken = breakLock(file, judged, kind, guardText, ctx, { guardWaitMs, pollMs, allowExpensive });
        if (broken.retry) retry = broken.retry;
        if (broken.progressed) continue;
        const fields = judged.holder ? holderFields(judged.holder, judged.info, ctx) : { identity: judged.identity };
        facts = { ...publication, ...recoveryFacts(broken, judged.holder ? 'dead' : 'invalid-stale', judged.reason) };
        if (broken.error || broken.failure) return refuse(makeReport(label, failureFields(broken.error || broken.failure, facts.guard_stage, retry, fields)));
        if (broken.blocked) {
          guardUntil ??= ctx.monotonic() + guardWaitMs;
          blockedDeferred = broken.blocked.deferred;
          last = makeReport(label, { ...fields, verdict: 'recovering', reason: broken.blocked.unverifiable ? 'guard-unverifiable' : 'recovery-in-progress', retry });
        } else continue; // not finished and nothing failed: the instance changed meanwhile; look again
      }
      const now = ctx.monotonic();
      const limit = Math.max(started + waitMs, guardUntil ?? 0);
      if (now >= limit) {
        if (blockedDeferred && expensive && !expensiveGuardTried) continue; // one guard lookup before giving up
        if (polling) continue; // the poll for release is over: judge the holder once more (lookup or unverified)
        if (roundLive && waitMs > 0 && now - liveSince >= waitMs) polledTokens.add(liveKey); // outlasted a whole poll
        return refuse(last ?? makeReport(label, errorFields('busy')));
      }
      ctx.pause(Math.max(1, Math.min(pollMs, limit - now)));
    }
    return refuse(last ?? makeReport(label, errorFields('round-limit')), { reason: 'round-limit', publication: ROUND_LIMIT, verdict: null, owner_reason: null, code: null });
  } catch (error) {
    return { held: false, report: diagnosed(makeReport(label, errorFields(typeof error?.code === 'string' ? error.code : 'error')),
      { recovery_attempted: null, blocked: null, unconfirmed: null }) };
  }
}

/** Read-only report of a lock (cheap rules only; a row-8 holder is `unverified` unless cached). null when there is no lock. */
export function inspectOwnerLock({ file, label, kind, deps } = {}) {
  try {
    const ctx = resolveDeps(deps);
    const state = readLock(file, kind);
    if (state.missing) return null;
    const info = statInfo(file);
    if (state.error) return makeReport(label, { ...errorFields(state.error), identity: info && info !== 'error' ? info.identity : null });
    if (state.invalid) {
      if (info === null) return null;
      if (info === 'error') return makeReport(label, errorFields('stat-failed'));
      return makeReport(label, { verdict: invalidStale(info, ctx) ? 'invalid-stale' : 'invalid-young', reason: 'invalid-record', identity: info.identity, age_seconds: ageSeconds(null, info, ctx) });
    }
    let verdict = judgeCheap(state.holder, ctx);
    if (verdict.verdict === 'deferred') verdict = verdictCache.get(cacheKey(file, state.holder.token)) ?? verdictOf('unverified', 'lookup-deferred');
    return makeReport(label, { verdict: verdict.verdict, reason: verdict.reason, ...holderFields(state.holder, info, ctx) });
  } catch (error) {
    return makeReport(label, errorFields(typeof error?.code === 'string' ? error.code : 'error'));
  }
}

/**
 * Manual unlock: remove the lock only while it is still the named instance (token, or file identity), under its guard. A live
 * owner (including a row-8 lookup) and an invalid lock still within INVALID_STALE_MS are refused.
 * -> { removed: boolean, report: LockReport | null } (report null: no such lock)
 */
export function removeJudgedLock({ file, label, kind, token, identity, guardWaitMs = 5000, pollMs = 50, deps } = {}) {
  try {
    const ctx = publicationContext(deps, guardWaitMs, pollMs);
    const state = readLock(file, kind);
    if (state.missing) return { removed: false, report: null };
    const refuse = (report, facts = { stage: 'owner-check' }) => ({ removed: false, report: diagnosed(report, facts) });
    const statFailure = {};
    const info = statInfo(file, statFailure);
    if (info === null) return { removed: false, report: null };
    if (state.error || info === 'error') return refuse(makeReport(label, errorFields(state.error ?? 'stat-failed')),
      { stage: state.error ? 'owner-read' : 'owner-stat', code: state.error ?? statFailure.code });
    let judged, report;
    if (state.holder) {
      if (typeof token === 'string' ? state.holder.token !== token : info.identity !== identity) return { removed: false, report: null };
      let verdict = judgeCheap(state.holder, ctx);
      if (verdict.verdict === 'deferred') verdict = verdictCache.get(cacheKey(file, state.holder.token)) ?? judgeExpensive(state.holder, ctx);
      report = makeReport(label, { verdict: verdict.verdict, reason: verdict.reason, ...holderFields(state.holder, info, ctx) });
      if (verdict.verdict === 'live') return refuse(report);
      judged = { key: 't-' + state.holder.token, token: state.holder.token };
    } else {
      if (typeof token === 'string' || info.identity !== identity) return { removed: false, report: null };
      const stale = invalidStale(info, ctx);
      report = makeReport(label, { verdict: stale ? 'invalid-stale' : 'invalid-young', reason: 'invalid-record', identity: info.identity, age_seconds: ageSeconds(null, info, ctx) });
      if (!stale) return refuse(report);
      judged = { key: info.identity, identity: info.identity };
    }
    const guardText = JSON.stringify(ownerRecord({ kind: GUARD_KIND, deps: ctx })) + '\n';
    const broken = breakLock(file, judged, kind, guardText, ctx, { guardWaitMs, pollMs, allowExpensive: true });
    if (broken.progressed) return { removed: true, report: broken.retry ? { ...report, retry: broken.retry } : report };
    const code = broken.error ?? broken.failure;
    const facts = broken.error || broken.failure || broken.blocked ? recoveryFacts(broken, report.verdict, report.reason)
      : { stage: 'displacement', verdict: report.verdict, owner_reason: report.reason, reason: null, recovery_attempted: true, blocked: true };
    if (code) return refuse(makeReport(label, failureFields(code, facts.guard_stage, broken.retry ?? null, report)), facts);
    return refuse(makeReport(label, { ...report, verdict: 'recovering', reason: broken.blocked?.unverifiable ? 'guard-unverifiable' : 'recovery-in-progress' }), facts);
  } catch (error) {
    return { removed: false, report: diagnosed(makeReport(label, errorFields(typeof error?.code === 'string' ? error.code : 'error')),
      { recovery_attempted: null, blocked: null, unconfirmed: null }) };
  }
}
