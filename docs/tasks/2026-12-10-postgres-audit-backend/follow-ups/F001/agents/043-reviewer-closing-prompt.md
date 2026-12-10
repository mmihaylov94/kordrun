# F001 closing re-review (D043, W-reviewer, READ ONLY)

This is repair round 2 of 2 for this finding set. The content is frozen at
94440360e34da29098ad1b9c6c4ac49cb32bcb72e7c88ce9f55448c8340d7abb (follow-ups/F001/evidence/005-content-manifest-final.json).

Sources:
- the dispositions in decisions/004-rereview-dispositions.md;
- the results in agents/040-impl-runtime-repair2-result.md (runtime), agents/041-tests-repair2-result.md (tests) and
  agents/042-docs-repair2-result.md (docs).

Check whether N1, N2, N3 and the m1 and m3 residuals are closed in tools/workflow/audit-sync.mjs and
tests/audit-sync.test.mjs, and whether docs/AUDIT_BACKEND.md describes that behaviour accurately. Look for any
regression the round-2 change introduced: crash windows, batch order (M1), the repair-then-sync behaviour (M2), and the
lock and timeout paths.

The scoped real-PostgreSQL route runs in parallel. Its result will be saved at
follow-ups/F001/evidence/006-route-final.md. If it exists when you finish, read it and confirm the counts. Otherwise
say so.

Report findings by severity (blocker, major, minor, nit) with file:line evidence, or state that the finding set is
closed.
