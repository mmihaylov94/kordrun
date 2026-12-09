// Progress and stall classification (plan 005 section 5). Pure: no imports, no I/O and no access to the host environment.
// Callers pass verified task records, optional collector observations, thresholds and the evaluation time. Nothing here
// stops, signals or starts any work: a probable stall is advice for the person running the task.
// Collector observations count only as positive activity; their absence is never evidence of a stall.

export const DEFAULT_THRESHOLDS = Object.freeze({
  quiet_minutes: 10,
  long_running_minutes: 15,
  agent_long_running_minutes: 60,
  stall_multiple: 3,
  probable_stall_minutes: 45,
  usage_limit_grace_minutes: 15,
  ci_long_running_minutes: 30,
});
const MINUTE_BOUNDS = Object.freeze({ min: 1, max: 1440 });
export const THRESHOLD_BOUNDS = Object.freeze({
  quiet_minutes: MINUTE_BOUNDS,
  long_running_minutes: MINUTE_BOUNDS,
  agent_long_running_minutes: MINUTE_BOUNDS,
  stall_multiple: Object.freeze({ min: 2, max: 10 }),
  probable_stall_minutes: MINUTE_BOUNDS,
  usage_limit_grace_minutes: MINUTE_BOUNDS,
  ci_long_running_minutes: MINUTE_BOUNDS,
});
export const PROGRESS_STATES = Object.freeze(['idle', 'active', 'quiet', 'long-running', 'waiting-user', 'waiting-ci', 'usage-limit-pause', 'probable-stall']);
export const PROGRESS_REASONS = Object.freeze([
  'no-pending-work', 'user-input-pending', 'usage-limit-declared', 'no-progress-after-usage-reset', 'ci-pending', 'ci-long-running',
  'in-declared-wait', 'wait-past-expected', 'wait-exceeded', 'recent-progress', 'quiet-period', 'no-progress', 'recovered',
  'reclassified-by-declaration',
]);
export const WAIT_KINDS = Object.freeze(['command', 'device', 'agent', 'user', 'ci', 'usage-limit']);
const PAUSE_KINDS = ['user', 'ci', 'usage-limit'];
const WORK_KINDS = ['command', 'device', 'agent'];
const SOURCES = ['record', 'progress', 'collector'];
const TIMESTAMP_SOURCES = ['recorded', 'event', 'received'];
const MINUTE = 60000;
const RANK = { active: 0, 'long-running': 1, 'probable-stall': 2 };
const STOP_ADVICE = 'Check whether the work is still running. Kordrun does not stop processes. If you stop it, continue with `runtime resume <task>`.';
const RECOVERY_ACTIONS = Object.freeze({
  idle: null,
  active: null,
  quiet: 'No action needed yet. Record progress at the next phase change or wait start or end.',
  'long-running': 'Check whether the declared work is still running. Kordrun does not stop processes.',
  'waiting-user': 'Answer the open question, then record the end of the user wait.',
  'waiting-ci': 'Check the CI run, then record the end of the CI wait.',
  'usage-limit-pause': 'Continue after the usage limit resets with `runtime resume <task>`.',
  'probable-stall': STOP_ADVICE,
});

const plain = value => value !== null && typeof value === 'object' && !Array.isArray(value);
function toMs(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime()) ? value.getTime() : null;
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.length) { const parsed = Date.parse(value); return Number.isFinite(parsed) ? parsed : null; }
  return null;
}
const isoOf = ms => new Date(Math.round(ms)).toISOString();
const minutes = ms => Math.round(ms / MINUTE);
const requireTime = (value, label) => {
  const ms = toMs(value);
  if (ms === null) throw new Error(label + ' must be a valid time.');
  return ms;
};

/**
 * Project thresholds (effective.progress.thresholds, or an object holding it under `thresholds`) merged over the defaults.
 * A missing or out-of-range value falls back to its default. Returns { thresholds, source: { <key>: 'default' | 'project' } }.
 */
