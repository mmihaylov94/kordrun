# D013: W-impl repair round 1 (review D012 findings)

Read agents/012-reviewer-result.md in the task directory. Fix findings 1-7 in your owned files only
(tools/cli/permission-profile.v1.json, tools/cli/permissions-settings.mjs, tools/cli/permissions.mjs, tools/cli/main.mjs,
tools/cli/lifecycle.mjs, package.json). Do not edit tests; W-tests writes them in parallel against the interface below,
so keep these names exactly. Do not touch tools/workflow/claude-settings.mjs, collector app files or command-render.mjs.
Do not read or edit any real ~/.claude file.

Settled behavior (coordinator decisions):

1. Numeric fidelity. When a plan re-renders the settings file (reformat), compare every number literal in the original
   text with its re-rendered form. If any differs (for example 12345678901234567890, 1.0, 1e3), preview, apply and
   remove refuse with reason `settings-invalid`, detail `number-not-preserved`, message saying the file holds a number
   Kordrun cannot rewrite exactly and nothing changed; `next`: edit the number or reformat the file, then preview.
   A file that needs no re-render is never refused for this. Never print the number itself.
2. Managed policy: parse managed sources with plain JSON.parse semantics (duplicate keys allowed, last wins). Only text
   that JSON.parse rejects, or a non-object root, is `unreadable`. User settings keep the strict parser.
3. After the last record is deleted, remove `<home>/permissions/` when empty (ignore ENOENT/ENOTEMPTY). In
   `kordrun remove`, remove an empty `permissions/` before the empty-home check, so the home is deleted as before step 8.
4. In apply/remove, any error thrown after the pending record is written and before the settings rename restores the
   previous record (or deletes the pending one if there was none), then rethrows. A non-Kordrun error from the
   permissions handler is reported as reason `permissions-write-failed` (exit 1) with the error code only (no paths)
   and `next: kordrun permissions preview`.
5. A `misplaced` record (valid record, file name not matching its key) is reported with warning
   `permissions-record-misplaced` and listed in `details.permissions.other_records` with `state: 'misplaced'`, also when
   its target key equals the current key. Never adopt or delete it automatically.
6. (a) With an explicit `--settings`, do not refuse `config-home-relative`. (b) Exempt `preview --remove` from the
   invalid-release-manifest refusal exactly as `remove` is. (c) Add `--home` and `--json` to the permissions USAGE
   lines. (d) In the `permissions-records-kept` warning from `kordrun remove`, invalid records get the next line
   `kordrun permissions status` (no path from the record).
7. On apply and remove, before writing, delete `.kordrun-permissions-*.tmp` files older than 10 minutes in the settings
   directory and in `<home>/permissions/`. Only that exact prefix and suffix; ignore errors.

Run only scoped checks you need (for example `node --check` and a targeted `node --test tests/permissions-settings.test.mjs
tests/kordrun-permissions.test.mjs`), knowing W-tests is editing those files at the same time: failures in new tests may
be theirs. Report each finding with file:line of the fix, scoped verification, and anything you could not do.
