F1, F3 and F4 are done (D031), all inside `service/**`. On the WSL throwaway cluster, W-tests' updated `audit-service` file now passes 25/25 against the new code.

**F1, request identity** (`service/lib/ingest.mjs`)
- New `checkRequestKeys(requests)` runs inside the batch transaction, after the idempotency replay check and before any write.
- A request is refused with 422 `request-key-mismatch` when its raw event has a request ID and its `source_key` differs from `requestSourceKey(raw)`. "Has a request ID" means `requestIdentity(raw) !== null`, i.e. a non-empty `request_id` or `client_request_id`. The details give only the request's index.
- `requestIdentity` and `requestSourceKey` are imported from `tools/workflow/audit-hash.mjs`, so the service uses the runtime's exact definition.
- Requests with neither ID keep the client's key. `ON CONFLICT (project_id, source_key) DO NOTHING` is unchanged, and duplicates are still reported as `requests.existing`.

**F3, request-keys route** (`service/lib/queries.mjs`, `service/lib/validate.mjs`, `service/lib/service.mjs`)
- `GET /v1/projects/{p}/tasks/{audit_id}/request-keys?after=&limit=` returns `{source_keys, next_after}`.
- Keys are sorted in byte order and paged by key. `next_after` is the last key when the page is full, otherwise null.
- `after` must be 64 lowercase hex characters, and `limit` 1 to 10000, defaulting to 10000. Anything else is 400 `invalid-request`.
- Project boundaries work as on the other task routes: 403 for another project's credential, 404 for an unknown or another project's audit ID. The log records only the route template.

**F4, slug reuse**
- In `service/migrations/0001_audit_store.sql`, edited in place, `tasks_project_slug_unique` is removed and a non-unique index `tasks_project_slug_idx ON tasks (project_id, slug)` is added.
- In `service/lib/ingest.mjs`, the slug advisory lock and the 409 `slug-conflict` branch are gone. Both registration and ingestion lock on the audit ID, and 409 `audit-id-conflict` is kept.
- In `service/lib/queries.mjs`, `listTasks` orders by slug, then `created_at`, then id.

**New template checksum (sha256-utf8-lf-v1):** `38f65c01a8f92d6a756bc50883304a5b5fcedcfc3ef143fbc9a783aa3d16bc44`. The old one was `f6caeeff44f54b12184ed1bb27ee36ffe55e4f58cb3b41c226b04343666dfdfc`. No checksum constant exists in service code or comments, so the update belongs in W-tests' schema test and in the docs. Any database migrated with the old template must be recreated.

**Test runs**

| Run | Tests | Pass | Fail | Cancelled | Skipped |
|---|---|---|---|---|---|
| `node --test tests/audit-service-unit.test.mjs` (Windows) | 31 | 31 | 0 | 0 | 0 |
| `tests/audit-schema.test.mjs` (WSL throwaway PostgreSQL 18, require mode) | 15 | 15 | 0 | 0 | 0 |
| `tests/audit-service.test.mjs`, first run | 21 | 20 | 1 | 0 | 0 |
| `tests/audit-service.test.mjs`, rerun after W-tests' update | 25 | 25 | 0 | 0 | 0 |

The first-run failure was the old "detects slug and audit-id conflicts" test, which still expected `slug-conflict`. W-tests edited that file during my runs, which is why the test count went from 21 to 25. I didn't run the e2e files. Nothing connected to `kordrun`.

A scratch check, not committed, also passed:
- the rendered template has no unique slug constraint and has the new index;
- a request with a correct key passes, a request without an ID passes with any key, and a `client_request_id` request with the wrong key gives 422 `request-key-mismatch`;
- the route matches;
- page defaults work, and bad `after` or `limit` values give 400;
- the earlier fake-pool HTTP checks still pass.

**Not verified:** the request-keys route and the 422 `request-key-mismatch` refusal have not been exercised against real PostgreSQL in this round. That happens only if W-tests' updated files cover them.
