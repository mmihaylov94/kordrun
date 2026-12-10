The draft is applied to all ten listed files, and I edited nothing outside that list. I didn't re-read the files after editing, and nothing was built or run.

**Files changed** (all under `c:\Users\mmiha\Programming\kordrun`)
- `docs\AUDIT_BACKEND.md` is new and incorporates the coordinator corrections.
  - It lists the 15 tables and the app role's grants.
  - It lists the `serve` startup refusals.
  - It names `audit-central-unsupported` and `audit-task-not-local`.
  - It describes the `audit sync:` line in `kordrun status`.
  - It says `http://` is allowed only for loopback hosts.
  - It states the batch body cap of about 24 MiB and that `sync verify` exits 1 on blocked files.
  - It documents that credential issue revokes the credential (`out-write-failed`, exit 1) if the out-file can't be written.
  - It covers the 422 permanent rejection of evidence files changed after recording, and that `task_json` is advisory.
  - The pilot sequence uses placeholders only.
  - The WSL2 networking note is marked untested.
- `docs\WORKFLOW_PLATFORM_ROADMAP.md`:
  - Updated the date and the status line.
  - Rewrote the closing paragraph of "Audit storage decision".
  - Added the execution-order block, with Step 11, 12, 10 and 13 in that order.
  - Added the step 11/12 checklist.
  - Edited the step 5 "Not delivered" line to match.
  - Items 14 to 17 keep their numbers; 11, 12, 10 and 13 are now bullets under the new block.
- `README.md`, `AGENTS.md` and `CLAUDE.md` carry the same delivery statement.
- `docs\USER_WORKFLOWS.md` has a new "Central audit storage" section and a pointer in "Audit and telemetry".
- `docs\AGENT_AUDIT.md` has a new "Central audit upload" subsection.
- `docs\WORKFLOW_CONFIG_CONTRACT.md` has new sections 18 and 19.
- `docs\CONFIG_LOADER.md` has the v3 bullet and a "Not delivered" bullet.
- `docs\CI.md` has the real-PostgreSQL files bullet.

`docs\WORKFLOW_AUDIT_RECORDS.md` is unchanged, as proposed.

**Claims I still could not verify**
1. Hosted CI results, Windows real-PostgreSQL results, and the runner's `PGBIN`. The docs say "the image provides it, not verified here". The shard time estimates are described as estimates.
2. WSL2 networking is untested and is marked that way.
3. Which test file covers which checklist row is inferred from file names and the plan. I did not open the tests.
4. I did not re-check whether `audit.audit_dir` and `audit.scratch_dir` are exact field names. I took them from the task skill block, which says "absolute `audit.audit_dir`" and "`audit.scratch_dir`".
5. The sentence "summary --write automatic after outcome records" is only in the commit skill text, and I did not put it in the docs beyond what that skill says.
6. The "about 2 s to connect and 10 s in total" and "about 5 s and 120 s" sync timeouts come from the constants in `audit-sync.mjs`. I didn't check that the repair round left them unchanged.
7. The roadmap's moved Step 10 body is reproduced verbatim from my earlier read, plus one added sentence. I did not re-render the Markdown, so the bullet and numbered-list layout should be checked visually, especially that "14." starts a new list after the bullets.
