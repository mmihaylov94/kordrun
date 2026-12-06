Actual result of D020 (W-reviewer resume), as returned in the completion notification.
Usage reported: 2 tool uses, 126767 ms (this run).

---

I found no merge-blocking code defects in the parts I reviewed. One verification gap does block closing the gate, and I'm reporting 3 should-fix and 10 minor findings. Two limits on how far this goes:

- **No shell in this session.** I couldn't run `git diff 1a044c8` or any `node --test` check. I reviewed the current contents of the changed files against plan revision 3, so a regression in code I didn't read would not show up here.
- **Dayflow not reviewed.** I did not look at the Dayflow commit 87b0818 at all.

## Merge blocker (verification gap, not a code defect)

**V1. The opt-in Dayflow tests have no result on the J2 snapshot.**
- **Evidence:** `evidence/002-j2-checks.md:20` says the Dayflow opt-in tests were skipped because `KORDRUN_DAYFLOW_CHECKOUT` was unset. That covers:
  - the legacy capture parity tests (`legacy-capture.test.mjs` LCAP-11..13, from `:212`);
  - the live part of `dayflow-equality.test.mjs` (DE-L1..L4);
  - `dayflow-live.test.mjs` (E-00..E-11).
- **Why it matters:** W-tests' only opt-in run (`015-test-writer-continue2-result.md:9`) happened before or alongside W-impl-a's J1 changes to `captureHook` and store handling (`016…:22-23`). The plan row "Legacy capture parity: F (opt-in)" and the E-01..E-10 checks against the real checkout have no recorded result on the code being shipped.
- **Owner:** coordinator / T. Re-run those three files with the variable pointing at the Dayflow worktree, on the frozen snapshot.

## Should fix

**S1. CI inventory treats `push` with literal branches as not applicable (A).**
- **Evidence:** `ci-inventory.mjs:344-351` returns `derived, applicable:false` for any push filter that has a literal branch list. The scanner never learns the task branch.
- **Failure scenario:** a workflow with `push: branches: [feat/x]` runs on the head of task branch `feat/x`, so the file itself contradicts "not applicable". The brief requires such facts to be undeterminable. The workflow's runs are then listed as "not applicable" and don't gate. A missing run of an expected-but-undeclared check goes unnoticed. Failing runs still surface through the rollup.
- **Fix:** mark it undeterminable, or pass the task branch in and derive "not applicable" only when that branch is absent from the list.

**S2. A partial failure while recording an override leaves the task stuck (A).**
- **Evidence:** `task-record.mjs:904-918`. If writing the second record fails after the override record was written, the new `config/NNN-resolution.json` stays behind with nothing referencing it. The comment at `:914-915` says the next resume will record the missing resolution.
- **Why the comment is wrong:**
  - `appendConfigResolution` computes the same number NNN and refuses with "Unreferenced configuration evidence already exists" (`:853`).
  - Retrying the override hits the same refusal at `:901-903`.
- **Result:** the task cannot resume, and every configured consumer reports "changed-unresolved" with `task-overrides` until someone deletes an evidence file by hand, which the protocol forbids. Until then the recorder also does not enforce local-commit, because it reads the latest resolution (`:571-573`).

**S3. The configured legacy launch path is untested, and one machine-file error is filtered out (A, T).**
- **Untested:** no test calls `startConfigured` with an injected `runClaude`. Every legacy CLI test uses `--no-launch` or calls `launchSpec` directly (`legacy-cli.test.mjs:3`). So nothing tests:
  - resolving `KORDRUN_CLAUDE_EXECUTABLE` / `DAYFLOW_CLAUDE_BIN` or the machine file into the launch argv;
  - the `claude --version` probe;
  - the error message after a failed launch.
- **Filter bug:** `start-task.mjs:291` counts a diagnostic as relevant only when its pointer is `/machine/claude_executable` or empty. Machine-file diagnostics use the file key as the pointer (`/claude_executable`, from `machine-local.mjs:139,145`). So an invalid `claude_executable` in the machine file is dropped and the default `claude` is probed.
- **Not unsafe:** `startPortable` then stops before any change, with the misleading headline described in M1.

## Minor

