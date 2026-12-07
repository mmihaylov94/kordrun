# Clarifications (round 1, the single consolidated round)

Asked by the coordinator on 2026-12-06 through the AskUserQuestion tool after the planner draft
(agents/003-planner-resume-result.md) and the Dayflow survey (agents/002-dayflow-survey-result.md).
Questions and options are reproduced as asked; answers are the user's actual selections.

## C1 Dayflow legacy hooks

Question: Dayflow still has the old agent-audit.mjs hooks in .claude/settings.json, and Kordrun refuses
to start or bind a task in any project that has them. Both use the same store format and directory
(.dayflow/agent-audit). How should Dayflow's active kordrun.config.json become usable in this task?

Options:
1. Allow, keep Kordrun hooks off (Recommended): Kordrun may start, resume and bind in a configured
   repository that still has the old hooks. Its own hook stays off, so only the old hooks record, into
   the same store. Repositories without a config keep the refusal. Dayflow's hooks and validator are
   unchanged; switching them over stays in step 10.
2. Migrate Dayflow's hooks now: Remove the old hooks, switch Dayflow to the plugin hooks and change its
   validator in the Dayflow PR. This brings part of the step 10 pilot into this task and risks
   Dayflow's existing token capture.
3. Config file only, test in a copy: The Dayflow PR adds the file. Live tests run in a throwaway clone
   with the hooks stripped. Until a later migration, the active file is never used in real Dayflow work.

**Answer: Migrate Dayflow's hooks now.**

## C2 Store rename

Question: Rename: Kordrun becomes the canonical name for audit stores, environment variables and
service identifiers, and the old DAYFLOW_* names keep working. How should Kordrun pick between the old
and new locations without splitting capture?

Options:
1. Old store wins; conflicts error (Recommended): If only the old store exists
   (%LOCALAPPDATA%\Dayflow\agent-audit, .dayflow/agent-audit), keep using it until an explicit step 9
   migration; if both exist, refuse. KORDRUN_* is read before DAYFLOW_*; both set to different values
   is an error that names the variables but not their values. Nothing is copied or moved, and the live
   collector is untouched.
2. Always the new store: the running Dayflow collector keeps writing the old store, so capture splits
   until step 9.
3. Copy to the new store now: amounts to a live upgrade, which the roadmap puts in step 9.

**Answer: Old store wins; conflicts error (Recommended).**

## C3 Turn caps

Question: Lowering max_turns for a task can't be sent to Claude; only the installed agent definition's
maxTurns applies. The rule approved in PR #9 blocks a role whose installed cap is higher than the
configured cap. With today's shipped definitions, that means lowering max_turns for a role blocks that
role. Keep that?

Options: 1. Block the role (Recommended): same rule as PR #9; docs say lowering a cap only works when the
installed definition is at or below it; no contract change. 2. Warn, don't block: changes the contract
and PR #9's rule.

**Answer: Block the role (Recommended).**

## C4 Live evidence

Question: For Dayflow, how much live evidence do you want beyond fixture tests? The CLI flow runs the
exact Kordrun package from a temporary directory on a throwaway Dayflow branch that is never pushed,
and runs the real Gradle wrapper through PowerShell and Git Bash.

Options: 1. CLI flow plus a short Claude run (Recommended): one short /kordrun:task Claude session
loaded from the temporary package directory covering startup, resume and one profile check; uses some
tokens; its throwaway audit is not committed. 2. CLI flow only: Claude-side behaviour stays fixture-only
and is listed as a remaining gate.

**Answer: CLI flow plus a short Claude run (Recommended).**

## Coordinator defaults stated with the plan (not asked; agent choices, open to owner correction)

- Q5 of the draft: the legacy start-task CLI delegates to the runtime start in a configured repository;
  the unconfigured path stays byte-compatible.
- Machine-local file location/format as in the draft design (d); this amends contract section 5 and
  the deferred validation cases, which the request explicitly asks for ("Define the minimal
  machine-local file needed for this slice").

# Clarification raised during implementation (material behaviour found by W-dayflow)

## C5 Token retention after the Dayflow hook migration

Asked 2026-12-06 through AskUserQuestion after agents/014-dayflow-implementer-result.md (doubt 1).

Question: The Dayflow hook migration has a side effect on token retention. Today Dayflow's old project
hook registers every Dayflow session with the collector, so token data from ordinary unbound chats is
kept. After migration only the Kordrun plugin hook runs, and it registers only sessions bound to a task.
That is how Kordrun already behaves in every other project. Unbound Dayflow sessions would then be
treated as unknown and deleted, including their tokens, within 24 hours. Existing history is not
affected. How should this be handled?

Options: 1. Accept and document (Recommended): keep Kordrun's bound-sessions-only rule; document the
change in both PRs and report it in the outcome. 2. Register all sessions in registered repos: change the
Kordrun plugin hook to retain every session in a registered repository without tying it to a task;
changes the policy for all projects using the plugin and needs extra implementation and tests.

**Answer: Accept and document (Recommended).**

## C6 Concurrent-writer regression after repair round 2 (SF-1)

Asked 2026-12-06 through AskUserQuestion after agents/030-reviewer-final-result.md, with both allowed repair rounds
used.

Question: The final review found one regression, and both allowed repair rounds are already used. Round 2 changed how
the runtime handles audit evidence left behind by a killed process: it now sets that leftover file aside and writes its
own. The problem is two runtime commands running on the same task at the same moment, for example resume in two
sessions. One of them can set aside the other's file mid-write, which leaves that task's audit failing its hash check.
Before round 2, the second command simply refused, which was safe. A crash leaving a file behind is rare, and so are
two commands at once on one task. How should I handle this?

Options: 1. Narrow 3rd repair (Recommended): one small extra repair round, limited to an exclusive per-task lock around
the evidence and record writes, so a second command refuses as before, plus a test for the two-writer case; then
rebuild and redo the checks and live runs on the new candidate. 2. Revert to round-1 rule: restore the refusal; after a
killed process only retrying the identical command recovers; documented as a known limit. 3. Ship as is, document: no
code change; document that two runtime commands must not run on the same task at once.

**Answer: Narrow 3rd repair (Recommended).**
