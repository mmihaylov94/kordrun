// Read-only projections of a single observation. Never resolve a supplied path
// or a record reference on disk. Only the exact inventory can supply bytes.
import { EVIDENCE_ALGORITHM, isTransientAuditFile, isUtf8, pathOK, sha256Raw, sha256Utf8Lf } from '../workflow/audit-hash.mjs';
import { documentKind, eventView, redact } from './audit-view.mjs';
import { readLocalStore } from './audit-local-store.mjs';

const visibleKinds = new Set(['decision', 'review', 'verification', 'outcome', 'plan', 'clarification', 'agent-result', 'prompt']);
const categories = {
  decisions: doc => doc.kind === 'decision' || /(^|\/)decisions\.md$/.test(doc.path),
  findings: doc => ['review', 'agent-result'].includes(doc.kind) || /(^|\/)(review|findings)\.md$/.test(doc.path),
  verification: doc => doc.kind === 'verification' || /(^|\/)(verification|delivery)\.md$/.test(doc.path),
  documents: () => true,
};
function visible(path) {
  if (!pathOK(path) || isTransientAuditFile(path) || /[\x00-\x1f]/.test(path) || redact(path) !== path) return false;
  const { kind } = documentKind(path);
  return visibleKinds.has(kind) || /(^|\/)(decisions|verification|review|delivery|findings|follow-up)\.md$/.test(path);
}

const fail = error => ({ ok: false, error });
const changed = () => fail('concurrent-change');
const digest = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
function inventory(documents) {
  const index = new Map();
  for (const [path, bytes] of documents) {
    const { kind, followUp } = documentKind(path);
    index.set(path, { path, kind, follow_up: followUp, size: bytes?.length ?? null,
      sha256: bytes ? sha256Raw(bytes) : null, sha256_utf8_lf: bytes ? sha256Utf8Lf(bytes) : null });
  }
  return index;
}

function reference(index, path, algorithm, sha) {
  const allowed = visible(path);
  const doc = allowed && index.get(path);
  let status = 'unverifiable';
  if (allowed && algorithm === EVIDENCE_ALGORITHM && digest(sha)) {
    if (!doc) status = 'missing';
    else if (doc.sha256_utf8_lf) status = doc.sha256_utf8_lf === sha ? 'verified' : 'changed';
  }
  return { path: allowed ? path : null, algorithm: algorithm === EVIDENCE_ALGORITHM ? algorithm : null,
    sha256: digest(sha) ? sha : null, status };
}

function projectRecord({ sequence, recorded_at, event, evidence }, index) {
  const row = eventView({ sequence, recorded_at, event_type: event.type, event });
  // Only link a record to bytes if its own evidence digest matches. A ready
  // delivery may have a second, independent pin for verification.
  const declared = event.prompt_path ?? event.result_path ?? event.evidence_path ?? event.resolution_path ?? event.findings_path;
  if (evidence || declared) {
    const ref = reference(index, evidence?.path ?? declared, evidence?.algorithm, evidence?.sha256);
    if (declared && declared !== evidence?.path) ref.status = 'unverifiable';
    Object.assign(row, { evidence_path: ref.path, evidence_sha256: ref.sha256,
      evidence_algorithm: ref.algorithm, evidence_status: ref.status });
  }
  if (event.type === 'delivery' && event.verification_path) {
    row.verification_reference = reference(index, event.verification_path, EVIDENCE_ALGORITHM, event.verification_sha256);
  }
  return row;
}

function coverage(delivery, head) {
  const recorded = delivery?.event.head_sha ?? null, expected = head?.toLowerCase() ?? null;
  return { recorded_head: recorded, expected_head: expected,
    delivery_head: !recorded || !expected ? 'unknown' : recorded === expected ? 'match' : 'mismatch',
    verification: 'Inspect the evidence. A delivery match alone establishes neither verification nor approval or CI coverage.' };
}

