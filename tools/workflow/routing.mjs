// Project skill eligibility and project specialist routing (plan revision 2, sections 3.1 and 3.3). Read-only: it writes no
// records and executes nothing. Git is injected (`git(cwd, ...args)` returning trimmed stdout, throwing with `status` on failure)
// and used only in the detectConfig pattern of project-context.mjs: `git ls-tree --name-only HEAD -- <path>` (tracked in HEAD)
// and `git status --porcelain=v1 -- <path>` (staged or unstaged edits). Only root-level `.claude/skills/<dir>/SKILL.md` and
// `.claude/agents/<name>.md` are considered: no personal, plugin or nested-directory skills or agents.
import { createHash } from 'node:crypto';
import { lstatSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { parseFrontmatter, scalarText, maxTurnsOf, modelInvocation, descriptionOf } from './frontmatter.mjs';
import { evaluateProfile, evaluateCodex, PROFILE_ROLES } from './dispatch-profile.mjs';

export const SKILLS_DIRECTORY = '.claude/skills';
export const AGENTS_DIRECTORY = '.claude/agents';
export const PURPOSE_LIMIT = 200;
export const MAX_TAGS = 8;
/** The configuration `id` pattern: agent names and tags. */
export const ID_PATTERN = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;
const MAX_DEFINITION_BYTES = 256 * 1024;
/** One directory name (no separator, control character, `.` or `..`); a skill directory that is not also an id is name-invalid. */
const SEGMENT = /^(?!\.\.?$)[^/\\\u0000-\u001f\u007f]+$/;

export const agentDefinitionPath = name => AGENTS_DIRECTORY + '/' + name + '.md';
export const skillPath = name => SKILLS_DIRECTORY + '/' + name + '/SKILL.md';

const byCodePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const sha256 = text => createHash('sha256').update(text, 'utf8').digest('hex');

function optionalGit(git, cwd, ...args) {
  try { return git(cwd, ...args); } catch (error) { if (error?.status === 1 || error?.status === 128) return null; throw error; }
}
/**
 * Presence is decided by the caller; tracked means present in HEAD; modified covers staged and unstaged edits (detectConfig).
 * Paths are literal pathspecs (--literal-pathspecs), so no character in a path is read as a glob.
 */
function gitState(root, path, git) {
  const tracked = Boolean(optionalGit(git, root, '--literal-pathspecs', 'ls-tree', '--name-only', 'HEAD', '--', path));
  const modified = tracked ? Boolean(git(root, '--literal-pathspecs', 'status', '--porcelain=v1', '--', path)) : false;
  return { tracked, modified };
}
function entries(directory) {
  try { return readdirSync(directory); } catch { return []; }
}
/**
 * The working file as text with its sha256-utf8-lf-v1 hash (fatal UTF-8 decode, BOM kept, CRLF to LF), or null when it is not a
 * regular file (a link included), is larger than 256 KiB or is not UTF-8.
 */
function readText(file) {
  try {
    const stat = lstatSync(file);
    if (!stat.isFile() || stat.size > MAX_DEFINITION_BYTES) return null;
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(readFileSync(file));
    return { text, sha256: sha256(text.replaceAll('\r\n', '\n')) };
  } catch { return null; }
}

/** A skill description as a one-line purpose: whitespace collapsed, at most 200 UTF-16 code units, never splitting a surrogate pair. */
export function purposeOf(description) {
  const text = String(description).replace(/\s+/g, ' ').trim();
  if (text.length <= PURPOSE_LIMIT) return text;
  const cut = /[\uD800-\uDBFF]/.test(text[PURPOSE_LIMIT - 1]) ? PURPOSE_LIMIT - 1 : PURPOSE_LIMIT;
  return text.slice(0, cut).trimEnd();
}

/**
 * Live check of one project agent definition `.claude/agents/<name>.md`.
 * Returns { status: 'ok'|'missing'|'untracked'|'modified'|'name-mismatch'|'description-missing'|'frontmatter-unparsed', definition, definition_sha256,
 * model, effort, max_turns, max_turns_raw }. The hash is of the working file (equal to HEAD when status is ok) and null when the
 * file is missing or unreadable; model, effort and maxTurns are the raw frontmatter values (literal, like installedProfiles).
 */
export function inspectAgentDefinition(root, name, git) {
  const definition = agentDefinitionPath(name);
  const result = { status: 'missing', definition, definition_sha256: null, model: null, effort: null, max_turns: null, max_turns_raw: null };
  if (typeof name !== 'string' || !ID_PATTERN.test(name)) return result;
  if (!entries(join(root, AGENTS_DIRECTORY)).includes(name + '.md')) return result;
  const { tracked, modified } = gitState(root, definition, git);
  const read = readText(join(root, AGENTS_DIRECTORY, name + '.md'));
  const parsed = read ? parseFrontmatter(read.text) : { ok: false };
  const values = parsed.ok ? parsed.values : null;
  const turns = maxTurnsOf(values);
  Object.assign(result, { definition_sha256: read?.sha256 ?? null, model: values?.model ?? null, effort: values?.effort ?? null, ...turns });
  result.status = !tracked ? 'untracked' : modified ? 'modified' : !parsed.ok ? 'frontmatter-unparsed'
    : scalarText(values.name) !== name ? 'name-mismatch'
      : descriptionOf(values.description) === null ? 'description-missing' : 'ok';
  return result;
}

/**
 * Live check of one project skill `.claude/skills/<name>/SKILL.md`.
 * Returns { status: 'eligible'|'missing'|'name-invalid'|'untracked'|'modified'|'frontmatter-unparsed'|'name-mismatch'|'manual-only'|
 * 'manual-only-unparsed'|'description-missing', name, path, purpose, user_invocable, sha256 }. name-invalid: a skill directory whose
 * name does not match ID_PATTERN (it is neither read nor passed to git).
 * Eligible: tracked in HEAD, unmodified, frontmatter `name` equal to the directory name, a description, and
 * `disable-model-invocation` absent or literally false. `user-invocable` is metadata only (true, false, or null otherwise).
 */
export function inspectSkill(root, name, git) {
  const path = skillPath(name);
  const result = { status: 'missing', name, path, purpose: null, user_invocable: null, sha256: null };
  if (typeof name !== 'string' || !SEGMENT.test(name)) return result;
  let directory = false;
  try { directory = entries(join(root, SKILLS_DIRECTORY)).includes(name) && statSync(join(root, SKILLS_DIRECTORY, name)).isDirectory(); } catch { /* absent */ }
  if (!directory || !entries(join(root, SKILLS_DIRECTORY, name)).includes('SKILL.md')) return result;
  // Skill names use the id pattern, like agent names (review m2): no other name is read or reaches git, where it could act as a glob.
  if (!ID_PATTERN.test(name)) return { ...result, status: 'name-invalid' };
  const { tracked, modified } = gitState(root, path, git);
  const read = readText(join(root, SKILLS_DIRECTORY, name, 'SKILL.md'));
  const parsed = read ? parseFrontmatter(read.text) : { ok: false };
  const values = parsed.ok ? parsed.values : {};
  const description = descriptionOf(values.description);
  const invocable = values['user-invocable'];
  Object.assign(result, { purpose: description === null ? null : purposeOf(description), user_invocable: invocable === 'true' ? true : invocable === 'false' ? false : null,
    sha256: read?.sha256 ?? null });
  // The invocation setting is read strictly from the text and fails closed (frontmatter.mjs modelInvocation): undetermined is excluded.
  const invocation = read ? modelInvocation(read.text) : 'undetermined';
  result.status = !tracked ? 'untracked' : modified ? 'modified' : !parsed.ok ? 'frontmatter-unparsed'
    : scalarText(values.name ?? null) !== name ? 'name-mismatch'
      : invocation === 'true' ? 'manual-only' : invocation === 'undetermined' ? 'manual-only-unparsed'
        : description === null || result.purpose === '' ? 'description-missing' : 'eligible';
  return result;
}

/** Every root skill directory with a SKILL.md, sorted by name: { eligible: [{name, path, purpose, user_invocable, sha256}], excluded: [{name, path, reason}] }. */
export function scanSkills(root, git) {
  const eligible = [], excluded = [];
  for (const name of entries(join(root, SKILLS_DIRECTORY)).sort(byCodePoint)) {
    const skill = inspectSkill(root, name, git);
    if (skill.status === 'missing') continue;
    if (skill.status === 'eligible') eligible.push({ name, path: skill.path, purpose: skill.purpose, user_invocable: skill.user_invocable, sha256: skill.sha256 });
    else excluded.push({ name, path: skill.path, reason: skill.status });
  }
  return { eligible, excluded };
}

/** Recorder dependency (A2): live agent and skill checks for one repository root. */
export function repositoryDeps(root, git) {
  return { agent: name => inspectAgentDefinition(root, name, git), skill: name => inspectSkill(root, name, git) };
}

/**
 * Candidates for one bare role. specialists: effective.agents.specialists [{agent, roles, tags, description}]; tags: the work item's
 * tags; inspect(name): inspectAgentDefinition; evaluate(definition): an evaluateProfile result for the role with that definition as
 * installed. A candidate declares the role, shares at least one tag and has definition status ok; candidates are ranked by tag
 * overlap (descending), then declaration order. Returns { candidates, excluded } (excluded in declaration order).
 */
export function rankSpecialists({ specialists = [], role, tags = [], inspect, evaluate }) {
  const ranked = [], excluded = [];
  specialists.forEach((specialist, order) => {
    if (!specialist.roles.includes(role)) { excluded.push({ agent: specialist.agent, reason: 'role-not-declared' }); return; }
    const matched = specialist.tags.filter(tag => tags.includes(tag));
    if (!matched.length) { excluded.push({ agent: specialist.agent, reason: 'no-tag-overlap' }); return; }
    const definition = inspect(specialist.agent);
    if (definition.status !== 'ok') { excluded.push({ agent: specialist.agent, reason: definition.status }); return; }
    const evaluation = evaluate(definition);
    ranked.push({ order, candidate: { agent: specialist.agent, definition: definition.definition, definition_sha256: definition.definition_sha256,
      roles: [...specialist.roles], tags: [...specialist.tags], matched_tags: matched, decision: evaluation.decision === 'blocked' ? 'blocked' : 'dispatch',
      diagnostics: structuredClone(evaluation.diagnostics ?? []) } });
  });
  ranked.sort((a, b) => b.candidate.matched_tags.length - a.candidate.matched_tags.length || a.order - b.order);
  return { candidates: ranked.map(item => item.candidate), excluded };
}

/** The installed shape evaluateProfile expects, from an inspectAgentDefinition result. */
export const installedFromDefinition = definition => ({ model: definition.model, effort: definition.effort, max_turns: definition.max_turns, max_turns_raw: definition.max_turns_raw });

const USAGE = 'routing <task-dir> [--role <role|kordrun:role>] [--tags <t1,t2>]';
const invalid = (code, message) => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code, pointer: '', message }] }, exitCode: 2 });
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const own = (object, key) => object !== null && typeof object === 'object' && Object.hasOwn(object, key);

