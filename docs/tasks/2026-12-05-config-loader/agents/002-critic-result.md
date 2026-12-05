# D002 plan critic result (verbatim report)

---

# D002 plan critique: 2026-12-05-config-loader, plan revision 2

I made one read-only pass. I read AGENTS.md and CLAUDE.md, the task files (prompts/001.md, plan.md, agents/001-planner-result.md, clarifications.md, decisions.md, task.json), the contract, the schema, VALIDATION_CASES.md, both examples, and the code the plan cites: start-task.mjs, plugin-runtime.mjs, audit-store.mjs, agent-audit.mjs (imports and line 325), task-record.mjs:128-141, validate.mjs:1-50, scripts/plugin-package.mjs, scripts/pack.mjs, tests/package.test.mjs, tests/plugin.test.mjs, package.json, workflow-tools.yml and the plugin/agents frontmatter. I ran no commands.

In the evidence below, "P:n" means agents/001-planner-result.md line n.

**No blockers.** The plan respects the request's main boundaries:
- no command execution and no repository mutation;
- explicit root and platform;
- no partial configuration;
- no invented machine-local format or variable rename;
- no dependency;
- `private: true` kept;
- plugin digest unchanged.

The cited code supports the plan's claims except where noted below. Five findings are major and should be settled before the implementer and test writer start in parallel.

## Major

**F-1. Where the task's workflow, branch and base come from is not defined (interface gap; weakens a contract rule).**
- Evidence:
  - `config.task` is `{workflow, branch, base, delivery_mode, extra_verification}` (P:113).
  - D-h reads only `branch_mode` from task.json and checks `/task/*` override values against task.json (P:58, P:61). The remote-HEAD lookup runs "only when a task branch is supplied" (P:52).
  - In practice the launcher derives the branch itself unless `--branch` is given (start-task.mjs:60) and records the result in task.json (start-task.mjs:163-168). Most tasks therefore have no `/task/branch` launch-argument entry.
  - The contract requires the cross-field rules to hold for the task's fixed branch and workflow, even when the configuration changes later (contract:185, e.g. a changed `branch_prefixes.bug`), and worked example (a) includes the derived branch (contract:207).
- Consequences:
  - The plan does not say whether X-02 and X-04 run against task.json's recorded `workflow`/`branch` when no override entry exists.
  - It does not say what `config.task` holds when `task` is undefined.
  - It does not say which source label a cross-field diagnostic uses for a recorded but non-argument branch.
  - X-03 can only be reached with a synthetic task.json. The launcher refuses `--base` when a branch is reused (start-task.mjs:96-97). For a realistic existing-local task.json, `base_ref` is `refs/heads/<branch>` (start-task.mjs:102), so D-h's consistency check would fire `task.evidence-mismatch` and cascade suppression would hide X-03.
- Correction: state the following in section 4.
  1. When `task` is given, `workflow`, `branch`, `branch_mode` and `base_ref` always come from task.json, and X-02/X-04 always apply to them.
  2. Override entries only record which of those values were launch arguments.
  3. `config.task.base` is `base_ref` when `branch_mode` is `new`, else null.
  4. When `task` is undefined, `workflow`, `branch` and `base` are null and the task-dependent cross-field rules are skipped.
  5. Fix the label for recorded values (suggested: `task:<task.path>/task.json`).
  6. Run X-03 independently of base consistency, and give the test writer an explicit synthetic task.json fixture for it.

