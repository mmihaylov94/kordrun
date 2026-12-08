# D011 brief: documentation drafter, DRAFT mode (read-only; return exact proposed patches)

Task: docs/tasks/2026-12-08-step8-permission-profiles. Final behavior: snapshot S1 code (tools/cli/permissions.mjs,
permissions-settings.mjs, permission-profile.v1.json, main.mjs USAGE/text output, lifecycle.mjs remove changes).
Design and decisions: plan 002 (agents/003-planner-resume-result.md) as amended by plan/003-critique-dispositions.md;
owner decisions questions/003-profile-model.md (U-1 broad tool allows incl. bare Bash/PowerShell as the owner's model,
a knowing departure from the request's "avoid broad shell approvals" and "publishing outside automatic approval" for
`git push`/`gh pr create`; U-2 reset --hard and clean -f denied; user-level target); docs facts
agents/001-docs-research-result.md; live classifier spike evidence/002.

Propose exact patches (old/new text) for:

1. docs/USER_WORKFLOWS.md: a concise "Permission profile" subsection under "Packaged command line": what the profile
   is (owner's model, groups, user-level target), copyable commands (`kordrun permissions status`, `preview`,
   `apply --plan-hash <hash>`, `preview --remove`, `remove [--plan-hash]`, `--settings`, `CLAUDE_CONFIG_DIR`), what
   apply/remove keep (pre-existing and user-changed entries; the byte-identical-later limit), repeatability, the text
   collapse, troubleshooting by reason code (`plan-stale`, `plan-hash-required`, `settings-invalid`,
   `settings-dir-missing`, `settings-changed`, `config-home-mismatch`, `settings-not-default`, `record-invalid`,
   `record-mismatch`, `record-not-finalized`, `managed-rules-only`, `managed-unreadable`,
   `permissions-records-elsewhere`, `permissions-records-kept`), and "When Claude can still ask or refuse": ask rules;
   deny rules; protected paths; managed policy (server-managed invisible); stricter project/local/launch settings;
   `-p` denies anything that would prompt; commands over 10,000 characters; `find -exec/-delete`; `watch`/`setsid`/
   `ionice`/`flock`; unparseable commands; unquoted globs on write-capable flags; redirection targets — each marked
   "documented by Anthropic" with the URL, and whether it applies under a bare `Bash` allow if the docs say. State the
   text-pattern limit (variants such as `bash -c ...`, `/bin/rm`, `powershell -Command ...` through Bash are not
   matched). Leave a placeholder sentence "Live results: see the roadmap step 8 checklist" (live runs are not done yet;
   do not claim any live result).
2. docs/WORKFLOW_PLATFORM_ROADMAP.md: step 8 *Progress* paragraph and a **Step 8 checklist** table in the style of the
   step 7 table (status values `delivered (fixture-tested)`, `delivered (live-checked)`, `delivered (docs-reviewed)`,
   `pending: <exact gate>`), with live rows left as `pending: live Windows and WSL2 runs` for now; header "Updated" and
   status line; F-03 row status (CLI part pending live, VS Code and telemetry capture pending, telemetry message text
   follow-up FU-1). Do not mark anything live.
3. README.md, AGENTS.md, CLAUDE.md: the sentences that say permission profiles (step 8) are not delivered, changed to
   "fixture-tested; live acceptance recorded in the roadmap step 8 checklist" wording consistent across the three.
4. docs/WORKFLOW_CONFIG_CONTRACT.md: one-line note in section 7 near line 160 and the section 12 row near line 263
   (the profile is static, user-level, applied only by explicit `kordrun permissions apply`, independent of
   `commands`; configuration still grants nothing).

Keep prose concise and factual; never claim planned or live behavior as delivered. Return the patches only.
