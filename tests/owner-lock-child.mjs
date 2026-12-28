// Test-only helper of tests/owner-lock.test.mjs. It exports realDeps (the real process knowledge a runtime would inject into
// tools/workflow/owner-lock.mjs) and, when run as a script, is one contender or one victim in a real process: it calls the REAL
// acquireOwnerLock on one lock file and is steered only through marker files in one control directory. Every wait is for a marker
// or a file, with a bounded deadline; nothing sleeps to make a result pass.
//
// argv[2]: path of a JSON spec. Fields:
//   name        marker prefix; the result is written to <ctl>/<name>.result.json
//   ctl, file, label, kind, waitMs, guardWaitMs, pollMs
//   barrier     marker name to wait for (bounded) before the first acquisition attempt
//   sentinel    true: a winner checks its token on disk, creates <ctl>/inside exclusively (an EEXIST is an overlap), holds holdMs,
//               checks its token again, removes the sentinel and releases
//   holdMs      time the sentinel is held (default 15)
//   hold        true: after winning, write <ctl>/<name>.acquired and keep the lock until the marker `stop` exists, then release
//   crashAt     deps.testExit point at which this process exits with code 75 (a simulated kill inside the lock code)
//   pauseGuard  'written' pauses after writing the first guard temp, 'both' also pauses just before the write
//   pauseReplacement  pause before publishing the replacement lock after stale recovery
//   forcedLinkCode  fail every link with this code, leaving real exclusive opens intact
//   denial      inject link/open failures for one destination, recording attempts and pauses on a fake clock
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { existsSync, readFileSync, readlinkSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { hostname } from 'node:os';
import { join, resolve } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const waitSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export const realAlive = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};
export const hostHashOf = name => createHash('sha256').update('kordrun-host:' + name).digest('hex').slice(0, 16);

/**
 * Field 22 (starttime, clock ticks since boot) of /proc/<pid>/stat as { ticks }, like production (owner-lock.mjs procStartTicks):
 * null when the process does not exist (ENOENT or ESRCH), 'unknown' for anything else.
 */
export function linuxProcessStart(pid) {
  if (!Number.isSafeInteger(pid) || pid <= 0) return null;
  let content;
  try { content = readFileSync('/proc/' + pid + '/stat', 'utf8'); } catch (error) { return error?.code === 'ENOENT' || error?.code === 'ESRCH' ? null : 'unknown'; }
  const ticks = Number(content.slice(content.lastIndexOf(')') + 2).split(' ')[19]);
  return Number.isSafeInteger(ticks) ? { ticks } : 'unknown';
}

/**
 * Real process knowledge. On Linux processStart reads the start ticks of the pid from /proc (as production does), so a live
 * holder is judged live by the cheap rule and waited for; on other platforms it answers 'unknown' (the process table is not
 * consulted), so any live owner is judged conservatively.
 */
export function realDeps(over = {}) {
  const name = hostname();
  let bootId = null, pidNamespace = null, startTicks = null;
  if (process.platform === 'linux') {
    try { bootId = readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim(); pidNamespace = readlinkSync('/proc/self/ns/pid'); } catch { /* unavailable */ }
    try { const text = readFileSync('/proc/self/stat', 'utf8'); startTicks = Number(text.slice(text.lastIndexOf(')') + 2).split(' ')[19]); } catch { /* unavailable */ }
  }
  return {
    platform: process.platform, hostname: name, hostHash: hostHashOf(name), bootId, pidNamespace,
    self: { pid: process.pid, startMs: Math.round(performance.timeOrigin), startTicks },
    alive: realAlive, processStart: process.platform === 'linux' ? linuxProcessStart : () => 'unknown', now: () => Date.now(), monotonic: () => performance.now(), pause: ms => waitSync(ms),
    testExit: () => {}, testSignal: () => {}, ...over,
  };
}

