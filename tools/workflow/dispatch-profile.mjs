// Configuration-aware agent profiles: a pure, deterministic evaluator plus the dispatch-profile command.
// No local imports and no process APIs: the environment, records and installed definitions are injected, so the
// hook path (which loads task-record.mjs, and through it this module) stays loader-free.
import { parseArgs } from 'node:util';

export const SENDABLE_MODEL_ALIASES = Object.freeze(['sonnet', 'opus', 'haiku', 'fable']);
export const EFFORT_LEVELS = Object.freeze(['low', 'medium', 'high', 'xhigh', 'max']);
export const PROFILE_ROLES = Object.freeze(['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator']);
export const PROFILE_FIELDS = Object.freeze(['model', 'effort', 'max_turns']);
export const STATUS = Object.freeze({
  parameter: 'to send as parameter',
  definition: 'installed definition file',
  lower: 'installed definition file; cap lower (warning)',
  blocked: 'blocked',
});
export const NO_TARGET = 'runtime ID unknown; SendMessage has no target';
export const CROSS_SESSION = 'Agent reuse across parent sessions is not established; record a replacement.';

const positive = value => Number.isSafeInteger(value) && value >= 1;
const shown = value => (value === null || value === undefined ? 'none' : typeof value === 'string' ? "'" + value + "'" : String(value));
const triple = profile => ({ model: profile?.model ?? null, effort: profile?.effort ?? null, max_turns: profile?.max_turns ?? null });
const ALIASES = SENDABLE_MODEL_ALIASES.join(', ');

/** Non-blocking warnings for documented environment overrides. Names only; values are never read into output. */
export function environmentWarnings(env = {}) {
  const set = name => typeof env?.[name] === 'string' && env[name] !== '';
  const caveat = ' Detection reads the runtime process environment inherited from the launching shell; an absent variable there does not prove it is absent from the Claude process.';
  const warnings = [];
  if (set('CLAUDE_CODE_SUBAGENT_MODEL_FORCE')) {
    warnings.push({ code: 'env.model-force-override', severity: 'warning', field: 'model', variable: 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE',
      message: 'CLAUDE_CODE_SUBAGENT_MODEL_FORCE is set; it overrides both the Agent model parameter and the definition (documented), so the model run may differ from the one prescribed.' + caveat });
  }
  if (set('CLAUDE_CODE_EFFORT_LEVEL')) {
    warnings.push({ code: 'env.effort-override', severity: 'warning', field: 'effort', variable: 'CLAUDE_CODE_EFFORT_LEVEL',
      message: 'CLAUDE_CODE_EFFORT_LEVEL is set; it overrides the Agent effort parameter and the definition (documented), so the effort run may differ from the one prescribed.' + caveat });
  }
  if (set('CLAUDE_CODE_SUBAGENT_MODEL')) {
    warnings.push({ code: 'env.subagent-model-default', severity: 'warning', field: 'model', variable: 'CLAUDE_CODE_SUBAGENT_MODEL',
      message: 'CLAUDE_CODE_SUBAGENT_MODEL is set; it ranks below the Agent model parameter (documented), so a sent alias still wins; its effect on a definition-supplied model is not established.' + caveat });
  }
  return warnings;
}

