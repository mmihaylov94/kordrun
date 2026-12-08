<!-- Coordinator note: Final report from W-tests for D037, as returned. -->

All four files pass on the first run, with no product disagreement with decision 010. The run was serial with the default suite concurrency, and I was the only runner.

| File | Result | Time |
|---|---|---|
| `tests/kordrun-plugin-only.test.mjs` | 8/8 | 40 s |
| `tests/kordrun-guard.test.mjs` | 12/12 | 28 s |
| `tests/kordrun-cli.test.mjs` | 30/30 | 95 s |
| `tests/compat.test.mjs` | 10/10 | 1 s |

Before running I made two edits, both only in `tests/kordrun-plugin-only.test.mjs`:
- **`doctor` pinned:** `doctor` must exit 1, and the problem (`incompatible-audit-layout`) must be among its warnings. Both held on the first run.
- **Conflict test added:** a new test sets `KORDRUN_AUDIT_HOME` and `DAYFLOW_AUDIT_HOME` to different stores. For a plugin-only installation, `update` is refused as `audit-store-unresolved` (component `compat`, exit 1). `doctor` exits 1 with an `audit-store-unresolved` warning. Nothing changes either way.

My earlier guess was right: an invalid explicit machine file under the guard also gives `audit-store-unresolved`. That test passed unchanged.

The 8 tests in the new file:
- `check <T4> --no-collector` against a layout 1 store, and with no store, on both platform values.
- `check <T4>` and `update` with the T4 CLI on a plugin-only install, on both platform values.
- `doctor` and `rollback`.
- The invalid machine file.
- The store conflict.
- The collector path.

I made no assertion changes beyond those two, and no commits. The new file is `c:\Users\mmiha\Programming\kordrun\tests\kordrun-plugin-only.test.mjs`. It is not yet in `npm test`; the coordinator adds it.
