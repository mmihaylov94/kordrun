// Repair rounds 4-5 (D024-D036), slice R2: a health probe whose caller stalls must not miss an answer that is already there.
//
// The defect: a wall-clock probe timeout. When the probing process was stalled for longer than the timeout (heavy I/O, antivirus, a
// suspended machine), Node ran the expired timer before it polled the socket, the reply was discarded, the probe returned null and
// `status` reported `port_conflict` for the process's own collector.
// The fix lives in the CLI layer, tools/cli/health-probe.mjs (round 5; the collector app files keep their wall-clock probe because their
// bytes define the collector identity). responsiveDeadline counts only time during which the process could have observed an answer:
//  - an interval of tickMs credits min(elapsed, 2 * tickMs) per firing;
//  - the firing that observes a stall (elapsed > 2 * tickMs) right after an on-time firing never expires the deadline, so the poll
//    phase before the next firing reads a reply that arrived during the stall;
//  - any other firing expires it once the credit reaches timeoutMs, so it is bounded even when every firing is late.
// The packaged CLI injects that probe by default (tools/cli/main.mjs); the tests below also run the real, packaged CLI under a stall.
//
// These tests block this process on purpose (Atomics.wait), so they live in their own file. The answering server runs in a CHILD
// process (or the collector is a real supervisor process), so it is not stalled with the test. No test sleeps to make something pass:
// the stalls are the point.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import { mkdtempSync, rmSync } from 'node:fs';
import { request } from 'node:http';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { SERVICE_IDENTITIES } from '../tools/workflow/agent-audit.mjs';
import { openStore } from '../tools/workflow/audit-store.mjs';
import { dataDirId, probeHealth as wallClockProbeHealth, status } from '../tools/workflow/collector.mjs';
import { probeHealth, requestJson, responsiveDeadline } from '../tools/cli/health-probe.mjs';
import { CLI_EXIT, buildRelease, createWorld, getHealth, packageRoot, runCli, tarballEntries, waitFor } from './kordrun-fixtures.mjs';

// Built (or taken from the shared cache) before any test starts, never while a CLI operation is in flight.
buildRelease('base');

const sleepSync = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

// --------------------------------------------------------------------------------------------------
// Helpers
// --------------------------------------------------------------------------------------------------
const CHILD_SERVER = `
const http = require('node:http');
const body = JSON.stringify(JSON.parse(process.argv[1]));
const keepAliveTimeout = Number(process.argv[2]);
const delayMs = Number(process.argv[3]);
const sockets = new WeakMap(); // requests served per connection
const seen = [];
const server = http.createServer((request, response) => {
  const served = (sockets.get(request.socket) ?? 0) + 1;
  sockets.set(request.socket, served);
  if (request.url === '/health') {
    seen.push({ connection: request.headers.connection ?? null, served_on_connection: served });
    // With a keep-alive timeout, Node keeps the connection alive when the client asks for it; the server closes it when idle.
    const headers = { 'content-type': 'application/json' };
    if (!(keepAliveTimeout > 0)) headers.connection = 'close';
    setTimeout(() => { response.writeHead(200, headers); response.end(body); }, delayMs);
  } else if (request.url === '/seen') { response.writeHead(200, { 'content-type': 'application/json', connection: 'close' }); response.end(JSON.stringify(seen)); }
  else { response.writeHead(404); response.end(); }
});
if (keepAliveTimeout > 0) server.keepAliveTimeout = keepAliveTimeout;
server.listen(0, '127.0.0.1', () => process.stdout.write(JSON.stringify({ port: server.address().port }) + '\\n'));
process.on('disconnect', () => process.exit(0));
`;

/**
 * An HTTP server in a child process that answers /health at once with `document`; resolves to its port. Killed with the test.
 * `keepAliveTimeout` (ms) replaces Node's 5 s default for idle keep-alive connections. `delayMs` delays every /health reply, so that it
 * cannot reach a stalled caller within the same poll phase in which the stall ends (the wall-clock probe then deterministically misses it).
 */
async function childHealthServer(t, document, { keepAliveTimeout = 0, delayMs = 0 } = {}) {
  const child = spawn(process.execPath, ['-e', CHILD_SERVER, JSON.stringify(document), String(keepAliveTimeout), String(delayMs)], { stdio: ['ignore', 'pipe', 'inherit'] });
  t.after(() => { child.kill(); });
  const line = await new Promise((accept, reject) => {
    let text = '';
    child.once('error', reject);
    child.once('exit', code => reject(new Error('the child server exited early with ' + code)));
    child.stdout.on('data', chunk => { text += chunk; if (text.includes('\n')) accept(text.split('\n')[0]); });
  });
  return JSON.parse(line).port;
}

