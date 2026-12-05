# D025 — documentation drafter (W-docs, replacement runtime) — DRAFT mode, read-only

Task: docs/tasks/2026-12-05-config-loader (PR #3 follow-up, session 2). Session-1 runtime cannot be resumed; you
are a replacement instance of the same logical worker. DRAFT mode: do not edit any file.

Inspect the final behaviour in `tools/workflow/config-loader.mjs` (git diff against HEAD) and the plan
(docs/tasks/2026-12-05-config-loader/agents/018-planner-followup-result.md as corrected by
docs/tasks/2026-12-05-config-loader/reviews/004-followup-plan-dispositions.md).

Return an exact proposed patch (old text → new text, verbatim, unique anchors) for `docs/CONFIG_LOADER.md` only,
covering:
- the path rules (≈L80-83): existing ancestors of `tasks.root` / `tasks.scratch_dir` must be directories
  (`path.not-directory`, `detail: ancestor`); docs/procedure/cwd paths under a file stay `path.missing`;
- cross-field `scratch-in-root` (≈L87): lexical rule plus resolved-path containment when a link or junction is
  crossed (`detail: resolved`), missing descendants resolved through their existing ancestors;
- task record: `base_ref` checked with git check-ref-format in the `refs/heads/<name>` form like the project base
  (`task.record` / `git.unverifiable` at `/base_ref`), all branch modes; `config.task.base` unchanged;
- the add-on detail values in the codes list (L79 lists `detail` values);
- known limitations (find the existing limits section): resolution is a load-time snapshot; mounts not exposed by
  realpath are not detected; Windows 8.3 short names are not resolved by the listing-based walk.

Also check README.md, AGENTS.md, CLAUDE.md and docs/WORKFLOW_CONFIG_CONTRACT.md: report whether any statement there is
now inaccurate (do not propose contract changes unless a sentence is factually wrong). Do not describe workflow
consumers as migrated; they are not. Keep the patch minimal and in the file's existing style.
