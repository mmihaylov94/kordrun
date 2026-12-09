// Fixtures for the skill and agent routing tests (task 2026-12-09-project-skills-agents-testing; plan revision 2, sections 3.1 to 3.6).
// Like the other fixture modules this one imports nothing from tools/workflow, so a missing or broken implementation module fails only
// the test files that need it. Skill and agent definitions are never committed to this repository: every `.claude/` tree below is
// written into an isolated temporary git repository (plan revision 2, section 2 addition). Nothing here uses the network, a real
// Claude session, a service or a credential.
//
// Sections: (1) definition texts, (2) the standard skill and agent sets, (3) configurations with and without `agents.specialists`,
// (4) a routing project (configured or unconfigured, one started task) and its harness: runtime commands, dispatch-profile, the
// events a coordinator records, and rejection assertions.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { createProject, defaultConfig, mergeConfig, RUNTIME } from './runtime-fixtures.mjs';

export { RUNTIME, defaultConfig, mergeConfig };
export const TASKS_ROOT = 'work/audit';
/** sha256-utf8-lf-v1: sha256 of the UTF-8 text with CRLF replaced by LF (independent of tools/workflow). */
export const lfSha = text => createHash('sha256').update(Buffer.from(String(text), 'utf8').toString('utf8').replace(/\r\n/g, '\n'), 'utf8').digest('hex');
export const skillPath = name => `.claude/skills/${name}/SKILL.md`;
export const agentPath = name => `.claude/agents/${name}.md`;

// ---------------------------------------------------------------------------------------------------------------
// (1) Definition texts

/** A SKILL.md. `lines` are extra frontmatter lines; `description: null` omits the key; `name` defaults to the directory name. */
export function skillText(name, { description = 'Does ' + name + '.', lines = [], body = 'Instructions.\n', nameLine = 'name: ' + name } = {}) {
  const front = [nameLine, ...(description === null ? [] : ['description: ' + description]), ...lines].filter(line => line !== null);
  return ['---', ...front, '---', '', body].join('\n');
}
/** An agent definition. `maxTurns: null` omits the line; `lines` are extra frontmatter lines. */
export function agentText(name, { model = 'sonnet', effort = 'high', maxTurns = 60, description = 'Fixture specialist ' + name + '.', lines = [], nameLine = 'name: ' + name } = {}) {
  const front = [nameLine, 'description: ' + description, 'tools: Read, Glob, Grep, Edit, Write, Bash', 'model: ' + model, 'effort: ' + effort,
    ...(maxTurns === null ? [] : ['maxTurns: ' + maxTurns]), ...lines];
  return ['---', ...front, '---', '', 'Fixture body.', ''].join('\n');
}

// ---------------------------------------------------------------------------------------------------------------
// (2) The standard sets

export const TRANSLATE_DESCRIPTION = 'Translate user-facing strings between languages and keep placeholders intact.';
export const COPYWRITING_LINES = ['Write short product copy in the project voice.', 'Prefer plain words.'];
/** root `.claude/skills/<dir>/SKILL.md` files: translate, copywriting (folded block description, user-invocable false), release-notes (manual-only), broken (unclosed frontmatter). */
export const STANDARD_SKILLS = {
  translate: skillText('translate', { description: TRANSLATE_DESCRIPTION, lines: ['user-invocable: true'] }),
  copywriting: skillText('copywriting', { description: '>\n  ' + COPYWRITING_LINES.join('\n  '), lines: ['user-invocable: false'] }),
  'release-notes': skillText('release-notes', { description: 'Draft release notes from merged changes.', lines: ['disable-model-invocation: true'] }),
  broken: '---\nname: broken\ndescription: Never closed.\n\nBody without a closing marker.\n'
};
export const COPYWRITING_PURPOSE = COPYWRITING_LINES.join(' ');

/** `.claude/agents/<name>.md` files: android-ui (cap 60 of 80), ui-reviewer (40 of 40), no-maxturns (no cap line), too-many-turns (200 above the cap of 80). */
export const STANDARD_AGENTS = {
  'android-ui': agentText('android-ui', { maxTurns: 60 }),
  'ui-reviewer': agentText('ui-reviewer', { maxTurns: 40 }),
  'no-maxturns': agentText('no-maxturns', { maxTurns: null }),
  'too-many-turns': agentText('too-many-turns', { maxTurns: 200 })
};

// ---------------------------------------------------------------------------------------------------------------
// (3) Configurations

