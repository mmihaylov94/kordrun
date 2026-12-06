<!-- Coordinator note: actual final report of D016 (runtime ae844ca2aa2ba39d5), saved verbatim. -->

Repair round 1 is done for my three rows: M-2, m-4 and m-10. All 55 scratch cases pass, the 44 original ones plus 11 new ones. As instructed, I did not run the shared suites, the new test files or the real runtime CLI.

## Changed files
- `c:\Users\mmiha\Programming\kordrun\tools\workflow\ci-readiness.mjs`
- `c:\Users\mmiha\Programming\kordrun\plugin\skills\ci\SKILL.md`

## New behaviour and codes for the test writer

**M-2, file encodings**
- New export `decodeText(bytes)`, which handles every file `ciReadinessMain` reads: the bundle, all gh stdout and stderr files, and the verification evidence it reads for manual-acceptance IDs.
  - A file starting with FF FE is decoded as UTF-16LE.
  - A file starting with FE FF is decoded as UTF-16BE.
  - A leading EF BB BF is stripped and the rest decoded as UTF-8.
  - A leftover U+FEFF at the start is also stripped.
- The helper is a local copy inside `ci-readiness.mjs`; nothing is imported from A.

**M-2, PowerShell 5.1 stderr wrapper**
- `parseGhError` and the admin "Branch not protected" check now accept an optional `gh : ` prefix. The pattern is `/^(?:gh : )?gh: (.*) \(HTTP (\d{3})\)\s*$/m`.
- That means `gh : gh: Branch not protected (HTTP 404)` followed by the `At line:` and `CategoryInfo` lines (CRLF) is recognised. So is `gh : gh: Branch not found (HTTP 404)`.
- The `CategoryInfo` line itself never matches, because its `gh:` text is not at the start of a line.
- A wrapped `Not Found` is still treated as unreadable.

**m-4, PR state**
- A `pr_view` state other than `OPEN` (case-insensitive) is now `blocked` with code `pr-not-open`.
- One addition beyond the disposition: a missing or non-string `state` gives `unverified` with code `pr-state-unknown`. A missing field is not proof the PR is closed, so I chose not to call it `blocked`. Say if you want it changed to `blocked`.
- **Fixtures will need updating.** The real `pr-view-6.json` sample has `"state":"MERGED"`, so it now evaluates as `blocked` (`pr-not-open`). Any success fixture built on it, and any `pr_view` fixture without a `state` field, needs `state: 'OPEN'` to stay `ready`.

**Skill changes (M-2, m-10)**
- Step 1 now says to capture gh output through the Bash tool or PowerShell 7 (`gh ... > out.json 2> out.stderr`, then record `$?`), and to avoid Windows PowerShell 5.1 redirection. It also notes that the evaluator tolerates UTF-16, BOM files and the `gh : ` wrapper.
- Step 5 restores the carry-forward rule: on a reused branch, read the PR review and earlier task records, and carry forward still-applicable pending manual acceptance and unresolved review blockers, not only the `earlier_tasks` open items. An unresolved blocker keeps the PR draft even when `ci-readiness` says ready.

## What I exercised
The scratch script is `.kordrun/b007/ci.mjs`, using fake deps and the gh-samples. Its base PR fixture now uses `state: 'OPEN'`.
- **Encodings:** UTF-16LE `pr_view`, run list and rulesets; a UTF-16BE branch file; a UTF-8 BOM head recheck; and UTF-16LE and UTF-8 BOM bundles. All give `ready`.
- **PowerShell 5.1 stderr:**
  - A wrapped "Branch not protected" file, also UTF-16LE, gives `ready`.
  - A wrapped "Branch not found" gives `blocked` (`base-branch-not-found`).
  - A wrapped "Not Found" gives `unverified` (`legacy-protection-unreadable`).
- **PR state:** `MERGED` and `CLOSED` give `blocked` (`pr-not-open`); a missing state gives `unverified` (`pr-state-unknown`).
- **Direct calls:** `parseGhError` and `decodeText` were checked on their own as well.
- `node --check` passes.