export function mergeThresholds(project) {
  let values = plain(project) ? project : {};
  if (plain(values.thresholds) && !Object.keys(DEFAULT_THRESHOLDS).some(key => Object.hasOwn(values, key))) values = values.thresholds;
  const thresholds = {}, source = {};
  for (const key of Object.keys(DEFAULT_THRESHOLDS)) {
    const value = values[key], bounds = THRESHOLD_BOUNDS[key];
    if (Number.isSafeInteger(value) && value >= bounds.min && value <= bounds.max) { thresholds[key] = value; source[key] = 'project'; }
    else { thresholds[key] = DEFAULT_THRESHOLDS[key]; source[key] = 'default'; }
  }
  return { thresholds, source };
}
const fullThresholds = value => mergeThresholds(value).thresholds;

/**
 * One observation per task record except progress-state records (the runtime's own evaluations are not activity).
 * { at, source: 'record' | 'progress', kind: <event type>, timestamp_source: 'recorded', sequence }.
 */
export function observationsFromRecords(records) {
  const observations = [];
  for (const record of Array.isArray(records) ? records : []) {
    const type = record?.event?.type;
    const at = toMs(record?.recorded_at);
    if (typeof type !== 'string' || type === 'progress-state' || at === null) continue;
    observations.push({ at: isoOf(at), source: type === 'progress' ? 'progress' : 'record', kind: type, timestamp_source: 'recorded',
      sequence: Number.isSafeInteger(record.sequence) ? record.sequence : null });
  }
  return observations;
}

/**
 * Declared waits from progress records, plus one implicit agent wait per dispatch (closed by its result).
 * { kind, ref, started_at, ended_at|null, expected_minutes|null, expected_source: 'wait'|'command'|null, resets_at|null,
 *   declared_after_fact, implicit, start_sequence, end_sequence|null }. A command wait without its own expected_minutes takes
 * resolvedCommands[ref].expected_minutes (version 2 configurations only) when present.
 */
export function waitsFromRecords(records, { resolvedCommands } = {}) {
  const waits = [], open = new Map(), dispatches = new Map();
  for (const record of Array.isArray(records) ? records : []) {
    const event = record?.event, at = toMs(record?.recorded_at);
    if (!plain(event) || at === null) continue;
    const sequence = Number.isSafeInteger(record.sequence) ? record.sequence : null;
    if (event.type === 'dispatch') {
      const wait = { kind: 'agent', ref: event.dispatch_id ?? null, started_at: isoOf(at), ended_at: null, expected_minutes: null, expected_source: null,
        resets_at: null, declared_after_fact: false, implicit: true, start_sequence: sequence, end_sequence: null };
      dispatches.set(event.dispatch_id, wait);
      waits.push(wait);
    } else if (event.type === 'result') {
      const wait = dispatches.get(event.dispatch_id);
      if (wait && wait.ended_at === null) { wait.ended_at = isoOf(at); wait.end_sequence = sequence; }
    } else if (event.type === 'progress' && plain(event.wait) && WAIT_KINDS.includes(event.wait.kind)) {
      const declared = event.wait, key = declared.kind + '\u0000' + (declared.ref ?? '');
      if (declared.action === 'start') {
        const started = declared.declared_after_fact === true ? toMs(declared.started_at) : null;
        let expected = Number.isSafeInteger(declared.expected_minutes) ? declared.expected_minutes : null;
        let expectedSource = expected === null ? null : 'wait';
        if (expected === null && declared.kind === 'command' && typeof declared.ref === 'string' && plain(resolvedCommands) &&
            Object.hasOwn(resolvedCommands, declared.ref)) {
          const configured = resolvedCommands[declared.ref]?.expected_minutes;
          if (Number.isSafeInteger(configured) && configured >= 1) { expected = configured; expectedSource = 'command'; }
        }
        const wait = { kind: declared.kind, ref: declared.ref ?? null, started_at: isoOf(started ?? at), ended_at: null, expected_minutes: expected,
          expected_source: expectedSource, resets_at: toMs(declared.resets_at) === null ? null : isoOf(toMs(declared.resets_at)),
          declared_after_fact: declared.declared_after_fact === true, implicit: false, start_sequence: sequence, end_sequence: null };
        waits.push(wait);
        // A pause declared after the fact whose reset had already passed is complete: it closes at its own declaration.
        const resets = toMs(declared.resets_at);
        if (wait.declared_after_fact && resets !== null && resets <= at) { wait.ended_at = isoOf(at); wait.end_sequence = sequence; }
        else open.set(key, wait);
      } else if (declared.action === 'end' && open.has(key)) {
        const wait = open.get(key);
        wait.ended_at = isoOf(at); wait.end_sequence = sequence;
        open.delete(key);
      }
    }
  }
  return waits;
}

