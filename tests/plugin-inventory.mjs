// Expected contents (AC-01): a closed list, deliberately not derived from the code under test.
import assert from 'node:assert/strict';

export const PLUGIN_FILES = ['.claude-plugin/plugin.json', 'README.md',
  ...['bug-investigator', 'code-reviewer', 'docs-updater', 'implementer', 'plan-critic', 'planner', 'test-writer'].map(name => `agents/${name}.md`),
  ...['AUDIT', 'CODEX', 'FOLLOW_UP', 'OUTCOMES', 'WORKFLOW'].map(name => `docs/${name}.md`), 'hooks/hooks.json',
  ...['bug', 'ci', 'commit', 'follow-up', 'task', 'test'].map(name => `skills/${name}/SKILL.md`)];
export const RUNTIME_FILES = ['start-task', 'task-record', 'fingerprint', 'agent-audit', 'audit-report', 'audit-store', 'plugin-runtime', 'config-loader', 'config-schema',
  'config-json', 'project-context', 'command-render', 'verification', 'delivery', 'ci-readiness', 'dispatch-profile', 'machine-local', 'ci-inventory',
  'verification-route', 'device-scope', 'progress', 'process-runner', 'verify-run', 'ci-wait', 'frontmatter', 'routing', 'audit-central-config', 'audit-hash', 'audit-sync', 'task-files',
  'verify-coordination', 'output-diagnostics', 'owner-lock', 'codex-source', 'codex-usage'].map(name => `tools/workflow/${name}.mjs`);
export const ASSET_FILES = ['tools/workflow/config-defaults.v1.json', 'docs/workflow-config/project-config.v1.schema.json', 'docs/workflow-config/project-config.v2.schema.json', 'docs/workflow-config/project-config.v3.schema.json'];
export const codePoint = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
export const EXPECTED_FILES = [...PLUGIN_FILES, ...RUNTIME_FILES, ...ASSET_FILES, 'package.json'].sort(codePoint);
export const RECORD = 'kordrun-install.json';
// file_count counts every file of the artifact folder: the files map plus the install record.
export const FILE_COUNT = EXPECTED_FILES.length + 1;

export function assertPluginInventory(files) {
  assert.equal(EXPECTED_FILES.length, 61, 'the closed list has 6 skills, 7 agents, hooks, 5 docs, README, manifest, 35 modules, 4 assets and package.json');
  assert.deepEqual([...files].sort(codePoint), [...EXPECTED_FILES, RECORD].sort(codePoint));
}
