# D018 — planner (W-planner, replacement runtime) — plan revision 4 (follow-up)

Task: docs/tasks/2026-12-05-config-loader, branch feat/2026-12-05-config-loader (PR #3, draft, not merged).
The session-1 planner runtime cannot be resumed from this conversation; you are a replacement instance of the
same logical worker. Plan revisions 1–3 (plan.md, agents/001-, 003-planner-*-result.md) are settled history: do
not reopen them. Read the exact follow-up request: docs/tasks/2026-12-05-config-loader/prompts/002.md.

Produce **plan revision 4**: a compact, bounded follow-up plan for exactly the three findings in prompts/002.md.
Read-only. Do not implement.

## Coordinator code map (verify, do not re-derive beyond what you need)

- `tools/workflow/config-loader.mjs`
  - `walkPath` (≈L338-364): `readdirSync` errors `ENOENT` and `ENOTDIR` both `break`, so an existing regular file
    used as an intermediate segment (`file.txt/tasks`) ends as kind `missing`. Callers: `checkPath` in
    `projectPhase` (≈L606-648; `tasks.root`/`tasks.scratch_dir` use `'directory-if-present'`, docs/procedures use
    `'file'`), task record read (≈L885), user-instruction evidence (≈L1004). `checkPath` already has an unused
    `describe` out-parameter that captures the walk.
  - Cross rule 6 (≈L1246-1255): `cross.scratch-in-root` compares strings only
    (`scratch === root || scratch.startsWith(root + '/')`). `inside(rootReal, real)` (≈L329) already provides a
    host-case-aware containment test.
  - Task record (≈L903-917): `branch` gets `BRANCH_PATTERN` plus `checkRef` (git check-ref-format
    `refs/heads/<name>`); `base_ref` only gets `BRANCH_PATTERN`. Project `tasks.new_task.base` uses `checkRef` with
    noun `base ref` (≈L590). `config.task.base` exposes `base_ref` only for `branch_mode: new` (≈L1316).
    `start-task.mjs` (≈L100-120) records `base_ref` for every branch mode (local ref / remote ref / base).
  - Git allowlist `gitAllowed` (≈L119-131): `check-ref-format` with one `refs/heads/...` argument is already
    allowed; no new git command or network access is permitted.
- Tests: `tests/config-loader.test.mjs` (existing cases S-08, S-11 "tasks.root and scratch_dir need not exist",
  P-10 link cases, D-h task.record cases, S-10 refs); fixtures `tests/config-fixtures.mjs` (`tryLink` returns a skip
  reason only on EPERM; `makeTask`, `fakeGit`, `refNameValid`, `ALLOWED_GIT`, `initRepository`).
- Docs: `docs/CONFIG_LOADER.md` (codes list ≈L80-87; "neither needs to exist" ≈L83).

## Settle in the plan

1. Goal, exclusions (from prompts/002.md: no consumer migration, plugin/collector update, optimizations,
   publishing or merge), and acceptance criteria FU-AC-n, each with the regression that must **fail before** the
   fix and pass after.
2. Finding 1: how resolved paths are computed (deepest existing ancestor's real path + remaining lexical
   segments), how both `tasks.root` and `tasks.scratch_dir` are resolved (either may be a link or missing), that the
   lexical rule stays, the diagnostic (code/text; whether the message says the alias resolves inside), behaviour
   for `tasks.root` = `.` if the schema allows it (check the schema; state whether resolved containment changes any
   currently-valid configuration), and that repository-containment (`path.outside-repository`) is unchanged.
3. Finding 2: the new walk outcome for an existing non-directory intermediate segment, its diagnostic for
   `tasks.root` / `tasks.scratch_dir` (code, detail, text), and the deliberate behaviour for `'file'` paths, the
   task-record and evidence callers (keep or change, with reason). No raw filesystem error may escape.
4. Finding 3: `base_ref` validated with the same `checkRef` rule as the project base; diagnostic location and text
   (`task.record` at `/base_ref`, mirroring `branch`), unexpected git status → `git.unverifiable`; which branch
   modes are validated (decide using what start-task records), and that `config.task.base` behaviour is unchanged.
5. Test design: platform links (junction on Windows, `dir` symlink on Linux) for scratch alias equal to the root
   and inside it, plus a missing descendant under the alias; truthful skips only where the platform refuses; the
   cases for ENOTDIR on both fields; a genuinely absent directory with valid ancestors stays accepted; `base_ref`
   invalid (e.g. `origin/invalid.lock`) and valid cases; allowlist assertion still holds.
6. Ownership and sequencing. Proposed (confirm or correct): test writer first writes the regressions in
   `tests/config-loader.test.mjs` (and `tests/config-fixtures.mjs` only if needed) and proves they fail on the
   unfixed loader; then the implementer owns `tools/workflow/config-loader.mjs` and makes them pass; docs
   (`docs/CONFIG_LOADER.md`, only if behaviour text changes) via the docs drafter in the verification wave.
7. Checks: focused `node --test tests/config-loader.test.mjs` during development; one full `npm run check`
   on the stable snapshot.

Keep it short (target ≤ 120 lines). List any material question for the user only if it truly blocks; otherwise
recommend and proceed.
