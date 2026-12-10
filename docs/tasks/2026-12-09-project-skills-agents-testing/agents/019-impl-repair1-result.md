Repair round 1 is done for m1, m2, m3, m4 and m8, and the scoped checks pass.
- Your command ran 153 tests: 151 passed, 2 failed.
- The 2 failures were `routing-record` and `routing-skills` failing to load. At that moment `routing-skills.test.mjs:304` had a regex with an unescaped `/`; that is W-tests' m6 edit, still in progress.
- Both files parse now. A rerun of just those two passed 33 of 33.
- I did not rerun the other six files after that.

Nothing is committed, and I did not run `npm run check`.

## Changes
- **m1** (`tools/workflow/task-record.mjs`): `enforceRouting` now returns before any replay when the event has neither `agent` nor `skills` and its mode is `new` or `resume`. Only a replacement can still inherit routing.
- **m2:**
  - Recorder (`task-record.mjs`): skill names must match the ID pattern `^[a-z][a-z0-9]*(-[a-z0-9]+)*$`, at most 200 characters. This applies to `skills[].name` and `reported_application[].skill`. The refusals read "a skill name matches …" and "skill names one dispatched skill (matching …)".
  - Git (`tools/workflow/routing.mjs`): both git calls now pass `--literal-pathspecs` before the subcommand (`ls-tree`, `status`).
  - Skill directories with other names (`routing.mjs`): these are neither read nor passed to git. They get a new status, `name-invalid`, and `runtime routing` lists them under `skills.excluded` with `reason: "name-invalid"`. I list them instead of skipping them silently, so the user can see why a skill is missing.
- **m3** (`tools/workflow/dispatch-profile.mjs`):
  - A worker whose anchored specialist is no longer declared for the role is `blocked` (exit 1). This covers a resume or a replacement, with no `--agent` or with the same `--agent`.
  - The output still names that agent, and the blocking diagnostic comes first.
  - `--agent kordrun:<role>` still gives `replacement-required` with the generated reason.
  - New exported helper: `notDeclaredMessage(name, anchorId, role)`.
- **m4:** the `--agent` help in `tools/workflow/plugin-runtime.mjs` and the `USAGE` string in `dispatch-profile.mjs` now describe decision 004 item 3:
  - a declared specialist or `kordrun:<role>`;
  - without the flag, the worker keeps its recorded agent;
  - a different agent gives `replacement-required`.
- **m8** (`tools/workflow/audit-report.mjs`): `if (routing?.length)`.

## m3 text for the tests
- Code `agent.not-declared`, severity `error`, field `agent`.
- Message: `'project agent ' + name + ' (the agent of ' + anchorId + ') is no longer a specialist declared for ' + role + ' in the latest configuration resolution; rerun dispatch-profile with --agent kordrun:' + role + ' to replace the worker with the built-in agent (replacement-required with a generated reason), or declare the specialist again.'`
- Actual output: `project agent android-ui (the agent of D001) is no longer a specialist declared for implementer in the latest configuration resolution; rerun dispatch-profile with --agent kordrun:implementer to replace the worker with the built-in agent (replacement-required with a generated reason), or declare the specialist again.`
- The reason that follows with `--agent kordrun:implementer`: `agent changed since D001: android-ui→kordrun:implementer; a resume cannot change the agent`

## Other checks
I ran a scratch test with the routing harness (`C:\Users\mmiha\AppData\Local\Temp\claude\s\124237232682\scratchpad\repair1-check.test.mjs`); it passed.
- **m3:** android-ui was anchored at D001, then removed from the config and committed, then `runtime resume` ran.
  - dispatch-profile with no `--agent`: exit 1, `blocked`, `agent.not-declared` first.
  - With `--agent android-ui`: the same.
  - With `--agent kordrun:implementer`: `replacement-required` with the reason above.
- **m2:** the skill directories `Odd_Name` and `[ab]` appeared as `excluded` with `name-invalid`. translate and copywriting stayed eligible, so `ls-tree` still works with `--literal-pathspecs`.

## Open items
- **Docs:** `name-invalid` is a new excluded reason. `plugin/docs/WORKFLOW.md:211` and `docs/workflow-config/VALIDATION_CASES.md:443` list the reasons and should add it. Those are coordinator prose files, so I left them.
- **m3 scope:** I block the resume as well as the replacement, following the prompt's unqualified wording. The recorder itself still accepts a resume of an undeclared anchor, so dispatch-profile is now the stricter gate.
- **Not verified:** git's glob behaviour on a committed `*` directory. Windows cannot hold such a directory, so I could not test it.
