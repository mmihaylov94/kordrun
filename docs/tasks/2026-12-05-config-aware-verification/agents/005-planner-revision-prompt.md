# D005 — planner (resume) — revision 3 after critique

Read agents/004-critic-resume-result.md and the dispositions table at the end of decisions.md (do not
re-read code you already read unless a disposition needs one fact). User answers: U-1 (amend §7
PowerShell form) and U-2 (remote/slug mismatch stops delivery).

Return plan revision 3 as a compact delta that supersedes revision 1 section by section: restate
only the changed acceptance criteria (keep AC numbers; add new ones at the end), interfaces/JSON
shapes and exit codes (now: 0 pass/ready, 1 stale/not ready, 2 invalid input, 3 precondition failure),
the final PowerShell form (M4), ownership changes, test additions, deferrals and risks. Settle every
interface the two implementers and the test writer share so they can overlap without guessing:
`taskConfiguration` (structured stale state), dynamic-import wiring, `verify` / `delivery-context` /
`ci-readiness` CLI and JSON shapes including the bundle's verification-evidence reference, carried
gates listing (M10), exclusions (M8), push-URL check (M9), inventory name/completeness (m6),
rule-type allowlist and state mapping (m7), docs decisions (m4), reuse validation (m3).

Real gh response fixtures (M11) are being captured by the coordinator under
docs/tasks/2026-12-05-config-aware-verification/evidence/gh-samples/ (they may appear while you
work); reference that path for the test writer rather than inventing shapes. Budget: at most ~10 tool
calls, then write.
