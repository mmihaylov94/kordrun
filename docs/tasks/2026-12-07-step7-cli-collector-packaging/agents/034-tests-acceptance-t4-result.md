<!-- Coordinator note: Final report from W-tests for D034, as returned. -->

The `check-t4` check now runs after the audit store exists, in both modes. `node --check` passes. I did not run the script.

- **Windows-service mode:** the check runs right after `project-register`.
- **Portable mode:** it runs right after `project`.
- **What it does:**
  - It first throws if `<dirs.data>/layout.json` is missing.
  - It then runs `check <T4 tarball> --home <dirs.home> --data-dir <dirs.data>`, adding `--no-collector` in portable mode only.
  - It expects the `incompatible-audit-layout` refusal.
  - It finally confirms `kordrun version` is still the base release.

The check keeps the id `check-t4` and AC-05, and the old early copy is removed. I reworded its description to say it runs once the audit store exists. No commits.

The change is in `c:\Users\mmiha\Programming\kordrun\scripts\acceptance\step7-tarball.mjs`.
