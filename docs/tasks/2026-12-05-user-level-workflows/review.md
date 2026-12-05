# Review and dispositions

Direct Codex self-review; not an independent agent verdict.

Resolved during implementation:
- The launcher must use the consuming repository, its origin default, and packaged entrypoints;
  report generation must never write under the plugin installation.
- Validate task directories again after a branch switch; a different base can introduce links.
- Reject active configuration on the current checkout and selected base until a real loader exists.
- Refuse/suppress overlapping legacy project hooks to prevent duplicate capture during migration.
- Preserve configured role profiles separately from requested and observed runtime evidence.
- Keep early/unbound events unavailable rather than attributing usage by time.
- Normalize package source text for stable LF/CRLF identity; reject modified/foreign installed files.
- Installer activates only an explicit personal snapshot and changes no existing settings.

Residual acceptance: first live feature/bug invocation, VS Code interaction and Linux-hosted tests.
Full configuration loading, consumer migration, collector packaging and upgrade/rollback remain planned.
