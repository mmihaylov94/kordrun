# D006 brief: implementer (W-impl), step 8 permission profile and `kordrun permissions`

Task: docs/tasks/2026-12-08-step8-permission-profiles, branch feat/2026-12-08-step8-permission-profiles.
Plan: agents/003-planner-resume-result.md (plan 002) **as amended by plan/003-critique-dispositions.md** (the amendments
win). Profile source: evidence/001-owner-profile-source.md (21 allow, 93 deny, 39 ask, in that order). Docs facts:
agents/001-docs-research-result.md. Do not re-plan; implement.

## You own (only these files)

- `tools/cli/permission-profile.v1.json` (new): groups with id, list, reason, rules; exactly evidence/001's rules and
  order; no defaultMode/additionalDirectories/bypass/sandbox/env/hooks keys.
- `tools/cli/permissions-settings.mjs` (new): profile load/validate, target read (decodeUtf8 + parseJson, BOM/CRLF
  kept, null-prototype objects converted safely), planApply/planRemove with per-(list,rule) presence, conflicts,
  pending reconciliation (dispositions M3), record key (B1), planHash (with operation), compare-before-rename writes
  with pending/final record and `hooks.afterPending`/`hooks.beforeRename` seams, mode preservation, managed policy
  reading (files, `managed-settings.d`, Windows registry via injected `exec` and PowerShell base64 output per M8,
  conservative union, `allowManagedPermissionRulesOnly` → refuse).
- `tools/cli/permissions.mjs` (new): the `kordrun permissions preview|apply|status|remove` handler, target resolution
  and the single mismatch rule (M5), unchanged-regardless-of-hash rule (M2), other_records reporting (M4), outcomes,
  `details.permissions` shape, warnings and refusals with `KordrunError` reasons (`plan-hash-required` usage,
  `plan-stale`, `settings-invalid`, `settings-dir-missing`, `settings-changed`, `record-invalid`, `record-mismatch`,
  `record-not-finalized`, `managed-rules-only`, `managed-unreadable`, `config-home-mismatch`, `profile-invalid`;
  warnings `settings-not-default`, `permissions-records-elsewhere`).
- `tools/cli/main.mjs`: OPTIONS (`plan-hash`, `remove`), ACCEPTS, HANDLERS, USAGE, positional allow-list, manifest-error
  exemption for status/remove (m6), a text-output branch printing the `+`/`=`/`-` lines, conflicts, plan-hash and next.
  `deps.managedRoot` passes through to the handler.
- `tools/cli/lifecycle.mjs`: export `guardPath`, `configHomeOf`, `settingsOf`; add `join(home,'permissions')` to
  `homeEntries`; in `remove`, keep `<home>/permissions/`, warn `permissions-records-kept` and add one
  `kordrun permissions remove --settings <target>` next line per record before the npm uninstall line. Also check
  `exitForReason` maps the new reasons to exit 1 (usage → 2, not-installed → 3).
- `package.json`: add `tools/cli/permission-profile.v1.json` to `files`; add the three new test files
  (`tests/permission-profile.test.mjs`, `tests/permissions-settings.test.mjs`, `tests/kordrun-permissions.test.mjs`) to
  `scripts.test` (the test writer creates them).

## Constraints

- Do not edit `tools/workflow/claude-settings.mjs`, any collector app file (`COLLECTOR_APP_FILES` in
  tools/workflow/collector.mjs), `tools/workflow/command-render.mjs`, plugin/, templates/, tests/ or docs/.
- `private: true`, no lifecycle scripts, no network. Never print foreign settings values (only Kordrun rule strings,
  target path in details/next).
- Interfaces the test writer codes against (keep these names and shapes; extend only additively, and report any
  change): `loadProfile(pkgRoot)`, `validateRule(text)`, `readTarget(path)`, `planApply({settings, record, profile})`,
  `planRemove({settings, record})`, `planHash(inputs)`, `applyPermissions(path, {recordPath, profile, expectedHash,
  managed, hooks})`, `removePermissions(path, {recordPath, expectedHash, hooks})`, `readManagedPolicy({platform,
  managedRoot, exec})`, `recordPathFor(home, target)`, plus the CLI via `main(argv, deps)` with `deps.managedRoot`.
- Verification you may run: `npm run validate`, quick `node -e`/scratch smoke runs of `main()` in temp folders under
  your OS temp dir, and `node --test tests/kordrun-cli.test.mjs tests/package.test.mjs` to catch regressions from your
  main.mjs/lifecycle.mjs/package.json edits. Do not run the full `npm test` (the coordinator runs the shared check).

## Report

Files changed, the exact exported interfaces (signatures and return shapes), reason codes, any deviation from the plan
or dispositions with the reason, what you ran and its results, and known limitations.
