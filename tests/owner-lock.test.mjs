// tools/workflow/owner-lock.mjs (task 2026-12-16-sync-resilience, plan revisions 002 and 003): the verdict table of section 3.2 with
// injected process knowledge and call counts (AC4, AC25, AC28), the deferral and cache of the expensive process-table lookup,
// invalid and old-runtime locks (AC5), simultaneous contenders and killed recoverers as real processes (AC6, AC7), publication
// leftovers (AC30), the manual removal and read-only inspection, and the self-contained module (AC27). Isolated temporary folders
// only. Process knowledge is injected through `deps`; the lock files are real files.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, utimesSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { tempDir } from './config-fixtures.mjs';
import { realDeps, hostHashOf } from './owner-lock-child.mjs';
import { lockProcessSpace, sameProcessSpace } from '../tools/workflow/task-record.mjs';
import * as ownerLock from '../tools/workflow/owner-lock.mjs';

const { acquireOwnerLock, inspectOwnerLock, removeJudgedLock } = ownerLock;
const HERE = dirname(fileURLToPath(import.meta.url));
const MODULE = resolve(HERE, '../tools/workflow/owner-lock.mjs');
const CHILD = join(HERE, 'owner-lock-child.mjs');
const KIND = 'kordrun-audit-sync-lock';
const LABEL = 'sync/task-1/sync.lock';
const HOST = 'host-a', HASH = hostHashOf(HOST);
const START = 5_000_000_000_000;       // the planted owner's start (ms)
const NS = 'pid:[4026531836]';

/** Injected process knowledge with call counters and a fake clock that only `pause` advances. */
function makeDeps(over = {}) {
  const calls = { alive: [], processStart: [], pause: [], events: [] };
  const clock = { now: Date.now() };
  const { alive = false, processStart = null, onPause = null, linux = false, ...rest } = over;
  const platformDeps = linux ? { platform: 'linux', bootId: 'boot-1', pidNamespace: NS, self: { pid: 1000, startMs: START + 777000, startTicks: 99999 } } : {};
  const deps = {
    platform: 'win32', hostname: HOST, hostHash: HASH, bootId: null, pidNamespace: null,
    self: { pid: 1000, startMs: START + 777000, startTicks: null },
    alive: pid => { calls.alive.push(pid); calls.events.push('alive'); return typeof alive === 'function' ? alive(pid) : alive; },
    processStart: pid => { calls.processStart.push(pid); calls.events.push('processStart'); return typeof processStart === 'function' ? processStart(pid) : processStart; },
    now: () => clock.now, monotonic: () => clock.now,
    pause: ms => { calls.pause.push(ms); calls.events.push('pause'); clock.now += ms; if (onPause) onPause(calls.pause.length); },
    testExit: () => {}, testSignal: () => {}, ...platformDeps, ...rest,
  };
  return { deps, calls, clock };
}

/** A lock record, schema 2 by default, as a new runtime writes it. */
function record(over = {}) {
  const machine = { platform: 'win32', host_hash: HASH, boot_id: null, pid_namespace: null, ...(over.machine ?? {}) };
  const { machine: _ignored, ...rest } = over;
  return { kind: KIND, schema_version: 2, pid: 4321, token: randomUUID(), created_at: new Date(START).toISOString(), owner_start_ms: START, owner_start_ticks: null,
    machine, process_space: { platform: machine.platform, host: HOST, booted_at: 1 }, ...rest };
}
/** A schema-1 record as the released runtime wrote it. */
const schema1 = (processSpace, over = {}) => ({ kind: KIND, schema_version: 1, pid: 4321, process_space: processSpace, token: randomUUID(), created_at: new Date(START).toISOString(), ...over });

function plant(t, content, { ageMs = 0, name = 'sync.lock' } = {}) {
  ownerLock.resetOwnerLockCache?.();
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const file = join(dir, name);
  const bytes = typeof content === 'string' ? content : JSON.stringify(content) + '\n';
  writeFileSync(file, bytes);
  if (ageMs > 0) { const old = new Date(Date.now() - ageMs); utimesSync(file, old, old); }
  return { dir, file, bytes, token: typeof content === 'string' ? null : content.token };
}
const tokenOnDisk = file => JSON.parse(readFileSync(file, 'utf8')).token;
function acquire(t, content, depsOver, options = {}) {
  const planted = plant(t, content, { ageMs: options.ageMs ?? 0 });
  const d = makeDeps(depsOver);
  const result = acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: options.waitMs ?? 0, expensive: options.expensive, deps: d.deps });
  return { ...planted, ...d, result };
}
function expectDead(run, why) {
  assert.equal(run.result.held, true, why + ': the dead owner\'s lock is recovered, got ' + JSON.stringify(run.result.report));
  assert.notEqual(tokenOnDisk(run.file), run.token, why + ': the lock is a new one');
  assert.equal(tokenOnDisk(run.file), run.result.token);
}
function expectBusy(run, verdict, reason, why) {
  assert.equal(run.result.held, false, why + ': the lock is not taken');
  assert.equal(run.result.report.verdict, verdict, why + ': ' + JSON.stringify(run.result.report));
  if (reason) assert.equal(run.result.report.reason, reason, why);
  assert.equal(readFileSync(run.file, 'utf8'), run.bytes, why + ': the lock bytes are unchanged');
}

test('the module exposes the settled interface', () => {
  for (const name of ['acquireOwnerLock', 'inspectOwnerLock', 'removeJudgedLock']) assert.equal(typeof ownerLock[name], 'function', name);
});

// ---------------------------------------------------------------------------------------------------------------------
// AC4: the verdict table, row by row, with call counts

test('AC4 row 2: another platform, another host, a missing or null host identity: unverifiable another-machine-or-os, no process question asked', t => {
  const cases = [
    ['another platform', record({ machine: { platform: 'linux' } })],
    ['another host (host_hash)', record({ machine: { host_hash: 'ffffffffffffffff' } })],
    ['a null host_hash', record({ machine: { host_hash: null } })],
    ['a missing machine', (() => { const r = record(); delete r.machine; return r; })()],
    ['schema 1, another host', schema1({ platform: 'win32', host: 'host-b', booted_at: 1 })],
    ['schema 1, another platform', schema1({ platform: 'linux', host: HOST, boot_id: 'x', pid_namespace: NS })],
    ['schema 1, a string process_space', schema1('boot:another-boot-id')],
    ['schema 1, an unknown process_space', schema1({ unexpected: true })],
  ];
  for (const [label, content] of cases) {
    const run = acquire(t, content, { alive: false }, { ageMs: 120000 });
    expectBusy(run, 'unverifiable', 'another-machine-or-os', label);
    assert.deepEqual([run.calls.alive.length, run.calls.processStart.length, run.calls.pause.length], [0, 0, 0], label + ': no alive, no processStart, no wait');
    assert.equal(run.result.report.holder_pid, 4321, label);
    assert.equal(run.result.report.token, run.token, label);
  }
});

test('AC4 rows 3 and 4 and the rule order (C-1): a different linux boot is dead whatever the namespace; the namespace is checked before ESRCH; the machine before both', t => {
  const mine = { platform: 'linux', boot_id: 'boot-1', pid_namespace: NS };
  const dead = acquire(t, record({ machine: { platform: 'linux', boot_id: 'boot-0', pid_namespace: 'pid:[4026539999]' } }), { linux: true, alive: true });
  assert.equal(dead.result.held, true, 'a different boot_id proves a kernel restart, in any namespace');
  assert.deepEqual([dead.calls.alive.length, dead.calls.processStart.length], [0, 0]);
  const namespace = acquire(t, record({ machine: { ...mine, pid_namespace: 'pid:[4026539999]' } }), { linux: true, alive: false });
  expectBusy(namespace, 'unverifiable', 'other-pid-namespace', 'same boot, another namespace (alive would say ESRCH)');
  assert.equal(namespace.calls.alive.length, 0, 'the namespace is judged before ESRCH');
  const noNamespace = acquire(t, record({ machine: { ...mine, pid_namespace: null } }), { linux: true, alive: false });
  expectBusy(noNamespace, 'unverifiable', 'other-pid-namespace', 'a missing namespace');
  const machine = acquire(t, record({ machine: { ...mine, host_hash: 'ffffffffffffffff', boot_id: 'boot-0' } }), { linux: true, alive: false });
  expectBusy(machine, 'unverifiable', 'another-machine-or-os', 'another host beats a different boot');
  const nullBoot = acquire(t, record({ machine: { ...mine, boot_id: null } }), { linux: true, alive: true, processStart: 'unknown' });
  assert.equal(nullBoot.result.held, false, 'a null boot_id never matches and never proves death');
});