/**
 * Pending work, phase and start from verified records. Pending: a dispatch without a result, no final outcome recorded
 * for the current scope since the latest follow-up start, or (F001-C1a) a ci or user wait whose start record lies after
 * the current scope's outcome and that has no end record yet (keyed by kind and ref). Waits opened before the outcome, and
 * waits of other kinds, do not keep a completed scope pending; a follow-up start or the scope's outcome clears the set.
 * A task without records has no pending work.
 * { pending, phase, start, pending_at(time) } where pending_at answers for the records recorded at or before that time.
 */
export function taskProgressContext(records) {
  const list = Array.isArray(records) ? records : [];
  const active = new Set(), afterOutcome = new Set();
  let scope = null, outcome = false, phase = null, start = null;
  const timeline = [];
  for (const record of list) {
    const event = record?.event, at = toMs(record?.recorded_at);
    if (!plain(event)) continue;
    if (start === null && at !== null) start = at;
    if (event.type === 'dispatch') active.add(event.dispatch_id);
    else if (event.type === 'result') active.delete(event.dispatch_id);
    else if (event.type === 'follow-up' && event.action === 'start') { scope = event.follow_up_id; outcome = false; afterOutcome.clear(); }
    else if (event.type === 'outcome' && (event.follow_up_id ?? null) === scope) { outcome = true; afterOutcome.clear(); }
    else if (event.type === 'progress') {
      if (typeof event.phase === 'string') phase = event.phase;
      const declared = event.wait;
      if (plain(declared) && WAIT_KINDS.includes(declared.kind)) {
        const key = declared.kind + '\u0000' + (declared.ref ?? '');
        if (declared.action === 'start' && outcome && (declared.kind === 'ci' || declared.kind === 'user')) afterOutcome.add(key);
        else if (declared.action === 'end') afterOutcome.delete(key);
      }
    }
    if (at !== null) timeline.push([at, active.size > 0 || !outcome || afterOutcome.size > 0]);
  }
  const pending = timeline.length ? timeline.at(-1)[1] : false;
  const pendingAt = time => {
    const ms = toMs(time);
    let value = false;
    for (const [at, state] of timeline) { if (at > ms) break; value = state; }
    return value;
  };
  return { pending, phase, start: start === null ? null : isoOf(start), pending_at: pendingAt };
}

