# Delivery

Index only. The immutable observations are the linked evidence files and the delivery entries in
[records/](records/), rendered in [status.md](status.md).

| State | Head | Evidence |
|---|---|---|
| local-complete | working tree, snapshot `ff3a1ca3…` | [evidence/009-local-verification-3.md](evidence/009-local-verification-3.md) |
| published | `5a26f77` on [PR #3](https://github.com/mmihaylov94/kordrun/pull/3) (draft); Linux and Windows CI passed | [evidence/010-ci-5a26f77.md](evidence/010-ci-5a26f77.md) |
| local-complete (follow-up, session 2) | working tree, fingerprint `62763aad…` | [evidence/019-local-verification-4.md](evidence/019-local-verification-4.md) |
| published (follow-up, session 2) | `4b7fde2` on PR #3 (draft); Linux and Windows CI passed | [evidence/020-ci-4b7fde2.md](evidence/020-ci-4b7fde2.md); metrics [evidence/021](evidence/021-metrics-refresh.md) |

Session 2 follows the same closure rule: its audit closure commit (metrics refresh and this index) cannot record
its own hash or CI; the final head, checks and readiness are in the PR body.

This audit closure commit cannot record its own hash or CI result. The final PR head, its checks and
the ready-for-review transition are reported in the [PR](https://github.com/mmihaylov94/kordrun/pull/3)
body and the task's final report. The PR is not merged by this workflow.