function agentsFor({ role, tags, configuration, inspect, session, explicitProfiles }) {
  const builtin = { source: 'builtin', name: 'kordrun:' + role };
  const base = { role, tags, vocabulary: [], candidates: [], excluded: [], selected: builtin, fallback_reason: null };
  if (!configuration.configured) return { ...base, fallback_reason: 'unconfigured' };
  const latest = configuration.latest?.resolution ?? {};
  const specialists = latest.effective?.agents?.specialists ?? [];
  if (!specialists.length) return { ...base, fallback_reason: 'no-specialists-declared' };
  const vocabulary = [...new Set(specialists.filter(item => item.roles.includes(role)).flatMap(item => item.tags))].sort(byCodePoint);
  const evaluate = definition => session ? evaluateCodex({ role, session, installed: definition, anchor: null, reuseContext: {},
    resolution: { ...latest, explicit_profiles: latest.explicit_profiles ?? explicitProfiles(latest) } })
    : evaluateProfile({ role, configured: latest.configured_profiles?.[role] ?? null, effective: latest.effective?.profiles?.effective?.[role] ?? {},
    installed: installedFromDefinition(definition), anchor: null, reuseContext: {} });
  const { candidates, excluded } = rankSpecialists({ specialists, role, tags, inspect, evaluate });
  const chosen = candidates.find(item => item.decision === 'dispatch') ?? null;
  const fallback = chosen ? null : !tags.length ? 'no-tags' : !candidates.length ? 'no-eligible-specialist' : 'candidates-blocked';
  return { ...base, vocabulary, candidates, excluded, selected: chosen ? { source: 'project', name: chosen.agent } : builtin, fallback_reason: fallback };
}

