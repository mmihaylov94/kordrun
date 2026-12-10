# Decision 006: re-review dispositions (agents/025)

No blockers or majors; all round-1 repairs are confirmed. All four new findings are accepted and fixed before S2:
- R1 (the insecure-URL test cannot detect a regression): W-tests asserts `insecure-service-url` in the output and
  tightens the time limit below the 5 s explicit connect timeout.
- R2 (the harness PGBIN fallback is read after the PG* scrub): W-tests reads PGBIN before the scrub. The documented
  behavior then becomes true; the docs are not changed.
- R3 (AUDIT_BACKEND says every table is append-only, and the task_json sentence is wrong): W-docs rewords both against
  service/lib/ingest.mjs.
- R4 (nit, "only two" root modules): W-docs adds "and their imports".
Also for W-docs: change roadmap checklist row 13 ("pending: independent documentation review") to record the re-review.
Criterion 14 (TLS on Windows) depends on openssl on the hosted Windows runner; hosted CI at S2 decides it.
