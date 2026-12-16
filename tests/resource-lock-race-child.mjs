// Test-only child process of tests/resource-lock-race.test.mjs. It calls the REAL acquireResource / releaseResource of
// tools/workflow/verify-coordination.mjs on one lock directory and group, and lets the test steer the interleaving through control
// files (markers) in one directory. Nothing here sleeps to make anything pass: every wait is for a marker, with a bounded deadline.
//
// argv[2]: path of a JSON spec (the test writes it). Fields:
//   name, ctl, dir, group, deadPid, deadToken, platform, hostHash, waitMs, pollMs, repoRoot
//   hold            after a successful acquisition wait for the marker `stop`, then release the lock (so the process stays a live owner)
//   aliveObserved   marker written on the first alive() question about the dead pid (the process has observed the stale lock)
//   aliveWaitFor    { names, ms }: before alive() answers that first question, wait for these markers (bounded)
//   watch           true: record `<name>.touched-live` when this process renames or unlinks the lock file while it holds a lock that is
//                   not the dead owner's (a recoverer moving or removing a live owner's lock)
//   linkBackAnnounce / linkBackWaitFor   marker written, and markers waited for (bounded), just before this process links a file
//                   back to the lock path (the state in which the lock path is free although a live owner's lock was moved aside)
//   killAt          1-based index of the mutating file call (rename, link or unlink on the lock file or a sibling) made during recovery
//                   after which this process announces `killMarker` and blocks, so that the test can kill it in the middle of recovery
//   writeHold       { announce, waitFor: { names, ms } }: the first write while the lock file exists but is still empty (a creator between
//                   creating and writing its lock) announces the marker and waits for the markers, so the lock stays empty meanwhile
//   renameHold      { announce, waitFor }: just before this process renames the lock file it announces and waits (bounded)
//   statFails       the lock path cannot be checked: statSync / lstatSync of it throw EPERM (a transient error); the read still works
//   jumpAtCall / jumpMs   with statFails: at that failing call the clock injected into acquireResource (`now`) moves forward by jumpMs,
//                   as if the stat failures had lasted that long (the 5 s invalid-lock timer is then reached without waiting 5 s)
// Markers: `<name>.result.json` once the acquisition attempt is decided ({ acquired, token, busy, pid }), `<name>.acquired` when
// it succeeded. Waits are optional hooks: a fixed implementation may never reach them.
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const spec = JSON.parse(fs.readFileSync(process.argv[2], 'utf8'));
const real = { rename: fs.renameSync, link: fs.linkSync, unlink: fs.unlinkSync, write: fs.writeFileSync, exists: fs.existsSync, read: fs.readFileSync };
const waitSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
const marker = name => join(spec.ctl, name);
function mark(name, text = '') {
  const temporary = marker(name) + '.tmp-' + process.pid;
  real.write(temporary, text);
  real.rename(temporary, marker(name));
}
/** Waits (bounded) until every marker exists; true when they all do. */
function waitMarkers(names, ms) {
  const deadline = Date.now() + ms;
  for (;;) {
    if ((names ?? []).every(name => real.exists(marker(name)))) return true;
    if (Date.now() > deadline) return false;
    waitSync(15);
  }
}
const realAlive = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};

const lockFile = join(spec.dir, spec.group + '.lock'); // the group name is a plain name, so lockName(group) is `<group>.lock`
let recovering = false, mutations = 0, firstQuestion = true, clockOffset = 0, statCalls = 0, renameHeld = false, writeHeld = false;

