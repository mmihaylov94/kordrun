import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { buildPlugin, installPlugin, verifyPlugin, canonicalDigest } from '../scripts/plugin-package.mjs';
import { startPortable, prepare, rootAt, bindPortable, captureHook } from '../tools/workflow/plugin-runtime.mjs';
import { readEvents, writeEvent } from '../tools/workflow/agent-audit.mjs';
import { openStore } from '../tools/workflow/audit-store.mjs';
import { recordTask, readTaskRecords, readFollowUp } from '../tools/workflow/task-record.mjs';
import { exportReport, followUpWindow } from '../tools/workflow/audit-report.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
// Machine-local inputs from the caller's environment (both name families) never reach these in-process and child runs.
delete process.env.CLAUDE_CONFIG_DIR;
for (const name of ['DAYFLOW_AUDIT_HOME','KORDRUN_AUDIT_HOME','DAYFLOW_COLLECTOR_HOME','KORDRUN_COLLECTOR_HOME','DAYFLOW_CLAUDE_BIN','KORDRUN_CLAUDE_EXECUTABLE','KORDRUN_MACHINE_FILE']) delete process.env[name];
function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'kordrun-plugin-'));
  t.after(() => {
    const part = relative(resolve(tmpdir()), resolve(dir));
    assert.ok(part.startsWith('kordrun-plugin-') && !part.includes(sep) && !part.includes('..'));
    rmSync(dir, {recursive:true,force:true,maxRetries:10,retryDelay:100});
  });
  return dir;
}
function git(root,...args) {
  const result = spawnSync('git',args,{cwd:root,encoding:'utf8',env:{...process.env,GIT_AUTHOR_NAME:'Fixture',GIT_AUTHOR_EMAIL:'fixture@example.invalid',GIT_COMMITTER_NAME:'Fixture',GIT_COMMITTER_EMAIL:'fixture@example.invalid'}});
  assert.equal(result.status,0,result.stderr); return result.stdout.trim();
}
function repository(dir,name='project',base='trunk') {
  const remote=join(dir,name+'-remote'),root=join(dir,name);
  mkdirSync(remote);git(remote,'init','--bare','--initial-branch='+base);
  git(dir,'clone',remote,root);
  writeFileSync(join(root,'README.md'),'# Independent project\n');
  git(root,'add','README.md');git(root,'commit','-m','Initial');git(root,'push','-u','origin',base);
  git(root,'remote','set-head','origin','--auto');return root;
}
function cli(runtime,root,args,env={}) {
  return spawnSync(process.execPath,[runtime,...args],{cwd:root,encoding:'utf8',timeout:20000,env:{...process.env,DAYFLOW_REQUIRE_OVERRIDES:'1',...env}});
}