/** A server in this process that accepts connections and never answers; resolves to its port. Closed with the test. */
async function silentServer(t) {
  const sockets = new Set();
  const server = createServer(socket => { sockets.add(socket); socket.on('error', () => {}); socket.on('close', () => sockets.delete(socket)); });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  t.after(async () => { for (const socket of sockets) socket.destroy(); await new Promise(accept => server.close(accept)); });
  return server.address().port;
}

/** A port nothing listens on. */
async function closedPort() {
  const server = createServer();
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  const { port } = server.address();
  await new Promise(accept => server.close(accept));
  return port;
}

const identity = extra => ({ service: SERVICE_IDENTITIES[0], collector_version: '1.0.0+test', received_batches: 3, ...extra });

// --------------------------------------------------------------------------------------------------
// a. A stalled prober still reads a prompt peer's answer
// --------------------------------------------------------------------------------------------------
test('probeHealth returns the answer of a prompt peer although the caller stalls for three times a 1000 ms timeout', async t => {
  const document = identity({ data_dir_id: 'abc' });
  const port = await childHealthServer(t, document);
  const pending = probeHealth(port, { timeoutMs: 1000 });
  sleepSync(3000); // the answer is waiting; the old wall-clock timer ran first after this stall and discarded it
  assert.deepEqual(await pending, document);
});

test('the fixture getHealth returns the answer of a prompt peer although the caller stalls for three times a 1000 ms timeout', async t => {
  const document = identity({ data_dir_id: 'abc' });
  const port = await childHealthServer(t, document);
  const pending = getHealth(port, { timeoutMs: 1000 });
  sleepSync(3000);
  assert.deepEqual(await pending, document);
});

// R2b (evidence 022): the fixture's fetch-based getHealth kept a pool of keep-alive connections. The collector's server closes an
// idle one after its keep-alive timeout; a stalled test process could not handle that close, and on resuming it sent the next request
// on the dead socket (ECONNRESET, so getHealth returned null). getHealth now opens a fresh connection per call, asking for
// `connection: close`, so nothing stale can be reused. The race itself depends on where the machine stall ends, so the test checks
// both the outcome (the second call after a stall longer than the server's keep-alive timeout is answered) and the cause
// (each request arrives on its own connection and asks for it to be closed), which the pooled fetch client fails every time.
test('the fixture getHealth does not reuse a connection that the server closed during a stall of the caller', async t => {
  const document = identity({ data_dir_id: 'abc' });
  const port = await childHealthServer(t, document, { keepAliveTimeout: 500 });
  assert.deepEqual(await getHealth(port), document, 'the first request');
  sleepSync(1500); // longer than the server's 500 ms keep-alive timeout: any idle connection is closed meanwhile
  assert.deepEqual(await getHealth(port), document, 'the second request after the stall');
  const seen = await new Promise((accept, reject) => {
    request({ host: '127.0.0.1', port, path: '/seen', agent: false, headers: { connection: 'close' } }, response => {
      const chunks = [];
      response.on('data', chunk => chunks.push(chunk));
      response.on('end', () => accept(JSON.parse(Buffer.concat(chunks).toString('utf8'))));
    }).on('error', reject).end();
  });
  assert.deepEqual(seen, [
    { connection: 'close', served_on_connection: 1 },
    { connection: 'close', served_on_connection: 1 },
  ], 'every getHealth request must use a fresh connection and ask the server to close it');
});

test('a prompt peer is also read without a stall (the normal path is unchanged)', async t => {
  const document = identity({ data_dir_id: 'abc' });
  const port = await childHealthServer(t, document);
  assert.deepEqual(await probeHealth(port, { timeoutMs: 1000 }), document);
  assert.deepEqual(await getHealth(port, { timeoutMs: 1000 }), document);
});

// --------------------------------------------------------------------------------------------------
// b. Genuine timeouts and refusals are still reported
// --------------------------------------------------------------------------------------------------
test('a peer that accepts and never answers still gives null after at least the timeout', async t => {
  const port = await silentServer(t);
  for (const [name, probe] of [['probeHealth', probeHealth], ['getHealth', getHealth]]) {
    const started = Date.now();
    assert.equal(await probe(port, { timeoutMs: 400 }), null, name);
    assert.ok(Date.now() - started >= 400, name + ' gave up after ' + (Date.now() - started) + ' ms, before its timeout');
  }
});

