# Plan (revision 1, finalized by reference)

The plan is the planner's draft, [agents/001-planner-result.md](agents/001-planner-result.md), finalized without a
planner resume because the owner's answers ([questions/001.md](questions/001.md)) selected every recommended option
and changed nothing material. Revisions after the critique are appended as numbered sections below; this text is not
rewritten.

## Owner decisions (questions/001.md)

- Q1: VS Code acceptance uses an isolated VS Code instance (`--user-data-dir` under the run root) whose disposable
  settings point Claude Code at a temporary Claude home holding the installer's user-scope install; the owner signs in
  once there. The home is signed out and deleted afterwards.
- Q2: add a CI step that builds and verifies the plugin and prints its `source_hash` on both hosted jobs; check names
  unchanged. This is in scope for the implementer (AC-13).
- Q3: session-only allowances (flags and the temporary home's settings) for Agent, node and git in disposable runs;
  `gh` and non-local pushes stay denied; owner settings are never edited.

## Coordinator decisions (agent choices, not owner decisions)

- C-01: Gaps G1 to G7 are accepted as scoped in the draft.
- C-02: The draft's first open uncertainty is settled. Before planning finished, the coordinator built the main-branch
  artifact into the session scratch directory, installed it into a fresh, signed-out config home and ran
  `claude plugin list --json` and `claude plugin details kordrun@skills-dir` there (Claude Code 2.1.337). Both worked
  without sign-in and showed `kordrun@skills-dir` with scope `user`, 6 skills, 7 agents and 6 hooks. That artifact
  (`0.2.0-dev.0.2c26b796b737`) is byte-identical to the owner's personal install. This was a probe, not acceptance
  evidence for the step 6 candidate.
- C-03: Live acceptance (AC-14 to AC-21) and the Windows/WSL identity check (AC-12) are run by the coordinator after
  the candidate is frozen; they are not delegated.

## Revision 2 (after critique)

The plan body for revision 2 is the planner's delta, [agents/003-planner-resume-result.md](agents/003-planner-resume-result.md),
applied to the draft, following the critique dispositions in [decisions.md](decisions.md).

Coordinator resolution of the planner's open point (C-04, agent choice): the planner believed `dispatch-profile`
applies only to configured tasks. The installed protocol (docs/WORKFLOW.md, Dispatch profiles) says it runs "in
configured and unconfigured tasks", and in this unconfigured task it returned `dispatch` for D001 and D002 and
`resume` (call `send-message`) for D003. S2 therefore runs `dispatch-profile` and records the decision it returns
(expected `replacement-required` with a generated reason, or a free-text replacement if it returns `dispatch`); the
observed decision is evidence for AC-18. No owner question is needed.