**F-2. The `resolveCommandArgv` interface is incomplete, which blocks parallel C-11 tests.**
- Evidence: P:83 gives no return value or error shape. The `config` contents (P:111-116) do not include the target platform, yet checking appended elements needs it: the Windows `"` and trailing-`\` rule and the batch rule (P:174, AC-7 P:240, C-11 VALIDATION_CASES:111).
- Correction:
  - Add `platform` to `config`.
  - Fix the result as `{ ok: true, argv, cwd } | { ok: false, diagnostics }`, using the same diagnostic object and codes `arg.extra-not-allowed` and `arg.*`. Alternatively, define a thrown error type.
  - Say whether `cwd` is repository-relative (recommended, since rendering is excluded).
  - Unknown `commandId`: decide between a TypeError and a diagnostic.

**F-3. The plan weakens the oracle's "must contain" column and contradicts S-11.**
- Evidence:
  - Wording assertions are limited to about ten substrings (P:124).
  - Free-text values, including paths, are never echoed (P:154).
  - VALIDATION_CASES requires specific content:
    - S-11: "with the pointer and path" (:57)
    - P-01 to P-06: "absolute or drive letter", "backslash; fix: use /", "dot segment", "empty path or segment", "trailing slash", "control character" (:75-80)
    - S-03: the `delivery` fix (:49)
    - R-01 and R-03: fix texts (:63, :65)
    - C-08 and C-10: reasons and fixes (:106, :108)
    - X-05: "known ids" (:162)
    - K-01: fix text (:183)
  - AT-01 asks for "pointer, layer and wording" (:275).
  - The contract example needs a classified path defect, "path contains '..'" (contract:171). `relativePath` is a single regex (schema:152), and the code list has no code for anyOf branches that are not `required` (`cwd` at schema:155, `propertyNames` at schema:73; P:123).
- Correction:
  1. Add a per-row must-contain table to section 8 (or the test oracle) covering at least the rows above.
  2. Require a path-defect classifier for `relativePath` failures, also used for the `cwd` anyOf. Fix the codes: `schema.pattern` with a classified problem, and `schema.property-name` for map keys.
  3. Allow echoing repository-relative paths that are valid against the schema and not credential-shaped (needed for S-11), or record the deviation and ask.
  4. X-05 should list the known command IDs, which are identifiers and safe to echo.

**F-4. The test promised in the user's Q1 answer has no AC and no owner.**
- Evidence: the option the user chose says "A test checks the keywords stay the same. The examples stay byte-identical" (clarifications.md:17-19). Plan rev 2 restates the promise (plan.md:14-15), but AC-4 only checks that the keyword allowlist fails closed (P:231). Nothing checks that the schema is unchanged apart from the two annotations, or that the examples are unchanged.
- Correction: add an AC owned by the test writer:
  1. Parse the schema, delete the root `title` and `$comment`, and compare it structurally with a pinned copy (or hash) of the extracted schema with the same two members removed.
  2. Assert both examples' hashes equal `extracted_sha256` in provenance/dayflow-extraction.json:191-200. First check which newline form those hashes used; Windows checkouts with autocrlf would otherwise fail.

**F-5. AC-2 would reject a valid command ID.**
- Evidence: AC-2 says "`__proto__` and `constructor` keys are … reported as unknown keys" (P:229). But `constructor` matches the ID pattern (schema:148), and `commands` is an open, key-gated map (schema:73), so `commands.constructor` is a valid command.
- Correction:
  - Limit that rule to closed objects.
  - Add tests: `commands.constructor` is valid; `verification.rules[].commands: ["constructor"]` with no such command and `/task/extra_verification: ["constructor"]` are reference errors (own-property lookup only); `agents.profiles.constructor` is an unknown key.

## Minor

**F-6. The keyword allowlist misses `$defs`, and schema `default` is handled inconsistently.**
- The supported and ignored lists (P:36-37) omit `$defs`, which the schema uses (schema:145). AC-4's "the committed schema passes it" would fail as written.
- `default` is listed as an ignored annotation, yet P:171 relies on "schema defaults".
- Correction: allow `$defs` as a container. Either read `default` from the schema, or hard-code the values and add a drift test against the schema's `default` values (schema:31, 36, 53-54, 78, 106, 111, 140-141, 156, 203).

**F-7. The `projectFile` override goes beyond scope.**
- The request fixes the filename at the repository root (prompts/001.md:13; contract:19). D-l and P:90 add a configurable path relative to the repository.
- D-05's "set its name" fix does not require this, and fixtures can write `kordrun.config.json` directly.
- Correction: remove the option, or restrict it to the basename `kordrun.config.json` at the root.

**F-8. D-n is a stricter new rule, not a mirror of the launcher.**
- C-02 cites start-task.mjs:54,84-85 (decisions.md:14-15). But line 54's `/^(refs|origin)\//` is case-sensitive, and the launcher has no protected branches.
- The contract makes only `HEAD` case-insensitive (contract:45, :141).
- Correction: reword C-02 and plan.md:16-17 to say D-n deliberately refuses more names than the contract. Keep it in the contract's "Implementation decisions" list, or limit case-insensitivity to what the contract states.