test('a silent peer still times out when the caller stalls during the probe', async t => {
  const port = await silentServer(t);
  const pending = probeHealth(port, { timeoutMs: 400 });
  sleepSync(1200);
  assert.equal(await pending, null);
});

test('a closed port gives null promptly', async () => {
  const port = await closedPort();
  const started = Date.now();
  assert.equal(await probeHealth(port, { timeoutMs: 5000 }), null);
  assert.equal(await getHealth(port, { timeoutMs: 5000 }), null);
  assert.ok(Date.now() - started < 4000, 'a refused connection must not wait for the timeout');
});

// --------------------------------------------------------------------------------------------------
// c. The deadline rules, driven by hand (injected clock and interval)
// --------------------------------------------------------------------------------------------------
function harness(timeoutMs, tickMs = 100) {
  const h = { now: 1_000_000, expired: 0, cleared: [], interval: null, tick: null, fired: 0 };
  h.cancel = responsiveDeadline(timeoutMs, () => { h.expired += 1; }, {
    tickMs,
    now: () => h.now,
    setInterval: (fn, ms) => { h.tick = fn; h.interval = ms; return 'handle'; },
    clearInterval: handle => { h.cleared.push(handle); },
  });
  /** One firing after `elapsed` ms. */
  h.fire = elapsed => { h.now += elapsed; h.fired += 1; h.tick(); };
  /** Fires with the same gap until the deadline expires (or `limit` firings); returns the number of firings. */
  h.until = (elapsed, limit = 1000) => { const before = h.fired; while (!h.expired && h.fired - before < limit) h.fire(elapsed); return h.fired - before; };
  return h;
}

test('on-time firings expire the deadline at timeoutMs, and not before', () => {
  const h = harness(1000);
  assert.equal(h.interval, 100, 'the interval uses tickMs');
  for (let index = 0; index < 9; index++) h.fire(100);
  assert.equal(h.expired, 0, 'after 900 ms of on-time firings');
  h.fire(100);
  assert.equal(h.expired, 1, 'at 1000 ms');
  assert.deepEqual(h.cleared, ['handle'], 'expiry clears the interval');
});

test('the default tick is 100 ms and tickMs is honored', () => {
  const real = responsiveDeadline(60_000, () => {}, { setInterval: (fn, ms) => { assert.equal(ms, 100); return 'x'; }, clearInterval: () => {}, now: () => 0 });
  real();
  const h = harness(200, 50);
  assert.equal(h.interval, 50);
  assert.equal(h.until(50), 4);
});

test('a firing up to 2 * tickMs late is credited in full and is not a stall', () => {
  const h = harness(1000);
  assert.equal(h.until(200), 5, 'five firings of 200 ms are 1000 ms of credit');
  assert.equal(h.expired, 1);
});

test('a late firing credits at most 2 * tickMs, so a long stall does not count as elapsed time', () => {
  const h = harness(10_000);
  h.fire(5000); // a stall: credit 200, not 5000
  assert.equal(h.expired, 0);
  for (let index = 0; index < 97; index++) h.fire(100);
  assert.equal(h.expired, 0, '200 + 97 * 100 = 9900 ms of credit');
  h.fire(100);
  assert.equal(h.expired, 1, '10000 ms of credit: the stall counted as 200 ms, not 5000 ms');
});

test('a late firing right after on-time firings does not expire the deadline even when the credit reaches timeoutMs', () => {
  const h = harness(500);
  for (let index = 0; index < 3; index++) h.fire(100); // 300 ms
  h.fire(5000); // credit 500 = timeoutMs, but this firing observes the stall
  assert.equal(h.expired, 0, 'the poll phase after the stall must run before the deadline can end the request');
  h.fire(100);
  assert.equal(h.expired, 1, 'the next on-time firing expires it');
});

test('after a stalled firing, a second late firing may expire the deadline', () => {
  const h = harness(500);
  for (let index = 0; index < 3; index++) h.fire(100);
  h.fire(5000);
  assert.equal(h.expired, 0);
  h.fire(5000);
  assert.equal(h.expired, 1, 'a late firing that follows a late firing is not barred');
});