function identity({ audit_id, task_id, slug, workflow, created_at }) {
  return { audit_id, task_id, slug, workflow, created_at };
}

function find(tasks, repo, args) {
  const url = 'https://github.com/' + repo.toLowerCase() + '/pull/';
  const matches = [];
  for (const task of tasks) {
    if (args.repo && repo.toLowerCase() !== args.repo.toLowerCase()) continue;
    const deliveries = task.records.filter(({ event }) => event.type === 'delivery' &&
      (!args.pr || (typeof event.pr_url === 'string' && event.pr_url.toLowerCase() === url + args.pr)));
    if (args.pr && !deliveries.length) continue;
    if (args.commit && !deliveries.some(({ event }) =>
      typeof event.head_sha === 'string' && event.head_sha.toLowerCase() === args.commit.toLowerCase() &&
      (!args.repo || (typeof event.pr_url === 'string' && event.pr_url.toLowerCase().startsWith(url))))) continue;
    const last = deliveries.at(-1);
    const delivery = last ? eventView({ sequence: last.sequence, event: last.event }) : null;
    matches.push({ ...identity(task), delivery, ...coverage(delivery, args.head) });
  }
  return matches.sort((a, b) => Date.parse(b.created_at) - Date.parse(a.created_at) || a.audit_id.localeCompare(b.audit_id));
}

function details(task, index) {
  const latest = type => task.records.findLast(r => r.event.type === type);
  const view = record => record ? projectRecord(record, index) : null;
  const open = task.records.findLast(({ event }) =>
    ['checkpoint', 'delivery'].includes(event.type) && Array.isArray(event.open_items));
  const last = task.records.findLast(({ event }) => ['checkpoint', 'delivery'].includes(event.type));
  const count = task.records.length, max = task.records.at(-1)?.sequence ?? 0;
  const items = view(open)?.event;
  return { ...identity(task), record_count: count, max_sequence: max, missing_record_count: max - count,
    checkpoint: view(latest('checkpoint')), outcome: view(latest('outcome')), delivery: view(latest('delivery')),
    open_items: items?.open_items ?? null, remaining_items: items?.remaining_items ?? null,
    reconciled: last ? last === open : null };
}

function followups(records, index) {
  const rounds = new Map();
  for (const { follow_up } of index.values()) {
    if (follow_up) rounds.set(follow_up, { follow_up, opened_at: null, action: null, outcome: null });
  }
  for (const record of records) {
    const { event, sequence, recorded_at } = record;
    const key = event.follow_up_id;
    if (event.type !== 'follow-up' || typeof key !== 'string' || !/^F\d{3,6}$/.test(key)) continue;
    const { action, outcome } = eventView({ event }).event;
    rounds.set(key, { follow_up: key, opened_at: action === 'start' ? recorded_at : rounds.get(key)?.opened_at ?? null,
      sequence, action: action ?? null, outcome: outcome ?? null });
  }
  return [...rounds.values()].sort((a, b) => a.follow_up.localeCompare(b.follow_up));
}

function page(rows, { limit = 12, after = 0 }, render = value => value) {
  return { items: rows.slice(after, after + limit).map(render), next_after: after + limit < rows.length ? after + limit : null };
}

// Inspect only known task-relative pins in verification evidence. raw_sha256
// describes pre-scrub process output, which is not stored for review.
function verificationLinks(bytes, index) {
  let evidence;
  try { evidence = JSON.parse(bytes.toString('utf8')); } catch { return {}; }
  if (evidence?.kind !== 'kordrun-verification') return {};
  const links = [];
  function add(field, value) {
    if (links.length >= 1000) throw Object.assign(new Error(), { code: 'local-limit' });
    links.push({ field, ...reference(index, value?.path, EVIDENCE_ALGORITHM, value?.sha256) });
  }
  if (evidence.prior) add('prior', evidence.prior);
  if (Array.isArray(evidence.execution?.commands)) {
    for (const [i, command] of evidence.execution.commands.entries()) {
      for (const stream of ['stdout', 'stderr']) add('execution.commands.' + i + '.' + stream, command?.[stream]);
    }
  }
  return { verification_links: links };
}

