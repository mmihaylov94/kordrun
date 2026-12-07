// CI inventory derivation (plan revision 3 section 3, checklist row 11): the workflow inventory is derived from the files at
// the intended head, never supplied by the bundle. Pure derivation over workflow texts (the three workflow files below are
// copied verbatim from the real repositories), over a real temporary git repository, over injected git failures, the decision
// rules (exit 2 codes) and the `ci-readiness` integration (missing decision or unreadable file is `unverified`).
// Only facts the scanner cannot determine are asserted as `undeterminable`; internal reason codes are not pinned.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { tempDir, isolatedGitEnv } from './config-fixtures.mjs';
import { createProject } from './runtime-fixtures.mjs';
import { LINUX, WINDOWS, writeGhCase, failed } from './ci-fixtures.mjs';
import { ciReadinessIn } from './verification-fixtures.mjs';
import { isolate } from './step5-fixtures.mjs';
import * as inventory from '../tools/workflow/ci-inventory.mjs';

const dollar = text => text.replaceAll('@{{', '$' + '{{');

// Copied verbatim from .github/workflows/workflow-tools.yml of this repository as of d7cb89e; the workflow has since gained a plugin artifact step that this fixture does not mirror (`${{` is written `@{{` and restored here).
const KORDRUN_WORKFLOW = dollar(String.raw`name: Kordrun tooling CI

on:
  workflow_dispatch:
  pull_request:
    branches: [main]
    # Drafts and every new source commit are checked; metadata/readiness changes are not.
    types: [opened, synchronize, reopened]

permissions:
  contents: read

concurrency:
  # Keep each pull request or manually selected branch independent.
  group: kordrun-tooling-@{{ github.event.pull_request.number || github.ref }}
  cancel-in-progress: true

jobs:
  tooling:
    # Check names: "Workflow tooling checks (Linux)" and "Workflow tooling checks (Windows)".
    name: Workflow tooling checks (@{{ matrix.label }})
    runs-on: @{{ matrix.os }}
    timeout-minutes: 15
    strategy:
      fail-fast: false
      matrix:
        include:
          - label: Linux
            os: ubuntu-24.04
          - label: Windows
            os: windows-2025
    defaults:
      run:
        shell: bash
    steps:
      - name: Use the runner temp directory and keep checkout line endings identical to Linux
        if: @{{ matrix.label == 'Windows' }}
        # The runner context is not available in job-level env, so TEMP/TMP are exported here.
        env:
          RUNNER_TEMP_DIR: @{{ runner.temp }}
        run: |
          git config --global core.autocrlf false
          printf 'TEMP=%s\nTMP=%s\n' "$RUNNER_TEMP_DIR" "$RUNNER_TEMP_DIR" >> "$GITHUB_ENV"

      - name: Check out the source branch commit
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: @{{ github.event.pull_request.head.sha || github.sha }}
          persist-credentials: false

      - name: Set up Node 22
        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: '22'
          package-manager-cache: false

      - name: Validate definitions and test tooling and local packaging
        # All service tests use isolated fixtures; no real collector or publication.
        run: npm run check
`);

// Copied verbatim from the Dayflow workflow android-ci.yml (read-only checkout of the Dayflow worktree).
const DAYFLOW_ANDROID = dollar(String.raw`name: Dayflow CI

on:
  pull_request:
    branches: [main]
    # Drafts and every new source commit are checked; metadata/readiness changes are not.
    types: [opened, synchronize, reopened]

permissions:
  contents: read

concurrency:
  group: dayflow-ci-pr-@{{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  android:
    # Keep this name stable so it can be selected as a required status check.
    name: Android checks
    runs-on: ubuntu-24.04
    timeout-minutes: 40
    defaults:
      run:
        shell: bash
        working-directory: apps/mobile
    steps:
      - name: Check out the source branch commit
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: @{{ github.event.pull_request.head.sha }}
          persist-credentials: false

      - name: Set up Java 21
        uses: actions/setup-java@d1374f8ac74474200d16ef8ecee22c7ae7a51880 # v6.3.0
        with:
          distribution: temurin
          java-version: '21'

      - name: Set up the Android SDK
        uses: android-actions/setup-android@be39fa834029ff78f1a44aa3bb0819b8fc2bd8fd # v4.0.4
        with:
          # Matches compileSdk 37.1 and AGP 9.4's Build Tools requirement.
          packages: 'platforms;android-37.1 build-tools;36.0.0'
          log-accepted-android-sdk-licenses: false

      - name: Set up Gradle and validate the wrapper
        uses: gradle/actions/setup-gradle@8da46b539cd8fe6ab27ca75128919a18d757604c # v6.4.1
        with:
          cache-provider: basic
          # Same-repository PR caches stay scoped to the PR; forks only restore.
          cache-read-only: @{{ github.event.pull_request.head.repo.full_name != github.repository }}
          validate-wrappers: true

      - name: Test, lint and build the app
        # build includes shared-code checks, common/Room host tests, lint and APK assembly.
        # --continue collects independent failures but still exits unsuccessfully on failure.
        run: ./gradlew --no-daemon --stacktrace --continue build

      - name: Check committed Room schemas match the build
        run: |
          schema_changes="$(git status --porcelain --untracked-files=all -- composeApp/schemas)"
          if [[ -n "$schema_changes" ]]; then
            printf '%s\n' "$schema_changes"
            echo '::error::Room schemas changed during the build. Review and commit the exported schemas.'
            exit 1
          fi

      - name: Upload test and lint reports
        if: @{{ always() }}
        uses: actions/upload-artifact@cf430e030ddbb5b0abf93d22962f4752f3646cd9 # v7.0.2
        with:
          name: android-reports-pr-@{{ github.event.pull_request.number }}-@{{ github.run_attempt }}
          path: |
            apps/mobile/**/build/reports/
            apps/mobile/**/build/test-results/
          if-no-files-found: warn
          retention-days: 7
`);

