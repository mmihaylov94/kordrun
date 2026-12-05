<!-- Coordinator note: actual final report of D009 (runtime a0f860c0249e6208a), saved verbatim. -->

I've finished the D006 assignment. One existing test now fails because of my packaging change, and I can't fix it within my ownership. Implementer B's `delivery-context` and `ci-readiness` mains run through my wiring from a scratch repository.

**Blocker for the coordinator:** `tests/plugin.test.mjs:56-61`, "artifact identity ignores checkout CRLF differences…", fails with ENOENT on `command-render.mjs`. The test copies a hardcoded list of runtime files into a temporary source tree, and `runtimeFiles` now also has to include the four new modules (AC14). Adding `'command-render.mjs','verification.mjs','delivery.mjs','ci-readiness.mjs'` to that list should fix it. I'm not allowed to edit existing tests.

## Changed files
- New: `tools/workflow/command-render.mjs`, `tools/workflow/verification.mjs`
- Modified: `tools/workflow/plugin-runtime.mjs`, `tools/workflow/task-record.mjs` (`openItems` export only), `tools/workflow/project-context.mjs`, `scripts/plugin-package.mjs`, `package.json`, `plugin/skills/test/SKILL.md`
- In `project-context.mjs`, `UNMIGRATED` lost the CI-readiness item. The commands item now reads "configured commands are never executed by the runtime; verify select only renders them for the agent's permission-checked shell tool". All undelivered items are kept.

## Interface
**`command-render.mjs`**
- Exports: `SHELLS`, `PLATFORMS`, `quotePowerShell(text)`, `quotePosix(text)`, `nativeCwd({repositoryRoot, cwd, platform, shell})`, `renderCommand({argv, cwd, repositoryRoot, platform, shell})`.
- Errors are a `TypeError` with `code: 'ERR_KORDRUN_RENDER'`.
- The PowerShell line is exactly the R3.3 form.

**`verification.mjs`**
- `verifyMain(args, deps)` and `checkEvidence(taskPath, file, deps, {configuration})` both resolve to `{output, exitCode}`. Exit 3 is returned for `config-changed-unresolved`; other preconditions are thrown by `taskConfiguration`.
- Also exported: `validateDecisions`, `computeSelection`, `leakPointers`, `evidenceShapeDiagnostics`, `configurationReference`, `evidenceSha256`, `argvSha256`.
- Commands are rendered only from `resolveCommandArgv(configuration.config, …)`, never from resolution evidence.

**`plugin-runtime.mjs`**
- New exports: `taskConfiguration(root, taskPath, {allowBranchMismatch})`, `preconditionError(code, message, details)`, `listBranchTasks(root, {branch, tasksRoot, exclude})`, `readTaskFile(root, taskPath, rel, {maxBytes})`, `taskFileExists(root, taskPath, rel)`.
- `deps` contains `root, cwd, taskConfiguration, listBranchTasks, git, preconditionError, readTaskFile, taskFileExists, manifest, compareManifests, validateManifest, changedSources, checkVerification`.
- A thrown precondition is printed as `kordrun-precondition` JSON on stdout with exit 3.
- Help text is updated. Existing commands keep their messages and exit codes.

**`task-record.mjs`**: `openItems(root, taskPath, {tasksRoot})` returns `{items, reconciled, source, sequence}`.

## Deviations (for B and the test writer)
1. **Root bound in `deps`:** the exported `readTaskFile` and `taskFileExists` take `root` first. Inside `deps` they are bound to the R3.4 signatures.
2. **Extra selection field:** each selection command also has `extra_verification: boolean`.
3. **Extra outputs:** select prints `warnings[]`; check also prints `configured` and `evidence_path`; `content_delta` includes the before and after fingerprints.
4. **Extra `deps` entries:** `cwd`, `validateManifest`, `changedSources` and `preconditionError`, so `verification.mjs` imports neither `project-context` nor `child_process`.
5. **PowerShell quoting:** the typographic single quotes U+2018–U+201B are doubled as well as `'`, because PowerShell treats them as quotes. ASCII golden strings are unaffected.
6. **Usage errors** exit 2 (`kordrun-diagnostics`).
7. **`platform-differs`** is also reported when the referenced resolution's platform differs from the evidence platform.
8. **`config-uncommitted` comes first:** an uncommitted config edit returns `config-uncommitted` (exit 3) before any changed-resolution check.
9. **`listBranchTasks` skip:** a `task.json` that cannot be parsed is skipped, because its branch can't be known.
10. **`taskFileExists`** returns false for links and invalid paths instead of throwing.

## Checks
- **Scoped suites** (`node --test` on config-runtime, plugin, package and workflow): the only failures were the two below. My `tail` cut off the totals lines, so I can't quote pass counts.
  - The CRLF test above.
  - `tests/package.test.mjs`, which asserts that it runs under `npm test`. `npm run test:package` passes (1/1).
- **Scratch smoke** (`.kordrun/a-smoke.test.mjs`, 2/2 pass):
  - `verify context`/`select`/`check` on a configured task: current and passed, exit 0.
  - Reuse validation passes; content delta exits 1; `config-newer-record` after resume exits 1.
  - Leak forms (root, `d:/`) exit 2; bad decisions exit 2.
  - Changed config exits 3 with its sources; wrong branch exits 3.
  - Bootstrap task prints `configured:false`.
  - `delivery-context` exits 1 (problems, since the fixture remote is a local path).
  - `ci-readiness` on the real gh samples gives `blocked` (exit 1), with verification evidence checked through `checkVerification`; an invalid bundle exits 2.
- **Local real-shell probe** (`.kordrun/a-probe.mjs`, harmless `node` commands):
  - Exit status 7 is preserved in both Windows PowerShell 5.1 and Git Bash.
  - Literal arguments survive in both, including a cwd containing `'`, `[`, `$`, `ü` and `’`.
  - A missing cwd gives 1 and nothing runs.
  - A missing program gives 1 in PowerShell and 127 in Git Bash.
  - pwsh and Linux were not run.
- `node --check` passes on my modules. Neither new module contains `child_process`. The hook path gains no new static imports; the new modules load only through `import()` inside their commands.

## Known limitations
- Results in evidence are reported by the runner; nothing proves the commands ran.
- `argv_sha256` hashes the referenced resolution's effective argv, as the spec says. Across platforms this can differ from the argv actually rendered; this is flagged as `platform-differs`, not prevented.
- The leak scan's generic drive-letter pattern rejects any prose containing `X:/` (R11).
- I did not run the new test files or `npm run check`, as instructed.
