# Decision 003: dispositions after the verification wave (repair round 1)

Inputs: agents/014-check-runner-result.md (npm run check on 68dff762: exit 1, 1932/1982 pass, 1 fail, 49 skip),
agents/017-reviewer-result.md (0 blockers, 2 major, 8 minor), agents/016-docs-draft-result.md (3 corrections).

Check failure: `AC-13: an update that dies after app-renamed ...` (kordrun crash recovery, port_conflict on a
dynamic local port). `git diff origin/main` shows no change to tools/cli, tools/workflow/collector.mjs or
tests/kordrun-fixtures.mjs. Disposition: classified as environmental pending the final run; it is NOT treated as
passed. The repair round changes code, so a new full `npm run check` on the final snapshot is required anyway; if it
recurs there, it is reported as an open item with evidence, never as a pass.

| Finding | Disposition | Owner / interface |
|---|---|---|
| M1 orphaned command on interrupt | Accept | B: signal handlers (SIGINT, SIGTERM, SIGHUP, exit) kill the child tree; `state.json` records the active child PID while a command runs; a retry while that PID is alive exits 3 `run-in-progress` with nothing run. On Windows a hard kill bypasses handlers, so the PID check is the protection. Docs: a hard kill can leave an orphan until it ends. |
| M2 ghRead parameter error crashes ci wait | Accept | B: validate slug and base before the loop and catch ERR_KORDRUN_GH_PARAMETER; exit 3 precondition `gh-parameter-invalid`, wait.json written if a directory was allocated. |
| m1 WORKFLOW.md stale for J7/J8 | Accept | A applies the docs drafter's patch 1. |
| m2 slug accepts `..` | Accept | B: reject `.`/`..` segments in slug and branch. |
| m3 --once failed observation reads pending | Accept | B: in --once a failed pr_view/run_list gives `observation-failed`. |
| m4 planV2 sequence order | Accept | B: build the run list in runIds order (or assert equality). |
| m5 abandoned_runs relisted forever | Accept | B: list only runs abandoned by this call; earlier ones are discoverable on disk; docs. |
| m6 test typo 'C:\Program Files' | Accept | Test writer. |
| m7 default route accepts any prompts/NNN.md | Reject (documented) | All prompts/NNN.md files are task prompts saved by the runtime (initial and resumed); any of them is legitimate evidence. A documents it. |
| m8 scrub side effects; raw gh output | Accept (docs) | A documents the `runner` username replacement, env-value redaction and that ci wait saves gh output unscrubbed, as the manual protocol did. |
| Drafter patches 2, 3 | Accept | A applies them. |

Tests for the repairs (test writer): orphan PID → `run-in-progress` then retry after release runs only the remaining
command; invalid base branch → `gh-parameter-invalid` exit 3; `../x` slug refused by ghArgs; --once with a failed
observation → `observation-failed`; fix the typo. Repair round count: 1 of 2.
