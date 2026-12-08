# D021 result: code-reviewer (W-reviewer, resume of a706421b23f9961ee), final documentation review

Snapshot C2 (3d01927b…). Verdict: **pass with fixes**. Commands, flags and reason codes exist as documented
(`permissions.mjs:206-220`, `lifecycle.mjs:1083`); tables have equal cell counts; links and `#permission-profile`
resolve; no personal values, credentials or private paths; README, AGENTS, CLAUDE and contract sections 7 and 12 agree.

Findings (1-4 recommended before final; 5-7 optional):

1. `USER_WORKFLOWS.md:416-417` says nothing in the "When Claude can still ask" list was observed; evidence 009 shows
   ask-rule refusal and denials under `-p` and the `bash -c` case live. Mark items documented vs *(live)* (plan m8);
   append *(live …)* to lines 420, 422, 432, 442.
2. `USER_WORKFLOWS.md:392-393` "A refusal changes nothing" is not true for `record-not-finalized` (settings may already
   be updated) and `permissions-write-failed` (record may be pending).
3. `USER_WORKFLOWS.md:400` `record-not-finalized` cell too vague; proposed: settings updated (or no change needed),
   ownership record not finalized; run `preview` and the command again.
4. `USER_WORKFLOWS.md:410` `managed-unreadable` omits causes: unreadable or over 1 MiB file, unusable registry value,
   failed Windows registry check (duplicate keys: last wins).
5. `WORKFLOW_PLATFORM_ROADMAP.md:172` row 6 names the wrong gate: live previews read host sources (absent on both
   machines); missing is a live run with a *present* managed file or registry value.
6. `USER_WORKFLOWS.md:339-340` reads as if `gh pr create` was observed; evidence 009 says not exercised live.
7. Optional: state U-2 in the deny bullet (line 341); delete duplicate line 446 (repeats 332); F-03 row (roadmap 225)
   say live CLI consumption of `CLAUDE_CONFIG_DIR` was observed with `claude -p` on Windows 11 and WSL2; consider
   troubleshooting rows `kordrun-locked` and `config-home-relative`.

Not checked: Anthropic URLs and protected-path statements (from D001 research); read files rather than a diff (no
shell). Full proposed wording is in the reviewer's message, carried into D022.
