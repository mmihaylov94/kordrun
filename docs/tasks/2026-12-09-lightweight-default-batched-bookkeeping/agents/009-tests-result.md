Phase 1 is only partly done. Four files are written and pass `node --check`. `tests/ci-wait.test.mjs` and `tests/bookkeeping-replay.test.mjs` do not exist yet, and none of the suite edits have been made. I ran no suites, as briefed, because the implementation files don't exist yet. I did run the preload and fake `gh` by hand, and they work.

## Files written

All are in `c:\Users\mmiha\Programming\kordrun\tests\`.

- **`bookkeeping-replay-fixtures.mjs`** holds the shared fixtures.
  - A fake `gh` plus fake clock, installed into the runtime through `node --import`. It wraps `child_process` for `gh` calls only, answers from a scenario file, and logs every call. It can fake `Date` and `setTimeout`, or shorten any timer of a minute or more to 1.5 s and log it.
  - The fake project check `fake-check.mjs`. It logs executions to the ignored `.scratch` folder and reacts to control files: fail, hang, touch, print, args, stdin and block.
  - Shell discovery, a Dayflow-shaped version 2 config with files and decisions, and device-section builders.
- **`route-record.test.mjs`** covers criteria 1 to 8: first and second routes, the dispatch table for feature and bug tasks, record-time-only enforcement, the `workflow` wiring through the CLI, follow-up scopes, and the `Route:` status line and ledger rows. Criterion 8 also has a golden comparison. I generated the golden status and ledger from the HEAD (9028ca8) recorder and embedded them.
- **`batch-record.test.mjs`** covers criteria 9 to 14.
  - Per-event records, the envelope, and the batch hash computed independently from the canonical raw events.
  - Malformed batches, all-or-nothing validation, the same-batch result refusal, and configured profile evidence.
  - Retry: `already-recorded`, `completed-retry` after deleting the last records, `batch-conflict`, and sequential IDs.
  - Lock exit 3 with a fake race, and equal reports, CSV, Markdown and follow-up window for batched and single records.
- **`verify-run.test.mjs`** covers criteria 15 to 25.
  - The same selection as `verify select`, stdin closed, schema 3 contents and hashes, and reused or covered commands not executing.
  - Tamper variants and the two-step device flow (including device reuse from schema 3).
  - Kill-and-retry and the `abandoned_runs` variant, already-verified, and failed with `--rerun`.
  - Timeouts with whole-tree kill, `changed-during-run`, and the real-shell corpus, which asserts shell availability on CI.
  - Committed-config-only, `shell-unavailable`, scrubbing, withheld streams, the 64 KiB tail, v1 and unconfigured, and 2→3 and 3→2 chains.

## Not done

- `tests/ci-wait.test.mjs` for criteria 26 to 29. The fake `gh` and clock are ready for it. The plan is to drive the CLI with the preload, and with the Dayflow-shaped fixture.
- `tests/bookkeeping-replay.test.mjs` for criterion 31, the replay table. The design is settled.
- Criterion 30: the edits to `tests/verification.test.mjs` (guard regex, allowed imports, hook-path forbidden list, artifact list), `tests/plugin.test.mjs`, `tests/plugin-install.test.mjs`, and the `package.json` test script list.
- Criterion 32 is a documentation criterion; I wrote no test for it.
- The criterion 27 and 28 assertions are not written. They are the call log, poll-directory behaviour, `ready_observed_at` and `--once`.
- Fail-closed scrubbing is only tested through a drive-path leak (`Z:\...`).

## Interface questions

1. **`ci wait` and `verify run` injection.** Neither module's exported API is pinned, so the tests use the CLI plus the preload instead. If implementer B uses `spawn` for `gh` rather than `execFile`, `execFile` is mocked by default and `spawn` is also mocked, so both work. The timeout tests assume timers are armed with `setTimeout(ms)` at the exact limit: `expected_minutes` × 3, `--timeout-minutes`, or 60.
2. **Batch details I assumed:**
   - The batch hash is `sha256(canonicalJson(rawEvents))`, hex of the UTF-8 text.
   - The envelope is `record.batch = {id, index, count, sha256}` with consecutive indexes. The base is not asserted.
   - Paths in the batch output end in `records/NNNNNN.json`.
   - A batch given recording time `now` applies it to every event.
   - The refusal messages contain `batch-dispatch-result` and `batch-conflict`.
3. **Device flow.** A first step with `device: null` on a project that declares shared paths is refused by the existing C12 and N1 rules. Such evidence cannot be a prior (`prior.invalid`). So my step 1 passes planned cases through `--annotations` (expanded scope, no runs), which gives `incomplete`. Does implementer B intend a null-device step 1? That would conflict with criterion 17 as worded.
4. **Evidence layout.**
   - `evidence_path` and the stored paths can be repo-relative or task-relative; the tests accept both.
   - I assumed the stream object carries `withheld: true` and that `summary` is null for a withheld command.
   - I assumed `shell_executable` is a bare name, not a path.

On Windows, `verify run`'s configured `extra_args` can't contain `"`, a trailing backslash, or batch metacharacters unless `argv[0]` is non-batch-capable. The corpus test therefore uses `node.exe` there and leaves out `"` and trailing backslashes. So the double quote and trailing backslash are only exercised on Linux.