test('artifact is deterministic, includes portable components and has no audit/service payload',t=>{
  const dir=fixture(t),a=buildPlugin({output:join(dir,'a')}),b=buildPlugin({output:join(dir,'b')});
  assert.equal(a.digest,b.digest);const meta=verifyPlugin(a.destination);
  assert.equal(a.source_hash,a.digest);assert.equal(a.file_count,Object.keys(meta.files).length+1);assert.equal(meta.source_hash,a.source_hash);assert.equal(meta.schema_version,2);
  for(const name of ['skills/task/SKILL.md','skills/bug/SKILL.md','skills/follow-up/SKILL.md','docs/FOLLOW_UP.md','docs/OUTCOMES.md','agents/planner.md','hooks/hooks.json','tools/workflow/plugin-runtime.mjs','tools/workflow/dispatch-profile.mjs','tools/workflow/process-runner.mjs','tools/workflow/verify-run.mjs','tools/workflow/verify-coordination.mjs','tools/workflow/ci-wait.mjs','tools/workflow/owner-lock.mjs']) assert.ok(meta.files[name],name+' ships in the artifact');
  for(const name of Object.keys(meta.files)) assert.doesNotMatch(name,/(?:docs\/tasks|collector|\.env|settings\.local|\.git\/)/);
  for(const name of ['tools/workflow/config-loader.mjs','tools/workflow/config-schema.mjs','tools/workflow/config-json.mjs','tools/workflow/project-context.mjs','tools/workflow/config-defaults.v1.json','docs/workflow-config/project-config.v1.schema.json','package.json']) assert.ok(meta.files[name],name+' ships with the loader');
  assert.equal(Object.keys(meta.files).some(name=>/kordrun\.config\.json$/.test(name)),false);
  assert.deepEqual(JSON.parse(readFileSync(join(a.destination,'package.json'),'utf8')),{name:'kordrun',version:JSON.parse(readFileSync(join(source,'package.json'),'utf8')).version,private:true});
  const home=join(dir,'Claude home');mkdirSync(home);writeFileSync(join(home,'settings.json'),'{"foreign":true}');
  const installed=installPlugin(a.destination,home,{configHomeSource:'flag'});assert.equal(installed.unchanged,false);
  assert.equal(installed.source_hash,a.source_hash);assert.equal(installed.version,a.version);assert.equal(installed.config_home_source,'flag');assert.deepEqual(installed.leftover_staging,[]);
  assert.equal(installPlugin(a.destination,home,{configHomeSource:'flag'}).unchanged,true);
  assert.equal(readFileSync(join(home,'settings.json'),'utf8'),'{"foreign":true}');
  writeFileSync(join(installed.target,'docs/extra.md'),'foreign');assert.throws(()=>installPlugin(a.destination,home,{configHomeSource:'flag'}),error=>error.reason==='unowned-files'&&error.message.includes('skills/kordrun'));
});

test('schema 2 updates accept pre-usage installs and reject an incomplete new runtime', t => {
  const { destination } = buildPlugin({ output: fixture(t) });
  const meta = verifyPlugin(destination);
  const modules = ['tools/workflow/codex-source.mjs', 'tools/workflow/codex-usage.mjs'];
  const text = new Map(Object.keys(meta.files).map(name => [name, readFileSync(join(destination, name), 'utf8')]));
  for (const name of modules) {
    assert.ok(text.delete(name));
    rmSync(join(destination, name));
  }
  const manifest = '.claude-plugin/plugin.json';
  const original = readFileSync(join(source, 'plugin', manifest), 'utf8');
  const json = x => JSON.stringify(x, null, 2) + '\n';
  function rebuild() {
    const base = JSON.parse(original);
    text.set(manifest, json(base));
    const source_hash = canonicalDigest(text);
    const version = base.version + '.' + source_hash.slice(0, 12);
    text.set(manifest, json({ ...base, version }));
    const files = {};
    for (const [name, bytes] of text) {
      writeFileSync(join(destination, name), bytes);
      files[name] = createHash('sha256').update(bytes).digest('hex');
    }
    writeFileSync(join(destination, 'kordrun-install.json'), json({ owner: 'kordrun', schema_version: 2, source_hash, version, files }));
  }
  rebuild();
  assert.throws(() => verifyPlugin(destination), /incomplete Codex usage/);
  text.set('tools/workflow/plugin-runtime.mjs', '// Previous runtime without a usage command.\n');
  rebuild();
  assert.equal(verifyPlugin(destination).schema_version, 2);
});