/** Fresh evaluation of one role against the installed definition (D-01, D-02, D-04). */
function fresh(role, configured, effective, installed) {
  const fields = [], diagnostics = [], warnings = [], requested = {}, parameters = {};
  const inst = { model: installed?.model ?? null, effort: installed?.effort ?? null, max_turns: positive(installed?.max_turns) ? installed.max_turns : null };
  const row = (field, value, via, status) => fields.push({ field, configured: configured?.[field] ?? null, effective: effective?.[field] ?? null,
    installed: inst[field], value, via, status });
  const block = (field, code, message) => { diagnostics.push({ code, severity: 'error', field, message }); row(field, null, null, STATUS.blocked); };

  const model = effective?.model ?? null;
  if (typeof model === 'string' && SENDABLE_MODEL_ALIASES.includes(model)) {
    requested.model = { value: model, via: 'parameter' }; parameters.model = model; row('model', model, 'parameter', STATUS.parameter);
  } else if (typeof model === 'string' && inst.model === model) {
    requested.model = { value: model, via: 'definition' }; row('model', model, 'definition', STATUS.definition);
  } else if (model === 'inherit') {
    block('model', 'model.inherit-not-declared', 'kordrun:' + role + ' model is configured as inherit, which cannot be sent as an Agent parameter, and the installed definition declares ' +
      shown(inst.model) + ' instead of inherit; sendable aliases: ' + ALIASES + '.');
  } else {
    block('model', 'model.not-sendable', 'kordrun:' + role + ' model ' + shown(model) + ' (configured ' + shown(configured?.model) + ') cannot be sent as an Agent parameter and the installed definition declares ' +
      shown(inst.model) + '; configure one of the sendable aliases (' + ALIASES + ') or install a definition that declares exactly ' + shown(model) + '.');
  }

  const effort = effective?.effort ?? null;
  if (typeof effort === 'string' && EFFORT_LEVELS.includes(effort)) {
    requested.effort = { value: effort, via: 'parameter' }; parameters.effort = effort; row('effort', effort, 'parameter', STATUS.parameter);
  } else block('effort', 'effort.invalid', 'kordrun:' + role + ' effort ' + shown(effort) + ' is not one of ' + EFFORT_LEVELS.join(', ') + '.');

  const cap = effective?.max_turns ?? null, have = inst.max_turns;
  if (!positive(cap)) block('max_turns', 'max_turns.invalid', 'kordrun:' + role + ' max_turns ' + shown(cap) + ' is not a positive integer.');
  else if (have === null) {
    const raw = installed?.max_turns_raw ?? installed?.max_turns ?? null;
    block('max_turns', 'max_turns.unverifiable', 'kordrun:' + role + ' installed definition maxTurns ' + shown(raw) + ' is missing or not a positive integer, so the configured max_turns ' + cap +
      ' cannot be shown to apply; the cap is supplied only by the installed definition.');
  } else if (have > cap) {
    block('max_turns', 'max_turns.installed-higher', 'kordrun:' + role + ' installed definition maxTurns ' + have + ' is higher than the configured max_turns ' + cap +
      '; the cap is supplied only by the installed definition and cannot be lowered by a parameter.');
  } else {
    requested.max_turns = { value: have, via: 'definition' };
    if (have < cap) {
      warnings.push({ code: 'max_turns.installed-lower', configured: cap, in_effect: have });
      diagnostics.push({ code: 'max_turns.installed-lower', severity: 'warning', field: 'max_turns',
        message: 'kordrun:' + role + ' installed definition maxTurns ' + have + ' is lower than the configured max_turns ' + cap + '; the cap in effect per run is ' + have + '.' });
      row('max_turns', have, 'definition', STATUS.lower);
    } else row('max_turns', have, 'definition', STATUS.definition);
  }
  const blocked = diagnostics.some(item => item.severity === 'error');
  return { blocked, fields, diagnostics, warnings, requested: blocked ? null : requested, parameters: blocked ? {} : parameters, installed: inst };
}

const sameSetting = (a, b) => a?.value === b?.value && a?.via === b?.via;

/**
 * Pure decision for one kordrun:<role> dispatch. No environment, no clock.
 * role: bare role name. configured/effective: the latest resolution's configured_profiles[role] and
 * effective.profiles.effective[role], or null for an unconfigured task. installed: { model, effort, max_turns:int|null, max_turns_raw? }.
 * anchor: the worker's most recent new/replacement dispatch { dispatch_id, sequence, profile_evidence|null, legacy_profile|null } or null.
 * reuseContext: { worker: { role, runtime_id, active, outcome, runtime_session_id }|null, follow_up_id, session_id, context_mode,
 *   config_record: latest config-resolution sequence|null, first_config_record: first config-resolution sequence|null }.
 */
