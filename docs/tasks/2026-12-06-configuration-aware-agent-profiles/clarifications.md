# Clarifications

Asked once, as one batch, after the draft plan (agents/003-planner-resume-result.md), the docs research
(agents/001-runtime-research-result.md) and live observations (evidence/001-live-runtime-probes.md).
Questions and options are reproduced as presented; answers are the user's actual text.

## C1. Configured max_turns that differs from the installed maxTurns

Question: Claude Code has no way to send a turn limit on an Agent call or a resume. Only the installed
plugin definition's maxTurns applies, and project files can't override a `kordrun:` name. Live check:
at the planner's 30-turn cap, the call returned a partial result. A resume continued as a new run and
was not blocked by the earlier count. What should happen when a role's configured max_turns differs
from the installed maxTurns?

Options: "Warn, use installed (Recommended)"; "Block that role"; "Generate project agents".

Answer (user, free text): "Use the installed cap if it is verified to be equal to or lower than the
configured cap. Warn if it is lower and record the cap in effect. If it is higher or cannot be
verified, block that role. Treat the cap as per run, including each resumed run."

## C2. Configured full model ID or `inherit`

Question: The Agent call's model parameter accepts only the aliases sonnet, opus, haiku and fable. A
configured full model ID (e.g. claude-opus-5-5) or 'inherit' can't be sent, and can only come from an
agent definition. What should happen in that case?

Options: "Warn, use installed (Recommended)"; "Block that role"; "Map ID to alias".

Answer (user, free text): "Use the installed definition if it declares the exact configured model ID
or explicitly declares inherit when that is what the config requests. Otherwise block that role and
explain which aliases the caller can send."

## C3. Sendable profile changed for a worker that would be resumed

Question: Live and documented: a resume keeps the model and effort from the original Agent call, and
SendMessage can't change them. If a worker's sendable profile (model alias or effort) has changed since
its original dispatch, what should the workflow do when it would otherwise resume that worker?

Options: "Auto-replace (Recommended)"; "Reuse with old settings"; "Ask me each time".

Answer: "Auto-replace (Recommended)".

## C4. Send policy

Question: For configured tasks, should fresh dispatches always send the sendable configured values
(model alias and effort) as Agent parameters, even when they equal the installed definition?

Options: "Always send (Recommended)"; "Only when different".

Answer: "Always send (Recommended)".
