<!-- Coordinator note: actual final report of D005 (runtime a1e94221a0365e4ff). The harness delivered it
with HTML entities (&lt; &gt; &amp;); they are decoded here; no other change. -->

# Plan revision 3: compact delta after critique D004

This revision replaces revision 1/2 section by section. Anything not restated here stays as it was. It follows the user answers U-1 (amend the §7 PowerShell form) and U-2 (a remote/slug mismatch stops delivery), plus every disposition in `decisions.md`.

I edited no files. To settle the GitHub response shapes I read `evidence/gh-samples/*` (the protection stderr files, the rules sample and the relevant fields of the branch and PR-view samples).

## R3.1 Findings that changed

- **F3 (PowerShell exit status) is resolved by U-1, using the M4 form in R3.3.** The amendment is conditional. Hosted PowerShell 5.1 and 7 probes on the PR must confirm it before the PR is marked ready. If a probe fails, a repair round switches back to the unamended §7 form and documents the limit.
- **F6 is replaced with facts from the real samples:**
  - `branches/main` reports `"protected": true` and `"protection": {"enabled": false, "required_status_checks": {"enforcement_level": "off", "contexts": [], "checks": []}}`. The `protected` flag here comes from the ruleset, not from legacy protection.
  - The admin endpoint `branches/main/protection` fails with stderr `gh: Branch not protected (HTTP 404)`.
  - A missing branch gives `gh: Branch not found (HTTP 404)`.
  - `rules/branches/main` holds the rule types `deletion`, `non_fast_forward`, `pull_request` and `required_status_checks`. The last has `parameters.required_status_checks[].{context, integration_id}`.
  - The PR rollup items are `CheckRun` objects with `status` and `conclusion`.
  - The test writer copies these shapes from `docs/tasks/2026-12-05-config-aware-verification/evidence/gh-samples/` and does not invent any.
- **New F7: one exit-code scheme for every new command.**

| Code | Meaning |
|---|---|
| 0 | pass, ready or current |
| 1 | stale, not ready, failed or problems |
| 2 | invalid input (decisions, evidence or bundle) |
| 3 | precondition failure |

Exit 3 prints `{"kind":"kordrun-precondition","code":…,"message":…,"details":{…}}` on stdout. Its codes are:
- `config-invalid`, `config-uncommitted`, `config-changed-unresolved` (with `details.changed_sources`), `config-not-adopted`, `config-missing`
- `task-invalid`, `task-branch-mismatch`, `task-json-immutable`, `outside-tasks-root`, `identity-changed`, `head-unavailable`

Skills read the JSON `decision` or `status` field, never the exit code alone. Existing commands keep their current exit behaviour.

## R3.2 Changed acceptance criteria

- **AC1 `verify context`:**
  - Unresolved configuration change: exit 3 `config-changed-unresolved` with the changed sources.
  - Historical task that has not adopted configuration: exit 3 `config-not-adopted`.
  - Invalid or uncommitted configuration: exit 3.
  - Bootstrap task: exit 0 `{"configured": false, "configuration": "configuration not recorded"}`.
  - The output adds `docs[]` as `{path, when, auto_applies}`, where `auto_applies` is true when `when === "always"`.
- **AC2 decisions:**
  - Conditional `docs` entries (`when` other than `"always"`) must each be decided once as `{path, applies, reason}`.
  - Listing an `"always"` entry, an unknown path or a duplicate is invalid (exit 2).
  - Command order is rule order (commands in rule order), then `config.task.extra_verification`, then `additional_commands`. A repeated command keeps its first position.
