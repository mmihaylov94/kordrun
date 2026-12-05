# Kordrun development guidance

Read README.md, docs/EXTRACTION.md, docs/WORKFLOW_PLATFORM_ROADMAP.md and the relevant
sections of docs/WORKFLOW_CONFIG_CONTRACT.md before implementation.

Kordrun has a public source repository and an unpublished local development package.
Do not publish packages or releases, change repository visibility, or activate machine services
without explicit user authorization.
The package must keep `private: true`. No install lifecycle scripts or implicit setup are allowed.

Step 4 preserves the extracted implementation. Generalize through the configuration contract in
step 5, then package the Claude plugin and service integration in later steps. Do not describe
inactive templates, a proposed loader or untested platform support as operational.

The definitions under templates/dayflow/.claude are inactive source material. Do not invoke them as
Kordrun workflows or apply their Android-specific instructions to this repository. Do not copy or
rewrite historical Dayflow task audits. Preserve extraction provenance and append decision evidence.

Use relevant Node tests and `npm run check` for full tooling changes. `npm run pack:local` builds
an unpublished archive. Package tests must use isolated temporary directories and no real services,
Claude sessions, user credentials or external registry access. Changes to package contents must
preserve the explicit inclusion list and exclude task audits, telemetry, secrets and local state.

Keep prompts, actual answers, decisions and verification in docs/tasks. Do not fabricate agent calls,
runtime profiles, tokens, independent review or successful checks. Parallel agents are not required
for ordinary direct work. Follow a full agent workflow only when explicitly invoked.

Inspect changes and stage explicit paths for authorized commits. Never merge automatically.
For PRs targeting main, require the current source head's Linux and Windows tooling checks.
Update this file and CLAUDE.md consistently, and keep README setup aligned with implemented behavior.