export function evaluateProfile({ role, configured = null, effective = null, installed = null, anchor = null, reuseContext = {} } = {}) {
  const context = reuseContext ?? {};
  const worker = context.worker ?? null;
  const unconfigured = effective === null || effective === undefined;
  const base = { decision: null, mode: null, call: null, runtime_id: null, fields: [], diagnostics: [], agent_parameters: {}, profile_evidence: null,
    fresh_agent_parameters: null, fresh_profile_evidence: null, reason: null, profile_change: null };

  // Existing reuse rules (apply to configured and unconfigured tasks alike).
  let reuseRefusal = null;
  if (worker) {
    if (!worker.runtime_id) reuseRefusal = NO_TARGET;
    else if (context.follow_up_id) {
      if (worker.runtime_session_id ? worker.runtime_session_id !== context.session_id : context.context_mode === 'reconstructed') reuseRefusal = CROSS_SESSION;
    }
  }

  if (unconfigured) {
    if (!worker) return { ...base, decision: 'dispatch', mode: 'new', call: 'agent' };
    if (reuseRefusal) return { ...base, decision: 'replacement-required', mode: 'replacement', call: 'agent', reason: reuseRefusal };
    return { ...base, decision: 'resume', mode: 'resume', call: 'send-message', runtime_id: worker.runtime_id };
  }

  const f = fresh(role, configured, effective, installed);
  const result = { ...base, fields: f.fields, diagnostics: f.diagnostics };
  if (f.blocked) return { ...result, decision: 'blocked' };
  const fragment = (overrides = {}) => ({
    schema: 1, role, config_record: context.config_record ?? null,
    configured: triple(configured), effective: triple(effective), installed: { model: f.installed.model, effort: f.installed.effort, max_turns: f.installed.max_turns },
    requested: structuredClone(f.requested), in_effect_from: null, in_effect: null, warnings: structuredClone(f.warnings), profile_change: null, ...overrides,
  });
  if (!worker) {
    return { ...result, decision: 'dispatch', mode: 'new', call: 'agent', agent_parameters: { ...f.parameters }, profile_evidence: fragment() };
  }
  const replacement = (reason, change = null) => {
    const evidence = fragment({ profile_change: change });
    return { ...result, decision: 'replacement-required', mode: 'replacement', call: 'agent', reason, profile_change: change,
      agent_parameters: { ...f.parameters }, profile_evidence: evidence, fresh_agent_parameters: { ...f.parameters }, fresh_profile_evidence: structuredClone(evidence) };
  };
  if (reuseRefusal) return replacement(reuseRefusal);
  const recorded = anchor?.profile_evidence ?? null;
  if (!anchor || !recorded) {
    const name = anchor?.dispatch_id ?? 'the previous dispatch';
    const first = context.first_config_record ?? null;
    if (anchor && first !== null && anchor.sequence < first) {
      return replacement(name + ' was dispatched before configuration was adopted (record ' + first + '); the settings in effect cannot be shown to honor the profile');
    }
    return replacement(name + ' is a legacy dispatch record without profile_evidence; the settings in effect were not recorded');
  }
  const previous = recorded.requested ?? recorded.in_effect ?? {};
  const change = PROFILE_FIELDS.filter(field => !sameSetting(previous[field], f.requested[field]))
    .map(field => ({ field, from: previous[field]?.value ?? null, to: f.requested[field]?.value ?? null }));
  if (change.length) {
    const records = recorded.config_record === context.config_record ? 'config record ' + context.config_record : 'config record ' + recorded.config_record + '→' + context.config_record;
    const text = change.map(item => (item.field === 'max_turns' ? 'installed maxTurns' : item.field) + ' ' + String(item.from ?? 'none') + '→' + String(item.to ?? 'none')).join(', ');
    return replacement('profile changed since ' + anchor.dispatch_id + ' (' + records + '): ' + text + '; a resume cannot change settings', change);
  }
  return { ...result, decision: 'resume', mode: 'resume', call: 'send-message', runtime_id: worker.runtime_id,
    profile_evidence: fragment({ requested: null, in_effect_from: anchor.dispatch_id, in_effect: structuredClone(recorded.requested) }),
    fresh_agent_parameters: { ...f.parameters }, fresh_profile_evidence: fragment() };
}

