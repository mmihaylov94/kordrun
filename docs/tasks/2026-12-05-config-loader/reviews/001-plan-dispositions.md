# Plan critique dispositions (D002)

Critique: [agents/002-critic-result.md](../agents/002-critic-result.md). The critic reported no blockers.
Dispositions are coordinator decisions; none required a user decision (no policy contradiction left open).
Material corrections go back to the same planner (W-planner resume, D003) for plan revision 3.
No disputed blocker, so no critic follow-up.

| Finding | Disposition | Reason / required correction |
|---|---|---|
| F-1 task source of workflow/branch/base | Accept | Adopt the critic's corrections 1–6: task.json is the source for workflow, branch, branch_mode, base_ref whenever `task` is given; X-02/X-04 always apply; overrides only mark launch arguments; `config.task.base` = base_ref when branch_mode `new`, else null; no task → nulls and task-dependent cross-field rules skipped; recorded-value label `task:<task.path>/task.json`; X-03 independent of base consistency with a synthetic task.json fixture. |
| F-2 resolveCommandArgv shape | Accept | `config.platform`; result `{ok:true, argv, cwd}` / `{ok:false, diagnostics}`; repository-relative cwd; unknown command ID → TypeError (API misuse). |
| F-3 must-contain wording | Accept | Add per-row must-contain table; path-defect classifier for relativePath and cwd anyOf; echo schema-valid, non-credential repository-relative paths and identifiers (S-11, X-05 known IDs). This narrows D-m/§5 redaction to free text that is not a valid path/identifier; contract §8 only forbids machine-local and credential-shaped echoes, so no user question. |
| F-4 Q1 promised test | Accept | Test writer owns: schema minus root `title`/`$comment` structurally equals the extracted schema minus the same members (pinned via provenance hash of the extracted bytes / committed copy of the stripped structure); both examples' LF-normalized sha256 equal provenance `extracted_sha256`. Coordinator verified: provenance hashes equal the raw LF bytes (`git ls-files --eol` shows i/lf w/lf; sha256 b8296cc2…, 0192e6e4…, schema be90dbae…). |
| F-5 `constructor` command ID | Accept | Prototype-key rule only for closed objects; own-property lookups; add the listed tests. |
| F-6 `$defs`, `default` | Accept | `$defs` allowed as container; hard-coded defaults with a drift test against schema `default` values (or read them) — planner chooses one. |
| F-7 projectFile option | Accept | Remove the option; file is always `<root>/kordrun.config.json`. |
| F-8 D-n wording | Accept (narrow) | Case-insensitive comparison only where contract or launcher already does: `HEAD` (contract) and main/master/default branch/remote HEAD default (`start-task.mjs:84-85` lowercases these). `refs/` and `<remote>/` prefixes and `protected_branches` compare exactly, as the contract states. Decision C-02 reworded accordingly. |
| F-9 nulls/conflicts outside project | Accept | null in machine-local/task values → error; duplicate machine-local file pointer → error (never last-wins); malformed entry/invalid pointer → error; unknown flag names → TypeError (API misuse). Tests for each. |
| F-10 default tier in applied_overrides | Accept | `default`-tier values appear only in `sources`, not `applied_overrides`; T-01/example (a) keep `[]`. Flag/env/file tiers are applied overrides (example e, k). |
| F-11 realpath/git isolation | Accept | `realpathSync.native`; distinct errors for missing git, safe.directory refusal, toplevel mismatch; tests isolate git config (`GIT_CONFIG_GLOBAL` empty file, `GIT_CONFIG_NOSYSTEM=1`); mutation snapshots taken with `GIT_OPTIONAL_LOCKS=0`. |
| F-12 defaultDataDir import | Accept | Local pure copy (required env/home, `windows`→`win32` mapping) plus a drift test against `defaultDataDir`; static check that `child_process` appears only in the default git adapter. |
| F-13 output prototypes | Accept | Outputs are plain objects (deep-frozen on success). |
| F-14 cheap coverage | Accept | C-07/C-07b load-part, C-13 load-part (root path with space, `'`, `[`, `]`, `$`, non-ASCII), H-04 field-set drift guard, E-xx labelled Dayflow-migration deferral. C-14: the `platforms.windows` variant is always checked by Windows rules regardless of load platform (contract §7 "the windows variant, or a base form resolved on Windows"); base forms only when platform is windows. |
| F-15 max_turns limit | Accept | Capped only by the resolved lower-layer value. |
| F-16 validate.mjs oracle | Accept | plugin/agents frontmatter is the only drift oracle. |
| F-17 AC-17 wording | Accept | "Existing assertions preserved; additions only." |
| F-18 control chars in pointers | Accept | Escape control characters in rendered pointer segments (e.g. `\u000a`); test. |
| F-19 stale shipped plugin text | Accept | Document as known limitation in docs/CONFIG_LOADER.md. |
| F-20 golden strings | Accept | Golden diagnostic strings for D-01 and X-07; scan resolution for temp root in `\` and `/` forms. |
| F-21 Windows CI budget | Accept | Fake git for table-driven cases; real repos only for integration cases. |
