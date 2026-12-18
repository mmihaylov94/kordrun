// Real runtime commands in temporary repositories. Agent identities are fixtures.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { openStore } from '../tools/workflow/audit-store.mjs';
import { recordTask } from '../tools/workflow/task-record.mjs';
import { centralTaskFiles, syncTask, verifyTask } from '../tools/workflow/audit-sync.mjs';
import { createProject, defaultConfig } from './runtime-fixtures.mjs';

const codex = ['--provider', 'codex'];
const route = (scope = null) => ({
  type: 'route', scope, route: 'lightweight', source: 'default', triggers: [], reason: null, quote: null,
  evidence_path: scope ? `follow-ups/${scope}/prompt.md` : 'prompts/001.md',
});

function project(t, config = defaultConfig()) {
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

function workflow(p, task) {
  const put = (path, text) => { p.write(task + '/' + path, text); return path; };
  function record(event, refusal) {
    const input = p.write('.scratch/event.json', JSON.stringify(event));
    const args = ['record', task, '--input', input];
    if (!refusal) return p.ok(args);
    const before = p.taskFiles(task);
    p.fail(args, refusal);
    assert.deepEqual(p.taskFiles(task), before, 'a refusal must leave the audit untouched');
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
  return { put, record, profile, dispatch, result };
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
  const p = project(t, { ...defaultConfig(), agents: { profiles: { implementer: { max_turns: 80 } } } });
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
    assert.throws(() => recordTask(p.root, task, { ...bad, runtime_id: session + ':' + alias },
      { tasksRoot: p.config.tasks.root, workflow: 'feature' }), /canonical/i);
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

test('Codex offline capture uploads to the original audit, replays a lost acknowledgement and verifies every hash', async t => {
  const config = { ...defaultConfig(), schema_version: 3, audit: { storage: 'central', summary: false } };
  const p = project(t, config);
  const env = p.env;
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
  const events = posts.flatMap(post => post.documents).filter(doc => /^records\/\d+\.json$/.test(doc.path))
    .map(doc => JSON.parse(Buffer.from(doc.content_base64, 'base64').toString('utf8')).event);
  assert.ok(events.some(e => e.type === 'provider-session' && e.provider === 'codex' && e.session_id === session));
  assert.ok(events.some(e => e.type === 'route' && e.route === 'lightweight'));
  const verified = await verifyTask(files, taskPath, { env });
  assert.equal(verified.status, 'complete', JSON.stringify(verified));
  assert.equal(verified.audit_id, audit.audit_id);
  assert.equal((await sync()).progress.batches, 0);
});