/**
 * Codex's generic subagent tool accepts a role brief, not Claude model aliases or maxTurns.
 * Only explicit project/task settings are constraints here. The merged Claude defaults cannot
 * tell us whether the owner explicitly required the very same value. Decisions describe what
 * to request, never which model, context size, permissions or usage the client actually supplied.
 */
export function evaluateCodex({ role, resolution = null, anchor = null, reuseContext = {}, session, installed = null, preview = false }) {
  const diagnostics = [];
  const block = (field, message) => diagnostics.push({ severity: 'error', code: 'codex.' + field, field, message });
  if (!preview && !session) block('session', 'Bind an actual Codex session before dispatch.');
  if (resolution && !resolution.explicit_profiles) block('profile', 'Cannot establish the explicit project settings for Codex.');
  const requirements = { ...resolution?.explicit_profiles?.[role] };
  for (const override of resolution?.applied_overrides ?? []) {
    if (override.layer !== 'task') continue;
    const field = PROFILE_FIELDS.find(key => override.pointer === '/agents/profiles/' + role + '/' + key);
    if (field) requirements[field] = override.value;
  }
  if (installed?.status && installed.status !== 'ok') block('agent', 'The project specialist definition is ' + installed.status + '.');
  if ([requirements.model, installed?.model].some(model => model != null && model !== 'inherit')) {
    block('model', 'Codex cannot guarantee a pinned model for this role. Only inheritance is supported.');
  }
  if (requirements.max_turns != null || installed?.max_turns != null || installed?.max_turns_raw != null) {
    block('max_turns', 'Codex cannot enforce a per-agent turn cap. Do not dispatch.');
  }
  const effort = requirements.effort ?? installed?.effort;
  if (effort != null) {
    if (role === 'code-reviewer') block('effort', 'The reviewer requires full inherited context and strength. An effort override requires an independent context.');
    else if (!['low', 'medium', 'high', 'xhigh'].includes(effort)) block('effort', 'Codex cannot request this reasoning effort.');
    else if (installed?.effort != null && installed.effort !== effort) block('effort', 'The specialist and role require different reasoning efforts.');
  }
  const base = { diagnostics, mode: null, reason: null, runtime_id: null, call: null, agent_parameters: {}, codex_profile: null };
  if (diagnostics.length) return { ...base, decision: 'blocked' };
  // Full-history forks inherit the parent's settings. Explicit effort is a fresh-context call;
  // the coordinator must include the complete role brief and all required evidence in that case.
  const requested = effort == null ? { fork_turns: 'all' } : { fork_turns: 'none', reasoning_effort: effort };
  if (preview) return { ...base, decision: 'dispatch', agent_parameters: requested };
  const codex_profile = { provider: 'codex', session_id: session, role, config_record: reuseContext.config_record ?? null,
    definition_sha256: installed?.definition_sha256 ?? null, requested };
  const spawn = { ...base, codex_profile, call: 'spawn_agent', agent_parameters: { ...requested } };
  if (!reuseContext.worker) return { ...spawn, decision: 'dispatch', mode: 'new' };
  const previous = anchor?.codex_profile;
  const replace = reason => ({ ...spawn, decision: 'replacement-required', mode: 'replacement', reason });
  if (!previous || previous.session_id !== session) return replace(CROSS_SESSION);
  if (!reuseContext.worker.runtime_id) return replace('Codex worker ID unknown. Cannot target a continuation.');
  if (previous.requested?.fork_turns !== requested.fork_turns || previous.requested?.reasoning_effort !== requested.reasoning_effort ||
      previous.definition_sha256 !== codex_profile.definition_sha256) {
    return replace('Codex dispatch requirements or specialist definition changed since ' + anchor.dispatch_id + '.');
  }
  return { ...base, codex_profile, decision: 'resume', mode: 'resume', call: 'followup_task', runtime_id: reuseContext.worker.runtime_id };
}

