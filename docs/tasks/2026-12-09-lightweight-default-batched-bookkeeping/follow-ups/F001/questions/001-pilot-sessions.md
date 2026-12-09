# F001 question 001: who runs the pilot sessions

Asked with AskUserQuestion (header "Pilot runs", single select).

Question, verbatim: "For the live Dayflow pilot, who should run the fresh Claude sessions? I'd use three sessions in an isolated Dayflow pilot branch: the old route on the installed plugin, the default lightweight route on the PR candidate, and one recorded escalation. The plugin's own rules forbid me from starting a nested Claude process, so launching headless sessions myself would override that. Note: Dayflow's kordrun.config.json is schema 1, so `verify run` needs a version 2 config committed on the pilot branch only, plus a pilot-only adb command. I'd boot the Dayflow_API_32 emulator for the adb checks."

Options offered:
1. "I launch headless runs": I start `claude -p --plugin-dir <candidate>` sessions in the Dayflow pilot worktree myself and capture tokens, time and CI wait from their JSON output. This overrides the plugin's no-nested-session rule for the pilot only, and the three sessions consume real tokens.
2. "You run them, I prepare": I prepare the pilot branch, the v2 config, the candidate plugin build, the emulator and exact prompts. You paste them into three fresh Claude sessions, then I collect and record the evidence.
3. "Defer the pilot": I finish the fixes, CI sharding and PR #16 close-out, and record the pilot as not run, with its prerequisites ready.

Actual answer: "I launch headless runs".

Decision: the coordinator launches the pilot sessions as separate headless Claude processes in an isolated Dayflow
worktree, for the pilot only. The persistent plugin install is not changed.