test('the bound: with every firing late the deadline still expires, after about timeoutMs / (2 * tickMs) firings', () => {
  const h = harness(1000);
  for (let index = 1; index < 5; index++) {
    h.fire(5000);
    assert.equal(h.expired, 0, 'firing ' + index);
  }
  h.fire(5000);
  assert.equal(h.expired, 1, 'firing 5: 5 * 200 ms of credit');
  assert.equal(h.fired, 1000 / (2 * 100));
  // The first firing is barred even when it alone would reach the timeout: one more firing is needed.
  const short = harness(200);
  assert.equal(short.until(5000), 2, 'ceil(timeoutMs / (2 * tickMs)) firings, and at least two');
  // Gaps of 600 ms (also late) behave the same.
  assert.equal(harness(1000).until(600), 5);
});

test('the bound holds for other timeouts and ticks', () => {
  for (const [timeoutMs, tickMs] of [[1000, 100], [3000, 100], [5000, 100], [500, 50], [300, 100]]) {
    const firings = harness(timeoutMs, tickMs).until(5000, 10_000);
    assert.ok(firings <= timeoutMs / (2 * tickMs) + 1, `${timeoutMs} ms at tick ${tickMs}: ${firings} firings`);
    assert.ok(firings >= timeoutMs / (2 * tickMs), `${timeoutMs} ms at tick ${tickMs}: ${firings} firings is too early`);
  }
});

test('cancel prevents expiry and clears the interval once', () => {
  const h = harness(300);
  h.fire(100);
  h.cancel();
  h.cancel();
  assert.deepEqual(h.cleared, ['handle']);
  for (let index = 0; index < 20; index++) h.fire(100);
  h.fire(5000);
  assert.equal(h.expired, 0);
});

test('onExpire runs once and later firings do nothing', () => {
  const h = harness(300);
  assert.equal(h.until(100), 3);
  for (let index = 0; index < 10; index++) h.fire(100);
  h.fire(5000);
  assert.equal(h.expired, 1);
  h.cancel();
  assert.deepEqual(h.cleared, ['handle'], 'cancel after expiry does not clear a second time');
});

test('a clock that goes backwards credits nothing and does not throw', () => {
  const h = harness(300);
  h.fire(-5000);
  h.fire(100);
  assert.equal(h.expired, 0);
  assert.equal(h.until(100), 2);
});

// --------------------------------------------------------------------------------------------------
// d. status: the caller's stall is not a port conflict; a genuine one still is
// --------------------------------------------------------------------------------------------------
function dataDirectory(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-probe-stall-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  openStore(dir, { create: true });
  return dir;
}

// The stall trigger of the CLI wiring tests, at the Node level: the moment a client socket of this process connects, the process blocks
// for `ms`, inside the socket's own connect event (this listener runs before the HTTP client's, so the request is still unsent). The
// probe is therefore in flight, with its deadline running, while the process is stalled; the wall-clock timeout is long past when the
// loop resumes. (Blocking from a setImmediate instead is racy: the peer's reply can be read in the same poll phase as the connect.)
// It is armed only around the call under test and unsubscribed with the test.
function stallAfterConnect(t, ms) {
  const state = { armed: false, stalls: 0 };
  const onSocket = ({ socket }) => {
    if (!state.armed) return;
    socket.once('connect', () => { state.stalls += 1; sleepSync(ms); });
  };
  subscribe('net.client.socket', onSocket);
  t.after(() => unsubscribe('net.client.socket', onSocket));
  state.during = async run => { state.armed = true; try { return await run(); } finally { state.armed = false; } };
  return state;
}
// Longer than the larger probe timeout that status uses (1000 ms, then 3000 ms): a wall-clock probe misses both answers.
const STALL_MS = 3500;
// The collector under test replies this long after it receives the request: after the stall has ended and the timers phase has run.
const REPLY_DELAY_MS = 300;

test('the stall trigger itself stalls the process for the full time and lets the peer answer', async t => {
  const port = await childHealthServer(t, identity({ data_dir_id: 'abc' }));
  const stall = stallAfterConnect(t, 600);
  const started = Date.now();
  assert.deepEqual(await stall.during(() => getHealth(port, { timeoutMs: 1000 })), identity({ data_dir_id: 'abc' }));
  assert.equal(stall.stalls, 1);
  assert.ok(Date.now() - started >= 600, 'the process was blocked while the request was in flight');
  const before = stall.stalls;
  await getHealth(port);
  assert.equal(stall.stalls, before, 'disarmed: no stall');
});