// Copied verbatim from the Dayflow workflow workflow-tools.yml.
const DAYFLOW_TOOLING = dollar(String.raw`name: Workflow tooling CI

on:
  pull_request:
    branches: [main]
    # Drafts and every new source commit are checked; metadata/readiness changes are not.
    types: [opened, synchronize, reopened]

permissions:
  contents: read

concurrency:
  # Separate from dayflow-ci-pr-<n> so the two workflows never cancel each other.
  group: dayflow-tooling-pr-@{{ github.event.pull_request.number }}
  cancel-in-progress: true

jobs:
  tooling:
    # Check names: "Workflow tooling checks (Linux)" and "Workflow tooling checks (Windows)".
    name: Workflow tooling checks (@{{ matrix.label }})
    runs-on: @{{ matrix.os }}
    timeout-minutes: 15
    strategy:
      fail-fast: false
      matrix:
        include:
          - label: Linux
            os: ubuntu-24.04
          - label: Windows
            os: windows-2025
    defaults:
      run:
        shell: bash
    steps:
      - name: Use the runner temp directory and keep checkout line endings identical to Linux
        if: @{{ matrix.label == 'Windows' }}
        # The runner context is not available in job-level env, so TEMP/TMP are exported here.
        env:
          RUNNER_TEMP_DIR: @{{ runner.temp }}
        run: |
          git config --global core.autocrlf false
          printf 'TEMP=%s\nTMP=%s\n' "$RUNNER_TEMP_DIR" "$RUNNER_TEMP_DIR" >> "$GITHUB_ENV"

      - name: Check out the source branch commit
        uses: actions/checkout@3d3c42e5aac5ba805825da76410c181273ba90b1 # v7.0.1
        with:
          ref: @{{ github.event.pull_request.head.sha }}
          persist-credentials: false

      - name: Set up Node 22
        uses: actions/setup-node@8fccf151e3ba8038c300f83b40c8fd1e94f9c5ce # v7.2.0
        with:
          node-version: '22'
          package-manager-cache: false

      - name: Run the workflow tooling tests
        # The real scheduled-task lifecycle and real Claude checks are opt-in and never run here.
        run: node --test tools/workflow/workflow.test.mjs tools/workflow/agent-audit.test.mjs tools/workflow/collector.test.mjs

      - name: Validate workflow definitions and required files
        run: node tools/workflow/validate.mjs
`);

const ANDROID_FILE = '.github/workflows/android-ci.yml', TOOLING_FILE = '.github/workflows/workflow-tools.yml';
const facts = (text, defaultBranch = 'main') => inventory.workflowFacts(text, { defaultBranch });
const job = (result, key) => result.jobs.find(item => item.key === key);
/** A small workflow around `body` (the text under `jobs:`) and `on`. */
const workflow = ({ on = 'on:\n  pull_request:\n', body, name = 'name: Fixture CI\n' }) => dollar(`${name}\n${on}\njobs:\n${body}`);
const simpleJob = '  build:\n    runs-on: ubuntu-24.04\n    steps:\n      - run: echo hi\n';

// ---------------------------------------------------------------------------------------------------------------
// Derivation from the real workflow texts

test('CI-01 the Kordrun workflow is derived: literal name, pull_request to main, one matrix job with two check names', () => {
  const result = facts(KORDRUN_WORKFLOW);
  assert.deepEqual(result.name, { status: 'literal', value: 'Kordrun tooling CI' });
  assert.equal(result.triggers.status, 'derived');
  assert.deepEqual([...result.triggers.events].sort(), ['pull_request', 'workflow_dispatch']);
  assert.deepEqual(result.triggers.pull_request.branches, ['main']);
  assert.deepEqual(result.triggers.pull_request.types, ['opened', 'synchronize', 'reopened']);
  assert.equal(result.triggers.pull_request.paths_filtered, false);
  assert.equal(result.applicability.status, 'derived');
  assert.equal(result.applicability.applicable, true);
  assert.equal(result.jobs.length, 1);
  assert.equal(job(result, 'tooling').status, 'derived');
  assert.deepEqual(job(result, 'tooling').check_names, ['Workflow tooling checks (Linux)', 'Workflow tooling checks (Windows)']);
});

test('CI-02 the Dayflow workflows are derived: "Android checks", and the Linux and Windows tooling checks from the literal include list', () => {
  const android = facts(DAYFLOW_ANDROID);
  assert.deepEqual(android.name, { status: 'literal', value: 'Dayflow CI' });
  assert.equal(android.applicability.applicable, true);
  assert.deepEqual(android.jobs.map(item => [item.key, item.status, item.check_names]), [['android', 'derived', ['Android checks']]]);
  const tooling = facts(DAYFLOW_TOOLING);
  assert.deepEqual(tooling.name, { status: 'literal', value: 'Workflow tooling CI' });
  assert.equal(tooling.applicability.applicable, true);
  assert.deepEqual(tooling.jobs.map(item => [item.key, item.status, item.check_names]), [['tooling', 'derived', ['Workflow tooling checks (Linux)', 'Workflow tooling checks (Windows)']]]);
  assert.equal(facts(DAYFLOW_TOOLING, 'trunk').applicability.status, 'undeterminable', 'a branch filter naming main is not derived for another default branch');
  assert.equal(facts(DAYFLOW_TOOLING, null).applicability.status, 'undeterminable', 'an unknown default branch cannot decide a branch filter');
});

// ---------------------------------------------------------------------------------------------------------------
// Applicability

test('CI-03 applicability is derived only for the documented shapes', () => {
  const applicability = (on, defaultBranch) => facts(workflow({ on, body: simpleJob }), defaultBranch).applicability;
  const derivedTrue = [
    'on:\n  pull_request:\n', 'on: pull_request\n', 'on: [pull_request, workflow_dispatch]\n',
    'on:\n  pull_request:\n    branches: [main]\n', 'on:\n  pull_request:\n    types: [opened, synchronize]\n',
    'on:\n  pull_request:\n    branches:\n      - main\n    types: [synchronize]\n'
  ];
  for (const on of derivedTrue) {
    const result = applicability(on, 'main');
    assert.deepEqual([result.status, result.applicable], ['derived', true], on);
  }
  for (const on of ['on:\n  workflow_dispatch:\n', 'on: workflow_dispatch\n', 'on:\n  schedule:\n    - cron: "0 3 * * *"\n', 'on:\n  release:\n    types: [published]\n']) {
    const result = applicability(on, 'main');
    assert.deepEqual([result.status, result.applicable], ['derived', false], 'no pull request or push event: not applicable: ' + on);
  }
  const undeterminable = [
    ['a branch filter without the default branch', 'on:\n  pull_request:\n    branches: [develop]\n'],
    ['a branch glob', 'on:\n  pull_request:\n    branches: ["release/**"]\n'],
    ['branches-ignore', 'on:\n  pull_request:\n    branches-ignore: [develop]\n'],
    ['a paths filter', 'on:\n  pull_request:\n    paths: ["src/**"]\n'],
    ['a paths-ignore filter', 'on:\n  pull_request:\n    paths-ignore: ["docs/**"]\n'],
    ['types without synchronize', 'on:\n  pull_request:\n    types: [opened, reopened]\n'],
    ['push without a literal branch filter', 'on:\n  push:\n'],
    ['push with a branch glob', 'on:\n  push:\n    branches: ["**"]\n'],
    ['an expression in the trigger list', 'on: ${{ inputs.events }}\n']
  ];
  for (const [label, on] of undeterminable) {
    const result = applicability(on, 'main');
    assert.deepEqual([result.status, result.applicable], ['undeterminable', null], label);
  }
});