**F-9. Null values and conflicting entries outside the project layer are unspecified.**
- O-04 covers `null` "in any layer" (VALIDATION_CASES:128), but it maps only to AC-4, AC-8 and AC-9 (P:281), and AC-9 and AC-10 have no null cases.
- The request says "reject … conflicting values" (prompts/001.md:25). The plan does not say what happens with two machine-local file entries for the same pointer, malformed entries (non-string pointer, invalid RFC 6901 escape) or unknown flag names (P:92-94).
- Correction: make these errors (or TypeErrors for API misuse), never last-wins, and add tests for each.

**F-10. Whether default-tier machine values count as applied overrides is ambiguous.**
- Example (a) and T-01 require `applied_overrides: []` (contract:207; VALIDATION_CASES:140), while M-01 records the `default` label (:129).
- Correction: state whether `default` values appear in `applied_overrides` or only in `sources`, and align the T-01 fixture with that choice.

**F-11. Windows path identity and git test isolation.**
- D-e compares "real paths" (P:45). Use `realpathSync.native`, as `canonicalPath` already does (audit-store.mjs:24-27). The JS `realpathSync` does not expand 8.3 short names or normalise case, so it can reject a legitimate root.
- Missing git, `safe.directory` refusal and a mismatched toplevel should give distinct errors, not one misleading TypeError.
- Check-ignore results (S-08, P:49) depend on the host's global and system git config, such as `core.excludesFile`. Tests using real git should inject a git adapter with `GIT_CONFIG_GLOBAL` pointing to an empty file and `GIT_CONFIG_NOSYSTEM=1`.
- AC-15 (P:259): the test's own `git status` can rewrite `.git/index`. Take snapshots under `GIT_OPTIONAL_LOCKS=0`, or snapshot after `status`.

**F-12. Problems with the `defaultMachineLocal` / `defaultDataDir` dependency.**
- `defaultDataDir` defaults `env` to `process.env`, `platform` to `process.platform` and `home` to `homedir()`, and expects the value `win32` (audit-store.mjs:43). It is used at P:53 and P:79.
- So an omitted argument silently reads the host. AC-1's static scan (P:222) would not catch this, because the fallback lives in audit-store.mjs.
- audit-store.mjs also imports agent-audit.mjs (audit-store.mjs:13), which imports `child_process` spawn and `http` (agent-audit.mjs:4,6). That undermines a static no-spawn argument (AT-12, VALIDATION_CASES:286).
- Correction: make `env` and `home` required and map `windows` to `win32`. Prefer a local pure copy plus a drift test against `defaultDataDir`, or a lazy import used only in the helper. Add the cheap AT-12 static check: `child_process` appears only in the default git adapter.

**F-13. The prototype of output objects is not specified.**
- The parser produces null-prototype objects (P:132). If those reach `config`, `resolution` or diagnostics, the test writer's `assert.deepStrictEqual` against plain objects fails.
- Correction: say outputs are plain objects, or null-prototype throughout.

