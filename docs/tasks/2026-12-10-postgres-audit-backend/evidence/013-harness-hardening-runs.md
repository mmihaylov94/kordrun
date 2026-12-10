# Runs after the decision 010 harness edits (S6)

Change from S5: tests/pg-harness.mjs only (server.log tail on a failed cluster start; runtimeAsync bound; initdb timeout).
From S4 to S6, tests/pg-harness.mjs is the only changed file. Snapshot S6: 9b7f3ada9c9dd3f4972b1eca06d0323a57064d9003ab16b4996ce77e14b4b9df (evidence/014).
Windows (installed PostgreSQL 18 binaries, throwaway cluster, require mode): audit-schema 14/14 in 20 s, audit-service 21/21
in 30 s, audit-e2e-feature 11/11 in 77 s, audit-e2e-bug 8/8 in 49 s.
Linux (WSL, evidence/007 environment): audit-schema 14/14, audit-service 21/21, audit-e2e-feature 11/11, audit-e2e-bug 8/8.
No other file imports the harness, so the S3 Windows and S2 Linux full checks still hold for every other file.