test('CI-04 anything outside the scanner subset is undeterminable, never guessed: tabs, anchors, several documents, expressions', () => {
  const cases = [
    ['a tab indentation', 'name: X\non:\n\tpull_request:\njobs:\n  build:\n    runs-on: a\n'],
    ['an anchor', 'name: X\non:\n  pull_request:\njobs:\n  build: &b\n    runs-on: a\n  other: *b\n'],
    ['two documents', 'name: X\non:\n  pull_request:\njobs:\n  build:\n    runs-on: a\n---\nname: Y\n'],
    ['a flow map for the event', 'name: X\non: { pull_request: { branches: [main] } }\njobs:\n  build:\n    runs-on: a\n']
  ];
  for (const [label, text] of cases) {
    const result = facts(text);
    const everything = [result.applicability.status, ...result.jobs.map(item => item.status)];
    assert.ok(everything.includes('undeterminable'), `${label}: ${JSON.stringify(result)}`);
    assert.ok(!(result.applicability.status === 'derived' && result.applicability.applicable === true && result.jobs.every(item => item.status === 'derived')), label + ' must not be fully derived');
  }
  assert.equal(facts('name: ${{ vars.NAME }}\non: pull_request\njobs:\n  build:\n    runs-on: a\n').name.status, 'undeterminable');
  assert.deepEqual(facts('on: pull_request\njobs:\n  build:\n    runs-on: a\n').name, { status: 'absent', value: null });
});

// ---------------------------------------------------------------------------------------------------------------
// Job check names and literal matrix expansion

test('CI-05 job check names: literal name, job key when there is no name, and underivable jobs (if, uses, expression names)', () => {
  const result = facts(workflow({ body: [
    '  keyed:\n    runs-on: a\n',
    '  named:\n    name: A literal name\n    runs-on: a\n',
    '  conditional:\n    name: Conditional\n    if: github.event_name == \'pull_request\'\n    runs-on: a\n',
    '  reusable:\n    uses: ./.github/workflows/other.yml\n',
    '  dynamic:\n    name: ' + dollar('@{{ github.ref_name }}') + '\n    runs-on: a\n'
  ].join('') }));
  assert.deepEqual([job(result, 'keyed').status, job(result, 'keyed').check_names], ['derived', ['keyed']]);
  assert.deepEqual([job(result, 'named').status, job(result, 'named').check_names], ['derived', ['A literal name']]);
  for (const key of ['conditional', 'reusable', 'dynamic']) {
    assert.equal(job(result, key).status, 'undeterminable', key);
    assert.deepEqual(job(result, key).check_names, [], key);
  }
});

test('CI-06 literal matrix expansion: cartesian product, include-only maps, and every unsupported form is undeterminable', () => {
  const matrixJob = (strategy, name = 'Check (@{{ matrix.os }} / @{{ matrix.node }})') => workflow({ body: dollar(`  m:\n    name: ${name}\n    runs-on: a\n    strategy:\n${strategy}`) });
  const names = (strategy, name) => job(facts(matrixJob(strategy, name)), 'm');

  const product = names('      matrix:\n        os: [linux, windows]\n        node: [18, 20]\n');
  assert.equal(product.status, 'derived');
  assert.deepEqual([...product.check_names].sort(), ['Check (linux / 18)', 'Check (linux / 20)', 'Check (windows / 18)', 'Check (windows / 20)']);
  const blockLists = names('      matrix:\n        os:\n          - linux\n          - windows\n        node: ["18"]\n');
  assert.deepEqual([...blockLists.check_names].sort(), ['Check (linux / 18)', 'Check (windows / 18)']);
  const include = names('      matrix:\n        include:\n          - os: linux\n            node: 18\n          - os: windows\n            node: 20\n');
  assert.equal(include.status, 'derived');
  assert.deepEqual([...include.check_names].sort(), ['Check (linux / 18)', 'Check (windows / 20)'], 'include-only combinations are not multiplied');
  const spaced = job(facts(matrixJob('      matrix:\n        os: [linux]\n        node: [18]\n', dollar('Spaced (@{{matrix.os}}) @{{   matrix.node   }}'))), 'm');
  assert.deepEqual(spaced.check_names, ['Spaced (linux) 18'], 'whitespace inside the substitution is allowed');

  const underivable = [
    ['an exclude list', '      matrix:\n        os: [linux, windows]\n        node: [18]\n        exclude:\n          - os: windows\n            node: 18\n'],
    ['include combined with keys', '      matrix:\n        os: [linux]\n        node: [18]\n        include:\n          - os: windows\n            node: 20\n'],
    ['fromJSON', '      matrix:\n        os: ' + dollar('@{{ fromJSON(needs.plan.outputs.os) }}') + '\n        node: [18]\n'],
    ['an expression value', '      matrix:\n        os: [' + dollar('"@{{ vars.OS }}"') + ']\n        node: [18]\n'],
    ['a non-list key', '      matrix:\n        os: linux\n        node: [18]\n'],
    ['an expression for the whole matrix', '      matrix: ' + dollar('@{{ fromJSON(inputs.matrix) }}') + '\n']
  ];
  for (const [label, strategy] of underivable) {
    const result = names(strategy);
    assert.equal(result.status, 'undeterminable', label);
    assert.deepEqual(result.check_names, [], label);
  }
  assert.equal(names('      matrix:\n        os: [linux]\n', dollar('Check (@{{ matrix.missing }})')).status, 'undeterminable', 'a name substitution for a key missing from a combination');
  assert.equal(names('      matrix:\n        os: [linux]\n', dollar('Check @{{ github.ref }}')).status, 'undeterminable', 'only matrix substitutions are allowed in the name template');
  const unnamed = job(facts(workflow({ body: '  m:\n    runs-on: a\n    strategy:\n      matrix:\n        os: [linux, windows]\n' })), 'm');
  assert.equal(unnamed.status, 'undeterminable', 'a matrix job without a name is undeterminable');
});

