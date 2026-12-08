// Dayflow-shaped comparison (plan revision 005, acceptance criterion 17). A self-contained temporary Git repository carries Dayflow's
// command set as a version 2 configuration: `android-build` covers `android-host-tests` and `android-shared-check` but not
// `android-assemble-debug`. The route counts of the table in criterion 17 are asserted against fixture changes that mimic the recorded
// tasks, and the three device fixtures are checked as evidence. The tests never read a Dayflow checkout, run a Gradle command, use a
// device, the network or a real service; the table's "time saving" column is deliberately not asserted (it is not established).
import test from 'node:test';
import assert from 'node:assert/strict';
import { unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { mergeConfig, defaultConfig } from './runtime-fixtures.mjs';
import {
  routeProject, selectV2, checkV2, recordEvidence, routeById, actionsOf, countActions, routeOf, copyEvidence, diagnosticCodes, putFile, review,
  taskFlowsF001, taskFlowsF002, plannerShortcutsF002
} from './verification-v2-fixtures.mjs';

const windows = (...argv) => ({ windows: { argv: ['./gradlew.bat', ...argv] }, linux: { argv: ['./gradlew', ...argv] } });
const gradle = (description, ...argv) => ({ description, cwd: 'apps/mobile', platforms: windows(...argv), exclusive_group: 'gradle' });

/** Dayflow's command set, rules and manual acceptance as a version 2 configuration (the repository settings are the fixture's own). */
function dayflowShaped() {
  return mergeConfig(defaultConfig(), {
    schema_version: 2,
    commands: {
      'android-build': { ...gradle('Lint, release assemble, shared-code check and host tests.', 'build'), covers: ['android-host-tests', 'android-shared-check'] },
      'android-host-tests': { ...gradle('Shared commonTest and Robolectric database tests on the JVM host.', ':composeApp:testAndroidHostTest'), extra_args: true },
      'android-shared-check': gradle('Rejects Android-specific references in shared source sets.', ':composeApp:checkSharedSources'),
      'android-assemble-debug': gradle('Builds the debug APK.', ':androidApp:assembleDebug'),
      'android-install-debug': gradle('Installs the debug APK on the selected device.', ':androidApp:installDebug'),
      'workflow-tests': { description: 'Workflow tooling tests.', argv: ['node', '--test', 'tools/workflow/workflow.test.mjs'], cwd: '.' },
      'workflow-validate': { description: 'Validates workflow definitions.', argv: ['node', 'tools/workflow/validate.mjs'], cwd: '.' }
    },
    verification: {
      rules: [
        { id: 'shared-kotlin', applies_when: 'Pure shared Kotlin behavior', commands: ['android-host-tests', 'android-shared-check'] },
        { id: 'storage', applies_when: 'Repository, schema or storage changes', commands: ['android-host-tests'] },
        { id: 'shared-ui', applies_when: 'Shared UI or state changes', commands: ['android-host-tests', 'android-assemble-debug'] },
        { id: 'gradle-config', applies_when: 'Gradle, dependency or source-set configuration changes', commands: ['android-build'] },
        { id: 'workflow-tooling', applies_when: 'Claude helper or workflow tooling changes', commands: ['workflow-tests', 'workflow-validate'] },
        { id: 'prose', applies_when: 'Prose-only changes', commands: [] }
      ],
      neutral_paths: [{ path: 'docs', kind: 'directory', extensions: ['.md'] }]
    },
    ci: { required_checks: ['Android checks'] },
    docs: [{ path: 'AGENTS.md', when: 'always' }, { path: 'README.md', when: 'always' }, { path: 'docs/DESIGN.md', when: 'Android UI/UX work only' }],
    manual_acceptance: [{ id: 'android-ui', applies_when: 'Android UI feature or UI bug', requirement: 'Exercise the affected flow on an emulator or authorized device.', procedure: '.claude/skills/dayflow-ui-review/SKILL.md' }],
    device_acceptance: { shared_paths: [{ path: 'apps/mobile/shared', kind: 'directory' }], environment_retry_limit: 2 }
  });
}
const FILES = {
  'AGENTS.md': 'agents\n', 'CLAUDE.md': 'claude\n', 'README.md': '# Dayflow shaped\n', 'docs/PRODUCT_SPEC.md': '# Spec\n', 'docs/DESIGN.md': '# Design\n', 'docs/DATA_MODEL.md': '# Data model\n',
  'docs/NOTES.md': '# Notes\n', 'apps/mobile/placeholder.txt': 'mobile\n', 'apps/mobile/src/Feature.kt': 'class Feature\n', 'apps/mobile/shared/Core.kt': 'object Core\n',
  '.claude/skills/dayflow-ui-review/SKILL.md': '# UI review\n'
};
const RULES = ['shared-kotlin', 'storage', 'shared-ui', 'gradle-config', 'workflow-tooling', 'prose'];
/** Decisions version 2: the named rules apply (the code table rows apply shared-kotlin, shared-ui and gradle-config). */
const decisions = (applying, patch = {}) => ({
  schema_version: 2,
  rules: RULES.map(id => ({ id, applies: applying.includes(id), reason: applying.includes(id) ? id + ' applies' : id + ' does not apply' })),
  manual_acceptance: [{ id: 'android-ui', applies: false, reason: 'no UI change in this fixture' }],
  docs: [{ path: 'docs/DESIGN.md', applies: false, reason: 'not UI work' }],
  additional_commands: [], extra_args: {}, reuse_reviews: [], ...patch
});
const CODE = ['shared-kotlin', 'shared-ui', 'gradle-config'];
const TOOLS = { java: '17.0.9', gradle: '8.9' };
const COUNTS = { run: 2, covered: 2, reused: 0 };

test('AC17 Dayflow-shaped comparison: route counts for the recorded task shapes, and the device fixtures', async t => {
  const { p, taskPath } = routeProject(t, { config: dayflowShaped(), files: FILES, slug: 'dayflow-shape' });
  const touched = new Set();
  const edit = (rel, content) => { touched.add(rel); putFile(p, rel, content); };
  const restore = () => {
    for (const rel of touched) {
      if (p.gitTry('ls-files', '--error-unmatch', rel).status === 0) p.git('checkout', '--', rel);
      else { try { unlinkSync(join(p.root, rel)); } catch { /* already gone */ } }
    }
    touched.clear();
  };
  const select = (applying, options = {}) => {
    const { patch, ...rest } = options;
    const r = selectV2(p, taskPath, decisions(applying, patch), { tools: TOOLS, ...rest });
    assert.equal(r.status, 0, r.raw);
    return r;
  };
  const step = (title, fn) => t.test(title, fn);
  const E_CODE = 'evidence/001-code.json';

  await step('row Task Flows 006 (code): 4 selected commands, 2 run (build, debug assemble), 2 covered (covered-by-run)', async () => {
    const selected = select(CODE);
    assert.deepEqual(selected.out.selection.commands.map(item => item.command_id), ['android-host-tests', 'android-shared-check', 'android-assemble-debug', 'android-build'], 'four selected commands, as recorded');
    assert.deepEqual(actionsOf(selected), { 'android-host-tests': 'covered', 'android-shared-check': 'covered', 'android-assemble-debug': 'run', 'android-build': 'run' });
    assert.deepEqual(countActions(routeOf(selected)), COUNTS);
    for (const id of ['android-host-tests', 'android-shared-check']) {
      assert.equal(routeById(selected, id).covered_by, 'android-build');
      assert.deepEqual(routeById(selected, id).reason_codes, ['covered-by-run']);
    }
    assert.equal(routeById(selected, 'android-assemble-debug').covered_by, null, '`android-build` does not cover `android-assemble-debug`');
    assert.deepEqual(selected.out.run.map(item => item.command_id), ['android-assemble-debug', 'android-build']);
    // Decision C12: this project declares shared paths and the first evidence has no prior, so even a device-free round records a reviewed none scope.
    const firstDevice = { scope: 'none', reason_codes: ['no-device-impact'], reason: 'Host tests and the debug assemble only; the first round has no earlier evidence to compare.', policy_note: null, cases: [], reused_cases: [], runs: [],
      baseline_review: { reviewer: 'Fixture Reviewer', rationale: 'No earlier evidence exists for this task, and the change cannot affect device behavior.' } };
    const recorded = recordEvidence(p, taskPath, selected, { name: '001-code.json', device: firstDevice });
    const checked = checkV2(p, taskPath, recorded.rel);
    assert.equal(checked.status, 0, checked.raw);
    assert.equal(checked.out.device_status, 'not-applicable');
    // Without that review the same evidence (template default device null, no prior) is refused (N1).
    copyEvidence(p, taskPath, recorded.rel, 'evidence/001-code-null-device.json', evidence => { evidence.device = null; });
    const unreviewed = checkV2(p, taskPath, 'evidence/001-code-null-device.json');
    assert.equal(unreviewed.status, 2, unreviewed.raw);
    assert.ok(diagnosticCodes(unreviewed).includes('device.expansion-unverifiable'), diagnosticCodes(unreviewed).join());
    assert.deepEqual(checked.out.route_summary, { run: 2, covered: 2, reused_automatic: 0, reused_reviewed: 0 });
    assert.equal(checked.out.verdict, 'passed');
    assert.equal(recorded.evidence.results.length, 2, 'results for the two runs only');
  });

  await step('rows Planner Shortcuts 005 and 006-f001: four recorded runs (two forced reruns) map to 2 run, 2 covered; the recorded empty extra_args change nothing', async () => {
    const selected = select(CODE, { patch: { extra_args: {} } });
    assert.deepEqual(countActions(routeOf(selected)), COUNTS);
    // A forced host-test rerun is expressed as extra arguments, which block coverage for that command only.
    const forced = select(CODE, { patch: { extra_args: { 'android-host-tests': ['--rerun'] } } });
    assert.equal(routeById(forced, 'android-host-tests').action, 'run');
    assert.ok(routeById(forced, 'android-host-tests').reason_codes.includes('coverage-blocked-extra-args'));
    assert.equal(routeById(forced, 'android-shared-check').action, 'covered');
    assert.deepEqual(countActions(routeOf(forced)), { run: 3, covered: 1, reused: 0 });
  });

  await step('row Task Flows 010 (code after code): a source change after earlier evidence is still 2 run, 2 covered (content-affecting)', async () => {
    edit('apps/mobile/src/Feature.kt', 'class Feature { val changed = true }\n');
    const selected = select(CODE, { prior: E_CODE });
    assert.deepEqual(countActions(routeOf(selected)), COUNTS);
    assert.deepEqual(routeById(selected, 'android-build').reason_codes, ['content-affecting']);
    assert.deepEqual(routeById(selected, 'android-assemble-debug').reason_codes, ['content-affecting']);
    assert.deepEqual(routeById(selected, 'android-host-tests').reason_codes, ['covered-by-run']);
    restore();
  });

  await step('row Task Flows 008 (docs plus CLAUDE.md, recorded as a manual whole reuse): 2 run, 2 covered with instruction-changed; stricter than the manual reuse, by design', async () => {
    edit('docs/NOTES.md', '# Notes, reworded\n');
    edit('CLAUDE.md', 'claude, with a new rule\n');
    const selected = select(CODE, { prior: E_CODE });
    assert.deepEqual(countActions(routeOf(selected)), COUNTS);
    assert.equal(routeById(selected, 'android-build').reason_codes[0], 'instruction-changed');
    assert.equal(routeById(selected, 'android-assemble-debug').reason_codes[0], 'instruction-changed');
    assert.deepEqual(routeById(selected, 'android-build').reason_codes, ['instruction-changed']);
    restore();
    // The docs-only half alone would have been reused: the CLAUDE.md change is what forces the run.
    edit('docs/NOTES.md', '# Notes, reworded\n');
    assert.deepEqual(countActions(routeOf(select(CODE, { prior: E_CODE }))), { run: 0, covered: 2, reused: 2 });
    restore();
  });

  await step('row Task Flows 012 (docs-only after code): (a) with evidence for the code-equal snapshot 0 run, 2 reused, 2 covered by reused; (b) without it 2 run', async () => {
    edit('docs/PRODUCT_SPEC.md', '# Spec, reworded\n');
    edit('docs/DESIGN.md', '# Design, reworded\n');
    const withPrior = select(CODE, { prior: E_CODE });
    assert.deepEqual(actionsOf(withPrior), { 'android-host-tests': 'covered', 'android-shared-check': 'covered', 'android-assemble-debug': 'reused', 'android-build': 'reused' });
    assert.deepEqual(countActions(routeOf(withPrior)), { run: 0, covered: 2, reused: 2 });
    assert.deepEqual(routeById(withPrior, 'android-build').reason_codes, ['neutral-delta']);
    for (const id of ['android-host-tests', 'android-shared-check']) {
      assert.deepEqual(routeById(withPrior, id).reason_codes, ['covered-by-reused']);
      assert.equal(routeById(withPrior, id).covering_action, 'reused');
    }
    assert.deepEqual(withPrior.out.run, []);
    const recorded = recordEvidence(p, taskPath, withPrior, { name: '002-docs-only.json' });
    const checked = checkV2(p, taskPath, recorded.rel);
    assert.equal(checked.status, 0, checked.raw);
    assert.deepEqual(checked.out.route_summary, { run: 0, covered: 2, reused_automatic: 2, reused_reviewed: 0 });
    assert.equal(checked.out.device_status, 'not-applicable', 'a null section with a baseline that touches no shared path stays not-applicable (C12)');
    const without = select(CODE);
    assert.deepEqual(countActions(routeOf(without)), COUNTS, '(b) there is no evidence for the snapshot: the reuse is conditional on it');
    assert.equal(routeById(without, 'android-build').reason_codes[0], 'no-prior');
    // The docs change was to files under docs/ only; with the evidence recorded for that snapshot the next docs change chains back to where the commands ran.
    edit('docs/NOTES.md', '# Notes, reworded again\n');
    const chained = select(CODE, { prior: recorded.rel });
    assert.equal(routeById(chained, 'android-build').reuse.ran_in, E_CODE, 'reuse compares against the evidence where the command actually ran');
    restore();
  });

  await step('row Navigation and Checklists F001 repair (only docs/DATA_MODEL.md changed): 0 run, automatic when tools are recorded on both sides; otherwise reviewed reuse', async () => {
    edit('docs/DATA_MODEL.md', '# Data model, repaired\n');
    const automatic = select(CODE, { prior: E_CODE });
    assert.deepEqual(countActions(routeOf(automatic)), { run: 0, covered: 2, reused: 2 });
    assert.deepEqual(routeById(automatic, 'android-build').reason_codes, ['neutral-delta']);
    assert.equal(routeById(automatic, 'android-build').reuse.basis, 'automatic');
    assert.deepEqual(routeById(automatic, 'android-build').reuse.delta, { neutral: ['docs/DATA_MODEL.md'], affecting: [] });
    // Tools not recorded on this run: rerun, or a reviewed reuse that names the reviewer and rationale (the previous manual compare).
    const unrecorded = selectV2(p, taskPath, decisions(CODE), { prior: E_CODE });
    assert.equal(unrecorded.status, 0, unrecorded.raw);
    assert.deepEqual(routeById(unrecorded, 'android-build').reason_codes, ['tools-unrecorded']);
    assert.deepEqual(countActions(routeOf(unrecorded)), COUNTS);
    const reviewed = selectV2(p, taskPath, decisions(CODE, { reuse_reviews: [review('android-build'), review('android-assemble-debug')] }), { prior: E_CODE });
    assert.equal(reviewed.status, 0, reviewed.raw);
    assert.deepEqual(countActions(routeOf(reviewed)), { run: 0, covered: 2, reused: 2 });
    assert.deepEqual(routeById(reviewed, 'android-build').reason_codes, ['reviewed-reuse']);
    assert.equal(routeById(reviewed, 'android-build').reuse.basis, 'reviewed');
    const recorded = recordEvidence(p, taskPath, reviewed, { name: '003-reviewed.json' });
    assert.deepEqual(checkV2(p, taskPath, recorded.rel).out.route_summary, { run: 0, covered: 2, reused_automatic: 0, reused_reviewed: 2 });
    restore();
  });

  await step('device fixtures: Task Flows F001 (expanded, incomplete), Task Flows F002 (targeted, passed), Planner Shortcuts F002 (targeted with reviewed reuse)', async () => {
    const injected = (from, name, device) => {
      let fingerprint = null;
      const file = 'evidence/' + name;
      copyEvidence(p, taskPath, from, file, evidence => {
        fingerprint = evidence.content.fingerprint;
        evidence.device = structuredClone(device);
        for (const run of evidence.device.runs) run.fingerprint = fingerprint;
      });
      return checkV2(p, taskPath, file);
    };
    // F001: the change touches the paths the project declares shared, so the scope is expanded, not targeted.
    edit('apps/mobile/shared/Core.kt', 'object Core { val changed = true }\n');
    const shared = select(CODE, { prior: E_CODE });
    assert.deepEqual(countActions(routeOf(shared)), COUNTS, 'a shared-source change invalidates both runs');
    const sharedEvidence = recordEvidence(p, taskPath, shared, { name: '004-shared.json' });
    // N1: the template default (device null) with a prior and a change to a shared path is refused at /device, not silently not-applicable.
    const sharedNull = checkV2(p, taskPath, sharedEvidence.rel);
    assert.equal(sharedNull.status, 2, sharedNull.raw);
    assert.ok(sharedNull.out.diagnostics.some(item => item.code === 'device.expansion-required' && item.pointer === '/device'), sharedNull.raw);
    const f001 = taskFlowsF001().device;
    const expanded = injected(sharedEvidence.rel, '005-f001-expanded.json', f001);
    assert.equal(expanded.out.device_status, 'incomplete', expanded.raw);
    assert.equal(expanded.status, 1, 'one case stayed intermittent: not a pass');
    assert.equal(expanded.out.verdict, 'passed', 'the commands passed; the device status carries the incompleteness');
    const targeted = injected(sharedEvidence.rel, '006-f001-targeted.json', { ...f001, scope: 'targeted' });
    assert.equal(targeted.status, 2, targeted.raw);
    assert.ok(diagnosticCodes(targeted).includes('device.expansion-required'), diagnosticCodes(targeted).join());
    restore();

    // F002 (Task Flows): targeted with a reproduction case, the change is outside the shared paths.
    edit('apps/mobile/src/Feature.kt', 'class Feature { val fixed = true }\n');
    const repro = select(CODE, { prior: E_CODE });
    const reproEvidence = recordEvidence(p, taskPath, repro, { name: '008-repro.json' });
    const f002 = injected(reproEvidence.rel, '009-f002.json', taskFlowsF002());
    assert.equal(f002.status, 0, f002.raw);
    assert.equal(f002.out.device_status, 'passed');
    // F002 (Planner Shortcuts): gesture classes rerun, the other classes as reviewed reuse.
    const planner = injected(reproEvidence.rel, '010-planner-f002.json', plannerShortcutsF002());
    assert.equal(planner.status, 0, planner.raw);
    assert.equal(planner.out.device_status, 'passed');
    const unreviewed = plannerShortcutsF002();
    unreviewed.reused_cases[0].reviewer = null;
    const refused = injected(reproEvidence.rel, '011-planner-unreviewed.json', unreviewed);
    assert.equal(refused.status, 2, refused.raw);
    assert.ok(diagnosticCodes(refused).includes('device.reuse-needs-review'));
    // A run recorded against another build than this snapshot's is refused.
    const staleDevice = taskFlowsF002();
    copyEvidence(p, taskPath, reproEvidence.rel, 'evidence/012-stale-build.json', evidence => { evidence.device = staleDevice; });
    assert.ok(diagnosticCodes(checkV2(p, taskPath, 'evidence/012-stale-build.json')).includes('device.run-fingerprint'), 'the fixture run fingerprint is not this snapshot\'s');
    restore();
  });
});

test('AC17 the Dayflow-shaped fixture is self-contained: no path in it points at a Dayflow checkout', () => {
  const text = JSON.stringify(dayflowShaped()) + JSON.stringify(FILES);
  assert.ok(!/Programming[\\/]+Dayflow/i.test(text));
  assert.ok(!/[A-Za-z]:[\\/]/.test(text));
});
