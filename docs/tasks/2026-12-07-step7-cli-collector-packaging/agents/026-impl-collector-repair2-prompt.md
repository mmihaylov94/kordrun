# D026: W-impl-collector (resume), repair round 2

Read decisions/007-review-dispositions-round2.md and the finding details in agents/025-reviewer-s2-resume-result.md.
You own B1, n1, n2, n3 and n5. Implement each one exactly as decision 007 states.

## B1: overlap guard

For the home:
- Refuse an install directory that equals the home or contains it.
- Allow an install directory inside the home, unless it equals or contains one of the home's own entries:
  `installation.json`, `kordrun.lock` or `releases/`.

The data directory and the Claude directory keep the check in both directions. Apply the same rule in `uninstallCollector`'s
`installOverlap`. The default layout must pass: home `%LOCALAPPDATA%\Kordrun`, install `...\Kordrun\collector`.

## n1: restore cleanup and the marker

- In `restoreFromMarker`, step 9 only warns.
- Refuse a marker path that is not a regular file, before any change, with a manual next step.

## n2: disabled task after recovery

`ensureCollectorRunning` enables its own task when the task exists and is disabled, even when the collector already
answers.

## n3: first-install error label

In `initForward`, label a thrown first install `collector-install-failed`.

## n5: orphaned JSDoc

Move `pathWithin` so that `insideRealDefault` keeps its comment.

## Ownership

You may edit only these files:
- tools/cli/lifecycle.mjs, state.mjs, main.mjs
- tools/workflow/collector.mjs, machine-local.mjs

You must not edit tests/ or docs. W-tests and W-docs work in parallel.

## Testing

The full Windows `npm run check` on S2 is running on this machine right now, in a separate clone. Until I tell you it
has finished, run only light targeted tests:
- `tools/workflow/collector.test.mjs`
- `tests/kordrun-guard.test.mjs`
- `--test-name-pattern` selections of at most a few heavy tests

Do not commit. Use isolated homes, `DayflowTest-*` task names and non-default ports. Never kill processes by image name.
Keep your turns few.

Return:
- Each change, as file:function.
- Changed reason or exit codes.
- Test commands with counts.
- What W-tests must adjust.
