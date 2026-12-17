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
import { createHash } from 'node:crypto';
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
  const deps = realDeps({ testExit: point => { if (spec.crashAt && point === spec.crashAt) { mark(spec.name + '.crashing'); process.exit(75); } } });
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
  mark(spec.name + '.result.json', JSON.stringify({ held: result.held, token: result.token ?? null, verdict: result.report?.verdict ?? null, reason: result.report?.reason ?? null, pid: process.pid, errors }));
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  main(process.argv[2]).catch(error => { process.stderr.write(String(error?.stack ?? error) + '\n'); process.exit(1); });
}
