# D007 brief: test writer (W-tests), step 8 fixture tests

Task: docs/tasks/2026-12-08-step8-permission-profiles. Plan: agents/003-planner-resume-result.md (plan 002, acceptance
criteria 1-14) **as amended by plan/003-critique-dispositions.md** (amendments win). Profile source:
evidence/001-owner-profile-source.md. The implementer (W-impl, D006, brief agents/006-implementer-prompt.md) is writing
the code in parallel against the interfaces listed in that brief; code against those names and shapes.

## You own (only these files)

- `tests/permission-profile.test.mjs` (new): criterion 1 (frozen copy of evidence/001's 21/93/39 rules in order equals
  the shipped profile flattened per list; forbidden keys; no path-scoped Read/Edit/Write or user path segments;
  Bash/PowerShell pairs with identical specifier text where evidence/001 pairs them; syntax validation; group
  reasons) and criterion 2 (files entry, pack:local listing / release manifest inclusion if cheap via existing helpers).
- `tests/permissions-settings.test.mjs` (new): engine-level criteria 3-10 (read-only preview planning, apply/remove
  semantics, per-(list,rule) presence and conflicts, B1 junction/symlink record key, M2 unchanged rule, M3 pending
  reconciliation in both orders via `hooks` seams with a non-retried error code, malformed inputs, BOM/CRLF/mode,
  duplicates at remove, profile update with a synthetic older profile, managed policy with an injected managed root and
  stubbed `exec` shapes: absent, valid, multi-line JSON, invalid, rules-only).
- `tests/kordrun-permissions.test.mjs` (new): CLI criteria 11-13 through `main(argv, deps)` with isolated homes
  (reuse tests/kordrun-fixtures.mjs helpers): target resolution and the two-direction mismatch (fake USERPROFILE/HOME,
  CLAUDE_CONFIG_DIR), `--settings` warning, guard refusals, exit 3 without installation for preview/apply, status and
  remove after `kordrun remove`, other_records reporting, `kordrun remove` warning/next lines, usage errors,
  `--json` shape, text output, redaction (secret marker in env/apiKeyHelper never printed), coexistence with telemetry
  setup/revert in both orders (use the existing collector/telemetry fixtures if available, else engine-level), home
  lock refusal, `init` leaves settings untouched.
- Additions to `tests/kordrun-fixtures.mjs` and a profile assertion in `tests/package.test.mjs` if needed.

## Rules

- Isolated temporary directories only; no real services, Claude sessions, user settings, credentials or network.
  Platform-specific cases (junction vs symlink, mode bits) branch on `process.platform`; skip only with a reason.
- Never weaken an assertion to make it pass. If the implementation disagrees with the plan/dispositions, report it
  as a finding with the failing test rather than changing the expectation.
- Do not run anything until the coordinator tells you the implementation has landed (the implementer is still
  writing). Then run only your three files plus `tests/kordrun-cli.test.mjs` and `tests/package.test.mjs`
  with `node --test`. The coordinator runs the full check.

## Report

Files, test names mapped to criteria/dispositions, results of your runs (counts, failures with output), findings
against the implementation, and anything left untested with the reason.
