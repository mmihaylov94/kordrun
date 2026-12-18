// Verification route for one content snapshot (plan revision 005, section 3): which selected commands run, which are
// covered by another selected command, and which reuse an earlier passing run. Pure: no file system, no process, no
// local imports. Inputs are manifests and evidence facts the caller (verification.mjs) has already validated.
// Recorded argv, extra arguments and tool versions are runner-reported; a route never proves what ran.

/**
 * Paths that are never neutral, whatever the project declares. Matching is case-insensitive.
 * match: 'name' (the file name at any depth), 'folder' (a path segment at any depth) or 'root' (the exact root path).
 * Manual-acceptance procedures and every mode, type or link-target change are never neutral as well (see isNeverNeutral
 * and classifyDelta).
 */
export const NEVER_NEUTRAL = Object.freeze([
  ...['AGENTS.md', 'CLAUDE.md', 'CLAUDE.local.md', 'SKILL.md'].map(path => Object.freeze({ path, match: 'name', kind: 'instruction' })),
  ...['.claude', '.claude-plugin', '.github'].map(path => Object.freeze({ path, match: 'folder', kind: 'tool-folder' })),
  Object.freeze({ path: 'kordrun.config.json', match: 'root', kind: 'configuration' }),
  ...['.gitattributes', '.gitignore', '.gitmodules', '.editorconfig'].map(path => Object.freeze({ path, match: 'name', kind: 'tool-settings' })),
]);

export const ROUTE_ACTIONS = Object.freeze(['run', 'covered', 'reused']);
export const ROUTE_REASONS = Object.freeze({
  run: Object.freeze(['no-prior', 'prior-not-passed', 'content-affecting', 'instruction-changed', 'mode-or-link-changed', 'reads-neutral-paths',
    'argv-changed', 'platform-changed', 'shell-changed', 'config-sources-changed', 'tools-changed', 'tools-unrecorded', 'coverage-blocked-extra-args']),
  covered: Object.freeze(['covered-by-run', 'covered-by-reused']),
  reused: Object.freeze(['unchanged-snapshot', 'neutral-delta', 'reviewed-reuse']),
});
export const DELTA_REASONS = Object.freeze(['neutral-path', 'never-neutral', 'not-declared-neutral', 'extension-mismatch', 'mode-change', 'type-change', 'link-change']);

// Failure codes in primary-first order; reason_codes[0] of a run entry is the first that applies.
const FAILURE_ORDER = ['prior-not-passed', 'argv-changed', 'platform-changed', 'shell-changed', 'config-sources-changed', 'tools-changed', 'tools-unrecorded',
  'instruction-changed', 'mode-or-link-changed', 'content-affecting', 'reads-neutral-paths'];
// The only failures a recorded reuse review may override (M3); every other failure refuses the review.
const REVIEWABLE = new Set(['tools-unrecorded', 'content-affecting', 'reads-neutral-paths']);

const isObject = value => value !== null && typeof value === 'object' && !Array.isArray(value);
const pointerPart = part => String(part).replaceAll('~', '~0').replaceAll('/', '~1');
const sameList = (a, b) => a.length === b.length && a.every((item, index) => item === b[index]);
const canonicalTools = tools => (isObject(tools) ? Object.fromEntries(Object.keys(tools).sort().map(key => [key, tools[key]])) : null);
const sameTools = (a, b) => {
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every(key => Object.hasOwn(b, key) && a[key] === b[key]);
};

/** True when a repository-relative path is never neutral (NEVER_NEUTRAL or a manual-acceptance procedure). */
export function isNeverNeutral(path, { procedures = [] } = {}) {
  if (typeof path !== 'string' || path === '') return true;
  const lower = path.toLowerCase();
  const segments = lower.split('/');
  const name = segments[segments.length - 1];
  for (const rule of NEVER_NEUTRAL) {
    const value = rule.path.toLowerCase();
    if (rule.match === 'name' && name === value) return true;
    if (rule.match === 'folder' && segments.includes(value)) return true;
    if (rule.match === 'root' && lower === value) return true;
  }
  return procedures.some(procedure => typeof procedure === 'string' && procedure.toLowerCase() === lower);
}

