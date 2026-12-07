Resume (W-planner): plan REVISION 3 after critique. Read decisions.md (D-01..D-03) in the task directory
and agents/006-critic-resume-result.md. All findings are accepted as dispositioned there. Do not
re-explore broadly; a few targeted reads at most (agent-audit.mjs store functions, plugin-runtime.mjs
captureHook/existingStore, collector.mjs hook-dir mismatch).

Return (no file writes), compactly:
1. The settled store discovery rule for the hook and runtime (M1) with exact function signatures
   (agent-audit store-dir parameters; how the hook finds bindings without running the loader; conflict
   handling M2/M3; collector mismatch extension), and the machine-local module interface.
2. The final ownership table resolving M7 (every file that will change has exactly one owner per phase:
   hooks.json, plugin manifest, package/pack tests, bug/test/task/commit/ci skills, loader edits for
   overrides, shared test updates at J1), with pinned interfaces the test writer codes against (runtime
   command names/flags, JSON output fields, exit codes, diagnostic codes, legacy start-task configured
   output, validate.mjs CLI behaviour).
3. The CI inventory facts/decisions shape including literal matrix expansion (M9).
4. The Dayflow live-run procedure (B1, B2, M5, M6): clone, env, settings file for the Claude session,
   plugin-load check, local-commit proof, cleanup, evidence capture and redaction.
5. Updated sequencing and verification table rows that change.
6. A short implementer brief outline per workstream (A, B, T, D) that the coordinator can paste.
