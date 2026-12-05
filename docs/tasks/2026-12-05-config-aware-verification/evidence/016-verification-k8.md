# Stable verification after the hosted-CI fix (K-8)

- Snapshot: [013-content.json](013-content.json), fingerprint
  `e24cddfd74e5754342fa2d960a7366727b0fe7733cf265dc86ea0fbfadbbac8e`. The delta from 009 is
  `tools/workflow/verification.mjs` and `tests/verification.test.mjs`; code changed, so the full check
  was rerun. `fingerprint --compare` after the runs: unchanged.
- Windows 11 local, Git Bash, `npm run check`: exit 0. tests 933, pass 917, fail 0, skipped 16;
  9m18s. Log: [014-full-check.log](014-full-check.log). Skips as before: pwsh probes "not run", two
  symlink cases, executable mode.
- Linux (WSL Ubuntu, Node 22.23.5): a fresh clone of the pushed branch (`e7826cc`) with the two
  changed files copied in, LF-normalised, then `npm run check`: exit 0. tests 919, pass 903, fail 0,
  skipped 16; 119 s. Summary: [015-wsl-linux-check.log](015-wsl-linux-check.log). The full log was
  not kept; it stayed in a temporary WSL directory that was removed. The skips were not itemised.
  pwsh is not installed in this WSL distribution, so the pwsh probes did not run there. Hosted Linux
  had already run them on `e7826cc` (evidence/012).
  - Two earlier WSL attempts did not start: WSL's `/tmp` had been cleared, and Git Bash rewrote an
    inline argument. Neither ran any test or changed the checkout. Their outputs were discarded.
- Independent targeted review D026 accepted the fix, with no blocker or major.
- Hosted checks on the new head are still required.
