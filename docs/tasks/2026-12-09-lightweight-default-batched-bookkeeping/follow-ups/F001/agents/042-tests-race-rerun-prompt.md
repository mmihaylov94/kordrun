The admission lock has landed (follow-ups/F001/agents/040-impl-b-lock-result.md). W-impl-b reports your race test
fails only in its own t.after cleanup: `ENOENT ... .scratch\hold\admission` at tests/verify-run-race.test.mjs:102,
because the fixture cleanup removes the project before your hook writes the hold and release files. Make those cleanup
writes tolerant of a removed directory (do not weaken any assertion), then run
`node --test tests/verify-run-race.test.mjs` twice and report both outputs. The machine is currently loaded by another
worker's parallel runs and an emulator, so report durations too. Owned file: tests/verify-run-race.test.mjs only.
