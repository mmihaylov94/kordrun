# D015 — implementer (resume of W-implementer) — repair round 2

Findings N-3 and N-4 in agents/014-reviewer-rereview-result.md (dispositions reviews/003-rereview-dispositions.md).
- N-3: in the Windows git lookup (`gitExecutable`, config-loader.mjs ~:152) select the PATH value the way Node's
  Windows spawn does (lexicographically first case-insensitive `PATH` key), and make the child env carry that
  same single PATH (normalise duplicate case variants in childEnv) so lookup and child agree.
- N-4: reword the comment (~:145-147) to "never from the child's cwd or relative PATH entries".
Owned file: tools/workflow/config-loader.mjs only. Test writer (D016) works in parallel on tests. Keep AC-1
constraints. Run `node --check` and a scratch smoke; do not run the test suites. Report change and lines.
