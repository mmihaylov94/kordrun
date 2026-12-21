// Shared projection. The caller supplies a project-scoped reader and optional local observation.
// The browser and the download consume the same allowlisted projections.
import { pathOK } from '../workflow/audit-hash.mjs';
import { claudeUsage, codexUsage, identifier, timestamp } from './monitor-usage.mjs';

const uuid = value => typeof value === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
const offset = n => Number.isSafeInteger(n) && n >= 0 && n <= 999999999;
const snapshotDir = 'evidence/codex-usage/';
const verification = /^(?:follow-ups\/F\d+\/)?evidence\/\d+-verification\.json$/;
const denied = new Set(['credential-revoked', 'project-mismatch', 'scope-denied', 'unauthenticated',
  'review-key-unavailable', 'review-unconfigured', 'invalid-review-key', 'invalid-settings', 'http-401', 'http-403', 'invalid-response']);
const fail = code => { throw Object.assign(new Error(code), { code }); };
const gap = (error, gaps, message) => {
  if (error.code === 'access') throw error;
  gaps.add(message);
};

function reference(doc) {
  if (!pathOK(doc.path) || !/^[\w./+-]+$/.test(doc.path) || !doc.path.split('/').every(identifier) ||
      !offset(doc.revision) || !doc.revision || typeof doc.sha256 !== 'string' || !/^[a-f0-9]{64}$/.test(doc.sha256)) return null;
  return { path: doc.path, revision: doc.revision, sha256: doc.sha256, ingested_at: timestamp(doc.ingested_at) };
}
const keyOf = ({ path, revision }) => path + '#' + revision;

function stateOf(task, latest) {
  const { outcome, delivery } = task;
  if (!latest || latest.sequence !== task.max_sequence) return 'unknown';
  const last = Math.max(outcome?.sequence ?? 0, delivery?.sequence ?? 0);
  if (latest.sequence > last) {
    if (latest.event_type === 'follow-up' && latest.event.action === 'finish') {
      return ['completed', 'blocked', 'cancelled'].includes(latest.event.outcome) ? latest.event.outcome : 'unknown';
    }
    return 'open';
  }
  if (last === delivery?.sequence) {
    return ['published', 'ready', 'merged', 'local-complete'].includes(delivery.event.state) ? delivery.event.state : 'unknown';
  }
  return ['completed', 'blocked', 'cancelled'].includes(outcome?.event?.outcome) ? outcome.event.outcome : 'unknown';
}

function summary(task, latest, options) {
  const gaps = [];
  if (task.missing_record_count !== 0) gaps.push('Record coverage missing or unknown.');
  if (!latest || latest.sequence !== task.max_sequence) gaps.push('Latest record unavailable.');
  if (!timestamp(task.last_ingested_at)) gaps.push('Server receipt unknown.');
  const { pr_url, head_sha } = task.delivery?.event ?? {};
  const pr = typeof pr_url === 'string' && pr_url.match(/^https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/[1-9]\d{0,8}$/);
  const row = {
    audit_id: task.audit_id, task_id: identifier(task.task_id) ?? identifier(task.slug),
    created_at: timestamp(task.created_at), stage: identifier(task.checkpoint?.event?.stage),
    state: stateOf(task, latest), latest_at: timestamp(latest?.recorded_at), latest_type: identifier(latest?.event_type),
    last_ingested_at: timestamp(task.last_ingested_at), gaps,
    pr_url: pr && options.repo && pr[1].toLowerCase() === options.repo.toLowerCase() ? pr_url : null,
    head_sha: typeof head_sha === 'string' && /^[0-9a-f]{40}$/i.test(head_sha) ? head_sha : null,
  };
  return { ...row, local: options.localStatus({ project: options.project, repo: options.repo, task: row }) };
}

function recordTimeline(records, docs, gaps) {
  const starts = new Map(), intervals = [], timeline = [];
  let repairs = 0;
  for (const { sequence, event_type, recorded_at, event, evidence_path, evidence_revision, evidence_sha256 } of records) {
    const type = identifier(event_type), at = timestamp(recorded_at);
    const ref = docs.get(keyOf({ path: evidence_path, revision: evidence_revision }));
    const pinned = ref && ref.sha256 === evidence_sha256 ? ref : null;
    if (!pinned && evidence_path && !/^agents\/[^/]+-prompt\.md$/.test(evidence_path)) gaps.add('Some evidence references are unavailable.');
    const label = [event.dispatch_id, event.role, event.stage, event.follow_up_id, event.action, event.state,
      event.outcome, event.status].map(identifier).filter(Boolean).join(' ');
    const failed = [event.status, event.outcome].some(value => ['failed', 'partial', 'blocked', 'cancelled'].includes(value));
    timeline.push({ at, sequence, type, label, failed, ref: pinned });
    if (type === 'repair-round') repairs++;
    const id = identifier(event.dispatch_id);
    if (type === 'dispatch' && id && at) starts.set(id, Date.parse(at));
    if (type === 'result') {
      if (at && starts.has(id) && Date.parse(at) >= starts.get(id)) intervals.push(Date.parse(at) - starts.get(id));
      else gaps.add('Unmatched result or unknown interval.');
      starts.delete(id);
    }
  }
  if (starts.size) gaps.add('Dispatch without recorded result.');
  const times = timeline.map(entry => entry.at).filter(Boolean).sort();
  return {
    timeline, elapsed_ms: times.length > 1 ? Date.parse(times.at(-1)) - Date.parse(times[0]) : null,
    work_ms: intervals.length ? intervals.reduce((a, b) => a + b, 0) : null,
    repair_rounds: records.length ? repairs : null,
  };
}

