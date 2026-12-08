<!-- Coordinator note: Final report from W-tests for D043, as returned. -->

`world.cleanup` in `tests/kordrun-fixtures.mjs` now survives an EBUSY or EPERM on the world folder. `kordrun-cli` passed 30/30 in 136 s and `kordrun-repair` 34/34 in 116 s, run serially with me as the only runner.

The new fallback never ran in this run. No cleanup hit EBUSY, nothing was warned on stderr, and no `kordrun-s7-world-*` folders were left. I cannot reproduce the hosted-Windows EBUSY locally, so the fix is unproven against that failure. Only the hosted Windows run will show whether it holds.

What `world.cleanup` does after an EBUSY or EPERM:
1. **Wait for this world's processes.** It waits up to 30 s for every process listed in this world's `live.json` and `pids.json` that is still alive to exit.
2. **Kill only verified holders.** A process still alive after that is killed only if its command line names this world's directory. It reads the command line from `powershell.exe` with `Get-CimInstance` on Windows and from `/proc` elsewhere. A PID is never killed by number alone.
3. **Retry with a longer budget.** It then retries the removal with 40 retries at 500 ms.
4. **Warn, don't fail.** If the folder still won't go, it writes a stderr warning with the path and any known holders. It registers a best-effort removal at process exit, so a leftover temp folder no longer fails a test.
5. **Keep the real failure.** At the end it asserts that no collector still answers on this world's port. That check still fails the test, whatever happened to the folder.

I changed only `c:\Users\mmiha\Programming\kordrun\tests\kordrun-fixtures.mjs` and made no commits. The run logs are in `C:\Users\mmiha\AppData\Local\Temp\claude\s\115760940786\scratchpad\d43\`.
