// Runs search text preparation in a worker thread with a time limit per job (plan D6), so an adversarial document can never
// block the service's event loop. One worker, one job at a time; on timeout or crash the worker is terminated and replaced.
import { Worker } from 'node:worker_threads';
import { PREPARE_TIMEOUT_MS } from './search-text.mjs';

/** A preparation failure: code is 'transform-timeout' or 'transform-error'. Carries no content or error text. */
export class PrepareError extends Error {
  constructor(code) {
    super(code === 'transform-timeout' ? 'Preparation exceeded its time limit.' : 'Preparation failed.');
    this.name = 'PrepareError';
    this.code = code;
  }
}

/**
 * createPreparer({timeoutMs, workerUrl}) -> {prepare(job), close()}. job: {source: 'document', content: Uint8Array},
 * {source: 'record', event: object} or {source: 'split', chunks: [{start, body, startBoundary, endBoundary}]} (saturated
 * chunks to split, see prepareSplit). prepare resolves with the prepared result or rejects with PrepareError.
 */
export function createPreparer({ timeoutMs = PREPARE_TIMEOUT_MS, workerUrl = new URL('./search-worker.mjs', import.meta.url) } = {}) {
  let worker = null;
  let current = null;
  let closed = false;
  let nextId = 1;
  const queue = [];
  const terminations = new Set();

  const retire = instance => {
    if (!instance) return;
    const done = instance.terminate().catch(() => {}).finally(() => terminations.delete(done));
    terminations.add(done);
  };

  const settle = (id, outcome) => {
    if (!current || current.id !== id) return;
    const job = current;
    current = null;
    clearTimeout(job.timer);
    worker?.unref();
    if (outcome.ok) job.resolve(outcome.prepared);
    else job.reject(new PrepareError(outcome.code === 'transform-timeout' ? 'transform-timeout' : 'transform-error'));
    pump();
  };

  // A crash, an out-of-memory exit or an unexpected exit fails the running job and replaces the worker.
  const crashed = instance => {
    if (instance !== worker) return;
    worker = null;
    retire(instance);
    if (current) settle(current.id, { ok: false, code: 'transform-error' });
  };

  const spawn = () => {
    const instance = new Worker(workerUrl, { resourceLimits: { maxOldGenerationSizeMb: 512 }, env: {}, stdout: false, stderr: false });
    instance.on('message', message => { if (instance === worker && message && typeof message === 'object') settle(message.id, message); });
    instance.on('error', () => crashed(instance));
    instance.on('exit', () => crashed(instance));
    instance.unref();
    return instance;
  };

  function pump() {
    if (current || closed || !queue.length) return;
    const job = queue.shift();
    current = job;
    job.id = nextId++;
    try {
      if (!worker) worker = spawn();
      worker.ref();
      job.timer = setTimeout(() => {
        if (current !== job) return;
        const instance = worker;
        worker = null;
        retire(instance); // not awaited on the request path
        current = null;
        job.reject(new PrepareError('transform-timeout'));
        pump();
      }, timeoutMs);
      if (job.input.source === 'document') {
        const copy = new Uint8Array(job.input.content); // copied, then transferred
        worker.postMessage({ id: job.id, source: 'document', content: copy }, [copy.buffer]);
      } else if (job.input.source === 'split') {
        worker.postMessage({ id: job.id, source: 'split', chunks: job.input.chunks });
      } else {
        worker.postMessage({ id: job.id, source: 'record', event: job.input.event });
      }
    } catch {
      settle(job.id, { ok: false, code: 'transform-error' });
    }
  }

  return {
    prepare(input) {
      return new Promise((resolve, reject) => {
        if (closed || !input || !['document', 'record', 'split'].includes(input.source)) { reject(new PrepareError('transform-error')); return; }
        queue.push({ input, resolve, reject });
        pump();
      });
    },
    async close() {
      closed = true;
      for (const job of queue.splice(0)) job.reject(new PrepareError('transform-error'));
      if (current) {
        const job = current;
        current = null;
        clearTimeout(job.timer);
        job.reject(new PrepareError('transform-error'));
      }
      const instance = worker;
      worker = null;
      retire(instance);
      await Promise.allSettled([...terminations]);
    },
  };
}