/** Advisory drift of a recorded agent or skill selection against the current repository (never a refusal). */
function driftOf(agent, skills, deps) {
  const drift = [];
  if (agent?.source === 'project' && typeof deps.inspectAgent === 'function') {
    const now = deps.inspectAgent(agent.name);
    const reason = ['missing', 'untracked', 'modified', 'name-mismatch', 'description-missing'].includes(now.status) ? now.status
      : now.status !== 'ok' || now.definition_sha256 !== agent.definition_sha256 ? 'changed' : null;
    if (reason) drift.push({ kind: 'agent', name: agent.name, reason });
  }
  for (const skill of Array.isArray(skills) ? skills : []) {
    if (typeof deps.inspectSkill !== 'function') break;
    const now = deps.inspectSkill(skill.name);
    const reason = ['missing', 'untracked', 'modified', 'manual-only', 'manual-only-unparsed', 'name-mismatch'].includes(now.status) ? now.status
      : now.status !== 'eligible' || now.sha256 !== skill.sha256 ? 'changed' : null;
    if (reason) drift.push({ kind: 'skill', name: skill.name, reason });
  }
  return drift;
}

/** Per worker: the effective recorded agent and skills (workerState fields when present, else the anchor's), with advisory drift. */
function recordedSelections(state, deps) {
  const rows = [];
  for (const [workerId, entry] of Object.entries(state?.workers ?? {})) {
    const anchor = entry?.anchor ?? null;
    const agent = own(entry, 'agent') ? entry.agent ?? null : anchor?.agent ?? null;
    const skills = own(entry, 'skills') ? entry.skills ?? null : anchor?.skills ?? null;
    const agentFrom = own(entry, 'agent_from') ? entry.agent_from ?? null : agent !== null ? anchor?.dispatch_id ?? null : null;
    const skillsFrom = own(entry, 'skills_from') ? entry.skills_from ?? null : skills !== null ? anchor?.dispatch_id ?? null : null;
    rows.push({ worker_id: workerId, role: entry.role, agent: agent === null ? null : structuredClone(agent), agent_from: agentFrom,
      skills: skills === null ? null : structuredClone(skills), skills_from: skillsFrom, drift: driftOf(agent, skills, deps) });
  }
  return rows;
}

