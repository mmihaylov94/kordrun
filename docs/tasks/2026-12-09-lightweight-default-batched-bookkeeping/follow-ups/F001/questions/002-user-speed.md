# F001 user message 002 (unprompted, 2026-12-09 about 15:13 UTC)

Verbatim: "What is taking so long?!?!? This shouldn't be an 8 hour job..."

Coordinator decisions taken in response (recorded before acting):
1. D043 cut to the Windows `npm run check` plus one default-concurrency run of the port suites; the remaining repeats
   and the WSL Linux run are skipped (message in agents/043-check-runner-s1-scope-cut.md).
2. Review repairs use focused tests only; the hosted Linux and Windows checks on the pushed head are the final
   verification route.
3. The three pilot sessions run in parallel instead of sequentially; their elapsed times are measured under shared
   load and are reported as such.
