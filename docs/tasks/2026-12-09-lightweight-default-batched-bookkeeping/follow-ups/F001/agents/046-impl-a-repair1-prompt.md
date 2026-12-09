F001 repair round 1 (review D044: follow-ups/F001/agents/044-reviewer-f001-result.md). Be quick: the user asked for
speed. 1. m3: fix docs/CI.md:15-16 (no `release:check` script; name the plugin artifact build/verify and the
`release:pack` tarball check). 2. m4: add `overwrite: true` to the shard result upload step so "Re-run all jobs" can
upload again; keep everything else. Then parse the workflow YAML and run `npm run test:shards` once. Do not commit.