// ---------------------------------------------------------------------------------------------------------------
// Derivation from a real temporary repository (deriveInventory)

function repositoryWith(t, files, branch = 'main') {
  const dir = tempDir(t, 'kordrun-inventory-');
  const env = isolatedGitEnv(dir);
  const root = join(dir, 'repo');
  mkdirSync(root);
  const git = (...args) => execFileSync('git', args, { cwd: root, env, encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'] });
  git('init', '-q', '--initial-branch=' + branch);
  for (const [rel, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, rel)), { recursive: true });
    writeFileSync(join(root, rel), content);
  }
  git('add', '-A');
  git('commit', '-q', '-m', 'Fixture');
  return { root, git, head: git('rev-parse', 'HEAD').toString().trim() };
}

test('CI-07 deriveInventory lists the top-level workflow files at the head, sorted, with blob ids and facts', t => {
  const { git, head } = repositoryWith(t, {
    [ANDROID_FILE]: DAYFLOW_ANDROID, [TOOLING_FILE]: DAYFLOW_TOOLING,
    '.github/workflows/nested/ignored.yml': DAYFLOW_TOOLING, '.github/workflows/notes.md': 'not a workflow\n', '.github/workflows/extra.yaml': KORDRUN_WORKFLOW,
    'docs/workflow.yml': DAYFLOW_TOOLING
  });
  const result = inventory.deriveInventory(git, head, { defaultBranch: 'main' });
  assert.equal(result.kind, 'kordrun-ci-inventory');
  assert.equal(result.head, head);
  assert.deepEqual(result.workflows.map(item => item.file), ['.github/workflows/android-ci.yml', '.github/workflows/extra.yaml', '.github/workflows/workflow-tools.yml']);
  for (const item of result.workflows) assert.match(item.blob_sha, /^[0-9a-f]{40,64}$/);
  const byFile = Object.fromEntries(result.workflows.map(item => [item.file, item]));
  assert.deepEqual(byFile[ANDROID_FILE].jobs[0].check_names, ['Android checks']);
  assert.deepEqual(byFile[TOOLING_FILE].jobs[0].check_names, [LINUX, WINDOWS]);
  assert.equal(byFile['.github/workflows/extra.yaml'].name.value, 'Kordrun tooling CI');
  assert.equal(byFile[ANDROID_FILE].blob_sha, git('rev-parse', head + ':' + ANDROID_FILE).toString().trim());
  assert.deepEqual(inventory.deriveInventory(git, head, { defaultBranch: 'main' }), result, 'deterministic');
  const none = repositoryWith(t, { 'README.md': 'x\n' });
  assert.deepEqual(inventory.deriveInventory(none.git, none.head, { defaultBranch: 'main' }).workflows, []);
});

test('CI-08 an unreadable workflow entry (a link, an unreadable blob) is reported, not skipped or guessed', () => {
  const sha = 'a'.repeat(40);
  const fakeGit = (listing, blob) => (...args) => {
    if (args[0] === 'ls-tree') return listing;
    if (args[0] === 'cat-file' || args[0] === 'show') { if (blob instanceof Error) throw blob; return blob; }
    throw new Error('unexpected git call ' + args.join(' '));
  };
  const linked = inventory.deriveInventory(fakeGit(`120000 blob ${sha}\t.github/workflows/link.yml\0`, 'x'), 'h'.repeat(40), { defaultBranch: 'main' });
  assert.equal(linked.workflows.length, 1);
  assert.equal(linked.workflows[0].applicability.status, 'undeterminable');
  const broken = inventory.deriveInventory(fakeGit(`100644 blob ${sha}\t.github/workflows/broken.yml\0`, new Error('missing object')), 'h'.repeat(40), { defaultBranch: 'main' });
  assert.equal(broken.workflows[0].applicability.status, 'undeterminable');
  for (const entry of [linked, broken]) {
    const applied = inventory.applyDecisions(entry, []);
    assert.ok(applied.unresolved.some(item => item.code === 'inventory-unreadable'), JSON.stringify(applied.unresolved));
  }
  const invalidUtf8 = inventory.deriveInventory(fakeGit(`100644 blob ${sha}\t.github/workflows/bytes.yml\0`, Buffer.from([0xff, 0xfe, 0xfd])), 'h'.repeat(40), { defaultBranch: 'main' });
  assert.ok(inventory.applyDecisions(invalidUtf8, []).unresolved.some(item => item.code === 'inventory-unreadable'));
  assert.throws(() => inventory.deriveInventory(() => { throw new Error('bad head'); }, 'h'.repeat(40)), /bad head/, 'a tree that cannot be listed is an error for the caller');
});

// ---------------------------------------------------------------------------------------------------------------
// Decisions

const PUSH_ONLY = 'name: Push CI\non:\n  push:\njobs:\n  build:\n    runs-on: a\n';
const DYNAMIC_JOB = dollar('name: Dynamic CI\non: pull_request\njobs:\n  gate:\n    name: Gate @{{ github.ref_name }}\n    runs-on: a\n');

test('CI-09 decision shapes are validated before use', () => {
  assert.deepEqual(inventory.validateDecisionShapes(undefined), []);
  assert.deepEqual(inventory.validateDecisionShapes([
    { file: ANDROID_FILE, fact: 'applicability', applicable: false, reason: 'manual only' },
    { file: ANDROID_FILE, fact: 'job:gate', expected_checks: ['Gate'], reason: 'checked by hand' }
  ]), []);
  const invalid = [
    'not an array', [null], [[]], [{ file: 'README.md', fact: 'applicability', applicable: true, reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'name', applicable: true, reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'applicability', reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'applicability', applicable: 'yes', reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'applicability', applicable: true }],
    [{ file: ANDROID_FILE, fact: 'applicability', applicable: true, reason: '   ' }],
    [{ file: ANDROID_FILE, fact: 'job:gate', reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'job:gate', expected_checks: 'Gate', reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'job:gate', expected_checks: [''], reason: 'x' }],
    [{ file: ANDROID_FILE, fact: 'applicability', applicable: true, reason: 'x', extra: 1 }]
  ];
  for (const decisions of invalid) {
    const result = inventory.validateDecisionShapes(decisions);
    assert.ok(result.length > 0, JSON.stringify(decisions));
    assert.ok(result.every(item => item.code === 'bundle-decisions' && typeof item.pointer === 'string'), JSON.stringify(result));
  }
});

