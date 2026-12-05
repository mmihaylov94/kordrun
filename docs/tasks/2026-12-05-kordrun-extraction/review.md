# Extraction review

Direct Codex review, 2026-12-05; no independent agent was invoked.

Resolved findings:

1. A collector test fixture still loaded active-root settings after templates were moved. Updated its source path; preserved the fixture's original destination and assertions. Full rerun passed.
2. The package manifest initially omitted the scripts/tests/CI files referenced by its own scripts. Added those explicit entries and asserted they appear in the archive.

No unresolved implementation findings in the bounded extraction. Remaining delivery gates are hosted CI and main protection. Generalization and real installation remain roadmap work; a successful archive install is not evidence that cross-project workflows or collector upgrades work yet.
