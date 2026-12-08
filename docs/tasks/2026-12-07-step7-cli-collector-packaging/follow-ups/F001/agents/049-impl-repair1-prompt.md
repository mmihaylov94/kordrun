# D049: W-impl-collector, F001 repair round 1

Review D047 (follow-ups/F001/agents/047-reviewer-ownership-result.md) found no blocker or major issue. Fix these, per
follow-ups/F001/decisions/002-review-dispositions-repair1.md. You own tools/workflow/collector.mjs and
tools/cli/lifecycle.mjs only.

1. **Minor 1, linked install directory** (collector.mjs ~:1596-1609): lstat the install directory first. When it is a link
   or junction, remove owned entries inside its target as now, but never remove the link itself. Report it as kept: the
   directory "was left in place" must then be true, and `install_removed` stays false. On POSIX, do not throw ENOTDIR.
2. **Minor 2, retries** (~:1616-1657):
   - on EPERM for an owned file, clear the read-only attribute (`chmodSync(path, 0o666)`) before the next attempt;
   - in `removeEmptyDir`, retry ENOTEMPTY (bounded, same budget) while `readdirSync` returns no entries; stop at once when
     entries exist;
   - an `app*` folder that cannot be removed is added to `kept_entries`, so the warning is shown.
3. **Nit, regular file named `app`**: in `collectorPreflight` (lifecycle.mjs ~:315) and in collector.mjs (~:1551, :1597),
   treat `app` as an existing collector only when it is a real directory (lstat). A regular file named `app` is then a
   foreign entry (`collector-dir-not-empty`, kept on remove).
4. **Nit, lstat errors**: an lstat error other than ENOENT during removal is reported in `kept_entries`, never skipped.

W-tests adds tests for these in parallel (D050) in tests/kordrun-collector-ownership.test.mjs; do not edit tests. Run the
ownership test file once you are done (it may already contain D050's new tests; report their state) and
`node --test tools/workflow/collector.test.mjs`. Report each command, exit code and counts.

Start your final message with the line `D049 result: W-impl-collector repair 1`.
