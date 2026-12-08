<!-- Coordinator note: # D053 result: W-reviewer, gate (F001), as returned. -->

D053 result: W-reviewer gate

**The F001 review gate is closed.**

**Check results (evidence 003).** I accept them as passing. They ran on snapshot db08077a…, after the D049 and D050 code and test changes.
- **Windows (Node v26.13.1):** 226 of 226 passed.
- **WSL2 (Node 22.23.5):** 223 passed and 2 Windows-only tests were skipped. The one failure was `package.test`: the coordinator's run script gave `npm_execpath` a path that does not exist (`Cannot find module …/npm-cli.js`). It passed 2 of 2 when rerun with the correct npm path, so it was a harness fault, not a product one.
- **Ownership file:** 16 of 16 on both platforms. This is the file that reproduced the defect on the unfixed code (D045 cases 1, 2 and 4).
- **D052 timing:** D052 came after this snapshot but changes only the two docs files, which none of the suites read.

**D052 docs now match the code.**
- **`app` refusal** (USER_WORKFLOWS.md:199, AGENT_AUDIT.md:164-165): `collector-unmanaged` applies only to `install.json` or an `app` folder. A file or link named `app` gets `collector-dir-not-empty`. This matches `collectorPreflight` (lifecycle.mjs:316-317, then the non-empty branch).
- **Linked install directory and the warning** (USER_WORKFLOWS.md:246-249, AGENT_AUDIT.md:168-172): a link is never removed, only the owned entries in its target. `collector-dir-kept` appears when unrelated entries remain, when the directory is a link, or when it is still in use. This matches collector.mjs:1604-1616 (`'.'` for a link or an emptied directory that cannot be removed) and lifecycle.mjs:1083-1086.

**One nit, not blocking.** "The warning is shown whenever the directory is left in place" is slightly too broad. If a directory no longer holds `install.json` or an `app` folder (for example, a retried remove after only `app.old` is left), `remove` leaves it in place with no warning (collector.mjs:1598-1599).

**Still open outside this gate:**
- the hosted CI result for the PR head (Node 22 on Windows is covered only there);
- the decision 001 known limit (`app*` folders are deleted recursively during an update or recovery), which goes in the F001 outcome.
