# Real GitHub response samples (M11)

Captured by the coordinator on 2026-12-05 with read-only `gh` calls against the public
`mmihaylov94/kordrun` repository, for offline test fixtures. Exit statuses observed:

| File | Command | Exit |
| --- | --- | --- |
| pr-view-6.json | `gh pr view 6 --json headRefOid,baseRefName,isDraft,url,state,statusCheckRollup` | 0 |
| pr-checks-6.json | `gh pr checks 6 --json name,state,bucket,link,event,workflow` | 0 |
| run-list-6.json | `gh run list --commit <PR 6 head> --json databaseId,headSha,status,conclusion,workflowName,event,url` | 0 |
| rules-branches-main.json | `gh api repos/mmihaylov94/kordrun/rules/branches/main` | 0 |
| branch-main.json | `gh api repos/mmihaylov94/kordrun/branches/main` (scrubbed to name, commit.sha, protected, protection, protection_url; commit author details removed) | 0 |
| branch-protection-main.json / .stderr | `gh api repos/mmihaylov94/kordrun/branches/main/protection` (stdout body and stderr) | 1 |
| branch-protection-slash-name-not-found.stderr | `gh api repos/mmihaylov94/kordrun/branches/feat/2026-12-05-config-aware-startup/protection` (unencoded slash: "Branch not found") | 1 |

Observation: `main` reports `protected: true` with legacy `protection.enabled: false` and empty
legacy contexts, and the legacy protection endpoint answers 404 "Branch not protected", while the
active ruleset requires "Workflow tooling checks (Linux)" and "(Windows)". An absent legacy rule is
therefore not proof that no required checks exist. A branch name containing `/` must be URL-encoded
in REST paths. PR 6 is merged; its samples show only successful runs.
