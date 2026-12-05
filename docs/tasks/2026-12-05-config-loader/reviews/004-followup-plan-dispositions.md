# Follow-up plan critique dispositions (revision 4)

Critique: D019 (partial, turn limit, no report) and D020 (same runtime resumed) —
[agents/020-critic-followup-resume-result.md](../agents/020-critic-followup-resume-result.md). Plan:
[agents/018-planner-followup-result.md](../agents/018-planner-followup-result.md). Coordinator dispositions; no user
decision was needed (no material question was raised).

| ID | Sev. | Disposition | Reason / settled correction |
|---|---|---|---|
| F-1 | major | **Accept** | In the readdir `catch` only record the error and `break`. Classify after the post-loop `realpathSync.native` + `inside()` succeed: stat not a directory → `ancestor-not-directory`; stat ENOENT → `missing`; other → `unresolvable(original readdir error)`. Lock: `escape-dir/secret.md/tasks` and `escape-dir/secret.md/s` stay `path.outside-repository`; F-5 dangling tests named as locks. |
| F-2 | major | **Accept option (a)** | `walkPath` reports `linked: true` when the real path of the deepest existing entry differs exactly from `join(rootReal, ...existing segments)`. The resolved containment comparison applies only when the root walk or the scratch walk is `linked`; otherwise the lexical rule alone decides, so link-free results stay identical on Windows and Linux and the contract (§ case handling) is unchanged. Lock test: case-variant missing paths without links remain accepted on both hosts. |
| F-3 | minor | **Accept** | Stat on any readdir failure at depth > 0 once containment is confirmed; not a directory → `ancestor-not-directory` regardless of errno. |
| F-4 | minor | **Accept** | Every echoed value goes through `echo()` (`at`, scratch/root values, `base_ref`). Add redaction regressions for the three new message sites. |
| F-5 | minor | **Accept** | Verified locally by the coordinator: `git check-ref-format refs/heads/<x>` exits 0 for `HEAD`, `v1.2.3`, a 40-hex SHA and `refs/remotes/origin/feat/x`, and 1 for `origin/invalid.lock`. Add these to FU-AC-10; the real-git agreement row becomes required. |
| F-6 | minor | **Accept as documented limitation** | Windows 8.3 short names are a pre-existing gap of the listing-based walk (also for `path.outside-repository`); adding an lstat probe would change walk semantics for every path field, beyond the three findings. Listed in CONFIG_LOADER.md known limits and the PR. |
| F-7 | minor | **Accept** | Link targets exist before linking (FU-AC-1/2); FU-AC-9 uses `origin/unverifiable-base` and asserts exactly one `git.unverifiable` at `/base_ref`; FU-AC-8 existing-local asserts `config === null`. |
| F-8 | minor | **Accept** | Walk kind named `ancestor-not-directory`. |

Plan revision 4 is final with these corrections (no planner resume: the corrections are precise and do not
change ownership or the interface between test writer and implementer beyond the names fixed here).
