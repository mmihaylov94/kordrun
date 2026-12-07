D040, W-tests (resumed): continue D039, which stopped at your 60-turn limit while you were collecting the before-fix failure reasons.

Join: W-impl-a's D038 code is now integrated in the working tree (`tools/workflow/task-record.mjs`). It exports
`lockProcessSpace` and `sameProcessSpace`, uses lock schema 2 and has no age rule. Every lock refusal, including an
invalid lock file, is `ERR_KORDRUN_TASK_LOCKED`, which the CLI prints as exit 3 `task-locked`. The exact message
templates are in follow-ups/F001/agents/038-implementer-a-lock-result.md.

Finish, keeping turns economical:
1. Finish step 6 from D039. Write down the before-fix failures you already observed in the clone at `8a2146f`: each
   new or changed test, and its first failure reason.
2. Step 7. As the sole runner, run `node --test tests/override-runtime.test.mjs` on the integrated working tree, and
   any other test file that references the lock, `STALE_LOCK_MINUTES` or the old lock message wording (search for
   them). Fix your own test code if it is wrong. If production code looks wrong, do not change it: report the failing
   assertion and the evidence.
3. Report everything D039 asked for:
   - the diff summary;
   - the tests and what each proves;
   - the before-fix failures;
   - the after-join results, with exact pass and fail counts.
