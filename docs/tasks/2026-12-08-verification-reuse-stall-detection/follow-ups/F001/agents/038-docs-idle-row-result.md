<!-- Saved by the coordinator from the agent's task-notification result text; the runtime output file was empty. -->
I made two edits in `docs/USER_WORKFLOWS.md` and touched no other file. I ran no tests and did not re-read `progress.mjs`, so the wording follows F001-C1a as you described it.

**Diff**

```diff
-| `idle` | No pending work | Nothing |
+| `idle` | No pending work: no dispatch awaits its result, the current scope has its final outcome, and no CI or user wait opened after that outcome is open | Nothing |
```

```diff
 | `probable-stall` | ... | Check whether the work is running. If you stop it yourself, continue with `runtime resume <task-dir>` |
 
+A CI or user wait declared after the final outcome (for example while waiting for the PR checks) keeps `runtime progress` at `waiting-ci` (then `long-running` past the CI threshold) or `waiting-user` until its end record. Waits opened before the outcome, and waits of other kinds, do not.
+
 Inside a user, CI or usage-limit wait the state is never `probable-stall`, ...
```

The text near the table doesn't tell the coordinator to declare a CI wait after publication, and it doesn't say the state is idle after the outcome. So I left it alone and added the sentence after the table instead.

The file is `c:\Users\mmiha\Programming\kordrun-verification\docs\USER_WORKFLOWS.md`.
