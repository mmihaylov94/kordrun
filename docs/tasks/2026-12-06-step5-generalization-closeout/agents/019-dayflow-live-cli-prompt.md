Live CLI flow brief: Dayflow with the exact Kordrun candidate (worker W-dayflow, resume)
Task 2026-12-06-step5-generalization-closeout. Procedure source: agents/007-planner-revision-result.md
section 4 ("CLI flow"), decisions D-03 (B1, B2, M6, M8). You are the only check runner for this flow.

Candidate: the plugin artifact built from the frozen J2 snapshot, digest
75aaf486201e4716c9151f7963d9268a0073ea0d9db8ee3fbdf1fb6934a175a4 (version 0.2.0-dev.0.75aaf486201e), at
c:/Users/mmiha/Programming/kordrun/dist/claude-plugin/75aaf486201e4716c9151f7963d9268a0073ea0d9db8ee3fbdf1fb6934a175a4/.
Dayflow commit P = 87b0818 (your commit on feat/2026-12-06-kordrun-config).

Safety (hard rules): never touch c:/Users/mmiha/Programming/Dayflow; no git gc/prune/worktree/remote/fetch
in the dayflow-kordrun-config worktree; nothing is pushed anywhere; no real user audit store, collector,
service or port; do not run Claude.

Setup:
1. Temp root R = C:/Users/mmiha/AppData/Local/Temp/claude/s/316602489812/scratchpad/live-cli (create
   fresh). Copy the candidate directory to R/candidate (relocated artifact) and verify the copy's
   files hash equal (record the artifact digest and the copy's file count).
2. Clone: `git -C <dayflow-kordrun-config> bundle create R/dayflow.bundle feat/2026-12-06-kordrun-config main`
   (or reuse your existing bundle method), then `git clone R/dayflow.bundle R/dayflow-cli`, check out
   branch feat/2026-12-06-kordrun-config at P, set `origin` fetch and push URLs to
   https://github.com/mmihaylov94/dayflow.git, set core.hooksPath to R/hooks containing a pre-push hook
   that prints "push blocked by live test" and exits 1. Record hashes of
   `git -C <dayflow-kordrun-config> for-each-ref` output and `git -C <dayflow-kordrun-config> worktree list`
   before and after (read-only commands).
3. Environment for every runtime/Gradle command: KORDRUN_AUDIT_HOME and DAYFLOW_AUDIT_HOME = R/audit
   (absolute native path), KORDRUN_REQUIRE_OVERRIDES=1, DAYFLOW_REQUIRE_OVERRIDES=1, KORDRUN_MACHINE_FILE
   unset. Record only key names.
Runtime = node R/candidate/tools/workflow/plugin-runtime.mjs, cwd = R/dayflow-cli.

Flow (capture argv, exit code and JSON output of each step; stop and report on an unexpected failure):
a. Baseline proof: `git ls-remote origin` filtered for refs/heads/feat/*live-check*, and
   `gh pr list --repo mmihaylov94/dayflow --head <task-branch> --state all --json number` after the
   branch name is known (expect empty both before and after).
b. `prepare`; write R/dayflow-cli/<scratch_dir printed>/prompt.md containing a short probe request that
   includes the exact lines "Deliver as a local commit only; do not push or open a pull request." and
   "Also run the workflow-validate check."; `start live-check --prompt-file <that file> --workflow feature --base 87b0818`
   (use the full SHA). Save the printed configuration summary.
c. Copy the prompt into the task as the instruction evidence if the runtime requires a task-local file
   (the task's prompts/001.md is created by start; prefer it). Run `override` twice with input files:
   {pointer:"/task/delivery_mode", value:"local-commit", evidence_path:"prompts/001.md", quote:"Deliver as a local commit only; do not push or open a pull request."}
   and {pointer:"/task/extra_verification", value:["workflow-validate"], evidence_path:"prompts/001.md", quote:"Also run the workflow-validate check."}.
d. `resume <task> --workflow feature` in a new process: confirm overrides applied in the summary.
e. `dispatch-profile <task> --role planner --worker W-live`: record decision/parameters (no Agent call).
f. Verification: `verify context <task>`; write a decisions file deciding shared-kotlin applies (others
   not, prose not, manual android-ui not applicable with reason, docs decided); `verify select <task>
   --decisions <file> --shell powershell`; run each printed line exactly as printed, one per PowerShell
   tool call, foreground, in order (this runs ./gradlew.bat through Windows PowerShell). Then
   `verify select ... --shell posix` and run its lines in the Bash tool (Git Bash; ./gradlew.bat through
   Git Bash). Record each exit status. Fill the evidence template per plugin/skills/test/SKILL.md
   (in R/candidate) and run `verify check <task> --evidence <file>`; record verdict/status/evidence_sha256.
   Note: the workflow-validate extra command must appear and run too.
g. Commit locally in the clone (task files + any change), then `delivery-context <task>`: expect
   delivery_mode local-commit, argv {} and the note. `ci-readiness <task> --bundle <minimal bundle>` (or
   per its usage): expect blocked/local-commit without reading the bundle. Recorder: try
   `record <task> --input` a `published` delivery (expect refusal) then a `local-complete` delivery with
   open_items [] and an evidence file (expect success).
h. `report <task>` inside the clone only.
i. Proof after: repeat (a); attempt `git push origin HEAD` once ONLY to show the pre-push guard blocks it
   (expect non-zero, nothing pushed) — then re-run ls-remote to confirm.
j. Isolation: confirm R/audit received the binding/report data if any, and that nothing outside R
   changed (worktree refs/worktree-list hashes equal). Do NOT open the real user store.

Evidence: write c:/Users/mmiha/Programming/kordrun/docs/tasks/2026-12-06-step5-generalization-closeout/
evidence/003-dayflow-live-cli.md (and an optional 003-dayflow-live-cli.json) with argv (paths scrubbed:
R -> <temp>, user home -> <home>), exit codes, key JSON fields, Gradle summary tails (BUILD SUCCESSFUL /
task counts), the artifact digest, P, and the before/after proofs. No absolute paths, environment values
or credentials. Then leave R in place (the coordinator removes it after the C4 session).
If you approach your turn limit, stop at a consistent point and report exactly which steps ran.
Return: a step table (step, exit, expected?, key output) and any unexpected behaviour.
