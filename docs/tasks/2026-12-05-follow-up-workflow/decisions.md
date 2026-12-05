# Decisions

- User: dedicated follow-up command, actual agent reuse, full audit, separate from PR #3, one-paste entry.
- Implementation: share task/bug gates; retain the same task and branch while its PR is open.
  Merged tasks need a new linked task/branch. Missing context is reconstructed explicitly.
- Implementation: use additive recorder transitions, not a second worker ledger. Known runtime IDs
  must survive resumes; unavailable IDs cannot claim reuse. Record replacements and actual profiles.
- Implementation: task metrics remain cumulative. Follow-up exports are observed timestamp windows
  from explicitly bound sessions, labeled provisional. Missing/delayed/cross-boundary telemetry limits
  exact round attribution; no synthetic zeroes, timings or savings claims.
- Implementation: keep original evidence files and task identity intact. Report exports are mutable;
  use versioned copies when evidence must be hashed. Preserve prior source-event completeness checks.
- Implementation: do not modify PR #3 or fold in its configuration loader. This branch may need a
  normal merge/rebase once that PR lands; it currently retains bootstrap configuration boundaries.
