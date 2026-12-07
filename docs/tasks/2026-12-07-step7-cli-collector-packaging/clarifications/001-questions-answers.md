# Clarification 001: questions and the user's actual answers

Asked by the coordinator through the AskUserQuestion tool on 2026-12-07, after the D001 planner draft
(agents/001-planner-result.md, section 7). Options are summarized from the question dialog; answers are the
user's selections verbatim.

## Q1. CLI/release model
Question: "Step 7 CLI/release model: how should `kordrun update` and `kordrun rollback` relate to the `kordrun` command itself?"
Options: "npm owns CLI (Recommended)" (CLI installed with `npm install -g <tgz>`; update applies that CLI's
release to the plugin and collector through a release store; rollback switches them to a retained prior release;
CLI rollback is `npm install -g <old tgz>`); "Self-managed launcher".
Answer: "npm owns CLI (Recommended)"

## Q2. Telemetry settings in init
Question: "Should `kordrun init` edit Claude's settings.json to point telemetry at the collector? (Without telemetry the collector receives nothing; settings management is otherwise step 8.)"
Options: "Opt-in --telemetry (Recommended)"; "Never in init"; "Default on".
Answer: "Opt-in --telemetry (Recommended)"

## Q3. Real Claude session in acceptance
Question: "Acceptance for 'a registered project can still record and report an event after the upgrade': should a real Claude session be used?"
Options: "Synthetic event (Recommended)" (real isolated collector, synthetic OTLP request, start/bind/report
through the installed tarball); "Also short claude -p".
Answer: "Synthetic event (Recommended)"

## Q4. The owner's real account
Question: "Your real account has the live DayflowTokenCollector and an older (schema 1) personal ~/.claude/skills/kordrun. A real `kordrun init` here would refuse both. What should step 7 do?"
Options: "Refuse; isolated trial (Recommended)"; "Add --adopt-plugin".
Answer: "Refuse; isolated trial (Recommended)"

## Effect
All four answers select the planner's recommendations (Q1 A, Q2 c, Q3 a, Q4 a). Nothing material in the draft
changes, so the plan is finalized by reference to agents/001-planner-result.md (decisions/001-plan-final.md).
