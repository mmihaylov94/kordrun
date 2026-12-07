W-dayflow: re-run the live CLI flow exactly as in your D019 brief (agents/019-dayflow-live-cli-prompt.md) and its
evidence format, with two changes in inputs:
- Dayflow commit P = 5d4c7a2d19c76b68ddfad341024f989d3f160500 (the rebased PR head; parent 5292be1).
- Candidate: C:/Users/mmiha/Programming/kordrun/dist/claude-plugin/427b7f520673463bd79208ca59b10e725633ab741e6bab67abe4ec166024ebe4
  (version 0.2.0-dev.0.427b7f520673), copied to a fresh run root under the session scratch directory and checked
  file by file against its kordrun-install.json.
Avoid the earlier setup issue: do not pre-create the audit folder; let the runtime use the absent path (or create the
store layout properly) so `report` runs once. Use a new run root (not live-cli). Same isolation: bundle clone, public
origin URL, failing pre-push hook, both audit homes to the run root, both guards, KORDRUN_MACHINE_FILE unset, no
Claude, no real store or collector. Run Gradle once per shell path, one at a time.

Write the evidence to docs/tasks/2026-12-06-step5-generalization-closeout/evidence/009-dayflow-live-cli-final.md
(scrub paths to <temp>/<home>; no environment values). Report the step table, anything unexpected, and the isolation
proof. Never touch C:/Users/mmiha/Programming/dayflow.