test('CI-10 applyDecisions: decisions fill undeterminable facts only, are echoed, and the exit 2 codes cover derived facts, unknown files and duplicates', t => {
  const { git, head } = repositoryWith(t, { '.github/workflows/push.yml': PUSH_ONLY, '.github/workflows/dynamic.yml': DYNAMIC_JOB, [TOOLING_FILE]: DAYFLOW_TOOLING });
  const derived = inventory.deriveInventory(git, head, { defaultBranch: 'main' });
  const byFile = Object.fromEntries(derived.workflows.map(item => [item.file, item]));
  assert.equal(byFile['.github/workflows/push.yml'].applicability.status, 'undeterminable');
  assert.equal(byFile['.github/workflows/dynamic.yml'].applicability.applicable, true);
  assert.equal(job(byFile['.github/workflows/dynamic.yml'], 'gate').status, 'undeterminable');

  const none = inventory.applyDecisions(derived, []);
  assert.deepEqual(none.diagnostics, []);
  assert.deepEqual(none.unresolved.map(item => [item.file, item.fact, item.code]).sort(), [
    ['.github/workflows/dynamic.yml', 'job:gate', 'inventory-undeterminable'], ['.github/workflows/push.yml', 'applicability', 'inventory-undeterminable']
  ]);
  const tooling = none.workflows.find(item => item.file === TOOLING_FILE);
  assert.deepEqual([tooling.name, tooling.applicable, tooling.expected_checks], ['Workflow tooling CI', true, [LINUX, WINDOWS]]);
  assert.equal(none.workflows.find(item => item.file === '.github/workflows/push.yml').applicable, null);

  const decisions = [
    { file: '.github/workflows/push.yml', fact: 'applicability', applicable: false, reason: 'runs only after merge' },
    { file: '.github/workflows/dynamic.yml', fact: 'job:gate', expected_checks: ['Gate main'], reason: 'the ref name is main on pull requests' }
  ];
  const resolved = inventory.applyDecisions(derived, decisions);
  assert.deepEqual(resolved.diagnostics, []);
  assert.deepEqual(resolved.unresolved, []);
  assert.deepEqual(resolved.decisions, decisions, 'every decision is echoed');
  const push = resolved.workflows.find(item => item.file === '.github/workflows/push.yml');
  assert.equal(push.applicable, false);
  assert.match(push.note, /runs only after merge/);
  assert.deepEqual(resolved.workflows.find(item => item.file === '.github/workflows/dynamic.yml').expected_checks, ['Gate main']);

  const codes = list => inventory.applyDecisions(derived, list).diagnostics.map(item => item.code);
  assert.deepEqual(codes([{ file: TOOLING_FILE, fact: 'applicability', applicable: false, reason: 'override the file' }]), ['decision-for-derived-fact']);
  assert.deepEqual(codes([{ file: TOOLING_FILE, fact: 'job:tooling', expected_checks: ['Other'], reason: 'override the file' }]), ['decision-for-derived-fact']);
  assert.deepEqual(codes([{ file: '.github/workflows/gone.yml', fact: 'applicability', applicable: true, reason: 'not there' }]), ['decision-unknown-file']);
  assert.deepEqual(codes([decisions[0], { ...decisions[0], reason: 'again' }]), ['decision-duplicate']);
});

// ---------------------------------------------------------------------------------------------------------------
// ci-readiness integration (offline gh observations; the inventory comes from the committed files)

function bootstrapWith(t, files) {
  const p = createProject(t, { config: null, remoteName: 'origin', defaultBranch: 'main' });
  isolate(p);
  for (const [rel, content] of Object.entries(files)) p.write(rel, content);
  p.commitAll('Add workflows');
  p.git('push', '-q', 'origin', 'main');
  const started = p.start('inventory');
  return { p, taskPath: started.taskPath, head: p.git('rev-parse', 'HEAD') };
}
/** Run ci-readiness over the standard successful observations, with the inventory replaced by `decisions` (or `mutate`). */
async function readiness(env, id, { decisions, mutate, spec = {} } = {}) {
  const written = writeGhCase(env.p, env.taskPath, id, { head: env.head, ...spec, bundle: bundle => {
    delete bundle.workflow_inventory;
    if (decisions !== undefined) bundle.decisions = decisions;
    mutate?.(bundle);
  } });
  return ciReadinessIn(env.p, env.taskPath, written.arg);
}
const codesIn = out => (out.diagnostics ?? out.reasons ?? []).map(item => item.code);

test('CI-11 a Kordrun-shaped workflow needs no inventory in the bundle: the derived expected checks match the observed runs', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW });
  const result = await readiness(env, 'derived');
  assert.equal(result.status, 0, result.raw);
  assert.equal(result.out.decision, 'ready');
  assert.deepEqual(result.out.inventory.workflows.map(item => [item.file, item.name, item.applicable, item.expected_checks]), [['.github/workflows/tooling.yml', 'Kordrun tooling CI', true, [LINUX, WINDOWS]]]);
  assert.deepEqual(result.out.inventory.unresolved, []);
  assert.deepEqual(result.out.inventory.decisions, []);
});

test('CI-12 a bundle that still carries inventory (or workflow_inventory) is exit 2 bundle-inventory-replaced', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW });
  const withInventory = await readiness(env, 'old-key', { mutate: bundle => { bundle.inventory = { workflows: [] }; } });
  assert.equal(withInventory.status, 2, withInventory.raw);
  assert.ok(codesIn(withInventory.out).includes('bundle-inventory-replaced'), withInventory.raw);
  const withOld = await readiness(env, 'old-workflow-inventory', { mutate: bundle => { bundle.workflow_inventory = { workflows: [] }; } });
  assert.equal(withOld.status, 2, withOld.raw);
  assert.ok(codesIn(withOld.out).includes('bundle-inventory-replaced'), withOld.raw);
});