function extensionOf(path) {
  const name = path.slice(path.lastIndexOf('/') + 1);
  const dot = name.lastIndexOf('.');
  return dot > 0 ? name.slice(dot).toLowerCase() : '';
}

/** Neutral-entry decision for an added, removed or content-changed path: 'neutral-path', 'not-declared-neutral' or 'extension-mismatch'. */
function neutralMatch(path, neutralPaths) {
  let matched = false;
  for (const entry of neutralPaths ?? []) {
    if (!isObject(entry) || typeof entry.path !== 'string') continue;
    const inside = entry.kind === 'directory' ? path.startsWith(entry.path + '/') : path === entry.path;
    if (!inside) continue;
    matched = true;
    if (!Array.isArray(entry.extensions) || entry.extensions.some(item => typeof item === 'string' && item.toLowerCase() === extensionOf(path))) return 'neutral-path';
  }
  return matched ? 'extension-mismatch' : 'not-declared-neutral';
}

/**
 * Classifies the change between two validated content manifests.
 * spec: { neutralPaths: effective.verification.neutral_paths, procedures: [manual_acceptance[].procedure] }.
 */
export function classifyDelta(beforeManifest, afterManifest, spec = {}) {
  const procedures = (spec.procedures ?? []).filter(item => typeof item === 'string');
  const left = new Map(beforeManifest.files.map(file => [file.path, file]));
  const right = new Map(afterManifest.files.map(file => [file.path, file]));
  const paths = [...new Set([...left.keys(), ...right.keys()])].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  const entries = [];
  for (const path of paths) {
    const before = left.get(path), after = right.get(path);
    let change = null;
    if (!before) change = 'added';
    else if (!after) change = 'removed';
    else if (before.type !== after.type) change = 'type';
    else if (before.type === 'link') change = before.target !== after.target ? 'link-target' : null;
    else if (before.mode !== after.mode) change = 'mode';
    else if (before.sha256 !== after.sha256) change = before.type === 'link-file' ? 'link-target' : 'content';
    if (change === null) continue;
    let reason;
    if (change === 'type') reason = 'type-change';
    else if (change === 'mode') reason = 'mode-change';
    else if (change === 'link-target' || (before ?? after).type === 'link-file') reason = 'link-change';
    else if (isNeverNeutral(path, { procedures })) reason = 'never-neutral';
    else reason = neutralMatch(path, spec.neutralPaths);
    entries.push({ path, change, neutral: reason === 'neutral-path', reason_code: reason });
  }
  const neutral = entries.filter(entry => entry.neutral).map(entry => entry.path);
  const affecting = entries.filter(entry => !entry.neutral).map(entry => entry.path);
  return {
    before_fingerprint: beforeManifest.fingerprint, after_fingerprint: afterManifest.fingerprint,
    unchanged: beforeManifest.fingerprint === afterManifest.fingerprint && entries.length === 0,
    entries, neutral, affecting, neutral_only: affecting.length === 0,
  };
}

/**
 * Transitive closure of the declared `covers` lists. closure: Map<commandId, Set<commandId>> (never containing the
 * command itself). Unknown references, self references and cycles are reported (the loader refuses them already).
 */
export function coverageClosure(resolvedCommands) {
  const diagnostics = [];
  const ids = Object.keys(resolvedCommands ?? {});
  const direct = new Map();
  for (const id of ids) {
    const covers = Array.isArray(resolvedCommands[id]?.covers) ? resolvedCommands[id].covers : [];
    const valid = [];
    covers.forEach((target, index) => {
      const at = '/resolved_commands/' + pointerPart(id) + '/covers/' + index;
      if (target === id) diagnostics.push({ code: 'covers.self', pointer: at, message: 'a command cannot cover itself' });
      else if (!ids.includes(target)) diagnostics.push({ code: 'covers.unknown-command', pointer: at, message: 'covers names an unknown command ID ' + JSON.stringify(String(target)) });
      else valid.push(target);
    });
    direct.set(id, valid);
  }
  const closure = new Map();
  for (const id of ids) {
    const seen = new Set();
    const queue = [...direct.get(id)];
    while (queue.length) {
      const next = queue.shift();
      if (next === id) {
        if (!diagnostics.some(item => item.code === 'covers.cycle' && item.pointer === '/resolved_commands/' + pointerPart(id) + '/covers')) {
          diagnostics.push({ code: 'covers.cycle', pointer: '/resolved_commands/' + pointerPart(id) + '/covers', message: 'covers forms a cycle through ' + JSON.stringify(id) });
        }
        continue;
      }
      if (seen.has(next)) continue;
      seen.add(next);
      queue.push(...direct.get(next));
    }
    closure.set(id, seen);
  }
  return { closure, diagnostics };
}

