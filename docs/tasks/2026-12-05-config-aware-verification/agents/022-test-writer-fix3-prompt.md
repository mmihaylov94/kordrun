# D022: test writer (resume), repair round 2 (last allowed): r-2/r-3 tests and runtime reduction (K-7)

The round-1 full check passed (evidence/008-verification-round1.md: 915 pass, 0 fail, 16 skipped), but
its local wall time was 16m25s, over the hosted Windows job's `timeout-minutes: 15`. Slowest top-level
tests: AT-07/AC1-AC8 in tests/verification.test.mjs 460 s; AT-10 bootstrap table in
tests/ci-readiness.test.mjs 318 s; AT-10 configured 217 s; M10 older-format delivery 101 s; M9 URL forms
in tests/delivery-context.test.mjs 76 s. Decision K-7 is in decisions.md.

1. Runtime (K-7). Cut your new test files' runtime substantially. The target is for each of those
   tests to finish in well under 90 s alone on this machine. Run decision tables and repeated variants
   in-process through the exported functions: ci-readiness `normalize`/`evaluateReadiness`/
   `validateBundle`; verification `checkEvidence`/`computeSelection`/`validateDecisions`/`leakPointers`;
   delivery `deliveryContext`/`parseRemoteUrl`/`slugFromRemoteUrl`. Do it this way rather than spawning
   the CLI per row, and share one fixture repository per file where it is safe. Keep at least one
   end-to-end CLI case per command, per exit code (0/1/2/3) and for the installed artifact (AC14).
   Do not weaken any assertion, and keep every case ID visible in a test title. Do not touch
   tests you did not write, except to keep them passing.
2. r-2 test: reuse from evidence recorded on another platform fails with `evidence.reuse-mismatch`
   at `/reuse/platform`.
3. r-3 test: `file:///home/<user>/...` and `file:///tmp/...` text (using the test's actual home and temp
   values) is reported by the leak scan, and a relative `src/tmp/x` is still not reported.

Implementer A is changing verification.mjs, plugin-runtime.mjs and the test skill concurrently, for
r-1/r-2/r-3/r-5 (prompt agents/021-implementer-a-fix3-prompt.md). Do not edit those files. Before your
final scoped run, confirm A's change is present (grep `reuse/platform` in verification.mjs). If it
is not there yet, finish the runtime work first and check again.

Run only your own test files, once each at the end, and report each file's pass/fail/skip counts and
duration, before and after. Do not run `npm run check`; the coordinator is the single runner for the
stable snapshot. Budget: about 40 tool calls.
