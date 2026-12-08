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

Configured tasks. The runtime is node "${CLAUDE_PLUGIN_ROOT}/tools/workflow/plugin-runtime.mjs"; read
its JSON fields, never the exit code alone. Start with verify context <task-dir>. configured: false
means the unconfigured path above applies unchanged. A kordrun-precondition (exit 3) stops: report
it; for config-changed-unresolved or config-not-adopted run runtime resume <task-dir> first.

1. Write a decisions file in the scratch directory: every rule, every manual_acceptance entry and
   every conditional docs entry decided once with applies and a concrete reason (applies_when is
   descriptive guidance, not a glob). additional_commands may add command IDs, never remove any;
   extra_args only for commands that allow them. Configuration supplements project instructions and
   acceptance criteria; it never waives an applicable gate. A rule without commands is review-only,
   never a passed check.
2. The check runner itself runs verify select <task-dir> --decisions <file> --shell powershell|posix
   (the shell it will use). Its prompt names only the decisions file, the shell and the command IDs.
   Never copy rendered run lines, absolute paths or the repository root into prompts, results or
   evidence; verify check rejects them.
3. Save the before manifest as task evidence (capture manifests and other saved outputs through the
   Bash tool or PowerShell 7; Windows PowerShell 5.1 redirection writes UTF-16), then run each run line exactly as printed, one line per
   shell tool call, in the foreground, in sequence order, never in parallel or background (one runner;
   exclusive groups never overlap). Each line changes to its own absolute directory; the Bash tool keeps
   that cd for later calls, so no other command may assume the previous directory. Record the exit
   status each line reports; results are runner-reported. Save an after manifest when files may change.
4. Fill the printed evidence_template as an immutable evidence/NNN-verification.json: content manifest
   and fingerprint, results (passed only for exit 0; not-run when it did not run), review_only_results
   with reviewer, manual status (satisfied only with in-task evidence), additional_checks for project
   or acceptance checks outside the configuration, and reuse with from, rationale, reviewer and the
   exact manifest content_delta when reusing. Result sequences follow the printed run order.
5. Run verify check <task-dir> --evidence <file> and quote its evidence_sha256 in the result. Only
   status current with verdict passed, or review-only with every applicable review-only rule reviewed,
   clears the local gate; stale, failed or incomplete evidence means rerun or fix. Verdict review-only
   means no command or additional check ran: it is not "verification passed". Pending manual and
   review-only items stay listed as readiness gates.

For a version 2 configuration, step 2 may add `[--prior <evidence>] [--context <file>]`; quote the printed
`route` and explanations in the result and execute only the `run` lines (`reused` and `covered` commands do not
run). In step 4 use the template's `reused_results` and `route` unchanged and fill `device` when device
acceptance applies. In a project that declares `device_acceptance.shared_paths`, always write a device section
(at least scope `none` with a reason), and add `baseline_review: {reviewer, rationale}` when there is no prior
evidence to compare with; a missing section is checked like scope `none`. Choose the scope (`targeted` for a reproducible issue, `expanded` or `full` when shared paths
changed) and rerun only the cases that scope requires. In step 5 also read `device_status` and `route_summary`.
Argv and tool versions in the evidence are runner-reported. Record `progress` events only at phase changes and
at the start and end of a command or device wait, with `ref` the command ID.

If the task edits kordrun.config.json, commit that change first (or start from a commit containing it)
so verification runs on committed configuration; this is stricter than verifying uncommitted edits.

Recorded task overrides apply here: /task/extra_verification command IDs are part of verify context and
must run like configured commands. A local-commit task (delivery_mode local-commit) still needs the
full local gate before its commit, but no remote CI follows: report its outcome as "committed locally;
CI not run; not ready", never as CI passed or ready.
