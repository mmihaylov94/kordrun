// Follow-up F001, RF1: stale resource-lock recovery (tools/workflow/verify-coordination.mjs acquireResource / breakResource).
//
// The defect (established): recovery judges a lock stale from an observation, then moves the file at the lock path aside without proving
// that it is still the observed lock.
//   1. a dead owner leaves a stale lock; 2. B observes it; 3. A recovers it and acquires a new LIVE lock; 4. B, still judging from its
//   stale observation, renames A's live lock aside; 5. C acquires the now-free path; 6. B cannot link A's lock back (the name is taken);
//   7. A and C both believe they own the group.
//
// Invariant under test: at most one live owner of an exclusive_group at any time; the lock file names exactly that owner; recovery never
// moves or removes a lock other than the stale one it judged; an interrupted recovery leaves the group acquirable by exactly one
// process or fails closed, never wedged and never doubly owned.
//
// Method: separate Node processes (tests/resource-lock-race-child.mjs) call the real exported acquireResource / releaseResource on one
// lock directory. The interleaving is steered with marker files and bounded waits, never with sleeps or stress loops. Two seams need no
// production change: the injected alive(pid) is called between readHolder and breakResource (a recoverer blocks there until the live owner
// has acquired), and fs.renameSync / unlinkSync / linkSync are patched in the child before the module is imported (the recoverer is
// observed, or blocked, while it moves or removes files). The hooks are optional: a fixed implementation may never reach them; the
// assertions on owners and on the lock file are what decide.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { acquireResource, releaseResource } from '../tools/workflow/verify-coordination.mjs';

const REPO = join(dirname(fileURLToPath(import.meta.url)), '..');
const CHILD = join(dirname(fileURLToPath(import.meta.url)), 'resource-lock-race-child.mjs');
const GROUP = 'rf1-group';
const PLATFORM = 'test-platform';
const HOST = 'test-host';
const SETUP_MS = 30_000; // bound of every wait for a marker that must appear for the scenario to exist at all
const DEAD_TOKEN = 'dead-owner-token';
const TEST = { timeout: 120_000 };

// The poll interval keeps the event loop alive: once the child processes have exited nothing else does, and an unref'd timer here would let
// the loop drain while a test still waits ("Promise resolution is still pending but the event loop has already resolved").
const pause = ms => new Promise(done => setTimeout(done, ms));
// Only the bounded cleanup wait may be unref'd: it must not keep the process alive after every child has exited.
const pauseUnref = ms => new Promise(done => setTimeout(done, ms).unref());
const realAlive = pid => {
  if (!Number.isSafeInteger(pid) || pid <= 0) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error?.code === 'EPERM'; }
};