function prepareObservations(observations, limit = Infinity) {
  const list = [];
  for (const item of Array.isArray(observations) ? observations : []) {
    const ms = plain(item) ? toMs(item.at) : null;
    if (ms === null || ms > limit) continue;
    list.push({ ms, at: isoOf(ms), source: SOURCES.includes(item.source) ? item.source : 'record', kind: typeof item.kind === 'string' ? item.kind : null,
      timestamp_source: TIMESTAMP_SOURCES.includes(item.timestamp_source) ? item.timestamp_source : 'recorded',
      sequence: Number.isSafeInteger(item.sequence) ? item.sequence : null });
  }
  return list.sort((a, b) => a.ms - b.ms);
}
function prepareWaits(waits) {
  const list = [];
  for (const wait of Array.isArray(waits) ? waits : []) {
    if (!plain(wait) || !WAIT_KINDS.includes(wait.kind)) continue;
    const startMs = toMs(wait.started_at ?? wait.start ?? wait.at);
    if (startMs === null) continue;
    const endValue = wait.ended_at ?? wait.end ?? null;
    const endMs = endValue === null ? null : toMs(endValue);
    const resetsMs = wait.resets_at === undefined || wait.resets_at === null ? null : toMs(wait.resets_at);
    const expected = Number.isFinite(wait.expected_minutes) && wait.expected_minutes > 0 ? wait.expected_minutes : null;
    list.push({ kind: wait.kind, ref: typeof wait.ref === 'string' ? wait.ref : null, startMs, endMs, resetsMs, expected,
      implicit: wait.implicit === true, declaredAfterFact: wait.declared_after_fact === true,
      startSequence: Number.isSafeInteger(wait.start_sequence) ? wait.start_sequence : null });
  }
  return list.sort((a, b) => a.startMs - b.startMs);
}
const lastProgress = observation => observation ? { sequence: observation.sequence, at: observation.at, source: observation.source, timestamp_source: observation.timestamp_source } : null;
const openAt = (wait, ms) => wait.startMs <= ms && (wait.endMs === null || wait.endMs > ms);
const latestStarted = list => list.reduce((best, wait) => (best === null || wait.startMs >= best.startMs ? wait : best), null);
// Expected time E of declared work: commands and devices use the wait's own minutes, then the command's configured minutes
// (already folded in by waitsFromRecords), then long_running_minutes; agents use agent_long_running_minutes.
const expectedMs = (wait, t) => (wait.kind === 'agent' ? t.agent_long_running_minutes : wait.expected ?? t.long_running_minutes) * MINUTE;
const graceMs = t => t.usage_limit_grace_minutes * MINUTE;
// The usage-limit pause ends at the declared reset plus the grace period; without a reset time it lasts until its end record.
const pauseEnd = (wait, t) => (wait.kind === 'usage-limit' && wait.resetsMs !== null ? wait.resetsMs + graceMs(t) : Infinity);
function waitView(wait, nowMs, t) {
  if (!wait) return null;
  const view = { kind: wait.kind, ref: wait.ref, started_at: isoOf(wait.startMs), implicit: wait.implicit, elapsed_ms: Math.max(0, Math.round(nowMs - wait.startMs)) };
  if (WORK_KINDS.includes(wait.kind)) view.expected_minutes = expectedMs(wait, t) / MINUTE;
  if (wait.kind === 'usage-limit') view.resets_at = wait.resetsMs === null ? null : isoOf(wait.resetsMs);
  if (wait.declaredAfterFact) view.declared_after_fact = true;
  return view;
}

