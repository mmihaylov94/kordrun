# Review dispositions, repair round 1 (review: agents/018-reviewer-result.md; checks: agents/014-check-runner-result.md)

S1 verification: `npm run check` exit 1 (1840 pass, 1 fail, 48 skipped; evidence/002-checks-s1.md). Not a pass.

| Finding | Disposition | Owner | Action |
| --- | --- | --- | --- |
| M1 `reads_neutral_paths` bypass via coverage | Accept (bug) | Impl A + tests | A covering command that would be reused is treated as reading neutral paths if it or any selected command it covers has the flag; with a non-empty change list it runs (`reads-neutral-paths`). Test: `check` covers `validate` (flag), docs-only change → `check` runs, `validate` covered-by-run. |
| M2 device expansion without baseline | Accept; coordinator decision C11 | Impl A + tests | When scope is `none` or `targeted`, `device_acceptance.shared_paths` is non-empty and neither a prior nor any reused case supplies a manifest baseline, `checkDevice` refuses with `device.expansion-unverifiable` (choose `expanded`/`full`, or pass `--prior`). Never inferred. |
| Minor 1 expanded/full with no cases | Accept | Impl A + tests | `device.scope-needs-case`: `expanded`/`full` need ≥1 case. |
| Minor 2 blocked flag vs affectedRun | Accept | Impl A + tests | Use the same environment-affected predicate for the blocked status as for retry counting. |
| Minor 3 retry budget per chain | Accept as documented limitation | Docs | `retry_of` is runner-reported; document. |
| Minor 4 `--now` pending mix | Accept | Impl B + tests | Pending evaluated at `--now` (records up to `now`). |
| Minor 5 vacuous resume-under-lock test | Accept | Tests | Unconditional assertions. |
| Minor 6 depth counts every hop | Accept as documented deviation | Docs | Already in the docs draft; keep with remedy. |
| Minor 7 C9 allow-list | Accept | Impl A + tests | Block on any present `device_status` outside `not-applicable`/`passed` (`device-<status>`; unknown → blocked). Existing codes unchanged. |
| Nit AT-12 regex | Accept | Tests + Impl A + Impl B | Tests: import regex matches only `import`/`export … from` statements (and dynamic `import(`). A: remove the `'fr' + 'om'` workaround. B: may leave reworded strings. |
| Nit duplicate never-neutral list | Accept | Tests | Test that `config-loader.mjs` and `verification-route.mjs` lists agree. |
| Nit `failed` with environment issue | Accept | Impl A + tests | `environment_issue` on a case result allowed only with `invalid` or `precondition-unmet` (`device.shape`). |
| Nit B deviations 3 and 8 | Accept as documented | Docs | Document least-alarming wait choice and whole-interval reclassification. |
| AC-13 `kordrun-recovery` failure | Open; not a pass | Next check run | Not in a changed file; cause unknown. The repair round's single check run reruns the full suite; if it fails again, the runner reruns that file alone once on the same snapshot to separate a deterministic failure from timing, and a base-commit comparison is made before any claim that it is unrelated. |

Repair round count: 1 of at most 2.
