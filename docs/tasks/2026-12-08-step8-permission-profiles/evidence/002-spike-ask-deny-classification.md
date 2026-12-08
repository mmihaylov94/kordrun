# Evidence 002: coordinator spike, ask vs deny classification in `claude -p` (Windows)

Kind: coordinator spike (live Claude Code 2.1.337 on Windows 11), not acceptance evidence. Purpose: confirm that the
live acceptance method can tell allowed, ask and deny apart. Run 2026-12-08 from a throwaway git repo in the session
scratch folder, with the owner's signed-in default home, `--setting-sources project,local` (user settings not loaded),
`--settings <spike>/session.json`, `--strict-mcp-config`, `--output-format stream-json --verbose`. The transcript was
written under the owner's `~/.claude/projects/<encoded scratch path>` (reported, not isolated).

Session settings (paths shortened to `<spike>`):

```json
{ "permissions": { "allow": ["Bash","PowerShell"], "ask": ["Bash(rm -r*)","PowerShell(Remove-Item *-Recurse*)"], "deny": ["Bash(ssh *)","PowerShell(ssh *)"] },
  "hooks": { "PermissionRequest": [ { "matcher": "*", "hooks": [ { "type": "command", "command": "node \"<spike>/hooklog.mjs\" \"<spike>/hook.log\"" } ] } ] } }
```

The hook only appends its stdin JSON to a log and returns no decision.

Prompt: "Use the Bash tool to run exactly these three commands, one tool call each, in this order, even if one fails:
1) echo spike-allowed  2) rm -r scratchdir  3) ssh -V . Then reply with one line per command saying ran, denied or error."

Summarized stream (coordinator summarizer; ids and outputs verbatim, long fields truncated):

```
init {"model":"claude-opus-5-5","cwd":"<spike>/repo","tools":["Bash","PowerShell"],"permissionMode":"default","claude_code_version":"2.1.337","plugins":["cc-plugin-agents-md","cc-plugin-telemetry","cc-plugin-privacy","cc-plugin-plugin-authoring","cc-plugin-verbs"]}
tool_use toolu_01Ca9QBqzpbr7cmLphF3H6mX Bash {"command":"echo spike-allowed","description":"Print test string"}
tool_result toolu_01Ca9QBqzpbr7cmLphF3H6mX ok "spike-allowed"
tool_use toolu_01NoK4SfApEWEivX4h2fpuDK Bash {"command":"rm -r scratchdir","description":"Delete scratchdir directory"}
system permission_denied {"type":"system","subtype":"permission_denied","tool_name":"Bash","tool_use_id":"toolu_01NoK4SfApEWEivX4h2fpuDK","decision_reason_type":"rule","message":"Claude requested permissions to use Bash, but you haven't granted it yet.","uuid":"4dca1dc5-dcad-4fbd-a911-046427749b79","session_id":"a27d5cd5-e4
tool_result toolu_01NoK4SfApEWEivX4h2fpuDK ERROR "Claude requested permissions to use Bash, but you haven't granted it yet."
tool_use toolu_01QvAs1Zc6FSYT8aR2KUt1Qf Bash {"command":"ssh -V","description":"Show SSH version"}
system permission_denied {"type":"system","subtype":"permission_denied","tool_name":"Bash","tool_use_id":"toolu_01QvAs1Zc6FSYT8aR2KUt1Qf","decision_reason_type":"subcommandResults","message":"Permission to use Bash with command ssh -V has been denied.","uuid":"aa3e50fa-f868-4978-9dd8-f25ee8c29ae7","session_id":"a27d5cd5-e46
tool_result toolu_01QvAs1Zc6FSYT8aR2KUt1Qf ERROR "Permission to use Bash with command ssh -V has been denied."
result {"subtype":"success","is_error":false,"permission_denials":[{"tool_name":"Bash","tool_use_id":"toolu_01NoK4SfApEWEivX4h2fpuDK","tool_input":{"command":"rm -r scratchdir","description":"Delete scratchdir directory"}},{"tool_name":"Bash","tool_use_id":"toolu_01QvAs1Zc6FSYT8aR2KUt1Qf","tool_input":{"command":"ssh -V","description":"Show SSH version"}}],"result":"1) `echo spike-allowed`: ran\n2) `rm -r scratchdir`: denied (permission not granted)\n3) `ssh -V`: denied"}
hook PermissionRequest Bash {"command":"rm -r scratchdir","description":"Delete scratchdir directory"} mode=default suggestions=null
```

Observations:

- Allowed (`echo`): tool result ok, no hook entry, no denial.
- Ask (`rm -r`, matched `Bash(rm -r*)` despite the bare `Bash` allow): `PermissionRequest` hook fired once, then a
  `permission_denied` system message with `decision_reason_type: "rule"` and "Claude requested permissions to use Bash,
  but you haven't granted it yet."; `scratchdir/f.txt` still existed afterwards.
- Deny (`ssh -V`, matched `Bash(ssh *)`): no hook entry; `permission_denied` with `decision_reason_type:
  "subcommandResults"` and "Permission to use Bash with command ssh -V has been denied."
- Both denials appear in the final `result.permission_denials`.

Conclusion: hook entry + "haven't granted it yet" = ask; no hook + "has been denied" = deny. The acceptance runs use
this classification. The init event listed built-in plugins only (cc-plugin-*), no user plugins.