async function main(specFile) {
  const spec = JSON.parse(readFileSync(specFile, 'utf8'));
  const marker = name => join(spec.ctl, name);
  const mark = (name, text = '') => { const temporary = marker(name) + '.tmp-' + process.pid; writeFileSync(temporary, text); renameSync(temporary, marker(name)); };
  const waitFor = (names, ms) => { const end = Date.now() + ms; while (!names.every(item => existsSync(marker(item)))) { if (Date.now() > end) return false; waitSync(10); } return true; };
  const module = await import(pathToFileURL(spec.module).href);
  const { denial, forcedLinkCode } = spec;
  let links = 0, opens = 0;
  if (forcedLinkCode || denial) {
    const { linkSync, openSync, renameSync: rename } = fs;
    let displaced = false;
    if (denial?.displace) {
      let denied = false;
      fs.renameSync = (src, dest) => {
        if (src !== spec.file || !dest.startsWith(spec.file + '.stale-')) return rename(src, dest);
        if (!denied || denial.displace === 'always') {
          denied = true;
          throw Object.assign(new Error('Busy'), { code: 'EBUSY' });
        }
        rename(src, dest);
        displaced = true;
      };
    }
    let target = denial?.confirmation ? null : denial?.path ?? spec.file;
    let plantedPrimary = !!denial?.displace;
    fs.linkSync = (src, dest) => {
      // Windows can deny hard links with EPERM even for an existing destination.
      // Make only the initial collision deterministic, before any forced denial.
      if (plantedPrimary && dest === spec.file) {
        plantedPrimary = false;
        if (existsSync(dest)) throw Object.assign(new Error('Planted lock'), { code: 'EEXIST' });
      }
      // A fresh fallback publication derives its confirmation guard from the new file's identity.
      if (denial?.confirmation && dest.startsWith(spec.file + '.break-')) target = dest;
      if (denial?.blockGuard && dest.startsWith(spec.file + '.break-')) {
        if (!existsSync(dest)) writeFileSync(dest, 'partial', { flag: 'wx' });
        return linkSync(src, dest);
      }
      if (!forcedLinkCode && dest !== denial.path) return linkSync(src, dest);
      links++;
      throw Object.assign(new Error('Hard links unavailable'), { code: denial?.link ?? forcedLinkCode });
    };
    let closeTarget;
    if (denial?.close) {
      const { closeSync } = fs;
      fs.closeSync = fd => {
        closeSync(fd);
        if (fd === closeTarget) {
          closeTarget = undefined;
          throw Object.assign(new Error('Exclusive close failed'), { code: denial.close });
        }
      };
    }
    fs.openSync = (path, flags, ...args) => {
      if (flags === 'wx' && path === target) {
        opens++;
        // Count unexpected early opens but reserve EACCES for after the real rename.
        if (denial?.displace && !displaced) return openSync(path, flags, ...args);
        const code = denial?.persistent ? 'EPERM' : denial?.errors?.[opens - 1];
        if (code) throw Object.assign(new Error('Exclusive open denied'), { code });
        if (denial?.close) {
          closeTarget = openSync(path, flags, ...args);
          return closeTarget;
        }
      }
      return openSync(path, flags, ...args);
    };
    syncBuiltinESMExports();
  }
  // Issue #29. Stop one child immediately before or after a real publication
  // write. Keep link, rename, cleanup and all lock decisions in the real module.
  if (spec.pauseGuard || spec.pauseReplacement) {
    const stopAt = point => {
      mark(spec.name + '.' + point);
      if (!waitFor([spec.name + '.' + point + '.resume'], 60000)) throw new Error('Barrier timeout: ' + point);
    };
    const write = fs.writeFileSync;
    let guards = 0, publications = 0;
    fs.writeFileSync = (path, ...args) => {
      const guard = spec.pauseGuard && path.startsWith(spec.file + '.break-') && path.includes('.tmp-') && ++guards === 1;
      if (guard && spec.pauseGuard === 'both') stopAt('before');
      const result = write(path, ...args);
      if (guard) stopAt('written');
      if (spec.pauseReplacement && path.startsWith(spec.file + '.tmp-') && ++publications === 2) stopAt('replacement');
      return result;
    };
    syncBuiltinESMExports();
  }
  const deps = realDeps({ testExit: point => { if (spec.crashAt && point === spec.crashAt) { mark(spec.name + '.crashing'); process.exit(75); } } });
  const pauses = [];
  if (denial) {
    let elapsed = 0;
    if (denial.displace) deps.alive = () => false;
    deps.monotonic = () => elapsed;
    deps.pause = ms => {
      pauses.push([opens, ms]);
      elapsed += ms;
      if (denial.replacement && pauses.length === 1) {
        // Publish the live parent's record without using the contender's instrumented 'wx'.
        const { O_CREAT, O_EXCL, O_WRONLY } = fs.constants;
        writeFileSync(spec.file, JSON.stringify(denial.replacement), { flag: O_CREAT | O_EXCL | O_WRONLY });
      }
    };
    if (denial.replacement) {
      deps.platform = denial.replacement.machine.platform;
      deps.processStart = pid => pid === denial.replacement.pid ? { ms: denial.replacement.owner_start_ms } : 'unknown';
    }
  }
  if (spec.barrier && !waitFor([spec.barrier], 60000)) { mark(spec.name + '.result.json', JSON.stringify({ error: 'barrier timeout' })); process.exit(3); }
  const result = module.acquireOwnerLock({ file: spec.file, label: spec.label, kind: spec.kind, waitMs: spec.waitMs ?? 0, guardWaitMs: spec.guardWaitMs ?? 5000, pollMs: spec.pollMs ?? 25, deps });
  const errors = [];
  const tokenOnDisk = () => { try { return JSON.parse(readFileSync(spec.file, 'utf8')).token; } catch { return null; } };
  if (result.held) {
    if (spec.sentinel) {
      if (tokenOnDisk() !== result.token) errors.push('token mismatch at the start of the hold');
      let created = false;
      try { writeFileSync(marker('inside'), String(process.pid), { flag: 'wx' }); created = true; } catch (error) { errors.push('overlap: ' + error.code); }
      waitSync(spec.holdMs ?? 15);
      if (tokenOnDisk() !== result.token) errors.push('token mismatch at the end of the hold');
      if (created) { try { unlinkSync(marker('inside')); } catch { errors.push('sentinel vanished'); } }
    }
    if (spec.hold) { mark(spec.name + '.acquired'); waitFor(['stop'], 120000); }
    result.release();
  }
  mark(spec.name + '.result.json', JSON.stringify({
    held: result.held, token: result.token ?? null, verdict: result.report?.verdict ?? null,
    reason: result.report?.reason ?? null, code: result.report?.code ?? null, diagnostic: result.report?.diagnostic,
    pid: process.pid, links, opens, pauses, errors,
  }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv[2]).catch(error => { process.stderr.write(String(error?.stack ?? error) + '\n'); process.exit(1); });
}
