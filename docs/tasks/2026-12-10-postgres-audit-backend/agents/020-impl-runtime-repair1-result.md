# D020 result (partial): the worker stopped at the account usage limit

The worker reported no final result. It stopped with an API error (weekly usage limit, resets 2026-12-13 18:00 Europe/Sofia)
right after writing "Now applying the audit-sync fixes (M1, minors 2–6)." The coordinator inspected the files it left
(compared with the S1 manifest, evidence/003) and found:
- M1: `isLoopbackHost` is exported from tools/workflow/audit-sync.mjs (IPv4 127/8 literal through net.isIP, localhost, ::1,
  [::1]); httpJson refuses http:// to any other host with `insecure-service-url`.
- Minor 1: the plugin-runtime hook checks `centralOptInBytes(root)` before any central resolution for unbound events.
- Minor 2: `syncSectionWanted` returns true only when the settings file or the store's layout.json exists; a resolution
  error returns false.
- Minor 3: `appendDurable` adds a newline before appending when the last byte is not a newline.
- Minor 4: scanTask reports unsafe paths and oversize files as blocked; verifyTask is incomplete while any are blocked.
- Minor 5: writeDurable and atomicWrite fsync the parent directory (skipped on Windows).
- Minor 6: `MAX_BATCH_BODY_BYTES` = 24 MiB caps documents and requests per batch.
- Minor 8: commit/SKILL.md steps 4, 5 and 7 and ci/SKILL.md carry inline central-storage qualifiers.
`node --check` passes on audit-sync.mjs and plugin-runtime.mjs. The worker did not run the scoped tests; the
coordinator runs them (evidence/005).
