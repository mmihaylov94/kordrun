# Test-writer brief: plugin artifact and installer tests (step 6)

Task docs/tasks/2026-12-07-step6-claude-plugin-packaging, plan = agents/001-planner-result.md + agents/003-planner-resume-result.md
(revision 2 delta; its section 3 "Settled interfaces" is binding) + decisions.md. Repository root
c:\Users\mmiha\Programming\kordrun.

Owned files: tests/plugin-install.test.mjs (new), tests/plugin.test.mjs (only assertions affected by the new messages,
return fields or canonical digest), tests/package.test.mjs (packed copy: build output includes source_hash and
file_count; verify <destination> from the packed copy succeeds). An implementer is changing scripts/plugin-package.mjs,
package.json and the CI workflow in parallel; do not edit those. Write against the settled interface, not the current
code.

Cover AC-01 to AC-10 as revised (exact artifact file set; exclusions incl. dot segments and denylisted names at build;
secret-pattern and absolute-home-path content scan; AC-03 import/asset reference scan incl. multi-line, dynamic and
new URL(..., import.meta.url) forms, with an artifact built from a temp source copy that is deleted before use in a
different repo; determinism, CRLF/BOM identity and code-point ordering; verify refusals incl. the M1 forgery (edit a file
and patch its hash in meta.files -> identity-mismatch) and an installed copy edited together with kordrun-install.json;
install --artifact from a copy of scripts/plugin-package.mjs alone in an empty folder; config-home precedence with the
default tested only in a child process with HOME and USERPROFILE redirected; relative/empty home refused; idempotent
repeat writes nothing (tree hash and mtimes); every refusal case with its reason and a byte-identical existing folder;
dangling link/junction target; legacy schema 1 refused as different-version; leftover staging reported, never deleted;
sanitized echoes and no absolute paths in messages). Follow AGENTS.md package-test rules: isolated temp dirs under
os.tmpdir() with guarded cleanup (see tests/plugin.test.mjs), no real Claude, services, credentials or registry. Delete
CLAUDE_CONFIG_DIR and the KORDRUN_*/DAYFLOW_* machine variables at load; give every child an explicit minimal env.
Skip link cases cleanly where the platform cannot create them, with a reason.

Do not run tests yet: the implementation is not joined. Report the files written, the AC-to-test map, and any
interface ambiguity you had to resolve. You will be resumed to run the scoped tests once the implementer finishes.
