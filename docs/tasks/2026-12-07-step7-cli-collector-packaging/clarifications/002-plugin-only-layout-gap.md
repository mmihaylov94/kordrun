# Clarification 002: plugin-only audit layout gap after the last repair round

Asked by the coordinator through the AskUserQuestion tool on 2026-12-08, after the portable acceptance run
(evidence/011-acceptance-attempt2.md) and the checkpoint that followed it. Options are summarized from the question
dialog; the answer is the user's selection verbatim.

Question: "Acceptance found a product gap after the last allowed repair round. Plugin-only installs (`--no-collector`, the
Linux mode) never check the audit store layout before `check`, `init`, `update` or `rollback`, so an incompatible release
(T4) is accepted. The Windows install with the collector refuses it correctly; Windows acceptance passed 31/31. Every
current release supports only layout 1, so nothing can break yet; the gap matters once a later step changes the store
layout. The workflow allows two repair rounds and both are used. How should I proceed?"

Options:
- "Extra repair round (Recommended)": one bounded third round in which plugin-only installs resolve the audit store and
  check its layout in check, init, update and rollback, with tests, a targeted review, a re-freeze, a re-check, a rebuild
  and both acceptance modes again; the audit records that the user authorized going past the limit.
- "Deliver with gap reported": no product change; AC-05 (portable) recorded as failed and listed as a known limitation.
- "Stop as blocked": keep the branch and audit, record the task as blocked, open no PR.

Answer: "Extra repair round (Recommended)"
