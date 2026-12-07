Actual result of D021 (W-impl-a repair round 1, including the relayed item 021a), as returned in the
completion notification. Usage reported: 105 tool uses, 1546708 ms (this run).

---

Repair round 1 is finished: all eight of my rows (S1, S2, S3, M1, M5, M6, M7, M8) are fixed with regression tests, and the relayed loadProject warnings item is done too. The scoped runs show no failures. One deviation needs your attention: I made a one-line edit to `tests/verification-fixtures.mjs`, which was not in my list for this round (details at the end). Nothing was committed or pushed, and I did not touch machine-local.mjs, config-loader.mjs, collector.mjs or their tests.

**Per finding**

- **S1, push trigger and the head branch.**
  - `ci-inventory.mjs:383-388`: a push trigger is now decided against the task's head branch. A literal glob-free branch list that includes the head branch gives "applicable" (`push-head-branch-listed`); one that excludes it gives "not applicable" (`push-branches-exclude-head`).
  - Globs, `branches-ignore` and an unknown head branch (`head-branch-unknown`) stay undeterminable. A bare push with no branch filter also stays undeterminable, as before.
  - `ci-readiness.mjs:738` takes the head branch from `configuration.task.branch` (task.json), with no new git call. `workflowFacts` and `deriveInventory` gained a `headBranch` option, and the inventory output gains `head_branch`.
  - Tests: CI-17 (each case) and CI-18 (through ci-readiness).
- **S2, interrupted override.**
  - `task-record.mjs:878` adds `appliedTaskOverrides`: an override counts only when the record right after it is its phase-`override` resolution.
  - project-context's persisted overrides and supersession use only applied overrides (`task-record.mjs:908`). The O00n numbering still counts every override, and records stay immutable.
  - If the resolution record is never written, the new resolution evidence is now removed (`:933`), because only that record references it. Leftover evidence with identical bytes is reused, never replaced (`writeNewEvidence`, `:884`). The same cleanup applies to resume appends (`:862`).
  - OV-21 injects a write failure through a test-only preload. After it: no unreferenced evidence is left, resume reports unchanged, delivery stays pull-request, the recorder does not enforce local-commit, and a retried override records O002 (`supersedes: null`) and applies.
- **S3, configured launch path.**
  - `start-task.mjs:298`: machine-file diagnostics now count as relevant. That covers file keys such as `/claude_executable`, and also any other file error, because a file with any error yields no entries at all.
  - Tests drive `startConfigured` in a child process with an injected `runClaude` and the isolated fixture environment:
    - LC-07: the executable comes from `KORDRUN_CLAUDE_EXECUTABLE`, `DAYFLOW_CLAUDE_BIN`, the machine file via `KORDRUN_MACHINE_FILE` with the guard on, or the default. Each case checks that the version probe runs first, then the launch argv, and that the path never reaches the evidence.
    - LC-08: an invalid machine-file executable stops before any probe and changes nothing. The old filter fails this test.
    - LC-09: a failed probe changes nothing, and a failed launch gives the exact preserved-task message.
- **M1, machine-local headline.**
  - `project-context.mjs:46-60` adds `machineLocalSources` and `machineLocalHeadline`, for example "Machine-local configuration is invalid (environment variable KORDRUN_AUDIT_HOME); nothing was changed."
  - `loadProject` marks machine failures (`:68`), and `diagnosticsError` (`:94`) swaps in that headline while keeping the caller's own ending. Start-task uses the same headline. Values are never printed.
  - LC-10 checks the headline, that "kordrun.config.json is invalid" never appears, that no value is printed and that nothing changes.
- **Relayed item, machine-local warnings.** `loadProject` now adds the resolver's warnings to the result's `warnings` (`project-context.mjs:67-70`), labels only, and still calls `machineDefaults`. LC-11 checks the warning reaches the start summary and the recorded evidence with no path.
- **M5, YAML-typed names.** `ci-inventory.mjs:298-311`: `typedPlain` and `nameLiteral` make plain workflow and job names undeterminable when YAML would type them as null, a boolean, an integer, a float, an infinity, NaN, a sexagesimal number or a date. Quoted forms stay literal (CI-19).
- **M6, name decisions.**
  - The new decision shape is `{file, fact: "name", name, reason}`, validated at `:567-572`. It is accepted only when the name is undeterminable; otherwise it is exit 2 `decision-for-derived-fact` (`:602`).
  - The decided name is used for run matching (`:622`), and each decision is echoed in the note with the `decision: ` prefix. Several decisions are joined with `; ` (`:651`).
  - Documented in `plugin/docs/WORKFLOW.md` and `plugin/skills/ci/SKILL.md`.
  - CI-20 includes a workflow the scanner cannot parse, now fully resolvable through applicability, name and job decisions.
- **M7, quotes in plain scalars.** `stripComment` (`ci-inventory.mjs:30`) opens a quoted scalar only at the start of a value: line start, after `- `, after `: `, or in a flow collection. `name: a-'b #c'` now gives `a-'b` (CI-21).
- **M8, raw workflow bytes.**
  - A new `gitBytes` in `start-task.mjs:16` reads git output undecoded and untrimmed. The runtime passes it in its deps (`plugin-runtime.mjs:546`), and ci-readiness uses it for blobs (`:737`).
  - `deriveInventory` accepts only raw bytes (otherwise `blob-not-raw-bytes`, `:541`), applies the size limit to the raw bytes and decodes strictly.
  - CI-22 covers string, invalid UTF-8, oversized and untrimmed input, plus an invalid-UTF-8 workflow that ci-readiness reports as unverified.

**Interface changes**

- `workflowFacts` and `deriveInventory` take a new `headBranch` option, and the inventory carries `head_branch`.
- `deriveInventory` now requires a Buffer from `cat-file blob`. A string is reported as unreadable.
- New exports: `start-task.gitBytes`, `task-record.appliedTaskOverrides`, `project-context.machineLocalHeadline` and `machineLocalSources`.
- `loadProject` results gain a `machineLocal` flag on failure and machine warnings shaped `{code: 'machine.warning', severity, layer, message}`.
- New reason codes: `head-branch-unknown`, `push-head-branch-listed`, `push-branches-exclude-head`, `blob-not-raw-bytes`. `push-literal-branches-only` is gone.

**Ownership deviation: `tests/verification-fixtures.mjs:374`.** I added `gitBytes: startTask.gitBytes` to its in-process deps, matching the runtime. Without it, every ci-readiness case that goes through `ciReadinessIn` reads workflows as strings, so they become unreadable and turn unverified. Revert it if you prefer, but then the M8 change needs another way to supply raw bytes in those tests.

**Scoped runs (all `node --test`)**

| Files | Tests | Pass | Fail | Skipped |
|---|---|---|---|---|
| `ci-inventory`, `ci-readiness` | 113 | 113 | 0 | 0 |
| `override-runtime`, `legacy-cli` | 39 | 39 | 0 | 0 |
| `verification`, `delivery-context`, `config-runtime`, `plugin`, `profile-record`, `dispatch-profile`, `workflow` (affected by the shared files) | 304 | 302 | 0 | 2 |

I did not check what the two skipped tests were. The full suite was not run.

I did not confirm how GitHub renders YAML-typed names for M5. Treating them as undeterminable is the conservative choice, and a name decision can resolve them.