**F-14. Coverage that is cheap now but is deferred or left unclear.**
- C-07 and C-07b, loader part (VALIDATION_CASES:104-105): elements such as `$HOME`, `$(x)`, backticks, `;`, `&&` (non-batch target), a leading `-` and `x'; echo hi; '` must load with no error or warning.
- C-13, loader part (:113): load from a root whose path contains a space, `'`, `[`, `]`, `$` or non-ASCII characters.
- H-04, the field-set drift guard: AT-14 says it is "committed with the loader" (:288).
- E-xx needs the Dayflow repository; label it explicitly as a Dayflow-migration deferral (P:294).
- C-14 ambiguity: should a `platforms.windows` variant be checked against Windows rules when loading for linux? The contract says "the `windows` variant, or a base form resolved on Windows" (contract:156). The plan checks only when the platform is windows (P:174), and AC-7's "accepted on linux" (P:240) reads either way. Decide which, and test it.

**F-15. The shared limit for task `max_turns` is undefined.**
- The task table says the cap is "the resolved lower-layer value and the shared limit" (P:184), but `limits` defines only concurrency (P:166).
- Correction: state that `max_turns` is capped only by the resolved lower layers, or name the limit.

**F-16. The validate.mjs drift oracle cannot be imported.**
- The `profiles` table is a local constant inside `validate()` (validate.mjs:10-15), and the file is off-limits (P:215). The drift test at P:43 and AC-8 (P:243) would have to scrape source text.
- Correction: use the plugin frontmatter as the only oracle, or explicitly allow a text scrape.

**F-17. AC-17's wording conflicts with ownership.**
- AC-17 says "all existing tests pass unchanged" (P:261), but the test writer changes tests/package.test.mjs (P:212).
- Correction: reword to "existing assertions preserved; additions only".

**F-18. Control characters in keys can inject fake diagnostic lines.**
- A JSON key containing an escaped newline (e.g. `"x\nkordrun.config.json:/a: …"`) ends up in a pointer and therefore in `message`. RFC 6901 escaping covers only `~` and `/`.
- Correction: escape or redact control characters in pointer segments when rendering, and add a test.

**F-19. Some shipped text becomes stale and is left that way on purpose.**
- plugin-runtime.mjs:2 and :72 ("implement the configuration loader…") and plugin/docs/WORKFLOW.md:4-5 cannot change without changing the plugin digest (AC-17).
- Correction: record this as a known limitation in docs/CONFIG_LOADER.md so the AC-19 review does not flag it.

**F-20. Cross-host determinism needs golden strings.**
- "Byte-identical across Linux and Windows hosts" (P:156) can only be checked with literal expected output.
- Correction: commit golden strings for D-01 and X-07. In AC-14 (P:256), scan `resolution` for the temporary root in both `\` and `/` forms.

**F-21. Windows CI time budget.**
- The job timeout is 15 minutes (workflow-tools.yml:23), and git process spawns are slow on Windows.
- Correction: use the recording fake git for table-driven cases, and real temporary repositories only for integration cases (both examples, containment, check-ignore, the package smoke test).

## Checked and found accurate

These plan claims match the code:
- Plugin digest inputs: the `plugin/**` allowlist plus the 7 runtime files (plugin-package.mjs:11, :42, :45). New `tools/workflow` modules do not affect the digest, and the upgrade refusal is at :85.
- Packaging: `files` already covers `tools/workflow/*.mjs` and `docs/workflow-config/`; the defaults JSON needs the explicit entry the plan gives (package.json:11-23).
- The bootstrap refusal tests exist (tests/plugin.test.mjs:92, :97).
- The check-ignore probe form matches plugin-runtime.mjs:64.
- Empty environment value counts as unset (agent-audit.mjs:325).
- The hash keeps the BOM and normalises CRLF (task-record.mjs:13, :140).
- Profile values match plugin/agents/*.md.
- Every schema pattern is valid under the `u` flag. The planner's open question about `\-` inside a character class is resolved: it is allowed in Unicode mode.
