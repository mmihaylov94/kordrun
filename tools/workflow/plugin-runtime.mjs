#!/usr/bin/env node
// Explicit project boundary for the user-level bootstrap plugin. No configuration loader yet.
import { existsSync, lstatSync, readFileSync, mkdirSync, appendFileSync, realpathSync } from 'node:fs';
import { join, resolve, dirname, isAbsolute } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { git, startTask } from './start-task.mjs';
import { bindTask, readBindings, normalizeHook, writeEvent, userStoreDir } from './agent-audit.mjs';
import { openStore, pathKey } from './audit-store.mjs';
import { main as record, readTaskRecords } from './task-record.mjs';
import { main as report } from './audit-report.mjs';
import { main as fingerprint } from './fingerprint.mjs';

export const RUNTIME = 'kordrun-bootstrap-v1';
const pluginRoot = fileURLToPath(new URL('../..', import.meta.url));
const roles = new Set(['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator']);
const taskPattern = /^docs\/tasks\/[a-z0-9][a-z0-9-]*$/;
export const rootAt = cwd => realpathSync(git(cwd, 'rev-parse', '--show-toplevel'));

// Validate every existing path component before reading/writing; reject dangling links too.
function safe(root, relative) {
  let current = root;
  for (const part of relative.split('/')) {
    current = join(current, part);
    try { if (lstatSync(current).isSymbolicLink()) throw new Error('Workflow paths cannot be symlinks or junctions.'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
  }
  return current;
}
function smallJson(file) {
  const stat = lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.size > 65536) throw new Error('Invalid workflow metadata.');
  return JSON.parse(readFileSync(file, 'utf8'));
}
function taskAt(root, taskPath, workflow) {
  if (!taskPattern.test(taskPath)) throw new Error('Use docs/tasks/<task-id>.');
  const task = smallJson(safe(root, taskPath + '/task.json'));
  if (task.runtime !== RUNTIME || task.id !== taskPath.split('/').at(-1)) throw new Error('Not a Kordrun bootstrap task.');
  if (!['feature', 'bug'].includes(task.workflow) || (workflow && task.workflow !== workflow)) throw new Error('Task workflow does not match this entrypoint.');
  if (git(root, 'branch', '--show-current') !== task.branch) throw new Error('Task branch differs from this checkout; resume on its recorded branch.');
  return task;
}
function hasLegacyHooks(root) {
  for (const name of ['.claude/settings.json', '.claude/settings.local.json']) {
    const file = safe(root, name);
    if (!existsSync(file)) continue;
    const hooks = smallJson(file).hooks;
    if (hooks && /agent-audit\.mjs/.test(JSON.stringify(hooks))) return true;
  }
  return false;
}
function requireUnmigratedHooksAbsent(root) {
  if (hasLegacyHooks(root)) throw new Error('Project still enables legacy audit hooks. Use its existing workflow until explicit migration; duplicate capture is refused.');
}
export function prepare(root) {
  for (const path of ['docs/tasks', '.kordrun', '.dayflow/agent-audit']) safe(root, path);
  const exclude = git(root, 'rev-parse', '--git-path', 'info/exclude');
  const destination = resolve(root, exclude);
  // Git owns the location (including linked worktree common dirs). Never follow an exclude-file link.
  if (existsSync(destination) && lstatSync(destination).isSymbolicLink()) throw new Error('Git exclude file cannot be a link.');
  mkdirSync(dirname(destination), { recursive: true });
  for (const pattern of ['/.kordrun/', '/.dayflow/']) {
    let ignored = false;
    try { git(root, 'check-ignore', '--no-index', pattern.slice(1) + 'kordrun-probe'); ignored = true; } catch (error) { if (error.status !== 1) throw error; }
    if (!ignored) appendFileSync(destination, '\n# Kordrun bootstrap local scratch\n' + pattern + '\n');
  }
  mkdirSync(safe(root, '.kordrun'), { recursive: true });
}
export function startPortable({ cwd = process.cwd(), ...options }) {
  const root = rootAt(cwd);
  requireUnmigratedHooksAbsent(root);
  if (existsSync(join(root, 'kordrun.config.json'))) throw new Error('kordrun.config.json is not supported by this bootstrap; implement the configuration loader before starting a configured task.');
  prepare(root);
  git(root, 'fetch', '--prune', 'origin');
  git(root, 'remote', 'set-head', 'origin', '--auto');
  const defaultBranch = git(root, 'symbolic-ref', 'refs/remotes/origin/HEAD').replace(/^refs\/remotes\/origin\//, '');
  const artifactFile = join(pluginRoot, 'kordrun-install.json');
  const artifact = existsSync(artifactFile) ? smallJson(artifactFile) : null;
  const result = startTask({ ...options, cwd: root, launch: false, fetch: false, requiredEntrypoints: [], forbiddenBasePaths: ['kordrun.config.json'], runtime: RUNTIME,
    defaultBase: 'origin/' + defaultBranch, runtimeArtifact: artifact ? { version: artifact.version, source_hash: artifact.source_hash } : null });
  return result;
}
function existingStore() {
  const dir = userStoreDir();
  return dir && existsSync(dir) ? openStore(dir, { create: false }) : null;
}
export function bindPortable(root, taskPath, session, { store = existingStore() } = {}) {
  taskAt(root, taskPath);
  requireUnmigratedHooksAbsent(root);
  prepare(root);
  const previous = store?.sessionRecord(session);
  if (previous && pathKey(previous.worktree_root) !== pathKey(root)) throw new Error('Session belongs to a different worktree.');
  // Validate local binding before registering. No new store, service or telemetry settings are created.
  const binding = bindTask(root, taskPath, session);
  if (store) {
    store.registerProject(root);
    store.registerSession({ sessionId: session, worktreeRoot: root, source: 'bind' });
  }
  return { ...binding, token_capture: store ? 'registered; arrival not proven' : 'unavailable; no existing collector store' };
}
export function captureHook(payload, { cwd = process.cwd(), store, installedRoot = pluginRoot } = {}) {
  let root;
  try { root = rootAt(cwd); } catch { return false; }
  // No global recording: a genuine task/session binding is the opt-in. Never infer attribution by time.
  const binding = readBindings(root).find(item => item.session_id === payload?.session_id);
  if (!binding || hasLegacyHooks(root)) return false;
  if (!taskPattern.test(binding.task_path)) throw new Error('Invalid task binding.');
  if (smallJson(safe(root, binding.task_path + '/task.json')).runtime !== RUNTIME) return false;
  taskAt(root, binding.task_path);
  const event = normalizeHook(root, payload);
  if (!event) return false;
  if (event.agent_type?.startsWith('kordrun:')) {
    const role = event.agent_type.slice('kordrun:'.length);
    if (roles.has(role)) {
      const source = readFileSync(join(installedRoot, 'agents', role + '.md'), 'utf8');
      event.configured_model = source.match(/^model: (.+)$/m)?.[1].trim() ?? null;
      event.configured_effort = source.match(/^effort: (.+)$/m)?.[1].trim() ?? null;
    }
  }
  let target = store;
  if (target === undefined) { try { target = existingStore(); } catch { target = null; } }
  if (target?.projectFor(root)) {
    target.registerSession({ sessionId: event.session_id, worktreeRoot: root, source: 'hook' });
    target.writeEvent(event);
  } else writeEvent(root, event);
  return true;
}
async function hookInput() {
  let size = 0; const chunks = [];
  for await (const chunk of process.stdin) {
    size += chunk.length; if (size > 1024 * 1024) throw new Error('Oversized hook payload.'); chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}
export async function main(argv = process.argv.slice(2), cwd = process.cwd()) {
  const [command, ...args] = argv;
  if (command === 'hook') {
    try {
      const payload = await hookInput();
      // Hook cwd is the consuming project. Use the payload cwd only when supplied by Claude.
      captureHook(payload, { cwd: typeof payload.cwd === 'string' && isAbsolute(payload.cwd) ? payload.cwd : cwd });
    } catch { process.stderr.write('Kordrun audit: metadata was not captured; inspect coverage.\n'); }
    return;
  }
  if (!command || ['help', '--help'].includes(command)) {
    console.log('Kordrun bootstrap: prepare | start <slug> --prompt-file <file> [--workflow feature|bug] [--branch <name>] [--base <ref>]');
    console.log('resume <task-dir> [--workflow feature|bug] | bind <task-dir> --session <actual-id> | record <task-dir> --input <event.json> | report <task-dir> | fingerprint [--manifest]');
    return;
  }
  const root = rootAt(cwd);
  if (command === 'prepare') { if (args.length) throw new Error('prepare takes no arguments.'); prepare(root); console.log('Scratch paths locally excluded.'); return; }
  if (command === 'record') { taskAt(root, args[0]); return record(args, root); }
  if (command === 'report') { taskAt(root, args[0]); return report(args, root); }
  if (command === 'fingerprint') return fingerprint(args, root);
  if (command === 'start') {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: {
      'prompt-file': { type: 'string' }, workflow: { type: 'string' }, branch: { type: 'string' }, base: { type: 'string' } } });
    if (positionals.length !== 1 || !values['prompt-file']) throw new Error('start needs one slug and --prompt-file.');
    const prompt = readFileSync(resolve(cwd, values['prompt-file']), 'utf8').replace(/^\uFEFF/, '');
    console.log(JSON.stringify(startPortable({ cwd: root, slug: positionals[0], prompt, workflow: values.workflow, branch: values.branch, base: values.base }), null, 2));
    return;
  }
  if (['resume', 'bind'].includes(command)) {
    const { values, positionals } = parseArgs({ args, allowPositionals: true, options: command === 'bind'
      ? { session: { type: 'string' } } : { workflow: { type: 'string' } } });
    if (positionals.length !== 1) throw new Error('Supply one task directory.');
    const task = taskAt(root, positionals[0], values.workflow);
    if (command === 'bind') console.log(JSON.stringify(bindPortable(root, positionals[0], values.session)));
    else { readTaskRecords(root, positionals[0]); console.log(JSON.stringify(task, null, 2)); }
    return;
  }
  throw new Error('Unknown bootstrap command.');
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().then(code => { process.exitCode = code ?? 0; }).catch(error => { console.error(error.message); process.exitCode = 1; });
}