test('CI-13 decision validation is exit 2: derived fact, unknown file, duplicate, shape', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW, '.github/workflows/push.yml': PUSH_ONLY });
  const ok = { file: '.github/workflows/push.yml', fact: 'applicability', applicable: false, reason: 'runs only after merge' };
  const cases = [
    ['decision-for-derived-fact', [{ file: '.github/workflows/tooling.yml', fact: 'applicability', applicable: false, reason: 'skip it' }, ok]],
    ['decision-unknown-file', [ok, { file: '.github/workflows/missing.yml', fact: 'applicability', applicable: true, reason: 'not there' }]],
    ['decision-duplicate', [ok, { ...ok, reason: 'again' }]],
    ['bundle-decisions', [{ file: '.github/workflows/push.yml', fact: 'applicability', reason: 'no applicable value' }]]
  ];
  for (const [code, decisions] of cases) {
    const result = await readiness(env, 'dec-' + code, { decisions });
    assert.equal(result.status, 2, `${code}: ${result.raw}`);
    assert.equal(result.out.kind, 'kordrun-diagnostics');
    assert.ok(codesIn(result.out).includes(code), `${code}: ${result.raw}`);
  }
});

test('CI-14 a missing decision for an undeterminable fact makes the result unverified; a recorded decision is echoed and resolves it', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW, '.github/workflows/push.yml': PUSH_ONLY });
  const missing = await readiness(env, 'undecided', { decisions: [] });
  assert.equal(missing.status, 1, missing.raw);
  assert.equal(missing.out.decision, 'unverified');
  assert.ok(missing.out.reasons.some(item => item.code === 'inventory-undeterminable'), missing.raw);
  assert.ok(missing.out.inventory.unresolved.some(item => item.file === '.github/workflows/push.yml' && item.code === 'inventory-undeterminable'));

  const decision = { file: '.github/workflows/push.yml', fact: 'applicability', applicable: false, reason: 'runs only after merge' };
  const resolved = await readiness(env, 'decided', { decisions: [decision] });
  assert.equal(resolved.status, 0, resolved.raw);
  assert.equal(resolved.out.decision, 'ready');
  assert.deepEqual(resolved.out.inventory.decisions, [decision], 'the decision is echoed in the output');
  assert.deepEqual(resolved.out.inventory.unresolved, []);

  const applicable = await readiness(env, 'decided-applicable', { decisions: [{ ...decision, applicable: true }], spec: { runs: [] } });
  assert.notEqual(applicable.out.decision, 'ready', 'an applicable workflow with no run on the head is not ready');
});

test('CI-15 an undeterminable job (an expression name) is unverified until a job decision names the exact checks', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW, '.github/workflows/dynamic.yml': DYNAMIC_JOB });
  const missing = await readiness(env, 'job-undecided', { decisions: [] });
  assert.equal(missing.out.decision, 'unverified', missing.raw);
  assert.ok(missing.out.inventory.unresolved.some(item => item.fact === 'job:gate'), missing.raw);
  const decided = await readiness(env, 'job-decided', { decisions: [{ file: '.github/workflows/dynamic.yml', fact: 'job:gate', expected_checks: ['Gate main'], reason: 'the ref name is main' }] });
  assert.deepEqual(decided.out.inventory.unresolved, []);
  assert.ok(decided.out.inventory.workflows.find(item => item.file === '.github/workflows/dynamic.yml').expected_checks.includes('Gate main'));
  assert.notEqual(decided.out.decision, 'ready', 'the decided check "Gate main" has no observed run');
});

test('CI-16 workflow evidence that cannot be read is unverified, not "no CI"', async t => {
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW });
  const result = await readiness(env, 'unreadable-rules', { decisions: [], spec: { rulesets: failed('gh: Not Found (HTTP 404)\n'), protection: failed('gh: Not Found (HTTP 404)\n') } });
  assert.notEqual(result.out.decision, 'ready', result.raw);
  assert.equal(result.out.inventory.workflows.length, 1, 'the inventory is still derived from the head');
});

// ---------------------------------------------------------------------------------------------------------------
// Repair round 1: S1 (push applies through its branch filter), M5 (YAML-typed names), M6 (name decisions),
// M7 (quotes inside plain scalars), M8 (raw, strictly decoded blob bytes)

const pushFacts = (branches, headBranch, extra = '') => inventory.workflowFacts(
  workflow({ on: `on:\n  push:\n    branches: ${branches}\n${extra}`, body: simpleJob }), { defaultBranch: 'main', headBranch }).applicability;

test('CI-17 / S1 push applies to the head only through its literal branch list and the known head branch', () => {
  assert.deepEqual([pushFacts('[feat/x, main]', 'feat/x').status, pushFacts('[feat/x, main]', 'feat/x').applicable], ['derived', true], 'the head branch is listed');
  assert.deepEqual([pushFacts('[main, release]', 'feat/x').status, pushFacts('[main, release]', 'feat/x').applicable], ['derived', false], 'the head branch is not listed');
  for (const [label, result] of [
    ['unknown head branch', pushFacts('[feat/x]', null)],
    ['empty head branch', pushFacts('[feat/x]', '')],
    ['a * glob', pushFacts('["feat/*"]', 'feat/x')],
    ['a ? glob', pushFacts('["feat/?"]', 'feat/x')],
    ['a [] class', pushFacts('["feat/[xy]"]', 'feat/x')],
    ['a ! negation', pushFacts('["feat/x", "!main"]', 'feat/x')],
    ['a leading ! only', pushFacts('["!main"]', 'feat/x')],
    ['branches-ignore', inventory.workflowFacts(workflow({ on: 'on:\n  push:\n    branches-ignore: [main]\n', body: simpleJob }), { defaultBranch: 'main', headBranch: 'feat/x' }).applicability],
    ['branches with branches-ignore', pushFacts('[feat/x]', 'feat/x', '    branches-ignore: [main]\n')]
  ]) assert.deepEqual([result.status, result.applicable], ['undeterminable', null], label);
});