/**
 * CLI: routing (read-only). deps: { root, taskConfiguration(root, taskPath), readTaskRecords(taskPath, {tasksRoot}), workerState(records),
 * scanSkills(), inspectAgent(name), inspectSkill(name), preconditionError? }. Returns { output, exitCode }: 0 ok, 2 usage*,
 * 3 config-changed-unresolved or task-invalid (other taskConfiguration preconditions are thrown for the caller to print).
 */
export async function routingMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { role: { type: 'string' }, tags: { type: 'string' } } });
  } catch (error) { return invalid('usage', String(error.message).split(/\r?\n/)[0] + '; usage: ' + USAGE); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1) return invalid('usage', 'usage: ' + USAGE);
  if (values.tags !== undefined && values.role === undefined) return invalid('usage.tags', '--tags needs --role; usage: ' + USAGE);
  let role = null;
  if (values.role !== undefined) {
    role = values.role.startsWith('kordrun:') ? values.role.slice('kordrun:'.length) : values.role;
    if (!PROFILE_ROLES.includes(role)) return invalid('usage.role', 'unknown role ' + JSON.stringify(values.role.slice(0, 80)) + '; use one of ' + PROFILE_ROLES.join(', ') + ' (optionally prefixed kordrun:)');
  }
  const tags = [];
  if (values.tags !== undefined && values.tags.trim() !== '') {
    for (const raw of values.tags.split(',')) {
      const tag = raw.trim();
      if (!ID_PATTERN.test(tag)) return invalid('usage.tags', 'invalid tag ' + JSON.stringify(tag.slice(0, 80)) + '; tags match ' + ID_PATTERN.source + ', comma-separated');
      if (!tags.includes(tag)) tags.push(tag);
    }
    if (tags.length > MAX_TAGS) return invalid('usage.tags', 'at most ' + MAX_TAGS + ' tags');
  }
  const taskPath = positionals[0].replaceAll('\\', '/').replace(/\/+$/, '');
  const configuration = deps.taskConfiguration(deps.root, taskPath);
  if (configuration.configured && configuration.state === 'changed-unresolved') {
    return precondition('config-changed-unresolved', 'configuration changed since the last resolution; run runtime resume ' + taskPath + ' first',
      { changed_sources: [...(configuration.changed_sources ?? [])] });
  }
  let state;
  try { state = deps.workerState(deps.readTaskRecords(taskPath, { tasksRoot: configuration.tasksRoot })); } catch (error) {
    const message = 'task records failed verification: ' + String(error?.message ?? error).split(/\r?\n/)[0];
    if (typeof deps.preconditionError === 'function') throw deps.preconditionError('task-invalid', message);
    return precondition('task-invalid', message);
  }
  const output = {
    kind: 'kordrun-routing', schema: 1, configured: Boolean(configuration.configured), task: taskPath,
    skills: deps.scanSkills(),
    agents: role === null ? null : agentsFor({ role, tags, configuration, inspect: deps.inspectAgent,
      session: deps.codexSession?.(taskPath), explicitProfiles: deps.explicitProfiles }),
    recorded: recordedSelections(state, deps),
  };
  return { output, exitCode: 0 };
}
