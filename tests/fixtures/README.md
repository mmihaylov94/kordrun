# Test fixtures captured from the 1a044c8 runtime

These files are static data. Nothing at test time depends on commit `1a044c8` being available (hosted CI uses a shallow checkout).
Neither fixture holds a machine path, a home directory or a credential; the tests assert this.

## legacy-cli/golden-1a044c8.json (tests/legacy-cli.test.mjs, LC-01b)

The observable output (exit status, stdout, stderr, `task.json`, `status.md`, prompt, branch, `git status`) of the unconfigured
legacy launcher `tools/workflow/start-task.mjs` of commit `1a044c8` for the fixed scenario `legacyCliScenario`
(tests/step5-fixtures.mjs): a feature start, a bug start, and three refusals. Today's date is stored as `<DATE>`, the temporary
project path as `<ROOT>`, commit hashes as `<COMMIT>`; `created_at` is removed.

Captured on 2026-12-06 with:

    SCRATCH=$(mktemp -d)
    git show 1a044c8:tools/workflow/start-task.mjs > "$SCRATCH/start-task-1a044c8.mjs"
    node tests/fixtures/capture-legacy-cli-golden.mjs "$SCRATCH/start-task-1a044c8.mjs" tests/fixtures/legacy-cli/golden-1a044c8.json

(`git show` output sha256 `9576bd2b660c375a268a2b2793c8601589c9e9e43edd8c2ec9aaaccd5686a5a2`.) LC-01d re-runs the old launcher
when the commit is available and compares it with the same golden.

## historical-resume/ (tests/historical-resume.test.mjs, R2-11)

One configured task created by the `1a044c8` runtime (`plugin-runtime.mjs start`), in the deterministic configured project
`deterministicConfiguredProject` (tests/step5-fixtures.mjs: the `createProject` defaults with the single commit re-created at fixed
author and dates, so the base commit `a2dd4d30dbab257664b96d8043ebf8b5705c61de` is the same everywhere).

Captured on 2026-12-06 with:

    git archive --format=tar -o "$SCRATCH/runtime.tar" 1a044c8   # extracted to "$SCRATCH/old"
    node tests/fixtures/capture-historical-resume.mjs tests/fixtures/historical-resume

The script extracts that archive, runs `node "$SCRATCH/old/tools/workflow/plugin-runtime.mjs" start historical --prompt-file ...`
in the deterministic project and copies the resulting folder `work/audit/2026-12-06-historical`.

The recorded resolution names the shared defaults label (`shared:<package version>`) and hash. The label is informational. If the shared defaults
file changes, resume correctly reports `shared` as changed and HR-02 fails; a package version bump alone changes only the label and
does not (decision 006). That failure is the signal to decide whether the
change must stay compatible with tasks recorded earlier, not a reason to edit these files by hand.
