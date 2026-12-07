<!-- Coordinator note: the code reviewer's final report for D019 (docs closure), as returned. -->

The docs gate is not closed. One blocker and three should-fix items remain; all are wording or evidence fixes in the two docs files.

I couldn't run `git diff`, so I reviewed the current text of the changed sections against evidence 007-011: USER_WORKFLOWS lines 50-68 and 107-108, and roadmap line 4, line 104, line 106 and rows 3-14 (lines 112-123).

## Blocker

**B-1. Roadmap row 12 (line 121) claims cleanup was done, but nothing records it.** The row lists "cleanup guard and logout (AC-29)" with status `delivered (live-checked)`.
- `011-isolation.md:4` says the after-snapshot was taken "after the last run, before cleanup".
- `007-identity-install.md:4` only says the run root will be "deleted at cleanup".
- No evidence file or audit file records:
  - stopping the isolated VS Code processes;
  - `claude auth logout` with the temporary home;
  - the guarded deletion of the run root;
  - the path-length check;
  - hashes taken after cleanup.
- **Fix:** record the cleanup, in a new evidence file or a section of 011, or set the AC-29 part to `pending: cleanup evidence`.

## Should-fix

**S-1. The terminal bug and follow-up runs don't say which loader they used.** This affects USER_WORKFLOWS lines 61-63, row 8 (line 117) and row 10 (line 119). Per 008:6-14, those runs loaded the installed copy with `--plugin-dir`, which shows as `kordrun@inline`, using the signed-in default home. Only the `/kordrun:task` run went through the user-scope install (`kordrun@skills-dir`). Decisions M2 and M3 require the label "installed bytes, inline loader". Row 8 says only "with the installed bytes", and row 10 and USER_WORKFLOWS don't mention the loader at all. **Fix:** add "inline loader (`--plugin-dir`, `kordrun@inline`)" to those three places.

**S-2. Row 12 leaves out writes the plan said to report.** The default-home terminal runs added 3 folders under `~/.claude/projects` (011:14). They were announced in advance, but AC-20 and M3 say such writes are "reported, not claimed isolated". AC-20 also named a possibly updated `~/.claude.json`, which 011 doesn't measure. As written, the status suggests only two deviations. **Fix:** mention the 3 transcript folders as known writes, and say `~/.claude.json` was not measured.

**S-3. Row 12's status is not a declared value.** It reads "delivered (live-checked), with the two recorded deviations", which is not one of the values declared at line 106. **Fix:** use `delivered (live-checked)` and keep the deviations in the evidence column, where they already appear.

## Nits

- **USER_WORKFLOWS line 60, "live acceptance passed":** suggest "the live runs below passed; isolation deviations are in roadmap row 12".
- **Row 12, "was removed when the isolated VS Code started":** 011:25-28 bases this on timing and known VS Code behaviour. "Most likely removed by" would be more exact.
- **Row 7 (line 116):** AC-14's `claude plugin details` was not recorded for the candidate. The AC-26 init event shows the seven Kordrun agents and the `SessionStart` hook (010:779-800); either say that this stood in for it, or run `details`.

## Your specific questions
- **Entry points per client:** correct apart from S-1. Terminal ran `/kordrun:bug`, follow-up in the same and a fresh session, and `/kordrun:task` through the user-scope install. VS Code ran a fresh `/kordrun:task` pasted as one message. "Not exercised" correctly lists the interactive terminal paste, and `/kordrun:bug` and `/kordrun:follow-up` in VS Code (008, 009:35).
- **One plugin in VS Code:** row 7 says it is inferred because `/plugin` was not observed, which matches 009:22-23.
- **The two isolation deviations:** described accurately, including the timing and that the `settings.json` cause was not determined (011:19-28).
- **Hosted CI:** row 14 is `pending:`. Line 4, line 104 and USER_WORKFLOWS lines 67-68 claim no hosted result.
- **Statuses:** rows 3-11 use declared values. Row 13's `delivered (docs-reviewed)` is now declared at line 106, which fixes my earlier nit 6. Row 14 is `pending:`. Only row 12 is off (S-3).
- **Links:** all resolve. That covers the evidence directory from both files, evidence files 007-011, and `agents/018-reviewer-closure-result.md`.

**Other facts checked and correct:**
- CLI, VS Code, extension and bundled CLI versions, and the Node versions.
- The Windows/WSL identity results.
- The candidate is described as built from a fresh clone of the freeze commit `d623011`, without claiming that commit was pushed (consistent with C-06).
- USER_WORKFLOWS lines 107-108 (enable instruction, C-07).
