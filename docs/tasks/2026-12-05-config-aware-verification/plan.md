# Plan index

- Revision 1 (draft, D002): [agents/002-planner-resume-result.md](agents/002-planner-resume-result.md).
  D001 stopped at its turn limit with no plan ([agents/001-planner-result.md](agents/001-planner-result.md)).
- Revision 2 (final by reference, coordinator, K-1): revision 1 with these resolutions:
  - Q1 → option B (U-1): the PowerShell rendering is
    `Set-Location -LiteralPath '<cwd>' -ErrorAction Stop; $global:LASTEXITCODE = $null; & '<a0>' …; if ($null -eq $LASTEXITCODE) { exit 1 } else { exit $LASTEXITCODE }`
    subject to plan critique and AT-08 probe confirmation; contract §7 and VALIDATION_CASES §6/C-05
    are amended in this task (docs-updater scope gains §7).
  - Q2 → option A (U-2): remote/slug mismatch is a delivery-context problem that stops delivery.
- Later revisions (after critique) are listed below.
- Revision 3 (final, D005 after critique D004): [agents/005-planner-revision-result.md](agents/005-planner-revision-result.md),
  a section-by-section delta over revision 1. Revision 1 + revision 3 is the implementation plan.
  Coordinator amendment K-2 (decisions.md) replaces R3.3's "amend §7 only after the hosted probe
  evidence exists" timing.
