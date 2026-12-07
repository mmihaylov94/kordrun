I updated the documentation for the new task write lock rule in the eight files the prompt covers. I changed no code, tests or task audit, and I ran no tests.

I checked each statement against `tools/workflow/task-record.mjs` and found nothing that contradicts your summary. The lock record is schema 2 with `process_space`, and takeover needs the same process space plus ESRCH. There is no age takeover, and the uncertain cases and the invalid lock file all exit 3 `task-locked`. Messages carry the `<git-dir>` label, and there is a 120 s tolerance on win32 and darwin.

**Diff per file** (old text removed, new text added):

1. **`docs/WORKFLOW_CONFIG_CONTRACT.md`, section 15 "Task write lock" bullet**
   - Removed: "A lock is stale when its process has exited on the same host or after 10 minutes", the host-name limit, the linked-worktree path limit and "Linked worktrees are not covered by the lock tests".
   - Added: the schema 2 `process_space` fields per platform and the takeover rule ("checked in the same process space"). Also added: no timeout; uncertain, older, malformed and foreign-space locks, and an invalid lock file, exit 3 `task-locked` with nothing changed; the manual recovery; and label-only diagnostics.
   - Kept R3-1 as the only known limit, and noted that F001 fixed the other two with a link to `follow-ups/F001/`.

2. **`docs/WORKFLOW_PLATFORM_ROADMAP.md`, "Known limits (closeout)" paragraph**
   - The three fixed limits are removed, and R3-1 stays as the single accepted limit.
   - Added the process-space rule, no age takeover, the exit 3 cases, the manual recovery, label-only messages, and a note that F001 fixed the earlier limits with a link to `follow-ups/F001/`.

3. **`plugin/docs/WORKFLOW.md`, lines 139–140**
   - "a stale lock is taken over automatically" is replaced by the same-process-space rule with no timeout.
   - Added the `task-locked` cases and an instruction never to remove the lock yourself. The user removes `<git-dir>/kordrun/locks/<name>.lock` only when sure nothing is running.

4. **`plugin/docs/AUDIT.md`, lines 168–170**
   - The "older than 10 minutes" rule is replaced by the lock record's PID and process space.
   - Takeover happens only in the same process space after the owner has exited, and uncertain locks exit 3.

5. **`plugin/skills/task/SKILL.md`, `plugin/skills/bug/SKILL.md` and `plugin/skills/follow-up/SKILL.md`**
   - Appended to the `task-locked` sentence in each: "; never remove the lock yourself, and when the message says ownership cannot be checked, show it to the user and let the user confirm and remove the lock."
   - Nothing else changed in those skills.

6. **`docs/workflow-config/VALIDATION_CASES.md`, the AT-06 coverage row**
   - "OV-23 and OV-24 (task write lock: second writer refused, stale lock taken over)" is replaced by a description of OV-23 to OV-27, using the current test titles in `tests/override-runtime.test.mjs`.
   - OV-25 is three tests that share one ID, as in the file now. I found no mismatch with the titles currently there. W-tests may still add or retitle tests.

7. **`README.md`, `docs/USER_WORKFLOWS.md` and `docs/CONFIG_LOADER.md`**
   - No edits: none of them describes the lock rule. The only grep hit was the word "stale" in `docs/USER_WORKFLOWS.md:114`, which is about verification evidence.

**Not claimed**
- I made no statement about Linux or macOS runs of the process-space code. The implementer's report says only the win32 path ran.
- No CI or check results appear in the new text.