test('CI-18 / S1 ci-readiness passes the task branch: a push workflow listing it adds expected checks, one listing only main does not', async t => {
  const branch = 'feat/' + new Date().toISOString().slice(0, 10) + '-inventory';
  const env = bootstrapWith(t, {
    '.github/workflows/tooling.yml': KORDRUN_WORKFLOW,
    '.github/workflows/head-push.yml': `name: Head push\non:\n  push:\n    branches: [${branch}]\njobs:\n  check:\n    name: Head push check\n    runs-on: a\n`,
    '.github/workflows/main-push.yml': 'name: Main push\non:\n  push:\n    branches: [main]\njobs:\n  check:\n    name: Main push check\n    runs-on: a\n'
  });
  const result = await readiness(env, 'push-branches', { decisions: [] });
  assert.equal(result.status, 1, result.raw);
  assert.equal(result.out.inventory.derived.head_branch, branch);
  const byFile = Object.fromEntries(result.out.inventory.workflows.map(item => [item.file, item]));
  assert.deepEqual([byFile['.github/workflows/head-push.yml'].applicable, byFile['.github/workflows/head-push.yml'].expected_checks], [true, ['Head push check']]);
  assert.deepEqual([byFile['.github/workflows/main-push.yml'].applicable, byFile['.github/workflows/main-push.yml'].note], [false, 'derived: push-branches-exclude-head']);
  assert.deepEqual(result.out.inventory.unresolved, []);
  assert.ok(result.out.checks.some(item => item.name === 'Head push check' && item.sources.includes('expected') && !item.satisfied), JSON.stringify(result.out.checks));
});

test('CI-19 / M5 workflow and job names that YAML would type as non-strings are undeterminable; quoted forms stay literal', () => {
  for (const value of ['1.10', '1e3', '10', '-1', '+2.5', '0x1F', '0o17', '.inf', '-.Inf', '.nan', 'true', 'False', 'yes', 'off', 'null', '~', '1:30', '2026-12-06']) {
    const result = facts(workflow({ name: `name: ${value}\n`, body: `  build:\n    name: ${value}\n    runs-on: a\n` }));
    assert.equal(result.name.status, 'undeterminable', 'workflow name ' + value);
    assert.equal(job(result, 'build').status, 'undeterminable', 'job name ' + value);
  }
  for (const [text, expected] of [['"1.10"', '1.10'], ["'true'", 'true'], ['Build 1.10', 'Build 1.10'], ['v1.10', 'v1.10'], ['CI', 'CI']]) {
    const result = facts(workflow({ name: `name: ${text}\n`, body: `  build:\n    name: ${text}\n    runs-on: a\n` }));
    assert.deepEqual([result.name.status, result.name.value], ['literal', expected], text);
    assert.deepEqual(job(result, 'build').check_names, [expected], text);
  }
});

test('CI-20 / M6 a name decision resolves only an undeterminable name and is echoed with the decision note prefix', () => {
  const file = '.github/workflows/dynamic-name.yml';
  const derivedInventory = text => ({ workflows: [{ file, blob_sha: 'a'.repeat(40), ...facts(text) }] });
  const dynamic = derivedInventory(workflow({ name: 'name: @{{ inputs.title }}\n', body: simpleJob }));
  assert.equal(dynamic.workflows[0].name.status, 'undeterminable');
  const open = inventory.applyDecisions(dynamic, []);
  assert.deepEqual(open.unresolved.map(item => item.fact), ['name']);
  assert.equal(open.workflows[0].name, null);
  const decision = { file, fact: 'name', name: 'Dynamic CI', reason: 'the title input is always Dynamic CI' };
  assert.deepEqual(inventory.validateDecisionShapes([decision]), []);
  const decided = inventory.applyDecisions(dynamic, [decision]);
  assert.deepEqual(decided.diagnostics, []);
  assert.deepEqual(decided.unresolved, []);
  assert.equal(decided.workflows[0].name, 'Dynamic CI');
  assert.equal(decided.workflows[0].note, 'decision: the title input is always Dynamic CI');
  assert.deepEqual(decided.decisions, [decision]);
  // A derived name (literal or absent) refuses a name decision like any other derived fact.
  for (const text of [workflow({ body: simpleJob }), workflow({ name: '', body: simpleJob })]) {
    assert.deepEqual(inventory.applyDecisions(derivedInventory(text), [decision]).diagnostics.map(item => item.code), ['decision-for-derived-fact']);
  }
  for (const bad of [{ file, fact: 'name', reason: 'no name' }, { file, fact: 'name', name: '  ', reason: 'blank' }, { ...decision, applicable: true }, { file, fact: 'name', name: 'X' }]) {
    assert.ok(inventory.validateDecisionShapes([bad]).every(item => item.code === 'bundle-decisions') && inventory.validateDecisionShapes([bad]).length > 0, JSON.stringify(bad));
  }
  // A workflow the scanner cannot parse (an anchor) can now be fully decided: applicability, name and its fallback job keys.
  const unsupported = derivedInventory(workflow({ on: 'on:\n  pull_request:\n', body: '  build: &job\n    runs-on: a\n' }));
  assert.equal(unsupported.workflows[0].scan.status, 'unsupported');
  const resolved = inventory.applyDecisions(unsupported, [
    { file, fact: 'applicability', applicable: true, reason: 'runs on every pull request' },
    { file, fact: 'name', name: 'Fixture CI', reason: 'the literal name on line 1' },
    { file, fact: 'job:build', expected_checks: ['build'], reason: 'the job key is the check name' }
  ]);
  assert.deepEqual(resolved.diagnostics, []);
  assert.deepEqual(resolved.unresolved, []);
  assert.deepEqual([resolved.workflows[0].name, resolved.workflows[0].expected_checks], ['Fixture CI', ['build']]);
  assert.equal(resolved.workflows[0].note, 'decision: runs on every pull request; decision: the literal name on line 1');
});

