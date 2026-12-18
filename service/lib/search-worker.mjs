// Worker-thread entry for search text preparation (plan D6). Imports only the pure text pipeline (search-text.mjs, which uses
// redact.mjs and record-view.mjs); never pg. Protocol: {id, source: 'document', content: Uint8Array} | {id, source: 'record',
// event} | {id, source: 'split', chunks: [{start, body, startBoundary, endBoundary}]} in; {id, ok: true, prepared} |
// {id, ok: false, code: 'transform-error'} out. Never error text.
import { parentPort } from 'node:worker_threads';
import { prepareDocument, prepareRecord, prepareSplit } from './search-text.mjs';

parentPort.on('message', message => {
  let reply;
  try {
    if (message?.source === 'document') reply = { id: message.id, ok: true, prepared: prepareDocument(message.content) };
    else if (message?.source === 'record') reply = { id: message.id, ok: true, prepared: prepareRecord(message.event) };
    else if (message?.source === 'split') reply = { id: message.id, ok: true, prepared: prepareSplit(message.chunks) };
    else reply = { id: message?.id, ok: false, code: 'transform-error' };
  } catch {
    reply = { id: message?.id, ok: false, code: 'transform-error' };
  }
  parentPort.postMessage(reply);
});
