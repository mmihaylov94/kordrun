# D023 — test writer (W-test-writer, resume of D021 runtime) — correct one FU-AC-8 input

The implementer's focused run (docs/tasks/2026-12-05-config-loader/agents/022-implementer-followup-result.md,
raw log docs/tasks/2026-12-05-config-loader/evidence/013-fu-implementer-run.log) has one failure:
`FU-AC-8 (fails before) the same base_ref rule applies to every branch mode`, new-mode case `origin/bad..ref`.
That value never reaches git: the pre-existing shape check `BRANCH_PATTERN` rejects `..` with
`field 'base_ref' is invalid` (still `task.record` at `/base_ref`). Coordinator decision C-16: the settled
interface stands; correct the test input.

Replace that case's input with one that passes `BRANCH_PATTERN` but that git rejects — use `origin/feat.`
(coordinator verified `git check-ref-format refs/heads/origin/feat.` exits 1) — keeping the same assertions.
Make sure the fake (`refNameValid`) also rejects it; if not, report rather than change fixture semantics silently.
Edit only that case in `tests/config-loader.test.mjs`. Then run only `node --test tests/config-loader.test.mjs`,
save the full output to `.kordrun/fu-green-2.log`, and report totals, failures and skips (with reasons).