/** Anchor and reuse context for one worker, from the workerState(records) shape exported by task-record.mjs. */
export function evaluationInput(state, workerId) {
  const workers = state?.workers ?? {};
  const entry = Object.hasOwn(workers, workerId) ? workers[workerId] : null;
  const reuse = state?.reuse_context ?? {};
  return {
    anchor: entry?.anchor ?? null,
    reuseContext: {
      worker: entry ? { role: entry.role, runtime_id: entry.runtime_id ?? null, active: Boolean(entry.active), outcome: entry.outcome ?? null, runtime_session_id: entry.runtime_session_id ?? null } : null,
      follow_up_id: reuse.follow_up_id ?? null, session_id: reuse.session_id ?? null, context_mode: reuse.context_mode ?? null,
      config_record: state?.latest_config_record ?? null, first_config_record: state?.config_records?.[0] ?? null,
    },
  };
}

const USAGE = 'dispatch-profile <task-dir> --role <role|kordrun:role> --worker <worker-id> [--agent <project-agent>|kordrun:<role>]' +
  ' (--agent: a project specialist declared for the role, or kordrun:<role> for the built-in; without it a worker keeps its recorded agent;' +
  ' a different agent on an anchored worker gives replacement-required)';
const invalid = (code, message) => ({ output: { kind: 'kordrun-diagnostics', diagnostics: [{ code, pointer: '', message }] }, exitCode: 2 });
const precondition = (code, message, details = {}) => ({ output: { kind: 'kordrun-precondition', code, message, details }, exitCode: 3 });
const workerPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,79}$/;
const agentPattern = /^[a-z][a-z0-9]*(-[a-z0-9]+)*$/;

/** An evaluation turned into a block: the agent diagnostic comes first, the evaluation's own diagnostics and fields stay. */
const blockedBy = (evaluation, diagnostic) => ({ ...evaluation, decision: 'blocked', mode: null, call: null, runtime_id: null, agent_parameters: {}, profile_evidence: null,
  fresh_agent_parameters: null, fresh_profile_evidence: null, reason: null, profile_change: null, diagnostics: [diagnostic, ...evaluation.diagnostics] });
/** A project agent's evaluation is blocked when its definition check is not ok (plan revision 2, section 3.3). */
function definitionBlocked(evaluation, name, definition) {
  const message = definition.status === 'description-missing'
    ? 'project agent ' + name + ' definition ' + definition.definition + ' is description-missing: its frontmatter description is missing or blank; commit a definition with a non-empty description, or dispatch the built-in agent and record the reason.'
    : 'project agent ' + name + ' definition ' + definition.definition + ' is ' + definition.status + '; commit an unmodified definition whose frontmatter name is ' + name +
      ' and that has a description, or dispatch the built-in agent and record the reason.';
  return blockedBy(evaluation, { code: 'agent.definition-' + definition.status, severity: 'error', field: 'agent', message });
}
/**
 * The worker's anchor agent is no longer declared for the role (review m3): neither a resume nor a replacement with it is recordable,
 * so the decision is blocked and points to the built-in agent.
 */
export function notDeclaredMessage(name, anchorId, role) {
  return 'project agent ' + name + ' (the agent of ' + anchorId + ') is no longer a specialist declared for ' + role +
    ' in the latest configuration resolution; rerun dispatch-profile with --agent kordrun:' + role +
    ' to replace the worker with the built-in agent (replacement-required with a generated reason), or declare the specialist again.';
}
/** Profile evidence of a project agent: installed also carries the definition path and its hash. */
const withDefinition = (evidence, definition) => (evidence ? { ...evidence, installed: { ...evidence.installed, definition: definition.definition, definition_sha256: definition.definition_sha256 } } : evidence);
const withEvidence = (evaluation, definition) => ({ ...evaluation, profile_evidence: withDefinition(evaluation.profile_evidence, definition),
  fresh_profile_evidence: withDefinition(evaluation.fresh_profile_evidence, definition) });
