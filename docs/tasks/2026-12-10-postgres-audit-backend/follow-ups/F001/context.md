# F001 context

- Parent task: docs/tasks/2026-12-10-postgres-audit-backend (feature, full route by escalation, decisions/001).
- PR: https://github.com/mmihaylov94/kordrun/pull/19, open, ready for review. Observed head
  70bd01e333083e84e0c01774162d7f7b7d678f95 (audit closure), with code at 4169261. Branch feat/2026-12-10-postgres-audit-backend.
- Context mode: continued (same parent session 3fb06192-…, bound again at F001 start).
- Dirty files at start: 80 local audit files written after the closure head. They comprise execution.md, status.md,
  evidence/016-017, evidence/ci/003-004 (72 files) and records 91-94. They were preserved unchanged in the ignored
  local backup .kordrun/backup-F001-preflight (a tar plus per-file sha256 list, tar sha256
  c011627bc744d0a1ac62f039409283bd6a131aa466d1a3d840a0ada37ad70fb9) before any change.
- Records 91-94 were validated at F001 start:
  - 91 is progress (ci start, B056) and 92 is progress (ci end, B057 1/3); neither has evidence.
  - 93 is delivery published at 70bd01e; evidence/016 sha256-utf8-lf-v1 matches.
  - 94 is delivery ready at 70bd01e; evidence/017 matches.
  - runtime resume replayed every record without error and appended progress-state record 95.
- Evidence needed to validate record 94 is evidence/017 plus the files it links: evidence/ci/003/wait.json and
  ci/004/wait.json, their final bundles and readiness files, and every file those bundles name. The intermediate poll
  directories (ci/003 poll-001 to poll-006) are listed only in wait.json's poll history; they stay local, as the
  request asks.
- Installed runtime artifact: kordrun-bootstrap-v1, 0.2.0-dev.0.2907a76206d6.
- Resumable workers (same session):
  - W-impl-service a07a86b91d4e7ae25
  - W-impl-runtime a11c4649bd42adf78
  - W-tests a76a8f0178b46b03e
  - W-reviewer a9dcbcfba87b8efe9
  - W-docs ac5e5a9c70b91846d
- Repair rounds already spent on these four findings: none. They are new review findings, reported in the follow-up prompt.
