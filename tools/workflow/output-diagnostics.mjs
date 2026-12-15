// Structured output digest for verify run (issue #22 repair round 4, R1). Independent of the scrubbed output tail and its
// leak withholding: it streams every stdout/stderr chunk of one command, scrubs each line, and keeps only validated,
// non-free-form facts: extractor ids, counts, a rounded duration, closed-set failure categories and repository-relative
// file locations that pass the path safety rules. It never stores test titles, messages, stack text, actual/expected values,
// absolute paths, environment values or any other free text. The digest is advisory: it never decides pass or fail.
//
// Extension point (the extractor contract for authors): a build system is supported by adding an extractor to
// DEFAULT_EXTRACTORS (or passing `extractors`). An extractor is { id, init() -> state, line(state, text), result(state) -> partial }.
// line() receives every scrubbed, cleaned line of one stream; result() returns
//   { matched: boolean,
//     blocks: [{ counts: {tests?, passed?, failed?, cancelled?, skipped?, todo?}, duration_ms: number | null }],
//     failures: [{ category, location: raw "path:line[:col]" text | {file, line, column} | null, frames: [raw text] }] }
// where `frames` lists candidate stack-frame locations ("path:line[:col]" texts) in order; the first that passes the path
// rules becomes `frame`. Optional counters on the arrays: `blocks.extra` (summary blocks dropped beyond MAX_BLOCKS) and
// `failures.extra` (failures dropped beyond MAX_FAILURES); both set the matching *_truncated flag. An extractor should keep at
// most MAX_BLOCKS blocks and a little over MAX_FAILURES failures (pushBlock and the close helpers below do this).
// The digest validates everything an extractor returns (counts, categories and paths) before it keeps it.
// No dependencies beyond node built-ins.

const MAX_LINE_BYTES = 8 * 1024;
const MAX_FAILURES = 50;
/** Summary blocks kept per digest (N2): memory stays bounded; counts are summed over the kept blocks only. */
const MAX_BLOCKS = 1000;
/** Keep one complete summary block, or count it in blocks.extra beyond MAX_BLOCKS. */
function pushBlock(state, block) {
  if (state.blocks.length < MAX_BLOCKS) state.blocks.push(block);
  else state.blocks.extra = (state.blocks.extra ?? 0) + 1;
}
const MAX_PATH = 200;
const COUNT_KEYS = ['tests', 'passed', 'failed', 'cancelled', 'skipped', 'todo'];
export const CATEGORIES = Object.freeze(['assertion', 'timeout', 'cancelled', 'uncaught-exception', 'unhandled-rejection', 'hook', 'subtests', 'error', 'unknown']);
const NODE_FAILURE_TYPES = { testTimeoutFailure: 'timeout', cancelledByParent: 'cancelled', uncaughtException: 'uncaught-exception', unhandledRejection: 'unhandled-rejection',
  hookFailure: 'hook', subtestsFailed: 'subtests' };
const SAFE_PATH = /^[A-Za-z0-9_][A-Za-z0-9._-]*(\/[A-Za-z0-9_][A-Za-z0-9._-]*)*$/;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;?]*[ -/]*[@-~]|\u001b\][^\u0007\u001b]*(?:\u0007|\u001b\\)|\u001b[@-Z\\-_]/g;
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b-\u001f\u007f]/g;

