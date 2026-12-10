# Decision 007: one retry for a closed keep-alive socket in the real-PostgreSQL test helpers

The Linux full check at S2 failed one test with `fetch failed` (evidence/007). The probable cause is a keep-alive race
created by the tests themselves: spawnSync blocks the event loop past the service's keep-alive timeout. It was not
reproduced. The coordinator adds a narrow retry (one attempt, only for UND_ERR_SOCKET or ECONNRESET) in the test harness
instead of changing the service. A failed retry, or any other error, still fails the test. The service's 5 s
keep-alive default stays: the sync client opens a new connection per request.
Risk accepted: if the real cause is something else, the retry does not hide it, because other errors are rethrown, and
hosted CI may show the failure again. The final review covers this edit.
