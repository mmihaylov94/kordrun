# Publication and CI observation — implementation commit

Observed by the coordinator on 2026-12-05 with `gh pr view`, `gh pr checks`, `gh run list` and
`gh api .../rules/branches/main`.

- Commit: 71cdd6b7458356b3caea9b3c32d2a4b6c98580b8 ("Add configuration-aware task startup and resume").
- Branch: feat/2026-12-05-config-aware-startup, pushed with an explicit refspec and no force.
- PR: https://github.com/mmihaylov94/kordrun/pull/5 (draft, base main, headRefOid matches the commit).
- Ruleset on main requires the status checks "Workflow tooling checks (Linux)" and "Workflow
  tooling checks (Windows)" (integration 15368). The legacy branch-protection API reports
  "Branch not protected"; the ruleset is authoritative.
- Workflow `.github/workflows/workflow-tools.yml` ("Kordrun tooling CI") runs on pull_request to
  main with Node 22 and executes `npm run check`.

| Check | Head | Result | Link |
| --- | --- | --- | --- |
| Workflow tooling checks (Linux) | 71cdd6b | SUCCESS (50 s) | https://github.com/mmihaylov94/kordrun/actions/runs/47548855896/job/145763633127 |
| Workflow tooling checks (Windows) | 71cdd6b | SUCCESS (3 m 11 s) | https://github.com/mmihaylov94/kordrun/actions/runs/47548855896/job/145763632903 |

Run 47548855896: event pull_request, status completed, conclusion success. No other workflows or
external checks are present in the PR rollup. No manual acceptance applies, since this change has no UI or device behavior.

The audit closure commit that follows produces a new PR head. Its CI result is observed on the PR
and reported in the PR body and the final response, not in this file.
