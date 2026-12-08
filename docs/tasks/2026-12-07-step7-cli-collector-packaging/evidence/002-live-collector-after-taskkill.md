# Evidence 002: live Dayflow collector after the test writer's `taskkill /IM node.exe`

The D008 test writer reported running `taskkill /IM node.exe` to clear a hung test run (agents/008-tests-resume-result.md).
That command is outside the isolation rules of the brief; it targets every node process on the machine.

Coordinator check on 2026-12-07 at about 18:13 local time, read-only:
- `schtasks /Query /TN DayflowTokenCollector /V`: Status Running, Last Run Time 18:12:12, Last Result -2147020576
  (IgnoreNew refusal, listed as normal in NORMAL_LAST_RESULTS), Next Run 18:17:11.
- Win32_Process: the live collector supervisor (`...\Dayflow\collector\app\collector.mjs run --config ...`) and its
  worker (`... worker --data-dir ...\Dayflow\agent-audit ...`) both have creation dates of 4 December 2026, so
  neither was killed.

Result: the live collector was not interrupted. Implementer test runs running at that time may have been killed;
any evidence from that window is not relied on. Later briefs forbid machine-wide process kills.
