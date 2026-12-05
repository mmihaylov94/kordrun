# Verification

Recorded: 2026-12-05T10:57:11.218362+00:00. Direct Codex work; no Claude task agents or measured agent tokens are claimed.

- `npm run check`: passed. 237 tests, 235 passed, 2 existing platform skips, zero failures.
  This full run includes the original seven plugin tests and the existing workflow/audit/collector suite.
- Final `node --test tests/plugin.test.mjs`: 8 passed, no skips/failures. This covers the subsequent
  legacy-hook guard, installed hook invocation, artifact provenance and unsupported selected-base config.
  Existing-tool evidence is retained: those follow-ups change only the new plugin/runtime/tests/docs.
- Final `npm run test:package`: passed. The archive installs offline into an isolated directory and
  builds its plugin from the installed package; no user settings/services are activated by npm install.
- Claude Code 2.1.334 `plugin validate <artifact> --strict`: passed. Public catalog license/icon
  submission advice is outside this unpublished personal-plugin installation; no license was invented.
- `git diff --check`: passed before installation; final closure checks recorded below.

Installed version: `0.2.0-dev.0.91de30a5f6cc`. Source artifact hash: `91de30a5f6cc2cc0be9e446d6427bf7bb2c7b43a96ac2a0b43a6538c4bed268a`.
Claude lists `kordrun@skills-dir` as enabled at user scope with five skills, seven agents and six hooks.
User Claude settings and Dayflow project settings were hashed before/after installation and are
byte-identical. No service activation, credential/permission rewrite, npm publication or GitHub push.

Fixture coverage includes consuming repositories without workflow copies, a trunk default branch,
named bug-branch reuse, default/dirty/config rejection, exact worktree/session registration,
record/resume/report paths, configured versus observed profiles, unbound/legacy hook non-interference,
symlink/junction refusal, immutable managed installation, foreign-file preservation and CRLF identity.

Limits: tested locally on Windows/Node 26.13.1. Linux hosted CI and a live Claude/VS Code feature or bug
run have not been performed for this change. Plugin discovery is verified, not a claim that the first
live workflow's agent behavior or token delivery has passed. Existing collector settings remain as-is;
registration/capture starts only after an actual task session binds. The Linux VM is not installed.

Scratch logs remain under ignored `.kordrun/`; no transcripts or user settings are committed.

## Publication preparation

Recorded: 2026-12-05T11:06:21.899879+00:00.

The saved final content manifest and pre-publication checkout both have fingerprint
`7c3814a0513b49861aa4a078f5f50bc873c24e3f908cab690a344160ac001169`; there are no added, removed
or changed non-audit files. Earlier local checks are retained on that evidence. The publication
updates only task-audit prose. Hosted CI must check the complete final PR head; its run links and
results belong in the PR description, superseding the earlier pre-publication Linux-CI limitation
only after those runs succeed. Live workflow and VM installation limits remain.
