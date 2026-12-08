<!-- Coordinator note: Final report from W-reviewer for D041, as returned. -->

**1. The S4 gate closes.** Evidence 017 and 018 support every gate condition:
- `npm run check` exited 0 on WSL (1470 passed, 0 failed) and on Windows (1484 passed, 0 failed).
- Acceptance passed: Windows service 31 of 31 plus isolation (evidence 014), and portable 21 of 21 (evidence 015). Both record `runtime: installed plugin` (017:53-54), which meets the H1 disposition.
- The M2a manual check refused T4's `init --no-collector` with `incompatible-audit-layout` and exit 1, created no home, and let the base CLI install (017:58-61, evidence 016).
- The live identity, PATH and read-only real-account checks passed with an unchanged isolation snapshot (018).

**I agree with every disposition in decision 011.** M1 and M2b are reported as known limits, which is the right call for a safe exit 1 with nothing changed.

Two delivery risks remain outside the gate:
- **MA5:** the local Windows check took 1397 s, and the hosted Windows job times out at 15 minutes.
- **Node 22 on Windows:** both local Windows runs used Node v26.13.1, so Node 22 on Windows is checked only by hosted CI.

**2. Docs review (D040).** No blocker or major finding. Most statuses match their evidence:
- Rows 3, 13, 14 and 15 match evidence 013, 014, 015 and 018. Row 15 labels the temporary schema 1 plugin refusal as isolated, not the real account.
- M3, M1 (as written), N1 and N2 match the code:
  - **M3:** `refuseMarker` runs in the `init`, `update`/`rollback`, `recover` and `check` preflights, and in `recoveryPreflight` only when a pending record exists.
  - **M1:** with a pending record, `recoveryPreflight` resolves the store and can refuse `recover` and `remove`.
  - **N1 and N2:** the resolution order and the `--data-dir` rule match decision 010.
- No hosted CI result is claimed. "Hosted CI is reported in the pull request" (roadmap:4, README:17) only says where results go, and row 17 stays pending.

Findings:
- **Minor 1: row 5 cites the wrong check as live F-05 evidence** (WORKFLOW_PLATFORM_ROADMAP.md:143). It says "an edited installed file is refused by `verify` (014)". That check (step7-tarball.mjs:444-451) edits `tools/workflow/fingerprint.mjs` in the installed package. That file is not a collector app file (collector.mjs:33), and `verify` refuses it through the release manifest's file hashes, not the F-05 identity. It is evidence for package integrity (AC-03, row 2). Drop the clause from row 5. The LF/CRLF evidence still supports `delivered (live-checked)` for identity stability, and the start-time refusal is already marked fixture-tested.
- **Minor 2: an AGENT_AUDIT sentence is now stale** (AGENT_AUDIT.md:178). "An update ... on a running service has not been run live" contradicts row 14 and evidence 014, where an isolated running service was updated, restored and rolled back live. It should say only that an update on a real account has not been run live.
- **Nit: the remedy for a pending-record store problem is incomplete** (USER_WORKFLOWS.md:265-267, AGENT_AUDIT.md:166-167). "Correct the environment variables or the machine-local file" fixes a resolution error. For an incompatible layout, the user also needs a CLI release that supports the store's layout.

**Row 16:** it can read `delivered (docs-reviewed)` once Minor 1 and Minor 2 are fixed. Both are single-sentence edits to documentation only and need no further review round. The nit is optional.