test('AC4 row 5: ESRCH is dead (also across boots on win32), asked once, with no process-table lookup; a live PID is not recovered', t => {
  const run = acquire(t, record(), { alive: false });
  expectDead(run, 'no such process');
  assert.deepEqual(run.calls.alive, [4321]);
  assert.equal(run.calls.processStart.length, 0);
  const older = acquire(t, record({ owner_start_ms: START - 400_000_000, created_at: new Date(START - 400_000_000).toISOString() }), { alive: false });
  expectDead(older, 'a lock from an earlier boot, owner gone');
  const live = acquire(t, record(), { alive: true, processStart: { ms: START } });
  assert.equal(live.result.held, false);
});

test('AC4 row 6: the caller\'s own PID: schema 2 compares the exact start, schema 1 the creation time (one-sided)', t => {
  const own = { pid: 1000, startMs: START + 777000, startTicks: null };
  const same = acquire(t, record({ pid: 1000, owner_start_ms: own.startMs }), { alive: true, self: own });
  expectBusy(same, 'live', null, 'own PID, same start (C-5)');
  const different = acquire(t, record({ pid: 1000, owner_start_ms: own.startMs - 1 }), { alive: true, self: own });
  expectDead(different, 'own PID, another start (a crashed process had this PID)');
  assert.equal(different.calls.processStart.length, 0, 'cheap row: no lookup');
  const old = acquire(t, schema1({ platform: 'win32', host: HOST, booted_at: 1 }, { pid: 1000, created_at: new Date(own.startMs - 1001).toISOString() }), { alive: true, self: own });
  expectDead(old, 'schema 1: our start is more than 1 s after created_at');
  const young = acquire(t, schema1({ platform: 'win32', host: HOST, booted_at: 1 }, { pid: 1000, created_at: new Date(own.startMs - 1000).toISOString() }), { alive: true, self: own });
  expectBusy(young, 'unverifiable', 'pid-alive-unproven', 'schema 1: exactly 1 s is not enough');
  assert.equal(young.calls.processStart.length, 0);
});

test('AC4 row 7: linux, a live PID: schema 2 compares the start ticks (cheap), schema 1 stays unverifiable', t => {
  const machine = { platform: 'linux', boot_id: 'boot-1', pid_namespace: NS };
  const live = acquire(t, record({ machine, owner_start_ticks: 555 }), { linux: true, alive: true, processStart: { ticks: 555 } });
  assert.equal(live.result.held, false, 'equal ticks: the owner');
  const reused = acquire(t, record({ machine, owner_start_ticks: 555 }), { linux: true, alive: true, processStart: { ticks: 556 } });
  expectDead(reused, 'different ticks: the PID was reused');
  const unreadable = acquire(t, record({ machine, owner_start_ticks: 555 }), { linux: true, alive: true, processStart: 'unknown' });
  assert.equal(unreadable.result.held, false, 'an unreadable /proc entry never recovers');
  const old = acquire(t, schema1({ platform: 'linux', host: HOST, boot_id: 'boot-1', pid_namespace: NS }), { linux: true, alive: true });
  expectBusy(old, 'unverifiable', 'pid-alive-unproven', 'schema 1 on linux');
});

test('AC4 row 8: the start-time rule is one-sided: schema 2 dead only when the process was created more than 5 s after the owner\'s start', t => {
  const at = ms => acquire(t, record(), { alive: true, processStart: { ms } });
  expectDead(at(START + 5001), 'created 5001 ms after');
  const edge = at(START + 5000);
  assert.equal(edge.result.held, false, '5000 ms after is still the owner');
  assert.equal(edge.result.report.verdict, 'live');
  const d = edge.result.report.diagnostic;
  assert.deepEqual([d.stage, d.verdict, d.reason, d.code], ['owner-check', 'live', 'owner-alive', null]);
  assert.equal(d.recovery_attempted, false);
  assert.deepEqual(edge.calls.processStart, [4321]);
  const before = at(START - 600000);
  assert.equal(before.result.held, false, 'a process created before the owner started must be the owner');
  assert.equal(before.result.report.verdict, 'live');
  assert.equal(before.calls.processStart.length, 1);
  const schema1At = (ms, created = START) => acquire(t, schema1({ platform: 'win32', host: HOST, booted_at: 1 }, { created_at: new Date(created).toISOString() }), { alive: true, processStart: { ms } });
  expectDead(schema1At(START + 1001), 'schema 1: more than 1 s after created_at');
  expectBusy(schema1At(START + 1000), 'unverifiable', 'pid-alive-unproven', 'schema 1: exactly 1 s');
  expectBusy(schema1At(START - 5000), 'unverifiable', 'pid-alive-unproven', 'schema 1: created before the lock');
});

test('AC4 row 9: an unknown process table is unverifiable process-table-unavailable and removes nothing', t => {
  const run = acquire(t, record(), { alive: true, processStart: 'unknown' });
  expectBusy(run, 'unverifiable', 'process-table-unavailable', 'unknown');
  assert.equal(run.calls.processStart.length, 1);
});

test('AC25: a schema-1 record takes its identity from process_space: the same host with another booted_at is judged by ESRCH, another host is unverifiable, linux compares boot_id and pid_namespace', t => {
  const sameHostOtherBoot = acquire(t, schema1({ platform: 'win32', host: HOST, booted_at: 1 }), { alive: false });
  expectDead(sameHostOtherBoot, 'booted_at is ignored (the production incident): row 5 applies, not row 2');
  const sameHostLive = acquire(t, schema1({ platform: 'win32', host: HOST, booted_at: 1_797_289_271 }), { alive: true, processStart: { ms: START + 99_999 } });
  expectDead(sameHostLive, 'schema 1, live PID created long after created_at (row 8)');
  expectBusy(acquire(t, schema1({ platform: 'win32', host: 'other-host', booted_at: 1 }), { alive: false }), 'unverifiable', 'another-machine-or-os', 'another host');
  const linux = { linux: true };
  const otherBoot = acquire(t, schema1({ platform: 'linux', host: HOST, boot_id: 'boot-0', pid_namespace: 'pid:[4026539999]' }), { ...linux, alive: true });
  assert.equal(otherBoot.result.held, true, 'linux: a different boot_id is dead');
  expectBusy(acquire(t, schema1({ platform: 'linux', host: HOST, boot_id: 'boot-1', pid_namespace: 'pid:[4026539999]' }), { ...linux, alive: false }), 'unverifiable', 'other-pid-namespace', 'linux: another namespace');
  const sameBoot = acquire(t, schema1({ platform: 'linux', host: HOST, boot_id: 'boot-1', pid_namespace: NS }), { ...linux, alive: false });
  expectDead(sameBoot, 'linux, same boot and namespace, ESRCH');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC4, AC28: the expensive lookup is deferred past the poll, bounded to one per token, and never made on the observer path

test('AC4: the process-table lookup runs at once with waitMs 0, after the whole poll with waitMs above 0, and not at all when the lock goes away during the poll', t => {
  const immediate = acquire(t, record(), { alive: true, processStart: { ms: START } }, { waitMs: 0 });
  assert.equal(immediate.calls.processStart.length, 1);
  assert.equal(immediate.calls.pause.length, 0, 'waitMs 0 never polls');
  const polled = acquire(t, record(), { alive: true, processStart: { ms: START } }, { waitMs: 3000 });
  assert.equal(polled.result.held, false);
  assert.equal(polled.calls.processStart.length, 1, 'exactly one lookup');
  assert.ok(polled.calls.pause.length >= 2, 'the lock was polled for release first');
  assert.ok(polled.calls.pause.reduce((sum, ms) => sum + ms, 0) >= 3000, 'for the whole waitMs');
  assert.equal(polled.calls.events.lastIndexOf('pause') < polled.calls.events.indexOf('processStart'), true, 'every pause precedes the lookup');
  const released = plant(t, record());
  const d = makeDeps({ alive: true, processStart: { ms: START }, onPause: () => { try { unlinkSync(released.file); } catch { /* gone */ } } });
  const got = acquireOwnerLock({ file: released.file, label: LABEL, kind: KIND, waitMs: 3000, deps: d.deps });
  assert.equal(got.held, true, 'the owner released during the poll: this caller holds the lock');
  assert.equal(d.calls.processStart.length, 0, 'no lookup was needed');
});

test('AC4: an expensive live or unverifiable verdict is cached by token for the process: the second attempt returns busy at once, with no wait and no lookup', t => {
  for (const processStart of [{ ms: START }, 'unknown']) {
    const planted = plant(t, record());
    const d = makeDeps({ alive: true, processStart });
    const first = acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: 2000, deps: d.deps });
    assert.equal(first.held, false);
    const lookups = d.calls.processStart.length, pauses = d.calls.pause.length;
    assert.equal(lookups, 1);
    const second = acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: 2000, deps: d.deps });
    assert.equal(second.held, false);
    assert.equal(d.calls.processStart.length, lookups, 'the verdict for this token is cached');
    assert.equal(d.calls.pause.length, pauses, 'and there is no second wait');
    assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes);
  }
});

