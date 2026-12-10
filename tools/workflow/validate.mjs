#!/usr/bin/env node
// Validate this repository's deliberately small Claude configuration subset.
// Exit 0: valid; 1: invalid. This is not a full YAML parser or Claude runtime test.
import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { PROJECT_CONFIG_FILE, loadConfig, platformFromNode } from './config-loader.mjs';
import { parseJson } from './config-json.mjs';

export const CONFIG_INVALID_LINE = PROJECT_CONFIG_FILE + ' is invalid; validator profiles unavailable.';
const ROLE_ORDER = ['planner', 'plan-critic', 'implementer', 'test-writer', 'code-reviewer', 'docs-updater', 'bug-investigator'];

/** The shared default profiles (config-defaults.v1.json). */
function sharedProfiles() {
  const defaults = JSON.parse(readFileSync(new URL('./config-defaults.v1.json', import.meta.url), 'utf8')).values.agents.profiles;
  return Object.fromEntries(ROLE_ORDER.map(role => [role, { ...defaults[role] }]));
}

/**
 * Role profiles {role: {model, effort, max_turns}}: the loader's effective profiles when the root has a kordrun.config.json
 * (working-tree file, no machine-local inputs), otherwise the shared defaults. An invalid configuration throws
 * ERR_KORDRUN_VALIDATOR_CONFIG with the diagnostics; it never falls back to the defaults.
 */
export function validatorProfiles(root) {
  let present = false;
  try { present = readdirSync(root).includes(PROJECT_CONFIG_FILE); } catch { present = false; }
  if (!present) return sharedProfiles();
  const result = loadConfig({ repositoryRoot: root, platform: platformFromNode(process.platform), machineLocal: {} });
  if (!result.ok) {
    throw Object.assign(new Error([CONFIG_INVALID_LINE, ...result.diagnostics.map(item => item.message)].join('\n')),
      { code: 'ERR_KORDRUN_VALIDATOR_CONFIG', diagnostics: result.diagnostics });
  }
  const effective = result.config.profiles.effective;
  return Object.fromEntries(ROLE_ORDER.map(role => [role, { model: effective[role].model, effort: effective[role].effort, max_turns: effective[role].max_turns }]));
}

/** The Dayflow example configuration whose profiles the inactive templates/dayflow definitions are validated against. */
export const TEMPLATE_PROFILES_EXAMPLE = 'docs/workflow-config/examples/dayflow.example.json';

/**
 * Profiles for this repository's template validation (the CLI entry point): validatorProfiles(root) when the root has a
 * kordrun.config.json, otherwise the Dayflow example's effective profiles, because the templates are Dayflow's definitions
 * (decision 003: the shared test-writer default is medium, Dayflow keeps high as a project override). The example's
 * agents.profiles are merged per key over the shared defaults, as the loader merges the project layer (no task layer).
 * validatorProfiles(root) itself is unchanged.
 */
export function templateProfiles(root) {
  let present = false;
  try { present = readdirSync(root).includes(PROJECT_CONFIG_FILE); } catch { present = false; }
  if (present) return validatorProfiles(root);
  const defaults = sharedProfiles();
  const parsed = parseJson(readFileSync(join(root, TEMPLATE_PROFILES_EXAMPLE), 'utf8'));
  if (!parsed.ok) throw new Error(TEMPLATE_PROFILES_EXAMPLE + ' is not valid strict JSON.');
  const example = parsed.value?.agents?.profiles ?? {};
  return Object.fromEntries(ROLE_ORDER.map(role => {
    const own = example[role] ?? {};
    const pick = Object.fromEntries(['model', 'effort', 'max_turns'].filter(key => Object.hasOwn(own, key)).map(key => [key, own[key]]));
    return [role, { ...defaults[role], ...pick }];
  }));
}

