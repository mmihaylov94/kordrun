# Re-review dispositions — repair round 2 (D014)

Re-review: [agents/014-reviewer-rereview-result.md](../agents/014-reviewer-rereview-result.md). All 16 round-1
findings closed; the reviewer states the gate can close. New minor/nit findings are cheap and touch tests
whose assertions are currently vacuous, so they are fixed in repair round 2 (the last allowed round) rather
than deferred. Gate closure is confirmed by a short targeted check of the round-2 delta.

| Finding | Disposition | Owner |
|---|---|---|
| N-1 vacuous F-1 launch-argument assertion (+ optional F-2 remote warning presence) | Accept both | Test writer (D016) |
| N-2 no committed F-9 regression | Accept | Test writer (D016), Windows-only test |
| N-3 PATH key choice differs from Node on duplicates | Accept | Implementer (D015): choose the key Node uses (lexicographically first case-insensitive match) or normalise duplicates in childEnv |
| N-4 "never from the repository root" too strong | Accept | Implementer comment (D015); docs line in docs/CONFIG_LOADER.md applied by the coordinator as the reviewer's exact wording (step 8 consolidated prose change) |
