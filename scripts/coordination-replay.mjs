#!/usr/bin/env node
// Before/after measurement of the verification coordination (issue #22, plan revision 2, "Measurement method").
//
//   node scripts/coordination-replay.mjs [--baseline-ref 576f9ac] [--repeat 3] [--out <file>] [--scenarios a,b,...] [--manifest-samples 10]
//
// The BASELINE is the full tree of `git archive <ref>` extracted into a temporary directory (no worktree registration). It runs through that
// tree's own runtime entry point (tools/workflow/plugin-runtime.mjs) and builds its fixtures with that tree's own tests/*-fixtures.mjs.
// The REVISED tree is the current checkout, run against the same scripted scenarios. Both use fake `node` commands that append a line to a
// counter file for every execution, so every number below is counted, never estimated.
//
// What the numbers are, and are not:
//   - Fixture measurements. The scenarios are scripted; durations are the fake commands' sleeps (1.5 s "full", 0.3 s "focused" by default).
//   - The baseline PROTOCOL is simulated: the baseline runtime has no waiting, so the scripted worker follows the documented baseline
//     protocol (retry `run-in-progress` with a 500 ms poll). It is not a replay of the Dayflow incident and says nothing about real build tools.
//   - Required command time is the duration of the first execution of each command per input state, plus every focused execution.
//     Avoidable command time is every other execution (duplicates and runs invalidated by a content change; an interrupted run's repeat counts as a duplicate).
//     Idle wall time is the wall time in which no fake command was executing (process start, admission, queue and poll time).
//   - CI time is not measured. Repetitions are reported raw; nothing is averaged away or extrapolated.
//   - The per-command manifest cost is measured on this repository's own checkout (the revised runtime takes one extra manifest per
//     remaining command during a run).
import { spawn, spawnSync } from 'node:child_process';
import { cpus, platform, release, totalmem } from 'node:os';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync, appendFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const KIND = 'kordrun-coordination-replay';
const FULL_MS = 1500, FOCUSED_MS = 300;
const SHELL = process.platform === 'win32' ? 'powershell' : 'posix';

const SLEEP_CHECK = `import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
const [id, ms, kind] = process.argv.slice(2);
const dir = '.scratch/exec';
mkdirSync(dir, { recursive: true });
const log = process.env.REPLAY_LOG || dir + '/log.jsonl';
const epoch = existsSync(dir + '/epoch') ? readFileSync(dir + '/epoch', 'utf8').trim() : '0';
const note = phase => appendFileSync(log, JSON.stringify({ id, phase, kind: kind || 'full', at: Date.now(), pid: process.pid, epoch, label: process.env.REPLAY_LABEL || null }) + '\\n');
note('start');
await new Promise(resolve => setTimeout(resolve, Number(ms)));
note('end');
`;

function usage(message) {
  if (message) console.error(message);
  console.error('usage: node scripts/coordination-replay.mjs [--baseline-ref <ref>] [--repeat <n>] [--out <file>] [--scenarios <a,b,...>] [--manifest-samples <n>]');
  console.error('scenarios: ' + Object.keys(SCENARIOS_BY_NAME()).join(', '));
  process.exit(2);
}
function parseArgs(argv) {
  const options = { baselineRef: '576f9ac', repeat: 3, out: null, scenarios: null, manifestSamples: 10 };
  for (let index = 0; index < argv.length; index += 2) {
    const flag = argv[index], value = argv[index + 1];
    if (value === undefined) usage('missing value for ' + flag);
    if (flag === '--baseline-ref') options.baselineRef = value;
    else if (flag === '--repeat') options.repeat = Number(value);
    else if (flag === '--out') options.out = value;
    else if (flag === '--scenarios') options.scenarios = value.split(',').filter(Boolean);
    else if (flag === '--manifest-samples') options.manifestSamples = Number(value);
    else usage('unknown option ' + flag);
  }
  if (!Number.isInteger(options.repeat) || options.repeat < 1 || options.repeat > 20) usage('--repeat must be 1 to 20');
  if (!Number.isInteger(options.manifestSamples) || options.manifestSamples < 1 || options.manifestSamples > 100) usage('--manifest-samples must be 1 to 100');
  return options;
}

