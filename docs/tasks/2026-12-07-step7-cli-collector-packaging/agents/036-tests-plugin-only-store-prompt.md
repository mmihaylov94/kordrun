# D036: W-tests (resume), repair round 3 tests and the acceptance report fix

The user authorized one extra repair round (clarifications/002-plugin-only-layout-gap.md). Read
evidence/011-acceptance-attempt2.md and decisions/010-repair-round3-plugin-only-store.md. I2 implements decision 010 in
`tools/cli/**` in parallel (D035); write your tests against the settled behaviour, not against its code.

1. A new `tests/kordrun-plugin-only.test.mjs` (the coordinator adds it to `npm test`), with fixtures, for both a Linux
   and a Windows platform value where your fixtures allow it:
   - `check <T4> --no-collector` before init with a layout 1 store at `--data-dir`: `incompatible-audit-layout`, exit 1,
     snapshot unchanged. Without a store: `checked`, exit 0.
   - A plugin-only installation (init `--no-collector`) whose store resolves through `KORDRUN_AUDIT_HOME`: `check <T4>`,
     and `update` with the T4 CLI, are refused with `incompatible-audit-layout`, exit 1, and change nothing. `doctor`
     reports the problem when the active release is T4-like, if your fixtures can set that up; otherwise say so.
   - `rollback` to a retained release whose compatibility excludes the store layout is refused, if your fixtures can set
     that up; otherwise say so.
   - A store resolution error gives `audit-store-unresolved`, exit 1.
   - The collector path is unchanged (one existing-style T4 refusal with a collector still passes).
2. `scripts/acceptance/step7-tarball.mjs`: the portable `report` check passes `--data-dir` to `kordrun report`, which
   accepts only `--home`; remove it (the environment already sets `KORDRUN_AUDIT_HOME`). Check the other portable calls
   against `ACCEPTS` in tools/cli/main.mjs.

Do not run anything until the coordinator tells you D035 has joined; then run only your new file and
`tests/kordrun-guard.test.mjs`. Do not commit. Keep your turns few.
