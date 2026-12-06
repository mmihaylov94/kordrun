Mid-run message from the coordinator to W-impl-a during D021 (relayed from D022, W-impl-b):

One more small item in your file project-context.mjs, from W-impl-b's M2 fix: `machineDefaults(...)` and
`resolveMachineLocal(...)` now return a labels-only warning when both default collector directories exist (the
default is left out instead of throwing). `loadProject` (project-context.mjs:45-48) currently drops
`machine.warnings` on the success path. Append `machine.warnings` to the loader result's `warnings` so the user
sees it; keep calling `machineDefaults(...)` as now. W-impl-b's test ML-19 covers the resolver side; add an
assertion where convenient that the warning reaches the loadProject result and contains no path.
