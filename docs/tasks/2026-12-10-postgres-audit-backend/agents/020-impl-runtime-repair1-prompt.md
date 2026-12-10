# Runtime implementer, repair round 1 (D020, W-impl-runtime)

Review: agents/019-reviewer-result.md; dispositions: decisions/004-review-dispositions.md. Fix in your ownership:
- M1: replace the loose LOOPBACK check in audit-sync.mjs with a strict exported helper `isLoopbackHost(host)` (true only
  for an IPv4 literal in 127.0.0.0/8 per net.isIP === 4, `localhost`, `::1`/`[::1]`); http:// to anything else refused.
- Minor 1: hook path in plugin-runtime.mjs for unbound events in checkouts that did not opt in must stay silent and cheap
  as on main: check the raw opt-in (committed config bytes / existing raw check) before resolving central settings;
  resolution errors only matter for opted-in checkouts.
- Minor 2: `syncSectionWanted` shows the section only when the central file exists or a store layout.json exists; on a
  resolution error without either, no section.
- Minor 3: before appending to acks.jsonl, if the file is non-empty and does not end with a newline, prefix "\n".
- Minor 4: files failing pathOK are reported as blocked with a reason in sync status and make `sync verify` exit 1.
- Minor 5: atomicWrite/writeDurable in audit-sync.mjs fsync the parent directory after create/rename (skip on Windows),
  like task-files.mjs.
- Minor 6: cap a batch's serialized body at about 24 MiB (track base64 document size plus request JSON size).
- Minor 8: in plugin/skills/commit/SKILL.md steps that tell the coordinator to stage task records or make an audit
  closure commit, add an inline qualifier for central storage pointing to the central-audit block; check the other
  skills/docs you edited for the same pattern.
Verify: `node --test tests/audit-sync.test.mjs`, `tests/audit-optout.test.mjs`, `tests/audit-invariants.test.mjs`,
`tools/workflow/agent-audit.test.mjs`, `tests/legacy-capture.test.mjs` on Windows, one at a time. The test writer edits
tests concurrently (it will add vectors for isLoopbackHost and a one-round torn-ack assertion); do not edit tests.
Report exact counts and the exported helper names.
