# D027: implementer A (resume): follow-up F001, finding R-3 (literal argv under Git Bash)

Follow-up F001 on PR #7. Read follow-ups/F001/plan.md (the R-3 section) and
follow-ups/F001/evidence/001-reproductions.md (finding 3 and the feasibility run). Paths are relative to
the task directory.

Assignment:
- In `tools/workflow/command-render.mjs`, render the Git Bash form (platform `windows`, shell `posix`)
  as `cd -- '<C:/... cwd>' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' '<a0>' '<a1>' …` for every
  command.
- Linux POSIX and PowerShell output must stay byte-identical.
- Keep cwd handling, quoting, control-character rejection and `ERR_KORDRUN_RENDER` unchanged.
- If you find a case this cannot support reliably, reject it with a clear `ERR_KORDRUN_RENDER`
  diagnostic and report it. Never rewrite arguments silently.
- Touch `tools/workflow/verification.mjs` only if something there depends on the rendered POSIX string
  (for example a template or a comment), and report it. `argv_sha256` is computed from argv, not
  from the line.

Ownership: `tools/workflow/command-render.mjs` (and `verification.mjs` only if strictly needed). Do
not edit tests; the test writer (D029) is updating the golden strings and probes in parallel.

Scoped check: `node --check`. Render the reproduction's argument list through the real Git Bash with
a harmless argv-printing probe; you may use `follow-ups/F001/evidence/repro/argv-probe.mjs` from a
scratch copy under `.kordrun/`. Confirm every argument arrives literally and that exit status 7 and a
missing cwd behave as before.

Report the changed lines, the scoped results and any rejection you added. Budget: about 12 tool calls.
