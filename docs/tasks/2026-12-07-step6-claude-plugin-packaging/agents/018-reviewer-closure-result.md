<!-- Coordinator note: the code reviewer's final report for the closure check, as returned. -->

AC-24 is closed for the frozen scope (`scripts/plugin-package.mjs`, `plugin/README.md`, the tests, `package.json` and the CI step). N-1, N-2 and the m5 hint are fixed without regressions, and I found nothing new at any severity. The docs corrections match the code.

I couldn't run anything myself, so the check results are the ones you recorded for S3: Windows 1296 passed, 0 failed, 39 skipped; WSL Node 22 1279 passed, 0 failed, 37 skipped. That is five more passing tests per host than S2, matching the five new tests. The WSL skip count didn't change, so the new link tests ran with real Linux symlinks.

| Item | Result | Evidence |
| --- | --- | --- |
| N-1: link to a missing folder | Fixed | `ensureFolder` (`:120-132`) refuses a link before creating anything, and also refuses ENOENT from `mkdirSync`, so a broken link higher up the path is caught. Install refuses as `not-managed` with the recovery pointer; build as `artifact-invalid`. Tests `:1196-1237` cover the Claude directory, `skills` and the build output. Each checks the typed reason, that no `unexpected`/ENOENT and no absolute path appears, that the link is untouched and its missing target is not created. |
| N-2: `skills` on another device | Fixed | The device check (`:348-351`) runs only for a new install, before staging; an identical existing install still returns `unchanged`. Test `:1256-1286` checks there is no staging folder and nothing installed. It also confirms the seam receives the real paths, and that a repeat install over an identical copy writes nothing (mtimes compared). |
| `deviceOf` stays test-only | Confirmed | It defaults to `statSync().dev` (`:306`, `:312`). The CLI never passes it (`:395`), and `null` is refused as `usage` before anything is written (`:317`, test `:1275`). `beforeCopy` is unchanged. |
| m5 hint | Fixed | Denylisted names are checked first and get the "refused by design" message (`:151-152`). Other unlisted names keep the allowlist hint. Test `:1239-1254`. |

One harmless edge: in the simulated N-2 test, the empty `skills` folder created just before the refusal stays behind, while the message says "Nothing changed". With real devices this can't happen: a newly created `skills` is always on the same device as the Claude directory.

**Docs** (`docs/USER_WORKFLOWS.md` "Upgrade and recovery", lines 64-111):
- The table now matches the code: a link inside the install is `unowned-files`, `link-target` applies only at `skills/kordrun`, and a file or broken link in place of the Claude directory or `skills` is `not-managed`.
- The intro says a refused install changes no existing file and can leave only its own staging folder. That matches, since folders the installer creates were not existing files.
- The new paragraph saying links above the target are followed and a `skills` on another device is refused matches N-2.
- Step 4 now verifies the installed copy.
- Line 99 (the plugin ID stays `kordrun@skills-dir`, so an earlier enable or disable setting still applies) is a claim about Claude Code behaviour. It is plausible but has no fixture test; the live runs should confirm it.
- Items 4-6 are deferred to placeholder filling, as decided.

**Rest of the frozen scope:** the round-2 reports say only the script and the test file changed. Spot checks show the CI step name, `plugin:verify` and `private: true` still in place, and `plugin/README.md` still lists `plugin:verify`.

Still open but outside AC-24: hosted CI on the final head (including Windows duration against the 15-minute timeout), the Windows/WSL identity check, live acceptance, and running `verify` plus a repeat install on the installed copy after the live sessions.