test('status with the CLI probe reports a collector of this data directory healthy, with no port conflict, when the caller stalls during the probe', async t => {
  const dir = dataDirectory(t);
  const port = await childHealthServer(t, identity({ data_dir_id: dataDirId(dir) }), { delayMs: REPLY_DELAY_MS });
  const stall = stallAfterConnect(t, STALL_MS);
  const { report } = await stall.during(() => status({ dataDir: dir, port, installed: null }, { probe: probeHealth }));
  assert.ok(stall.stalls >= 1, 'the stall happened while a probe was in flight');
  assert.equal(report.port_conflict, false, JSON.stringify(report.notes));
  assert.equal(report.healthy, true);
  assert.equal(report.health?.data_dir_id, dataDirId(dir));
});

test('contrast: the collector\'s own wall-clock probe, injected the same way under the same stall, reports its own collector as a port conflict', { timeout: 60_000 }, async t => {
  const dir = dataDirectory(t);
  const port = await childHealthServer(t, identity({ data_dir_id: dataDirId(dir) }), { delayMs: REPLY_DELAY_MS });
  const stall = stallAfterConnect(t, STALL_MS);
  const { report } = await stall.during(() => status({ dataDir: dir, port, installed: null }, { probe: wallClockProbeHealth }));
  assert.ok(stall.stalls >= 2, 'both probes (1000 ms, then 3000 ms) were stalled: ' + stall.stalls);
  assert.equal(report.healthy, false, 'the defect is detected by this stall trigger');
  assert.equal(report.port_conflict, true);
  assert.match(report.notes.join('\n'), /held by another process/);
});

test('status still reports a port conflict for a foreign process that holds the port and never answers', { timeout: 60_000 }, async t => {
  const dir = dataDirectory(t);
  const port = await silentServer(t);
  const { report } = await status({ dataDir: dir, port, installed: null }, { probe: probeHealth });
  assert.equal(report.port_conflict, true);
  assert.equal(report.healthy, false);
  assert.equal(report.health, null);
  assert.match(report.notes.join('\n'), /held by another process/);
});

test('status still reports a port conflict for another data directory answering on the port', async t => {
  const dir = dataDirectory(t);
  const port = await childHealthServer(t, identity({ data_dir_id: 'not-this-data-directory' }));
  const { report } = await status({ dataDir: dir, port, installed: null }, { probe: probeHealth });
  assert.equal(report.port_conflict, true);
  assert.equal(report.healthy, false);
});

// --------------------------------------------------------------------------------------------------
// e. Genuine failures through the CLI probe
// --------------------------------------------------------------------------------------------------
test('the CLI probe gives null for a service that is not a Kordrun collector, an invalid port and a closed port', async t => {
  const port = await childHealthServer(t, { service: 'some-other-service', data_dir_id: 'abc' });
  assert.equal(await probeHealth(port, { timeoutMs: 1000 }), null, 'a foreign service identity');
  for (const invalid of [0, 65536, -1, 1.5, '4319', null, undefined]) assert.equal(await probeHealth(invalid), null, String(invalid));
  assert.equal(await probeHealth(await closedPort(), { timeoutMs: 5000 }), null);
  const legacy = await childHealthServer(t, { service: SERVICE_IDENTITIES[1], data_dir_id: 'abc' });
  assert.equal((await probeHealth(legacy, { timeoutMs: 1000 }))?.service, SERVICE_IDENTITIES[1], 'the legacy identity of existing installs is still accepted');
});

test('requestJson reports status and body, a null body for a reply that is not JSON, and null for a refused connection', async t => {
  const document = identity({ data_dir_id: 'abc' });
  const port = await childHealthServer(t, document);
  assert.deepEqual(await requestJson({ port, path: '/health', timeoutMs: 1000 }), { status: 200, body: document });
  assert.deepEqual(await requestJson({ port, path: '/missing', timeoutMs: 1000 }), { status: 404, body: null });
  assert.equal(await requestJson({ port: await closedPort(), path: '/health', timeoutMs: 5000 }), null);
});