function document(task, index, { path, after = 0 }, pin) {
  const doc = index.get(path);
  if (pin && pin !== doc?.sha256) return changed();
  if (!doc) return fail('not-found');
  const bytes = task.documents.get(path);
  if (!bytes) return fail('local-limit');
  if (!isUtf8(bytes) || bytes.includes(0)) return fail('non-text');
  const links = doc.kind === 'verification' && path.endsWith('.json') ? verificationLinks(bytes, index) : {};
  const text = redact(bytes.toString('utf8'));
  let end = after + 12000;
  if (end < text.length && /[\uD800-\uDBFF]/.test(text[end - 1])) end--;
  return { ...doc, ...links, pin: doc.sha256, text: text.slice(after, end), next_after: end < text.length ? end : null };
}

function project(operation, args, store, pin) {
  const { tasks, repo } = store;
  if (operation === 'find') {
    const rows = find(tasks, repo, args);
    return { ambiguous: rows.length > 1 ? true : store.incomplete ? null : false, ...page(rows, args) };
  }
  const task = tasks[0];
  if (!task) return pin ? changed() : fail(store.incomplete ? 'local-unavailable' : 'not-found');
  const index = inventory(task.documents);
  const meta = { task: details(task, index), sync: task.sync };
  if (operation === 'sync') return meta;
  if (operation === 'document') return { ...meta, ...document(task, index, args, pin) };
  if (operation === 'records') {
    const records = task.records.filter(r => !args.type || r.event.type === args.type);
    return { ...meta, ...page(records, args, r => projectRecord(r, index)) };
  }
  if (operation === 'followups') return { ...meta, ...page(followups(task.records, index), args) };
  if (operation === 'summary') {
    const kinds = new Map();
    for (const { kind } of index.values()) kinds.set(kind, (kinds.get(kind) ?? 0) + 1);
    return { ...meta, ...coverage(meta.task.delivery, args.head), followups: followups(task.records, index).length,
      kinds: [...kinds].sort().map(([kind, documents]) => ({ kind, documents })) };
  }
  const rows = [...index.values()].filter(categories[operation])
    .sort((a, b) => Buffer.compare(Buffer.from(a.path), Buffer.from(b.path)));
  return { ...meta, ...page(rows, args) };
}

export function localReview(operation, args, { env, project: key, pin }) {
  try {
    const store = readLocalStore({ env, project: key, operation, id: args.id, task: args.task, repo: args.repo, visible });
    const result = project(operation, args, store, pin);
    // Bind list offsets to the selection, ordered ledger and visible bytes, not
    // wall time, queue progress or an invented server revision.
    if (result.items) {
      const { after, limit, ...selectors } = args;
      const snapshot = store.tasks.map(t => [identity(t), t.records,
        [...(t.documents ?? [])].map(([path, bytes]) => [path, bytes && sha256Raw(bytes)]).sort()]);
      const selection = [key, store.repo, operation, Object.entries(selectors).sort(), snapshot];
      if (store.incomplete) selection.push(store.exclusions);
      result.pin = sha256Raw(JSON.stringify(selection));
      if (pin && pin !== result.pin) return changed();
    }
    store.check();
    const status = { incomplete: store.incomplete, warnings: store.warnings };
    if (result.ok === false) return { ...fail(result.error), ...status };
    if (Buffer.byteLength(JSON.stringify(result)) > 2 * 1024 * 1024 - 1024) return fail('local-limit');
    return { ok: true, ...result, ...status };
  } catch (error) {
    return fail(['concurrent-change', 'local-limit'].includes(error.code) ? error.code : 'local-unavailable');
  }
}
