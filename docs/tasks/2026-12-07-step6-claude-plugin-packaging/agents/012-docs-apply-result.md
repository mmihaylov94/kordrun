<!-- Coordinator note: the docs-updater's final report for the APPLY assignment, as returned; harness "&lt;"/"&gt;" escapes restored. -->

I applied the pass 2 draft to the five files with the coordinator's corrections. I did not touch `plugin/README.md`, scripts, tests or the task directory. I did not re-read the files afterward or run any checks.

**Files changed**
- `C:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`
  - "Install locally" is rewritten for the build, verify and install `--artifact` flow, config home precedence and output fields.
  - It adds a "Supported versions" subsection and an "Upgrade and recovery" section.
- `C:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md`
  - The updated date and the status line are changed.
  - A step 6 progress paragraph and a 14-row checklist are added, with the same columns and status vocabulary as step 5.
- `C:\Users\mmiha\Programming\kordrun\README.md`, `C:\Users\mmiha\Programming\kordrun\AGENTS.md` and `C:\Users\mmiha\Programming\kordrun\CLAUDE.md`
  - The status sentences were edited together and read the same way: plugin build, verify and install by path are fixture-tested, and live acceptance is tracked in the roadmap step 6 checklist.
  - Automatic upgrade and rollback, collector packaging and live service upgrade are listed as later work.

**Corrections applied**
1. The "no checkout needed" wording is replaced. The text now says verify and install run from a Kordrun checkout or the private archive, and that the installed plugin does not depend on the source tree.
2. "Upgrade and recovery" now says:
   - `verify` proves an artifact is consistent with itself, not where it came from. It tells the reader to compare `source_hash` with a trusted value such as the hosted CI line `Kordrun plugin artifact: version=<version> source_hash=<64hex>`.
   - Two installs racing on the same Claude directory can fail safely with an `unexpected` rename error and lose no content.
   - Links above `skills/kordrun` are followed, and a link at `skills/kordrun` itself is refused.
3. Placeholders are kept as drafted.

**Remaining placeholders for the coordinator**
- **"Supported versions" in USER_WORKFLOWS.md:**
  - terminal CLI version
  - VS Code extension version and its bundled CLI
  - Node versions of the live runs
  - Windows 11 live result and evidence link
  - WSL distribution and hosted CI result
- **Roadmap row 3:** the identity evidence link and the AC-12 and AC-25 evidence.
- **Roadmap row 4:** the AC-24 review closure.
- **Roadmap rows 7 to 12:** evidence links and gate statuses for AC-14, 15, 16, 17, 18, 19, 20, 21, 26, 28 and 29.
- **Roadmap row 13:** the supported-version values.
- **Roadmap row 14:** the hosted Linux and Windows check results and the matching `source_hash` on the final PR head.

**Caveats**
- I did not open `009-docs-draft-result.md`. I applied the draft from my own earlier output, so the text matches what I returned then.
- The roadmap row 7 to 12 "Implementation" cells describe the planned acceptance method. Their statuses stay `pending`, so nothing live is claimed as delivered.
- The old "Verified discovery uses Claude Code 2.1.334" sentence now sits in "Supported versions" as "Earlier discovery was verified with Claude Code 2.1.334."
