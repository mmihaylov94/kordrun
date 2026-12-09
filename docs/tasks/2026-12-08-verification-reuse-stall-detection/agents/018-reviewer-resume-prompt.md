# D018 — resume W-reviewer (D015 partial at the 40-turn limit, no report yet)

Continue the same review (agents/015-reviewer-prompt.md), read-only, same snapshot S1. You produced no report in the
first run. In this run spend at most about 15 targeted reads/greps on what you have not yet covered, then write the
report: prioritized findings (blocker / major / minor / nit) with file:line evidence, a failure scenario and a
suggested correction each, plus what you verified as correct and what you could not check. Return before the cap
even if coverage is incomplete. The check runner's actual `npm run check` result will be sent to you separately for
the gate decision.
