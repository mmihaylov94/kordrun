import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, readdirSync, cpSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { buildPlugin, installPlugin, verifyPlugin } from '../scripts/plugin-package.mjs';
import { startPortable, prepare, rootAt, bindPortable, captureHook } from '../tools/workflow/plugin-runtime.mjs';
import { readEvents } from '../tools/workflow/agent-audit.mjs';
import { openStore } from '../tools/workflow/audit-store.mjs';

const source = fileURLToPath(new URL('../', import.meta.url));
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
  for(const name of ['skills/task/SKILL.md','skills/bug/SKILL.md','agents/planner.md','hooks/hooks.json','tools/workflow/plugin-runtime.mjs']) assert.ok(meta.files[name]);
  for(const name of Object.keys(meta.files)) assert.doesNotMatch(name,/(?:docs\/tasks|collector|\.env|settings\.local|\.git\/)/);
  const home=join(dir,'Claude home');mkdirSync(home);writeFileSync(join(home,'settings.json'),'{"foreign":true}');
  const installed=installPlugin(a.destination,home);assert.equal(installed.unchanged,false);
  assert.equal(installPlugin(a.destination,home).unchanged,true);
  assert.equal(readFileSync(join(home,'settings.json'),'utf8'),'{"foreign":true}');
  writeFileSync(join(installed.target,'extra.md'),'foreign');assert.throws(()=>installPlugin(a.destination,home),/unowned/);
});

test('artifact identity ignores checkout CRLF differences and installer refuses foreign folders',t=>{
 const dir=fixture(t),copy=join(dir,'source');mkdirSync(copy);cpSync(join(source,'plugin'),join(copy,'plugin'),{recursive:true});
 mkdirSync(join(copy,'tools/workflow'),{recursive:true});
 for(const name of ['start-task.mjs','task-record.mjs','fingerprint.mjs','agent-audit.mjs','audit-report.mjs','audit-store.mjs','plugin-runtime.mjs']) {
  writeFileSync(join(copy,'tools/workflow',name),readFileSync(join(source,'tools/workflow',name),'utf8').replace(/\r?\n/g,'\r\n'));
 }
 assert.equal(buildPlugin({root:copy,output:join(dir,'copy')}).digest,buildPlugin({output:join(dir,'original')}).digest);
 const home=join(dir,'home');mkdirSync(join(home,'skills/kordrun'),{recursive:true});writeFileSync(join(home,'skills/kordrun/keep.md'),'keep');
 const artifact=buildPlugin({output:join(dir,'other')});assert.throws(()=>installPlugin(artifact.destination,home));
 assert.equal(readFileSync(join(home,'skills/kordrun/keep.md'),'utf8'),'keep');
});

test('installed launcher works in a different repository with no copied workflows and trunk default',t=>{
 const dir=fixture(t),root=repository(dir),artifact=buildPlugin({output:join(dir,'artifact')});
 const install=installPlugin(artifact.destination,join(dir,'user'));const runtime=join(install.target,'tools/workflow/plugin-runtime.mjs');
 let result=cli(runtime,root,['prepare']);assert.equal(result.status,0,result.stderr);
 writeFileSync(join(root,'.kordrun/prompt.md'),'Build a small feature.');
 result=cli(runtime,root,['start','example','--prompt-file','.kordrun/prompt.md']);assert.equal(result.status,0,result.stderr);
 const started=JSON.parse(result.stdout),task=JSON.parse(readFileSync(join(root,started.taskPath,'task.json')));
 assert.equal(task.default_branch,'trunk');assert.equal(task.base_ref,'origin/trunk');assert.match(task.branch,/^feat\//);
 assert.equal(task.runtime,'kordrun-bootstrap-v1');assert.equal(task.runtime_artifact.source_hash,artifact.digest);assert.equal(existsSync(join(install.target,'docs/tasks')),false);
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
 writeFileSync(join(root,'kordrun.config.json'),'{}');assert.throws(()=>startPortable({cwd:root,slug:'config',prompt:'x'}),/not supported/);
 rmSync(join(root,'kordrun.config.json'));
 writeFileSync(join(root,'unrelated.txt'),'keep');assert.throws(()=>startPortable({cwd:root,slug:'dirty',prompt:'x'}),/not clean/);
 rmSync(join(root,'unrelated.txt'));
 git(root,'switch','-c','feat/config');writeFileSync(join(root,'kordrun.config.json'),'{}');git(root,'add','kordrun.config.json');git(root,'commit','-m','Future config');git(root,'switch','trunk');
 assert.throws(()=>startPortable({cwd:root,slug:'other-base',prompt:'x',base:'feat/config'}),/Selected base requires unsupported/);
 assert.equal(git(root,'branch','--show-current'),'trunk');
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
 const file=join(root,started.taskPath,'task.json'),metadata=JSON.parse(readFileSync(file));delete metadata.runtime;writeFileSync(file,JSON.stringify(metadata));
 assert.equal(captureHook(payload,{cwd:root,store:null}),false);assert.equal(readEvents(root).length,1);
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