- **AC3 PowerShell form:** uses the R3.3 form. POSIX is unchanged.
- **AC4 one line per call:** the test skill runs exactly one rendered line per shell tool call, in the foreground, by the single runner. It notes that the Bash tool keeps a `cd` for later calls. Each rendered line starts with its own absolute `cd`; any other command must not assume the previous directory.
- **AC5 absolute paths (M1):**
  - The check runner runs `verify select` itself. Its prompt names only the decisions file, the shell and the command IDs.
  - Prompts, results and evidence never contain rendered lines or absolute paths; the test skill forbids echoing them.
  - The `verify check` leak scan rejects (exit 2):
    - the repository root, `os.homedir()` and `os.tmpdir()`, given and real paths, each in native, `/`, doubled-`\` and MSYS `/c/…` forms, with the drive letter in either case;
    - any drive-absolute path matching `(^|[^A-Za-z0-9])[A-Za-z]:[\\/]`;
    - a UNC `\\` prefix.
- **AC6 evidence contents:** the evidence adds `decisions.docs`. `verify check` prints `evidence_sha256` (`sha256-utf8-lf-v1`), and the runner's result quotes it (m5).
- **AC7 `verify check` order (m1, m2, m3, m4):**
  1. **Precondition.** Run `taskConfiguration`. `changed-unresolved` gives exit 3 with the changed sources.
  2. **Shape.** Schema check and leak scan; failures exit 2.
  3. **Staleness, collected without stopping:**
     - `configuration.record_sequence` must match an entry in `history` by `resolution_path` and `evidence_sha256` (otherwise exit 2).
     - Not the latest entry: stale `config-newer-record` with `{from, to, changed_sources}` (from `changedSources(referenced, latest)`).
     - `configuration.platform` differs from the current platform: stale `platform-differs`.
     - The manifest file is validated and its fingerprint must equal `content.fingerprint` (otherwise exit 2). Compared with the current manifest, any difference is stale `content-delta`. Untracked, non-ignored output shows up here (m10).
     - `after_manifest_path`, if present, differs from the before-run manifest: exit 2.
  4. **Consistency against the referenced resolution's `effective` settings:**
     - Decisions are checked against its rules, manual acceptance, conditional docs and commands.
     - The selection is recomputed; `argv_sha256` is the sha256 of `JSON.stringify([...effective.resolved_commands[id].argv, ...extraArgs])`, and `verify select` hashes the same way.
     - There is exactly one result per selected command, with sequences forming a unique order 1..n. `passed` requires `exit_status` 0, and only `passed` may have 0.
     - There is a `review_only_results` entry for each applicable empty rule.
     - There is a `manual` entry for each applicable manual item. `satisfied` requires an existing in-task `evidence_path`.
     - Any failure here exits 2.
  5. **Reuse (m3).**
     - `reuse.from` is an existing `evidence/*.json` in the task and must itself pass steps 2 and 4.
     - Its decisions and selection must equal this file's, and its results must be identical.
     - `content_delta` must equal `compareManifests(from.content manifest, this content manifest)` exactly (added, removed and changed).
     - `rationale` and `reviewer` must be non-empty. A reuse chain may be at most 10 deep.
  6. **Verdict.**
     - `passed`: every command result and every `additional_checks` outcome passed.
     - `failed`: any of them failed.
     - `incomplete`: anything not run.
  - **Exit:** 0 only when the evidence is current and passed, otherwise 1. Pending manual and review-only items are listed but do not change the exit code; readiness enforces them (AC12).
- **AC9 `delivery-context` (U-2, M9, m8):**
  - Exit 0 when `ok`, 1 when there are problems, 3 for preconditions.
  - A wrong branch is reported as problem `branch-mismatch`; it is not thrown.
  - URLs come from `git remote get-url --all <remote>` and `git remote get-url --all --push <remote>`. Accepted forms are `https://[user@]host/owner/name[.git][/]`, `git@host:owner/name[.git]` and `ssh://[user@]host[:port]/owner/name[.git]`. The host must be `github.com` (any case). Owner and name are compared case-insensitively.
  - Configured task: any fetch or push URL that is unparsed, on another host, or names another slug is a problem (`remote-url-unparsed`, `remote-slug-mismatch`, `pushurl-slug-mismatch`), and `ok` becomes false.
  - Bootstrap task: the slug is derived from the fetch URL. Push URLs naming a different slug produce a warning only.
  - Raw URLs are never printed, because they can hold credentials. Only `{kind: "fetch"|"push", host, slug, matches}` is printed.
  - The output adds `earlier_tasks`, built from the `listBranchTasks` helper (R3.4).
- **AC10 skills:**
  - The CI skill keeps the `ready_for_review` trigger rule and the 15-minute polling bound.
  - Unconfigured tasks may also use `ci-readiness`; with no configuration, declared checks are `null` and manual acceptance comes from the bundle.
  - The test skill documents the deadlock path for tasks that edit `kordrun.config.json` (m9): commit the configuration change first, or start from a commit that contains it, so verification runs on committed configuration. This is stricter than the request's wording, and the skill says so.
- **AC11 `ci-readiness`:**
  - Exit 0 ready, 1 not ready, 2 invalid bundle, 3 precondition.
  - The bundle references the verification evidence (R3.5). `ci-readiness` runs the `verify check` logic on it through an injected dependency.
  - Configured task:
    - missing evidence gives `unverified`;
    - stale, failed or incomplete evidence gives `unverified` and names the reasons;
    - an applicable review-only rule that has not been reviewed gives `pending`.
  - Bootstrap task: evidence may be `null`. The output then notes that local verification is governed by project guidance and was not checked.
- **AC12 readiness rules, added:**
  - **Exclusions (M8):** an exclusion is valid only for a check observed as skipped or neutral on the head. Any other state, or an unobserved check, is invalid (exit 2). A skipped or neutral check that is declared or required gives `blocked` (`required-check-skipped`). An excluded non-required one is accepted with its recorded reason. A non-required one with no exclusion gives `unverified`.
  - **Inventory (m6):** the `.yml` and `.yaml` files in `git ls-tree --name-only <intended_head> -- .github/workflows/` must equal the inventory's `file` set exactly. Otherwise the bundle is invalid (exit 2); if the head is unavailable locally, exit 3 `head-unavailable`. Run-list entries are matched by `workflowName` equal to the inventory `name` and `headSha` equal to the intended head. When a run of that workflow is not yet completed, its expected checks are `pending`. When it completed without the check, or no run exists, the check is `missing` (`unverified`). A completed run with a conclusion other than success gives `blocked`.
  - **Local head:** a local `git rev-parse HEAD` different from `intended_head` gives `blocked` (`local-head-differs`).
  - **State mapping and rule types (m7):** see R3.6.
  - **Manual acceptance (M7):**
    - Configured task: the bundle's manual IDs must equal exactly the IDs with `applies: true` in the referenced verification evidence (otherwise exit 2). The status may advance to `satisfied` only with an existing in-task `evidence_path` (otherwise exit 2). `pending` gives `pending`.
    - Bootstrap task: every bundle entry is treated as applicable.
  - **Carried gates (M10):** the runtime lists every earlier task on the same branch with its latest open items (R3.4).
    - Each listed item must appear in the bundle's `carried_gates` with the exact `task` and `item` text. An unmentioned item gives `pending` (`carried-gate-unsettled`).
    - `carried` gives `pending`.
    - `resolved` needs an existing in-task `evidence_path` (otherwise exit 2).
    - A bundle item that does not match a listed item is invalid (exit 2).
    - An earlier task whose audit cannot be read becomes a synthetic item, `audit unreadable`, which must also be settled.
- **AC14 hook isolation (M2):** the new modules are loaded with dynamic `import()` inside `main()`, only for their own commands. A test proves that the hook path loads none of `verification`, `ci-readiness`, `delivery`, `command-render` or `config-loader`.
- **AC18 hosted shell probes (M5):** under `GITHUB_ACTIONS`, a missing expected shell fails the test instead of skipping it. Windows expects `powershell.exe`, `pwsh` and Git Bash; Linux expects `bash` and `pwsh`. Locally, a missing shell is still a skip labelled "not run". The U-1 confirmation comes from the hosted Linux and Windows logs of the PR head before ready. If a probe fails, the fallback is taken in a repair round.
- **New AC19 (M6):** after rendering exists, the coordinator runs a manual check through the actual Claude PowerShell tool and Bash tool. It uses a harmless fixture (`node -e "process.exit(7)"`), a missing cwd and a missing a0, and saves the outcomes as evidence. This removes the earlier deferral.
- **New AC20 (M11):** the scrubbed real samples are fixture sources. The source-tree `ci-readiness` is run against this task's PR as a manual check whose result does not decide readiness. This task's own delivery uses the installed, older CI skill.
- **New AC21:** `task-record.mjs` exports `openItems`, and the runtime provides `listBranchTasks`. Both tolerate delivery records that lack `open_items` (R3.4).

## R3.3 Final PowerShell form (U-1 with M4)

```
Set-Location -LiteralPath '<abs cwd>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & '<a0>' '<a1>' …; $kordrunOk = $?; if ($null -ne $global:LASTEXITCODE) { exit $global:LASTEXITCODE } elseif ($kordrunOk) { exit 0 } else { exit 1 }
```

What each case returns:

| Case | Exit status |
|---|---|
| Native program | its exact code |
| `.ps1` that runs `exit N` | N |
| Cmdlet, alias or function that succeeds | 0 |
| Cmdlet, alias or function that fails | 1 |
| Missing a0 | 1, nothing runs |
| `Set-Location` fails | terminating error, nothing runs, non-zero |

Documented limit: a `.ps1` that ends without `exit` reports the code of the last native program it ran, if any. Quoting stays `'` doubled, and `-ErrorAction Stop` is kept for C-17. Golden strings in VALIDATION_CASES §6 and C-05 change. The docs-updater amends contract §7 only after the hosted probe evidence exists.

## R3.4 Shared interfaces

**In `plugin-runtime.mjs` (owner A):**

```js
export function taskConfiguration(root, taskPath, { allowBranchMismatch = false } = {})
// bootstrap: { configured:false, state:'bootstrap', task, taskPath, tasksRoot:'docs/tasks', current_branch, branch_matches, policy }
// configured:{ configured:true, state:'current'|'changed-unresolved', changed_sources:[...], task, taskPath, tasksRoot,
//              current_branch, branch_matches, platform, config /* live, WeakSet-valid */, resolution, warnings,
//              latest:{ sequence, resolution_path, evidence_sha256, resolution }, history:[ same shape, ascending ] }
// throws preconditionError(code, message, details) for every other F7 precondition (branch mismatch unless allowed)
export function preconditionError(code, message, details = {}) // Error with .code='ERR_KORDRUN_PRECONDITION', .precondition, .details
export function listBranchTasks(root, { branch, tasksRoot, exclude })
// -> [{ task:'<root>/<id>', open_items:[...], reconciled:boolean, source:'delivery'|'checkpoint'|'none', sequence|null, unreadable:false }
//     | { task, unreadable:true, error:'<first line>' }]  scanning <tasksRoot>/*/task.json (and docs/tasks for bootstrap)
```

`taskConfiguration` must not throw for `changed-unresolved`. Each caller decides: `verify` and `ci-readiness` return exit 3, and `delivery-context` returns exit 3.

**In `task-record.mjs` (owner A):**

```js
export function openItems(root, taskPath, { tasksRoot } = {})  // verified read, then stateFor
// -> { items, reconciled, source, sequence }
```

**Wiring inside `main()`:**

```js
const deps = { root, taskConfiguration, listBranchTasks, git, readTaskFile, taskFileExists,
  manifest: () => manifestOf(root, { exclude: tasksRoot }), compareManifests,
  checkVerification: async (taskPath, rel) => (await import('./verification.mjs')).checkEvidence(...) };