// ---------------------------------------------------------------------------------------------------------------
// Trees

function extractBaseline(ref) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-baseline-'));
  const tarball = join(dir, 'baseline.tar');
  const archive = spawnSync('git', ['archive', '--format=tar', '-o', tarball, ref], { cwd: ROOT, encoding: 'utf8' });
  if (archive.status !== 0) throw new Error('git archive ' + ref + ' failed: ' + (archive.stderr || archive.error?.message));
  const tree = join(dir, 'tree');
  mkdirSync(tree);
  const extract = spawnSync('tar', ['-xf', 'baseline.tar', '-C', 'tree'], { cwd: dir, encoding: 'utf8' });
  if (extract.status !== 0) throw new Error('tar extraction failed: ' + (extract.stderr || extract.error?.message));
  const commit = spawnSync('git', ['rev-parse', ref], { cwd: ROOT, encoding: 'utf8' }).stdout.trim();
  return { dir, root: tree, commit };
}
async function loadTree(name, root) {
  const url = rel => pathToFileURL(join(root, rel)).href;
  const runtime = await import(url('tests/runtime-fixtures.mjs'));
  const v2 = await import(url('tests/verification-v2-fixtures.mjs'));
  const base = await import(url('tests/verification-fixtures.mjs'));
  const record = await import(url('tools/workflow/task-record.mjs'));
  return { name, root, RUNTIME: runtime.RUNTIME, createProject: runtime.createProject, mergeConfig: runtime.mergeConfig, routeConfig: v2.routeConfig, routeProject: v2.routeProject,
    routeProjectFiles: v2.routeProjectFiles, decisionsV2: v2.decisionsV2, writeScratch: base.writeScratch, recordTask: record.recordTask, readTaskRecords: record.readTaskRecords };
}
/** A test-context stand-in: the fixtures register their temporary-directory cleanup through `after`. */
const context = () => { const hooks = []; return { after: fn => hooks.push(fn), cleanup: async () => { for (const fn of hooks.reverse()) { try { await fn(); } catch { /* best effort */ } } } }; };

// ---------------------------------------------------------------------------------------------------------------
// Fixtures and measurements