/** Execution context recorded in evidence: configuration identity, shell and the runner-reported tool versions (or null). */
export function executionContext({ reference, shell, tools = null } = {}) {
  const canonical = canonicalTools(tools);
  return {
    platform: reference?.platform ?? null, shell: shell ?? null,
    project_sha256: reference?.project_sha256 ?? null, shared_sha256: reference?.shared_sha256 ?? null,
    tools: canonical, tools_source: canonical === null ? null : 'runner-reported',
  };
}

function reuseFailures(id, current, priorEntry, { context, extraArgs, manifest, spec, readsNeutral }) {
  const failures = new Set();
  if (priorEntry.result?.outcome !== 'passed') failures.add('prior-not-passed');
  if (priorEntry.argv_sha256 !== current.argv_sha256 || priorEntry.cwd !== current.cwd || !sameList(priorEntry.extra_args ?? [], extraArgs)) failures.add('argv-changed');
  const before = priorEntry.ran_in_context ?? {};
  if (before.platform !== context.platform) failures.add('platform-changed');
  if (before.shell !== context.shell) failures.add('shell-changed');
  if (before.project_sha256 !== context.project_sha256 || before.shared_sha256 !== context.shared_sha256) failures.add('config-sources-changed');
  if (!isObject(before.tools) || !isObject(context.tools)) failures.add('tools-unrecorded');
  else if (!sameTools(before.tools, context.tools)) failures.add('tools-changed');
  const delta = classifyDelta(priorEntry.ran_in_manifest, manifest, spec);
  for (const entry of delta.entries) {
    if (entry.neutral) continue;
    if (entry.reason_code === 'never-neutral') failures.add('instruction-changed');
    else if (['mode-change', 'type-change', 'link-change'].includes(entry.reason_code)) failures.add('mode-or-link-changed');
    else failures.add('content-affecting');
  }
  if (readsNeutral && delta.entries.length > 0) failures.add('reads-neutral-paths');
  return { failures: FAILURE_ORDER.filter(code => failures.has(code)), delta };
}

/**
 * Route for the selected commands.
 * selection: computeSelection output; decisions: normalized decisions (version 2 adds reuse_reviews); effective: the
 * resolution's effective settings; context: executionContext(...) of this run; current.manifest: the snapshot this
 * route is for; prior: null or { path, sha256, version, context, entries: Map<id, { action, ran_in, ran_in_sha256,
 * ran_in_manifest_path, ran_in_manifest, ran_in_context, result, argv_sha256, cwd, extra_args }> } where each entry
 * already names the evidence the command actually ran in (built by verification.mjs).
 * Returns { route, reused_results, diagnostics }.
 */
