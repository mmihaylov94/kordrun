My gate closes on the code and the docs, pending your final scoped check results; I ran no checks myself. I found no blocker and no major issue. Six minor items are listed below; none blocks the gate.

## (1) n1, n2 and the prune scope

- **n1: closed.**
  - `project-context.mjs:272` now prints the same conditional fallback for existing-remote mode as for new branches: `(if git reports it unmerged: git update-ref -d refs/heads/<b> <baseCommit>)`.
  - The n1 test checks the command order and that no restoring `update-ref` line appears. It then runs the printed commands and confirms they remove the branch.
- **n2: closed.** The comment at `plugin-runtime.mjs:216` is fixed.
- **Prune scope: closed in the code.** `project-context.mjs:124-153` runs `git worktree prune` only when `git worktree list --porcelain` still lists our temporary worktree. The match ignores separator and trailing-slash differences, and case on Windows. If the listing itself fails, prune runs anyway.

**Could the new tests fail without a defect?** In principle yes, but it is unlikely. Both prune-scope tests (`tests/config-runtime.test.mjs:1386-1414`) only reach the path where `git worktree remove` succeeds:
- In test 2 the hook just exits 1 and leaves the worktree clean. Git releases the worktree lock before running the hook, so `remove` works and prune is never reached.
- Test 3's successful start likewise removes its clean temporary worktree, so prune is never reached there either.

That has two consequences:
- **The tests don't really test D-06.** They would also pass with the pre-D-06 code. The branch that skips prune is not exercised; I1 says so too.
- **They depend on the environment.** If `remove` failed for an outside reason, such as a Windows file lock, our entry would still be listed. Prune would then run repo-wide, as designed, and clear the unrelated stale entry. The test would fail with no code defect.

The probability is low. I'd note it as a known limitation and not change the code.

## (2)–(4) Documentation

**Checked and correct:**
- **Lists:** the enforced and guidance lists in `plugin/docs/WORKFLOW.md:95-105` match `summary()`.
- **Exact messages:** "task.json is immutable; restore it from git", "configuration changed since the last resolution; run runtime resume <task> first", "configuration not recorded" and "Configuration evidence is written only by the runtime." all match the code.
- **D-05 rules:**
  - The stricter start appears in `WORKFLOW.md:61-64`, `USER_WORKFLOWS.md:99` and `VALIDATION_CASES.md:347`.
  - "Report and fingerprint need a valid file but not a committed one" appears in `WORKFLOW.md:9-10`, `CONFIG_LOADER.md:116` and `USER_WORKFLOWS.md:94-95`.
- **Prepare before start:** stated in `WORKFLOW.md:49-54` and `USER_WORKFLOWS.md:112-114`.
- **Audit schema:** the fields, phase values, changed-source labels and path pattern in `AUDIT.md:114-139` match `task-record.mjs`.
- **Gates and permissions:** the skill text on profiles matches D-01. It says to dispatch with the installed profile and record `requested_*` only for values actually sent. No gate is weakened. The skills keep "not automatically granted permissions", and `WORKFLOW.md:97-99` keeps "never relax a shared gate".
- **AGENTS.md and CLAUDE.md:** they agree with each other.
- **No platform claims:** none of the changed docs claim a CI or Linux result. `CONFIG_LOADER.md:147` and `VALIDATION_CASES.md:326` say so explicitly.

**Minor findings:**
1. **AUDIT.md example contradicts its own text.** The example at `AUDIT.md:120-124` shows `"phase": "start"` with a non-empty `changed_sources`. Line 126 says it is empty at start. Change the example to `"phase": "resume"`, or to `"changed_sources": []`.
2. **`record` is described too broadly.**
   - `WORKFLOW.md:5-9`, `CONFIG_LOADER.md:116` and `USER_WORKFLOWS.md:89-95` say an invalid or uncommitted file stops `record`.
   - That is not true for a historical bootstrap task that has not yet adopted configuration. `taskContext` returns early (`plugin-runtime.mjs:259`) without loading the configuration, which matches plan §5.4 ("bootstrap tasks behave as today").
   - Fix the docs to say "record for a configured task".
3. **"As planned" is wrong.** `VALIDATION_CASES.md:347` says the stricter start was "as planned". It was an implementer deviation accepted in D-05; say "accepted in D-05".
4. **Immutability is overstated.** `AUDIT.md:138` says task.json "is immutable" for all new runtime tasks. The runtime enforces that only for configured tasks.
5. **CLAUDE.md is slightly narrow.** `CLAUDE.md:12-13` says the loader is consumed "only by plugin task startup and resume". In fact prepare, bind, record, report and fingerprint also load it. AGENTS.md uses the same scope, so the two stay consistent; the wording change is optional.
6. **Tests:** the prune-scope test limitation described in (1).

Files reviewed:
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs`
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs`
- `c:\Users\mmiha\Programming\kordrun\tests\config-runtime.test.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\task\SKILL.md`
- `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
- `c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md`
- `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md`
- `c:\Users\mmiha\Programming\kordrun\AGENTS.md`
- `c:\Users\mmiha\Programming\kordrun\CLAUDE.md`
- `c:\Users\mmiha\Programming\kordrun\README.md`
