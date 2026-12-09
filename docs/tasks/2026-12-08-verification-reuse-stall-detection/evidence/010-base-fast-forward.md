# Base fast-forward before delivery

- Task base recorded at start (`task.json`): `origin/main` at `1b76cfce20be57aa18f052a593aa01691cd90d97`.
- At delivery, `git fetch origin` showed `origin/main` at `9f969a8a7793abef6d596a2606a883c68593c825` ("Preserve the final
  step 8 CI evidence (#14)"), which adds only 16 files under
  `docs/tasks/2026-12-08-step8-permission-profiles/evidence/ci/003/`.
- The feature branch had no commits yet; `git merge --ff-only origin/main` moved it to `9f969a8` with the working-tree
  changes kept (no overlapping paths).
- `plugin-runtime.mjs fingerprint --compare evidence/006-content-manifest-s3.json` afterwards: exit 0, unchanged true,
  fingerprint `6dbc6934a7c66953e0c2a9695f2866904776f288d277f40c9e678b00ab9b0ac9`. The S3 check evidence
  (evidence/007-checks-s3.md) therefore applies to the delivered content; no check was rerun for the fast-forward.
- The added files are another task's audit evidence; this task does not verify or change them.