test('memo: a live holder instance that outlasted a whole poll in this process returns busy at once on later calls; a new token is polled normally (linux, cheap rule)', t => {
  const machine = { platform: 'linux', boot_id: 'boot-1', pid_namespace: NS };
  const W = 2000;
  const planted = plant(t, record({ machine, owner_start_ticks: 555 }));
  const d = makeDeps({ linux: true, alive: true, processStart: { ticks: 555 } });
  const attempt = () => acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: W, deps: d.deps });
  const waited = () => d.calls.pause.reduce((sum, ms) => sum + ms, 0);
  const first = attempt();
  assert.equal(first.held, false);
  assert.equal(first.report.verdict, 'live', JSON.stringify(first.report));
  assert.equal(first.report.reason, 'owner-alive');
  assert.ok(waited() >= W && waited() < W + 500, 'the first call polled for about the whole waitMs: ' + waited() + ' ms');
  assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes, 'the live holder\'s lock is untouched');
  const pausesAfterFirst = d.calls.pause.length, clockAfterFirst = d.clock.now;
  const second = attempt();
  assert.equal(second.held, false);
  assert.deepEqual(second.report, first.report, 'the same live report');
  assert.equal(d.calls.pause.length, pausesAfterFirst, 'the second call does not pause');
  assert.equal(d.clock.now, clockAfterFirst, 'and the clock did not move');
  assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes);
  assert.equal(attempt().held, false, 'every later call is the same');
  assert.equal(d.calls.pause.length, pausesAfterFirst);
  // The holder's token changes (the lock was released and taken again): a new instance, polled normally.
  const next = record({ machine, owner_start_ticks: 555 });
  writeFileSync(planted.file, JSON.stringify(next) + '\n');
  const before = waited();
  const third = attempt();
  assert.equal(third.held, false);
  assert.equal(third.report.verdict, 'live');
  assert.equal(third.report.token, next.token, 'the report names the new holder');
  assert.ok(waited() - before >= W && waited() - before < W + 500, 'the new token was polled for about the whole waitMs: ' + (waited() - before) + ' ms');
  const pausesAfterThird = d.calls.pause.length;
  assert.equal(attempt().held, false);
  assert.equal(d.calls.pause.length, pausesAfterThird, 'and then it is remembered too');
  // A call without a poll (waitMs 0) is never affected and never takes a live lock.
  const direct = acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: 0, deps: d.deps });
  assert.equal(direct.held, false);
  assert.equal(direct.report.verdict, 'live');
});

test('memo, row 8 counterpart: an instance that outlasted a whole poll is not polled again, also on the observer path (expensive false): unverified at once, no lookup', t => {
  const planted = plant(t, record());
  const d = makeDeps({ alive: true, processStart: { ms: START } });
  const attempt = () => acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: 1500, expensive: false, deps: d.deps });
  const first = attempt();
  assert.equal(first.held, false);
  assert.equal(first.report.verdict, 'unverified');
  assert.ok(d.calls.pause.reduce((sum, ms) => sum + ms, 0) >= 1500, 'the first call polled for the whole waitMs');
  const pauses = d.calls.pause.length, clock = d.clock.now;
  const second = attempt();
  assert.deepEqual(second.report, first.report);
  assert.equal(d.calls.pause.length, pauses, 'no second poll');
  assert.equal(d.clock.now, clock);
  assert.equal(d.calls.processStart.length, 0, 'no lookup on the observer path');
  assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes);
});

// The memo edge cases (decision 010): each test plants its own lock (new file, new tokens), so no memo of another test applies.
const LINUX_MACHINE = { platform: 'linux', boot_id: 'boot-1', pid_namespace: NS };
const pausedMs = d => d.calls.pause.reduce((sum, ms) => sum + ms, 0);

test('memo edge: a holder whose token changes during one call is not memoized by that call: the report names the new token, and a later call still polls', t => {
  const W = 2000;
  const planted = plant(t, record({ machine: LINUX_MACHINE, owner_start_ticks: 555 }));
  const second = record({ machine: LINUX_MACHINE, owner_start_ticks: 555 });
  // The lock is rewritten with a new token after 20 pauses of 50 ms (1000 ms into the first call, half of waitMs).
  const d = makeDeps({ linux: true, alive: true, processStart: { ticks: 555 }, onPause: count => { if (count === 20) writeFileSync(planted.file, JSON.stringify(second) + '\n'); } });
  const attempt = () => acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: W, deps: d.deps });
  const first = attempt();
  assert.equal(first.held, false);
  assert.equal(first.report.verdict, 'live', JSON.stringify(first.report));
  assert.equal(first.report.token, second.token, 'the report names the holder seen last');
  assert.ok(pausedMs(d) >= W && pausedMs(d) < W + 500, 'the first call polled for the whole waitMs: ' + pausedMs(d) + ' ms');
  // Neither instance was seen for a whole waitMs in that call (the new one for only half of it): nothing is remembered.
  const before = pausedMs(d);
  const later = attempt();
  assert.equal(later.held, false);
  assert.equal(later.report.token, second.token);
  assert.ok(pausedMs(d) - before >= W && pausedMs(d) - before < W + 500, 'a later call polls again for the whole waitMs: ' + (pausedMs(d) - before) + ' ms');
  // That later call saw the new instance for the whole wait: now it is remembered.
  const remembered = pausedMs(d);
  assert.equal(attempt().held, false);
  assert.equal(pausedMs(d), remembered, 'after a whole wait on one instance, later calls return at once');
  // The first instance was never remembered: when it is the holder again it is polled.
  writeFileSync(planted.file, planted.bytes);
  const beforeFirst = pausedMs(d);
  const again = attempt();
  assert.equal(again.report.token, planted.token);
  assert.ok(pausedMs(d) - beforeFirst >= W, 'the instance that was replaced mid-call was not remembered: ' + (pausedMs(d) - beforeFirst) + ' ms');
});

test('memo edge: a waitMs 0 call never records a memo: a live holder first met only by waitMs 0 calls is still polled for the whole waitMs by the next call that waits', t => {
  const W = 2000;
  const planted = plant(t, record({ machine: LINUX_MACHINE, owner_start_ticks: 555 }));
  const d = makeDeps({ linux: true, alive: true, processStart: { ticks: 555 } });
  const attempt = waitMs => acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs, deps: d.deps });
  for (let call = 0; call < 3; call++) {
    const quick = attempt(0);
    assert.equal(quick.held, false);
    assert.equal(quick.report.verdict, 'live');
  }
  assert.equal(d.calls.pause.length, 0, 'waitMs 0 never pauses');
  const waited = attempt(W);
  assert.equal(waited.held, false);
  assert.equal(waited.report.verdict, 'live');
  assert.ok(pausedMs(d) >= W && pausedMs(d) < W + 500, 'the first call that waits polls for the whole waitMs: ' + pausedMs(d) + ' ms');
  const pauses = d.calls.pause.length;
  assert.equal(attempt(W).held, false);
  assert.equal(d.calls.pause.length, pauses, 'and only now is the instance remembered');
  assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes);
});