- **M1. Wrong headline for machine-local errors (A).** `project-context.mjs:47` reports machine-local errors as a loader failure. Callers then print "kordrun.config.json is invalid; …" (`plugin-runtime.mjs:129`, `:530`, `:538`) for an environment conflict or a broken machine file.
- **M2. A collector-directory conflict stops the runtime (B, A).**
  - `machineDefaults` (`machine-local.mjs:188-192`) calls `selectDefault` for `collector_install_dir` too, and it throws instead of returning a diagnostic.
  - It runs on every `loadProject` (`project-context.mjs:41`).
  - So if both the Dayflow and Kordrun default collector directories exist, every configured runtime command throws `ERR_KORDRUN_STORE_CONFLICT`, even though the runtime doesn't use that directory.
- **M3. The two "same path" checks disagree (B).** `machine-local.mjs:50-59` compares by real path; `config-loader.mjs:786-792` compares lexically. If `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` name the same directory through a junction, symlink or 8.3 alias, the hook accepts it but the loader reports `machine.env-conflict`. Capture keeps working while configured commands stop. The plan asked for one shared conflict rule.
- **M4. Collector install refusal echoes a value from the environment (B, T).**
  - `collector.mjs:601-604,661-663` prints the resolved hook directory (`mismatch.hook`), which in the mismatch case comes from `KORDRUN_AUDIT_HOME`.
  - RC-11 explicitly allows this (`rename-compat.test.mjs:267`, `mismatch: []`), which contradicts the test's own comment at `:266`.
  - It is local stderr only, but the requirement says no machine values in diagnostics.
- **M5. Workflow and job names are not checked for YAML typing (A).** `literal()` (`ci-inventory.mjs:269-272`) accepts any plain scalar, but matrix values have a typing guard (`:365`). So `name: 1.10`, `name: true` or `name: 1e3` is "derived" even though a YAML parser may turn it into a different string. I have not confirmed how GitHub renders these.
- **M6. An applicable workflow the scanner can't parse is permanently unverified (A).** A scanner-unsupported workflow keeps its name undeterminable, so if it applies, readiness stays unverified, and there is no decision type for the name (`ci-inventory.mjs:572,581`). Any workflow using an anchor or a `\u` escape becomes a hard block with no audited way out. The fallback job keys (`:433-448`) then serve no purpose. This is conservative; it is listed as a deviation and needs the owner's acceptance.
- **M7. The comment stripper can misread a quote (A).** `stripComment` (`ci-inventory.mjs:33-34`) treats a `'` after `-` or `:` as the start of a quoted string inside a plain scalar, so a following ` #…` is kept. For example, `name: a-'b #c'` gives a different literal than YAML would. Contrived.
- **M8. Workflow bytes go through a trimming, lossy git helper (A).** Blobs are read through `git()`, which decodes as UTF-8 and trims (`start-task.mjs:13`, used at `ci-inventory.mjs:496`). Invalid UTF-8 becomes U+FFFD, so the strict decoder at `:499` never rejects anything. Leading whitespace is also lost and the size check measures re-encoded text. The impact is mostly conservative, but a non-UTF-8 workflow can be scanned as if derived.
- **M9. Stderr noise in repositories with both stores (A).** `captureHook` checks the project store before looking for a binding (`plugin-runtime.mjs:470`). In any repository that has both stores, every hook event of every session prints the stderr line, bound or not.
- **M10. A broken default machine file stops all capture (B, design note).** `resolveAuditDataDir` always reads the default machine-file location when the test guard is off (`machine-local.mjs:306-310`). An invalid file there stops all hook capture even when `KORDRUN_AUDIT_HOME` is set. This is intended ("never passes silently") but should be documented.

## Acceptance items checked and found satisfied (by reading the code)

- **Project store rule (legacy, canonical, both present is an error, links refused):** `agent-audit.mjs:210-227`. It is used by hook, bind, prepare and report: `plugin-runtime.mjs:136-138,450,470`, `audit-report.mjs:539,780,974`. `prepare` excludes both `/.kordrun/` and `/.dayflow/` (`plugin-runtime.mjs:145-149`).
- **Coded store and environment errors are never swallowed (M2):** `agent-audit.mjs:422,438-440`, `plugin-runtime.mjs:470,512`. Only uncoded failures fall back.
- **No duplicate capture:**
  - the legacy-hooks suppression (`plugin-runtime.mjs:473`);
  - legacy-task capture through `normalizeHook`, with configured values from `.claude/agents` (`:476-483`);
  - foreign runtime markers are refused (`:479`).
