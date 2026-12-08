# D028: W-docs (resume), repair round 2

Read decisions/007-review-dispositions-round2.md. Apply your rows D1-D6 and n4 to the uncommitted docs in the main
checkout.

## Changes

1. **D1 / B1.** The new overlap rule:
   - An install directory inside the Kordrun home is allowed, and that is the default layout.
   - It is refused when it equals or contains the home or the home's `installation.json`, `kordrun.lock` or
     `releases/`.
   - The data directory and the Claude directory must not overlap the install directory in either direction.

   Fix this in USER_WORKFLOWS (around lines 194-195) and AGENT_AUDIT (around 150-152).
2. **D2.** Add `check` without `--no-collector` to the Linux exit-7 list.
3. **D3.** Add `--ignore-scripts` to every documented `npm install -g` of the tarball.
4. **D4.** In README lines 28 and 32, replace the stale `kordrun-0.1.0-dev.0.tgz` with a placeholder that cannot go stale,
   or with the real naming rule.
5. **D5.** In the AGENT_AUDIT exit wording, cover exit 5 (restored), exit 6 (restore failed, `kordrun recover`) and init's
   exit 4.
6. **D6.** Write "Restores wait up to 30 seconds."
7. **n4.** Explain that `check` binds the plugin sources through `release_hash`, and that `init` and `update` rebuild the
   plugin from them and refuse a mismatch before any managed change.

Edit only the docs you own (D023 list). Do not commit. Keep live rows pending.

Return: files changed and a one-line summary per item.