test('memo edge: a memoized holder whose owner has ended is recovered by the next call (the memo never blocks a lock of a dead owner)', t => {
  const W = 1500;
  const planted = plant(t, record({ machine: LINUX_MACHINE, owner_start_ticks: 555 }));
  let ownerAlive = true;
  const d = makeDeps({ linux: true, alive: pid => (pid === 4321 ? ownerAlive : true), processStart: { ticks: 555 } });
  const attempt = () => acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: W, deps: d.deps });
  const first = attempt();
  assert.equal(first.held, false);
  assert.ok(pausedMs(d) >= W, 'the instance outlasted a whole wait');
  const pauses = d.calls.pause.length;
  assert.equal(attempt().held, false, 'remembered: busy at once');
  assert.equal(d.calls.pause.length, pauses);
  assert.equal(readFileSync(planted.file, 'utf8'), planted.bytes, 'the live holder\'s lock is untouched');
  ownerAlive = false; // the owner ends
  const taken = attempt();
  assert.equal(taken.held, true, 'the lock of the ended owner is recovered: ' + JSON.stringify(taken.report));
  assert.notEqual(tokenOnDisk(planted.file), planted.token, 'the old holder\'s lock is gone');
  assert.equal(tokenOnDisk(planted.file), taken.token);
  taken.release();
  assert.ok(!existsSync(planted.file));
});

test('AC28 / m1: with expensive false the lookup is never made: after the poll the answer is unverified and the lock is untouched', t => {
  const run = acquire(t, record(), { alive: true, processStart: { ms: START + 99_999 } }, { waitMs: 500, expensive: false });
  assert.equal(run.calls.processStart.length, 0, 'no lookup on the observer path');
  expectBusy(run, 'unverified', null, 'a lock that would need the lookup');
  const d = run.result.report.diagnostic;
  assert.deepEqual([d.stage, d.verdict, d.reason], ['owner-check', 'unverified', 'lookup-deferred']);
  assert.equal(d.waited_ms, 500);
  assert.ok(run.calls.pause.length >= 1, 'the poll for release still happens');
  const cheap = acquire(t, record({ machine: { host_hash: 'ffffffffffffffff' } }), { alive: true }, { waitMs: 500, expensive: false });
  expectBusy(cheap, 'unverifiable', 'another-machine-or-os', 'a cheap verdict is still given');
  const dead = acquire(t, record(), { alive: false }, { waitMs: 500, expensive: false });
  expectDead(dead, 'a cheap dead verdict is still recovered on the observer path');
});

test('AC4: a cheap unverifiable verdict is reported at once even when waitMs is large', t => {
  const run = acquire(t, record({ machine: { platform: 'linux' } }), { alive: true }, { waitMs: 5000 });
  expectBusy(run, 'unverifiable', 'another-machine-or-os', 'cheap');
  assert.equal(run.calls.pause.length, 0, 'waiting cannot change a cheap verdict');
});

// ---------------------------------------------------------------------------------------------------------------------
// AC5, AC17-adjacent: invalid and old-runtime locks, reports

test('AC5: an empty, partial or ownerless lock is invalid: invalid-young for 5 s, then recovered; a valid record is never recovered by age', t => {
  const whole = JSON.stringify(record());
  const invalid = [['empty', ''], ['truncated JSON', whole.slice(0, 40)], ['no token', JSON.stringify({ ...record(), token: undefined }) + '\n'], ['pid not an integer', JSON.stringify({ ...record(), pid: '12' }) + '\n'],
    ['another kind', JSON.stringify({ ...record(), kind: 'something-else' }) + '\n'], ['not an object', '[]\n']];
  for (const [label, text] of invalid) {
    const young = acquire(t, text, { alive: true }, { ageMs: 0 });
    assert.equal(young.result.held, false, label + ': a young invalid lock may be mid-creation by an older runtime');
    assert.equal(young.result.report.verdict, 'invalid-young', label);
    assert.equal(young.result.report.diagnostic.verdict, 'invalid-young', label);
    assert.equal(readFileSync(young.file, 'utf8'), text);
    const old = acquire(t, text, { alive: true }, { ageMs: 60000 });
    assert.equal(old.result.held, true, label + ': an old invalid lock names no owner and is recovered');
    assert.equal(old.calls.alive.length + old.calls.processStart.length, 0, label + ': no process is asked about it');
  }
  for (const [label, content] of [['a malformed process_space', schema1('garbage', { created_at: new Date(Date.now() - DAY_MS).toISOString() })], ['a malformed machine', { ...record(), machine: 'x' }]]) {
    const run = acquire(t, content, { alive: false }, { ageMs: DAY_MS });
    assert.equal(run.result.held, false, label + ' still names an owner: never recovered by age');
    assert.equal(run.result.report.verdict, 'unverifiable', label);
  }
});
const DAY_MS = 24 * 3600 * 1000;

test('the report names the lock by label only and carries holder, token, age and guidance; the holder\'s bytes are never changed', t => {
  const run = acquire(t, record({ created_at: new Date(Date.now() - 90_000).toISOString() }), { alive: false }, {});
  assert.equal(run.result.held, true);
  const foreign = acquire(t, record({ machine: { platform: 'linux' } }), {}, { ageMs: 90_000 });
  const report = foreign.result.report;
  assert.equal(report.label, LABEL);
  assert.equal(report.holder_pid, 4321);
  assert.equal(report.token, foreign.token);
  assert.equal(report.schema_version, 2);
  assert.ok(Number.isInteger(report.age_seconds) && report.age_seconds >= 0);
  assert.equal(typeof report.guidance, 'string');
  assert.ok(report.guidance.includes(LABEL), 'the guidance names the label');
  assert.ok(!JSON.stringify(report).includes(foreign.dir), 'no absolute path appears in the report');
});

test('inspectOwnerLock never recovers: null without a lock, a cheap report otherwise, unverified when the lookup would be needed, the file untouched', t => {
  const d = makeDeps({ alive: true, processStart: { ms: START } });
  const empty = tempDir(t, 'kordrun-owner-lock-');
  assert.equal(inspectOwnerLock({ file: join(empty, 'sync.lock'), label: LABEL, kind: KIND, deps: d.deps }), null);
  const dead = plant(t, record());
  const deadDeps = makeDeps({ alive: false });
  inspectOwnerLock({ file: dead.file, label: LABEL, kind: KIND, deps: deadDeps.deps });
  assert.equal(readFileSync(dead.file, 'utf8'), dead.bytes, 'a dead owner\'s lock is not recovered by an inspection');
  const foreign = plant(t, record({ machine: { platform: 'linux' } }));
  const report = inspectOwnerLock({ file: foreign.file, label: LABEL, kind: KIND, deps: d.deps });
  assert.equal(report.verdict, 'unverifiable');
  assert.equal(report.reason, 'another-machine-or-os');
  const live = plant(t, record());
  const liveReport = inspectOwnerLock({ file: live.file, label: LABEL, kind: KIND, deps: d.deps });
  assert.equal(liveReport.verdict, 'unverified', 'win32 live PID would need the lookup, which an inspection never makes');
  assert.equal(d.calls.processStart.length, 0);
  assert.equal(readFileSync(live.file, 'utf8'), live.bytes);
});

test('removeJudgedLock removes only the named instance, and never a live one', t => {
  const foreign = plant(t, record({ machine: { platform: 'linux' } }));
  const d = makeDeps({ alive: true, processStart: { ms: START } });
  const wrong = removeJudgedLock({ file: foreign.file, label: LABEL, kind: KIND, token: randomUUID(), deps: d.deps });
  assert.equal(wrong.removed, false);
  assert.equal(readFileSync(foreign.file, 'utf8'), foreign.bytes);
  const right = removeJudgedLock({ file: foreign.file, label: LABEL, kind: KIND, token: foreign.token, deps: d.deps });
  assert.equal(right.removed, true);
  assert.ok(!existsSync(foreign.file));
  const live = plant(t, record());
  const refused = removeJudgedLock({ file: live.file, label: LABEL, kind: KIND, token: live.token, deps: d.deps });
  assert.equal(refused.removed, false, 'a live owner is never unlocked by hand');
  assert.equal(refused.report.verdict, 'live');
  assert.equal(refused.report.diagnostic.verdict, 'live');
  assert.equal(readFileSync(live.file, 'utf8'), live.bytes);
});

// ---------------------------------------------------------------------------------------------------------------------
// Guard identity (review major 1): a guard of our own PID is only ended when it is provably this very process

