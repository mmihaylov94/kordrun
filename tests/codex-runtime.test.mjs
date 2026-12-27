// Real runtime commands in temporary repositories. Agent identities are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, lstatSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openStore } from '../tools/workflow/audit-store.mjs';
import { readTaskRecords, withTaskLock } from '../tools/workflow/task-record.mjs';
import { centralTaskFiles, syncTask, verifyTask } from '../tools/workflow/audit-sync.mjs';
import { readCodexSource } from '../tools/workflow/codex-source.mjs';
import { createProject, defaultConfig, readTree, workflowConfig } from './runtime-fixtures.mjs';

const codex = ['--provider', 'codex'];
const route = (scope = null) => ({
  type: 'route', scope, route: 'lightweight', source: 'default', triggers: [], reason: null, quote: null,
  evidence_path: scope ? `follow-ups/${scope}/prompt.md` : 'prompts/001.md',
});

test('workflow fixtures omit only custom branch policy and keep independent settings', () => {
  const standard = defaultConfig();
  const first = workflowConfig();
  const second = workflowConfig();
  first.repository.remote = 'other';
  first.tasks.root = 'other';
  assert.deepEqual(standard.repository.protected_branches, ['release']);
  assert.deepEqual(standard.tasks.branch_prefixes, { feature: 'feature/', bug: 'fix/' });
  delete standard.repository.protected_branches;
  delete standard.tasks.branch_prefixes;
  assert.deepEqual(second, standard);
});

function project(t, config = workflowConfig()) {
  const p = createProject(t, { config, remoteName: config ? 'upstream' : 'origin' });
  const home = join(p.dir, 'home');
  mkdirSync(home);
  Object.assign(p.env, {
    HOME: home, USERPROFILE: home, LOCALAPPDATA: home, APPDATA: home, CODEX_HOME: join(home, '.codex'),
    CLAUDE_CONFIG_DIR: join(home, '.claude'), KORDRUN_AUDIT_CENTRAL_FILE: join(home, 'audit-central.json'),
    KORDRUN_AUDIT_SYNC_HOME: join(home, 'sync'), CODEX_THREAD_ID: 'parent-a', CODEX_SESSION_ID: 'parent-a',
  });
  return p;
}

function workflow(p, task, audit) {
  const dir = audit?.audit_dir ?? join(p.root, task);
  const put = (path, text) => {
    const file = join(dir, path);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, text);
    return path;
  };
  const recordArgs = event => {
    const input = join(audit?.scratch_dir ?? join(p.root, '.scratch'), 'event.json');
    mkdirSync(dirname(input), { recursive: true });
    writeFileSync(input, JSON.stringify(event));
    return ['record', task, '--input', input];
  };
  function record(event, refusal) {
    const args = recordArgs(event);
    if (!refusal) return p.ok(args);
    const before = readTree(dir);
    p.fail(args, refusal);
    assert.deepEqual(readTree(dir), before, 'a refusal must leave the audit untouched');
  }
  const profile = role => ['dispatch-profile', task, '--role', role, '--worker', 'W-' + role];
  const dispatch = (id, role, mode, extra = {}) => {
    const decision = p.json(profile(role));
    assert.equal(decision.mode, mode, JSON.stringify(decision));
    assert.equal(decision.codex_profile.provider, 'codex');
    assert.equal(decision.codex_profile.session_id, 'codex.' + p.env.CODEX_THREAD_ID);
    return {
      type: 'dispatch', dispatch_id: id, worker_id: 'W-' + role, role: 'kordrun:' + role,
      mode, runtime_id: decision.runtime_id, reason: decision.reason, codex_profile: decision.codex_profile,
      prompt_path: put('agents/' + id + '-prompt.md', 'Fixture prompt for ' + role), ownership: ['README.md'], ...extra,
    };
  };
  const result = (id, agent, extra = {}) => ({
    type: 'result', dispatch_id: id, outcome: 'completed', runtime_id: `codex.${p.env.CODEX_THREAD_ID}:/root/${agent}`,
    result_path: put('agents/' + id + '-result.md', 'Fixture result for ' + id), ...extra,
  });
  return { put, record, recordArgs, profile, dispatch, result };
}

function bind(p, task) {
  const session = p.env.CODEX_THREAD_ID;
  const bound = p.json(['bind', task, ...codex, '--session', session]);
  assert.equal(bound.session_id, 'codex.' + session);
  return bound.session_id;
}

test('one project can bind both providers without sending Codex sessions to the Claude collector', t => {
  const p = project(t);
  p.env.KORDRUN_AUDIT_HOME = join(p.dir, 'collector');
  const collector = openStore(p.env.KORDRUN_AUDIT_HOME, { create: true });
  const raw = p.env.CODEX_THREAD_ID;
  const legacy = p.start('existing').taskPath;
  p.ok(['bind', legacy, '--session', raw]);
  const original = collector.sessionRecord(raw);
  assert.ok(original);
  const registrations = collector.listProjects();
  assert.equal(registrations.length, 1);
  p.fail(['bind', legacy, ...codex, '--session', raw], /provider|codex|adopt/i);
  p.fail(['bind', legacy, ...codex, '--session', raw, '--adopt-codex'], /provider|binding/i);
  p.commitAll('Keep original fixture task on its branch');
  p.git('switch', 'trunk');
  const task = p.start('separate', codex).taskPath;
  const session = bind(p, task);
  p.ok(['hook'], { input: JSON.stringify({ hook_event_name: 'SubagentStart', cwd: p.root, session_id: session,
    agent_id: 'wrong-provider', agent_type: 'kordrun:implementer' }) });
  assert.deepEqual(collector.listProjects(), registrations);
  assert.deepEqual(collector.sessionRecord(raw), original);
  assert.equal(collector.sessionRecord(session), null);
  assert.deepEqual(collector.readSessionEvents(session), []);
  assert.equal(p.json(['progress', task]).collector, 'unavailable');
  p.ok(['report', task]);
  assert.match(JSON.parse(p.read(task + '/metrics/agents.json')).notes.join(' '), /Codex.*unknown/i);
});

test('bootstrap adoption preserves explicit turn caps in preview, dispatch and later overrides', t => {
  const p = project(t, { ...workflowConfig(), agents: { profiles: { implementer: { max_turns: 80 } } } });
  const quote = 'Use at most two agents at a time.';
  writeFileSync(p.prompt, 'Implement a feature. ' + quote);
  const { taskPath: task } = p.start('adoption');
  const before = p.read(task + '/task.json');
  p.ok(['bind', task, ...codex, '--session', p.env.CODEX_THREAD_ID, '--adopt-codex']);
  assert.ok(p.json(['resume', task, ...codex]).configuration.blocked_roles.includes('implementer'));
  const profile = ['dispatch-profile', task, '--role', 'implementer', '--worker', 'W-dev'];
  p.fail(profile, /turn cap/i);
  const input = p.write('.scratch/override.json', JSON.stringify({
    pointer: '/concurrency/max_active_agents', value: 2, evidence_path: 'prompts/001.md', quote,
  }));
  const changed = p.json(['override', task, '--input', input]);
  assert.ok(changed.blocked_roles.some(item => item.role === 'implementer' && item.cap === 80));
  p.fail(profile, /turn cap/i);
  assert.equal(p.read(task + '/task.json'), before);
});

test('a project without configuration can start, bind and resume an explicit full Codex workflow', t => {
  const p = project(t, null);
  writeFileSync(p.prompt, '$kordrun-task --full\nDocument installation.\n');
  const { taskPath: task } = p.start('full', codex);
  bind(p, task);
  const { record, dispatch, result } = workflow(p, task);
  record({ ...route(), route: 'full', source: 'user-opt-in', quote: '--full' });
  record(dispatch('D001', 'planner', 'new', { ownership: ['READ ONLY'] }));
  record(result('D001', 'planner'));
  p.ok(['resume', task, ...codex]);
  assert.equal(p.records(task).at(-1).event.runtime_id, 'codex.parent-a:/root/planner');
});

