# D004 planner resume: plan revision 2 (W-planner)

Your draft (agents/001-planner-result.md) went through clarification and critique:
- User answers: clarifications/001-questions-answers.md (all four of your recommendations chosen).
- Critique: agents/003-critic-result.md. Coordinator dispositions: decisions/002-critique-dispositions.md
  (every finding accepted; M9 with a narrowed hosted claim). Read both; they are the changes to make.
- Coordinator evidence: evidence/001-npm-prefix-probe.md (A1 confirmed on Windows).
- Reusable lock helpers exist in tools/workflow/task-record.mjs (`lockProcessSpace`, `sameProcessSpace`,
  around lines 898-1100); check whether they fit the Kordrun home lock.

Produce **plan revision 2** as a delta that implementers can work from directly. Do not repeat unchanged
sections; reference them by section number. Include:
1. Revised architecture deltas for every accepted finding (check command and tar reader, switch/restore order,
   pending record and two-component recovery, `--tarball` retention and CLI rollback command, plugin prebuilt in
   the release stage, no-manifest behavior, lock and home handling, guard extension, health identity, version
   string, unmanaged collector refusal).
2. Settled interfaces, exact enough to code against: module paths and exported function signatures with return
   shapes and error reasons; the JSON schemas of `kordrun-release.json`, `installation.json` (including `pending`),
   the lock file, the CLI result object; exit codes; the full refusal reason list.
3. The updated acceptance criteria table (renumber only if needed; keep AC IDs stable where possible) with
   truthful check types per the dispositions (M9 hosted claim narrowed; M3 isolation snapshot; M8 release_hash
   tie; B2 distinct collector versions).
4. Ownership for at most two implementers and one test writer, disjoint files, with the order of work (what can
   run in parallel, what waits for settled outputs). Put the opt-in acceptance script
   (`scripts/acceptance/step7-tarball.mjs`, outside the packaged `scripts/*.mjs` glob — confirm the glob does not
   match subfolders) with the test writer. Docs are drafted later in the verification wave; list which docs change.
5. Any remaining risk or assumption (A2, A3) with the fallback.

Keep it as compact as the content allows. Return revision 2 as your final result. Do not implement.
