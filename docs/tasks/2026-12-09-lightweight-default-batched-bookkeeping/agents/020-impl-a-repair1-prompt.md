# Implementer A resume (D020, W-impl-a, resume): repair round 1 docs

Read decisions/003-review-dispositions.md, agents/016-docs-draft-result.md (patches 1-3, apply exactly) and
agents/017-reviewer-result.md (m7, m8). In your docs only: apply the drafter's three patches; document that any
runtime-saved prompts/NNN.md is valid default-route evidence (m7); document the scrub side effects (the hosted runner
user name `runner` becomes `<user>`, values of KEY/TOKEN/SECRET/PASSWORD env vars are redacted anywhere) and that
ci wait saves gh output unscrubbed as the manual protocol did (m8); document the new behaviors from B's repair:
`run-in-progress` (exit 3, a live child PID from an interrupted run; a hard kill can leave an orphan until it ends),
`gh-parameter-invalid` (exit 3), `--once` `observation-failed`, abandoned_runs lists only runs abandoned by this call.
Run npm run validate. Report briefly.
