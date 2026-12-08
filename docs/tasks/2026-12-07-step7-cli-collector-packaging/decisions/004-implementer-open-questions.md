# Decision 004: I2 open questions (coordinator)

Source: agents/009-impl-collector-resume-result.md, "Open questions".

1. **`use-rollback` when the CLI's newer release is in `previous`.** Changed from R2 D4. Refusing a re-apply of a
   newer release (T2 after a rollback to T1, CLI still T2) forces `rollback --to`, which reads as a downgrade
   command. New rule: `update` refuses `use-rollback` only when the CLI's base version has lower semver precedence
   than the active release's base version. Otherwise it is an `update`, including re-applying a newer release that
   is in `previous` (it is re-verified like any update) and a release with the same base version and a different
   hash. The AC-14 test for "an older CLI's update" uses a lower base version.
   Rationale: the purpose of the refusal is to stop an old CLI from silently downgrading the installation, not to
   block re-applying a newer release.

2. **Leftover `.kordrun-install-<uuid>` staging after a crash at `plugin-retired`.** Keep the step 6 policy: Kordrun
   never deletes staging folders it cannot prove it owns. Recovery and `status`/`doctor` report it as a
   `leftover-staging` warning (as `installPlugin` does), and the docs keep the manual removal instruction.
   No deletion is added.

Both go to W-impl-collector in the wave 2 fix brief; W-tests aligns its tests.