/** The precedence rules of plan section 5.2 at one instant, given the last observation at or before it. */
function classifyAt(nowMs, last, waits, pending, t) {
  const since = last ? nowMs - last.ms : Infinity;
  const result = (state, reasonCode, wait = null, extra = {}) => ({ state, reason_code: reasonCode, wait, since, last, ...extra });
  if (!pending) return result('idle', 'no-pending-work');
  const open = waits.filter(wait => openAt(wait, nowMs));
  const user = latestStarted(open.filter(wait => wait.kind === 'user'));
  if (user) return result('waiting-user', 'user-input-pending', user);
  const usage = latestStarted(open.filter(wait => wait.kind === 'usage-limit'));
  if (usage) {
    if (usage.resetsMs === null) return result('usage-limit-pause', 'usage-limit-declared', usage);
    const boundary = usage.resetsMs + graceMs(t);
    if (nowMs < boundary) return result('usage-limit-pause', 'usage-limit-declared', usage, { boundary });
    if (!last || last.ms < boundary) return result('probable-stall', 'no-progress-after-usage-reset', usage, { boundary });
    // Progress resumed after the reset: the pause is over and the remaining rules apply.
  }
  // F001-C1b: the latest-started open CI wait decides, as for user and usage-limit waits.
  const ci = latestStarted(open.filter(wait => wait.kind === 'ci'));
  if (ci) {
    const elapsed = nowMs - ci.startMs, limit = t.ci_long_running_minutes * MINUTE;
    return elapsed <= limit ? result('waiting-ci', 'ci-pending', ci, { elapsed, limit }) : result('long-running', 'ci-long-running', ci, { elapsed, limit });
  }
  const work = open.filter(wait => WORK_KINDS.includes(wait.kind));
  if (work.length) {
    // The most benign open wait decides: one declared piece of work inside its expected time explains the silence.
    let best = null;
    for (const wait of work) {
      const expected = expectedMs(wait, t), elapsed = nowMs - wait.startMs;
      let state, code;
      if (elapsed <= expected) { state = 'active'; code = 'in-declared-wait'; }
      else if (elapsed <= expected * t.stall_multiple) { state = 'long-running'; code = 'wait-past-expected'; }
      else if (since > t.probable_stall_minutes * MINUTE) { state = 'probable-stall'; code = 'wait-exceeded'; }
      else { state = 'long-running'; code = 'wait-past-expected'; }
      if (best === null || RANK[state] < RANK[best.state]) best = { state, code, wait, expected, elapsed };
    }
    return result(best.state, best.code, best.wait, { expected: best.expected, elapsed: best.elapsed });
  }
  if (since <= t.quiet_minutes * MINUTE) return result('active', 'recent-progress');
  if (since <= t.probable_stall_minutes * MINUTE) return result('quiet', 'quiet-period');
  return result('probable-stall', 'no-progress');
}
function reasonText(c, t) {
  const kind = c.wait?.kind;
  const silent = c.since === Infinity ? 'nothing was observed' : 'nothing was observed for ' + minutes(c.since) + ' minutes';
  switch (c.reason_code) {
    case 'no-pending-work': return 'No pending work: no dispatch is awaiting its result, a final outcome is recorded for the current scope and no CI or user wait opened after the outcome is open.';
    case 'user-input-pending': return 'A declared user wait is open.';
    case 'usage-limit-declared': return 'A declared usage-limit wait is open' +
      (c.boundary === undefined ? ' without a declared reset time.' : ' until ' + isoOf(c.boundary) + ' (reset plus ' + t.usage_limit_grace_minutes + ' minutes grace).');
    case 'no-progress-after-usage-reset': return 'Nothing was observed since the declared usage-limit reset plus ' + t.usage_limit_grace_minutes + ' minutes grace (' + isoOf(c.boundary) + ').';
    case 'ci-pending': return 'A declared CI wait has been open for ' + minutes(c.elapsed) + ' minutes (long running after ' + t.ci_long_running_minutes + ').';
    case 'ci-long-running': return 'The declared CI wait has been open for ' + minutes(c.elapsed) + ' minutes, beyond ' + t.ci_long_running_minutes + '; CI waits are never classified as stalls.';
    case 'in-declared-wait': return 'Inside a declared ' + kind + ' wait (' + minutes(c.elapsed) + ' of ' + minutes(c.expected) + ' expected minutes).';
    case 'wait-past-expected': return 'The declared ' + kind + ' wait has run ' + minutes(c.elapsed) + ' minutes, past the expected ' + minutes(c.expected) + '.';
    case 'wait-exceeded': return 'The declared ' + kind + ' wait has run ' + minutes(c.elapsed) + ' minutes, beyond ' + t.stall_multiple + ' times the expected ' +
      minutes(c.expected) + ', and ' + silent + ' (probable stall after ' + t.probable_stall_minutes + ').';
    case 'recent-progress': return 'Progress was observed ' + minutes(c.since) + ' minutes ago (quiet after ' + t.quiet_minutes + ').';
    case 'quiet-period': return 'No progress was observed for ' + minutes(c.since) + ' minutes (quiet after ' + t.quiet_minutes + ', probable stall after ' + t.probable_stall_minutes + ').';
    case 'no-progress': return 'No progress: ' + silent + ' (probable stall after ' + t.probable_stall_minutes + ').';
    default: return c.reason_code;
  }
}

/**
 * Live classification at `now` (plan section 5.2, first match wins). `pending` defaults to true; `thresholds` may be partial
 * (merged over the defaults); `collector` is reported back only and never changes the classification.
 * Returns { state, reason_code, reason, recovery_action, open_wait, last_progress, collector }.
 */
export function classifyProgress({ now, observations = [], waits = [], pending = true, thresholds, collector = null } = {}) {
  const nowMs = requireTime(now, 'now');
  const t = fullThresholds(thresholds);
  const seen = prepareObservations(observations, nowMs);
  const c = classifyAt(nowMs, seen.at(-1) ?? null, prepareWaits(waits), pending !== false, t);
  return { state: c.state, reason_code: c.reason_code, reason: reasonText(c, t), recovery_action: RECOVERY_ACTIONS[c.state],
    open_wait: waitView(c.wait, nowMs, t), last_progress: lastProgress(c.last), collector };
}