test('Codex preserves multiline scope, guards provider and route, and keeps review independent across F001', t => {
  const p = project(t);
  const prompt = '$kordrun-task Update the README.\n\nPreserve the examples.\n';
  writeFileSync(p.prompt, prompt);
  p.startFail('unknown', /provider/i, ['--provider', 'unknown']);
  const { taskPath: task } = p.start('readme', codex);
  assert.equal(p.read(task + '/prompts/001.md'), prompt);
  assert.equal(p.taskJson(task).provider, 'codex');
  const session = bind(p, task);
  p.fail(['resume', task, '--provider', 'claude'], /provider|codex/i);
  const { record, profile, dispatch, result, put } = workflow(p, task);
  record(route());
  record(dispatch('D001', 'planner', 'new', { ownership: ['READ ONLY'] }), /lightweight|escalat/i);
  const first = dispatch('D001', 'implementer', 'new');
  record({ ...first, codex_profile: undefined }, /profile/i);
  record({ ...first, codex_profile: { ...first.codex_profile, session_id: 'codex.other' } }, /session|profile/i);
  record(first);
  // A new runtime process sees the unfinished assignment and cannot double-dispatch.
  p.ok(['resume', task, ...codex]);
  p.fail(profile('implementer'), /active/i);
  const review = dispatch('D002', 'code-reviewer', 'new', { ownership: ['READ ONLY'] });
  const areas = [{ id: 'docs', description: 'Check the examples.' }];
  record({ ...review, review_areas: areas }, /active writers/i);
  record(result('D001', 'writer'));
  record(review, /area/i);
  record({ ...review, review_areas: areas, runtime_id: session + ':/root/writer' }, /independent/i);
  record({ ...review, review_areas: areas });
  const coverage = { review_coverage: [{ area: 'docs', status: 'covered', note: null }] };
  record(result('D002', 'writer', coverage), /runtime|identity|independent|worker/i);
  const bad = result('D002', 'writer', coverage);
  for (const alias of ['writer', '/root', '/root/writer/', '/root//writer', '/root/./writer', '/root/x/../writer', '/root/Writer']) {
    record({ ...bad, runtime_id: session + ':' + alias }, /canonical/i);
  }
  record(result('D002', 'reviewer', coverage));

  const prompt_path = put('follow-ups/F001/prompt.md', '$kordrun-follow-up ' + task + '\nCorrect the heading.');
  record({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: session, context_mode: 'continued', prompt_path });
  const again = dispatch('D003', 'implementer', 'resume');
  assert.equal(again.runtime_id, 'codex.parent-a:/root/writer');
  record(again, /route/i);
  record(route('F001'));
  const published = { type: 'delivery', state: 'published', open_items: [], head_sha: p.git('rev-parse', 'HEAD'),
    pr_url: 'https://github.com/owner/rt-demo/pull/42', evidence_path: put('evidence/pr.md', 'Fixture PR') };
  record(published);
  record({ ...published, state: 'ready' }, /latest scope/i);
  record(again);
  record(result('D003', 'writer'));
  record(published);
  record({ ...published, state: 'ready' }, /latest scope/i);
  record(dispatch('D004', 'code-reviewer', 'resume', { ownership: ['READ ONLY'], review_areas: [{ id: 'docs', description: 'Check the heading.' }] }));
  record(result('D004', 'reviewer', coverage));
  const evidence_path = put('follow-ups/F001/outcomes/001.md', 'Corrected the heading.');
  record({ type: 'outcome', follow_up_id: 'F001', outcome: 'completed', evidence_path });
  record({ type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed', evidence_path });
  assert.equal(p.records(task).at(-1).event.action, 'finish');
  record(published);
  record({ ...published, state: 'ready' });
});

test('Codex bug recovery replaces a worker when its parent changes, even outside a follow-up', t => {
  const p = project(t);
  const { taskPath: task } = p.start('diagnosis', [...codex, '--workflow', 'bug']);
  bind(p, task);
  const { record, dispatch, result } = workflow(p, task);
  record(route());
  const first = dispatch('D001', 'bug-investigator', 'new', { ownership: ['READ ONLY'] });
  record(first);
  record(result('D001', 'investigator', { outcome: 'partial' }));
  p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = 'parent-b';
  p.ok(['resume', task, ...codex]);
  bind(p, task);
  const next = dispatch('D002', 'bug-investigator', 'replacement', { ownership: ['READ ONLY'] });
  assert.ok(next.reason);
  record({ ...next, mode: 'resume', runtime_id: 'codex.parent-a:/root/investigator', reason: null }, /session|resume|replacement|runtime/i);
  record(next);
  record(result('D002', 'investigator'));
  const ids = p.records(task).filter(r => r.event.type === 'result').map(r => r.event.runtime_id);
  assert.deepEqual(ids, ['codex.parent-a:/root/investigator', 'codex.parent-b:/root/investigator']);
  const replacement = dispatch('D003', 'bug-investigator', 'resume',
    { ownership: ['READ ONLY'], runtime_id: null, reason: 'Prior worker no longer available.' });
  record({ ...replacement, mode: 'replacement' });
  record(result('D003', 'investigator'), /previous runtime/i);
  const uuid = '019a01f2-1000-7000-8000-0123456789ab';
  record(result('D003', 'investigator', { runtime_id: 'codex.parent-b:' + uuid }));
  p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = 'parent-c';
  bind(p, task);
  record(dispatch('D004', 'bug-investigator', 'replacement', { ownership: ['READ ONLY'] }));
  record(result('D004', 'investigator', { runtime_id: 'codex.parent-c:' + uuid }), /reused/i);
  record(result('D004', 'investigator/next'));
});

const sessionError = /session|CODEX_THREAD_ID|thread ID/i;
const reviewError = /review|latest scope/i;
const coverage = { review_coverage: [{ area: 'docs', status: 'covered', note: null }] };

function changeReadme(p, text) {
  p.write('README.md', text + '\n');
  p.git('commit', '-qm', text, '--', 'README.md');
}

function reviewing(t, config = null) {
  const p = project(t, config);
  const task = p.start('review', codex).taskPath;
  const session = bind(p, task);
  const w = workflow(p, task);
  const review = (id, mode = 'resume') => w.record(w.dispatch(id, 'code-reviewer', mode, {
    ownership: ['READ ONLY'], review_areas: [{ id: 'docs', description: 'Check the README.' }],
  }));
  const approve = (id, refusal) => w.record(w.result(id, 'reviewer', coverage), refusal);
  const publication = () => {
    const head_sha = p.git('rev-parse', 'HEAD');
    return { type: 'delivery', state: 'published', open_items: [], head_sha,
      evidence_path: w.put('evidence/' + head_sha + '.md', 'Draft at ' + head_sha),
      pr_url: 'https://github.com/owner/rt-demo/pull/42' };
  };
  const publish = () => {
    const event = publication();
    w.record(event);
    return { ...event, state: 'ready' };
  };
  const repair = (round, owner = 'coordinator', scope = null) => ({
    type: 'repair-round', scope, round, finding_ids: ['F1'], findings_by_owner: { [owner]: ['F1'] },
    reviewer: 'W-code-reviewer', findings_path: w.put('reviews/' + round + '.md', 'Finding for round ' + round),
  });
  w.record(route());
  w.record(w.dispatch('D001', 'implementer', 'new'));
  changeReadme(p, 'Implemented');
  w.record(w.result('D001', 'writer'));
  review('D002', 'new');
  return { p, task, session, ...w, review, approve, repair, publication, publish };
}

test('F002 superseded parent cannot complete an outstanding review, publish or certify, current parent can recover', t => {
  const { p, task, profile, review, record, result, approve, publication, publish, repair, put } = reviewing(t);
  const completed = result('D002', 'reviewer', coverage);
  const parent = name => { p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = name; };
  parent('parent-b');
  p.ok(['resume', task, ...codex]);
  const current = bind(p, task);
  parent('parent-a');
  p.fail(profile('implementer'), sessionError);
  record(completed, sessionError);
  record({ type: 'batch', batch_id: 'B001', events: [completed, publication()] }, sessionError);
  parent('parent-b');
  record(completed, /earlier Codex session|cancel|replacement/i);
  record({ type: 'result', dispatch_id: 'D002', outcome: 'cancelled', runtime_id: null,
    result_path: put('agents/D002-cancelled.md', 'Previous parent unavailable.') });
  review('D003', 'replacement');
  approve('D003');
  assert.deepEqual(p.records(task).filter(r => r.event.type === 'result').map(({ event }) => [event.outcome, event.runtime_id]), [
    ['completed', 'codex.parent-a:/root/writer'], ['cancelled', null], ['completed', 'codex.parent-b:/root/reviewer'],
  ]);
  parent('parent-a');
  record(publication(), sessionError);
  record(repair(1), sessionError);
  record({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: put('outcomes/001.md', 'Done.') }, sessionError);
  const start = { type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: current,
    context_mode: 'continued', prompt_path: put('follow-ups/F001/prompt.md', 'Edit the heading.') };
  record(start, sessionError);
  parent('parent-b');
  const ready = publish();
  parent('parent-a');
  record(ready, sessionError);
  parent('parent-b');
  record(ready);
  record(start);
  parent('parent-a');
  record({ type: 'follow-up', action: 'finish', follow_up_id: 'F001', outcome: 'completed',
    evidence_path: put('follow-ups/F001/outcomes/001.md', 'Done.') }, sessionError);
});

test('F002 missing thread identity fails closed even when CODEX_SESSION_ID still matches', t => {
  const p = project(t, null);
  const task = p.start('missing-thread', codex).taskPath;
  bind(p, task);
  delete p.env.CODEX_THREAD_ID;
  const { record, profile } = workflow(p, task);
  const before = p.taskFiles(task);
  record(route(), sessionError);
  p.fail(profile('implementer'), sessionError);
  p.fail(['bind', task, ...codex, '--session', 'parent-a'], sessionError);
  p.ok(['progress', task]);
  assert.deepEqual(p.taskFiles(task), before);
});

test('repository recording discovers the linked worktree once and locks it for both entry points', t => {
  const p = project(t, null);
  const root = join(p.dir, 'linked');
  p.git('worktree', 'add', '-q', '-b', 'linked-base', root, p.defaultBranch);
  const task = p.start('linked', codex, { cwd: root }).taskPath;
  const cwd = join(root, 'nested');
  mkdirSync(cwd);
  p.ok(['bind', task, ...codex, '--session', p.env.CODEX_THREAD_ID], { cwd });

  // An unconfigured task needs no separate loader lookup. Count only Git root
  // discovery, including the standalone recorder's fallback, in each process.
  const preload = join(p.dir, 'roots.mjs');
  writeFileSync(preload, `
    import cp from 'node:child_process';
    import { syncBuiltinESMExports } from 'node:module';
    const exec = cp.execFileSync;
    cp.execFileSync = function (command, args) {
      if (command === 'git' && args.includes('--show-toplevel')) console.error('root lookup');
      return exec.apply(this, arguments);
    };
    syncBuiltinESMExports();
  `);
  const options = { cwd, nodeArgs: ['--import', pathToFileURL(preload).href] };
  const input = join(cwd, 'event.json');
  writeFileSync(input, JSON.stringify(route()));
  const args = ['record', task, '--input', input];
  const runtime = fileURLToPath(new URL('../tools/workflow/task-record.mjs', import.meta.url));
  const direct = [task, '--input', 'event.json'];
  const dir = join(root, task);
  const before = readTree(dir);
  withTaskLock(root, task, () => {
    assert.equal(p.fail(args, /task-locked/, options).status, 3);
    p.fail(direct, /lock/i, { ...options, runtime });
  });
  assert.deepEqual(readTree(dir), before);
  const recorded = p.ok(args, options);
  assert.equal(recorded.stderr.match(/root lookup/g)?.length, 1);
  writeFileSync(input, JSON.stringify({ type: 'checkpoint', stage: 'plan', next_action: 'Continue', open_items: [] }));
  const standalone = p.ok(direct, { ...options, runtime });
  assert.equal(standalone.stderr.match(/root lookup/g)?.length, 1);
  assert.deepEqual(readTaskRecords(root, task).slice(-2).map(r => r.event.type), ['route', 'checkpoint']);
});

test('F002 bind and record serialize, retired sessions cannot reclaim the task or regenerate views', t => {
  const p = project(t, null);
  const task = p.start('ownership', codex).taskPath;
  bind(p, task);
  const { record } = workflow(p, task);
  const batch = { type: 'batch', batch_id: 'B001', events: [route()] };
  record(batch);
  const b = { env: { CODEX_THREAD_ID: 'parent-b' } };
  const rebind = ['bind', task, ...codex, '--session', 'parent-b'];
  const initial = p.taskFiles(task);
  withTaskLock(p.root, task, () => {
    p.fail(rebind, /lock/i, b);
    record(batch, /lock/i);
    return {};
  });
  assert.deepEqual(p.taskFiles(task), initial);
  p.ok(rebind, b);
  const before = p.taskFiles(task);
  record(batch, sessionError);
  for (const command of [['bind', task, ...codex, '--session', 'parent-a'], ['record', task, '--render'],
    ['progress', task, '--record'], ['report', task]]) p.fail(command, sessionError);
  p.ok(['progress', task]);
  p.ok(['resume', task, ...codex]);
  assert.deepEqual(p.taskFiles(task), before);
});

test('F002 current coordinator can bind then resolve changed configuration, former one cannot append on resume', t => {
  const p = project(t);
  const task = p.start('adopt-config', codex).taskPath;
  bind(p, task);
  p.commitConfig({ ...workflowConfig(), concurrency: { max_active_agents: 2 } });
  const b = { env: { CODEX_THREAD_ID: 'parent-b' } };
  p.ok(['bind', task, ...codex, '--session', 'parent-b'], b);
  const before = p.taskFiles(task);
  p.fail(['resume', task, ...codex], sessionError);
  assert.deepEqual(p.taskFiles(task), before);
  assert.equal(p.json(['resume', task, ...codex], b).configuration.status, 'appended');
});

test('F002 central audit refuses a superseded batch and override without changing private task bytes', t => {
  const p = project(t, centralConfig());
  const quote = 'Use at most two agents at a time.';
  writeFileSync(p.prompt, quote);
  const { taskPath: task, audit } = p.start('central-session', codex);
  bind(p, task);
  p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = 'parent-b';
  bind(p, task);
  const batch = { type: 'batch', batch_id: 'B001', events: [route(),
    { type: 'checkpoint', stage: 'prepared', next_action: 'Dispatch the first worker' }] };
  const override = { pointer: '/concurrency/max_active_agents', value: 2, evidence_path: 'prompts/001.md', quote };
  for (const [command, event] of [['record', batch], ['override', override]]) {
    const input = join(audit.scratch_dir, command + '.json');
    writeFileSync(input, JSON.stringify(event));
    const args = [command, task, '--input', input];
    const before = readTree(audit.audit_dir);
    p.fail(args, sessionError, { env: { CODEX_THREAD_ID: 'parent-a', CODEX_SESSION_ID: 'parent-a' } });
    assert.deepEqual(readTree(audit.audit_dir), before);
    p.ok(args);
    assert.notDeepEqual(readTree(audit.audit_dir), before);
  }
  assert.equal(existsSync(join(p.root, task)), false);
});

test('F002 each coordinator repair needs review of its changed content, even after draft publication', t => {
  const { p, record, approve, review, publish, repair } = reviewing(t);
  approve('D002');
  for (const [round, id] of [[1, 'D003'], [2, 'D004']]) {
    record(repair(round));
    changeReadme(p, 'Coordinator repair ' + round);
    record(publish(), reviewError);
    review(id);
    approve(id);
    record(publish());
  }
  record(repair(3), /repair-budget-exhausted/);
});

test('F002 worker repair in a numbered follow-up needs a subsequent independent review', t => {
  const { p, session, record, put, dispatch, result, review, approve, repair, publish } = reviewing(t);
  approve('D002');
  record({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: session, context_mode: 'continued',
    prompt_path: put('follow-ups/F001/prompt.md', 'Correct README.') });
  record(route('F001'));
  review('D003');
  approve('D003');
  record(repair(1, 'W-implementer', 'F001'));
  record(dispatch('D004', 'implementer', 'resume', { repair_round: 1 }));
  changeReadme(p, 'Worker repair');
  record(result('D004', 'writer'));
  record(publish(), reviewError);
  review('D005');
  approve('D005');
  record(publish());
});

test('F002 audit-only commits retain review but republishing changed content cannot inherit readiness', t => {
  const { p, record, approve, review, publish, publication, put } = reviewing(t);
  approve('D002');
  const first = publish();
  record(first);
  put('evidence/audit.md', 'Audit only');
  const auditHead = p.commitAll('Record audit files');
  assert.notEqual(auditHead, first.head_sha);
  record(publish());
  changeReadme(p, 'Changed outside any repair round');
  const next = publication();
  const ready = { ...next, state: 'ready' };
  record({ type: 'batch', batch_id: 'B001', events: [next, ready] }, reviewError);
  record(next);
  record(ready, reviewError);
  review('D003');
  approve('D003');
  record(publish());
});

test('F002 review pins the actual content at dispatch, completion and the ready head', t => {
  const { p, task, record, approve, publish, publication, put } = reviewing(t);
  const dispatch = p.records(task).at(-1).event;
  assert.match(dispatch.review_fingerprint, /^[0-9a-f]{64}$/);
  p.write('README.md', 'Changed during review\n');
  approve('D002', /review content/i);
  p.git('restore', 'README.md');
  approve('D002');
  const wrong = { ...publication(), head_sha: p.git('rev-parse', 'HEAD~1') };
  record(wrong);
  record({ ...wrong, state: 'ready' }, /matching.*HEAD/i);
  const ready = publish();
  p.write('README.md', 'Not committed yet\n');
  record(ready, reviewError);
  p.git('restore', 'README.md');
  put('evidence/unchanged.md', 'No change to the review scope');
  record(ready);
});

test('F002 incomplete checkout cannot certify a review or hide later edits', t => {
  const { p, record, approve, publish } = reviewing(t);
  approve('D002');
  const ready = publish();
  for (const flag of ['skip-worktree', 'assume-unchanged']) {
    p.git('update-index', '--' + flag, 'README.md');
    record(ready, reviewError);
    p.git('update-index', '--no-' + flag, 'README.md');
  }
  record(ready);
});

test('F002 index-only executable change requires review even with core.filemode disabled', t => {
  const { p, record, approve, publish } = reviewing(t);
  approve('D002');
  p.git('config', 'core.filemode', 'false');
  p.git('update-index', '--chmod=+x', 'README.md');
  p.git('commit', '-qm', 'Executable bit only');
  record(publish(), reviewError);
});

test('F002 standalone manual acceptance cannot be dropped by omitting evidence', t => {
  const { record, approve, publish } = reviewing(t, { ...workflowConfig(), schema_version: 2,
    manual_acceptance: [{ id: 'check', applies_when: 'Any change', requirement: 'Owner checks', procedure: 'README.md' }] });
  approve('D002');
  record(publish(), /verification_path/);
});

test('F002 configured readiness checks and records the exact verification evidence, reusable after audit-only changes', t => {
  const config = { ...workflowConfig(), schema_version: 2, commands: { unit: { argv: ['node', '--version'] } },
    verification: { rules: [{ id: 'check', applies_when: 'Any change', commands: ['unit'] }] } };
  const { p, task, record, approve, publish, review } = reviewing(t, config);
  approve('D002');
  const ready = publish();
  record(ready, /verification_path/);
  const decisions = p.write('.scratch/decisions.json', JSON.stringify({ schema_version: 2,
    rules: [{ id: 'check', applies: true, reason: 'Implementation changed' }], docs: [], manual_acceptance: [],
    additional_commands: [], extra_args: {}, reuse_reviews: [] }));
  const run = p.json(['verify', 'run', task, '--decisions', decisions, '--shell', process.platform === 'win32' ? 'powershell' : 'posix']);
  assert.equal(run.check.verdict, 'passed');
  const verification_path = run.evidence_path;
  record({ ...ready, verification_path });
  assert.equal(p.records(task).at(-1).event.verification_sha256, run.evidence_sha256);
  p.commitAll('Audit only');
  record({ ...publish(), verification_path });
  changeReadme(p, 'New code after verification');
  review('D003');
  approve('D003');
  record({ ...publish(), verification_path }, /current successful verification/i);
});

// core.symlinks=false leaves the same ordinary file on disk for both Git types.
function referenceReview(t, mode, configured, { legacy = false } = {}) {
  const config = centralConfig();
  if (configured) {
    config.commands = { unit: { argv: ['node', '--version'] } };
    config.verification = { rules: [{ id: 'check', applies_when: 'Any change', commands: ['unit'] }] };
  }
  const p = project(t, config);
  p.git('config', '--local', 'core.symlinks', 'false');
  const { taskPath: task, audit } = p.start('reference', codex);
  bind(p, task);
  const { record, dispatch, result, put, recordArgs } = workflow(p, task, audit);
  record(route());
  record(dispatch('D001', 'implementer', 'new', { ownership: ['reference.txt'] }));
  const file = p.write('reference.txt', 'README.md');
  p.git('add', 'reference.txt');
  p.git('commit', '-qm', 'Add regular reference');
  const blob = p.git('rev-parse', 'HEAD:reference.txt');
  const confirm = expected => {
    const tree = p.git('ls-tree', 'HEAD', '--', 'reference.txt');
    assert.equal(tree, expected + ' blob ' + blob + '\treference.txt');
    assert.ok(lstatSync(file).isFile());
    assert.deepEqual(readFileSync(file), Buffer.from('README.md'));
    assert.equal(p.git('status', '--porcelain'), '');
    t.diagnostic(tree + ' (ordinary file, exact bytes "README.md", clean checkout)');
  };
  const changeType = next => {
    p.git('update-index', '--cacheinfo', next + ',' + blob + ',reference.txt');
    p.git('commit', '-qm', 'Change only Git mode to ' + next);
    confirm(next);
  };
  confirm('100644');
  if (mode === '120000') changeType(mode);
  record(result('D001', 'writer'));
  if (legacy) {
    // Emulate pre-F003 capture, which saw only the executable bit and plain
    // checkout bytes. Leave HEAD, status, the real index and all audit files intact.
    const shim = p.write('.scratch/legacy.cjs', `
      const cp = require('node:child_process'), exec = cp.execFileSync;
      cp.execFileSync = function (file, args, opts) {
        const out = exec(file, args, opts);
        if (file !== 'git' || args[0] !== 'ls-files' || !args.includes('--stage')) return out;
        return Buffer.from(out.toString().replace('H 120000 ', 'H 100644 '));
      };
      require('node:module').syncBuiltinESMExports();
    `);
    p.env.NODE_OPTIONS = '--require "' + shim.replaceAll('\\', '/') + '"';
  }
  const review = (id, method) => record(dispatch(id, 'code-reviewer', method, {
    ownership: ['READ ONLY'], review_areas: [{ id: 'docs', description: 'Check the reference type and contents.' }],
  }));
  const approve = (id, refusal) => record(result(id, 'reviewer', coverage), refusal);
  review('D002', 'new');
  const publish = verification => {
    const head_sha = p.git('rev-parse', 'HEAD');
    const event = { type: 'delivery', state: 'published', open_items: [], head_sha,
      evidence_path: put('evidence/' + head_sha + '.md', 'Draft at ' + head_sha),
      pr_url: 'https://github.com/owner/rt-demo/pull/42' };
    record(event);
    return { ...event, state: 'ready', ...verification };
  };
  const verify = (prior, refusal) => {
    if (!configured) return {};
    const decisions = join(audit.scratch_dir, 'decisions.json');
    writeFileSync(decisions, JSON.stringify({ schema_version: 2,
      rules: [{ id: 'check', applies: true, reason: 'Reference changed' }], docs: [], manual_acceptance: [],
      additional_commands: [], extra_args: {}, reuse_reviews: [] }));
    const args = ['verify', 'run', task, '--decisions', decisions, '--shell',
      process.platform === 'win32' ? 'powershell' : 'posix', ...(prior ? ['--prior', prior] : [])];
    if (refusal) return p.fail(args, refusal);
    const run = p.json(args);
    assert.equal(run.check.verdict, 'passed');
    assert.equal(run.check.status, 'current');
    assert.equal(run.check.route_summary.run, 1, 'a type change must require a fresh execution');
    return { verification_path: run.evidence_path };
  };
  return { p, task, audit, record, recordArgs, put, review, approve, changeType, publish, verify };
}

for (const [from, to, configured] of [['100644', '120000', true], ['120000', '100644', true], ['100644', '120000', false]]) {
  test('F003 central ' + from + ' to ' + to + ' invalidates approval ' + (configured ? 'and verification' : 'without a rule'), t => {
    const { p, task, audit, record, recordArgs, put, review, approve, changeType, publish, verify } = referenceReview(t, from, configured);
    approve('D002');
    const verification = verify();
    const initial = publish(verification);
    record(initial);
    put('evidence/note.md', 'Audit-only addition');
    record(initial);
    const check = ['verify', 'check', task, '--evidence', verification.verification_path];
    if (configured) assert.equal(p.json(check).status, 'current');
    t.diagnostic('Ready accepted twice at ' + initial.head_sha + ' with ' + (verification.verification_path ?? 'no rule'));

    changeType(to);
    const checked = configured ? p.run(check) : null;
    const ready = publish(verification);
    const before = readTree(audit.audit_dir);
    const attempt = p.run(recordArgs(ready));
    const after = readTree(audit.audit_dir);
    const added = Object.keys(after).filter(path => /^records\//.test(path) && !before[path]);
    const evidence = checked && JSON.parse(checked.stdout);
    t.diagnostic(JSON.stringify({ head: ready.head_sha, check: checked?.status, status: evidence?.status,
      verdict: evidence?.verdict, ready: attempt.status, added }));
    assert.notEqual(ready.head_sha, initial.head_sha);
    assert.notEqual(attempt.status, 0, 'a different Git type retained readiness');
    assert.match(attempt.out, /review.*final content/i);
    assert.deepEqual(after, before, 'a refusal must not append a ready record or change the audit');
    if (configured) {
      assert.equal(checked.status, 1, checked.out);
      assert.equal(evidence.status, 'stale');
      assert.deepEqual(evidence.content_delta.changed, ['reference.txt']);
    }

    review('D003', 'resume');
    approve('D003');
    if (configured) record(publish(verification), /current successful verification/i);
    record(publish(verify(verification.verification_path)));
  });
}

test('F003 upgrade checks the original ready head for legacy link placeholders', t => {
  const { p, task, approve, review, record, changeType, publish, verify } = referenceReview(t, '120000', true, { legacy: true });
  approve('D002');
  const old = verify();
  record(publish(old));
  delete p.env.NODE_OPTIONS;
  changeType('100644');
  const checked = p.run(['verify', 'check', task, '--evidence', old.verification_path]);
  assert.equal(checked.status, 1, checked.out);
  const evidence = JSON.parse(checked.stdout);
  assert.equal(evidence.status, 'stale');
  assert.ok(evidence.stale_reasons.some(item => item.code === 'historical-link-type'));
  record(publish(old), /review.*final content/i);
  review('D003', 'resume');
  approve('D003');
  record(publish(old), /verification/i);
  verify(old.verification_path, /prior\.historical-link-type/);
  const fresh = verify();
  assert.notEqual(fresh.verification_path, old.verification_path);
  record(publish(fresh));
});

test('F003 a type change during review blocks approval with no audit writes', t => {
  const { changeType, approve } = referenceReview(t, '100644', false);
  changeType('120000');
  approve('D002', /review content changed/i);
});

// Synthetic VS Code state only. Use different counters for overlapping categories
// so summing cached input or reasoning a second time cannot pass a totals check.
const uuid = n => '019a01f2-1000-7000-8000-' + String(n).padStart(12, '0');
const tokens = n => ({
  input_tokens: 10 * n, cached_input_tokens: 6 * n, cache_write_input_tokens: n,
  output_tokens: 5 * n, reasoning_output_tokens: 2 * n, total_tokens: 15 * n,
});
const at = seconds => new Date(Date.UTC(2026, 11, 12, 12, 0, seconds)).toISOString();
const event = (time, type, turn, root, extra = {}) => ({
  timestamp: at(time), type: 'event_msg', payload: { type, turn_id: uuid(turn), root_turn_id: uuid(root), ...extra },
});
const start = (time, turn, root = turn) => event(time, 'task_started', turn, root);
const end = (time, turn, root = turn) => event(time, 'task_complete', turn, root, { last_agent_message: 'PRIVATE-FINAL' });
const count = (time, turn, total, last, root = turn) => event(time, 'token_count', turn, root, {
  info: { total_token_usage: tokens(total), last_token_usage: tokens(last) }, rate_limits: { name: 'PRIVATE-LIMITS' },
});
const privateFields = /PRIVATE-|rollout-|state_5\.sqlite|\.codex[/\\]/;
const { DatabaseSync } = process.getBuiltinModule?.('node:sqlite') ?? {};
const needsSqlite = { skip: !DatabaseSync && 'This Node version lacks node:sqlite' };

function usageSource(p) {
  const home = p.env.CODEX_HOME;
  const threadId = p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = uuid(1);
  const sessions = join(home, 'sessions', '2026', '12', '12');
  mkdirSync(sessions, { recursive: true });
  const file = id => join(sessions, 'rollout-2026-12-12T12-00-00-' + uuid(id) + '.jsonl');
  const append = (id, ...rows) => appendFileSync(file(id), rows.map(row => JSON.stringify(row) + '\n').join(''));
  const db = new DatabaseSync(join(home, 'state_5.sqlite'));
  try {
    db.exec(`CREATE TABLE threads(id TEXT PRIMARY KEY, cli_version TEXT, originator TEXT, cwd TEXT,
      agent_path TEXT, model TEXT, reasoning_effort TEXT, rollout_path TEXT, tokens_used INTEGER, title TEXT);
      CREATE TABLE thread_spawn_edges(parent_thread_id TEXT, child_thread_id TEXT, status TEXT);`);
  } finally { db.close(); }
  function thread(id, path = null, parent = null, { cwd = p.root, rollout = file(id), version = '0.179.0-alpha.5.1' } = {}) {
    const state = new DatabaseSync(join(home, 'state_5.sqlite'));
    try {
      state.prepare('INSERT INTO threads VALUES (?,?,?,?,?,?,?,?,?,?)')
        .run(uuid(id), version, 'codex_vscode', cwd, path, 'gpt-6', 'high', rollout, 999999, 'PRIVATE-TITLE');
      if (parent) state.prepare('INSERT INTO thread_spawn_edges VALUES (?, ?, ?)').run(uuid(parent), uuid(id), 'running');
    } finally { state.close(); }
    append(id, { timestamp: at(0), type: 'session_meta', payload: { id: uuid(id), cwd, originator: 'codex_vscode',
      cli_version: version, base_instructions: { text: 'PRIVATE-INSTRUCTIONS' }, account_id: 'PRIVATE-ACCOUNT' } },
    { timestamp: at(0), type: 'response_item', payload: { type: 'message', content: 'PRIVATE-PROMPT' } });
  }
  const read = () => readCodexSource({ root: p.root, home, threadId });
  return { thread, append, read, file };
}

test('Codex usage reads only linked native turns, subtracts fork history once and ignores replayed samples', needsSqlite, t => {
  const p = project(t);
  const { thread, append, read } = usageSource(p);
  thread(1);
  thread(2, '/root/writer', 1);
  thread(3, '/root/tests', 1);
  thread(4, '/root/writer/nested', 2);
  thread(5); // Another client in the same checkout is outside the tree.
  const rootPrefix = [start(1, 10), count(2, 10, 4, 4)];
  const childPrefix = [start(3, 20, 10), count(4, 20, 7, 3, 10)];
  append(1, ...rootPrefix, count(7, 10, 6, 2), rootPrefix[1], count(8, 10, 6, 2), end(9, 10));
  append(2, ...rootPrefix, ...childPrefix, end(7, 20, 10));
  const fresh = [start(3, 30, 10), count(5, 30, 8, 8, 10), end(6, 30, 10)];
  append(3, ...fresh.map(({ timestamp, type, payload }, i) => ({ timestamp, ordinal: i + 1, type, payload })));
  append(4, ...rootPrefix, ...childPrefix, start(5, 40, 10), count(6, 40, 8, 1, 10), end(7, 40, 10));
  append(5, start(1, 50), count(2, 50, 90, 90), end(3, 50));
  const before = readTree(p.env.CODEX_HOME);
  const source = read();
  assert.deepEqual(readTree(p.env.CODEX_HOME), before);
  assert.doesNotMatch(JSON.stringify(source), privateFields);
  assert.deepEqual(source.issues, []);
  assert.equal(source.threads.length, 4);
  for (const [id, parent, path, baseline, delta] of [
    [1, null, null, 0, 6], [2, 1, '/root/writer', 4, 3], [3, 1, '/root/tests', 0, 8], [4, 2, '/root/writer/nested', 7, 1],
  ]) {
    const worker = source.threads.find(item => item.id === uuid(id));
    assert.equal(worker.parentId, parent && uuid(parent));
    assert.equal(worker.path, path);
    assert.equal(worker.model, 'gpt-6');
    assert.equal(worker.effort, 'high');
    assert.equal(worker.turns.length, 1);
    const [turn] = worker.turns;
    assert.equal(turn.id, uuid(10 * id));
    assert.equal(turn.rootId, uuid(10));
    assert.equal(turn.status, 'complete');
    assert.equal(turn.samples, id === 1 ? 2 : 1);
    assert.deepEqual(turn.baseline, tokens(baseline));
    assert.deepEqual(turn.usage, tokens(delta));
    assert.deepEqual(turn.total, tokens(baseline + delta));
    assert.deepEqual(turn.issues, []);
  }
  const [root] = source.threads[0].turns;
  assert.deepEqual([root.startedAt, root.cutoff, root.endedAt], [at(1), at(7), at(9)]);
});

test('Codex usage distinguishes zero from missing, reset, compaction, unverified deltas and aborts', needsSqlite, t => {
  const { thread, append, read } = usageSource(project(t));
  thread(1);
  const incomplete = count(7, 12, 4, 4);
  delete incomplete.payload.info.total_token_usage.cached_input_tokens;
  incomplete.payload.info.last_token_usage.reasoning_output_tokens = -1;
  append(1, start(1, 10), end(2, 10),
    start(3, 11), count(4, 11, 0, 0), end(5, 11),
    start(6, 12), incomplete, end(8, 12),
    start(9, 13), event(10, 'context_compacted', 13, 13), count(11, 13, 1, 1), end(12, 13),
    start(13, 14), count(14, 14, 7, 5), count(15, 14, 8, 1), event(16, 'turn_aborted', 14, 14));
  const [absent, zero, partial, reset, gap] = read().threads[0].turns;
  assert.equal(absent.samples, 0);
  assert.equal(absent.usage.total_tokens, null);
  assert.ok(absent.issues.includes('missing-sample'));
  assert.deepEqual(zero.usage, tokens(0));
  assert.deepEqual(partial.usage, { ...tokens(4), cached_input_tokens: null, reasoning_output_tokens: null });
  assert.ok(partial.issues.includes('missing-counter'));
  assert.equal(reset.usage.total_tokens, null);
  assert.ok(reset.issues.includes('counter-reset'));
  assert.ok(reset.issues.includes('compaction'));
  assert.equal(gap.usage.total_tokens, null, 'a later matching delta cannot fill a gap');
  assert.ok(gap.issues.includes('unverified-delta'));
  assert.equal(gap.status, 'aborted');
});

test('Codex usage excludes wrong roots, unsupported builds, unsafe rollouts, malformed lines and forged forks', needsSqlite, t => {
  const p = project(t);
  const { thread, append, read, file } = usageSource(p);
  thread(1);
  append(1, start(1, 10), count(2, 10, 4, 4));
  thread(2, '/root/foreign', 1, { cwd: p.dir });
  thread(3, '/root/version', 1, { version: 'PRIVATE-BUILD' });
  thread(4, '/root/escape', 1, { rollout: join(p.dir, 'PRIVATE-ESCAPE') });
  thread(5, '/root/fork', 1);
  append(5, start(1, 10), count(2, 10, 8, 8), start(3, 50, 10), count(4, 50, 10, 2, 10));
  thread(6, '/root/broken', 1);
  append(6, start(1, 60, 10));
  appendFileSync(file(6), JSON.stringify(count(2, 60, 1, 1, 10)).slice(0, -2) + 'PRIVATE-ERROR\n');
  thread(7, '/root/mismatch', 1);
  append(7, start(1, 70, 10), count(2, 80, 1, 1, 10));
  const source = read();
  assert.deepEqual(source.threads.map(worker => worker.id), [uuid(1)]);
  assert.deepEqual(new Set(source.issues), new Set([
    'foreign-worktree', 'unsupported-client', 'invalid-rollout', 'ambiguous-fork', 'unsupported-format', 'ambiguous-boundary',
  ]));
  assert.doesNotMatch(JSON.stringify(source), privateFields);
});

const centralConfig = () => ({ ...workflowConfig(), schema_version: 3, audit: { storage: 'central', summary: false } });

function usage(p, task, ...args) {
  const result = p.ok(['usage', task, ...args]);
  assert.doesNotMatch(result.out, privateFields);
  return JSON.parse(result.stdout).codex_usage;
}

function usageReport(p, task, audit, followUp) {
  const result = p.ok(['report', task, ...(followUp ? ['--follow-up', followUp] : [])]);
  assert.doesNotMatch(result.out, privateFields);
  const scope = followUp ? join('follow-ups', followUp) : '';
  return JSON.parse(readFileSync(join(audit.audit_dir, scope, 'metrics/agents.json'), 'utf8')).codex_usage;
}

function accounting(t) {
  const p = project(t, centralConfig());
  const source = usageSource(p);
  source.thread(1);
  const { taskPath, audit } = p.start('accounting', codex);
  bind(p, taskPath);
  const capture = () => usage(p, taskPath, '--capture');
  const reconcile = () => usage(p, taskPath, '--reconcile');
  const snapshots = () => readTree(join(audit.audit_dir, 'evidence/codex-usage'));
  function finish() {
    const pinned = snapshots();
    assert.ok(Object.keys(pinned).length);
    const final = reconcile();
    const saved = snapshots();
    for (const [name, bytes] of Object.entries(pinned)) assert.deepEqual(saved[name], bytes);
    assert.deepEqual(reconcile(), final, 'replaying the same data must return the same measurements');
    assert.deepEqual(snapshots(), saved, 'unchanged reconciliation must not publish another revision');
    const report = usageReport(p, taskPath, audit);
    assert.deepEqual(report.rows, final.rows);
    assert.deepEqual(report.totals, final.totals);
    assert.equal(report.status, final.status);
    assert.deepEqual(report.field_coverage, final.field_coverage);
    return final;
  }
  return { ...source, capture, reconcile, finish, snapshots, metrics: join(audit.audit_dir, 'metrics') };
}

for (const [label, early, missing] of [
  ['early capture, later missing cache writes', true, true],
  ['late capture, same missing cache writes', false, true],
  ['early capture, all counters present', true, false],
]) {
  test('Codex accounting reconciles through the last pinned sample with ' + label, needsSqlite, t => {
    const { append, capture, finish } = accounting(t);
    const second = count(3, 10, 10, 7);
    if (missing) delete second.payload.info.last_token_usage.cache_write_input_tokens;
    append(1, start(1, 10), count(2, 10, 3, 3));
    if (early) assert.deepEqual(capture().totals, tokens(3));
    append(1, second);
    if (!early) capture();
    append(1, end(4, 10), start(5, 11), count(6, 11, 15, 5));
    const final = finish();
    const expected = { ...tokens(10), cache_write_input_tokens: missing ? null : 10 };
    assert.equal(final.rows.length, 1, 'exclude the turn used for reconciliation');
    const [row] = final.rows;
    assert.deepEqual(final.totals, expected);
    assert.deepEqual(row.usage, expected);
    assert.deepEqual(row.total, tokens(10));
    assert.deepEqual([row.status, row.samples, row.cutoff, row.ended_at], ['complete', 2, at(3), at(4)]);
    assert.equal(final.status, missing ? 'partial' : 'observed');
    assert.equal(final.field_coverage.cache_write_input_tokens, missing ? 0 : 1);
    assert.equal(final.field_coverage.total_tokens, 1);
    assert.equal(final.issues.includes('missing-counter'), missing);
    assert.ok(!final.issues.includes('earlier-observation-retained'));
    assert.ok(!final.issues.includes('missing-final'));
  });
}

// Each new cumulative sample is internally consistent. Only the increment
// since the preceding, unpinned turn exposes the provider inconsistency.
for (const [field, cumulative, last, issue] of [
  ['cached_input_tokens', 80, 20, 'inconsistent-subset'],
  ['reasoning_output_tokens', 30, 10, 'inconsistent-subset'],
  ['total_tokens', 165, 20, 'provider-total-discrepancy'],
]) {
  test('Codex accounting reports inconsistent ' + field + ' after subtracting the prior turn', needsSqlite, t => {
    const { append, capture, finish } = accounting(t);
    const prior = count(2, 10, 10, 10);
    const next = count(5, 11, 11, 1);
    if (field === 'total_tokens') {
      prior.payload.info.total_token_usage.total_tokens = 145;
      prior.payload.info.last_token_usage.total_tokens = 145;
    }
    next.payload.info.total_token_usage[field] = cumulative;
    next.payload.info.last_token_usage[field] = last;
    append(1, start(1, 10), prior, end(3, 10), start(4, 11), next);
    capture();
    append(1, end(6, 11));
    const final = finish();
    assert.equal(final.rows.length, 1);
    assert.equal(final.totals.total_tokens, field === 'total_tokens' ? 20 : 15);
    assert.equal(final.status, 'partial');
    assert.ok(final.issues.includes(issue));
    assert.ok(final.rows[0].issues.includes(issue));
  });
}

test('Codex accounting flags an impossible fork increment even when later samples mask it', needsSqlite, t => {
  const { thread, append, read } = usageSource(project(t));
  thread(1);
  thread(2, '/root/writer', 1);
  const prefix = [start(1, 10), count(2, 10, 10, 10)];
  append(1, ...prefix, end(8, 10));
  const bad = count(4, 20, 11, 1, 10);
  bad.payload.info.total_token_usage.cached_input_tokens = 80;
  bad.payload.info.last_token_usage.cached_input_tokens = 20;
  const later = count(5, 20, 14, 3, 10);
  later.payload.info.last_token_usage.cached_input_tokens = 4;
  append(2, ...prefix, start(3, 20, 10), bad, later, end(6, 20, 10));
  const [worker] = read().threads[1].turns;
  assert.deepEqual(worker.baseline, tokens(10));
  assert.equal(worker.usage.total_tokens, 60);
  assert.ok(worker.issues.includes('inconsistent-subset'));
});

test('Codex accounting checks fork deltas even when the last subset is missing', needsSqlite, t => {
  const { thread, append, read } = usageSource(project(t));
  thread(1);
  thread(2, '/root/writer', 1);
  const prefix = [start(1, 10), count(2, 10, 10, 10)];
  append(1, ...prefix, end(8, 10));
  const next = count(4, 20, 11, 1, 10);
  next.payload.info.total_token_usage.reasoning_output_tokens = 30;
  delete next.payload.info.last_token_usage.reasoning_output_tokens;
  append(2, ...prefix, start(3, 20, 10), next, end(5, 20, 10));
  const [worker] = read().threads[1].turns;
  assert.deepEqual(worker.usage, { ...tokens(1), reasoning_output_tokens: null });
  assert.ok(worker.issues.includes('missing-counter'));
  assert.ok(worker.issues.includes('inconsistent-subset'));
});

test('Codex accounting accepts valid inherited increments and distinguishes missing from zero subsets', needsSqlite, t => {
  const { thread, append, read } = usageSource(project(t));
  thread(1);
  const prefix = [start(1, 10), count(2, 10, 10, 10)];
  append(1, ...prefix, end(8, 10));
  for (const id of [2, 3, 4]) {
    thread(id, '/root/worker' + id, 1);
    const next = count(4, id * 10, 11, 1, 10);
    if (id === 3) {
      next.payload.info.total_token_usage.cached_input_tokens = 60;
      next.payload.info.last_token_usage.cached_input_tokens = 0;
    }
    if (id === 4) delete next.payload.info.last_token_usage.cached_input_tokens;
    append(id, ...prefix, start(3, id * 10, 10), next, end(5, id * 10, 10));
  }
  const [valid, zero, missing] = read().threads.slice(1).map(thread => thread.turns[0]);
  assert.deepEqual(valid.usage, tokens(1));
  assert.deepEqual(valid.issues, []);
  assert.deepEqual(zero.usage, { ...tokens(1), cached_input_tokens: 0 });
  assert.deepEqual(zero.issues, []);
  assert.deepEqual(missing.usage, { ...tokens(1), cached_input_tokens: null });
  assert.deepEqual(missing.issues, ['missing-counter']);
});

test('Codex accounting preserves evidence against truncation, reset, conflicting duplicates and identity changes', needsSqlite, t => {
  const { thread, append, file, capture, reconcile, snapshots } = accounting(t);
  thread(2, '/root/writer', 1);
  append(1, start(1, 10), count(2, 10, 4, 4));
  const first = [start(3, 20, 10), count(4, 20, 1, 1, 10)];
  const second = count(5, 20, 3, 2, 10);
  append(2, ...first, second);
  const original = capture().rows.find(row => row.parent);
  const pinned = snapshots();
  assert.deepEqual(original.usage, tokens(3));
  append(1, end(9, 10));
  const reset = count(6, 20, 10, 7, 10);
  reset.payload.info.total_token_usage.cache_write_input_tokens = 1;
  delete reset.payload.info.last_token_usage.cache_write_input_tokens;
  const conflict = count(6, 20, 3, 2, 10);
  conflict.payload.info.last_token_usage.cache_write_input_tokens = 0;
  const missing = count(6, 20, 10, 6, 10);
  delete missing.payload.info.last_token_usage.cache_write_input_tokens;
  for (const [label, rows] of [
    ['truncated', first],
    ['changed fork baseline', [start(1, 10), count(2, 10, 4, 4), first[0],
      count(4, 20, 5, 1, 10), count(5, 20, 7, 2, 10), count(6, 20, 14, 7, 10)]],
    ['rewritten pinned sample before missing field', [...first, count(5, 20, 4, 3, 10), missing]],
    ['counter reset with a missing last value', [...first, second, reset]],
    ['conflicting duplicate', [...first, second, conflict]],
    ['turn moved to another instance', []],
  ]) {
    writeFileSync(file(2), '');
    if (rows.length) append(2, ...rows);
    else {
      thread(3, '/root/other', 1);
      append(3, ...first, second, count(6, 20, 10, 7, 10), end(7, 20, 10));
    }
    const saved = reconcile();
    assert.equal(saved.status, 'partial', label);
    assert.ok(saved.issues.includes('earlier-observation-retained'), label);
    assert.equal(saved.rows.length, 2, label);
    const child = saved.rows.find(row => row.parent);
    assert.equal(child.instance, original.instance, label);
    assert.deepEqual(child.usage, original.usage, label);
    assert.equal(child.cutoff, original.cutoff, label);
    const after = snapshots();
    for (const [name, bytes] of Object.entries(pinned)) assert.deepEqual(after[name], bytes, label);
  }
});

test('Codex accounting separates observed tokens from unavailable API requests in the report', needsSqlite, t => {
  const { append, capture, finish, metrics } = accounting(t);
  append(1, start(1, 10), count(2, 10, 10, 10));
  capture();
  append(1, end(3, 10));
  const final = finish();
  assert.equal(final.status, 'observed');
  assert.equal(final.totals.total_tokens, 150);
  assert.equal(final.request_count, null);
  assert.deepEqual(JSON.parse(readFileSync(join(metrics, 'agents.json'), 'utf8')).agents, []);
  assert.equal(readFileSync(join(metrics, 'agents.csv'), 'utf8').trim().split('\n').length, 1);
  const summary = readFileSync(join(metrics, 'summary.md'), 'utf8');
  assert.match(summary, /Codex/i);
  assert.match(summary, /\b150\b/);
  assert.match(summary, /request[^\n]*(unknown|unavailable|not (?:captured|observed))/i);
  assert.doesNotMatch(summary, /No bound agent\/request observations/i);
});

test('Codex usage requires central storage and current binding, and keeps missing client data unknown', t => {
  const local = project(t);
  const localTask = local.start('local-usage', codex).taskPath;
  bind(local, localTask);
  const localBefore = local.taskFiles(localTask);
  local.fail(['usage', localTask, '--capture'], /central/i);
  assert.deepEqual(local.taskFiles(localTask), localBefore);

  const p = project(t, centralConfig());
  p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = uuid(1);
  const { taskPath, audit } = p.start('no-source', codex);
  bind(p, taskPath);
  const before = readTree(audit.audit_dir);
  for (const action of ['--capture', '--reconcile']) {
    p.fail(['usage', taskPath, action], sessionError, { env: { CODEX_THREAD_ID: uuid(2) } });
  }
  assert.deepEqual(readTree(audit.audit_dir), before);
  const missing = usage(p, taskPath, '--capture');
  assert.equal(missing.status, 'unavailable');
  assert.equal(missing.totals.total_tokens, null);
  assert.ok(missing.issues.length);
  assert.equal(existsSync(p.env.CODEX_HOME), false);
  assert.equal(existsSync(join(p.root, taskPath)), false);
});

test('Codex usage preserves all three exports if any one is ledger evidence, including follow-up reports', t => {
  const p = project(t, centralConfig());
  const { taskPath, audit } = p.start('metrics-evidence', codex);
  const session = bind(p, taskPath);
  const { record, put } = workflow(p, taskPath, audit);
  const head_sha = p.git('rev-parse', 'HEAD');
  for (const [scope, file] of [[null, 'agents.json'], ['F001', 'summary.md'], ['F002', 'agents.csv']]) {
    const prefix = scope ? 'follow-ups/' + scope + '/' : '';
    if (scope) record({ type: 'follow-up', action: 'start', follow_up_id: scope, session_id: session,
      context_mode: 'continued', prompt_path: put(prefix + 'prompt.md', 'Review the latest report.') });
    record(route(scope));
    usageReport(p, taskPath, audit, scope);
    const directory = join(audit.audit_dir, prefix, 'metrics');
    const initial = readTree(directory);
    assert.deepEqual(Object.keys(initial), ['agents.csv', 'agents.json', 'summary.md']);
    record({ type: 'delivery', state: 'published', open_items: [], head_sha,
      pr_url: 'https://github.com/owner/rt-demo/pull/42', evidence_path: prefix + 'metrics/' + file });
    usageReport(p, taskPath, audit, scope);
    assert.deepEqual(readTree(directory), initial, file + ' pins all three files in this scope');
    assert.equal(p.json(['resume', taskPath, ...codex]).audit.audit_id, audit.audit_id);
    if (scope) {
      const evidence_path = put(prefix + 'outcomes/001.md', 'Checked the export.');
      record({ type: 'outcome', follow_up_id: scope, outcome: 'completed', evidence_path });
      record({ type: 'follow-up', action: 'finish', follow_up_id: scope, outcome: 'completed', evidence_path });
    }
  }
});

for (const collision of ['unreadable', 'retired']) {
  test('Codex usage withholds attribution when a reused path has an earlier ' + collision + ' worker', needsSqlite, t => {
    const p = project(t, centralConfig());
    const { thread, append, file } = usageSource(p);
    const { taskPath, audit } = p.start('path-reuse', codex);
    bind(p, taskPath);
    const { record, dispatch, result } = workflow(p, taskPath, audit);
    record(route());
    record(dispatch('D001', 'implementer', 'new'));
    record(result('D001', 'writer'));
    thread(1);
    thread(2, '/root/writer', 1);
    append(1, start(1, 10), count(2, 10, 4, 4));
    if (collision === 'retired') {
      append(2, start(3, 20, 10), count(4, 20, 2, 2, 10), end(5, 20, 10));
      const first = usage(p, taskPath, '--capture');
      assert.deepEqual(first.rows.find(row => row.dispatch_id === 'D001').usage, tokens(2));
      const db = new DatabaseSync(join(p.env.CODEX_HOME, 'state_5.sqlite'));
      try { db.prepare('DELETE FROM thread_spawn_edges WHERE child_thread_id=?').run(uuid(2)); }
      finally { db.close(); }
    } else {
      appendFileSync(file(2), JSON.stringify(start(3, 20, 10)).slice(0, -2) + 'PRIVATE-ERROR\n');
    }
    thread(3, '/root/writer', 1);
    append(3, start(6, 30, 10), count(7, 30, 6, 6, 10), end(8, 30, 10));
    if (collision === 'unreadable') usage(p, taskPath, '--capture');
    append(1, end(9, 10));
    const final = usage(p, taskPath, '--reconcile');
    assert.equal(final.status, 'partial');
    assert.ok(final.issues.includes('ambiguous-path'));
    assert.equal(final.dispatches[0].matched, false);
    assert.deepEqual(final.totals, tokens(collision === 'retired' ? 12 : 10));
    const children = final.rows.filter(row => row.parent);
    assert.equal(children.length, collision === 'retired' ? 2 : 1);
    for (const child of children) {
      assert.equal(child.attribution, 'unattributed');
      assert.equal(child.worker_id, null);
      assert.equal(child.dispatch_id, null);
    }
  });
}

test('Codex usage keeps missing coverage from the previous coordinator after a clean rebind', needsSqlite, t => {
  const p = project(t, centralConfig());
  const { thread, append } = usageSource(p);
  const { taskPath, audit } = p.start('earlier-coverage', codex);
  bind(p, taskPath);
  thread(1);
  thread(2, '/root/worker', 1, { version: 'PRIVATE-BUILD' });
  append(1, start(1, 10), count(2, 10, 2, 2));
  usage(p, taskPath, '--capture');
  append(1, end(3, 10));
  const first = usage(p, taskPath, '--reconcile');
  assert.equal(first.status, 'partial');
  assert.ok(first.issues.includes('unsupported-client'));
  p.env.CODEX_THREAD_ID = p.env.CODEX_SESSION_ID = uuid(3);
  thread(3);
  append(3, start(4, 30), count(5, 30, 7, 7));
  bind(p, taskPath);
  usage(p, taskPath, '--capture');
  append(3, end(6, 30));
  for (const saved of [usage(p, taskPath, '--reconcile'), usageReport(p, taskPath, audit)]) {
    assert.equal(saved.status, 'partial');
    assert.ok(saved.issues.includes('unsupported-client'));
    assert.deepEqual(saved.totals, tokens(9));
  }
});

test('Codex usage keeps earlier subtotals partial when the last token count has null info', needsSqlite, t => {
  const p = project(t, centralConfig());
  const { thread, append } = usageSource(p);
  const { taskPath } = p.start('null-final', codex);
  bind(p, taskPath);
  thread(1);
  append(1, start(1, 10), count(2, 10, 3, 3));
  usage(p, taskPath, '--capture');
  append(1, event(3, 'token_count', 10, 10, { info: null }), end(4, 10));
  const final = usage(p, taskPath, '--reconcile');
  assert.equal(final.status, 'partial');
  assert.ok(final.issues.includes('missing-sample'));
  assert.deepEqual(final.totals, tokens(3));
  assert.equal(final.rows[0].status, 'complete');
  assert.equal(final.rows[0].samples, 1);
  assert.equal(final.rows[0].cutoff, at(2));
});

test('Codex usage attributes path and UUID dispatches across resume, replacement and F001', needsSqlite, t => {
  const p = project(t, centralConfig());
  const { thread, append } = usageSource(p);
  const { taskPath: task, audit } = p.start('workers', codex);
  const session = bind(p, task);
  const { record, dispatch, result, put } = workflow(p, task, audit);
  record(route());
  thread(1);
  thread(2, '/root/writer', 1);
  append(1, start(1, 10), count(2, 10, 4, 4));
  append(2, start(3, 20, 10), count(4, 20, 2, 2, 10), end(5, 20, 10));
  record(dispatch('D001', 'implementer', 'new'));
  record(result('D001', 'writer'));
  usage(p, task, '--capture');
  append(1, end(6, 10), start(7, 11), count(8, 11, 5, 1));
  record({ type: 'follow-up', action: 'start', follow_up_id: 'F001', session_id: session, context_mode: 'continued',
    prompt_path: put('follow-ups/F001/prompt.md', 'Correct README.') });
  record(route('F001'));
  record(dispatch('D002', 'implementer', 'resume'));
  append(2, start(9, 21, 11), count(10, 21, 5, 3, 11), end(11, 21, 11));
  record(result('D002', 'writer', { outcome: 'partial' }));
  const replacement = dispatch('D003', 'implementer', 'resume');
  record({ ...replacement, mode: 'replacement', runtime_id: null, reason: 'Prior worker no longer available.' });
  thread(3, '/root/replacement', 1);
  append(3, start(12, 30, 11), count(13, 30, 6, 6, 11), end(14, 30, 11));
  record(result('D003', 'replacement', { runtime_id: session + ':' + uuid(3) }));
  usage(p, task, '--capture');
  append(1, end(15, 11));
  const all = usage(p, task, '--reconcile');
  assert.deepEqual(all.totals, tokens(16));
  const followUp = usageReport(p, task, audit, 'F001');
  assert.equal(followUp.rows.length, 3);
  assert.ok(followUp.rows.every(row => row.scope === 'F001'));
  assert.deepEqual(followUp.totals, tokens(10));
  assert.deepEqual(followUp.rows.find(row => row.worker_id === null).usage, tokens(1));
  for (const [id, scope, delta] of [['D001', null, 2], ['D002', 'F001', 3], ['D003', 'F001', 6]]) {
    const row = all.rows.find(item => item.dispatch_id === id);
    assert.equal(row.worker_id, 'W-implementer');
    assert.equal(row.scope, scope);
    assert.deepEqual(row.usage, tokens(delta));
  }
  assert.deepEqual(usageReport(p, task, audit).totals, all.totals);
});

test('Codex usage counts one native instance once when the ledger names its path and UUID under different workers', needsSqlite, t => {
  const p = project(t, centralConfig());
  const { thread, append } = usageSource(p);
  const { taskPath, audit } = p.start('conflicting-alias', codex);
  const session = bind(p, taskPath);
  const { record, dispatch, result } = workflow(p, taskPath, audit);
  record(route());
  record(dispatch('D001', 'implementer', 'new'));
  record(result('D001', 'writer'));
  record(dispatch('D002', 'code-reviewer', 'new', {
    ownership: ['READ ONLY'], review_areas: [{ id: 'docs', description: 'Check the heading.' }],
  }));
  record(result('D002', 'reviewer', { ...coverage, runtime_id: session + ':' + uuid(2) }));
  thread(1);
  thread(2, '/root/writer', 1);
  append(1, start(1, 10), count(2, 10, 4, 4));
  append(2, start(3, 20, 10), count(4, 20, 2, 2, 10), end(5, 20, 10));
  usage(p, taskPath, '--capture');
  append(1, end(6, 10));
  const final = usage(p, taskPath, '--reconcile');
  assert.equal(final.status, 'partial');
  assert.deepEqual(final.totals, tokens(6));
  assert.equal(final.rows.length, 2);
  const child = final.rows.find(row => row.attribution === 'unattributed');
  assert.deepEqual(child.usage, tokens(2));
  assert.equal(child.worker_id, null);
  assert.equal(child.dispatch_id, null);
  assert.ok(final.dispatches.every(call => !call.matched));
});

test('Codex usage offline capture uploads to the original audit, replays a lost acknowledgement and verifies every hash', async t => {
  const config = centralConfig();
  const p = project(t, config);
  const env = p.env;
  const source = DatabaseSync && usageSource(p);
  const credential_dir = join(env.HOME, 'credentials');
  mkdirSync(credential_dir);
  const settings = { schema_version: 1, credential_dir };
  writeFileSync(env.KORDRUN_AUDIT_CENTRAL_FILE, JSON.stringify(settings));
  const { taskPath, audit, audit_sync } = p.start('offline', codex);
  assert.equal(audit_sync.status, 'not-configured');
  assert.ok(audit_sync.pending.documents > 0);
  const session = bind(p, taskPath);
  const input = join(audit.scratch_dir, 'route.json');
  writeFileSync(input, JSON.stringify(route()));
  p.ok(['record', taskPath, '--input', input]);
  const resumed = p.json(['resume', taskPath, ...codex]);
  assert.equal(resumed.audit.audit_id, audit.audit_id);
  if (source) {
    source.thread(1);
    source.append(1, start(1, 10), count(2, 10, 7, 7), end(3, 10), start(4, 11), count(5, 11, 9, 2));
    const evidence = join(audit.audit_dir, 'evidence/codex-usage');
    assert.equal(usage(p, taskPath).status, 'unavailable');
    assert.equal(existsSync(evidence), false);
    appendFileSync(source.file(1), JSON.stringify(count(6, 11, 12, 3)));
    const active = usage(p, taskPath, '--capture');
    assert.equal(active.status, 'partial');
    assert.deepEqual(active.totals, tokens(2));
    assert.deepEqual(usageReport(p, taskPath, audit).totals, tokens(2));
    const pinned = readTree(evidence);
    assert.ok(Object.keys(pinned).length);
    writeFileSync(join(evidence, 'interrupted.tmp'), '{"incomplete":');
    appendFileSync(source.file(1), '\n');
    source.append(1, end(7, 11), start(8, 12), count(9, 12, 100, 88));
    assert.deepEqual(usage(p, taskPath).totals, tokens(2), 'status must not update a pin');
    const final = usage(p, taskPath, '--reconcile');
    assert.equal(final.status, 'observed');
    assert.deepEqual(final.totals, tokens(5), 'exclude previous and reconciliation turns');
    assert.deepEqual(usageReport(p, taskPath, audit).totals, final.totals);
    const reconciled = readTree(evidence);
    for (const [name, bytes] of Object.entries(pinned)) assert.deepEqual(reconciled[name], bytes);
    assert.deepEqual(usage(p, taskPath, '--reconcile').totals, final.totals);
    assert.deepEqual(readTree(evidence), reconciled, 'replay must not append duplicate evidence');
  }
  assert.equal(existsSync(join(p.root, taskPath)), false);
  assert.equal(p.git('status', '--porcelain', '--ignored'), '');

  // Loopback only. Store each revision once and drop the first acknowledgement.
  const posts = [], latest = new Map(), replies = new Map();
  const server = createServer(async (req, res) => {
    res.setHeader('content-type', 'application/json');
    if (req.method === 'GET') {
      if (req.url !== '/v1/projects/rt-demo/tasks/' + audit.audit_id) res.writeHead(404);
      return res.end(JSON.stringify({ documents: [...latest.values()] }));
    }
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    posts.push(body);
    const key = body.idempotency_key;
    if (replies.has(key)) return res.end(JSON.stringify({ ...replies.get(key), status: 'replayed' }));
    const documents = body.documents.map(doc => {
      const bytes = Buffer.from(doc.content_base64, 'base64');
      const entry = { path: doc.path, sha256: createHash('sha256').update(bytes).digest('hex'),
        revision: (latest.get(doc.path)?.revision ?? 0) + 1, new: true };
      latest.set(doc.path, entry);
      return entry;
    });
    const reply = { batch_id: 'batch-' + posts.length, status: 'accepted', documents, records: [], requests: { inserted: 0, existing: 0 } };
    replies.set(key, reply);
    if (posts.length === 1) return req.socket.destroy();
    res.end(JSON.stringify(reply));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => { server.closeAllConnections(); server.close(resolve); }));
  writeFileSync(env.KORDRUN_AUDIT_CENTRAL_FILE, JSON.stringify({ ...settings, service_url: 'http://127.0.0.1:' + server.address().port }));
  writeFileSync(join(credential_dir, 'rt-demo.json'), JSON.stringify({ schema_version: 1, project: 'rt-demo',
    kind: 'kordrun-audit-credential', credential: 'kordrun-ak1.0123456789abcdef.' + 'x'.repeat(43) }), { mode: 0o600 });
  const files = centralTaskFiles(p.root, { id: config.project.id, tasksRoot: config.tasks.root, repositorySlug: config.repository.slug }, { env });
  const sync = () => syncTask(files, taskPath, { explicit: true, env });
  const lost = await sync();
  assert.equal(lost.status, 'offline', JSON.stringify(lost));
  assert.equal(lost.pending.outbox, 1);
  const replay = await sync();
  assert.equal(replay.status, 'synced', JSON.stringify(replay));
  assert.deepEqual(posts[1], posts[0]);
  assert.ok(posts.every(post => post.task.audit_id === audit.audit_id && post.requests.length === 0));
  if (source) {
    assert.ok([...latest.keys()].some(path => path.startsWith('evidence/codex-usage/')));
    assert.ok(![...latest.keys()].some(path => path.endsWith('.tmp')));
    for (const doc of posts.flatMap(post => post.documents)) {
      assert.doesNotMatch(Buffer.from(doc.content_base64, 'base64').toString('utf8'), privateFields);
    }
  }
  const events = posts.flatMap(post => post.documents).filter(doc => /^records\/\d+\.json$/.test(doc.path))
    .map(doc => JSON.parse(Buffer.from(doc.content_base64, 'base64').toString('utf8')).event);
  assert.ok(events.some(e => e.type === 'provider-session' && e.provider === 'codex' && e.session_id === session));
  assert.ok(events.some(e => e.type === 'route' && e.route === 'lightweight'));
  const verified = await verifyTask(files, taskPath, { env });
  assert.equal(verified.status, 'complete', JSON.stringify(verified));
  assert.equal(verified.audit_id, audit.audit_id);
  assert.equal((await sync()).progress.batches, 0);
});
