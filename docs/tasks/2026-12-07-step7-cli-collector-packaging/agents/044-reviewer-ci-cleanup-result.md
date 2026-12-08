<!-- Coordinator note: # D044 result: reviewer, hosted-CI cleanup fix (3f58339), as returned. -->

**D044: hosted-CI teardown fix, `world.cleanup` in tests/kordrun-fixtures.mjs (3f58339)**

**Verdict:** No blocker or major finding. The new code only kills processes it has confirmed belong to this world, and it removes nothing outside the world folder. Downgrading a leftover folder to a warning hides only temp-folder hygiene, not a product result. I reviewed the current file at 3f58339; I could not run `git diff`.

**Can it kill another process or remove anything outside the world folder?**
- **New kills are safe.**
  - It only considers PIDs that this world listed in `live.json` or `pids.json` and that are still alive (:771-775).
  - It kills one only after reading the process's command line and finding this world's folder in it (:787-793).
  - World folder names come from `mkdtemp`, so they have a fixed length and one world's name cannot appear inside another's.
  - If the command line cannot be read (CIM or `/proc` fails), the process is not killed.
- **Removal stays inside the world folder.** The fallback deletions at :796 and :799 run only after `guardedRemove` has accepted `dir`. An assertion failure in `guardedRemove` has code `ERR_ASSERTION`, which is rethrown at :779, so the fallback never runs on an unchecked path. `dir` is a constant set when the world is created.

**Does it hide a real failure?**
- The warning applies only to EBUSY/EPERM on the fixture temp folder after a bounded wait and kill. A product leak on the product's own path would already fail in the test body, because uninstall's `install_removed` and the stop checks are asserted there.
- The new end-of-cleanup check (:803), that nothing still answers on the world's port, is stricter than before. Because it is a single probe, a missed probe passes rather than fails, so it cannot add a false failure.

**Findings**

**Minor**
1. **The roadmap's "documentation only" sentence is now false** (WORKFLOW_PLATFORM_ROADMAP.md:133, "Later commits change only documentation, so the final tarball's release_hash differs"). `tests/*.mjs` is packaged, so 3f58339 adds a non-documentation file to the final tarball. Decisions 008 and 011 said the same. Fix the sentence to name `tests/kordrun-fixtures.mjs` (test teardown only), and check that the manifest diff against the accepted S4 tarball shows only that file plus documentation.
2. **A this-world process that survives the kill is only warned about.** If a confirmed holder is still alive after `taskkill`, the code just warns on stderr (:798), and node's test summary may not show stderr. That process can stay running on the runner. Report it with `t.diagnostic`, or fail when a confirmed holder of this world is still alive after its kill.
3. **The port-based kill can hit another world's collector** (older code, now called twice, at :777 and :783). `killAll` kills whatever pid and `supervisor_pid` answer on `world.port` (:757-768). If this world's collector stopped and another world later got the same free port, cleanup would kill that world's collector. Check the health response's data directory or install path against this world before killing.
4. **Worst-case cleanup is long against the CI margin.** On the EBUSY path, cleanup can take roughly 3 s of first retries, two `killAll` runs of up to 15 s each, a 30 s wait, and 20 s of `rmSync` retries. Run 1 had two such hits and left about 2.5 minutes of margin on Windows (evidence 021), so this is worth watching for MA5.

**Nits**
- `taskkill /T` kills a process tree based on parent PIDs, which Windows can reuse. There is also a short gap between reading the command line and killing.
- ENOTEMPTY (a Windows delete still pending) is not handled the same way as EBUSY/EPERM (:779).
- Each world that hits the fallback adds a `process.once('exit')` listener. More than 10 trigger a `MaxListenersExceededWarning`.
- The `createWorld` doc comment (:706-710) still says the cleanup removes the directory.
- The fix is unproven: the fallback never ran locally (agents/043). Only the next hosted Windows run will show whether it holds.