function union(intervals) {
  const sorted = intervals.filter(([a, b]) => b > a).map(([a, b]) => [a, b]).sort((x, y) => x[0] - y[0]);
  const merged = [];
  for (const [a, b] of sorted) {
    const last = merged.at(-1);
    if (last && a <= last[1]) last[1] = Math.max(last[1], b); else merged.push([a, b]);
  }
  return merged;
}
function subtract(base, cuts) {
  let result = base.map(([a, b]) => [a, b]);
  for (const [c0, c1] of cuts) {
    const next = [];
    for (const [a, b] of result) {
      if (c1 <= a || c0 >= b) { next.push([a, b]); continue; }
      if (c0 > a) next.push([a, c0]);
      if (c1 < b) next.push([c1, b]);
    }
    result = next;
  }
  return result;
}
const total = intervals => intervals.reduce((sum, [a, b]) => sum + (b - a), 0);

/**
 * Measures over [start, end] (plan section 5.4). Overlaps are assigned wait, then declared work, then activity, so
 * elapsed_ms = wait_ms + declared_work_ms + observed_activity_ms + unobserved_ms with every part at least zero.
 * Usage-limit waits with a reset count as waiting up to the reset plus graceMs (default: the default grace).
 */
export function progressMeasures({ start, end, observations = [], waits = [], quietMs = DEFAULT_THRESHOLDS.quiet_minutes * MINUTE, graceMs: grace } = {}) {
  const from = toMs(start), to = toMs(end);
  if (from === null || to === null || to <= from) return { elapsed_ms: 0, wait_ms: 0, declared_work_ms: 0, observed_activity_ms: 0, unobserved_ms: 0 };
  const t = { ...DEFAULT_THRESHOLDS };
  if (Number.isFinite(grace) && grace >= 0) t.usage_limit_grace_minutes = grace / MINUTE;
  const clip = (a, b) => [Math.max(a, from), Math.min(b, to)];
  const prepared = prepareWaits(waits);
  const pauses = union(prepared.filter(wait => PAUSE_KINDS.includes(wait.kind))
    .map(wait => clip(wait.startMs, Math.min(wait.endMs ?? to, pauseEnd(wait, t)))));
  const work = subtract(union(prepared.filter(wait => WORK_KINDS.includes(wait.kind)).map(wait => clip(wait.startMs, wait.endMs ?? to))), pauses);
  const seen = prepareObservations(observations).map(item => item.ms);
  const quiet = Number.isFinite(quietMs) && quietMs >= 0 ? quietMs : DEFAULT_THRESHOLDS.quiet_minutes * MINUTE;
  const gaps = [];
  for (let index = 0; index + 1 < seen.length; index++) {
    if (seen[index + 1] - seen[index] <= quiet) gaps.push(clip(seen[index], seen[index + 1]));
  }
  const activity = subtract(subtract(union(gaps), pauses), work);
  const elapsed = Math.round(to - from), waitMs = Math.round(total(pauses)), workMs = Math.round(total(work)), activityMs = Math.round(total(activity));
  return { elapsed_ms: elapsed, wait_ms: waitMs, declared_work_ms: workMs, observed_activity_ms: activityMs,
    unobserved_ms: Math.max(0, elapsed - waitMs - workMs - activityMs) };
}

/**
 * Silences after `from` that ended with a later observation at or before `to`, during which the classifier would have
 * reported probable-stall (outside user, CI and usage-limit waits, outside declared work below the stall multiple, and with
 * nothing observed for longer than the probable-stall threshold). The silence still running at `to` is the current state,
 * not a gap. `pending` is a boolean or a function of time. Returns [{ interval: {from, to}, last_progress, reason_code }].
 */
