# Decision 006: a package version change alone does not change a task's configuration (coordinator)

Trigger: evidence/004-check-win-s1.md (HR-02..04). This is the compatibility decision that tests/fixtures/README.md asks for.

Problem: the shared defaults label is `shared:<package version>`, and `changedSources` counts a label change as a change.
Each packaged release changes the package version. After `kordrun update`, every configured task's next resume would
append a configuration record. Until that resume runs, the read commands (dispatch-profile, delivery-context, verify,
ci-readiness) would refuse with exit 3 `config-changed-unresolved`, even though the shared defaults are identical. That
breaks in-flight tasks across the upgrade path this step delivers.

Decision: a task's configuration changes only when the content changes. Here the content means the shared defaults
hash, the project file hash, or task overrides. The label stays in the resolution as information: it still records
which package version resolved the configuration.

- `changedSources` reports `shared` only when the shared source hash differs, or when the shared source is missing on
  either side. A label-only difference is not a change.
- `verification.mjs` `sameSources` compares the shared hash, not the label.
- RT-25 is updated to the new contract. A label-only change gives `[]`; a hash change gives `['shared']`. A new test
  covers a version-only bump that resumes `unchanged` and records nothing.
- HR-02..04 pass unchanged, and the fixture stays as captured.
- Contract docs updated: CONFIG_LOADER.md (resume appends only for a changed project file, shared defaults hash or task
  overrides), VALIDATION_CASES.md L-06 and its deviations note, and tests/fixtures/README.md. HR-02 now fails when the
  shared defaults file changes, and that remains the signal.

Rejected options:
- Keep package version 0.1.0-dev.0. That hides the release version and only postpones the problem to the first real bump.
- Accept appends on every bump. In-flight tasks would refuse read commands after every upgrade.
- Change the label format. Every existing task would report a change once anyway.

Owners in repair round 1: I1 for code (project-context.mjs, verification.mjs), the test writer for RT-25 and the new test,
and docs for the three contract documents.
