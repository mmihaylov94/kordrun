# D013 result (W-tests, completed)

Exact final report returned by the test writer, copied from its completion notification (an interim notification
preceded it while its run was pending). Reported usage: 36 tool uses in this run, 934432 ms, 163686 subagent tokens.

---

# D013 report: C9 CI-readiness device gate tests pass

`node --test tests/ci-readiness.test.mjs` passes after Implementer A's change: 101 tests, 101 pass, 0 fail. That is the whole file, the existing 91 tests plus 10 new ones. The `device-blocked-environment` string is now in `tools/workflow/ci-readiness.mjs`, at lines 565-569.

## File changed
`c:\Users\mmiha\Programming\kordrun-verification\tests\ci-readiness.test.mjs`
- I added one import line from `verification-v2-fixtures.mjs`.
- I appended a C9 block at the end. No existing assertion was touched.

## Cases
All of them build a version 2 configured project with `routeProject` (default branch `main`, declared check `LINUX`, the one real workflow committed). Evidence carries a device section whose runs are bound to the evidence's own fingerprint.

| Case | `device_status` | Expected | Result |
|---|---|---|---|
| failed | `failed` | `blocked`, reason `device-failed` | pass |
| blocked-environment | `blocked-environment` | `blocked`, reason `device-blocked-environment` | pass |
| incomplete | `incomplete` | `pending`, reason `device-incomplete` | pass |
| passed | `passed` | `ready`, no device reason | pass |
| not-applicable | `not-applicable` (a `none` scope) | `ready`, no device reason | pass |
| device null | `not-applicable` | `ready` | pass |
| version 1 evidence | none | `ready` as before | pass |
| failed device plus failed CI check | `failed` | `blocked`, both reasons present | pass |
| incomplete device plus pending CI check | `incomplete` | `pending` | pass |

The version 1 case uses the file's existing `configuredEnv` and checks that the `check` output has no `device_status`.

- **Reason checks:**
  - Each device reason is checked for its code and its message text, including the retry-limit sentence for blocked-environment.
  - Each has `area: 'verification'` and the `effect` of the decision it causes.
  - Exactly one `device-` reason appears per case.
- **Unchanged parts:**
  - Before the readiness call, `verify check` is checked to report the expected `device_status` and verdict `passed`.
  - The `verification` summary keeps exactly its five members, so no device member was added.

## Fixture notes
- The route fixture's placeholder `.github/workflows/ci.yml` makes the CI workflow inventory undeterminable, which gave `unverified`. The new block removes that file and commits only the real workflow.
- Before Implementer A's change landed, the same cases ran once as a baseline. The five unchanged cases passed and the four gate cases failed as expected, with `ready` and no reasons. I used that run only to validate the fixtures.

## Not asserted
I did not test a missing CI check combined with an incomplete device status. The precedence between `unverified` and `pending` there is not settled, and I did not want to pin a guess.