export function validate(root = resolve(fileURLToPath(new URL('../..', import.meta.url))), { definitionsRoot = root, profiles, prefix = 'dayflow-' } = {}) {
  const errors = [];
  profiles ??= validatorProfiles(root);
  const agents = ROLE_ORDER.map(name => prefix + name);
  const skills = ['task', 'bug', 'audit', 'test', 'commit', 'ci', 'ui-review'].map(name => prefix + name);
  const parse = path => {
    const body = readFileSync(join(definitionsRoot, path), 'utf8');
    const match = body.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n/);
    if (!match) { errors.push(path + ': missing frontmatter'); return {}; }
    const fields = {};
    for (const line of match[1].split(/\r?\n/)) {
      const pair = line.match(/^([A-Za-z][A-Za-z-]*): (.+)$/);
      if (!pair) errors.push(path + ': unsupported frontmatter line ' + line);
      else if (Object.hasOwn(fields, pair[1])) errors.push(path + ': duplicate field ' + pair[1]);
      else fields[pair[1]] = pair[2];
    }
    return fields;
  };
  for (const name of agents) {
    const path = '.claude/agents/' + name + '.md';
    if (!existsSync(join(definitionsRoot, path))) { errors.push('Missing ' + path); continue; }
    const fields = parse(path);
    for (const key of Object.keys(fields)) {
      if (!['name', 'description', 'tools', 'model', 'effort', 'maxTurns'].includes(key)) errors.push(path + ': unexpected ' + key);
    }
    if (fields.name !== name || !fields.description) errors.push(path + ': name/description invalid');
    const { model, effort, max_turns: maxTurns } = profiles[name.slice(prefix.length)];
    if (fields.model !== model || fields.effort !== effort) errors.push(path + ': model/effort profile invalid');
    if (!/^[1-9]\d*$/.test(fields.maxTurns ?? '')) errors.push(path + ': turn bound invalid');
    else if (Number.isInteger(maxTurns) && Number(fields.maxTurns) > maxTurns) errors.push(path + ': maxTurns exceeds configured max_turns ' + maxTurns);
    if (!fields.tools) errors.push(path + ': tools missing');
    if (['planner', 'plan-critic', 'code-reviewer'].map(role => prefix + role).includes(name) &&
      fields.tools !== 'Read, Glob, Grep') errors.push(path + ': reviewer tools must be read-only');
  }
  for (const name of skills) {
    const path = '.claude/skills/' + name + '/SKILL.md';
    if (!existsSync(join(definitionsRoot, path))) { errors.push('Missing ' + path); continue; }
    const fields = parse(path);
    if (fields.name !== name || !fields.description) errors.push(path + ': name/description invalid');
    for (const key of Object.keys(fields)) {
      if (!['name', 'description', 'argument-hint'].includes(key)) errors.push(path + ': unexpected ' + key);
    }
  }
  const actualAgents = readdirSync(join(definitionsRoot, '.claude/agents')).filter(name => name.endsWith('.md'));
  if (actualAgents.length !== agents.length) errors.push('Update the validator for added/removed agent definitions.');
  const actualSkills = readdirSync(join(definitionsRoot, '.claude/skills'));
  if (actualSkills.length !== skills.length) errors.push('Update the validator for added/removed skills.');
  const settings = JSON.parse(readFileSync(join(definitionsRoot, '.claude/settings.json'), 'utf8'));
  const auditHook = {
    type: 'command', command: 'node',
    args: ['${CLAUDE_PROJECT_DIR}/tools/workflow/agent-audit.mjs', 'hook'],
    timeout: 5, onFailure: 'continue',
  };
  const expectedHooks = Object.fromEntries(
    ['SessionStart', 'SessionEnd', 'SubagentStart', 'SubagentStop', 'PostToolUse', 'PostToolUseFailure']
      .map(event => [event, [{
        ...(event.startsWith('PostTool') ? { matcher: '^(Agent|Task)$' } : {}), hooks: [auditHook],
      }]]));
  const canonical = value => JSON.stringify(value, function (_key, item) {
    return item && !Array.isArray(item) && typeof item === 'object'
      ? Object.fromEntries(Object.keys(item).sort().map(key => [key, item[key]])) : item;
  });
  if (settings.autoMemoryEnabled !== false ||
      Object.keys(settings).some(key => !['autoMemoryEnabled', 'hooks'].includes(key)) ||
      canonical(settings.hooks) !== canonical(expectedHooks)) {
    errors.push('Settings must only disable auto-memory and install the reviewed local audit hooks; permission expansion or hook changes need review.');
  }
  for (const path of ['AGENTS.md', 'CLAUDE.md', 'docs/CLAUDE_WORKFLOW.md', 'docs/WORKFLOW_EXECUTION.md', 'docs/WORKFLOW_AUDIT_RECORDS.md', 'docs/WORKFLOW_SOURCES.md',
    'tools/workflow/start-task.mjs', 'tools/workflow/task-record.mjs', 'tools/workflow/fingerprint.mjs', 'tools/workflow/workflow.test.mjs',
    'tools/workflow/agent-audit.mjs', 'tools/workflow/audit-report.mjs', 'tools/workflow/agent-audit.test.mjs', 'docs/AGENT_AUDIT.md',
    'tools/workflow/audit-store.mjs', 'tools/workflow/claude-settings.mjs', 'tools/workflow/collector.mjs',
    'tools/workflow/collector-windows.mjs', 'tools/workflow/collector.test.mjs', 'tools/workflow/collector-lifecycle.test.mjs',
    '.github/workflows/workflow-tools.yml']) {
    if (!existsSync(join(root, path))) errors.push('Missing ' + path);
  }
  return errors;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  try {
    const root = resolve(fileURLToPath(new URL('../..', import.meta.url)));
    // A root configuration supplies the profiles (an invalid one stops here with CONFIG_INVALID_LINE and the loader diagnostics);
    // otherwise the templates are checked against the Dayflow example's profiles.
    const profiles = templateProfiles(root);
    const errors = validate(root, { definitionsRoot: join(root, 'templates/dayflow'), profiles });
    if (errors.length) throw new Error(errors.join('\n'));
    console.log('Workflow definitions and required files are valid.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
