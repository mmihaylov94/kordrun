# Q/A 001: live run environment (asked by the coordinator, 2026-12-08, while D002 drafted)

## Questions and offered options (verbatim)

1. "Linux live run for step 8: Claude Code is not installed in WSL2 Ubuntu on this machine (Windows has 2.1.337). How
   should I run the Linux permission checks?"
   - WSL2, you sign in (Recommended): "I install Claude Code into a throwaway npm prefix inside WSL2 (registry
     download), point CLAUDE_CONFIG_DIR at a temporary folder, and you sign in once there with a command I give you.
     Removed afterwards."
   - WSL2, setup token: "Same isolated install, but you run `claude setup-token` and put the token in an env var in WSL
     yourself; I never print or record it."
   - Other Linux machine: "I give you a self-contained script and the tarball; you run it on a real Linux box (e.g.
     Mint) and paste back the output file."
2. "Windows live run isolation: how should Claude be isolated so your real settings are never touched?"
   - Temp config dir + sign-in (Recommended): "CLAUDE_CONFIG_DIR points at a temporary folder; you sign in once. Lets me
     apply the profile to real user-scope settings there and also closes follow-up F-03 (custom settings location)."
   - Default home, project scope only: "Use your signed-in default home but load only project/local settings
     (--setting-sources project,local); the profile is applied to a disposable repo's .claude/settings.local.json. User
     scope stays fixture-tested only; transcripts land under your ~/.claude/projects."

## Actual answers (verbatim, free text)

1. "I have just installed claude in the WSL2 on this machine and have logged in."
2. "Why do we need to isolate it?"

## Coordinator reading

Answer 1 chooses none of the options: Claude Code is now installed in WSL2 by the owner and signed in at its default
home. Answer 2 is a question, not a choice; it is answered in Q/A 002 together with the planner's design questions.
No consent is inferred for touching real settings.