/** A required replacement built from an evaluation's fresh values (they equal its own values when it already requires one). */
function asReplacement(evaluation, reason, change) {
  const parameters = evaluation.fresh_agent_parameters ?? evaluation.agent_parameters, evidence = evaluation.fresh_profile_evidence ?? evaluation.profile_evidence;
  return { ...evaluation, decision: 'replacement-required', mode: 'replacement', call: 'agent', runtime_id: null, reason, profile_change: change ?? null,
    agent_parameters: parameters ? { ...parameters } : {}, profile_evidence: evidence ? structuredClone(evidence) : null,
    fresh_agent_parameters: parameters ? { ...parameters } : null, fresh_profile_evidence: evidence ? structuredClone(evidence) : null };
}
/** The generated reason of a replacement that changes a worker's agent (decision 004 item 3); the recorder requires it verbatim. */
export function agentChangeReason(anchorId, from, to) {
  return 'agent changed since ' + anchorId + ': ' + from + '→' + to + '; a resume cannot change the agent';
}
/**
 * The project definition recorded at a worker's anchor ({model, effort, max_turns, max_turns_raw, definition, definition_sha256}),
 * from its profile_evidence.installed; null for a built-in anchor or one recorded without a definition.
 */
export function anchorInstalled(anchor) {
  const installed = anchor?.profile_evidence?.installed;
  if (!installed || typeof installed.definition !== 'string' || anchor.agent?.source !== 'project') return null;
  return { model: installed.model ?? null, effort: installed.effort ?? null, max_turns: installed.max_turns ?? null,
    max_turns_raw: installed.max_turns === null || installed.max_turns === undefined ? null : String(installed.max_turns),
    definition: installed.definition, definition_sha256: installed.definition_sha256 ?? null };
}

/**
 * CLI: dispatch-profile. deps: { root, taskConfiguration(root, taskPath), readTaskRecords(taskPath, {tasksRoot}), workerState(records),
 * installedProfiles: { <role>: {...} }, inspectAgent(name) (routing.mjs inspectAgentDefinition; needed only for a project agent), env }.
 * --agent names a project specialist declared for the role in the latest resolution (otherwise usage.agent), or kordrun:<role> for the
 * built-in. Without it a worker keeps its anchor's agent; a resume of a specialist is evaluated against the definition recorded at the
 * anchor. An --agent that differs from an anchored worker's agent gives replacement-required with a generated reason
 * (agentChangeReason) and fresh values for the new agent (decision 004 item 3). An anchor agent that is no longer declared for the role
 * is blocked with agent.not-declared (notDeclaredMessage), pointing to --agent kordrun:<role>. Without a project agent the output is unchanged (no `agent` key). Returns { output, exitCode }: 0 dispatch/resume/replacement-required,
 * 1 blocked, 2 invalid input, 3 precondition (taskConfiguration throws F7 preconditions; the caller maps them to exit 3).
 */
