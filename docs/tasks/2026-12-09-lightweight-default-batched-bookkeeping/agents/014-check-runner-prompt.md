# Check runner (D014, W-tests, resume): sole runner on the frozen snapshot

Snapshot: content fingerprint 68dff76270da866aa473009c7519a9aa3c24dc5d1d12aba51d3bd36e6d5d35d5, manifest
evidence/001-content-manifest.json (task directory). Non-audit writes are frozen; do not edit any file.

You are the designated sole check runner. In the repository root run, in the foreground, exactly:
1. `node C:/Users/mmiha/.claude/skills/kordrun/tools/workflow/plugin-runtime.mjs fingerprint` and confirm it
   prints the fingerprint above (stop and report if not).
2. `npm run check` once (this repository is unconfigured; project guidance: AGENTS.md "Use relevant Node tests
   and npm run check for full tooling changes"). Capture the exit status and the node test summary lines
   (tests, suites, pass, fail, cancelled, skipped, todo, duration) and the names of any failing or skipped tests.
3. `node --test tests/bookkeeping-replay.test.mjs` once more only if the replay table did not appear in step 2's
   output, to capture the counts table verbatim.
4. The fingerprint command again after the run, to confirm no content changed.
Report: commands, cwd, environment (OS, node version, shell), exit statuses, summary counts, failing/skipped
test names with reasons, the replay table verbatim, before/after fingerprints. Do not fix anything.