/** A node:test failure type and whether an assertion error was seen -> a closed-set category. */
export function nodeCategory(failureType, assertion) {
  if (failureType === null || failureType === undefined) return assertion ? 'assertion' : 'unknown';
  if (failureType === 'testCodeFailure') return assertion ? 'assertion' : 'error';
  return NODE_FAILURE_TYPES[failureType] ?? 'unknown';
}
/** The trailing "path:line[:col]" of a text, or null (no validation; the digest validates). */
function splitLocation(text) {
  const match = String(text).trim().replace(/^['"(]+|['")]+$/g, '').match(/^(.+?):(\d+)(?::(\d+))?$/);
  return match ? { path: match[1], line: match[2], column: match[3] ?? null } : null;
}
/** Candidate locations of one stack-frame line: "at fn (loc)", "at loc", or a bare "fn (loc)" / "loc" (TAP stack). */
function frameCandidates(text) {
  const trimmed = text.trim().replace(/^at\s+/, '');
  const inner = trimmed.match(/\(([^()]+:\d+(?::\d+)?)\)\s*$/);
  if (inner) return [inner[1]];
  return /:\d+(?::\d+)?$/.test(trimmed) && !/\s/.test(trimmed) ? [trimmed] : [];
}
const number = text => { const value = Number(text); return Number.isFinite(value) ? value : null; };

// ---------------------------------------------------------------------------------------------------------
// Extractors

/** node:test spec reporter: the ℹ summary block and the "✖ failing tests:" section ("test at <loc>" blocks). */
const nodeTest = {
  id: 'node-test',
  init: () => ({ matched: false, block: null, blocks: [], failing: false, current: null, failures: [] }),
  line(state, text) {
    // N4: summary lines start at column 0; an indented copy (a child run's output inside a failure's details) is ignored.
    const summary = text.match(/^ℹ (tests|suites|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)\s*$/);
    if (summary) {
      state.matched = true;
      if (state.failing) { closeNode(state); state.failing = false; }
      const key = { tests: 'tests', pass: 'passed', fail: 'failed', cancelled: 'cancelled', skipped: 'skipped', todo: 'todo' }[summary[1]];
      state.block ??= { counts: {}, duration_ms: null };
      if (summary[1] === 'duration_ms') {
        state.block.duration_ms = number(summary[2]);
        pushBlock(state, state.block);
        state.block = null;
      } else if (key) state.block.counts[key] = number(summary[2]);
      return;
    }
    if (/^\s*✖ failing tests:\s*$/.test(text)) { state.matched = true; closeNode(state); state.failing = true; return; }
    if (!state.failing) return;
    const start = text.match(/^\s*test at (.+)$/);
    if (start) { closeNode(state); state.current = { location: start[1], failureType: null, assertion: false, frame: null }; return; }
    const current = state.current;
    if (!current) return;
    const type = text.match(/failureType:\s*'([A-Za-z]+)'/);
    if (type && current.failureType === null) current.failureType = type[1];
    if (/ERR_ASSERTION|AssertionError/.test(text)) current.assertion = true;
    if (/^\s*at\s/.test(text)) current.frames = [...(current.frames ?? []), ...frameCandidates(text)].slice(0, 20);
  },
  result(state) {
    closeNode(state);
    return { matched: state.matched, blocks: state.blocks, failures: state.failures };
  },
};
function closeNode(state) {
  const current = state.current;
  if (!current) return;
  state.current = null;
  if (state.failures.length > MAX_FAILURES) { state.failures.extra = (state.failures.extra ?? 0) + 1; return; }
  state.failures.push({ category: nodeCategory(current.failureType, current.assertion), location: current.location, frames: current.frames ?? [] });
}

/** TAP (node:test tap reporter and other TAP producers): "# key N" counts and "not ok" with the following YAML block. */
const tap = {
  id: 'tap',
  init: () => ({ matched: false, block: null, blocks: [], current: null, failures: [], inYaml: false }),
  line(state, text) {
    // N4: TAP plan comments start at column 0; indented (subtest) copies are ignored.
    const count = text.match(/^# (tests|pass|fail|cancelled|skipped|todo|duration_ms) (\d+(?:\.\d+)?)\s*$/);
    if (count) {
      state.matched = true;
      closeTap(state);
      const key = { tests: 'tests', pass: 'passed', fail: 'failed', cancelled: 'cancelled', skipped: 'skipped', todo: 'todo' }[count[1]];
      state.block ??= { counts: {}, duration_ms: null };
      if (count[1] === 'duration_ms') { state.block.duration_ms = number(count[2]); pushBlock(state, state.block); state.block = null; } else state.block.counts[key] = number(count[2]);
      return;
    }
    if (/^\s*not ok\b/.test(text)) {
      state.matched = true;
      closeTap(state);
      state.current = { location: null, failureType: null, assertion: false, frames: [] };
      state.inYaml = false;
      return;
    }
    if (/^\s*ok\b/.test(text)) { closeTap(state); return; }
    const current = state.current;
    if (!current) return;
    if (/^\s*---\s*$/.test(text)) { state.inYaml = true; return; }
    if (/^\s*\.\.\.\s*$/.test(text)) { state.inYaml = false; closeTap(state); return; }
    if (!state.inYaml) return;
    const location = text.match(/^\s*location:\s*(.+)$/);
    if (location && current.location === null) current.location = location[1];
    const type = text.match(/^\s*failureType:\s*'?([A-Za-z]+)'?\s*$/);
    if (type && current.failureType === null) current.failureType = type[1];
    if (/ERR_ASSERTION|AssertionError/.test(text)) current.assertion = true;
    if (current.frames.length < 20) current.frames.push(...frameCandidates(text));
  },
  result(state) { closeTap(state); return { matched: state.matched, blocks: state.blocks, failures: state.failures }; },
};
function closeTap(state) {
  const current = state.current;
  if (!current) return;
  state.current = null;
  state.inYaml = false;
  if (state.failures.length > MAX_FAILURES) { state.failures.extra = (state.failures.extra ?? 0) + 1; return; }
  state.failures.push({ category: nodeCategory(current.failureType, current.assertion), location: current.location, frames: current.frames });
}

/** pytest: the final "== N failed, M passed ... in Xs ==" line and the file of each "FAILED|ERROR <path>::..." line. */
const pytest = {
  id: 'pytest',
  init: () => ({ matched: false, blocks: [], failures: [] }),
  line(state, text) {
    const failed = text.match(/^\s*(FAILED|ERROR) ([^\s:]+)::/);
    if (failed) {
      state.matched = true;
      if (state.failures.length > MAX_FAILURES) { state.failures.extra = (state.failures.extra ?? 0) + 1; return; }
      // Only the file is kept; the test name and the message are discarded.
      state.failures.push({ category: failed[1] === 'ERROR' ? 'error' : 'unknown', location: { file: failed[2], line: null, column: null }, frames: [] });
      return;
    }
    const final = text.match(/^\s*=+ (.+) in (\d+(?:\.\d+)?)s\b.*=+\s*$/);
    if (!final) return;
    const parts = [...final[1].matchAll(/(\d+) (failed|passed|skipped|errors?|xfailed|xpassed|deselected|warnings?)/g)];
    if (!parts.length) return;
    state.matched = true;
    const value = name => parts.filter(item => item[2] === name || (name === 'error' && item[2] === 'errors')).reduce((sum, item) => sum + Number(item[1]), 0);
    const seen = name => parts.some(item => item[2] === name || (name === 'error' && item[2] === 'errors'));
    const counts = {};
    if (seen('passed') || seen('xpassed')) counts.passed = value('passed') + value('xpassed');
    if (seen('failed') || seen('error')) counts.failed = value('failed') + value('error');
    if (seen('skipped') || seen('xfailed')) counts.skipped = value('skipped') + value('xfailed');
    counts.tests = (counts.passed ?? 0) + (counts.failed ?? 0) + (counts.skipped ?? 0);
    pushBlock(state, { counts, duration_ms: number(final[2]) === null ? null : number(final[2]) * 1000 });
  },
  result(state) { return { matched: state.matched, blocks: state.blocks, failures: state.failures }; },
};

/** JUnit-style summaries, counts only: Maven Surefire's "Tests run: N, Failures: F, Errors: E, Skipped: S" after "Results:", and Gradle's "N tests completed, F failed, S skipped". */
const junitSummary = {
  id: 'junit-summary',
  init: () => ({ matched: false, blocks: [], afterResults: false }),
  line(state, text) {
    const plain = text.replace(/^\s*\[(?:INFO|WARNING|ERROR)\]\s*/, '');
    if (/^\s*Results\s*:\s*$/.test(plain)) { state.afterResults = true; return; }
    if (state.afterResults) {
      const maven = plain.match(/^\s*Tests run: (\d+), Failures: (\d+), Errors: (\d+), Skipped: (\d+)/);
      if (maven) {
        state.matched = true;
        state.afterResults = false;
        const [run, failures, errors, skipped] = maven.slice(1).map(Number);
        pushBlock(state, { counts: { tests: run, failed: failures + errors, skipped, passed: Math.max(0, run - failures - errors - skipped) }, duration_ms: null });
        return;
      }
    }
    const gradle = plain.match(/^\s*(\d+) tests? completed(?:, (\d+) failed)?(?:, (\d+) skipped)?\s*$/);
    if (gradle) {
      state.matched = true;
      const run = Number(gradle[1]), failed = Number(gradle[2] ?? 0), skipped = Number(gradle[3] ?? 0);
      pushBlock(state, { counts: { tests: run, failed, skipped, passed: Math.max(0, run - failed - skipped) }, duration_ms: null });
    }
  },
  result(state) { return { matched: state.matched, blocks: state.blocks, failures: [] }; },
};

/** The default extractor registry. Support another build system by adding an extractor here; nothing else changes. */
export const DEFAULT_EXTRACTORS = Object.freeze([nodeTest, tap, pytest, junitSummary]);

// ---------------------------------------------------------------------------------------------------------
// The digest

/**
 * createOutputDiagnostics({ root, scrub, residual, leaks, isRepoFile, extractors }) -> { push(stream, chunk), finish() }.
 * scrub(text) -> text and residual(text) -> boolean: the run's scrubber. leaks(text) -> array|boolean: absolute-path and
 * machine-value detection (leakPointers against the root). isRepoFile(rel) -> boolean: a regular file whose realpath is
 * inside the repository root. root is accepted for symmetry with the scrubber and is never stored.
 */
export function createOutputDiagnostics({ root, scrub, residual, leaks, isRepoFile, extractors = DEFAULT_EXTRACTORS }) {
  void root;
  const streams = new Map();
  let linesSkipped = 0;
  const repoCache = new Map();
  const streamOf = name => {
    if (!streams.has(name)) streams.set(name, { pending: [], bytes: 0, overlong: false, states: extractors.map(extractor => ({ extractor, state: extractor.init() })) });
    return streams.get(name);
  };
  const clean = buffer => buffer.toString('utf8').replace(/\r/g, '').replace(ANSI, '').replace(/\t/g, ' ').replace(CONTROL, '');
  const feed = (entry, buffer) => {
    let text = clean(buffer);
    try { text = typeof scrub === 'function' ? scrub(text) : text; } catch { linesSkipped++; return; }
    for (const item of entry.states) { try { item.extractor.line(item.state, text); } catch { /* an extractor error never stops the run */ } }
  };
  const endLine = entry => {
    if (entry.overlong) { linesSkipped++; entry.overlong = false; } else feed(entry, Buffer.concat(entry.pending));
    entry.pending = []; entry.bytes = 0;
  };
  /** A repository-relative path that passes every safety rule, or null. */
  function safePath(raw) {
    if (typeof raw !== 'string') return null;
    let path = raw.trim().replace(/^['"]+|['"]+$/g, '');
    path = path.replace(/^file:\/\/\/?<repo>[\\/]/, '').replace(/^<repo>[\\/]/, '');
    path = path.replaceAll('\\', '/');
    if (path.length === 0 || path.length > MAX_PATH || !SAFE_PATH.test(path) || path.split('/').some(segment => segment === '..' || segment === '.')) return null;
    try {
      const leaked = typeof leaks === 'function' ? leaks(path) : false;
      if (Array.isArray(leaked) ? leaked.length > 0 : Boolean(leaked)) return null;
      if (typeof residual === 'function' && residual(path)) return null;
    } catch { return null; }
    if (!repoCache.has(path)) {
      let ok = false;
      try { ok = typeof isRepoFile === 'function' && isRepoFile(path) === true; } catch { ok = false; }
      if (repoCache.size < 1000) repoCache.set(path, ok); else return ok ? path : null;
    }
    return repoCache.get(path) ? path : null;
  }
  const position = value => { const n = Number(value); return Number.isSafeInteger(n) && n > 0 ? n : null; };
  function location(raw) {
    if (raw === null || raw === undefined) return null;
    const parts = typeof raw === 'object' ? { path: raw.file, line: raw.line, column: raw.column } : splitLocation(raw);
    if (!parts) return null;
    const file = safePath(parts.path);
    return file ? { file, line: position(parts.line), column: position(parts.column) } : null;
  }
  const frameOf = frames => {
    for (const candidate of frames ?? []) {
      const parts = splitLocation(candidate);
      if (!parts || /(^|[\\/])node_modules([\\/]|$)/.test(parts.path)) continue;
      const found = location(candidate);
      if (found) return found;
    }
    return null;
  };
  return {
    push(stream, chunk) {
      if (stream !== 'stdout' && stream !== 'stderr') return;
      const entry = streamOf(stream);
      let buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk ?? ''), 'utf8');
      for (;;) {
        const newline = buffer.indexOf(0x0a);
        const part = newline === -1 ? buffer : buffer.subarray(0, newline);
        if (!entry.overlong) {
          if (entry.bytes + part.length > MAX_LINE_BYTES) { entry.overlong = true; entry.pending = []; entry.bytes = 0; } else if (part.length) { entry.pending.push(Buffer.from(part)); entry.bytes += part.length; }
        }
        if (newline === -1) break;
        endLine(entry);
        buffer = buffer.subarray(newline + 1);
      }
    },
    finish() {
      const formats = [], blocks = [], failures = [];
      let extra = 0, blocksDropped = 0;
      for (const entry of streams.values()) {
        if (entry.bytes || entry.overlong) endLine(entry);
        for (const { extractor, state } of entry.states) {
          let partial;
          try { partial = extractor.result(state); } catch { continue; }
          if (!partial?.matched) continue;
          if (!formats.includes(extractor.id)) formats.push(extractor.id);
          blocksDropped += Number.isSafeInteger(partial.blocks?.extra) ? partial.blocks.extra : 0;
          for (const block of Array.isArray(partial.blocks) ? partial.blocks : []) { if (blocks.length < MAX_BLOCKS) blocks.push(block); else blocksDropped++; }
          extra += Number.isSafeInteger(partial.failures?.extra) ? partial.failures.extra : 0;
          for (const failure of Array.isArray(partial.failures) ? partial.failures : []) failures.push({ format: extractor.id, failure });
        }
      }
      let counts = null, duration = null;
      for (const block of blocks) {
        for (const key of COUNT_KEYS) {
          const value = block?.counts?.[key];
          if (!Number.isSafeInteger(value) || value < 0) continue;
          counts ??= Object.fromEntries(COUNT_KEYS.map(name => [name, null]));
          counts[key] = (counts[key] ?? 0) + value;
          if (!Number.isSafeInteger(counts[key])) counts[key] = null;
        }
        const ms = block?.duration_ms;
        if (Number.isFinite(ms) && ms >= 0) duration = (duration ?? 0) + ms;
      }
      if (counts === null && blocks.length) counts = Object.fromEntries(COUNT_KEYS.map(name => [name, null]));
      const kept = failures.slice(0, MAX_FAILURES).map(({ format, failure }) => ({
        format, category: CATEGORIES.includes(failure?.category) ? failure.category : 'unknown',
        location: location(failure?.location ?? null), frame: frameOf(failure?.frames),
      }));
      return { schema: 1, formats, counts, duration_ms: duration === null ? null : Math.round(duration), summaries: blocks.length,
        summaries_truncated: blocksDropped > 0, failures: kept, failures_truncated: failures.length > MAX_FAILURES || extra > 0, lines_skipped: linesSkipped };
    },
  };
}