const guardPath = (file, token, k = 1) => file + '.break-' + createHash('sha256').update('t-' + token).digest('hex').slice(0, 16) + '-' + k;
/** A dead lock (its PID does not exist) and, in the chain of that instance, a guard with this process's PID (1000) and `guard` fields changed. */
function guardRun(t, guardOver, depsOver = {}) {
  const planted = plant(t, record());
  const guardFile = guardPath(planted.file, planted.token);
  const guardBytes = JSON.stringify({ ...record({ pid: 1000, owner_start_ms: START + 777000 }), kind: ownerLock.GUARD_KIND, ...guardOver }) + '\n';
  writeFileSync(guardFile, guardBytes);
  const d = makeDeps({ alive: pid => pid === 1000, ...depsOver });
  const result = acquireOwnerLock({ file: planted.file, label: LABEL, kind: KIND, waitMs: 0, deps: d.deps });
  return { ...planted, ...d, result, guardFile, guardBytes };
}

test('review major 1: a guard with this process\'s PID but another host or platform is not ended: the next acquisition is recovering/guard-unverifiable and removes nothing', t => {
  for (const [what, machine] of [['another host identity', { host_hash: hostHashOf('another-host') }], ['another platform', { platform: 'linux' }]]) {
    const run = guardRun(t, { machine: { platform: 'win32', host_hash: HASH, boot_id: null, pid_namespace: null, ...machine } });
    expectBusy(run, 'recovering', 'guard-unverifiable', 'a guard of our PID with ' + what);
    const d = run.result.report.diagnostic;
    assert.deepEqual([d.stage, d.verdict, d.blocked, d.recovery_attempted], ['recovery-guard', 'dead', true, true]);
    assert.equal(readFileSync(run.guardFile, 'utf8'), run.guardBytes, what + ': the foreign guard is left in place');
  }
});

test('review major 1: a guard with this process\'s PID but another start is a reused PID and has ended; the dead lock is recovered', t => {
  const run = guardRun(t, { owner_start_ms: START + 5 });
  expectDead(run, 'a guard of a reused PID');
  run.result.release();
});

test('review major 1: a guard with this process\'s PID and exactly this start is a leftover of this process and has ended; the dead lock is recovered', t => {
  const run = guardRun(t, {});
  expectDead(run, 'a leftover guard of this process');
  run.result.release();
});

test('review major 1: a guard of a live other process blocks as recovery-in-progress; a guard of a dead one has ended', t => {
  const live = guardRun(t, { pid: 2222, owner_start_ms: START }, { alive: pid => pid !== 4321, processStart: { ms: START } });
  expectBusy(live, 'recovering', 'recovery-in-progress', 'a guard of a live other process');
  const dead = guardRun(t, { pid: 2222, owner_start_ms: START });
  expectDead(dead, 'a guard of a dead process');
  dead.result.release();
});

// ---------------------------------------------------------------------------------------------------------------------
// The Windows creation-time lookup: pure parsers and the script text (the lookup itself runs only behind deps.processStart)

test('parseUtcInstant accepts only an exact UTC instant (Z, 0 to 7 fraction digits, a real calendar date) and truncates the fraction to milliseconds', () => {
  const { parseUtcInstant } = ownerLock;
  assert.equal(parseUtcInstant('2026-10-25T00:30:00Z'), Date.UTC(2026, 9, 25, 0, 30, 0, 0));
  assert.equal(parseUtcInstant('2026-10-25T00:30:00.1Z'), Date.UTC(2026, 9, 25, 0, 30, 0, 100));
  assert.equal(parseUtcInstant('2026-10-25T00:30:00.1234567Z'), Date.UTC(2026, 9, 25, 0, 30, 0, 123), 'seven digits are truncated, not rounded');
  assert.equal(parseUtcInstant('2026-10-25T00:30:00.9999999Z'), Date.UTC(2026, 9, 25, 0, 30, 0, 999));
  assert.equal(parseUtcInstant('2028-02-29T23:59:59Z'), Date.UTC(2028, 1, 29, 23, 59, 59, 0), 'a leap day exists');
  for (const bad of ['2026-02-31T00:00:00Z', '2027-02-29T00:00:00Z', '2026-13-01T00:00:00Z', '2026-00-10T00:00:00Z', '2026-10-25T24:00:00Z', '2026-10-25T00:60:00Z', '2026-10-25T00:00:60Z',
    '2026-10-25T00:30:00', '2026-10-25T00:30:00+01:00', '2026-10-25T00:30:00.12345678Z', '2026-10-25 00:30:00Z', '2026-10-25T00:30:00.Z', '', 'unknown', ' 2026-10-25T00:30:00Z', '2026-10-25T00:30:00Z ', null, undefined, 5]) {
    assert.equal(parseUtcInstant(bad), null, 'not an exact UTC instant: ' + JSON.stringify(bad));
  }
});

test('parseWindowsProcessStart: none is no such process, start and start-cim give the instant, everything else is unknown (never a guess)', () => {
  const { parseWindowsProcessStart } = ownerLock;
  assert.equal(parseWindowsProcessStart('none'), null);
  assert.equal(parseWindowsProcessStart('none\r\n'), null, 'the trailing newline of the script output is trimmed');
  assert.deepEqual(parseWindowsProcessStart('start 2026-10-25T00:30:00.1234567Z\r\n'), { ms: 1792888200123 });
  assert.deepEqual(parseWindowsProcessStart('start-cim 2026-10-25T00:30:00.1234567Z'), { ms: 1792888200123 });
  assert.deepEqual(parseWindowsProcessStart('start 2026-10-25T00:30:00Z'), { ms: Date.UTC(2026, 9, 25, 0, 30, 0) });
  assert.deepEqual(parseWindowsProcessStart('  start 2026-10-25T00:30:00.5Z  '), { ms: Date.UTC(2026, 9, 25, 0, 30, 0, 500) });
  for (const unknown of ['', '   ', 'unknown', 'start', 'start ', 'start 2026-02-31T00:00:00Z', 'start 2026-10-25T00:30:00+01:00', 'start 2026-10-25T00:30:00', 'start-x 2026-10-25T00:30:00Z', 'starts 2026-10-25T00:30:00Z',
    'start 2026-10-25T00:30:00Z\nstart 2026-10-25T00:31:00Z', 'none\nstart 2026-10-25T00:30:00Z', 'start 2026-10-25T00:30:00Z extra', 'NONE', 'garbage', null, undefined, 42]) {
    assert.equal(parseWindowsProcessStart(unknown), 'unknown', 'unknown for ' + JSON.stringify(unknown));
  }
});

test('windowsStartScript: exact StartTime first, the CIM fallback only on access denied with the earliest ambiguous-hour candidate, otherwise unknown; one positive integer PID', () => {
  const { windowsStartScript } = ownerLock;
  const script = windowsStartScript(4321);
  for (const part of ['GetProcessById(4321)', 'get_StartTime()', 'ToUniversalTime()', "WriteLine('none')", "WriteLine('unknown')", "'start '", "'start-cim '", 'NativeErrorCode -eq 5', 'InnerException',
    'Win32_Process', 'ProcessId=4321', 'CreationDate', 'IsAmbiguousTime', 'GetAmbiguousTimeOffsets', '$x -lt $utc']) {
    assert.ok(script.includes(part), 'the script contains ' + part);
  }
  assert.ok(script.indexOf('get_StartTime()') < script.indexOf('Win32_Process'), 'the exact path comes before the fallback');
  assert.ok(!script.includes('.StartTime'), 'a property getter would swallow the access-denied error');
  assert.ok(!/-u\s+root/.test(script));
  assert.ok(script.includes('4321') && !script.includes('1234'), 'the PID is the only variable part');
  for (const bad of [0, -1, 1.5, Number.NaN, '4321', null, undefined, Number.MAX_SAFE_INTEGER + 2]) {
    assert.throws(() => windowsStartScript(bad), TypeError, 'rejected: ' + String(bad));
  }
});

test('the real Windows lookup through ownerLockDeps: this process has a creation time not after its own start, a dead PID has none (live, Windows only)', { skip: process.platform !== 'win32' }, async t => {
  const deps = ownerLock.ownerLockDeps();
  const mine = deps.processStart(process.pid);
  assert.ok(mine && Number.isFinite(mine.ms), 'a live process has a creation instant: ' + JSON.stringify(mine));
  assert.ok(mine.ms <= Math.round(performance.timeOrigin) + 5000, 'creation is not later than this process\'s own start by the tolerance: ' + mine.ms);
  assert.ok(mine.ms > Date.now() - 365 * DAY_MS, 'and it is a plausible instant');
  const spawnedAt = Date.now() - 2000; // the child's start is not before this (allows for coarse clocks)
  const gone = deps.processStart(await deadPid());
  if (gone !== null) {
    t.diagnostic('the dead child\'s PID was reused by a newer process: ' + JSON.stringify(gone));
    assert.ok(gone && Number.isFinite(gone.ms) && gone.ms > spawnedAt, 'a reused PID has a creation instant later than the dead child\'s spawn: ' + JSON.stringify(gone));
  }
});