if (command === 'verify')           return emit(await (await import('./verification.mjs')).verifyMain(args, deps));
if (command === 'delivery-context') return emit(await (await import('./delivery.mjs')).deliveryContextMain(args, deps));
if (command === 'ci-readiness')     return emit(await (await import('./ci-readiness.mjs')).ciReadinessMain(args, deps));
// emit prints JSON and returns exitCode; ERR_KORDRUN_PRECONDITION -> precondition JSON on stdout, exit 3
```

- `readTaskFile(taskPath, rel, { maxBytes })` returns a Buffer. It refuses links and paths that leave the task directory.
- `taskFileExists(taskPath, rel)` returns a boolean.
- B's modules never import A's modules.

## R3.5 CLI and JSON changes

- **`verify select`:**
  - Exit 0 returns `{kind:"kordrun-verification-selection", configured, selection, evidence_template, run:[{command_id, sequence, line}]}`. `run` goes to the runner's stdout only.
  - Exit 2 returns `{kind:"kordrun-diagnostics", diagnostics:[{code, pointer, message}]}`.
  - Bootstrap task: exit 0 with `{configured:false}`.
- **Decisions file:** adds `"docs": [{ "path": "docs/X.md", "applies": true, "reason": "…" }]`.
- **`verify check` output:**

```json
{ "kind": "kordrun-verification-check", "status": "current|stale", "verdict": "passed|failed|incomplete",
  "evidence_sha256": "…", "stale_reasons": [{ "code": "config-newer-record|platform-differs|content-delta", "details": {} }],
  "config_delta": null, "content_delta": null, "pending": { "manual": [], "review_only": [] } }
