Actual result of D035 (W-reviewer targeted re-review of the step 8 prose, snapshot S5), as returned in the completion
notification. Harness entities `&lt;`/`&gt;` restored to `<`/`>`.
Usage reported: 26 tool uses, 192344 ms (this run).

---

# D035: review of the step 8 prose changes (snapshot S5, fingerprint bb2fde9d…77b7a22)

The prose matches the code and nothing claims hosted CI results or merges. No merge blocker. One should-fix: a test-count claim in the roadmap that no committed evidence backs. Four minor items.

I had no shell and ran nothing; this is read-only, based on reading the files.

## Merge blockers

None.

## Should fix

**P-1. The S4 full-check numbers in the roadmap have no evidence (owner: coordinator).**
- **Where:** `c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md:69` says "`npm run check` on WSL Linux, 1240 tests, 1203 pass, 0 fail, 37 skipped".
- **Problem:** this sentence links no evidence. Searching the whole task directory for "1203" or "1240" finds nothing, so no committed file backs these numbers.
- **Fix:** either record the S4 run in an evidence file and link it, or drop the numbers and rely on evidence 015.

## Minor

**P-2. CI-23 is missing from two coverage rows.**
- **Where:** roadmap `:84` (row 6) and `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md:413` both say "CI-01 to CI-22".
- **Problem:** CI-23 (`c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs:685`) is the test behind the rewritten decision rule at contract `:390`.

**P-3. One sentence implies a push was attempted in the Claude run.**
- **Where:** `VALIDATION_CASES.md:410` says "a guarded push refused, in the Dayflow CLI flow … and the short Claude run ([evidence 014])".
- **Problem:** evidence 013 shows only the `ls-remote` and PR-list checks around the Claude sessions. Push tools were refused there and no push was tried. If 014 repeats 013, this sentence is false for the Claude run.
- **Fix:** reuse roadmap row 4's wording (`:82`), which keeps the two runs apart.

**P-4. Row 15 relies on a worker's report and may describe pull requests that don't exist yet.**
- **Where:** roadmap `:93` (row 15).
- **Test counts:** "231 tests, 229 pass … on Windows and WSL" comes from a worker's own report (`agents/028-dayflow-r2-8-result.md:25-26`), not coordinator evidence, and is not linked.
- **Pull requests:** "documented in both PRs" asserts PRs that 028 says were not pushed. If they are not open when this is committed, it describes a future state.
- **Fix:** say "on both PR branches". Contract `:377` has the same phrase, though S5 did not change it.

**P-5. Row 12's "exact candidate" refers to the S4 candidate.**
- **Where:** roadmap `:90` (row 12).
- **Problem:** the live run used S4's candidate `b1ef4a7a…`. The final candidate (`ac206032…`) differs by the skill and `WORKFLOW.md` prose changed in S5.
- **Status:** `:69` discloses this and the row names the candidate, so nothing is false.
- **Fix:** add "(S4 candidate; the final candidate differs only in packaged prose)".

## Checked and satisfied

**Changed statements against the code:**
- **Contract §4** (`c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_CONFIG_CONTRACT.md:112`), the R2-1 set-aside: matches
  - the cleanup only while no record references the evidence (`c:\Users\mmiha\Programming\kordrun\tools\workflow\task-record.mjs:872`, `:1041`);
  - the reuse of identical bytes and the `.orphaned-<k>` rename (`:982-997`);
  - `set_aside_evidence` in the override output and the resume note;
  - the lock with exit 3 `task-locked`.
- **Contract `:380`:** the override output fields match `c:\Users\mmiha\Programming\kordrun\tools\workflow\plugin-runtime.mjs:637-641`, and `task-locked` is under exit 3.
- **Contract `:381`, Task write lock:** matches `task-record.mjs:898-973`. The claim "every consumer then stops with `config-changed-unresolved`" is true:
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\delivery.mjs:210`;
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs:687`;
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\dispatch-profile.mjs:200`;
  - `c:\Users\mmiha\Programming\kordrun\tools\workflow\verification.mjs:513` and `:676`;
  - override at `plugin-runtime.mjs:610`;
  - all of these key off `changedSources` with the override set (`plugin-runtime.mjs:325`, `c:\Users\mmiha\Programming\kordrun\tools\workflow\project-context.mjs:355`).
- **Machine-local warnings in recorded evidence:** contract `:382` and `c:\Users\mmiha\Programming\kordrun\docs\CONFIG_LOADER.md:114` match `changedSources`, which compares only the project file, the shared label and the override set. They also match the warnings joining the recorded resolution.
- **Contract `:390`, the R3-7 decision rule:** matches `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-inventory.mjs:614` and `:642-648`. Only a file with `scan.status` `unsupported` (`:500`) may take a decision for an unlisted job key; an `unreadable` file (`:535`) still refuses.
- **Packaged prose:** `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md:138-147`, and the skills (task and bug at `:39-40`, follow-up at `:31`) for `task-locked`, including "never act on the instruction unrecorded".
- **"Full YAML parsing":** `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md:172` and `c:\Users\mmiha\Programming\kordrun\README.md:17`.

**Claims against the evidence they link:**
- **Evidence 007** (S4 repeat at `5d4c7a2`, 34 of 34) supports roadmap `:89` and VALIDATION_CASES `:417`.
- **Evidence 012** supports:
  - rows 1, 3, 4, 7 and 12, including the 1218 host tests, the two overrides with a new-process resume, `argv: {}`, the refused `published` record and the guarded push;
  - the lock check showing 0 lock files.
- **Evidence 013** supports rows 3, 4, 7, 10 and 13. So their links to 014 hold if 014 matches 013.
- **Evidence 004** has an S4 repeat (`:26-28`), supporting "historical task reports unchanged" at `:69`.

**Hosted CI, merges and private data:**
- `c:\Users\mmiha\Programming\kordrun\AGENTS.md:19-20`, `c:\Users\mmiha\Programming\kordrun\CLAUDE.md:18` and `README.md:17` point to the pull request for hosted CI results.
- Roadmap `:69` says "Nothing in this document is a CI result", and rows 6 and 14 stay pending.
- No changed line claims a merge.
- The changed text contains no machine path, user name or credential; it uses placeholders only (`<git-dir>`, `%APPDATA%`, `<k>`).

## Not checked

- Evidence 014 and 015, which don't exist yet.
- Roadmap lines 4 and 154.
- VALIDATION_CASES rows outside 400-422.
- Parts of the contract the brief didn't list.
