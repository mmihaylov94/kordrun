# D022 — implementer (W-implementer, replacement runtime) — fix the three follow-up findings

Task: docs/tasks/2026-12-05-config-loader (branch feat/2026-12-05-config-loader, PR #3). Session-1 runtime cannot
be resumed; you are a replacement instance of the same logical worker.

Read: plan revision 4 = docs/tasks/2026-12-05-config-loader/agents/018-planner-followup-result.md, corrected by
docs/tasks/2026-12-05-config-loader/reviews/004-followup-plan-dispositions.md (authoritative where they differ).
The settled diagnostic interface is in docs/tasks/2026-12-05-config-loader/agents/021-test-writer-followup-prompt.md
("Settled interface"). The test writer's report (RED evidence, any interface notes):
docs/tasks/2026-12-05-config-loader/agents/021-test-writer-followup-result.md.

## Ownership
- Write only `tools/workflow/config-loader.mjs`. Do not edit tests, fixtures, docs or audit files. If a test looks
  wrong, report it with evidence instead of changing it.

## Required changes
1. `walkPath`: in the readdir `catch`, record the error and `break` (do not classify there). After the existing
   real-path + `inside()` check succeeds (outside/unresolvable keep precedence), classify a readdir failure at
   depth > 0: `statSync(current)` not a directory → `{ kind: 'ancestor-not-directory', at: <repo-relative existing
   prefix> }` regardless of errno; stat ENOENT → `missing`; other → `unresolvable(original readdir error)`.
   Return `resolved` (real path of deepest existing entry + remaining segments; `join(rootReal, ...parts)` at depth
   0) and `linked` (resolved prefix differs exactly from `join(rootReal, ...existing segments)`) for dir/file/other/
   missing. No raw filesystem error may escape.
2. `checkPath`: `'directory-if-present'` + `ancestor-not-directory` → `path.not-directory`, `detail: 'ancestor'`,
   exact settled text with `echo()` on value and `at`. `'file'` paths and command `cwd` treat it as `path.missing`
   (explicit branches). Task-record and evidence callers keep their current outcomes. Store the walks for
   `tasks.root` and `tasks.scratch_dir` on `state` (the existing `describe` holder).
3. Rule 6: keep the lexical test and text (`detail: null`). Otherwise, when either stored walk is `linked`, flag if
   `inside(rootResolved, scratchResolved)` with `detail: 'resolved'` and the settled text. Same suppression as today.
4. Task record: after `branch`, if `fields.base_ref` passed `BRANCH_PATTERN`, `checkRef(state, fields.base_ref)`;
   `bad` → `task.record` at `/base_ref` with settled text; other → `git.unverifiable` at `/base_ref`; both set
   `valid = false`. `config.task.base` unchanged.
5. No new git command, no change to `gitAllowed`, no network, no process execution beyond the adapter.

## Verification
Run only `node --test tests/config-loader.test.mjs` (focused) until green; save the final output to
`.kordrun/fu-green.log`. Do not run `npm run check` (the coordinator runs one full check on the stable snapshot).
Report: changes by function, focused totals (pass/fail/skip with skip reasons), and limitations.