/** A PID that belonged to a process that has exited. */
async function deadPid() {
  const child = spawn(process.execPath, ['-e', ''], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise(done => child.once('exit', done));
  assert.equal(realAlive(pid), false, 'the helper process is gone');
  return pid;
}

/** One scenario: a temporary directory with a control directory and a lock directory; its children are killed and it is removed with the test. */
async function scenario(t, { group = GROUP } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'kordrun-rf1-'));
  const ctl = join(root, 'ctl'), dir = join(root, 'locks');
  mkdirSync(ctl);
  mkdirSync(dir);
  const children = [];
  const s = { root, ctl, dir, group, file: join(dir, group + '.lock'), dead: await deadPid(), children };
  t.after(async () => {
    try { writeFileSync(join(ctl, 'stop'), ''); } catch { /* the directory is gone */ }
    for (const entry of children) { try { entry.child.kill('SIGKILL'); } catch { /* exited */ } }
    await Promise.all(children.map(entry => entry.exited));
    rmSync(root, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 });
  });
  s.has = name => existsSync(join(ctl, name));
  s.mark = name => writeFileSync(join(ctl, name), '');
  s.json = name => JSON.parse(readFileSync(join(ctl, name), 'utf8'));
  /** The stale lock of a dead owner (what a hard-killed runner leaves behind). */
  s.writeStale = (extra = {}) => writeFileSync(s.file, JSON.stringify({ schema_version: 1, kind: 'kordrun-resource-lock', pid: s.dead, token: DEAD_TOKEN, group,
    command_id: 'dead', platform: PLATFORM, host_hash: HOST, acquired_ms: Date.now(), ...extra }) + '\n');
  s.holderOnDisk = () => { try { return JSON.parse(readFileSync(s.file, 'utf8')); } catch { return null; } };
  /** Waits (bounded) until `check()` is truthy or a child that must still be running has failed. */
  s.until = async (what, check, ms = SETUP_MS) => {
    const deadline = Date.now() + ms;
    for (;;) {
      const value = check();
      if (value) return value;
      const crashed = children.find(entry => entry.crashed());
      if (crashed) assert.fail('child ' + crashed.name + ' failed while waiting for ' + what + ': ' + crashed.log());
      if (Date.now() > deadline) assert.fail('timed out after ' + ms + ' ms waiting for ' + what);
      await pause(20);
    }
  };
  s.spawn = (name, fields = {}) => {
    const specFile = join(ctl, name + '.spec.json');
    writeFileSync(specFile, JSON.stringify({ name, ctl, dir, group, deadPid: s.dead, deadToken: DEAD_TOKEN, platform: PLATFORM, hostHash: HOST, repoRoot: REPO, ...fields }));
    const child = spawn(process.execPath, [CHILD, specFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '', code = undefined;
    child.stdout.on('data', chunk => { output += chunk; });
    child.stderr.on('data', chunk => { output += chunk; });
    const exited = new Promise(done => child.once('exit', exitCode => { code = exitCode; done(exitCode); }));
    const entry = { name, child, exited, log: () => output.trim() || '(no output)', code: () => code,
      killed: false, crashed: () => !entry.killed && code !== undefined && code !== 0 && !s.has(name + '.result.json') };
    children.push(entry);
    return entry;
  };
  /** The decided acquisition attempt of a child: { acquired, token, busy, pid }. */
  s.result = async (name, ms = SETUP_MS) => { await s.until(name + "'s acquisition attempt", () => s.has(name + '.result.json'), ms); return s.json(name + '.result.json'); };
  s.stop = async () => {
    s.mark('stop');
    await Promise.all(children.map(entry => Promise.race([entry.exited, pauseUnref(30_000)])));
  };
  return s;
}

const touchedLive = (s, ...names) => names.filter(name => s.has(name + '.touched-live')).map(name => name + ': ' + readFileSync(join(s.ctl, name + '.touched-live'), 'utf8'));

// --------------------------------------------------------------------------------------------------
// RF1: the established reproduction, three processes
// --------------------------------------------------------------------------------------------------
test('RF1: a recoverer judging from a stale observation cannot make the live owner and a third process both own the group', TEST, async t => {
  const s = await scenario(t);
  s.writeStale();
  // B observes the stale lock and is held right after the observation (inside alive(), between readHolder and breakResource), until A has acquired.
  // If B ever has to put a moved lock back, it is held just before it links, until C has decided its own attempt.
  s.spawn('b', { waitMs: 0, watch: true, aliveObserved: 'b.observed', aliveWaitFor: { names: ['a.result.json'], ms: 15_000 },
    linkBackAnnounce: 'b.before-link', linkBackWaitFor: { names: ['c.result.json'], ms: 15_000 } });
  await s.until('B to observe the stale lock', () => s.has('b.observed'));
  // A recovers the stale lock and acquires a new, live lock; it stays alive as the owner until `stop`.
  s.spawn('a', { waitMs: 20_000, pollMs: 50, hold: true });
  const a = await s.result('a');
  assert.equal(a.acquired, true, 'A (a live process) recovers the dead owner\'s lock: ' + JSON.stringify(a));
  // B now acts on its stale observation. Wait until it either reaches the point where the lock path is free (the defect) or has finished.
  await s.until('B to reach the link-back point or to decide', () => s.has('b.before-link') || s.has('b.result.json'));
  // C tries to acquire. On the defective code the live lock of A has just been moved aside, so the path is free and C gets it.
  s.spawn('c', { waitMs: 0, hold: true });
  const c = await s.result('c');
  const b = await s.result('b');
  const owners = [['a', a], ['c', c]].filter(([, r]) => r.acquired);
  assert.deepEqual(owners.map(([name]) => name), ['a'],
    'at most one live owner: A and C are both alive; acquired: ' + JSON.stringify({ a: a.acquired, c: c.acquired, b: b.acquired }) + '; the lock file names ' + JSON.stringify(s.holderOnDisk()?.token) + ' (A ' + a.token + ', C ' + c.token + ')');
  assert.equal(c.acquired, false, 'C is refused while A owns the group');
  assert.ok(c.busy && c.busy.holder_pid === a.pid, 'C is told that A holds the group: ' + JSON.stringify(c.busy));
  assert.equal(b.acquired, false, 'B (judging from its stale observation) does not take the group from A');
  assert.equal(s.holderOnDisk()?.token, a.token, 'the lock file names exactly the live owner');
  assert.deepEqual(touchedLive(s, 'b'), [], 'a recoverer never moves or removes a lock other than the stale one it judged');
  await s.stop();
  assert.equal(s.holderOnDisk(), null, 'A released its lock');
});

// --------------------------------------------------------------------------------------------------
// Owner replacement: the stale lock is replaced by a live owner before the second recoverer acts
// --------------------------------------------------------------------------------------------------
test('owner replacement: a live owner that replaced the stale lock keeps it, untouched, when the earlier recoverer acts', TEST, async t => {
  const s = await scenario(t);
  s.writeStale();
  s.spawn('b', { waitMs: 0, watch: true, aliveObserved: 'b.observed', aliveWaitFor: { names: ['a.result.json'], ms: 15_000 } });
  await s.until('B to observe the stale lock', () => s.has('b.observed'));
  s.spawn('a', { waitMs: 20_000, pollMs: 50, hold: true });
  const a = await s.result('a');
  assert.equal(a.acquired, true, JSON.stringify(a));
  const b = await s.result('b');
  assert.equal(b.acquired, false, 'B is refused: the live owner keeps the lock: ' + JSON.stringify(b));
  assert.ok(b.busy && b.busy.holder_pid === a.pid, JSON.stringify(b.busy));
  assert.deepEqual(touchedLive(s, 'b'), [], 'B did not move or remove the live owner\'s lock');
  assert.equal(s.holderOnDisk()?.token, a.token, 'the lock file names the live owner');
  assert.deepEqual(readdirSync(s.dir).filter(name => name.includes('.stale-')), [], 'no moved-aside copy of a lock is left behind');
  await s.stop();
  // After the owner released, the group is free again: nothing is wedged.
  s.spawn('n', { waitMs: 0, hold: true });
  assert.equal((await s.result('n')).acquired, true, 'the group can be acquired after the owner released');
});

// --------------------------------------------------------------------------------------------------
// Concurrent recovery: two recoverers judge the same stale lock
// --------------------------------------------------------------------------------------------------
test('concurrent recovery: two recoverers of the same stale lock produce exactly one owner', TEST, async t => {
  const s = await scenario(t);
  s.writeStale();
  // Both observe the stale lock before either acts (each waits, bounded, for the other's observation).
  s.spawn('r1', { waitMs: 0, hold: true, aliveObserved: 'r1.observed', aliveWaitFor: { names: ['r2.observed'], ms: 10_000 } });
  s.spawn('r2', { waitMs: 0, hold: true, aliveObserved: 'r2.observed', aliveWaitFor: { names: ['r1.observed'], ms: 10_000 } });
  const [r1, r2] = [await s.result('r1'), await s.result('r2')];
  const owners = [['r1', r1], ['r2', r2]].filter(([, r]) => r.acquired);
  assert.equal(owners.length, 1, 'exactly one owner: ' + JSON.stringify({ r1: r1.acquired, r2: r2.acquired }));
  const [name, owner] = owners[0];
  const other = name === 'r1' ? r2 : r1;
  assert.ok(other.busy && other.busy.holder_pid === owner.pid, 'the other recoverer is told who holds the group: ' + JSON.stringify(other.busy));
  assert.equal(s.holderOnDisk()?.token, owner.token, 'the lock file names exactly the one owner');
  await s.stop();
  assert.equal(s.holderOnDisk(), null);
});

// --------------------------------------------------------------------------------------------------
// Interrupted recovery: a recoverer killed in the middle of recovery
// --------------------------------------------------------------------------------------------------
// Kill points 1..7 cover every file operation of one recovery (guard creation, the moves and deletions, the chain cleanup). A point that this
// implementation does not reach (the recoverer finishes first) is reported as a diagnostic.
for (const killAt of [1, 2, 3, 4, 5, 6, 7]) {
  test(`interrupted recovery: a recoverer killed after its file operation number ${killAt} leaves the group acquirable by exactly one process, or closed, never doubly owned or wedged`, TEST, async t => {
    const s = await scenario(t);
    s.writeStale();
    const victim = s.spawn('victim', { waitMs: 0, hold: true, killAt, killMarker: 'victim.reached' });
    await s.until('the recoverer to reach its kill point or to finish', () => s.has('victim.reached') || s.has('victim.result.json'));
    t.diagnostic('kill point ' + killAt + (s.has('victim.reached') ? ' reached' : ' not reached (the recoverer finished without it)'));
    // Killed at the hook (or, when this implementation never reaches it, right after it finished): a hard kill, nothing is cleaned up.
    victim.killed = true;
    victim.child.kill('SIGKILL');
    await victim.exited;
    assert.equal(realAlive(victim.child.pid), false);
    // A fresh process now tries once; ownership must be exactly one, or the group must fail closed.
    s.spawn('n1', { waitMs: 0, hold: true });
    let first = await s.result('n1');
    let owner = 'n1';
    if (!first.acquired) {
      assert.ok(first.busy, 'a refusal says who holds the group (fail closed): ' + JSON.stringify(first));
      // Failing closed is allowed; being wedged forever is not: within a bounded wait the group becomes acquirable.
      s.spawn('n2', { waitMs: 20_000, pollMs: 100, hold: true });
      first = await s.result('n2', 40_000);
      owner = 'n2';
      assert.equal(first.acquired, true, 'the group stays wedged after the recoverer was killed: ' + JSON.stringify(first));
    }
    // While the new owner is alive nobody else can take the group, and the lock file names it.
    s.spawn('m', { waitMs: 0, hold: true });
    const m = await s.result('m');
    assert.equal(m.acquired, false, 'a second process is refused while ' + owner + ' owns the group');
    assert.ok(m.busy && m.busy.holder_pid === first.pid, JSON.stringify(m.busy));
    assert.equal(s.holderOnDisk()?.token, first.token, 'the lock file names exactly the one live owner');
    assert.deepEqual(readdirSync(s.dir), [GROUP + '.lock'], 'what the killed recoverer left behind is swept once a lock is held');
    await s.stop();
    assert.equal(s.holderOnDisk(), null, 'the owner released its lock');
  });
}

// --------------------------------------------------------------------------------------------------
// N2: a lock that cannot be checked is never judged
// --------------------------------------------------------------------------------------------------
test('N2: a lock whose file identity cannot be read is never judged invalid and removed, so a creator that completed keeps its lock', TEST, async t => {
  const s = await scenario(t);
  // X creates its lock file and is stalled before it writes into it: the file exists and is empty (not yet a lock).
  s.spawn('x', { waitMs: 0, hold: true, writeHold: { announce: 'x.created', waitFor: { names: ['x.go'], ms: 30_000 } } });
  await s.until('X to create its (still empty) lock file', () => s.has('x.created'));
  assert.equal(readFileSync(s.file, 'utf8'), '', 'X is stalled between creating and writing its lock');
  // R reads that empty lock fine, but checking the file (stat) keeps failing with a transient EPERM; its injected clock moves 6 s forward (the invalid-lock timer is 5 s) at the
  // second failure, as if the failures had lasted that long. A recoverer that treats the failed check as an identity ('error') judges the empty lock
  // invalid after 5 s; before it renames the lock aside, X completes (writes and confirms its lock: it is held).
  s.spawn('r', { waitMs: 6_500, pollMs: 50, hold: true, watch: true, statFails: true, jumpAtCall: 2, jumpMs: 6_000,
    renameHold: { announce: 'r.before-rename', waitFor: { names: ['x.result.json'], ms: 20_000 } } });
  await s.until('R to reach its rename or to decide', () => s.has('r.before-rename') || s.has('r.result.json'));
  s.mark('x.go');
  const x = await s.result('x');
  const r = await s.result('r');
  const owners = [['x', x], ['r', r]].filter(([, result]) => result.acquired);
  assert.deepEqual(owners.map(([name]) => name), ['x'],
    'at most one live owner: X and R are both alive; acquired: ' + JSON.stringify({ x: x.acquired, r: r.acquired }) + '; the lock file names ' + JSON.stringify(s.holderOnDisk()?.token) + ' (X ' + x.token + ', R ' + r.token + ')');
  assert.deepEqual(touchedLive(s, 'r'), [], 'a lock created by a live process is never renamed or removed by the recoverer (an unreadable file identity is never proof)');
  assert.equal(r.acquired, false, 'R is refused while X holds the lock: ' + JSON.stringify(r));
  assert.equal(s.holderOnDisk()?.token, x.token, 'the lock file names exactly the live owner');
  await s.stop();
  assert.equal(s.holderOnDisk(), null);
});

// --------------------------------------------------------------------------------------------------
// What must stay true (direct calls, no races)
// --------------------------------------------------------------------------------------------------
const direct = (s, extra = {}) => ({ dir: s.dir, group: s.group, pid: process.pid, commandId: 'direct', platform: PLATFORM, hostHash: HOST, alive: realAlive, waitMs: 0, ...extra });

test('a stale lock of a dead owner is recovered, and only the owner can release it', TEST, async t => {
  const s = await scenario(t);
  s.writeStale();
  const mine = await acquireResource(direct(s));
  assert.equal(typeof mine.token, 'string', JSON.stringify(mine));
  assert.equal(s.holderOnDisk()?.token, mine.token);
  releaseResource({ dir: s.dir, group: s.group, token: DEAD_TOKEN });
  assert.equal(s.holderOnDisk()?.token, mine.token, 'a release with another token leaves the lock alone');
  releaseResource({ dir: s.dir, group: s.group, token: mine.token });
  assert.equal(s.holderOnDisk(), null);
});

test('orphan-command protection: a holder whose runner is dead but whose command is still alive is not broken', TEST, async t => {
  const s = await scenario(t);
  const orphan = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
  const orphanExited = new Promise(done => orphan.once('exit', done));
  t.after(async () => { orphan.kill('SIGKILL'); await orphanExited; });
  s.writeStale({ child_pid: orphan.pid, child_started_ms: Date.now() });
  const before = readFileSync(s.file, 'utf8');
  const refused = await acquireResource(direct(s));
  assert.ok(refused.busy, 'the lock is held by the still-running command: ' + JSON.stringify(refused));
  assert.equal(refused.busy.holder_pid, s.dead);
  assert.equal(readFileSync(s.file, 'utf8'), before, 'the lock is untouched');
  orphan.kill('SIGKILL');
  await orphanExited;
  assert.equal(typeof (await acquireResource(direct(s))).token, 'string', 'once the command has stopped too, the lock is recoverable');
});

test('a holder from another host or platform counts as live, is reported unverifiable and is never broken', TEST, async t => {
  for (const foreign of [{ host_hash: 'another-host' }, { platform: 'another-platform' }]) {
    const s = await scenario(t);
    s.writeStale(foreign);
    const before = readFileSync(s.file, 'utf8');
    const refused = await acquireResource(direct(s));
    assert.ok(refused.busy, JSON.stringify(foreign));
    assert.equal(refused.busy.holder_unverifiable, true, JSON.stringify(refused));
    assert.equal(readFileSync(s.file, 'utf8'), before, 'the foreign lock is untouched: ' + JSON.stringify(foreign));
  }
});

test('lock directories of different worktrees are independent', TEST, async t => {
  const one = await scenario(t), two = await scenario(t);
  one.writeStale();
  const first = await acquireResource(direct(one, { waitMs: 0 }));
  const second = await acquireResource(direct(two, { waitMs: 0 }));
  assert.equal(typeof first.token, 'string');
  assert.equal(typeof second.token, 'string', 'the same group in another lock directory is free');
  assert.notEqual(first.token, second.token);
  releaseResource({ dir: one.dir, group: one.group, token: first.token });
  assert.equal(two.holderOnDisk()?.token, second.token, 'releasing one directory\'s lock does not touch the other');
});
