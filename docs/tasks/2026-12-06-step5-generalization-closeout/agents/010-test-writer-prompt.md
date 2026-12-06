Test-writer brief: Workstream T (new tests only)
Task 2026-12-06-step5-generalization-closeout, Kordrun checkout c:/Users/mmiha/Programming/kordrun,
branch feat/2026-12-06-step5-generalization-closeout. Worker W-tests.

Authoritative plan: revision 3 (agents/007-planner-revision-result.md: section 1 signatures, section 2
pinned interfaces, section 3 CI inventory, section 6 "T"), with revisions 2/1 (agents/004-...,
agents/003-...), decisions.md D-01..D-03 and clarifications.md C1-C4. The user request is prompts/001.md.

Write ONLY these new files (plus new fixture helper files you create): tests/legacy-cli.test.mjs,
tests/validator-profiles.test.mjs, tests/override-runtime.test.mjs, tests/ci-inventory.test.mjs,
tests/machine-local.test.mjs, tests/rename-compat.test.mjs, tests/legacy-capture.test.mjs,
tests/dayflow-equality.test.mjs, tests/dayflow-live.test.mjs. Do not edit any existing file (A and B
are changing the implementation in parallel; their interfaces are pinned in revision 3). Reuse existing
fixture helpers by import (tests/runtime-fixtures.mjs, config-fixtures.mjs, ci-fixtures.mjs,
verification-fixtures.mjs) without modifying them.

Coverage (revision 3 section 6 "T"): checklist rows 1-3, 5, 8, 9, 11, 12, 13, 19b; AT-03/V-07
(resolved Dayflow example equals the legacy constants one by one: tasks root, scratch, prefixes,
default branch/remote/base, commands, CI names, seven profiles incl. max_turns vs plugin/templates
frontmatter, caps); AT-09 (flag > env > file > default, relative and `~` rejection, labels,
`<redacted>`, DAYFLOW_* still read, KORDRUN/DAYFLOW conflict, guard OR); A-03 labels in
config-resolution evidence; AT-15 before/after equality for the legacy CLI and validator profiles;
override persistence (T-02/T-05/T-07/T-08/T-09/T-10/T-11, L-01/L-02, supersession, evidence-hash
precondition, record --input rejection, blocked_roles, Minor 7: override after start -> dispatch-profile
reflects it -> resume in a new process re-applies it); concurrency refusal on new events only (replay
of historical records unaffected); local-commit: delivery-context argv {} + note, recorder refuses
published/ready, ci-readiness blocked/local-commit; CI inventory derivation incl. literal matrix
expansion, Dayflow-shaped and Kordrun-shaped workflow fixtures (copy the real workflow text into
fixtures), undeterminable cases, decision validation exit-2 codes, missing evidence -> unverified;
rename/store: legacy store wins, both present refused, nothing copied, split guard, coded errors
propagate in the hook (nothing written), install refusal via injected scheduler, both service
identities; legacy capture: plugin hook captures a legacy (non-runtime) bound task with configured_*
from .claude/agents/<type>.md, one event per hook, suppression with legacy hooks present still holds.
Canaries for machine values/credentials are built from parts at run time and asserted absent from
stdout, diagnostics and evidence files.
Opt-in tests (live Dayflow equality part, dayflow-live E-01..E-10 against a real checkout, legacy-hook
parity loading Dayflow's own agent-audit.mjs) skip unless KORDRUN_DAYFLOW_CHECKOUT is set to an
absolute path; when set they are strictly read-only against that checkout.

Isolation: temporary git repositories and stores only; set both *_REQUIRE_OVERRIDES=1 and temp
KORDRUN_AUDIT_HOME/DAYFLOW_AUDIT_HOME for subprocesses; no network, Claude, services or real stores.
Never weaken an assertion to make it pass. Tests that fail until J1 integrates A and B are expected:
run your files once at the end with node --test, report which fail and why (missing export vs real
bug). Do not run the full suite and do not commit. If you approach your turn limit, stop and report
precisely which files are complete.

Return: file list, test names mapped to case IDs, current run results, expected-failure list until J1,
and any interface ambiguity you had to resolve.
