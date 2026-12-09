Repair round 1 is finished on the test side. I ran the scoped command once: 137 tests, 134 passed, 2 skipped, 1 failed. I fixed that failure and confirmed it passes on its own. I have not re-run the full scoped command since that fix, and I did not run `npm run check`.

## Scoped run
- **Command:** the 7-file command from agents/021, including `config-v2` and `workflow.test.mjs`.
- **Result:** 137 tests: 134 passed, 2 skipped, 1 failed. Wall time 373 s.
- **The failure was a test error, not a defect.** My new m3 test expected `--agent android-ui` on an anchored specialist that is no longer declared to return `usage.agent` (exit 2). The runtime returns `blocked` with `agent.not-declared` (exit 1) instead. Its code comment says only the anchor's own agent reaches that check undeclared; any other undeclared agent still gets `usage.agent`.
- **Fix:** the test now expects the block for `android-ui`, and `usage.agent` (exit 2) for an unrelated agent, `ghost`. It passes on its own. Nothing else needed changing.

## Pinned assertions
- **m2:** `h.reject(attempt(glob), /a skill name matches/)` for `[tr]anslate`. The `trans*` and `t?anslate` cases use the same fragment.
- **m3:**
  - The diagnostic message is matched from `^project agent android-ui \(the agent of D001\) is no longer a specialist declared for implementer in the latest configuration resolution; rerun dispatch-profile with --agent kordrun:implementer`.
  - The built-in replacement reason is asserted equal to `agent changed since D001: android-ui→kordrun:implementer; a resume cannot change the agent`.
  - The test also asserts that resuming the undeclared anchored specialist is blocked.
- **m6:** every specific refusal fragment matched the current messages. No other mismatches.

No implementation defects found.

## Solo timings (m10)
I ran each file alone and set the measured weights in `scripts/test-shards.mjs`, dropping the 'estimated' marker for each.

| File | Tests | Solo (s) | Weight (was) |
|---|---|---|---|
| routing-skills | 15 | 79.6 | 79.6 (40) |
| routing-agents | 16 | 155.2 | 155.2 (60) |
| routing-record | 18 | 229.6 | 229.6 (90) |
| test-writer-routing | 6 | 53.7 | 53.7 (30) |
| config-specialists | 7 | 0.5 | 0.5 (1) |
| routing-replay | 2 | 58.6 | 58.6 (measured earlier) |

All six new files are now measured, and `node scripts/test-shards.mjs check` still passes. The estimated wall time per shard is now:
- Shard 1: about 377 s. It is still the slowest; its longest file is config-runtime.
- Shard 2: about 319 s.
- Shard 3: about 336 s, up from about 289 s.
- Shard 4: about 279 s.

## Files changed
All under `c:\Users\mmiha\Programming\kordrun\`:
- `scripts\test-shards.mjs`
- `tests\routing-agents.test.mjs`
- `tests\routing-skills.test.mjs`