const IDS = ['build', 'unit', 'lint-check', 'assemble', 'validate', 'build-all'];
function config(tree, ms) {
  return tree.routeConfig({ commands: {
    ...Object.fromEntries(IDS.map(id => [id, { argv: ['node', 'sleep-check.mjs', id, String(ms)] }])),
    quick: { description: 'A focused check', argv: ['node', 'sleep-check.mjs', 'quick', String(FOCUSED_MS), 'focused'], exclusive_group: 'gradle' }
  } });
}
function project(tree, ctx, { ms = FULL_MS, slug = 'replay' } = {}) {
  return tree.routeProject(ctx, { config: config(tree, ms), files: { ...tree.routeProjectFiles(), 'sleep-check.mjs': SLEEP_CHECK }, slug });
}
function cli(tree, p, args, { cwd = p.root, env = {} } = {}) {
  const child = spawn(process.execPath, [tree.RUNTIME, ...args], { cwd, env: { ...p.env, ...env }, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const run = { child, t0: Date.now(), stdout: '', code: null, signal: null, out: null, ms: null };
  child.stdout.setEncoding('utf8').on('data', chunk => { run.stdout += chunk; });
  child.stderr.resume();
  run.done = new Promise(resolve => child.on('close', (code, signal) => {
    run.code = code; run.signal = signal; run.ms = Date.now() - run.t0;
    try { run.out = JSON.parse(run.stdout); } catch { run.out = null; }
    resolve(run);
  }));
  return run;
}
const verifyRun = (tree, p, taskPath, file, extra = [], options) => cli(tree, p, ['verify', 'run', taskPath, '--decisions', file, '--shell', SHELL, ...extra], options);
const decisionsFile = (tree, p, name, applying, wording = '') => {
  const d = tree.decisionsV2(applying);
  const reword = list => list.map(item => ({ ...item, reason: item.reason + wording }));
  return tree.writeScratch(p, name + '.json', { ...d, rules: reword(d.rules), manual_acceptance: reword(d.manual_acceptance), docs: reword(d.docs) });
};
const entries = (root, file) => { const target = file ?? join(root, '.scratch', 'exec', 'log.jsonl'); return existsSync(target) ? readFileSync(target, 'utf8').split('\n').filter(Boolean).map(line => JSON.parse(line)) : []; };
function intervals(list) {
  const map = new Map();
  for (const entry of list) { const key = entry.pid + ':' + entry.id; const item = map.get(key) ?? { id: entry.id, pid: entry.pid, kind: entry.kind, epoch: entry.epoch, label: entry.label }; item[entry.phase] = entry.at; map.set(key, item); }
  return [...map.values()].filter(item => item.start !== undefined).map(item => ({ ...item, end: item.end ?? item.start })).sort((a, b) => a.start - b.start);
}
const GROUPED = new Set(['build', 'unit', 'lint-check', 'assemble', 'quick']);
const overlappingPairs = list => list.filter(item => GROUPED.has(item.id)).flatMap((a, index, all) => all.slice(index + 1).filter(b => a.start < b.end && b.start < a.end));
function busyMs(list) {
  let total = 0, until = -Infinity, from = null;
  for (const item of [...list].sort((a, b) => a.start - b.start)) {
    if (item.start > until) { if (from !== null) total += until - from; from = item.start; until = item.end; } else until = Math.max(until, item.end);
  }
  return from === null ? total : total + (until - from);
}
/** Counted measurements from the counter file(s) of one scenario run. */
function measure(list, { wallMs, invalidatedEpochs = [] }) {
  const all = intervals(list);
  const full = all.filter(item => item.kind === 'full'), focused = all.filter(item => item.kind === 'focused');
  const seen = new Set();
  let required = 0, avoidable = 0, duplicates = 0;
  for (const item of full) {
    const duration = item.end - item.start, key = item.id + '@' + item.epoch;
    if (seen.has(key)) { duplicates++; avoidable += duration; } else { seen.add(key); if (!invalidatedEpochs.includes(item.epoch)) required += duration; else avoidable += duration; }
  }
  for (const item of focused) required += item.end - item.start;
  const busy = busyMs(all);
  return { wall_ms: wallMs, full_executions: full.length, focused_executions: focused.length, duplicate_executions: duplicates, overlapping_pairs: overlappingPairs(all).length,
    required_command_ms: required, avoidable_command_ms: avoidable, idle_wall_ms: Math.max(0, wallMs - busy) };
}
const verdictOf = run => run?.out?.status ?? run?.out?.code ?? 'no-output';
async function waitFor(condition, timeoutMs = 60000) { const end = Date.now() + timeoutMs; while (Date.now() < end) { if (condition()) return true; await delay(20); } return Boolean(condition()); }
/** The baseline worker protocol: retry run-in-progress with a 500 ms poll. The revised protocol is one call that waits inside the runtime. */
async function ask(tree, p, mode, taskPath, file, counters, { rerun = null } = {}) {
  for (;;) {
    counters.calls++;
    const extra = mode === 'revised' ? ['--wait-minutes', '2'] : [];
    if (rerun) extra.push('--rerun', ...(mode === 'revised' ? ['--reason', rerun] : []));
    const run = await verifyRun(tree, p, taskPath, file, extra).done;
    if (run.out?.code === 'run-in-progress') { counters.polls++; await delay(500); continue; }
    return run;
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Scenarios. Each returns { measures, outcome } for one tree and its protocol (mode 'baseline' | 'revised').

const SCENARIOS = {
  /** Three workers ask for the same verification (other reason wording each) while the first one runs it. */
  async concurrentIdentical(tree, mode, ctx) {
    const { p, taskPath } = project(tree, ctx, { slug: 's1' });
    const files = ['a', 'b', 'c'].map(name => decisionsFile(tree, p, name, ['checks'], ' (' + name + ')'));
    const counters = { calls: 0, polls: 0 };
    const t0 = Date.now();
    const runs = await Promise.all(files.map(async (file, index) => { await delay(index === 0 ? 0 : 300); return ask(tree, p, mode, taskPath, file, counters); }));
    return { measures: measure(entries(p.root), { wallMs: Date.now() - t0 }), outcome: { worker_final: runs.map(verdictOf), ...counters } };
  },
  /** A document is edited while the first of three commands runs; the worker then asks again. */
  async docEditDuringRun(tree, mode, ctx) {
    const { p, taskPath } = project(tree, ctx, { ms: 1000, slug: 's2' });
    const file = decisionsFile(tree, p, 'd', ['checks', 'documents']);
    const t0 = Date.now();
    const first = verifyRun(tree, p, taskPath, file);
    await waitFor(() => entries(p.root).length >= 1);
    mkdirSync(join(p.root, '.scratch', 'exec'), { recursive: true });
    writeFileSync(join(p.root, '.scratch', 'exec', 'epoch'), '1');
    appendFileSync(join(p.root, 'README.md'), 'a documentation edit during verification\n');
    await first.done;
    const again = await verifyRun(tree, p, taskPath, file).done;
    return { measures: measure(entries(p.root), { wallMs: Date.now() - t0, invalidatedEpochs: ['0'] }),
      outcome: { first: verdictOf(first), invalidated_runs: first.out?.status === 'changed-during-run' ? 1 : 0, final: verdictOf(again), final_verdict: again.out?.check?.verdict ?? null } };
  },
  /** A real input change between two calls: both calls must execute (control scenario; nothing to save). */
  async realInputChange(tree, mode, ctx) {
    const { p, taskPath } = project(tree, ctx, { slug: 's3' });
    const file = decisionsFile(tree, p, 'd', ['checks']);
    const t0 = Date.now();
    const first = await verifyRun(tree, p, taskPath, file).done;
    mkdirSync(join(p.root, '.scratch', 'exec'), { recursive: true });
    writeFileSync(join(p.root, '.scratch', 'exec', 'epoch'), '1');
    p.write('src/code.txt', 'a real input change\n');
    const second = await verifyRun(tree, p, taskPath, file).done;
    return { measures: measure(entries(p.root), { wallMs: Date.now() - t0 }), outcome: { first: verdictOf(first), second: verdictOf(second), invalidated_runs: 0 } };
  },
  /** The runner is killed during the second of three commands; the worker retries. */
  async interruptedRunner(tree, mode, ctx) {
    const { p, taskPath } = project(tree, ctx, { ms: 2000, slug: 's4' });
    const file = decisionsFile(tree, p, 'd', ['checks', 'documents']);
    const counters = { calls: 0, polls: 0 };
    const t0 = Date.now();
    const first = verifyRun(tree, p, taskPath, file);
    await waitFor(() => entries(p.root).filter(item => item.phase === 'start').length >= 2);
    first.child.kill('SIGKILL');
    await first.done;
    const retry = await ask(tree, p, mode, taskPath, file, counters);
    return { measures: measure(entries(p.root), { wallMs: Date.now() - t0 }), outcome: { final: verdictOf(retry), final_verdict: retry.out?.check?.verdict ?? null, ...counters } };
  },
  // A "two tasks in one checkout" scenario was removed: the fixtures cannot start a second task in the same checkout
  // (the second task is task-invalid on both trees), so it measured nothing. The shared-group lock is covered by
  // tests/verify-coordination-race.test.mjs and tests/verify-focused.test.mjs, and by focusedWorkers below.
  /** Three workers each run the same focused command: directly in the baseline protocol, through `verify focused` in the revised one. */
  async focusedWorkers(tree, mode, ctx) {
    const { p, taskPath } = project(tree, ctx, { slug: 's6' });
    const t0 = Date.now();
    const runs = [0, 1, 2].map(index => (mode === 'revised'
      ? cli(tree, p, ['verify', 'focused', taskPath, '--command', 'quick', '--shell', SHELL, '--wait-minutes', '2'])
      : (() => {
        const child = spawn(process.execPath, ['sleep-check.mjs', 'quick', String(FOCUSED_MS), 'focused'], { cwd: p.root, env: { ...p.env, REPLAY_LABEL: 'worker-' + index }, stdio: 'ignore', windowsHide: true });
        const run = { done: new Promise(resolve => child.on('close', code => { run.code = code; resolve(run); })) };
        return run;
      })()));
    await Promise.all(runs.map(run => run.done));
    return { measures: measure(entries(p.root), { wallMs: Date.now() - t0 }), outcome: { exit_codes: runs.map(run => run.code) } };
  },
  /** Repair loop and readiness through the recorder: a loop that never gets a clean review, then a ready delivery with an outstanding area. */
  async recorderRoundsAndReadiness(tree, mode, ctx) {
    const p = tree.createProject(ctx, { config: null, remoteName: 'origin' });
    const { taskPath } = p.start('rec');
    const put = (rel, content) => p.write(`${taskPath}/${rel}`, content);
    const rec = event => tree.recordTask(p.root, taskPath, event, { tasksRoot: 'docs/tasks', adoptLegacy: true, workflow: 'feature' });
    const attempt = event => { try { rec(event); return true; } catch { return false; } };
    put('decisions/001-escalation.md', 'full route\n');
    rec({ type: 'route', scope: null, route: 'full', source: 'escalation', triggers: ['risk-gate'], reason: 'fixture', evidence_path: 'decisions/001-escalation.md', quote: null });
    let n = 0, dispatches = 0;
    const dispatch = (worker, role, extra = {}, mode2 = 'new') => {
      const id = 'D' + String(++n).padStart(3, '0');
      put(`agents/${id}-prompt.md`, 'prompt\n'); put(`agents/${id}-result.md`, 'result\n');
      rec({ type: 'dispatch', dispatch_id: id, worker_id: worker, mode: mode2, role, prompt_path: `agents/${id}-prompt.md`, ...extra });
      dispatches++;
      rec({ type: 'result', dispatch_id: id, outcome: 'completed', result_path: `agents/${id}-result.md`, ...(extra.review_areas ? { review_coverage: extra.coverage } : {}) });
    };
    const started = Date.now();
    dispatch('W-impl', 'kordrun:implementer'); dispatch('W-rev', 'kordrun:code-reviewer', { ownership: ['READ ONLY'] });
    const stats = { repair_rounds_accepted: 0, repair_rounds_refused: 0 };
    const CAP = 5;
    for (let round = 1; round <= CAP; round++) {
      if (mode === 'revised') {
        put(`reviews/round-${round}.md`, 'findings of round ' + round + '\n');
        const ok = attempt({ type: 'repair-round', scope: null, round, findings_path: `reviews/round-${round}.md`, finding_ids: ['f-1'], findings_by_owner: { 'W-impl': ['f-1'] }, reviewer: 'W-rev' });
        if (!ok) { stats.repair_rounds_refused++; break; }
        stats.repair_rounds_accepted++;
        dispatch('W-impl', 'kordrun:implementer', { repair_round: round }, 'resume');
        dispatch('W-rev', 'kordrun:code-reviewer', { ownership: ['READ ONLY'], repair_round: round }, 'resume');
      } else {
        dispatch('W-impl', 'kordrun:implementer', {}, 'resume');
        dispatch('W-rev', 'kordrun:code-reviewer', { ownership: ['READ ONLY'] }, 'resume');
        stats.repair_rounds_accepted++;
      }
    }
    // Readiness with an area the reviewer reported as only partly covered (the baseline recorder has no such field).
    const reviewExtra = mode === 'revised'
      ? { ownership: ['READ ONLY'], review_areas: [{ id: 'area-a', description: 'a' }, { id: 'area-b', description: 'b' }],
        coverage: [{ area: 'area-a', status: 'covered', note: null }, { area: 'area-b', status: 'partial', note: 'half read' }] }
      : { ownership: ['READ ONLY'] };
    const { coverage, ...dispatchFields } = reviewExtra;
    put('agents/DREV-prompt.md', 'p\n'); put('agents/DREV-result.md', 'r\n'); put('delivery/001.md', 'published\n');
    rec({ type: 'dispatch', dispatch_id: 'DREV', worker_id: 'W-rev', mode: 'resume', role: 'kordrun:code-reviewer', prompt_path: 'agents/DREV-prompt.md', ...dispatchFields });
    dispatches++;
    rec({ type: 'result', dispatch_id: 'DREV', outcome: 'completed', result_path: 'agents/DREV-result.md', ...(coverage ? { review_coverage: coverage } : {}) });
    const head = 'a'.repeat(40), pr = 'https://github.com/example/repo/pull/1';
    rec({ type: 'delivery', state: 'published', evidence_path: 'delivery/001.md', head_sha: head, pr_url: pr, open_items: [] });
    const ready = attempt({ type: 'delivery', state: 'ready', evidence_path: 'delivery/001.md', head_sha: head, pr_url: pr, open_items: [] });
    return { measures: { wall_ms: Date.now() - started }, outcome: { ...stats, dispatches_recorded: dispatches, ready_recorded_with_partial_area: ready, partial_area_present: mode === 'revised' } };
  }
};
function SCENARIOS_BY_NAME() { return SCENARIOS; }

// ---------------------------------------------------------------------------------------------------------------
// Per-command manifest cost on this checkout

async function manifestCost(samples) {
  const { manifest } = await import(pathToFileURL(join(ROOT, 'tools', 'workflow', 'fingerprint.mjs')).href);
  const times = [];
  let files = 0;
  for (let index = 0; index < samples; index++) {
    const start = process.hrtime.bigint();
    const result = manifest(ROOT, { exclude: 'docs/tasks' });
    times.push(Number(process.hrtime.bigint() - start) / 1e6);
    files = result.files.length;
  }
  const sorted = [...times].sort((a, b) => a - b);
  return { checkout: 'this repository', files, samples, ms_each: times.map(value => Math.round(value * 10) / 10), min_ms: Math.round(sorted[0] * 10) / 10,
    median_ms: Math.round(sorted[Math.floor(sorted.length / 2)] * 10) / 10, max_ms: Math.round(sorted.at(-1) * 10) / 10,
    note: 'the revised runtime takes one extra manifest after each command that is followed by another command' };
}

// ---------------------------------------------------------------------------------------------------------------
// Main

async function main() {
  const options = parseArgs(process.argv.slice(2));
  const names = options.scenarios ?? Object.keys(SCENARIOS);
  for (const name of names) if (!SCENARIOS[name]) usage('unknown scenario ' + name);
  const baselineDir = extractBaseline(options.baselineRef);
  const result = {
    kind: KIND, schema_version: 1,
    labels: ['fixture measurements', 'simulated baseline protocol (retry run-in-progress with a 500 ms poll), not the Dayflow incident', 'counted from the fake commands\' counter files',
      'CI time is not measured', 'repetitions are raw: nothing is averaged or extrapolated'],
    machine: { platform: platform(), release: release(), cpus: cpus().length, cpu_model: cpus()[0]?.model ?? null, memory_gb: Math.round(totalmem() / 1e8) / 10, node: process.version },
    baseline: { ref: options.baselineRef, commit: baselineDir.commit, extracted: 'git archive (full tree) into a temporary directory, no worktree registration' },
    revised: { tree: 'current checkout', head: spawnSync('git', ['rev-parse', 'HEAD'], { cwd: ROOT, encoding: 'utf8' }).stdout.trim() },
    fake_command_ms: { full: FULL_MS, focused: FOCUSED_MS }, repetitions: options.repeat, scenarios: {}
  };
  try {
    const trees = { baseline: await loadTree('baseline', baselineDir.root), revised: await loadTree('revised', ROOT) };
    for (const name of names) {
      result.scenarios[name] = { baseline: [], revised: [] };
      for (let repetition = 1; repetition <= options.repeat; repetition++) {
        for (const mode of ['baseline', 'revised']) {
          const ctx = context();
          const started = Date.now();
          let record;
          try { record = { repetition, ...(await SCENARIOS[name](trees[mode], mode, ctx)) }; } catch (error) { record = { repetition, error: String(error?.stack ?? error).split('\n').slice(0, 4).join(' | ') }; }
          await ctx.cleanup();
          result.scenarios[name][mode].push(record);
          console.error(`${name} ${mode} #${repetition}: ${record.error ? 'ERROR ' + record.error : JSON.stringify(record.measures)} (${Date.now() - started} ms)`);
        }
      }
    }
    result.manifest_cost = await manifestCost(options.manifestSamples);
  } finally {
    rmSync(baselineDir.dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
  const text = JSON.stringify(result, null, 2) + '\n';
  if (options.out) writeFileSync(options.out, text);
  process.stdout.write(text);
}
main().catch(error => { console.error(error?.stack ?? error); process.exit(1); });
