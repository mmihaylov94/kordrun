# D052: W-docs, F001 documentation corrections after D051 (APPLY, docs only)

D051 (follow-ups/F001/agents/051-reviewer-repair1-closure-result.md, "Remaining findings, Minor (docs only)") found two
statements in your D048 text that do not match the final behavior. Edit only docs/USER_WORKFLOWS.md and
docs/AGENT_AUDIT.md:

1. **`collector-unmanaged`** (USER_WORKFLOWS.md ~:199, AGENT_AUDIT.md ~:164): applies to a directory holding
   `install.json` or an `app` folder. A file or link named `app` is refused as `collector-dir-not-empty`.
2. **Linked install directory and the warning** (USER_WORKFLOWS.md ~:246-247, AGENT_AUDIT.md ~:167-168): a linked
   install directory (symbolic link or junction) is never removed. Its owned entries are removed and the link stays.
   `collector-dir-kept` is shown whenever the install directory is left in place: when unrelated entries remain, or when
   it cannot be removed (a link, or still in use).

Keep the wording short. Return the exact diff. Start your final message with the line `D052 result: W-docs closure`.
