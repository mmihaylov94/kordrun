# D033: W-tests (resume), acceptance harness fixes

The coordinator ran your acceptance script, `scripts/acceptance/step7-tarball.mjs`, on S3 (commit 0d6df93). The build
passed; the Windows service run passed 27 checks and failed 5, the same 5 in three runs. Read
evidence/010-acceptance-attempt1.md (causes and evidence) and decisions/009-acceptance-harness-fixes.md (what to change).
No product defect was found.

Change only `scripts/acceptance/step7-tarball.mjs`:
1. `check-sha256` and `check-t4` (and any other `check` before `init`): add `--install-dir <dirs.install>` in
   windows-service mode and `--no-collector` in portable mode.
2. Replace the script's use of the fixtures' `getHealth` and `postLogs` with local helpers that open a fresh connection
   per request (`node:http`, `agent: false`, `Connection: close`, a 5 s timeout). `getHealth` keeps its contract (the
   health object or null). `postLogs` returns the status or throws with the error code in the message. No retries.
3. Add the tail (last 60 lines) of `<dirs.data>/collector/collector.log` to the results meta in windows-service mode,
   redacted like the other values, read in the `finally` block before cleanup.

Do not run the acceptance script itself (it creates real scheduled tasks; the coordinator runs it). `node --check` on the
file is fine. Do not commit. Keep your turns few, and report the diff summary.