test('artifact identity ignores checkout CRLF differences and installer refuses foreign folders',t=>{
 const dir=fixture(t),copy=join(dir,'source');mkdirSync(copy);cpSync(join(source,'plugin'),join(copy,'plugin'),{recursive:true});
 mkdirSync(join(copy,'tools/workflow'),{recursive:true});
 const crlf=file=>readFileSync(join(source,file),'utf8').replace(/\r?\n/g,'\r\n');
 for(const name of ['start-task.mjs','task-record.mjs','fingerprint.mjs','agent-audit.mjs','audit-report.mjs','audit-store.mjs','plugin-runtime.mjs','project-context.mjs','config-loader.mjs','config-schema.mjs','config-json.mjs','command-render.mjs','verification.mjs','delivery.mjs','ci-readiness.mjs','dispatch-profile.mjs','machine-local.mjs','ci-inventory.mjs','verification-route.mjs','device-scope.mjs','progress.mjs','process-runner.mjs','verify-run.mjs','verify-coordination.mjs','output-diagnostics.mjs','ci-wait.mjs','frontmatter.mjs','routing.mjs','audit-hash.mjs','audit-central-config.mjs','task-files.mjs','audit-sync.mjs','owner-lock.mjs','codex-source.mjs','codex-usage.mjs','config-defaults.v1.json']) {
  writeFileSync(join(copy,'tools/workflow',name),crlf('tools/workflow/'+name));
 }
 mkdirSync(join(copy,'docs/workflow-config'),{recursive:true});
 writeFileSync(join(copy,'docs/workflow-config/project-config.v1.schema.json'),crlf('docs/workflow-config/project-config.v1.schema.json'));
 writeFileSync(join(copy,'docs/workflow-config/project-config.v2.schema.json'),crlf('docs/workflow-config/project-config.v2.schema.json'));
 writeFileSync(join(copy,'docs/workflow-config/project-config.v3.schema.json'),crlf('docs/workflow-config/project-config.v3.schema.json'));
 writeFileSync(join(copy,'package.json'),crlf('package.json'));
 assert.equal(buildPlugin({root:copy,output:join(dir,'copy')}).digest,buildPlugin({output:join(dir,'original')}).digest);
 const home=join(dir,'home');mkdirSync(join(home,'skills/kordrun'),{recursive:true});writeFileSync(join(home,'skills/kordrun/keep.md'),'keep');
 const artifact=buildPlugin({output:join(dir,'other')});assert.throws(()=>installPlugin(artifact.destination,home),error=>error.reason==='not-managed'&&error.message.includes('skills/kordrun'));
 assert.equal(readFileSync(join(home,'skills/kordrun/keep.md'),'utf8'),'keep');
});