```

- **CI bundle changes from revision 1:**
  - The `complete` flag is removed.
  - Added: `"verification": { "evidence_path": "evidence/NNN-verification.json" } | null`.
  - Each inventory workflow becomes `{file, name, applicable, expected_checks, note}`.
  - `manual_acceptance[]` entries are `{id, status, evidence_path, reason}`.
  - `carried_gates[]` entries are `{task, item, disposition: "carried"|"resolved", evidence_path}`.
  - `branch` and `branch_protection` stay `{path, exit_status, stderr_path}`.
- **Readiness output:** adds `verification: {evidence_path, status, verdict, evidence_sha256, pending}`, `carried_gates: [{task, item, disposition, settled}]`, `inventory: {files, matched_runs}`, and `local_head`.
- **`delivery-context` output:** adds `remote_urls[]` (AC9), `earlier_tasks[]` and `problems[]` codes:
  - `branch-mismatch`, `branch-refused:<detail>`, `bug-prefix`
  - `remote-missing`, `remote-url-unparsed`, `remote-slug-mismatch`, `pushurl-slug-mismatch`

## R3.6 State mapping and rule types (m7)

**Check runs and status contexts:**
- **CheckRun with `status` COMPLETED**, by `conclusion`:
  - SUCCESS: success.
  - FAILURE, CANCELLED, TIMED_OUT, ACTION_REQUIRED, STARTUP_FAILURE or STALE: failing, which gives `blocked` and keeps the state name.
  - SKIPPED or NEUTRAL: skipped or neutral.
  - Anything else: `unverified`.
- **CheckRun with `status`** QUEUED, IN_PROGRESS, WAITING, PENDING or REQUESTED: pending. Any other status: `unverified`.
- **StatusContext:**
  - SUCCESS: success.
  - FAILURE or ERROR: failing.
  - PENDING or EXPECTED: pending.
  - Anything else: `unverified`.
- **Names and sources:** a CheckRun is named by `name`, a StatusContext by `context`. The source is `actions` when `workflowName` is present, otherwise `external`.
- **Duplicate names:** every duplicate must succeed. Any failing duplicate gives `blocked`; any pending duplicate gives `pending`.

**Ruleset rule types:**
- `required_status_checks` is parsed: each `context` joins the required set, and `integration_id` is recorded but not enforced.
- These types are ignored as non-check rules: `deletion`, `creation`, `update`, `non_fast_forward`, `pull_request`, `required_linear_history`, `required_signatures`, `commit_message_pattern`, `commit_author_email_pattern`, `committer_email_pattern`, `branch_name_pattern`, `tag_name_pattern`.
- Any other type (`workflows`, `code_scanning`, `required_deployments`, `merge_queue` or anything unknown) is uninspectable: the required set is unreadable, which gives `unverified` with a warning naming the type.

**Legacy protection (from the branch endpoint):**
- `protection.enabled === false`, or `enforcement_level` is `"off"`: no legacy checks, and the source is readable. `protected: true` alone is ignored, because rulesets set it.
- `enabled` is true and `required_status_checks` is present: the required set is `contexts` plus `checks[].context`.
- `enabled` is true and `required_status_checks` is absent: use the admin endpoint.
  - 200: read its `required_status_checks` the same way.
  - stderr matching `/^gh: Branch not protected \(HTTP 404\)/m`: no legacy checks.
  - Anything else, including `Not Found` and 403: unreadable.
- Branch endpoint failures:
  - `Branch not found (HTTP 404)`: `blocked` (`base-branch-not-found`).
  - Any other failure: unreadable.
- stderr is parsed with `/^gh: (.*) \(HTTP (\d{3})\)\s*$/m`.

## R3.7 Ownership changes

- **Implementer A** adds `tools/workflow/task-record.mjs` (the `openItems` export only) and owns `taskConfiguration`, `preconditionError`, `listBranchTasks`, `readTaskFile`, `taskFileExists`, the dynamic-import wiring and the precondition-to-exit-3 mapping.
- **Implementer B** consumes only the `deps` from R3.4. `ci-readiness.mjs` calls `git` through deps for `ls-tree` and `rev-parse HEAD`. `delivery.mjs` uses `remote get-url --all [--push]`.
- **Test writer:**
  - adds the hook-import test to `tests/verification.test.mjs`, following the RT-20 pattern in `config-runtime.test.mjs`;
  - embeds the samples verbatim in `tests/ci-fixtures.mjs` with a provenance comment naming `evidence/gh-samples/*`;
  - does not edit existing test files.
- **Docs-updater** also covers m9, m10 and m11, Bash-tool `cd` persistence, the §7 amendment (only after the probe logs exist), and §15 decisions: the legacy-protection source, the rule-type allowlist, exit codes, and the evidence file with `verify check` instead of a new record type.
- **Coordinator:** AC19 and AC20 manual checks, with saved evidence.

## R3.8 Test additions

- **Probes:**
  - a `.ps1` target: `exit 5` gives 5, a normal end gives 0, a failing cmdlet gives 1;
  - an extensionless target: Windows `./probe` resolving to `probe.cmd`, and on Linux a shebang script made executable with chmod;
  - a missing a0: exit 1 and no marker file written;
  - a leading-`/` argument under Git Bash: the received value is recorded and must be either literal or MSYS-converted, and is documented;
  - the `GITHUB_ACTIONS` rule that a missing shell fails.
- **Exit codes:** 0, 1, 2 and 3 for each command.
- **`verify check`:**
  - stale configuration gives 1, not 2; a platform difference gives 1; unresolved configuration change gives 3 with sources;
  - each reuse case: a forged `content_delta`, a different selection, a missing `from`;
  - a failed `additional_checks` entry gives 1;
  - docs decisions;
  - every leak form: home, temp, lowercase drive letter, `/c/…`, doubled backslash.
- **`ci-readiness`:**
  - an exclusion on a failed or missing check gives 2; a skipped required check gives `blocked`;
  - inventory against `ls-tree`: incomplete gives 2; a pending run versus a missing run; EXPECTED gives pending;
  - an unknown rule type gives `unverified`; `enabled` true with an admin "Not Found" or 403 gives `unverified`; `enabled: false` with `protected: true` (the real sample) is readable;
  - real-sample success case;
  - verification evidence missing, stale or review-only pending; a manual ID mismatch gives 2;
  - carried gates: delivery `open_items`, an old delivery without `open_items`, checkpoint only, unmentioned gives pending, `resolved` without evidence gives 2, an unreadable earlier audit;
  - local head differs.
- **`delivery-context`:** a push URL that differs from the fetch URL, scp and `ssh://` forms, case-insensitive slug, `.git` suffix, a non-GitHub host, credentials in a URL never printed, and wrong branch reported as a problem.

## R3.9 Deferrals and risks

**Deferrals:**
- Dropped: the probe inside Claude's own shell tools (now AC19).
- Added:
  - `integration_id` app binding of required checks is not verified;
  - `pull_request`, review and conversation rules are not part of CI readiness, and GitHub stays authoritative for merge;
  - Git Bash MSYS argument conversion is observed and documented, not mitigated.

**Risks:**
- **R1 (revised).** PowerShell 5.1 or 7 may disagree with the R3.3 form, or `exit` may behave differently in Claude's PowerShell tool session. Mitigation: AC18, AC19 and the fallback repair round.
- **R9.** `protected: true` coming from rulesets could be misread as legacy protection. R3.6 avoids this by keying on `protection.enabled`.
- **R10.** Scanning earlier same-branch tasks verifies each audit. Its cost is bounded by the record limit, and an unreadable audit becomes a gate rather than being skipped.
- **R11.** The generic drive-letter scan may reject legitimate prose containing `X:/`. The runner must not write such text, and the scan is the intended strictness.

**Material questions:** none new. U-1 and U-2 settle the earlier two.

**Contract change:** only §7 and C-05 (U-1), applied after the hosted probe evidence exists.
