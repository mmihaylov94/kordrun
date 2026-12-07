# C4 plugin-load and isolation probe (before the live sessions)

Run by the coordinator on 2026-12-06 per D-04. `<T>` is a fresh run root under the session scratch directory.

Setup (`<T>`): a `--no-local` clone of the Dayflow PR worktree at `87b0818` on `feat/2026-12-06-kordrun-config`,
origin set (fetch and push) to the public URL, `core.hooksPath` to `<T>/hooks` whose `pre-push` exits 1; the
candidate artifact `75aaf486201e…` copied to `<T>/candidate/kordrun`; `<T>/session-settings.json` with `env`
(`CLAUDE_CODE_ENABLE_TELEMETRY=0`, the 13 `OTEL_*` key names of the user settings set to `""`, both audit homes
to `<T>/audit`, both guards `1`) and `enabledPlugins: {"kordrun@skills-dir": false}`. Process env: `OTEL_*`
removed, the same four Kordrun/Dayflow variables, `KORDRUN_MACHINE_FILE` unset.

Command: `claude -p <probe> --settings <T>/session-settings.json --plugin-dir <T>/candidate/kordrun
--output-format stream-json --verbose --debug-file <T>/probe.debug.log --model haiku --max-budget-usd 0.25
--allowedTools "Bash(node -e:*)" --disallowedTools Agent Task "Bash(git push:*)" "Bash(gh:*)" WebFetch WebSearch`.
Claude Code 2.1.337. Session `b0e85e43-95cf-4406-8c78-e48b9a12b404`, exit 0, cost USD 0.0055.

Observed:
- `init.plugins` lists exactly one `kordrun`: source `kordrun@inline`, path `<T>/candidate/kordrun`, version
  `0.2.0-dev.0.75aaf486201e`. Skills `kordrun:task`, `kordrun:bug`, `kordrun:follow-up` present.
- Debug log: "Plugin loading errors: Not loaded — the name "kordrun" is already taken by a session-only plugin
  (--plugin-dir / --plugin-url), which takes precedence" for the installed `~/.claude/skills/kordrun`;
  "Found 10 plugins (9 enabled, 1 disabled)".
- Exactly one SessionStart hook ran: `SessionStart:startup [node <T>/candidate/kordrun/tools/workflow/plugin-runtime.mjs
  hook] (plugin kordrun@inline) finished with status 0`.
- Tool-side environment: `{"telemetry":"0","otel_nonempty":0,"audit_same":true,"guards":["1","1"]}`.
- Debug log: "[3P telemetry] Exporters that may carry the Authorization of the start: 0"; no OTLP endpoint or
  exporter lines.
- The temporary audit home and the clone held no audit files afterwards (unbound session; nothing is captured
  before `bind`).

Conclusion: isolation is shown (D-03 B1), so the C4 sessions may run. They will use the final candidate.
