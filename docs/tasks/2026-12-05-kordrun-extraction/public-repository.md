# Public repository and enforced checks

Recorded 2026-12-05. The owner authorized switching Kordrun's source repository to public in
[prompt 002](prompts/002.md). This supersedes the earlier private-source decision; the original
[setup result](setup-result.md) remains historical evidence. npm distribution remains local and unpublished.

## Observed repository settings

- GitHub reports `mmihaylov94/kordrun` visibility PUBLIC.
- Ruleset [28811356: Protect main](https://github.com/mmihaylov94/kordrun/rules/28811356) is active for `refs/heads/main`.
- Both `Workflow tooling checks (Linux)` and `Workflow tooling checks (Windows)` are required from GitHub Actions (integration 15368), with strict up-to-date checks.
- A PR and resolved review conversations are required. Zero approving reviews are required; squash is the allowed merge method.
- Main deletion and force-pushes are blocked. No bypass actors are configured.
- The first ruleset request received a repository-locked response during the visibility transition; a subsequent request succeeded. The effective branch-rules endpoint confirms all four rules.
- `package.json` still has `private: true`. No npm publication, package release, service change or license change was performed.

## Verification and delivery

The previous extraction source head `1a9826922e0dca74a2db6afdb5041f929799334d` passed both hosted checks
in [run 47506551174](https://github.com/mmihaylov94/kordrun/actions/runs/47506551174). That is source
baseline evidence, not proof for this documentation follow-up. This follow-up updates guidance,
roadmap/status and package description only; runtime, templates, schema and CI triggers are unchanged.
Local definition validation, the offline archive/install test, relative-link inspection and whitespace checks passed. This branch's new PR checks remain the authoritative final-head CI evidence.
No merge is automatic. This record and the PR preserve the owner instruction and observed settings.

Step 4's repository-protection blocker is resolved. Step 5 configuration loading and the later
plugin/service migration work remain unimplemented.
