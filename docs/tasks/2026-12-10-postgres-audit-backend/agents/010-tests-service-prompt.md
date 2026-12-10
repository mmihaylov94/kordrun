# Test writer resume (D010, W-tests) — service tests

The service package landed (agents/006-impl-service-result.md: read its deviations 1-10 and open questions; they are
accepted for now, pending review). Write `tests/audit-service.test.mjs` per plan revision §7.2/§7.1 against the actual
service code (bin `node service/bin/kordrun-audit.mjs serve` prints one JSON line with `listen_port` when ready; pass
`--listen-port <free>`; registration errors use 400/422 `invalid-request`; `role_checks` IDs as reported). Also re-check
`tests/audit-schema.test.mjs` and `tests/audit-service-unit.test.mjs` against the real module exports and fix
mismatches. `audit-sync`, `audit-e2e-feature` and `audit-e2e-bug` still wait for the runtime implementer (do not write
them yet). Locally real PostgreSQL is unavailable: run each touched file once and confirm it skips with the planned
reason (unit file must pass). Report per file with exact counts.
