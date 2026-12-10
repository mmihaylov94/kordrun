# Decision 007: re-check dispositions (gate closed)

Input: agents/022-reviewer-recheck-result.md. W-reviewer re-checked snapshot 829077f9 against
decision 006 and closed the gate: every accepted finding is fixed in the files, no blockers or majors, and
the S2 check result was confirmed (evidence/004-check-s2.md).

| Finding | Disposition | Fix |
| --- | --- | --- |
| n1 `agent.not-declared` undocumented | Accept | Coordinator adds one sentence after the `--agent` paragraph in plugin/docs/WORKFLOW.md: an undeclared anchored specialist blocks dispatch-profile with `agent.not-declared`; `--agent kordrun:<role>` replaces the worker with the built-in agent; the recorder still accepts a plain resume, so dispatch-profile is the stricter gate. |
| n2 attribution clause claims a rule this task did not add | Accept | The replay header (tests/routing-replay.test.mjs comment and printed HEADER) now says this task documents and regression-tests the existing lightweight test-writer refusal (already enforced by PR #16), keeps routine tests with the implementer, and reuses the recorded agent and skills on resume. The PR text and the outcome report use the same wording. Decision 006 and evidence/005 stay unchanged as the record of that run. |

Both fixes change two files only (fingerprint compare against evidence/003: plugin/docs/WORKFLOW.md and
tests/routing-replay.test.mjs). They are not a repair round, because the gate was already closed. The
coordinator freezes snapshot S3 (evidence/006-content-manifest.json, 901824c6) and runs validate, the
shard check and the tests that read either file. Hosted CI runs the full check on the published head.
