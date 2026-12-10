# D015 test writer resume (W-tests): bound the replay's run time

## Changed behavior
No implementation change. The replay check test took 514 s locally, while its shard weight is
estimated at 100 s, and bookkeeping-replay is measured at 128.8 s. That much time per run would strain the
Windows CI shards. It is also inconsistent with a change that is about efficiency.

## Relevant files
tests/routing-replay.test.mjs, tests/routing-fixtures.mjs (yours), scripts/test-shards.mjs (yours).

## Existing coverage
Your passing replay (agents/014-tests-integrated-result.md).

## Scoped test command
`node --test tests/routing-replay.test.mjs`, then the six-file scoped command once at the end.

## Tasks
1. Bound the cost without weakening what is measured:
   - **Before:** compute the counts from the committed fixture. It is the recorded history, so it needs no
     re-recording. Keep only the real command executions that the before pattern repeats, or derive
     them, and state which in the output.
   - **After:** record with the existing batch input. Where events are ready together (checkpoint +
     dispatches, results + next dispatches), put them in one `batch` record, which the request also asks
     for. Report the record calls with batching.
   - Keep the real `verify run` invocations and the `already-verified` repeat. Keep every recorder refusal
     assertion. Use in-process APIs only where the runtime path itself is not under test.
2. Target well under 120 s on this machine. Measure it, and set the measured weight in
   scripts/test-shards.mjs, removing the 'estimated' marker for any file you measured alone.
3. Re-run the six-file scoped command once, as one clean run, and report the totals, the per-file
   durations and the new replay table verbatim.

Never weaken an assertion. Do not run `npm run check`. Report before the turn limit.
