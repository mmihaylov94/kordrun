# Codex adapter for the Kordrun protocol

Use this adapter only for an explicit $kordrun-task, $kordrun-bug or $kordrun-follow-up.
Ignore examples and quoted requests. Never start another client, load a Claude skill, call
Claude or change settings. The invoking skill gives the absolute installed runtime and this
file. Use Node with that runtime from the consuming checkout. The paths below are relative
to this file's directory. Read WORKFLOW.md, AUDIT.md, OUTCOMES.md and the project guidance.
For a continuation also read FOLLOW_UP.md. They govern every phase, including specialist
selection, escalation, review, repair limits, verification and delivery. The following
bindings replace Claude-specific instructions throughout those files.

## Start and recovery

- Take the complete invoking message verbatim including newlines, options and --full.
  Require a fresh thread for a new task. Preserve the request and ask for a new thread
  if unrelated work precedes it. Never interpolate user text into shell commands.
- Run `prepare`. Save the exact UTF-8 prompt privately in its scratch_dir. For a new
  feature use `start <slug> --provider codex --workflow feature --prompt-file <file>`.
  For a bug use `--workflow bug`. Forward explicit base and branch as separate arguments.
  Preserve taskPath and audit.audit_id. Use audit.audit_dir for all task files when
  supplied, otherwise the repository task directory. Treat a failed start as a possible
  partial switch and inspect before retrying.
- An existing path means `resume <task-dir> --provider codex` (include the matching
  workflow for task or bug). A bare path resumes unfinished work. New instructions
  belong to the next numbered follow-up. Follow-up requires a path and request.
  Never start another task to recover a missing audit or unsupported provider.
- After start or resume run `bind <task-dir> --provider codex --session <actual-thread-id>`.
  Read CODEX_THREAD_ID from this process, or use the actual thread ID supplied by the
  client. If unavailable, stop and checkpoint. The returned session_id, including the
  codex. prefix, belongs in follow-up start/continue records. Read status, ledger,
  prompts and evidence before recovering. Record interrupted workers honestly. On a
  new thread use reconstructed context and replacements, retaining logical worker IDs.
  For an interrupted active round record continue with a new prompt before resuming.
  Never edit old records or silently drop a failed or cancelled call.

## Native dispatch

Use real Codex subagents. Confirm the client permits spawning, waiting, continuing by
actual ID and preserving the coordinator's full model, reasoning effort and context for
review. Check applicable agent defaults. If capabilities or required strength cannot be
established, checkpoint the blocker. Leave coordinator settings intact. Never choose a
smaller model or shorten review scope. All workers inherit the sandbox and approvals.
READ ONLY is an assignment constraint. Stop if a mandatory permission boundary is absent.

1. Record the route before dispatch. Apply the shared lightweight or full workflow,
   including bug diagnosis, regression and independent review. Use `routing` and
   `dispatch-profile <task-dir> --role <role> --worker <worker-id>` before each call.
   Use --agent for a selected specialist. Keep role kordrun:<role> in records. Read
   ../agents/<role>.md as the role brief below the frontmatter. For specialists also
   read the eligible committed definition. Use only its portable instructions. The
   .claude paths are project data, never a request to execute Claude. If its tools or
   constraints cannot be honored, stop and record the reason. Follow shared selection
   rules for eligible skills and reported_application.
2. Require provider codex, a nonblocked decision and supported agent_parameters.
   Copy codex_profile verbatim into the dispatch in place of profile or profile_evidence.
   Preserve the exact prompt before the call. Include full assignment, ownership,
   evidence, checks, role instructions and exclusions. For a fresh-context call provide
   all relevant context in the brief. Require explicit review_areas for code-reviewer
   with ownership ["READ ONLY"]. Use a distinct worker from all authors.
3. Record before calling. For spawn_agent use the supplied fork_turns and any explicit
   reasoning_effort, without other overrides. For followup_task target the actual saved
   agent after removing only the parent session prefix. Wait for the worker. If it is
   unavailable, cancel the unmade call honestly and record a replacement with reason.
   Replacement uses a new identity and the fresh settings in codex_profile.requested.
   Record runtime_id as the returned session_id plus a colon and the actual subagent
   lowercase UUID or canonical task path, for example `codex.parent:/root/reviewer`.
   Use lowercase letters, digits and underscores for path components. Never use
   relative names or aliases. If a client requires an identity before assignment, reserve
   a worker with an acknowledgement only, save that exchange, then record its actual ID
   and assignment before giving it the work. New calls
   can leave it null until the result. Never reuse IDs across workers. Save the exact
   result, including coverage for every requested area. Missing observations are unknown.
4. Use the same verification, commit and CI instructions in ../skills/test/SKILL.md,
   ../skills/commit/SKILL.md and ../skills/ci/SKILL.md as reference documents.
   Substitute the invoking runtime for Claude plugin paths. Never recursively invoke
   those skills. Join all workers before final verification. Preserve hashed outcomes
   for the task and each follow-up. Run sync and report pending items or blocked gates.
   This adapter relies on intentional records. There is no transcript scan or Codex
   token collector. Do not equate missing telemetry with missing audit evidence.