export function detectGaps({ observations = [], waits = [], thresholds, from, to, pending = true } = {}) {
  const t = fullThresholds(thresholds);
  const toLimit = toMs(to) ?? Infinity;
  const fromMs = from === undefined || from === null ? -Infinity : requireTime(from, 'The gap start');
  const seen = prepareObservations(observations, toLimit);
  const prepared = prepareWaits(waits);
  const pendingAt = typeof pending === 'function' ? pending : () => pending !== false;
  const stallAfter = t.probable_stall_minutes * MINUTE;
  const gaps = [];
  for (let index = 0; index + 1 < seen.length; index++) {
    const last = seen[index], next = seen[index + 1];
    if (next.ms <= last.ms || next.ms <= fromMs) continue;
    // Records are observations, so the pending state cannot change inside a silence.
    if (!pendingAt(last.ms)) continue;
    const low = Math.max(last.ms, fromMs);
    const relevant = prepared.filter(wait => wait.startMs < next.ms && (wait.endMs === null || wait.endMs > low));
    const points = new Set([low, next.ms, last.ms + stallAfter]);
    for (const wait of relevant) {
      const expected = expectedMs(wait, t);
      for (const point of [wait.startMs, wait.endMs, pauseEnd(wait, t), wait.startMs + expected, wait.startMs + expected * t.stall_multiple,
        wait.startMs + t.ci_long_running_minutes * MINUTE]) {
        if (point !== null && Number.isFinite(point) && point > low && point < next.ms) points.add(point);
      }
    }
    const sorted = [...points].filter(point => point >= low && point <= next.ms).sort((a, b) => a - b);
    let current = null;
    for (let k = 0; k + 1 < sorted.length; k++) {
      const a = sorted[k], b = sorted[k + 1];
      if (b <= a) continue;
      const c = classifyAt(a + (b - a) / 2, last, relevant, true, t);
      if (c.state !== 'probable-stall') { current = null; continue; }
      if (current && current.to === a) current.to = b;
      else { current = { from: a, to: b, last_progress: lastProgress(last), reason_code: c.reason_code }; gaps.push(current); }
    }
  }
  return gaps.map(gap => ({ interval: { from: isoOf(gap.from), to: isoOf(gap.to) }, last_progress: gap.last_progress, reason_code: gap.reason_code }));
}

const openKeys = (prepared, ms) => prepared.filter(wait => openAt(wait, ms)).map(wait => wait.kind + '\u0000' + (wait.ref ?? '')).sort().join('\u0001');
function stallInterval(event) {
  if (plain(event.interval)) return [toMs(event.interval.from), toMs(event.interval.to)];
  const detected = toMs(event.detected_at);
  return [toMs(event.last_progress?.at) ?? detected, detected];
}

/**
 * The progress-state events to append at `now` (plan section 5.5), in order:
 * 1. a reclassification (state usage-limit-pause, reason reclassified-by-declaration, supersedes) for each recorded
 *    probable stall overlapped by a usage-limit wait declared after the fact and recorded after that stall;
 * 2. one probable-stall per gap since the last progress-state (detected_after_fact, interval, detected_at = now);
 * 3. the current state, `recovered` when it is active after a probable stall. It is appended when anything was appended
 *    above, when no state was recorded yet, or when the state, reason code or set of open waits changed.
 * Events carry no session IDs, agent IDs or models. `thresholds` are merged; `thresholdsSource` defaults to the merge.
 */
