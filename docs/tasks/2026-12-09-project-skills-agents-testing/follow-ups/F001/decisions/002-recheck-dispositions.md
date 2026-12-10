# F001 decision 002: re-check dispositions (repair round 2 of 2)

Input: [agents/026-reviewer-f001-recheck-result.md](../agents/026-reviewer-f001-recheck-result.md). M1, M2,
m1, m2 and m3 from D024 are confirmed fixed. Gate open for one fix, no blockers.

| Finding | Disposition | Fix |
| --- | --- | --- |
| M1 (re-check) quoted blank description followed by a comment (`"" # TODO`, `'' # x`, `"   " # x`) counts as present | Accept | In `descriptionOf`, a value starting with a quote must match `^("(?:[^"\]|\.)*"|'(?:[^']|'')*')(?:[ \t]+#.*)?[ \t]*$`. Otherwise return null: an unbalanced quote or trailing text, which YAML rejects. A null `scalarText` of the quoted part returns null. Otherwise the result stays as now, so purposes are unchanged. Add the three forms to the skill null list and `"" # TODO` to the agent regressions. Rerun routing-skills, routing-agents and routing-record. |
| Deviations (comment after null; block starting with an indicator; tag forms) | Accepted by the reviewer | None. |

This is repair round 2, the last allowed for F1/F2. If the re-check does not close the gate, the round stops
blocked with the evidence and asks the user for a decision.