/** The declared specialists of the standard configuration (declaration order matters for ranking). */
export const STANDARD_SPECIALISTS = [
  { agent: 'android-ui', roles: ['implementer'], tags: ['compose', 'ui'], description: 'Compose UI changes' },
  { agent: 'ui-reviewer', roles: ['code-reviewer'], tags: ['ui', 'accessibility'] },
  { agent: 'no-maxturns', roles: ['implementer'], tags: ['legacy'] },
  { agent: 'too-many-turns', roles: ['implementer'], tags: ['bulk'] }
];
/** A version 2 project configuration (task root work/audit); `specialists: null` leaves them out; `patch` is deep-merged. */
export function specialistsConfig({ specialists = STANDARD_SPECIALISTS, patch = {} } = {}) {
  const base = mergeConfig(defaultConfig(), { schema_version: 2 });
  return mergeConfig(specialists === null ? base : { ...base, agents: { specialists: structuredClone(specialists) } }, patch);
}

// ---------------------------------------------------------------------------------------------------------------
// (4) The routing project and its harness

export const lightweightRoute = (extra = {}) => ({ type: 'route', scope: null, route: 'lightweight', source: 'default', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: null, ...extra });
export const fullRoute = (extra = {}) => ({ type: 'route', scope: null, route: 'full', source: 'user-opt-in', triggers: [], reason: null, evidence_path: 'prompts/001.md', quote: 'Build a small feature.', ...extra });

/**
 * A routing project: a repository (configured with `config`, or unconfigured with `bootstrap`) holding `skills` and `agents` as committed
 * and pushed files below `.claude/`, then one started task. `extra` files are committed too. Options: workflow ('feature' | 'bug').
 * The runtime is this checkout's plugin-runtime.mjs (installed agent definitions come from plugin/agents).
 */