// ---------------------------------------------------------------------------------------------------------------------
// AC6, AC7, AC5, AC30: real processes

function runChild(spec) {
  const specFile = join(spec.ctl, spec.name + '.spec.json');
  writeFileSync(specFile, JSON.stringify({ module: MODULE, kind: KIND, label: LABEL, ...spec }));
  return new Promise(resolvePromise => {
    const child = spawn(process.execPath, [CHILD, specFile], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    child.once('error', () => resolvePromise({ code: null, result: null, out: 'child failed' }));
    child.stdout.on('data', chunk => { out += chunk; });
    child.stderr.on('data', chunk => { out += chunk; });
    child.on('close', code => resolvePromise({ code, out, pid: child.pid, result: (() => { try { return JSON.parse(readFileSync(join(spec.ctl, spec.name + '.result.json'), 'utf8')); } catch { return null; } })() }));
  });
}
async function deadPid() {
  const child = spawn(process.execPath, ['-e', '0'], { stdio: 'ignore' });
  const pid = child.pid;
  await new Promise(done => child.on('close', done));
  return pid;
}
const waitFile = async (file, what, ms = 60000) => { const end = Date.now() + ms; while (!existsSync(file)) { if (Date.now() > end) assert.fail('timed out waiting for ' + what); await new Promise(done => setTimeout(done, 20)); } };
/** The real process space of this machine, as a schema-1 record carries it, but a different boot. */
const earlierBoot = () => {
  const space = lockProcessSpace();
  return space.platform === 'linux' ? { ...space, boot_id: '00000000-0000-4000-8000-000000000000' } : { ...space, booted_at: space.booted_at - 400000 };
};

// Only report the verdict fields, never owner tokens or local paths.
const diagnostics = runs => JSON.stringify(runs.map(({ result, code: exit }, index) => {
  const { held = null, verdict = null, reason = null, code = null } = result ?? {};
  return { index, exit, held, verdict, reason, code };
}));

function checkHolds(runs, ctl, file, noLinks = false) {
  const details = diagnostics(runs);
  for (const { code, result } of runs) {
    assert.ok(code === 0 && result, 'missing result or failed child ' + details);
    assert.ok(result.held === true, 'each contender must hold the lock ' + details);
    assert.ok(Array.isArray(result.errors) && !result.errors.length, 'overlap or token mismatch ' + details);
    assert.ok(typeof result.token === 'string' && result.token.length > 0, 'missing token ' + details);
    if (noLinks) assert.ok(result.links > 0 && result.opens > 0, 'fallback not exercised ' + details);
  }
  assert.equal(new Set(runs.map(run => run.result.token)).size, runs.length, 'distinct tokens ' + details);
  assert.ok(!existsSync(join(ctl, 'inside')), 'sentinel left behind ' + details);
  assert.ok(!existsSync(file), 'lock left behind ' + details);
}

for (const sweep of [false, true]) {
  test('issue #29: unpublished guard survives ' + (sweep ? 'leftover sweep' : 'guard chain cleanup'), { timeout: 120000 }, async t => {
    const dir = tempDir(t, 'kordrun-owner-lock-');
    const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
    mkdirSync(ctl);
    writeFileSync(file, JSON.stringify(schema1(earlierBoot(), { pid: await deadPid(), created_at: new Date(Date.now() - DAY_MS).toISOString() })) + '\n');
    const shared = { ctl, file, waitMs: 90000, pollMs: 10, sentinel: true };
    const stopped = name => waitFile(join(ctl, name), name);
    const resume = name => writeFileSync(join(ctl, name + '.resume'), '');
    const children = [runChild({ ...shared, name: 'a', pauseGuard: sweep ? 'both' : 'written' })];
    let runs;
    try {
      // For the sweep case A has judged the stale lock, but its file must
      // appear only after B has already removed the old guard chain.
      await stopped(sweep ? 'a.before' : 'a.written');
      children.push(runChild({ ...shared, name: 'b', pauseReplacement: sweep }));
      if (sweep) {
        await stopped('b.replacement');
        resume('a.before');
        await stopped('a.written');
        resume('b.replacement');
      }
      await children[1];
    } finally {
      for (const point of ['a.before', 'b.replacement', 'a.written']) resume(point);
      runs = await Promise.all(children);
    }
    checkHolds(runs, ctl, file);
    assert.deepEqual(readdirSync(dir), ['ctl']);
  });
}

test('issue #29: sweep abandoned guard publications only with evidence the writer is gone', t => {
  const { dir, file, token } = plant(t, record());
  const guard = guardPath(file, token);
  const put = (pid, content) => {
    const path = guard + '.tmp-' + pid + '-1234abcd';
    writeFileSync(path, content);
    return path;
  };
  const bytes = (pid, over = {}) => JSON.stringify(record({ kind: ownerLock.GUARD_KIND, pid, ...over }));
  const dead = put(111, bytes(111));
  const partial = put(112, 'half');
  const live = put(113, bytes(113));
  const writing = put(114, 'half');
  const foreign = put(115, bytes(115, { machine: { host_hash: 'another-host' } }));
  const mismatch = put(116, bytes(117));
  const unknown = put(118, bytes(118, { machine: { host_hash: null } }));
  const { deps, calls } = makeDeps({ alive: pid => pid === 113 || pid === 114 });
  const got = acquireOwnerLock({ file, label: LABEL, kind: KIND, deps });
  assert.equal(got.held, true);
  got.release();
  assert.ok(!existsSync(dead) && !existsSync(partial));
  assert.ok([live, writing, foreign, mismatch, unknown].every(existsSync));
  assert.equal(readdirSync(dir).length, 5);
  assert.deepEqual(calls.processStart, []);
});

test('issue #29: a stale lock is still recoverable without hard links', { timeout: 120000 }, async t => {
  const { dir, file } = plant(t, schema1(earlierBoot(), { pid: await deadPid() }));
  const ctl = join(dir, 'ctl');
  mkdirSync(ctl);
  const run = await runChild({ name: 'fallback', file, ctl, forcedLinkCode: 'ENOTSUP', sentinel: true });
  checkHolds([run], ctl, file, true);
  assert.deepEqual(readdirSync(dir), ['ctl']);
});

const windows = process.platform === 'win32';
for (const persistent of [false, true]) {
  test('issue #29: ' + (persistent ? 'persistent confirmation guard denial reports the error and permits recovery after exit' : 'double confirmation guard denial'), async t => {
    const dir = tempDir(t, 'kordrun-owner-lock-');
    const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
    mkdirSync(ctl);
    const denial = { confirmation: true, persistent, errors: ['EPERM', 'EPERM'] };
    const run = await runChild({ name: 'unconfirmed', file, ctl, forcedLinkCode: 'EPERM', denial, sentinel: true });
    const details = diagnostics([run]);
    assert.ok(run.code === 0 && run.result, details);
    const { held, verdict, reason, code, links, opens, pauses } = run.result;
    assert.equal(links, 2, details);
    assert.equal(opens, windows ? 3 : 1, details);
    assert.deepEqual(pauses, windows ? [[2, 25]] : [], details);
    if (windows && !persistent) checkHolds([run], ctl, file, true);
    else {
      assert.deepEqual([held, verdict, reason, code], [false, 'error', 'fs-error', 'EPERM'], details);
      const d = run.result.diagnostic;
      assert.equal(d?.stage, 'confirmation-guard', details);
      assert.equal(d.code, code);
      assert.equal(d.open_attempts, opens);
      assert.equal(d.waited_ms, windows ? 25 : 0);
      assert.equal(d.publication, 1);
      assert.equal(d.unconfirmed, true);
      assert.deepEqual(readdirSync(dir), ['ctl', 'sync.lock']);
      const left = JSON.parse(readFileSync(file, 'utf8'));
      assert.ok(left.pid === run.pid && left.token, 'the unconfirmed file still names the child');
      const next = acquireOwnerLock({ file, label: LABEL, kind: KIND, deps: realDeps() });
      assert.ok(next.held && next.token !== left.token && tokenOnDisk(file) === next.token);
      next.release();
    }
    assert.deepEqual(readdirSync(dir), ['ctl']);
  });
}

// Inject only at this lock or its stale token's guard. A fallback confirmation
// guard belongs to a different chain and must not consume the injected error.
for (const [label, { guard, persistent, link = 'EPERM', errors = ['EPERM'], guardWaitMs = 5000 }, opens, failure] of [
  ['transient lock denial', {}, 2],
  ['double lock denial', { errors: ['EPERM', 'EPERM'] }, 3],
  ['persistent lock denial', { persistent: true }, 3, 'EPERM'],
  ['transient stale guard denial', { guard: true }, 2],
  ['double stale guard denial', { guard: true, errors: ['EPERM', 'EPERM'] }, 3],
  ['persistent stale guard denial', { guard: true, persistent: true }, 3, 'EPERM'],
  ['zero guard wait keeps only the immediate retry', { persistent: true, guardWaitMs: 0 }, 2, 'EPERM'],
  ['pause capped by guard wait', { errors: ['EPERM', 'EPERM'], guardWaitMs: 7 }, 3],
  ['other link error', { link: 'ENOTSUP' }, 1, 'EPERM'],
  ['other open error', { errors: ['EACCES'] }, 1, 'EACCES'],
  ['other second error', { errors: ['EPERM', 'EACCES'] }, 2, 'EACCES'],
  ['other third error', { errors: ['EPERM', 'EPERM', 'EBUSY'] }, 3, 'EBUSY'],
]) {
  test('Windows exclusive-create fallback: ' + label, async t => {
    const dir = tempDir(t, 'kordrun-owner-lock-');
    const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
    mkdirSync(ctl);
    const stale = guard && schema1(earlierBoot(), { pid: await deadPid(), created_at: new Date(Date.now() - DAY_MS).toISOString() });
    if (guard) writeFileSync(file, JSON.stringify(stale));
    const denial = { path: guard ? guardPath(file, stale.token) : file, persistent, link, errors };
    const run = await runChild({ name: 'denied', file, ctl, denial, sentinel: true, guardWaitMs, pollMs: 19 });
    const details = diagnostics([run]);
    assert.ok(run.code === 0 && run.result, details);
    assert.equal(run.result.links, 1, details);
    assert.equal(run.result.opens, windows ? opens : 1, details);
    assert.deepEqual(run.result.pauses, windows && opens === 3 ? [[2, Math.min(19, guardWaitMs)]] : [], details);
    if (windows && !failure) checkHolds([run], ctl, file);
    else {
      assert.equal(run.result.held, false, details);
      assert.equal(run.result.verdict, 'error', details);
      assert.equal(run.result.reason, 'fs-error', details);
      assert.equal(run.result.code, windows ? failure : errors[0], details);
      const d = run.result.diagnostic;
      assert.equal(d?.stage, guard ? 'recovery-guard' : 'exclusive-create', details);
      assert.equal(d.verdict, guard ? 'dead' : null);
      assert.equal(d.code, run.result.code);
      assert.equal(d.publication, 1);
      assert.equal(d.open_attempts, run.result.opens);
      assert.equal(d.waited_ms, windows && opens === 3 ? Math.min(19, guardWaitMs) : 0);
      assert.equal(d.recovery_attempted, !!guard);
      assert.equal(d.unconfirmed, false);
      if (guard) assert.ok(readFileSync(file, 'utf8') === JSON.stringify(stale), 'original lock unchanged');
    }
    assert.deepEqual(readdirSync(dir), guard && !run.result.held ? ['ctl', 'sync.lock'] : ['ctl']);
  });
}

test('a hard-link failure has no exclusive opens or owner verdict', async t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
  mkdirSync(ctl);
  const run = await runChild({ name: 'link', file, ctl, denial: { path: file, link: 'EACCES' } });
  assert.equal(run.code, 0, diagnostics([run]));
  const { held, opens, links, diagnostic: d } = run.result;
  assert.deepEqual([held, opens, links], [false, 0, 1]);
  assert.deepEqual([d.stage, d.code, d.verdict, d.open_attempts], ['hard-link', 'EACCES', null, 0]);
  assert.deepEqual(readdirSync(dir), ['ctl']);
});