export function computeRoute({ selection, decisions, effective, context, current, prior = null } = {}) {
  const diagnostics = [];
  const resolved = effective?.resolved_commands ?? {};
  const { closure, diagnostics: closureIssues } = coverageClosure(resolved);
  diagnostics.push(...closureIssues);
  const commands = selection?.commands ?? [];
  const order = commands.map(command => command.command_id);
  const extraOf = id => decisions?.extra_args?.[id] ?? [];
  const hasExtra = id => extraOf(id).length > 0;
  const spec = {
    neutralPaths: effective?.verification?.neutral_paths ?? [],
    procedures: (effective?.manual_acceptance ?? []).map(item => item?.procedure).filter(item => typeof item === 'string'),
  };

  // Coverage first (M4): C is covered by the first selected K (in selection order) that has C in its closure, is not
  // itself covered, and neither K nor C has extra arguments. The closure is acyclic, so the recursion terminates.
  const coverer = new Map();
  const blocked = new Set();
  const coveredBy = id => {
    if (coverer.has(id)) return coverer.get(id);
    coverer.set(id, null);
    let found = null;
    for (const k of order) {
      if (k === id || !closure.get(k)?.has(id)) continue;
      if (coveredBy(k) !== null) continue;
      if (hasExtra(k) || hasExtra(id)) { blocked.add(id); continue; }
      found = k;
      break;
    }
    coverer.set(id, found);
    return found;
  };
  for (const id of order) coveredBy(id);

  // M1: reusing a command also stands in for the selected commands it covers, so it reads neutral paths when it or any
  // selected command in its closure declares reads_neutral_paths.
  const readsNeutral = id => resolved[id]?.reads_neutral_paths === true ||
    order.some(other => closure.get(id)?.has(other) && resolved[other]?.reads_neutral_paths === true);
  const reviews = new Map((decisions?.reuse_reviews ?? []).map(review => [review.command_id, review]));
  for (const [id] of reviews) {
    if (!order.includes(id)) diagnostics.push({ code: 'decisions.reuse-review-not-allowed', pointer: '/decisions/reuse_reviews', message: 'a reuse review names ' + JSON.stringify(id) + ', which is not selected' });
    else if (coverer.get(id) !== null) diagnostics.push({ code: 'decisions.reuse-review-not-allowed', pointer: '/decisions/reuse_reviews', message: JSON.stringify(id) + ' is covered by ' + JSON.stringify(coverer.get(id)) + '; a covered command is not reused' });
  }

  const actions = new Map();
  const route = [];
  const reusedResults = [];
  for (const command of commands) {
    const id = command.command_id;
    const entry = { command_id: id, action: null, reason_codes: [], covered_by: null, covering_action: null, satisfies_rules: [...command.from_rules], reuse: null };
    route.push(entry);
    if (coverer.get(id) !== null) continue;
    const review = reviews.get(id) ?? null;
    const priorEntry = prior?.entries?.get(id) ?? null;
    if (!priorEntry) {
      entry.action = 'run';
      entry.reason_codes = ['no-prior'];
      if (review) diagnostics.push({ code: 'decisions.reuse-review-not-allowed', pointer: '/decisions/reuse_reviews', message: JSON.stringify(id) + ' has no earlier run in the prior evidence to reuse (no-prior)' });
    } else {
      const { failures, delta } = reuseFailures(id, command, priorEntry, {
        context, extraArgs: extraOf(id), manifest: current.manifest, spec, readsNeutral: readsNeutral(id),
      });
      const reuse = basis => ({ basis, ran_in: priorEntry.ran_in, ran_in_sha256: priorEntry.ran_in_sha256, ran_in_manifest_path: priorEntry.ran_in_manifest_path,
        delta: { neutral: [...delta.neutral], affecting: [...delta.affecting] }, reviewer: basis === 'reviewed' ? review.reviewer : null, rationale: basis === 'reviewed' ? review.rationale : null });
      if (failures.length === 0) {
        entry.action = 'reused';
        entry.reason_codes = [delta.entries.length === 0 ? 'unchanged-snapshot' : 'neutral-delta'];
        entry.reuse = reuse('automatic');
      } else if (review && failures.every(code => REVIEWABLE.has(code))) {
        entry.action = 'reused';
        entry.reason_codes = ['reviewed-reuse'];
        entry.reuse = reuse('reviewed');
      } else {
        entry.action = 'run';
        entry.reason_codes = failures;
        if (review) {
          diagnostics.push({ code: 'decisions.reuse-review-not-allowed', pointer: '/decisions/reuse_reviews',
            message: 'a review cannot override ' + failures.filter(code => !REVIEWABLE.has(code)).join(', ') + ' for ' + JSON.stringify(id) + ' (only ' + [...REVIEWABLE].join(', ') + ')' });
        }
      }
      if (entry.action === 'reused') reusedResults.push({ command_id: id, ran_in: priorEntry.ran_in, result: priorEntry.result });
    }
    if (entry.action === 'run' && blocked.has(id)) entry.reason_codes.push('coverage-blocked-extra-args');
    actions.set(id, entry.action);
  }
  for (const entry of route) {
    const k = coverer.get(entry.command_id);
    if (k === null) continue;
    entry.action = 'covered';
    entry.covered_by = k;
    entry.covering_action = actions.get(k);
    entry.reason_codes = [entry.covering_action === 'reused' ? 'covered-by-reused' : 'covered-by-run'];
  }
  return { route, reused_results: reusedResults, diagnostics };
}
