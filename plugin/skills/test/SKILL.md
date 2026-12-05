---
name: test
description: Choose and run relevant project checks with reusable evidence for the current content.
user-invocable: false
---
Read the project's instructions, CI definitions, changed files, acceptance criteria and applicable
manual/design requirements. Discover actual commands; do not assume Android, Node or any framework.
Use one check runner on stable content. Record before/after manifests using the packaged runtime
fingerprint --manifest, command/cwd/environment, results, counts, coverage and artifacts.
Prefer relevant scoped checks; use a full suite when the change warrants it. Reuse valid checks
after reviewing content/environment deltas. Missing tests or required unavailable checks are not PASS.
Keep UI/manual acceptance separate. Do not introduce tests that merely mirror implementation.