test('exclusive close failure leaves the fallback publication unconfirmed', async t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
  mkdirSync(ctl);
  const denial = { path: file, link: 'ENOTSUP', close: 'EIO' };
  const run = await runChild({ name: 'close', file, ctl, denial });
  assert.equal(run.code, 0, diagnostics([run]));
  const { held, opens, links, code, diagnostic: d } = run.result;
  assert.deepEqual([held, opens, links, code], [false, 1, 1, 'EIO']);
  assert.deepEqual([d.stage, d.unconfirmed, d.code], ['exclusive-close', true, 'EIO']);
  assert.deepEqual([d.open_attempts, d.publication], [1, 1]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, run.pid);
  assert.deepEqual(readdirSync(dir), ['ctl', 'sync.lock']);
});

test('a blocked confirmation leaves the publication unconfirmed, without an I/O failure', async t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
  mkdirSync(ctl);
  const run = await runChild({ name: 'blocked', file, ctl, guardWaitMs: 7,
    forcedLinkCode: 'ENOTSUP', denial: { blockGuard: true } });
  assert.equal(run.code, 0, diagnostics([run]));
  const { held, code, reason, diagnostic: d } = run.result;
  assert.deepEqual([held, code, reason], [false, null, 'unconfirmed']);
  assert.equal(d.guard_verdict, 'invalid-young');
  assert.deepEqual([d.stage, d.unconfirmed, d.blocked, d.waited_ms], ['confirmation', true, true, 7]);
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).pid, run.pid);
});

for (const [displace, forcedLinkCode] of [['always'], ['once'], ['always', 'EPERM'], ['once', 'EPERM']]) {
  const outcome = displace === 'always' ? 'times out' : 'succeeds before a fresh denial';
  test('stale displacement ' + outcome + (forcedLinkCode ? ' without hard links' : ''), async t => {
    const { dir, file, bytes } = plant(t, schema1(earlierBoot()));
    const ctl = join(dir, 'ctl');
    mkdirSync(ctl);
    const denial = { displace, path: file, link: 'EPERM', errors: ['EACCES'] };
    const run = await runChild({ name: 'busy', file, ctl, denial, forcedLinkCode, pollMs: 7, guardWaitMs: 7 });
    assert.equal(run.code, 0, diagnostics([run]));
    const { held, diagnostic: d, pauses, opens } = run.result;
    assert.equal(held, false);
    assert.deepEqual(pauses, [[0, 7]]);
    if (forcedLinkCode) assert.equal(run.result.links, displace === 'always' ? 1 : 2, 'guard and any fresh publication must use fallback');
    assert.equal(d.recovery_attempted, true);
    assert.equal(d.open_attempts, opens);
    if (displace === 'always') {
      assert.deepEqual([d.stage, d.verdict, d.code, d.publication], ['displacement', 'dead', 'EBUSY', 1]);
      assert.deepEqual([d.displacement_retries, d.displacement_waited_ms], [1, 7]);
      assert.equal(d.waited_ms, 7);
      assert.equal(readFileSync(file, 'utf8'), bytes);
      assert.deepEqual(readdirSync(dir), ['ctl', 'sync.lock']);
    } else {
      assert.deepEqual([d.stage, d.verdict, d.code, d.publication], ['exclusive-create', null, 'EACCES', 2]);
      assert.equal(d.displacement_retries, null);
      assert.equal(d.open_attempts, 1);
      assert.deepEqual(readdirSync(dir), ['ctl']);
    }
  });
}

