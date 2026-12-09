# Check runner (D043, W-tests, resume): F001 snapshot 1

Snapshot 1 of follow-up F001: fingerprint 2b24998dff8b6c2e6bd8715a16efbe657e9d4c26cfbfffa477dda7587e0ebbca, manifest
follow-ups/F001/evidence/004-snapshot-1-manifest.json (all F1 to F7 changes: admission lock and hold, run-status-unknown,
shell lookup, port claims, shard script, workflow, docs). Non-audit writes are frozen; edit nothing. No other worker
runs checks; the machine is otherwise idle (no emulator).

Run, in this order, in the foreground, nothing in parallel:
1. `node C:/Users/mmiha/.claude/skills/kordrun/tools/workflow/plugin-runtime.mjs fingerprint` (must equal the value above).
2. `npm run check` once on Windows. Report exit status, the summary counts, every failing test with its message excerpt
   and every skipped test with its reason, and the bookkeeping replay table verbatim.
3. The port suites under parallel execution (F2): the 14 files listed in
   C:/Users/mmiha/AppData/Local/Temp/claude/s/130036855141/scratchpad/compare.sh (FILES=...), 3 runs with the default
   concurrency and 1 run with `--test-concurrency=8`, each `node --test <files>`. Report per run: exit, counts, and for
   each failure the message excerpt, and whether it is an address-in-use/port-claim failure or a /health timeout.
4. Linux: from PowerShell, `wsl.exe bash -l C:/Users/mmiha/AppData/Local/Temp/claude/s/130036855141/scratchpad/wsl-check-s1.sh`
   is wrong (Windows path); use `wsl.exe bash -l /mnt/c/Users/mmiha/AppData/Local/Temp/claude/s/130036855141/scratchpad/wsl-check-s1.sh`
   from PowerShell (Git Bash mangles the /mnt path). It copies the tree into WSL Ubuntu and runs `npm run check` with
   Node 22.23.5. Report its printed output verbatim.
5. The fingerprint again (must be unchanged).
Do not rerun a failing suite to get a pass; report what happened. Report the environment (Node versions, OS).
