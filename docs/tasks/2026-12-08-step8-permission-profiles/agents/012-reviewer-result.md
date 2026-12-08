# D012 result: code review of S1 (kordrun:code-reviewer, resumed worker W-reviewer)

Received 2026-12-08 (6 tool uses after the resume). The harness escaped angle brackets; restored here. The reviewer's
report, summarized faithfully with every finding, location and suggested fix kept.

**Verdict: pass with fixes** (provisional: the check gate was still open; the coordinator closes it). Read-only review;
`git diff` was not available to it, so "untouched files" relies on the session-start git status.

## Check gate

Open at review time: `check-s1.log` had 601 lines, no `exit=` line, all visible tests passing, one skip so far (file
symlink case, EPERM on this machine).

## Findings (most severe first; all minor)

1. **Numeric fidelity on reformat.** `config-json.mjs:207` parses numbers as JS `Number`; `permissions-settings.mjs:208-214`
   and `:604` re-render the whole file. A foreign value such as `12345678901234567890`, `1.0` or `1e3` would be written
   as `12345678901234567000`, `1` or `1000` when the preview says `reformat: true`, which rewrites a user value. Fix:
   refuse `settings-invalid` when re-rendered numbers differ from the original text, or flag it in the preview.
2. **Managed-policy parser stricter than Claude.** `permissions-settings.mjs:640-646` uses `parseJson` (rejects
   duplicate keys and comments), so `unreadable` (`:660`, `:725`) and apply refuses `managed-unreadable` (`:537-539`) for
   a file Claude would likely load. Fix: `JSON.parse` semantics for managed sources, or document the limit.
3. **Empty `permissions/` directory left behind.** `finalizeRecord(null)` (`:497-500`) removes only the record file;
   `kordrun remove` deletes the home only when empty (`lifecycle.mjs:1063`). Following the documented order leaves a
   home holding an empty `permissions/`. Fix: remove the empty directory after the last record and before the home
   check; add an assertion.
4. **Pending record kept after non-`settings-changed` failures.** Only `settings-changed` restores the record
   (`:603-609`); `EACCES` on the temporary write or exhausted `EPERM`/`EBUSY` retries (`:467-474`) rethrow
   (`permissions.mjs:181`) as `state/unexpected` without a next line (`main.mjs:227-228`). Reconciliation remains
   correct (no data loss). Fix: restore the record for any pre-rename error, or wrap with
   `next: kordrun permissions preview`.
5. **Misplaced record for the current target silently ignored.** `permissions.mjs:69-74` filters a `misplaced` record
   (`permissions-settings.mjs:303`) whose `target_key` equals the current key out of `other_records`; `recordPathFor`
   does not find it. Fix: report it as a warning.
6. **Wiring edges.** (a) `claudeSettingsFile` (`permissions.mjs:38-45`, `:147`) refuses `config-home-relative` even
   with an explicit `--settings`. (b) `preview --remove` is not exempt from an invalid release manifest while `remove`
   is (`main.mjs:204`). (c) USAGE (`main.mjs:65-66`) omits `--home` and `--json` though accepted (`:39`).
   (d) `lifecycle.mjs:1073-1081` counts invalid records in `permissions-records-kept` but gives them no next line.
7. **Stale temporary files after a hard kill.** `writeTemporary` (`:476-480`) can leave
   `.kordrun-permissions-<uuid>.tmp`; nothing cleans old ones. Fix: delete matching temporary files older than a few
   minutes on apply or remove.

## Test quality

- `permissions-settings.test.mjs:628` crash loop covers `afterPending` and `beforeRename`; add `beforePending`.
- Command-level tests use `platform: 'linux'` with a throwing `exec` (`kordrun-permissions.test.mjs:24-27`); add one
  Windows command-level test with a stubbed `kordrun-registry:1` output.
- Loose assertions at `kordrun-permissions.test.mjs:165` (`/absent|none/`) and `:477`
  (`/present|final|ok|applied/`); assert exact states.
- Platform skips (POSIX mode, POSIX case sensitivity, file symlink EPERM) are justified and run on Linux CI.
- No weakened assertions; the only change to an existing test file is one line in `tests/package.test.mjs:37`.

## Verified correct

Owned-only removal and preservation rules; the four M3 pending reconciliation rules (`:319-331`) with the pending
record written before the rename; compare-before-rename and record restore on `settings-changed`; plan-hash coverage
and the M2 unchanged rule; B1 record key and M5 target check; BOM, CRLF, mode and `__proto__` preservation;
read-only conservative managed policy with base64 registry values; redaction (no paths or foreign values in messages);
exit codes (2 for `plan-hash-required`, 3 without installation, 1 for other refusals); `private: true`, no lifecycle
scripts, explicit `files` entry and test registration; profile spot-checked against evidence/001; protected files
untouched.

## Not verified by the reviewer

Criterion 14 (`collector_version` unchanged: needs `release:pack` evidence); criterion 2 tarball part and 24 plus
test-dependent parts of 1-13 (await the check); 15-23 (live runs); POSIX-only tests on this host.

## Docs note

USAGE now advertises `permissions` while AGENTS.md and CLAUDE.md still say step 8 is not delivered; the D011 docs
wave must reconcile this before delivery.