test('installed launcher works in a different repository with no copied workflows and trunk default',t=>{
 const dir=fixture(t),root=repository(dir),artifact=buildPlugin({output:join(dir,'artifact')});
 const install=installPlugin(artifact.destination,join(dir,'user'));const runtime=join(install.target,'tools/workflow/plugin-runtime.mjs');
 let result=cli(runtime,root,['prepare']);assert.equal(result.status,0,result.stderr);
 writeFileSync(join(root,'.kordrun/prompt.md'),'Build a small feature.');
 result=cli(runtime,root,['start','example','--prompt-file','.kordrun/prompt.md']);assert.equal(result.status,0,result.stderr);
 const started=JSON.parse(result.stdout),task=JSON.parse(readFileSync(join(root,started.taskPath,'task.json')));
 assert.equal(Object.hasOwn(started,'root'),false,'runtime start output no longer prints the absolute root');
 assert.deepEqual(task.launch_arguments,{slug:'example',workflow:null,branch:null,base:null});assert.equal(Object.hasOwn(task,'configuration'),false);
 assert.equal(task.default_branch,'trunk');assert.equal(task.base_ref,'origin/trunk');assert.match(task.branch,/^feat\//);
 assert.equal(task.runtime,'kordrun-bootstrap-v1');assert.equal(task.runtime_artifact.source_hash,artifact.source_hash);assert.equal(task.runtime_artifact.version,artifact.version);assert.equal(existsSync(join(install.target,'docs/tasks')),false);
 assert.equal(existsSync(join(root,'.claude')),false);
 result=cli(runtime,root,['bind',started.taskPath,'--session','test-session']);assert.equal(result.status,0,result.stderr);
 const hook=spawnSync(process.execPath,[runtime,'hook'],{cwd:root,input:JSON.stringify({hook_event_name:'SubagentStart',cwd:root,session_id:'test-session',agent_id:'installed-worker',agent_type:'kordrun:planner'}),encoding:'utf8',env:{...process.env,DAYFLOW_REQUIRE_OVERRIDES:'1'}});
 assert.equal(hook.status,0,hook.stderr);assert.equal(readEvents(root)[0].configured_model,'opus');
 writeFileSync(join(root,'.kordrun/event.json'),JSON.stringify({type:'checkpoint',stage:'test',next_action:'Review',open_items:[]}));
 result=cli(runtime,root,['record',started.taskPath,'--input','.kordrun/event.json','--adopt-legacy']);assert.equal(result.status,0,result.stderr);
 result=cli(runtime,root,['resume',started.taskPath,'--workflow','feature']);assert.equal(result.status,0,result.stderr);
 result=cli(runtime,root,['resume',started.taskPath,'--workflow','bug']);assert.notEqual(result.status,0);
 result=cli(runtime,root,['report',started.taskPath]);assert.equal(result.status,0,result.stderr);
 assert.ok(existsSync(join(root,started.taskPath,'metrics/agents.json')));
 assert.equal(existsSync(join(install.target,'.dayflow')),false);
 const events=join(root,started.taskPath,'records');const first=readdirSync(events).find(n=>/^\d+\.json$/.test(n));
 const metadata=JSON.parse(readFileSync(join(events,first)));assert.equal(metadata.event.stage,'test');
 git(root,'switch','trunk');result=cli(runtime,root,['resume',started.taskPath]);assert.notEqual(result.status,0);
});

test('bug branches, named branch reuse, protected branches, dirty trees and unsupported config are enforced',t=>{
 const dir=fixture(t),root=repository(dir);
 assert.throws(()=>startPortable({cwd:root,slug:'wrong',prompt:'x',workflow:'bug',branch:'feat/wrong'}),/bug\//);
 assert.throws(()=>startPortable({cwd:root,slug:'protected',prompt:'x',branch:'trunk'}),/default branch/);
 writeFileSync(join(root,'kordrun.config.json'),'{}');assert.throws(()=>startPortable({cwd:root,slug:'config',prompt:'x'}),/commit or restore kordrun\.config\.json/);
 rmSync(join(root,'kordrun.config.json'));
 writeFileSync(join(root,'unrelated.txt'),'keep');assert.throws(()=>startPortable({cwd:root,slug:'dirty',prompt:'x'}),/not clean/);
 rmSync(join(root,'unrelated.txt'));
 git(root,'switch','-c','feat/config');writeFileSync(join(root,'kordrun.config.json'),'{}');git(root,'add','kordrun.config.json');git(root,'commit','-m','Future config');git(root,'switch','trunk');
 assert.throws(()=>startPortable({cwd:root,slug:'other-base',prompt:'x',base:'feat/config'}),/adds kordrun\.config\.json[\s\S]*start from a checkout of that commit/);
 assert.equal(git(root,'branch','--show-current'),'trunk');assert.equal(git(root,'status','--porcelain'),'');assert.equal(git(root,'worktree','list','--porcelain').split('\n').filter(line=>line.startsWith('worktree ')).length,1);
 git(root,'switch','-c','bug/existing');
 const started=startPortable({cwd:root,slug:'reuse',prompt:'bug',workflow:'bug',branch:'bug/existing'});
 assert.equal(started.branchMode,'existing-local');assert.equal(started.branch,'bug/existing');
});

test('global hooks leave unbound and legacy sessions untouched, capture bound profiles and project-local records',t=>{
 const dir=fixture(t),root=repository(dir),other=repository(dir,'other');
 const payload={hook_event_name:'SubagentStart',session_id:'bound-session',agent_id:'agent-one',agent_type:'kordrun:planner'};
 assert.equal(captureHook(payload,{cwd:other,store:null}),false);assert.equal(existsSync(join(other,'.dayflow')),false);
 const started=startPortable({cwd:root,slug:'hooks',prompt:'x'});
 bindPortable(root,started.taskPath,'bound-session',{store:null});
 assert.equal(captureHook(payload,{cwd:root,store:null,installedRoot:join(source,'plugin')}),true);
 const [event]=readEvents(root);assert.equal(event.configured_model,'opus');assert.equal(event.configured_effort,'high');assert.equal(event.observed_model,null);
 assert.equal(captureHook({...payload,session_id:'unbound'},{cwd:root,store:null}),false);
 // A legacy task (no runtime key) bound to the session is captured with the legacy hook shape; another runtime is not.
 const file=join(root,started.taskPath,'task.json'),metadata=JSON.parse(readFileSync(file));delete metadata.runtime;writeFileSync(file,JSON.stringify(metadata));
 assert.equal(captureHook(payload,{cwd:root,store:null}),true);assert.equal(readEvents(root).length,2);
 writeFileSync(file,JSON.stringify({...metadata,runtime:'some-other-runtime'}));
 assert.equal(captureHook(payload,{cwd:root,store:null}),false);assert.equal(readEvents(root).length,2);
});

test('existing collector store registers exact worktree/session and rejects cross-project binding',t=>{
 const dir=fixture(t),root=repository(dir),other=repository(dir,'other'),store=openStore(join(dir,'store'),{create:true});
 const one=startPortable({cwd:root,slug:'one',prompt:'x'}),two=startPortable({cwd:other,slug:'two',prompt:'x'});
 bindPortable(root,one.taskPath,'same-session',{store});
 assert.ok(store.projectFor(root));assert.equal(store.sessionRecord('same-session').worktree_root,rootAt(root));
 assert.throws(()=>bindPortable(other,two.taskPath,'same-session',{store}),/different worktree/);
 captureHook({hook_event_name:'SessionEnd',session_id:'same-session'},{cwd:root,store});
 assert.equal(readEvents(root).length,0);assert.equal(store.readSessionEvents('same-session').length,1);
});

test('symlinked workflow directories are refused before writing',t=>{
 const dir=fixture(t),root=repository(dir),external=join(dir,'outside');mkdirSync(external);
 try{symlinkSync(external,join(root,'docs'),process.platform==='win32'?'junction':'dir');}catch(e){if(['EPERM','EACCES'].includes(e.code)){t.skip('symlink permissions unavailable');return;}throw e;}
 assert.throws(()=>prepare(root),/symlinks/);assert.deepEqual(readdirSync(external),[]);
});


test('legacy project hooks prevent mixed workflow capture without altering their settings',t=>{
 const dir=fixture(t),root=repository(dir);mkdirSync(join(root,'.claude'));
 const content=JSON.stringify({hooks:{SessionStart:[{hooks:[{type:'command',command:'node tools/workflow/agent-audit.mjs hook'}]}]}});
 writeFileSync(join(root,'.claude/settings.json'),content);
 assert.throws(()=>startPortable({cwd:root,slug:'mixed',prompt:'x'}),/legacy audit hooks/);
 assert.equal(readFileSync(join(root,'.claude/settings.json'),'utf8'),content);
 assert.equal(existsSync(join(root,'docs/tasks')),false);
});


function auditFixture(t) {
 const dir=fixture(t),root=repository(dir),taskPath='docs/tasks/follow-up-fixture';
 git(root,'switch','-c','feat/follow-up-fixture');
 const task=join(root,taskPath);mkdirSync(task,{recursive:true});
 writeFileSync(join(task,'task.json'),JSON.stringify({id:'follow-up-fixture',branch:'feat/follow-up-fixture',workflow:'feature',runtime:'kordrun-bootstrap-v1'}));
 const evidence=(path,content='Evidence for '+path)=>{mkdirSync(join(task,path,'..'),{recursive:true});writeFileSync(join(task,path),content);return path;};
 const record=event=>recordTask(root,taskPath,event);
 const start=(id='F001',session='parent-one',mode='continued',action='start')=>record({type:'follow-up',action,follow_up_id:id,session_id:session,context_mode:mode,prompt_path:evidence('follow-ups/'+id+'/'+action+'-'+session+'.md')});
 const finish=(id='F001',outcome='completed')=>record({type:'follow-up',action:'finish',follow_up_id:id,outcome,evidence_path:evidence('follow-ups/'+id+'/closure.md')});
 const dispatch=(id,mode='new',runtime=null)=>record({type:'dispatch',dispatch_id:id,worker_id:'W-impl',mode,role:'kordrun:implementer',runtime_id:runtime,prompt_path:evidence('agents/'+id+'-prompt.md'),...(mode==='replacement'?{reason:'Original agent unavailable in the new parent session.'}:{})});
 const result=(id,runtime='actual-agent-one')=>record({type:'result',dispatch_id:id,runtime_id:runtime,outcome:'completed',result_path:evidence('agents/'+id+'-result.md')});
 return {root,task,taskPath,evidence,record,start,finish,dispatch,result};
}

test('follow-up preserves parent evidence, sequences rounds and reuses actual worker identity',t=>{
 const f=auditFixture(t);f.dispatch('D001');f.result('D001');
 const first=readFileSync(join(f.task,'records/000001.json'));
 f.record({type:'delivery',state:'published',head_sha:'a'.repeat(40),pr_url:'https://github.com/example/project/pull/1',open_items:['CI'],evidence_path:f.evidence('published.md')});
 f.start();assert.doesNotMatch(readFileSync(join(f.task,'status.md'),'utf8'),/Delivery observed: published/);
 assert.throws(()=>f.start('F003'),/sequential/);
 assert.throws(()=>f.dispatch('D002','resume'),/known runtime ID/);
 assert.throws(()=>f.dispatch('D002','resume','pretend-agent'),/known runtime ID/);
 f.dispatch('D002','resume','actual-agent-one');
 assert.throws(()=>f.finish(),/Join active/);
 f.result('D002');f.finish();
 assert.throws(()=>f.dispatch('D003','resume','actual-agent-one'),/next follow-up/);
 f.start('F002');f.dispatch('D003','resume','actual-agent-one');f.result('D003');f.finish('F002');
 assert.equal(readFollowUp(f.root,f.taskPath,'F001').finish.event.outcome,'completed');
 assert.match(readFileSync(join(f.task,'status.md'),'utf8'),/F002/);
 assert.ok(readFileSync(join(f.task,'records/000001.json')).equals(first));
 assert.throws(()=>f.start('F002'),/sequential/);
 writeFileSync(join(f.task,'follow-ups/F001/start-parent-one.md'),'changed request');
 assert.throws(()=>readTaskRecords(f.root,f.taskPath),/changed audit evidence/);
});

test('follow-up recovery records reconstructed context and prevents false cross-session reuse',t=>{
 const f=auditFixture(t);f.start();f.dispatch('D001');f.result('D001');
 f.start('F001','parent-two','reconstructed','continue');
 assert.throws(()=>f.dispatch('D002','resume','actual-agent-one'),/across parent sessions/);
 f.dispatch('D002','replacement');f.result('D002','actual-agent-two');f.finish();
 const round=readFollowUp(f.root,f.taskPath,'F001');assert.equal(round.continuations[0].event.context_mode,'reconstructed');
 const delivery={type:'delivery',head_sha:'a'.repeat(40),pr_url:'https://github.com/example/project/pull/1',open_items:[],evidence_path:f.evidence('merged.md')};
 for(const state of ['published','ready','merged'])f.record({...delivery,state});
 assert.throws(()=>f.start('F002'),/Merged work/);
 assert.throws(()=>f.record({type:'follow-up',action:'start',follow_up_id:'F002',session_id:'x',context_mode:'continued',prompt_path:'../escape.md'}));
});

test('follow-up windows use explicit sessions and event timestamps, never arrival-time or identity guesses',()=>{
 const at=second=>'2026-01-01T00:00:'+String(second).padStart(2,'0')+'.000Z';
 const round={id:'F001',start:{recorded_at:at(10),event:{session_id:'s1'}},continuations:[{event:{session_id:'s2'}}],finish:{recorded_at:at(20)}};
 const events=[{session_id:'s1',timestamp:at(9)},{session_id:'s1',timestamp:at(10),recorded_at:at(30)},
  {session_id:'s2',timestamp:at(19)},{session_id:'s2',timestamp:at(20)},
  {session_id:'foreign',timestamp:at(15)},{session_id:'s1',recorded_at:at(15)}];
 const window=followUpWindow(events,round);
 assert.deepEqual(window.events,[events[1],events[2]]);assert.equal(window.metadata.missing_timestamp_events_excluded,1);
 assert.equal(window.metadata.recorded_elapsed_ms,10000);assert.match(window.metadata.measurement,/not_exact/);
 assert.throws(()=>followUpWindow(events,{...round,finish:null},at(5)),/clock/);
});

test('follow-up export is isolated from cumulative totals, retains late requests and refuses missing raw history',t=>{
 const f=auditFixture(t);bindPortable(f.root,f.taskPath,'parent-one',{store:null});
 const start=f.start().record.recorded_at;const time=delta=>new Date(Date.parse(start)+delta).toISOString();
 const event=(id,delta)=>({schema_version:1,event_id:id,kind:'api_request',session_id:'parent-one',timestamp:time(delta),recorded_at:time(2000),
  request_id:id,agent_id:null,query_source:'sdk',observed_model:'fixture-model',observed_effort:'high',duration_ms:10,
  input_tokens:1,output_tokens:2,cache_read_tokens:3,cache_creation_tokens:4});
 writeEvent(f.root,event('before',-100));writeEvent(f.root,event('during',100));
 const cumulative=exportReport(f.root,f.taskPath,{now:time(1000)});
 assert.equal(cumulative.report.summary.api_request_count,2);const original=readFileSync(join(f.task,'metrics/agents.json'));
 let scoped=exportReport(f.root,f.taskPath,{followUp:'F001',now:time(1000)});
 assert.equal(scoped.report.summary.api_request_count,1);assert.equal(scoped.report.summary.total_tokens,10);
 assert.match(scoped.report.scope.follow_up.measurement,/not_exact/);
 assert.equal(scoped.output,join(f.task,'follow-ups/F001/metrics'));
 assert.match(readFileSync(join(scoped.output,'summary.md'),'utf8'),/not exact round attribution/);
 assert.match(readFileSync(join(scoped.output,'agents.csv'),'utf8'),/F001/);
 writeEvent(f.root,event('late',200));scoped=exportReport(f.root,f.taskPath,{followUp:'F001',now:time(1100)});
 assert.equal(scoped.report.summary.api_request_count,2);assert.equal(scoped.report.summary.total_tokens,20);
 assert.ok(readFileSync(join(f.task,'metrics/agents.json')).equals(original));
 assert.throws(()=>exportReport(f.root,f.taskPath,{followUp:'F999'}),/Unknown follow-up/);
 assert.throws(()=>exportReport(f.root,f.taskPath,{followUp:'F001',all:true}),/one task/);
 // A historical window refresh cannot discard earlier source event identities.
 assert.throws(()=>exportReport(f.root,f.taskPath,{followUp:'F001',now:time(150)}),/earlier source events/);
});


test('installed runtime preserves exact final outcome evidence in the consuming repository', t => {
  const dir = fixture(t), root = repository(dir);
  const built = buildPlugin({ output: join(dir, 'artifact') });
  const installed = installPlugin(built.destination, join(dir, 'Claude home'));
  const runtime = join(installed.target, 'tools/workflow/plugin-runtime.mjs');
  const prompt = join(dir, 'request.md'); writeFileSync(prompt, 'Build an isolated fixture.');
  let result = cli(runtime, root, ['start', 'outcome', '--prompt-file', prompt]);
  assert.equal(result.status, 0, result.stderr);
  const started = JSON.parse(result.stdout), folder = join(root, started.taskPath, 'outcomes');
  mkdirSync(folder);
  const exact = '# Final outcome\n\nFixture complete. CI and publication were not run.\n';
  writeFileSync(join(folder, '001.md'), exact);
  const input = join(dir, 'outcome.json');
  writeFileSync(input, JSON.stringify({ type: 'outcome', follow_up_id: null, outcome: 'completed', evidence_path: 'outcomes/001.md' }));
  result = cli(runtime, root, ['record', started.taskPath, '--input', input, '--adopt-legacy']);
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(join(folder, '001.md'), 'utf8'), exact);
  assert.match(readFileSync(join(root, started.taskPath, 'status.md'), 'utf8'), /outcomes\/001\.md/);
  const report = JSON.parse(readFileSync(join(root, started.taskPath, 'records/000001.json')));
  assert.equal(report.event.type, 'outcome');
  assert.match(report.evidence.sha256, /^[a-f0-9]{64}$/);
  writeFileSync(join(folder, '001.md'), 'Rewritten report');
  result = cli(runtime, root, ['resume', started.taskPath]);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /changed audit evidence/);
});