export function routingHarness(t, { config = specialistsConfig(), bootstrap = false, skills = STANDARD_SKILLS, agents = STANDARD_AGENTS, extra = {}, slug = 'routing', workflow = 'feature' } = {}) {
  const p = bootstrap ? createProject(t, { config: null, remoteName: 'origin' }) : createProject(t, { config });
  for (const [name, text] of Object.entries(skills)) p.write(skillPath(name), text);
  for (const [name, text] of Object.entries(agents)) p.write(agentPath(name), text);
  for (const [path, text] of Object.entries(extra)) p.write(path, text);
  if (p.gitRaw('status', '--porcelain', '-uall').trim()) p.commitAll('Project skills and agents');
  p.git('push', '-q', p.remoteName, p.defaultBranch);
  const taskPath = p.start(slug, workflow === 'bug' ? ['--workflow', 'bug'] : []).taskPath;
  const parse = result => { let out = null; try { out = JSON.parse(result.stdout); } catch { /* the caller's assertions report it */ } return { ...result, out, raw: result.out }; };
  const h = {
    p, taskPath, configured: !bootstrap, workflow,
    run: (args, options) => p.run(args, options),
    ok(args, options) {
      const result = p.run(args, options);
      assert.equal(result.status, 0, `runtime ${args.join(' ')} failed:\n${result.out}`);
      return result;
    },
    /** `runtime routing <task>`; `role` and `tags` (array) become flags. Returns { status, out (parsed or null), raw }. */
    routing({ role, tags, args = [] } = {}) {
      return parse(p.run(['routing', taskPath, ...(role ? ['--role', role] : []), ...(tags ? ['--tags', [].concat(tags).join(',')] : []), ...args]));
    },
    resume: () => JSON.parse(h.ok(['resume', taskPath]).stdout),
    /** `runtime dispatch-profile`; `agent` adds --agent. */
    dp(role, worker, { agent, args = [] } = {}) {
      return parse(p.run(['dispatch-profile', taskPath, '--role', role, '--worker', worker, ...(agent ? ['--agent', agent] : []), ...args]));
    },
    /** Write a file below the task folder. */
    put: (rel, content) => p.write(`${taskPath}/${rel}`, content),
    read: rel => readFileSync(join(p.root, taskPath, ...rel.split('/')), 'utf8'),
    readRepo: rel => readFileSync(join(p.root, ...rel.split('/')), 'utf8'),
    writeRepo: (rel, content) => p.write(rel, content),
    /** `runtime record`; the event is written as a scratch file. */
    record(event, { adopt = bootstrap, args = [] } = {}) {
      p.write('.scratch/event.json', JSON.stringify(event));
      return p.run(['record', taskPath, '--input', '.scratch/event.json', ...(adopt ? ['--adopt-legacy'] : []), ...args]);
    },
    /** Rejected means: non-zero exit, the message matches, and not one byte below the task directory changed. */
    reject(event, pattern, options) {
      const before = p.taskFiles(taskPath);
      const result = h.record(event, options);
      assert.notEqual(result.status, 0, `record unexpectedly succeeded:\n${result.out}`);
      assert.match(result.out, pattern);
      assert.deepEqual(p.taskFiles(taskPath), before, 'a rejected record leaves the audit untouched');
      return result;
    },
    recordOk(event, options) {
      const result = h.record(event, options);
      assert.equal(result.status, 0, `record ${event.type} ${event.dispatch_id ?? ''} failed:\n${result.out}`);
      return result;
    },
    records: () => p.records(taskPath),
    dispatchEvents: () => p.records(taskPath).filter(record => record.event.type === 'dispatch').map(record => record.event),
    resultEvents: () => p.records(taskPath).filter(record => record.event.type === 'result').map(record => record.event),
    /** The skill entry a coordinator copies from routing output, computed independently from the working file. */
    skillField(name, purpose) {
      const text = h.readRepo(skillPath(name));
      return { name, path: skillPath(name), purpose: purpose ?? (name === 'translate' ? TRANSLATE_DESCRIPTION : name === 'copywriting' ? COPYWRITING_PURPOSE : 'Does ' + name + '.'), sha256: lfSha(text) };
    },
    /** The `project` agent field from the working definition file. */
    agentField(name, tags, reason = null) {
      return { source: 'project', name, definition: agentPath(name), definition_sha256: lfSha(h.readRepo(agentPath(name))), tags, reason };
    },
    builtinField: (role, reason, tags = []) => ({ source: 'builtin', name: 'kordrun:' + role, definition: null, definition_sha256: null, tags, reason }),
    /** The prompt file with the given extra lines; returns its task-relative path. */
    prompt(id, lines = []) {
      h.put(`agents/${id}-prompt.md`, ['Prompt ' + id + '.', ...lines, ''].join('\n'));
      return `agents/${id}-prompt.md`;
    },
    /** A dispatch event as the protocol prescribes (prompt written, nothing recorded); `agent` and `skills` are the record fields. */
    eventFor(out, id, worker, role, { agent, skills, promptLines, extra = {} } = {}) {
      const promptPath = h.prompt(id, promptLines ?? (skills ?? []).map(skill => 'Skill: ' + skill.path));
      return { type: 'dispatch', dispatch_id: id, worker_id: worker, mode: out.mode, role: 'kordrun:' + role, prompt_path: promptPath,
        ...(out.runtime_id ? { runtime_id: out.runtime_id } : {}), ...(out.profile_evidence ? { profile_evidence: out.profile_evidence } : {}),
        ...(out.reason ? { reason: out.reason } : {}), ...(agent !== undefined ? { agent } : {}), ...(skills !== undefined ? { skills } : {}), ...extra };
    },
    /** dispatch-profile (with --agent when `agentName` is given), then record the dispatch. Returns { event, out }. */
    dispatch(id, worker, role, { agentName, agent, skills, promptLines, extra = {}, out } = {}) {
      out ??= h.dp(role, worker, agentName ? { agent: agentName } : {}).out;
      assert.ok(out && out.mode, `no dispatchable decision: ${JSON.stringify(out?.decision)} ${JSON.stringify(out?.diagnostics)}`);
      const event = h.eventFor(out, id, worker, role, { agent, skills, promptLines, extra });
      h.recordOk(event);
      return { event, out };
    },
    finish(id, runtimeId, { outcome = 'completed', reported } = {}) {
      h.put(`agents/${id}-result.md`, 'Result ' + id + '.\n');
      const event = { type: 'result', dispatch_id: id, outcome, result_path: `agents/${id}-result.md`, ...(runtimeId ? { runtime_id: runtimeId } : {}), ...(reported ? { reported_application: reported } : {}) };
      h.recordOk(event);
      return event;
    },
    /** Commit the working tree (definitions edited so far) on the current branch. */
    commit: message => p.commitAll(message)
  };
  return h;
}

/** Read the committed `.claude` definition files of a routing project: path to text. */
export function writeDefinitions(p, files) {
  for (const [path, text] of Object.entries(files)) {
    const target = join(p.root, ...path.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
}