function executions(text) {
  const { schema_version, execution } = JSON.parse(text);
  if (schema_version !== 3 || execution?.runner !== 'kordrun-verify-run' || !Array.isArray(execution.commands)) return null;
  return execution.commands.map(c => {
    const command_id = identifier(c.command_id);
    if (!command_id || !Number.isSafeInteger(c.duration_ms) || c.duration_ms < 0 ||
        (!Number.isInteger(c.exit_status) && !c.timed_out)) fail('invalid');
    return { command_id, failed: c.exit_status !== 0 || c.timed_out === true, duration_ms: c.duration_ms, at: timestamp(c.finished_at) };
  });
}

export function createMonitor({ project, repo, call, localStatus = () => null }) {
  const options = { project, repo, localStatus };
  const issued = new Map();
  let cache = new Map();
  let inFlight = 0;
  async function read(operation, args) {
    if (inFlight >= 4) fail('busy');
    inFlight++;
    try {
      const body = await call(operation, args);
      if (!body?.ok && !denied.has(body?.error)) {
        if (body?.error === 'not-found') fail('missing');
        if (body?.error === 'invalid-arguments') fail('invalid');
        fail('unavailable');
      }
      if (!body.ok || body.project !== project || body.source !== 'server' ||
          (args.id && body.task?.audit_id !== args.id)) {
        cache.clear();
        issued.clear();
        fail('access');
      }
      return body;
    } finally { inFlight--; }
  }

  async function list({ task, pr, after = 0 } = {}) {
    const page = await read('find', { repo, ...(task ? { task } : {}), ...(pr ? { pr } : {}), after, limit: 8 });
    if (!Array.isArray(page.items) || page.items.length > 8 || page.items.some(item => !uuid(item.audit_id))) fail('invalid');
    const gaps = new Set(), items = [];
    for (let i = 0; i < page.items.length; i += 4) {
      items.push(...await Promise.all(page.items.slice(i, i + 4).map(async item => {
        const id = item.audit_id;
        try {
          const { task } = await read('sync', { id });
          if (!task.record_count) return summary(task, null, options);
          const last = await read('records', { id, after: task.record_count - 1, limit: 1 });
          const row = summary(last.task, last.items[0], options);
          if (last.task.record_count !== task.record_count) row.gaps.push('Records changed during refresh.');
          return row;
        } catch (error) {
          gap(error, gaps, 'Some task details are unavailable.');
          return summary(item, null, options);
        }
      })));
    }
    return { project, repo, as_of: timestamp(page.as_of), next_after: page.next_after, items, gaps: [...gaps] };
  }

  async function chunk(id, ref, after) {
    const { path, revision, sha256 } = ref;
    const data = await read('document', { id, path, revision, after });
    const { text, next_after } = data;
    if (data.path !== path || data.revision !== revision || data.sha256 !== sha256 ||
        typeof text !== 'string' || text.length > 12000 ||
        (next_after !== null && (!text || next_after !== after + text.length))) fail('invalid');
    return { text, next_after };
  }

  async function evidence(id, path, revision, after = 0) {
    const ref = issued.get(id)?.get(keyOf({ path, revision }));
    if (!ref || path !== ref.path || revision !== ref.revision || !offset(after)) fail('missing');
    return chunk(id, ref, after);
  }

  async function report(id) {
    if (!uuid(id)) fail('invalid');
    const gaps = new Set();
    const initial = await read('sync', { id });
    // Reauthorize and enumerate fresh metadata before reusing a projection.
    // No implicit retry of a partial page or concatenation of two snapshots.
    async function collect(op) {
      const items = [];
      let after = 0;
      try {
        for (let n = 0; n < 30; n++) {
          const data = await read(op, { id, after, limit: 40 });
          if (initial.task.last_ingested_at !== data.task.last_ingested_at ||
              initial.task.record_count !== data.task.record_count) gaps.add('Data changed during refresh. Refresh again.');
          if (!Array.isArray(data.items) || data.items.length > 40) fail('invalid');
          items.push(...data.items);
          if (data.next_after === null) return items;
          if (!data.items.length || data.next_after !== items.length) fail('invalid');
          after = data.next_after;
        }
        gaps.add('Page limit reached for ' + op + '.');
      } catch (error) { gap(error, gaps, 'Incomplete ' + op + '.'); }
      return items;
    }
    const records = await collect('records');
    const complete = records.length === initial.task.record_count && records.every((row, i) => row.sequence === i + 1);
    if (!complete) gaps.add('Record sequence incomplete.');
    const task = summary(initial.task, records.at(-1), options);
    const docs = new Map(), snapshots = [], checks = new Map();
    const pages = await collect('documents');
    let latestUnknown = gaps.size > 0;
    for (const doc of pages) {
      const ref = reference(doc);
      if (!ref) {
        gaps.add('Unsafe or invalid document metadata omitted.');
        latestUnknown = true;
        continue;
      }
      if (ref.path.startsWith(snapshotDir)) snapshots.push(ref);
      else docs.set(keyOf(ref), ref);
    }
    const result = recordTimeline(records, docs, gaps);
    if (!complete) result.repair_rounds = null;
    const { timeline } = result;
    const documents = [...docs.values()];
    const latest = new Map();
    for (const ref of documents) {
      if (verification.test(ref.path) && (latest.get(ref.path)?.revision ?? 0) < ref.revision) latest.set(ref.path, ref);
      if (/(^|\/)decisions(?:\/|\.md$)/.test(ref.path) || /(^|\/)verification\.md$/.test(ref.path)) {
        timeline.push({ at: ref.ingested_at, sequence: null, type: ref.path.includes('decisions') ? 'decision' : 'verification',
          label: 'Server receipt', failed: false, ref });
      }
    }
    // Keep only the selected report's projections. Rebuild the map on refresh
    // so a long sequential scan cannot evict each hit just before we need it.
    const nextCache = new Map();
    let remaining = 200, cacheBudget = 8 * 1024 * 1024;
    async function projection(ref, parse) {
      const key = [id, keyOf(ref), ref.sha256].join(':');
      let entry = cache.get(key);
      if (!entry) {
        let after = 0, text = '';
        do {
          if (--remaining < 0) fail('busy');
          const page = await chunk(id, ref, after);
          text += page.text;
          after = page.next_after;
        } while (after !== null);
        const value = parse(text);
        if (!value) fail('invalid');
        entry = { value, bytes: Buffer.byteLength(JSON.stringify(value)) + Buffer.byteLength(key) };
      }
      if (entry.bytes <= cacheBudget) {
        nextCache.set(key, entry);
        cacheBudget -= entry.bytes;
      }
      return entry.value;
    }

    let codex = null, claude = null;
    for (const ref of snapshots.sort((a, b) => b.path.localeCompare(a.path) || b.revision - a.revision)) {
      try {
        if (!/^evidence\/codex-usage\/\d{6}-[a-f0-9]{64}\.json$/.test(ref.path)) fail('invalid');
        codex = await projection(ref, text => codexUsage(text, ref, project, task));
        break;
      } catch (error) {
        gap(error, gaps, 'Newer Codex snapshot unavailable or invalid.');
        latestUnknown = true;
      }
    }
    if (codex) {
      const issues = new Set(codex.issues);
      if (latestUnknown) issues.add('latest-unknown');
      if (timeline.some(entry => entry.type === 'dispatch' && entry.at > codex.captured_at)) issues.add('dispatch-after-snapshot');
      codex = { ...codex, status: codex.status === 'observed' && issues.size ? 'partial' : codex.status, issues: [...issues] };
    }
    try {
      const activity = await read('activity', { id, limit: 1 });
      claude = claudeUsage(activity.requests, activity.claude_usage);
      if (claude && activity.claude_usage && !claude.breakdown) gaps.add('Claude breakdown could not be verified.');
    } catch (error) { gap(error, gaps, 'Request data unavailable.'); }

    for (const ref of latest.values()) {
      try {
        const commands = await projection(ref, executions);
        if (!commands.length) timeline.push({ at: ref.ingested_at, sequence: null, type: 'verification',
          label: 'Server receipt · No commands executed', failed: false, ref });
        for (const command of commands) {
          const { command_id, at, failed, duration_ms } = command;
          const row = checks.get(command_id) ?? { command_id, runs: 0, failed: 0, duration_ms: 0 };
          row.runs++;
          row.failed += Number(failed);
          row.duration_ms += duration_ms;
          checks.set(command_id, row);
          timeline.push({ at: at ?? ref.ingested_at, sequence: null, type: 'verification', label: command_id, failed, ref });
        }
      } catch (error) {
        gap(error, gaps, 'Some verification details are unavailable.');
        timeline.push({ at: ref.ingested_at, sequence: null, type: 'verification',
          label: 'Server receipt · Details unavailable', failed: false, ref });
      }
    }
    timeline.sort((a, b) => (a.at ?? '~').localeCompare(b.at ?? '~'));
    cache = nextCache;
    if (issued.size >= 8) issued.delete(issued.keys().next().value);
    issued.set(id, docs);
    return { project, repo, as_of: timestamp(initial.as_of), task, gaps: [...gaps], ...result,
      documents, checks: [...checks.values()], codex, claude };
  }
  return { list, report, evidence };
}