test('CI-23 / R2-5 for a workflow the scanner cannot parse a job decision may name any job key (reason required); a parseable file still refuses unknown keys', () => {
  const file = '.github/workflows/anchored.yml';
  const derivedInventory = text => ({ workflows: [{ file, blob_sha: 'a'.repeat(40), ...facts(text) }] });
  const base = [
    { file, fact: 'applicability', applicable: true, reason: 'runs on every pull request' },
    { file, fact: 'name', name: 'Fixture CI', reason: 'the literal name on line 1' }
  ];
  // An anchor makes the file unparseable; the fallback key list reads plain, quoted and `key :` job keys at the job indent
  // (a quoted first key no longer makes a step key such as runs-on look like a job).
  const unsupported = derivedInventory(workflow({ body: '  "build": &job\n    runs-on: a\n  \'deploy\':\n    runs-on: a\n  lint :\n    runs-on: a\n' }));
  assert.equal(unsupported.workflows[0].scan.status, 'unsupported');
  assert.deepEqual(unsupported.workflows[0].jobs.map(item => item.key), ['build', 'deploy', 'lint']);
  const jobs = [
    { file, fact: 'job:build', expected_checks: ['build'], reason: 'the job key is the check name' },
    { file, fact: 'job:deploy', expected_checks: ['deploy'], reason: 'quoted job key deploy, no name' },
    { file, fact: 'job:lint', expected_checks: ['lint'], reason: 'job key lint, no name' }
  ];
  assert.deepEqual(inventory.validateDecisionShapes(jobs), []);
  const decided = inventory.applyDecisions(unsupported, [...base, ...jobs]);
  assert.deepEqual(decided.diagnostics, []);
  assert.deepEqual(decided.unresolved, []);
  assert.deepEqual([...decided.workflows[0].expected_checks].sort(), ['build', 'deploy', 'lint']);
  // Nothing is invented: listed keys without a decision stay unresolved.
  const partial = inventory.applyDecisions(unsupported, [...base, jobs[1]]);
  assert.deepEqual(partial.diagnostics, []);
  assert.deepEqual(partial.unresolved.map(item => item.fact), ['job:build', 'job:lint']);
  // A reason is still required.
  const { reason, ...unreasoned } = jobs[1];
  assert.ok(reason && inventory.validateDecisionShapes([unreasoned]).some(item => item.code === 'bundle-decisions'));
  // Keys the fallback cannot list at all (a flow mapping): a job decision may name any key of the unparseable file, and a
  // key it lists that the fallback missed is added beside the listed ones.
  const flow = derivedInventory(workflow({ name: 'name: &title Fixture CI\n', body: '  { deploy: { runs-on: a }, lint: { runs-on: a } }\n' }).replace('jobs:\n', 'jobs:'));
  assert.equal(flow.workflows[0].scan.status, 'unsupported');
  assert.deepEqual(flow.workflows[0].jobs, []);
  assert.ok(inventory.applyDecisions(flow, base).unresolved.some(item => item.fact === 'jobs'), 'jobs cannot be listed without a decision');
  const flowDecided = inventory.applyDecisions(flow, [...base, jobs[1], jobs[2]]);
  assert.deepEqual([flowDecided.diagnostics, flowDecided.unresolved], [[], []]);
  assert.deepEqual([...flowDecided.workflows[0].expected_checks].sort(), ['deploy', 'lint']);
  const extra = inventory.applyDecisions(unsupported, [...base, ...jobs, { file, fact: 'job:docs', expected_checks: ['docs'], reason: 'a job the fallback list missed' }]);
  assert.deepEqual([extra.diagnostics, extra.unresolved], [[], []]);
  assert.deepEqual([...extra.workflows[0].expected_checks].sort(), ['build', 'deploy', 'docs', 'lint']);
  // A parseable file keeps the refusal for a job key it does not have.
  const parsed = derivedInventory(workflow({ body: simpleJob }));
  assert.equal(parsed.workflows[0].scan.status, 'parsed');
  assert.deepEqual(inventory.applyDecisions(parsed, [jobs[1]]).diagnostics.map(item => item.code), ['decision-unknown-fact']);
});

test('CI-21 / M7 a quote inside a plain scalar does not open a quoted scalar, so a following comment is still stripped', () => {
  for (const [line, expected] of [
    ["name: a-'b #c'", "a-'b"], ['name: a "b #c"', 'a "b'], ["name: it's #fine", "it's"], ["name: 'x #y'", 'x #y'], ['name: "x #y" # comment', 'x #y']
  ]) {
    const result = facts(workflow({ name: line + '\n', body: simpleJob }));
    assert.deepEqual([result.name.status, result.name.value], ['literal', expected], line);
  }
});

test('CI-22 / M8 workflow blobs are read as raw bytes: strings, invalid UTF-8 and oversized blobs are unreadable; bytes are not trimmed', t => {
  const sha = 'b'.repeat(40);
  const listing = `100644 blob ${sha}\t.github/workflows/raw.yml\0`;
  const fake = blob => (...args) => (args[0] === 'ls-tree' ? listing : blob);
  const text = workflow({ body: simpleJob });
  const status = blob => inventory.deriveInventory(fake(blob), 'h'.repeat(40), { defaultBranch: 'main' }).workflows[0].scan.status;
  assert.equal(status(Buffer.from(text, 'utf8')), 'parsed');
  assert.equal(status(text), 'unreadable', 'a decoded string may already have lost bytes');
  assert.equal(status(Buffer.concat([Buffer.from('name: Bad '), Buffer.from([0xc3, 0x28]), Buffer.from('\non: pull_request\njobs:\n' + simpleJob)])), 'unreadable');
  assert.equal(status(Buffer.alloc(1024 * 1024 + 1, 0x20)), 'unreadable', 'the size limit applies to the raw bytes');
  // Leading whitespace is part of the bytes: a document indented from line 1 is outside the subset (it was trimmed before).
  assert.equal(status(Buffer.from('  ' + text, 'utf8')), 'unsupported');
  // Through ci-readiness and the runtime's raw git reader: an invalid UTF-8 workflow is unverified, never derived.
  const env = bootstrapWith(t, { '.github/workflows/tooling.yml': KORDRUN_WORKFLOW,
    '.github/workflows/latin1.yml': Buffer.concat([Buffer.from('name: Caf'), Buffer.from([0xe9]), Buffer.from('\non: pull_request\njobs:\n' + simpleJob)]) });
  return readiness(env, 'invalid-utf8', { decisions: [] }).then(result => {
    assert.equal(result.out.decision, 'unverified', result.raw);
    assert.ok(result.out.inventory.unresolved.some(item => item.file === '.github/workflows/latin1.yml' && item.code === 'inventory-unreadable'), JSON.stringify(result.out.inventory.unresolved));
  });
});