test('Windows exclusive-create fallback: a live owner publishing during the pause keeps the lock', async t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const ctl = join(dir, 'ctl'), file = join(dir, 'sync.lock');
  mkdirSync(ctl);
  // Exercise the Windows publication race on every host. The child uses the same injected platform.
  const replacement = ownerLock.ownerRecord({ kind: KIND, deps: realDeps({ platform: 'win32' }) });
  const denial = { path: file, link: 'EPERM', errors: ['EPERM', 'EPERM'], replacement };
  const run = await runChild({ name: 'contender', file, ctl, denial });
  const details = diagnostics([run]);
  assert.ok(run.code === 0 && run.result, details);
  const { held, verdict, reason, code, links, opens, pauses } = run.result;
  assert.deepEqual([held, verdict, reason, code], [false, 'live', 'owner-alive', null], details);
  assert.deepEqual([links, opens, pauses], [1, 3, [[2, 25]]], details);
  const d = run.result.diagnostic;
  assert.deepEqual([d.stage, d.verdict, d.reason, d.code], ['owner-check', 'live', 'owner-alive', null]);
  assert.deepEqual([d.open_attempts, d.waited_ms, d.publication, d.recovery_attempted], [3, 25, 1, false]);
  assert.ok(readFileSync(file, 'utf8') === JSON.stringify(replacement), 'live owner unchanged');
  assert.deepEqual(readdirSync(dir), ['ctl', 'sync.lock']);
});

for (const [label, withDeadLock, noLinks = false] of [
  ['fresh contenders', false],
  ['recoverers of one dead lock from an earlier boot', true],
  ['fresh contenders without hard links', false, true],
  ['recoverers without hard links', true, true],
]) {
  test('AC6: ' + label + ' (real processes on a barrier) never produce two owners: tokens match at both ends of every hold and the sentinel is never found', { timeout: 180000 }, async t => {
    const dir = tempDir(t, 'kordrun-owner-lock-');
    const ctl = join(dir, 'ctl');
    mkdirSync(ctl);
    const file = join(dir, 'sync.lock');
    if (withDeadLock) writeFileSync(file, JSON.stringify(schema1(earlierBoot(), { pid: await deadPid(), created_at: new Date(Date.now() - DAY_MS).toISOString() })) + '\n');
    const contenders = 6;
    const forcedLinkCode = noLinks ? (process.platform === 'win32' ? 'EPERM' : 'ENOTSUP') : undefined;
    const running = Array.from({ length: contenders }, (_, index) => runChild({ name: 'c' + index, ctl, file, forcedLinkCode, barrier: 'go', waitMs: 90000, pollMs: 10, sentinel: true, holdMs: 15 }));
    writeFileSync(join(ctl, 'go'), '');
    const done = await Promise.all(running);
    checkHolds(done, ctl, file, noLinks);
  });
}

for (const point of ['guard-taken', 'aside']) {
  test('AC7: a recoverer killed at ' + point + ' does not block the next acquirer, which holds within guardWaitMs and is the only owner', { timeout: 120000 }, async t => {
    const dir = tempDir(t, 'kordrun-owner-lock-');
    const ctl = join(dir, 'ctl');
    mkdirSync(ctl);
    const file = join(dir, 'sync.lock');
    writeFileSync(file, JSON.stringify(schema1(earlierBoot(), { pid: await deadPid(), created_at: new Date(Date.now() - DAY_MS).toISOString() })) + '\n');
    const killed = await runChild({ name: 'victim', ctl, file, crashAt: point + ':sync.lock', waitMs: 0 });
    assert.equal(killed.code, 75, 'the recoverer died at ' + point + ': ' + killed.out.slice(0, 800));
    assert.ok(existsSync(join(ctl, 'victim.crashing')));
    const started = Date.now();
    const got = acquireOwnerLock({ file, label: LABEL, kind: KIND, waitMs: 0, guardWaitMs: 5000, pollMs: 25, deps: realDeps() });
    assert.equal(got.held, true, 'the next acquirer holds: ' + JSON.stringify(got.report));
    assert.ok(Date.now() - started < 8000, 'it took ' + (Date.now() - started) + ' ms');
    assert.equal(tokenOnDisk(file), got.token);
    const second = acquireOwnerLock({ file, label: LABEL, kind: KIND, waitMs: 0, deps: realDeps() });
    assert.equal(second.held, false, 'with the lock held there is exactly one owner');
    assert.equal(tokenOnDisk(file), got.token, 'and a second attempt removed nothing');
    got.release();
    assert.ok(!existsSync(file));
  });
}

test('AC5, AC30: a process killed while publishing leaves no empty lock; its temporary file is swept by the next holder, a live process\'s is kept', { timeout: 120000 }, async t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const ctl = join(dir, 'ctl');
  mkdirSync(ctl);
  const file = join(dir, 'sync.lock');
  const killed = await runChild({ name: 'publisher', ctl, file, crashAt: 'publish:sync.lock', waitMs: 0 });
  assert.equal(killed.code, 75, killed.out.slice(0, 800));
  if (existsSync(file)) assert.ok(statSync(file).size > 0 && JSON.parse(readFileSync(file, 'utf8')).kind === KIND, 'a published lock is complete');
  assert.equal(readdirSync(dir).filter(name => name.startsWith('sync.lock.tmp-' + killed.pid + '-')).length, 1, 'the dead publisher left its fully written temporary file');
  assert.ok(!existsSync(file), 'and no lock');
  const owner = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1e9)'], { stdio: 'ignore' });
  t.after(() => { try { owner.kill('SIGKILL'); } catch { /* gone */ } });
  await new Promise((done, fail) => { owner.once('spawn', done); owner.once('error', fail); });
  const liveTmp = join(dir, 'sync.lock.tmp-' + owner.pid + '-keepme');
  writeFileSync(liveTmp, 'a live publisher is writing this');
  const deadTmp = join(dir, 'sync.lock.tmp-' + await deadPid() + '-sweepme');
  writeFileSync(deadTmp, 'half'); // fresh (no backdating) and incomplete: its PID is proven dead (ESRCH), so nobody can link it and it is swept at once
  const partialLive = join(dir, 'sync.lock.tmp-' + owner.pid + '-partial');
  writeFileSync(partialLive, 'half');  // the same content under a live PID is kept
  if (existsSync(file)) unlinkSync(file);
  const got = acquireOwnerLock({ file, label: LABEL, kind: KIND, waitMs: 0, deps: realDeps() });
  assert.equal(got.held, true, JSON.stringify(got.report));
  assert.ok(!existsSync(deadTmp), 'a temporary file of a proven-dead PID is swept');
  assert.deepEqual(readdirSync(dir).filter(name => name.startsWith('sync.lock.tmp-' + killed.pid + '-')), [], 'so is the killed publisher\'s');
  assert.ok(existsSync(liveTmp), 'a temporary file of a live PID is kept');
  assert.ok(existsSync(partialLive), 'so is an incomplete one of a live PID');
  got.release();
});

test('a new runtime publishes a complete record: schema 2 with pid, process_space equal to the legacy value, and the machine identity', t => {
  const dir = tempDir(t, 'kordrun-owner-lock-');
  const file = join(dir, 'sync.lock');
  const deps = realDeps();
  const got = acquireOwnerLock({ file, label: LABEL, kind: KIND, waitMs: 0, deps });
  assert.equal(got.held, true);
  const written = JSON.parse(readFileSync(file, 'utf8'));
  assert.equal(written.kind, KIND);
  assert.equal(written.schema_version, 2);
  assert.equal(written.pid, process.pid);
  assert.equal(written.token, got.token);
  assert.equal(written.owner_start_ms, deps.self.startMs);
  assert.equal(written.machine.platform, process.platform);
  assert.equal(written.machine.host_hash, deps.hostHash);
  assert.ok(sameProcessSpace(written.process_space, lockProcessSpace()), 'process_space is the legacy value');
  assert.deepEqual(Object.keys(written.process_space).sort(), Object.keys(lockProcessSpace()).sort());
  got.release();
  assert.ok(!existsSync(file));
});

// ---------------------------------------------------------------------------------------------------------------------
// AC27: self-contained

test('AC27: owner-lock.mjs imports only node: builtins, so the pinned launcher closure does not reach task-record.mjs', () => {
  const source = readFileSync(MODULE, 'utf8');
  const specifiers = [...source.matchAll(/(?:^|\n)\s*(?:import|export)\b[^;'"]*?\bfrom\s*['"]([^'"]+)['"]/g)].map(match => match[1])
    .concat([...source.matchAll(/(?:^|\n)\s*import\s*['"]([^'"]+)['"]/g)].map(match => match[1]))
    .concat([...source.matchAll(/\bimport\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]))
    .concat([...source.matchAll(/\brequire\(\s*['"]([^'"]+)['"]\s*\)/g)].map(match => match[1]));
  assert.ok(specifiers.length > 0, 'the scan found the imports');
  assert.deepEqual(specifiers.filter(spec => !spec.startsWith('node:')), [], 'a non-builtin import');
});
