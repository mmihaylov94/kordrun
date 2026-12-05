# Follow-up code review dispositions (session 2)

Review: D024 (W-reviewer replacement runtime) —
[agents/024-reviewer-followup-result.md](../agents/024-reviewer-followup-result.md). No blocker or major finding.

Coordinator confirmation requested by the reviewer: `git diff cc45159 -- tools/workflow/config-loader.mjs` has no
hunk in `gitAllowed`; the changed files' sha256 equal the reviewed snapshot
([evidence/015](../evidence/015-review-content.json)).

| ID | Sev. | Disposition | Action |
|---|---|---|---|
| R-1 | minor | **Accept** | [evidence/014-fu-green.md](../evidence/014-fu-green.md) ties the GREEN run to the snapshot hashes and records the C-16 input swap and why the swapped case fails before the fix (reasoned from the old code, not separately executed). 012-fu-red.md is left as written. |
| R-2 | minor | **Accept** | Coordinator applies the drafted CONFIG_LOADER.md patch (edits 1–5 verbatim, [agents/025-docs-followup-result.md](../agents/025-docs-followup-result.md)); targeted re-review of the applied text by the same reviewer, together with the full check result. |
| R-3 | nit | **Accept** | The Windows case-variant limitation is omitted from the PR body (removed by disposition F-2a; locked by an FU test). |
| R-4 | nit | **Defer** | Optional extra coverage (root missing below a link, unlistable existing directory, Linux file-symlink ancestor). Not required by the request's acceptance; the reviewer's mutation analysis shows existing FU locks already catch the likely mistakes. Recorded as a remaining limitation of test coverage. |
| note | — | **Record as limitation** | Coordinator probe (scratch repository, Windows 11, real git): `git check-ignore --quiet --no-index -- scratch-alias/kordrun-probe` through a junction exits 0 (ignored). Whether real git on Linux refuses a path beyond a symlink (which would add `git.unverifiable`) was not verified locally; pre-existing behaviour, stated in the PR limitations. |

This is repair round 1 of session 2 (documentation and evidence only; no code change).

## Targeted re-review (D026, same runtime)

[agents/026-reviewer-followup-rereview-result.md](../agents/026-reviewer-followup-rereview-result.md): gate closed for
content fingerprint `62763aad…` (loader `d6812b0c…`, tests `eae7ed59…`, fixtures `0494d102…`); reopens on different
committed content or failing CI.

| ID | Sev. | Disposition | Reason |
|---|---|---|---|
| R-5 | nit | **Decline** | Optional wording; the existing sentence is not wrong. Keeping docs/CONFIG_LOADER.md as checked keeps the committed content identical to the full-check and review snapshot. |
| R-6 | nit | **Decline** | Optional wording; the code-backed behaviour (outside/unresolvable is the only path diagnostic) is unambiguous in the tests. Same snapshot reason. |

The after-run manifest the reviewer noted as missing is saved as
[evidence/018-check-content-after.json](../evidence/018-check-content-after.json) (fingerprint identical to 016).