export async function dispatchProfileMain(args, deps) {
  let parsed;
  try {
    parsed = parseArgs({ args, allowPositionals: true, strict: true, options: { role: { type: 'string' }, worker: { type: 'string' }, agent: { type: 'string' } } });
  } catch (error) { return invalid('usage', String(error.message).split(/\r?\n/)[0] + '; usage: ' + USAGE); }
  const { values, positionals } = parsed;
  if (positionals.length !== 1 || !values.role || !values.worker) return invalid('usage', 'usage: ' + USAGE);
  const role = values.role.startsWith('kordrun:') ? values.role.slice('kordrun:'.length) : values.role;
  if (!PROFILE_ROLES.includes(role)) return invalid('usage.role', 'unknown role ' + JSON.stringify(values.role.slice(0, 80)) + '; use one of ' + PROFILE_ROLES.join(', ') + ' (optionally prefixed kordrun:)');
  if (!workerPattern.test(values.worker)) return invalid('usage.worker', 'invalid worker ID ' + JSON.stringify(values.worker.slice(0, 80)));
  if (values.agent !== undefined && values.agent !== 'kordrun:' + role && !agentPattern.test(values.agent)) {
    return invalid('usage.agent', 'invalid agent ' + JSON.stringify(values.agent.slice(0, 80)) + '; name a declared project specialist or kordrun:' + role + ' for the built-in agent');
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
  const { anchor, reuseContext } = evaluationInput(state, values.worker);
  const worker = reuseContext.worker;
  if (worker && worker.role !== 'kordrun:' + role) return invalid('worker.role', 'worker ' + values.worker + ' holds role ' + worker.role + '; a worker must retain its role');
  if (worker?.active) return invalid('worker.active', 'worker ' + values.worker + ' has an active dispatch; record its result first');
  // The agent: --agent <name> (a declared specialist), --agent kordrun:<role> (the built-in) or, without the flag, the worker's
  // anchor agent (read defensively: records without the field mean built-in) or the built-in for a new worker. null is the built-in.
  const builtinName = 'kordrun:' + role;
  const anchored = anchor ? (anchor.agent?.source === 'project' ? anchor.agent.name : null) : null;
  const agentName = values.agent === undefined ? anchored : values.agent === builtinName ? null : values.agent;
  const specialists = configuration.configured ? configuration.latest?.resolution?.effective?.agents?.specialists ?? [] : [];
  const declared = agentName !== null && specialists.some(item => item.agent === agentName && item.roles.includes(role));
  if (agentName !== null && agentName !== anchored && !declared) {
    return invalid('usage.agent', 'project agent ' + agentName + ' is not a specialist declared for ' + role + ' in the latest configuration resolution' +
      (configuration.configured ? '' : ' (the task is not configured)'));
  }
  // Changing the agent of an anchored worker is a required replacement with a generated reason (decision 004 item 3).
  const changeReason = anchor && agentName !== anchored ? agentChangeReason(anchor.dispatch_id, anchored ?? builtinName, agentName ?? builtinName) : null;
  const inspect = () => {
    if (typeof deps.inspectAgent !== 'function') throw new Error('dispatch-profile needs inspectAgent to evaluate project agent ' + agentName);
    return deps.inspectAgent(agentName);
  };
  const latestResolution = configuration.latest?.resolution ?? {};
  const session = deps.codexSession?.(taskPath);
  if (session != null) {
    const latest = configuration.configured ? configuration.latest : null;
    const resolution = latest ? { ...latestResolution, explicit_profiles: latestResolution.explicit_profiles ?? deps.explicitProfiles?.(latestResolution) } : null;
    const definition = agentName === null ? null : declared ? inspect() : anchor.agent;
    const evaluation = evaluateCodex({ role, resolution, anchor, reuseContext, session, installed: definition });
    if (agentName !== null && !declared) {
      evaluation.diagnostics.unshift({ code: 'agent.not-declared', severity: 'error', field: 'agent', message: notDeclaredMessage(agentName, anchor.dispatch_id, role) });
      Object.assign(evaluation, { decision: 'blocked', mode: null, reason: null, runtime_id: null, call: null, agent_parameters: {}, codex_profile: null });
    } else if (changeReason && evaluation.decision !== 'blocked') {
      Object.assign(evaluation, { decision: 'replacement-required', mode: 'replacement', reason: changeReason, call: 'spawn_agent',
        runtime_id: null, agent_parameters: { ...evaluation.codex_profile.requested } });
    }
    return { output: {
      kind: 'kordrun-dispatch-profile', schema: 1, provider: 'codex', configured: Boolean(configuration.configured),
      task: taskPath, role, agent_type: agentName ?? builtinName, worker_id: values.worker,
      ...(definition ? { agent: { source: 'project', name: agentName, definition: definition.definition, definition_sha256: definition.definition_sha256 } } : {}),
      config_record: latest ? { sequence: latest.sequence, resolution_path: latest.resolution_path, evidence_sha256: latest.evidence_sha256 } : null,
      ...evaluation,
    }, exitCode: evaluation.decision === 'blocked' ? 1 : 0 };
  }
  const evaluate = installed => (configuration.configured
    ? evaluateProfile({ role, configured: latestResolution.configured_profiles?.[role] ?? null, effective: latestResolution.effective?.profiles?.effective?.[role] ?? {},
      installed, anchor, reuseContext })
    : evaluateProfile({ role, configured: null, effective: null, installed: null, anchor, reuseContext }));
  const installedOf = definition => ({ model: definition.model, effort: definition.effort, max_turns: definition.max_turns, max_turns_raw: definition.max_turns_raw });
  /** Evaluate against a live project definition: blocked unless its check is ok; the evidence names the definition and hash. */
  const live = () => {
    const definition = inspect();
    const evaluation = evaluate(installedOf(definition));
    return { definition, evaluation: definition.status === 'ok' ? withEvidence(evaluation, definition) : definitionBlocked(evaluation, agentName, definition) };
  };
  let definition = null, evaluation;
  if (agentName === null) evaluation = evaluate(deps.installedProfiles?.[role] ?? null);
  else if (!declared) {
    // Only the anchor's own agent reaches here undeclared (others are usage.agent): blocked, evaluated against the recorded definition.
    const snapshot = anchorInstalled(anchor);
    definition = { status: 'ok', definition: snapshot?.definition ?? anchor.agent.definition, definition_sha256: snapshot?.definition_sha256 ?? anchor.agent.definition_sha256 };
    evaluation = blockedBy(evaluate(snapshot), { code: 'agent.not-declared', severity: 'error', field: 'agent', message: notDeclaredMessage(agentName, anchor.dispatch_id, role) });
  } else if (!changeReason && anchorInstalled(anchor)) {
    // A resume of a specialist worker is evaluated against the definition recorded at its anchor (no repository check; drift is
    // advisory). A replacement it requires is a new instance, evaluated against the current definition.
    const snapshot = anchorInstalled(anchor);
    definition = { status: 'ok', definition: snapshot.definition, definition_sha256: snapshot.definition_sha256 };
    evaluation = withEvidence(evaluate(snapshot), definition);
    if (evaluation.decision === 'replacement-required') {
      const current = live();
      definition = current.definition;
      evaluation = current.evaluation.decision === 'blocked' ? current.evaluation : asReplacement(current.evaluation,
        current.evaluation.decision === 'replacement-required' ? current.evaluation.reason : evaluation.reason, current.evaluation.profile_change ?? evaluation.profile_change);
    }
  } else ({ definition, evaluation } = live());
  if (changeReason && evaluation.decision !== 'blocked') evaluation = asReplacement(evaluation, changeReason, evaluation.profile_change);
  const latest = configuration.configured ? configuration.latest : null;
  const output = {
    kind: 'kordrun-dispatch-profile', schema: 1, configured: Boolean(configuration.configured),
    task: taskPath, role, agent_type: definition ? agentName : 'kordrun:' + role,
    ...(definition ? { agent: { source: 'project', name: agentName, definition: definition.definition, definition_sha256: definition.definition_sha256 } } : {}),
    worker_id: values.worker,
    decision: evaluation.decision, mode: evaluation.mode, call: evaluation.call, runtime_id: evaluation.runtime_id,
    agent_parameters: evaluation.agent_parameters, profile_evidence: evaluation.profile_evidence,
    fresh_agent_parameters: evaluation.fresh_agent_parameters, fresh_profile_evidence: evaluation.fresh_profile_evidence,
    reason: evaluation.reason, profile_change: evaluation.profile_change,
    config_record: latest ? { sequence: latest.sequence, resolution_path: latest.resolution_path, evidence_sha256: latest.evidence_sha256 } : null,
    fields: evaluation.fields,
    diagnostics: [...evaluation.diagnostics, ...environmentWarnings(deps.env ?? {})],
  };
  return { output, exitCode: evaluation.decision === 'blocked' ? 1 : 0 };
}