// --------------------------------------------------------------------------------------------------
// f. The packaged CLI: shipped, wired by default, and stall-tolerant in a real `kordrun status`
// --------------------------------------------------------------------------------------------------
test('the release ships tools/cli/health-probe.mjs, the packaged CLI uses it by default, and the collector identity is unchanged', async () => {
  const entries = await tarballEntries('base');
  const text = name => { assert.ok(entries.has(name), name + ' is in the release tarball'); return entries.get(name).toString('utf8'); };
  const probeSource = text('tools/cli/health-probe.mjs');
  assert.match(probeSource, /export function responsiveDeadline\(/);
  assert.match(probeSource, /export function requestJson\(/);
  assert.match(probeSource, /export async function probeHealth\(/);
  const main = text('tools/cli/main.mjs');
  assert.match(main, /import \{[^}]*\bprobeHealth\b[^}]*\} from '\.\/health-probe\.mjs'/, 'main.mjs imports the responsive probe');
  assert.match(main, /probe: deps\.probe \?\? probeHealth\b/, 'and uses it unless a probe is injected');
  assert.doesNotMatch(text('tools/workflow/collector.mjs'), /responsiveDeadline/, 'the deployed collector keeps its wall-clock probe');
  const release = JSON.parse(text('kordrun-release.json'));
  assert.equal(release.collector.version, '1.1.0+44ac237a9ab2', 'the collector version (identity) is the pinned one');
});

test('the packaged kordrun status reports its running collector healthy under a stall of the CLI process, and the wall-clock probe does not', { timeout: 400_000 }, async t => {
  // World setup: the full `init` of the packaged release (file-backed fake scheduler, a REAL collector supervisor process on a
  // claimed port), the same one tests/kordrun-recovery.test.mjs uses. A lighter world cannot give `kordrun status` a real
  // collector component, because status reads the installation record that init writes.
  const world = await createWorld(t);
  const pkg = await packageRoot('base');
  const init = await runCli(world, pkg, world.initArgs());
  assert.equal(init.code, CLI_EXIT.OK, init.text);
  const answering = await waitFor(() => world.health(), { what: 'the collector to answer' });
  const statusArgs = ['status', '--home', world.home];
  const stall = stallAfterConnect(t, STALL_MS);

  // No deps.probe: the CLI's own default wiring.
  const wired = await stall.during(() => runCli(world, pkg, statusArgs));
  assert.ok(stall.stalls >= 1, 'the CLI process was stalled while its probe was in flight');
  assert.equal(wired.code, CLI_EXIT.OK, wired.text);
  assert.equal(wired.result.components.collector.state, 'running', wired.text);
  assert.equal(wired.result.components.collector.healthy, true);
  assert.equal(wired.result.details.collector.port_conflict, false, JSON.stringify(wired.result.details.collector.notes));
  assert.equal(wired.result.components.collector.instance_id, answering.instance_id);

  // Contrast: the same command with the packaged collector's own wall-clock probe injected. The real collector answers within a
  // millisecond, and on a fast loopback its reply is occasionally read in the same poll phase in which the stall ends, before the
  // expired timer runs (measured: about one probe in seven). The wall-clock status needs both of its probes to miss, so the contrast
  // is repeated, at most five times, until the defect shows; the CLI default above is asserted on its first and only run.
  const { probeHealth: packagedWallClock } = await import(pathToFileURL(join(pkg, 'tools', 'workflow', 'collector.mjs')).href);
  let contrast = null, contrastStalls = 0;
  const attempts = [];
  for (let attempt = 0; attempt < 5 && !contrast; attempt++) {
    const before = stall.stalls;
    const run = await stall.during(() => runCli(world, pkg, statusArgs, { deps: { probe: packagedWallClock } }));
    assert.ok(run.result, 'the contrast run (attempt ' + (attempt + 1) + ') produced no parsed result: ' + run.text);
    const record = { stalls: stall.stalls - before, healthy: run.result.components.collector.healthy };
    attempts.push(record);
    if (record.healthy === false) { contrast = run; contrastStalls = record.stalls; }
  }
  assert.ok(contrast, 'the wall-clock probe was never made to miss the live collector: ' + JSON.stringify(attempts));
  assert.ok(contrastStalls >= 2, 'both probes (1000 ms, then 3000 ms) were stalled in the attempt that showed the defect: ' + JSON.stringify(attempts));
  assert.equal(contrast.result.components.collector.state, 'stopped');
  assert.equal(contrast.result.details.collector.port_conflict, true, 'the collector\'s own port is reported as a conflict');
  assert.equal(contrast.code, CLI_EXIT.UNHEALTHY);

  // Control: the collector was alive throughout.
  assert.equal((await world.health())?.instance_id, answering.instance_id);
});
