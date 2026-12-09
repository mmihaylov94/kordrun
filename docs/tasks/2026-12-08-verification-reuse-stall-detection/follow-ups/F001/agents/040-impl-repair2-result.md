<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
# F001 repair round 2 report (W-impl-a): latest open CI wait decides (F001-C1b)

`classifyAt` now picks the latest-started open CI wait, the same way it already picks user and usage-limit waits. The scoped tests all pass: 14 of 14.

## Diff (`tools/workflow/progress.mjs` only)
In `classifyAt`, one line changed and one comment was added:
```js
// F001-C1b: the latest-started open CI wait decides, as for user and usage-limit waits.
const ci = latestStarted(open.filter(wait => wait.kind === 'ci'));
```
This replaces `open.filter(wait => wait.kind === 'ci')[0] ?? null`. `latestStarted` is the existing helper, which picks the open wait with the greatest start time and prefers the later one on a tie. The file now differs from HEAD by 21 lines added and 9 removed, which includes the earlier F001-C1a change.

## `detectGaps` and `planProgressRecords` need no change
- **`detectGaps`** classifies through `classifyAt` at the midpoints between breakpoints. It already adds a "start plus CI threshold" breakpoint for every relevant wait, including whichever CI wait is now chosen. A CI wait also never yields `probable-stall`, so the gaps it records cannot change.
- **`planProgressRecords`** goes through `detectGaps` and `classifyProgress`, and `classifyProgress` calls `classifyAt`. It picks up the fix with no change of its own.

## Results
- `node --check tools/workflow/progress.mjs`: passes.
- `node --test --test-name-pattern="F001-1|AC12 CI wait|precedence" tests/progress-classifier.test.mjs tests/progress-runtime.test.mjs`: 14 tests, 14 passed, 0 failed. These include:
  - AC12 CI wait and the AC12 precedence table;
  - every F001-1 case, among them the C1a cases and the reviewer regressions (a) and (b) through both the CLI and the classifier.
