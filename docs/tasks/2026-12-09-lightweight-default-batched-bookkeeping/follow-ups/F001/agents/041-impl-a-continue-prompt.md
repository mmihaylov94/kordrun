Continue your F001 assignment (D039: F2 port race and F7 CI sharding) from where you stopped at the turn limit; your
last note was the collector reporting `port_conflict: true` on port 21890 in the 20000-29999 range. Keep the same
ownership and acceptance. Budget your turns: finish F2 first (diagnose that conflict, which may be a port bound by a
test without a claim, a product port, or a Windows excluded/reserved range: check `netsh interface ipv4 show
excludedportrange protocol=tcp`), then F7. When you return, report: the files changed, the port allocation design,
the parallel-run results (3 runs, --test-concurrency=8), the shard assignment with expected sums, the workflow
validation done locally, and anything left undone.
