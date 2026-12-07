# Decision 003: plan revision 2 accepted; implementation wave 1

The working plan is R1 (agents/001-planner-result.md) amended by R2 (agents/004-planner-revision-result.md).
R2 applies every disposition in decisions/002-critique-dispositions.md; no blocker is disputed, so no targeted
critic follow-up is requested (protocol: follow-up only for disputed blockers).

Coordinator notes on R2:
- The R2 exception that `next` may print the retained tarball path (possibly derived from `KORDRUN_HOME`) is
  accepted: it is the user's own home and the command is meant to be copied.
- A6 (npm packing of the prebuilt `claude-plugin/` folder) is checked by AC-01's dry-run equality; the bundle
  fallback is pre-approved if npm drops files.
- Writers run only targeted `node --test <own files>` while writing; `npm run check` runs once per stable
  snapshot by a single runner.

Wave 1 (parallel, disjoint files): W-impl-release (I1), W-impl-collector (I2), W-tests (T).
