// The packaged `kordrun` CLI's collector health probe, with timeouts counted in responsive time (repair rounds 4-5 of
// issue #22). Why: when the CLI process stalls (a blocked event loop, heavy I/O, a suspended laptop or VM) for longer
// than a wall-clock probe timeout, Node runs the expired timer before it polls the socket, so a collector's answer that
// is already there is discarded; `status` then reports the CLI's own collector, which still holds its port, as a port
// conflict. Here a stall of this process does not count against the timeout, and a silent peer still times out.
//
// The collector app files (tools/workflow/collector.mjs and the other COLLECTOR_APP_FILES) deliberately keep their
// wall-clock timeouts: their bytes define the collector identity (collectorVersion), which is pinned. The /control/stop
// request keeps the collector's 3000 ms wall-clock timeout whenever kordrun stops the collector (stopInstance; for
// example update, rollback, remove, recover or service stop). If that request is missed during a stall, the stop falls
// back, after its wait, to a verified stop of the collector's supervisor process; an unverified process is not stopped
// (unverified-pid). The standalone collector's own probes (its status and main commands run directly, its startup port
// check) also keep wall-clock timeouts. Both stay until a deliberate collector release. The CLI injects this
// probeHealth into every collector function through deps.probe. Imports only node: built-ins and SERVICE_IDENTITIES
// (read-only) from the agent-audit module.
import { request } from 'node:http';
import { SERVICE_IDENTITIES } from '../workflow/agent-audit.mjs';

/**
 * A deadline counted in responsive time: `onExpire` runs once, after this process could have observed an answer for
 * `timeoutMs`. Every `tickMs` an interval credits the time since its previous firing, at most `2 * tickMs` per firing.
 * A firing later than that observed a stall (a blocked event loop, a suspended or overloaded machine): it credits
 * `2 * tickMs`. The firing immediately after a stall never expires the deadline, so the I/O poll phase before the
 * next firing still reads a reply that arrived during the stall; a wall-clock timer would instead run first after
 * the stall and discard it. Any later firing, on time or also late, expires the deadline once the credit reaches
 * `timeoutMs`, so the deadline is bounded even when every firing is late (about `timeoutMs / (2 * tickMs) + 1`
 * firings). Normally it expires at `timeoutMs`, rounded up to the next tick; a silent peer still times out. The
 * interval stays referenced, like a request timer; the returned `cancel()` clears it (idempotent).
 */
export function responsiveDeadline(timeoutMs, onExpire, {
  tickMs = 100, now = Date.now, setInterval: si = setInterval, clearInterval: ci = clearInterval,
} = {}) {
  let last = now(), credited = 0, done = false, afterStall = false, handle;
  const cancel = () => {
    if (done) return;
    done = true;
    ci(handle);
  };
  handle = si(() => {
    if (done) return;
    const at = now();
    const elapsed = Math.max(0, at - last);
    last = at;
    credited += Math.min(elapsed, 2 * tickMs);
    const stall = elapsed > 2 * tickMs;
    const barred = stall && !afterStall; // the firing immediately after a stall leaves one poll phase for the reply
    afterStall = stall;
    if (barred) return;
    if (credited >= timeoutMs) {
      cancel();
      onExpire();
    }
  }, tickMs);
  return cancel;
}

/**
 * One JSON request to 127.0.0.1:<port>, bounded by responsiveDeadline. Resolves to `{ status, body }` (`body` null when
 * the reply is not JSON) or null (a socket error, a reply over `maxBytes`, the deadline, or a synchronous throw from
 * request()); it never rejects. Each call opens a fresh connection (`agent: false`, `connection: close`), so no
 * pooled keep-alive socket that the peer closed during a stall is reused, and CLI commands exit promptly.
 */
export function requestJson({ port, method = 'GET', path, headers = {}, timeoutMs = 1000, maxBytes = 65536 }) {
  return new Promise(accept => {
    let done = false, req;
    const finish = value => {
      if (done) return;
      done = true;
      cancelDeadline();
      req?.destroy();
      accept(value);
    };
    const cancelDeadline = responsiveDeadline(timeoutMs, () => finish(null));
    try {
      req = request({ host: '127.0.0.1', port, path, method, agent: false, headers: { connection: 'close', ...headers } }, response => {
        const chunks = [];
        let size = 0;
        response.on('data', chunk => { size += chunk.length; if (size > maxBytes) finish(null); else chunks.push(chunk); });
        response.on('end', () => {
          let body = null;
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* not JSON */ }
          finish({ status: response.statusCode, body });
        });
        response.on('error', () => finish(null));
      });
      req.on('error', () => finish(null));
      req.end();
    } catch {
      finish(null);
    }
  });
}

/**
 * Our health document from 127.0.0.1:<port>, or null (invalid port, closed, silent, foreign or not JSON); the same
 * contract as the collector's probeHealth. Both service identities are accepted: kordrun-agent-audit and
 * dayflow-agent-audit (existing installs).
 */
export async function probeHealth(port, { timeoutMs = 1000 } = {}) {
  if (!Number.isInteger(port) || port < 1 || port > 65535) return null;
  const result = await requestJson({ port, path: '/health', timeoutMs });
  return result?.status === 200 && SERVICE_IDENTITIES.includes(result.body?.service) ? result.body : null;
}
