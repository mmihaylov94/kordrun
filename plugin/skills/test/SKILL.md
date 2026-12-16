---
name: test
description: Choose and run relevant project checks with reusable evidence for the current content (verify run for version 2 configurations).
user-invocable: false
---
Read the project's instructions, CI definitions, changed files, acceptance criteria and applicable
manual/design requirements. Discover actual commands; do not assume Android, Node or any framework.
Use one check runner on stable content. Record before/after manifests using the packaged runtime
fingerprint --manifest, command/cwd/environment, results, counts, coverage and artifacts.
Prefer relevant scoped checks; use a full suite when the change warrants it. Choose scoped checks by
impact as well as behavior: for each changed or added file, search the tests for references by path or
basename and include those that check structure (invariants; identity, hash or version pins; closed file,
import or package lists; packaging and inclusion rules; compatibility), and for an added file the tests
that enumerate its directory or package. Report these impact hits with the results. Reuse valid checks
after reviewing content/environment deltas. Missing tests or required unavailable checks are not PASS.
Before dispatching any worker to run checks, reuse current evidence for the same snapshot (verify run already-verified for version 2, fingerprint --compare otherwise); a dedicated test writer gets one compact handoff: changed behavior, relevant files, existing coverage and the scoped test command.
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

Version 2 configurations: prefer `verify run`. After step 1, run once, in the foreground:
`verify run <task-dir> --decisions <file> --shell powershell|posix [--prior <evidence>] [--context <file>]
[--annotations <file>] [--timeout-minutes <n>] [--wait-minutes <n>] [--rerun --reason <text>]`. It computes the same selection, route and run lines as
verify select, executes only the `run` lines of the committed configuration, one after another, through the
declared shell (stdin closed; a per-command limit of expected_minutes x3, otherwise --timeout-minutes, default 60;
a timed-out command's process tree is killed), saves scrubbed output tails (last 64 KiB per stream, raw SHA-256
kept; a stream that still looks machine-local after scrubbing is withheld), writes schema 3
evidence/NNN-verification.json and runs verify check on it. Read `status`, `check` and `commands` from its JSON,
not the exit code alone: `recorded`, `resumed` (an interrupted run on the same snapshot and inputs runs only the
remaining commands; other interrupted runs this call abandons are listed in `abandoned_runs`, once, and left
untouched on disk; an abandoned run is never resumed or checked again), `already-verified`
(current passed evidence for the same snapshot and inputs; nothing ran) or `changed-during-run` (never passes;
fix the cause and run again). Existing failed evidence for the same inputs is refused (exit 3
`failed-evidence-exists`) until the cause is fixed or `--rerun --reason <text>` is given (one explicit rerun per
request; another without new evidence is refused `rerun-without-new-evidence`: checkpoint). Exit 3 `shell-unavailable` means the
declared shell (pwsh or powershell.exe; /bin/sh or Git Bash) is missing and nothing ran. Interrupting verify run
(Ctrl+C, SIGTERM, SIGHUP, Ctrl+Break, or the runtime exiting) kills the running command's process tree first; on a
signal during a command the runtime then exits 128 + the signal number: 130 (SIGINT), 143 (SIGTERM), 129 (SIGHUP)
or, on Windows only, 149 (SIGBREAK), with no JSON output and no evidence file; a retry with the same inputs resumes
the run. A hard kill of
the runtime (SIGKILL, ending the process) cannot, so the command may keep running until it ends. The run's
state.json records the runner and active command PIDs, and a retry while either is alive (on Windows also a process the
dead shell started; on Linux any process of the command's process group) exits 3 `run-in-progress` with nothing run:
wait for it or stop it, then retry. Exit 3 `run-status-unknown` (Windows) means the process listing failed, so that
command is not provably stopped; nothing ran. While that listing (Windows PowerShell `Get-CimInstance`) keeps failing,
every verify run for the task stays refused, even with other inputs, and there is no override: make sure the command has
ended, restore the process listing (for example a policy blocking Windows PowerShell or CIM), then retry; report it to
the user if you cannot. Two verify run calls on one task are admitted one at a time: an exclusive
`evidence/verify-run.lock` covers the evidence recheck, these checks and the claim of the run, and is removed before the
first command starts; the owner takes it again during publication, keeping its claim (`phase: "publishing"`) until the
evidence is written, so a call in between also gets `run-in-progress`. A call that finds a live holder waits up to 60 s and then exits 3 `run-in-progress` with details
`admission: true` and `holder_pid`. A lock left by an ended process is recovered automatically under an exclusive
`evidence/verify-run.lock.break`, and only if it is still the lock judged stale; two calls racing over a leftover break
file of a recoverer that died mid-recovery is the one remaining (rare) way two calls can be admitted. Commands executed inside
verify run are not checked one by one against Claude permission rules: only committed, unmodified version 2 argv
runs. Device acceptance is a second call: run the device cases on the first evidence's content fingerprint, then
`verify run ... --prior <first evidence> --annotations <file>` with the `device` section (and, when needed,
`review_only_results`, `manual` and `additional_checks`, each in the evidence shape); pass the same
`--context <file>` (runner-reported tool versions) on both calls, because without recorded tool versions automatic
reuse is impossible (`tools-unrecorded`) and the commands would run again. The route then reuses every command, so
nothing executes, and the new evidence carries the device section. Quote `evidence_sha256`, the route
summary and `device_status` in the result. Version 1 configurations get exit 2 `usage.v2-only` and keep steps 2-5;
steps 2-5 also stay the manual fallback for version 2.

Coordination (fixture-tested only). Only the coordinator calls `verify run`, after the writers have finished; make
no repository edits while it runs. `--wait-minutes <n>` (default 0) lets an identical request join the active run
(`status: joined`) and a different one queue; at 0 a busy run is refused `run-in-progress` at once, an identical
request included. Do not
retry-poll after `run-in-progress`: pass `--wait-minutes` or wait for the run to end. `writer-dispatch-active`
means a writer dispatch is unfinished: finish, cancel or fail it first. `resource-busy` means an
`exclusive_group` lock is held. Workers run only the focused command from their brief, or `verify focused
<task-dir> --command <id> [--arg <a>]... --shell powershell|posix [--wait-minutes <n>]`; it writes no evidence
and satisfies no gate. `verify stats <task-dir>` prints read-only coordination counts.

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

<!-- kordrun:central-audit -->
## Central audit storage (opted-in projects)

For a task whose resume output shows `audit.storage` "central", `runtime verify run` writes its evidence into the store
automatically (under `audit_dir`) and syncs it; there is nothing to stage or commit for the evidence.
<!-- /kordrun:central-audit -->
