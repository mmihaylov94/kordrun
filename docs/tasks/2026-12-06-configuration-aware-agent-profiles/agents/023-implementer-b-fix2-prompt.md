Implementer B repair round 2 (same worker W-impl-b; task 2026-12-06-configuration-aware-agent-profiles)

Re-review: agents/022-reviewer-rereview-result.md (N1–N3); dispositions decisions.md D-23..D-25.
Text-only fixes in your files:
- D-23 (N1) plugin/docs/WORKFLOW.md:~157: replace "observed in one sample" with wording consistent with
  docs/USER_WORKFLOWS.md (two live samples: one turn was one model request; partial result at the cap
  through the Agent notification; no hook turn count or stop reason; a resumed run and an automatic
  continuation were not refused by the earlier count; a full fresh budget for a resumed run was not
  exercised). Keep it brief.
- D-24 (N2) plugin/docs/AUDIT.md:~62: the verbatim-reason cases also include refused reuse (unknown
  runtime ID, another parent session).
- D-25 (N3) plugin/docs/FOLLOW_UP.md:~40: "fresh runtime ID" -> runtime ID null until the result supplies it.
No other changes. Report the exact before/after text.