- **Hook path stays free of the loader:** `plugin-runtime.mjs:19-20`; `machine-local.mjs` imports only `node:*` and `config-json`.
- **User store resolution (M3, Minor 1):** the tiers, the guard OR, the C2 default rule and the split guard all match the plan, and messages carry labels only (`machine-local.mjs:295-329`).
- **Loader:** `KORDRUN_*` names are read before `DAYFLOW_*` ones, with the conflict rule (`config-loader.mjs:28-33,839-859`). Machine values are redacted in the effective config and the applied overrides (`:882,1393-1399`), and the recorder refuses unredacted machine values (`task-record.mjs:761-764`).
- **Override command (`plugin-runtime.mjs:575-639`):**
  - input shape, verbatim quote check after CRLF normalization, evidence-path limits, and a loader dry run with every override plus the new one;
  - exit codes 0/1/2/3;
  - stored-mode-only records with sequence and supersession checks during replay (`task-record.mjs:167-178,360-367`);
  - the `override-evidence-changed` precondition on resume and override (`plugin-runtime.mjs:246-251,692-698`).
- **Loader limits on overrides:**
  - branch, base and workflow are fixed;
  - delivery is local-commit only, and only from a user instruction;
  - caps cannot exceed the lower layer;
  - extra verification is additive only;
  - model and effort changes need a user instruction.

  Evidence: `config-loader.mjs:1037-1153`.
- **Recorder concurrency:** applies to new events only, with the pinned messages (`task-record.mjs:567-592`).
- **Local-commit:**
  - recorder (`:573`);
  - delivery-context: `argv:{}`, the note, remote problems dropped but branch refusals kept (`delivery.mjs:93-102,178-190`);
  - ci-readiness: blocked without reading the bundle (`ci-readiness.mjs:661-692`).
- **ci-readiness bundle:** `inventory` / `workflow_inventory` give exit 2; decision shape, derived-fact, unknown-file and duplicate codes are checked; unresolved facts keep readiness unverified (`ci-readiness.mjs:124-129,410`; `ci-inventory.mjs:514-603`).
- **Git in the inventory code:** only `ls-tree` and `cat-file`, through the injected helper. The head is a validated SHA (`ci-readiness.mjs:8,132`) and blob SHAs are matched by pattern.
- **Inventory scanner subset:** anchors, aliases, tags, merge keys, tabs, multiple documents, flow mappings and multi-line flow/quoted scalars all make facts undeterminable. Matrix expansion follows the M9 rule.
- **Legacy start-task:** configured hand-off, the 4 pinned output lines, the launch argv, and the unconfigured path unchanged (`start-task.mjs:283-345`).
- **validate.mjs:** profiles API, the max_turns cap error, and the invalid-config first line (`validate.mjs:9-31,62,111-122`).
- **Collector:** install refuses on a mismatch, a coded error, or a legacy-named task through the injected scheduler, with no real names queried under the guard (`collector.mjs:659-674`). Both health identities are accepted (`:212`).
- **C3:** `blocked_roles` in the override output (`plugin-runtime.mjs:626-628`), with PR #9's rule unchanged.

## Not reviewed (the coordinator may want a second pass)

- **The Dayflow commit 87b0818:** config values, `validate.mjs` / `workflow.test.mjs`, the guidance text, and the C5 retention wording.
- **Skill and docs text:** `plugin/skills/*/SKILL.md` and `plugin/docs/*` (stop line, override step, decisions), and `docs/WORKFLOW_CONFIG_CONTRACT.md` sections 4-6, 9, 10 and 15. I checked only the behaviour the code enforces.
- **Other code:** `collector-windows.mjs`, `audit-store.mjs`, `scripts/plugin-package.mjs`, the `package.json` test list and `tests/package.test.mjs`, the details of `audit-report.mjs` beyond store paths, and whether `dispatch-profile.mjs` / `verification.mjs` are really unchanged.
- **Tests in depth:**
  - new test files: override-runtime, ci-inventory, machine-local, validator-profiles, dayflow-equality, dayflow-live, step5-fixtures;
  - shared test edits: config-runtime RT-01/RT-17, ci-fixtures, verification AC14/AT-12.

  I read only `legacy-capture` in full, plus RC-11 and the env lists in the fixtures. I did not look for tests that would pass vacuously beyond those.
- **Historical records:** whether resume treats existing configured tasks as unchanged now that `changedSources` compares task overrides (`project-context.mjs:319-331`). It looks shape-stable, but I didn't check it against real historical records. The M8 `report_id` comparison is still pending.
- **Confirming S2 and S3 by running tests:** both rest on code reading only.
