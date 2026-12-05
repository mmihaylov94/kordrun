# D021 — test writer (W-test-writer, replacement runtime) — failing regressions for the follow-up

Task: docs/tasks/2026-12-05-config-loader (branch feat/2026-12-05-config-loader, PR #3). Session-1 runtime cannot
be resumed; you are a replacement instance of the same logical worker.

Read: plan revision 4 = docs/tasks/2026-12-05-config-loader/agents/018-planner-followup-result.md, corrected by
docs/tasks/2026-12-05-config-loader/reviews/004-followup-plan-dispositions.md (authoritative where they differ).
Request: docs/tasks/2026-12-05-config-loader/prompts/002.md.

## Ownership
- Write: `tests/config-loader.test.mjs`; `tests/config-fixtures.mjs` only if a shared helper is clearly needed.
- Do NOT edit `tools/workflow/config-loader.mjs` (the implementer fixes it after you) or any docs/audit file.

## Settled interface (the implementer will match exactly)
- Finding 2: `tasks.root` / `tasks.scratch_dir` with an existing non-directory intermediate segment →
  code `path.not-directory`, `detail: 'ancestor'`, pointer of the field,
  problem `path '<value>' cannot be a directory because '<at>' exists and is not a directory` (`<at>` = the
  repository-relative existing prefix, e.g. `file.txt`; both echoed), expected
  `a directory (it need not exist yet) whose existing ancestors are directories`,
  fix `rename the file or choose another directory`. Direct case (`afile.txt`) unchanged (`detail: null`).
  Docs/procedure paths and command `cwd` under a file ancestor stay `path.missing`.
  A link leaving the repository still wins (`path.outside-repository`), dangling links stay unresolvable.
- Finding 1: `cross.scratch-in-root` at `/tasks/scratch_dir`, related `/tasks/root`. Lexical matches unchanged
  (`detail: null`, existing text). A match found only through resolved paths: `detail: 'resolved'`, problem
  `tasks.scratch_dir '<s>' resolves to a location equal to or inside tasks.root '<r>' (kordrun.config.json:/tasks/scratch_dir and kordrun.config.json:/tasks/root, project)`,
  expected/fix as the lexical diagnostic. Resolved comparison only when either walk crossed a link (F-2a).
- Finding 3: task.json `base_ref` (all branch modes) checked via the allowlisted `check-ref-format refs/heads/<base_ref>`:
  status 1 → `task.record` at `/base_ref` (source `task:<path>/task.json`), problem
  `base_ref '<x>' is rejected by git check-ref-format`, expected `a name accepted by git check-ref-format`;
  other status → `git.unverifiable` at `/base_ref`. ok:false and config null in both cases.

## Required tests (prefix `FU-`), per FU-AC-1…11 and dispositions F-1, F-2, F-4, F-5, F-7
- Links: `tryLink(absTarget, alias, win32 ? 'junction' : 'dir')`; target created **before** linking; skip with
  `t.skip(made.reason)` only on its EPERM result. Use your own fresh temp root per link test; alias ignored via
  `fakeGit({ ignored: [...] })` (check the fixture API).
- FU-AC-1/2/3 resolved scratch (equal, inside, missing descendant under alias, root itself an alias); FU-AC-4 locks
  (alias to a dir outside root accepted; `escape-dir/secret.md/tasks` and `escape-dir/secret.md/s` stay
  `path.outside-repository`); F-2a lock: case-variant missing paths without links accepted on every host.
- FU-AC-5 ancestor file for both fields (incl. deeper `file.txt/a/b`), FU-AC-6 absent dirs with valid ancestors
  accepted, FU-AC-7 docs/cwd under file ancestor stay `path.missing`.
- FU-AC-8 `origin/invalid.lock` (new) and `refs/heads/feat/x.lock` (existing-local, assert config null);
  FU-AC-9 `origin/unverifiable-base` with a wrapper adapter returning 128 only for that ref → exactly one
  `git.unverifiable`, at `/base_ref`, none at `/tasks/new_task/base`; FU-AC-10 accepted bases `origin/main`,
  `prepared-base`, `refs/heads/feat/x`, `refs/remotes/origin/feat/x`, `HEAD`, `v1.2.3`, a 40-hex SHA, with
  `config.task.base` = value for new and null for existing modes; required real-git agreement row (existing test near
  L2194) covering `origin/invalid.lock` rejected and `HEAD`, a SHA, `refs/remotes/origin/feat/x` accepted;
  FU-AC-11 `assertGitAllowlisted` on recorded calls.
- F-4 redaction regressions: credential-shaped ancestor file name, resolved scratch through a link, and
  `base_ref` `<cred>.lock` — the credential never appears; `<redacted>` does.
- Make `refNameValid` (fixtures) agree with git for any new inputs if needed.

## RED proof (required)
Run only `node --test tests/config-loader.test.mjs` on the unfixed loader, save the full output to
`.kordrun/fu-red.log` (ignored scratch), and report: totals, each FU test expected to fail and its actual failure
reason, every lock that passes, and any skip with its reason. Do not run `npm run check`. Do not weaken assertions.
Report changed files and any interface ambiguity you found.