function tokenOnDisk() {
  try { return JSON.parse(real.read(lockFile, 'utf8')).token ?? null; } catch { return null; }
}
const isLockPath = value => typeof value === 'string' && (value === lockFile || value.startsWith(lockFile + '.'));
function afterMutation() {
  if (!recovering || !spec.killAt) return;
  mutations += 1;
  if (mutations === spec.killAt) {
    mark(spec.killMarker ?? (spec.name + '.reached'));
    waitMarkers(['never'], 90_000); // the test kills this process here
  }
}
function patch(name, key, wrapper) {
  const original = real[key];
  fs[name] = (...args) => wrapper(original, args);
}
patch('renameSync', 'rename', (original, args) => {
  if (spec.renameHold && !renameHeld && String(args[0]) === lockFile) {
    renameHeld = true;
    mark(spec.renameHold.announce);
    waitMarkers(spec.renameHold.waitFor?.names, spec.renameHold.waitFor?.ms ?? 0);
  }
  if (spec.watch && String(args[0]) === lockFile) {
    const token = tokenOnDisk();
    if (token && token !== spec.deadToken) mark(spec.name + '.touched-live', JSON.stringify({ op: 'rename', token }));
  }
  const result = original(...args);
  if (isLockPath(String(args[0]))) afterMutation();
  return result;
});
patch('unlinkSync', 'unlink', (original, args) => {
  if (spec.watch && String(args[0]) === lockFile) {
    const token = tokenOnDisk();
    if (token && token !== spec.deadToken) mark(spec.name + '.touched-live', JSON.stringify({ op: 'unlink', token }));
  }
  const result = original(...args);
  if (isLockPath(String(args[0]))) afterMutation();
  return result;
});
patch('linkSync', 'link', (original, args) => {
  if (String(args[1]) === lockFile && spec.linkBackAnnounce) {
    mark(spec.linkBackAnnounce);
    if (spec.linkBackWaitFor) waitMarkers(spec.linkBackWaitFor.names, spec.linkBackWaitFor.ms);
  }
  const result = original(...args);
  if (isLockPath(String(args[1])) || isLockPath(String(args[0]))) afterMutation();
  return result;
});
if (spec.writeHold) {
  const original = fs.writeSync;
  fs.writeSync = (...args) => {
    if (!writeHeld) {
      let empty = false;
      try { empty = real.exists(lockFile) && fs.statSync(lockFile).size === 0; } catch { /* not there */ }
      if (empty) {
        writeHeld = true;
        mark(spec.writeHold.announce);
        waitMarkers(spec.writeHold.waitFor?.names, spec.writeHold.waitFor?.ms ?? 0);
      }
    }
    return original(...args);
  };
}
if (spec.statFails) {
  for (const name of ['statSync', 'lstatSync']) {
    const original = fs[name];
    fs[name] = (path, ...rest) => {
      if (String(path) === lockFile) {
        statCalls += 1;
        if (statCalls === spec.jumpAtCall) clockOffset += spec.jumpMs ?? 0;
        throw Object.assign(new Error('EPERM: operation not permitted, ' + name + " '" + lockFile + "'"), { code: 'EPERM', syscall: name.replace('Sync', ''), path: lockFile });
      }
      return original(path, ...rest);
    };
  }
}
syncBuiltinESMExports(); // the module under test imports these by name: it must see the patched functions

const alive = pid => {
  if (pid === spec.deadPid) {
    recovering = true;
    if (firstQuestion) {
      firstQuestion = false;
      if (spec.aliveObserved) mark(spec.aliveObserved);
      if (spec.aliveWaitFor) waitMarkers(spec.aliveWaitFor.names, spec.aliveWaitFor.ms);
    }
  }
  return realAlive(pid);
};

const { acquireResource, releaseResource } = await import(pathToFileURL(join(spec.repoRoot, 'tools', 'workflow', 'verify-coordination.mjs')).href);
const outcome = await acquireResource({
  dir: spec.dir, group: spec.group, pid: process.pid, commandId: spec.name, platform: spec.platform, hostHash: spec.hostHash, alive,
  waitMs: spec.waitMs ?? 0, pollMs: spec.pollMs ?? 50, now: () => Date.now() + clockOffset,
});
const acquired = typeof outcome.token === 'string';
mark(spec.name + '.result.json', JSON.stringify({ acquired, token: outcome.token ?? null, busy: outcome.busy ?? null, pid: process.pid }));
if (acquired) {
  mark(spec.name + '.acquired');
  if (spec.hold) {
    waitMarkers(['stop'], 100_000);
    releaseResource({ dir: spec.dir, group: spec.group, token: outcome.token });
  }
}
process.exit(0);