export function planProgressRecords({ records = [], observations, waits, thresholds, thresholdsSource, now, collector = 'unavailable' } = {}) {
  const nowMs = requireTime(now, 'now');
  const merged = mergeThresholds(thresholds);
  const t = merged.thresholds;
  const sourceOf = plain(thresholdsSource) ? Object.fromEntries(Object.keys(DEFAULT_THRESHOLDS).map(key => [key, thresholdsSource[key] === 'project' ? 'project' : 'default'])) : merged.source;
  const observed = observations ?? observationsFromRecords(records);
  const declared = waits ?? waitsFromRecords(records);
  const prepared = prepareWaits(declared);
  const context = taskProgressContext(records);
  const states = records.filter(record => record?.event?.type === 'progress-state');
  const lastState = states.at(-1) ?? null;
  const status = ['available', 'unbound', 'unavailable'].includes(collector) ? collector : 'unavailable';
  const measures = progressMeasures({ start: context.start ?? isoOf(nowMs), end: isoOf(nowMs), observations: observed, waits: declared,
    quietMs: t.quiet_minutes * MINUTE, graceMs: graceMs(t) });
  const events = [];
  let previous = lastState?.event.state ?? null;
  const push = fields => {
    const event = { type: 'progress-state', state: fields.state, previous_state: previous, phase: fields.phase ?? context.phase ?? null,
      reason_code: fields.reason_code, reason: fields.reason, recovery_action: RECOVERY_ACTIONS[fields.state],
      last_progress: fields.last_progress ?? null, interval: fields.interval ?? null, detected_at: isoOf(nowMs),
      detected_after_fact: fields.detected_after_fact === true, supersedes: fields.supersedes ?? null,
      thresholds: { ...t }, thresholds_source: { ...sourceOf }, collector: status, measures: { ...measures } };
    events.push(event);
    previous = event.state;
  };
  // 1. Reclassification of recorded stalls by usage-limit waits declared after the fact.
  const superseded = new Set(states.map(record => record.event.supersedes).filter(Number.isSafeInteger));
  for (const stall of states) {
    if (stall.event.state !== 'probable-stall' || superseded.has(stall.sequence)) continue;
    const [stallFrom, stallTo] = stallInterval(stall.event);
    if (stallFrom === null || stallTo === null) continue;
    const overlapping = prepared.find(wait => wait.kind === 'usage-limit' && wait.declaredAfterFact &&
      (wait.startSequence === null || !Number.isSafeInteger(stall.sequence) || wait.startSequence > stall.sequence) &&
      Math.max(wait.startMs, stallFrom) < Math.min(wait.endMs ?? nowMs, pauseEnd(wait, t), stallTo === stallFrom ? stallTo + 1 : stallTo));
    if (!overlapping) continue;
    push({ state: 'usage-limit-pause', reason_code: 'reclassified-by-declaration', phase: stall.event.phase,
      reason: 'A usage-limit wait declared after the fact (starting ' + isoOf(overlapping.startMs) + ') overlaps the probable stall recorded in record ' +
        stall.sequence + '; that period is reclassified as a usage-limit pause. The earlier record is unchanged.',
      last_progress: stall.event.last_progress, interval: { from: isoOf(stallFrom), to: isoOf(stallTo) }, detected_after_fact: true, supersedes: stall.sequence });
    superseded.add(stall.sequence);
  }
  // 2. Gaps since the last progress-state; a live probable stall already recorded for the same silence is not repeated.
  // Without a recorded state, gaps are searched only from the task's first progress record (the point where it started
  // declaring waits); earlier history had no declared waits, so its silences are not attributed after the fact.
  const firstProgress = records.find(record => record?.event?.type === 'progress');
  const from = lastState ? toMs(lastState.event.detected_at) : firstProgress ? toMs(firstProgress.recorded_at) : nowMs;
  const liveStall = lastState && lastState.event.state === 'probable-stall' && !lastState.event.detected_after_fact ? lastState.event.last_progress?.at ?? null : null;
  for (const gap of detectGaps({ observations: observed, waits: declared, thresholds: t, from, to: isoOf(nowMs), pending: context.pending_at })) {
    if (liveStall !== null && gap.last_progress?.at === liveStall) continue;
    push({ state: 'probable-stall', reason_code: gap.reason_code, last_progress: gap.last_progress, interval: gap.interval, detected_after_fact: true,
      reason: 'Detected after the fact: nothing was observed between ' + gap.interval.from + ' and ' + gap.interval.to + ' outside declared waits ' +
        '(probable stall after ' + t.probable_stall_minutes + ' minutes without progress).' });
  }
  // 3. The current state.
  const live = classifyProgress({ now: isoOf(nowMs), observations: observed, waits: declared, pending: context.pending, thresholds: t });
  const recovered = live.state === 'active' && previous === 'probable-stall';
  const reasonCode = recovered ? 'recovered' : live.reason_code;
  // A recorded recovery stays current while progress continues (active / recent-progress is the same state).
  const sameReason = lastState !== null && (lastState.event.reason_code === reasonCode ||
    (lastState.event.reason_code === 'recovered' && live.state === 'active' && reasonCode === 'recent-progress'));
  const changed = events.length > 0 || lastState === null || lastState.event.state !== live.state || !sameReason ||
    openKeys(prepared, toMs(lastState.event.detected_at)) !== openKeys(prepared, nowMs);
  if (changed) {
    push({ state: live.state, reason_code: reasonCode, last_progress: live.last_progress,
      reason: recovered ? 'Progress resumed after a probable stall. ' + live.reason : live.reason });
  }
  return events;
}
