<!-- Coordinator note: actual final report of D015 (runtime a0f860c0249e6208a). The harness delivered it
with HTML entities; decoded here; no other change. -->

I've applied all eight of my rows from the review dispositions (M-1, M-2, m-1, m-2, m-3, m-6, m-7, m-9). The scoped existing suites pass. The first combined run hit my own 590-second cap during `config-runtime`, so I reran that file alone and it passed 99/99.

## Changed files (same ownership as D006)
- `tools/workflow/verification.mjs`
- `tools/workflow/plugin-runtime.mjs` (`listBranchTasks` only)
- `tools/workflow/project-context.mjs`
- `plugin/skills/test/SKILL.md`

## What the test writer needs to know

**M-1: a task recorded on one platform can get current evidence on another**
- `verify select` now builds the selection and `argv_sha256` from the live resolution for the current platform. Commands are still rendered from `resolveCommandArgv` on the live config. Evidence records the current platform.
- When the latest record's platform differs, select adds a `warnings[]` entry; nothing is stale because of it.
- `verify context` now shows commands for the current platform. `recorded_platform` is still printed.
- `verify check` reports `platform-differs` only when the evidence platform differs from the current platform. Its details are `{evidence, current, argv_verified}`.
- How check recomputes the selection:
  - If the evidence was rendered on the referenced record's platform, it uses that record.
  - If it was rendered on this platform and the referenced record's project and shared sources equal the live ones, it uses the live resolution.
  - Otherwise it cannot recompute `argv_sha256` and `cwd`, so it takes them from the evidence, checks everything else, and reports `argv_verified: false`.
- Resume and startup are unchanged.

**M-2: Windows PowerShell 5.1 file encodings**
- New export `decodeText(buffer)`: decodes UTF-16LE or UTF-16BE by their byte-order mark and strips a UTF-8 BOM. Anything else must be valid UTF-8.
- It applies to the decisions file, evidence files (including reuse sources) and both manifests.
- `evidence_sha256` (`evidenceSha256`, which now also accepts a Buffer) matches the recorder's `sha256-utf8-lf-v1`, which keeps a UTF-8 BOM. A UTF-16 file is hashed over its decoded text, because the recorder cannot hash it.
- The test skill now says to capture manifests and other saved outputs through the Bash tool or PowerShell 7, not Windows PowerShell 5.1 redirection.

**m-1: new verdict `review-only`**
- The verdict is `review-only` when there are no results and no `additional_checks`.
- Exit 0 only when the status is `current` and either the verdict is `passed`, or the verdict is `review-only` and every applicable review-only rule is reviewed. Otherwise exit 1.
- The skill states that `review-only` is not "verification passed".

**m-2: leak scan matches only at path boundaries**
- The repository root, home and temp directories match only when not preceded by a path character or separator, and only when followed by a separator, the end of the text or a non-path character.
- So `/tmp` no longer matches `src/tmp/x` or `tests/tmpl`.
- The general drive-letter and UNC checks are unchanged. On Windows, any `X:\` text is still rejected.

**m-3: unreadable earlier task.json**
- `listBranchTasks` now returns `{task, unreadable: true, error: 'task.json unreadable; its branch cannot be determined'}` for a `task.json` it cannot parse, or a task directory that is a link, whatever its branch.
- Directories without `task.json`, and a parsed `task.json` with no string `branch`, are still skipped.

**m-6: error codes instead of messages**
- Read and parse failures now report a code in parentheses: `ENOENT`, `invalid-json`, `invalid-encoding`, `not-regular-file`, `too-large`, `invalid-manifest` or `unreadable`.
- Example: `the decisions file cannot be read as JSON (ENOENT)`.
- This covers `decisions.read`, `evidence.read` and `evidence.manifest`.

**m-7: sequence must match selection order**
- Each result's `sequence` must equal its command's position in the selection plus 1.
- The diagnostic code is `evidence.results-sequence`, with the pointer `/results/<i>/sequence`.

**m-9:** I dropped the design statement from `UNMIGRATED`; the remaining items are unchanged.

## Checks
- **Scoped suites:**
  - `node --test tests/config-runtime.test.mjs` run alone: 99/99 pass.
  - In the combined run, `tests/plugin.test.mjs` and `tools/workflow/workflow.test.mjs` passed all their tests, with 2 skipped (Windows symlink and exec-bit cases). The CRLF artifact test now passes.
- **New scratch checks** (`.kordrun/a-fix.test.mjs`, harmless node commands only), all passing:
  - M-1: a recorded resolution patched to `linux` (with different argv) still gives current, passed evidence on Windows, and the rendered line uses the live Windows argv.
  - M-2: a UTF-16LE manifest with BOM plus UTF-8-BOM evidence checks with exit 0.
  - m-7: swapped sequences give exit 2.
  - m-1: `review-only` gives exit 1 while the rule is pending and exit 0 once it is reviewed.
  - m-6: a missing decisions file reports `(ENOENT)` with no path.
  - m-3: a corrupt `task.json` is listed as unreadable.
  - m-2: the boundary cases behave as described above.
- **Earlier smoke** (`.kordrun/a-smoke.test.mjs`, including `delivery-context` and `ci-readiness` through the wiring): still 2/2 pass.
- `node --check` passes on the changed modules. I did not run `npm run check` or the new test files.

## Limitation
When evidence was rendered on a platform that is neither the referenced record's nor the current one, `argv_sha256` and `cwd` are taken from the evidence instead of recomputed. That evidence is always reported stale with `platform-differs`, so it cannot clear the gate.
