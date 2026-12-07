<!-- Coordinator note: the code reviewer's final report for the targeted re-review, as returned; harness "&lt;" escapes restored. -->

The code-review gate (AC-24) can close for the packaging code and tests. Every accepted finding is fixed and tested, and I found no new blocker or major. One condition: the two new minor issues in the script (N-1, N-2 below) should be fixed before the freeze, while it is still cheap, or recorded as open items.

I re-read `scripts/plugin-package.mjs`, the new and changed tests, `decisions.md` and the five docs files. I had no shell, so I ran nothing and could not hash-check the S2 fingerprint (`8facfe3e…`). The check results I relied on are your record in `evidence/004-checks-s2.md`: Windows 1291 passed, 0 failed, 39 skipped; WSL Node 22 1274 passed, 0 failed, 37 skipped. That record says the Linux-only `unexpected` test ran on WSL and the extra Windows skip is that test. The totals are 15 higher than S1 on both hosts, which fits the new tests.

## Earlier findings

| ID | Result | What I checked |
| --- | --- | --- |
| M-1 links above the target | Resolved | `ensureFolder` (`:119-129`) follows existing folders through links and refuses only a non-folder, as `not-managed` (S-05) with the recovery pointer and no absolute path. `skills/kordrun` is still checked with `lstat` (`:321-324`). Build follows links above the output folder (`:192`); the digest-named folder is still checked with `lstat`. Tests (`plugin-install.test.mjs:990-1096`) cover a linked Claude directory, a linked default `~/.claude`, a linked `skills`, a linked target and non-folder parents. They passed on Windows (junctions) and WSL (symlinks). Two side effects are listed below as N-1 and N-2. |
| m1 NUL | Resolved | One shared text check (`:76`). Build refuses NUL as `artifact-invalid` (`:112`), verify as `identity-mismatch`. Tests: `:369-377` and `:602`. |
| m2 BOM | Resolved | Compares with `0xfeff`; the file has no non-ASCII bytes left. |
| m3 versions in messages | Resolved | `versionTail`/`targetContext` (`:211-214`); link and non-folder refusals name the folder and point to recovery. Tests: `:809-811` and `:890-894`. |
| m4 hostile names | Resolved | `safeName` (`:54-55`); six hostile names tested plus a safe control (`:1098-1116`). |
| m5 denylist | Resolved | `:28`; build and verify tests. Nit: a denylisted name still gets the hint "extend the allowlist" (`:149`), which can't help. |
| m6 untested paths | Resolved (atomicity rejection is reasonable) | Staged re-verify is reached through `beforeCopy` (`:1135-1174`); the Linux `unexpected` test ran on WSL. |
| `beforeCopy` stays test-only | Confirmed | The command line never passes it (`:379`). Without it nothing changes; a non-function is refused as `usage` before anything is written (`:307`, test `:1176-1181`). |
| m7 | Resolved | `:366-367`. |
| m8 | Resolved | `tests/ci-inventory.test.mjs:20`. |
| m9a Windows rename retry | Resolved, untested (acceptable) | `:132-139`: win32 only, EPERM/EACCES/EBUSY, at most about 4.5 s. |
| m9b concurrent install | Rejection reasonable | Documented at `USER_WORKFLOWS.md:101-102`. |
| m10 trust | Resolved | `USER_WORKFLOWS.md:79-81`. |

## New issues (both minor, both fail safely)

**N-1. A link to a missing folder gives an untyped error.** If the Claude directory, `skills` or the build output folder is a link to a missing folder, `statSync` reports it missing and `mkdirSync({recursive:true})` runs. My reading of Node's recursive mkdir is that it fails with EEXIST, re-checks the path, gets ENOENT and throws that. `ensureFolder` passes ENOENT on (`:125`), so the user sees `unexpected: ENOENT mkdir` instead of the `not-managed` refusal that the message text "(or a link to a missing folder)" promises. Nothing is written and no path is shown, but no test covers this case.
- **Fix:** in the ENOENT branch, refuse when `lstatOrNull(path)?.isSymbolicLink()`, and also map ENOENT from `mkdirSync` to a refusal. Add tests for a link to a missing folder at the Claude directory and at `skills`.

**N-2. A linked `skills` on another volume fails at the final rename.** The staging folder is created in the Claude directory (`:338`) but renamed into `skills` (`:347`). If `skills` links to another file system, or a junction points to another drive, the rename fails as `unexpected: EXDEV rename`. The full staging copy (about 42 files) is left behind; the next run reports it. Before M-1 a linked `skills` was refused outright.
- **Fix:** before staging, compare `statSync(home).dev` with `statSync(skills).dev` and refuse with a typed message when they differ, leaving nothing behind. Mention the limit in USER_WORKFLOWS.

## Docs (outside the freeze scope; none claims a live result)

Live values are placeholders everywhere. Roadmap rows 7-12 and 14 are pending. README, AGENTS.md and CLAUDE.md only say live acceptance is tracked in the step 6 checklist, and AGENTS.md and CLAUDE.md were changed together. Corrections:

1. **`USER_WORKFLOWS.md:72`:** "links in place of files (`not-managed`, `link-target`)" is wrong. A link inside the install is `unowned-files`; `link-target` is only a link at `skills/kordrun`. The table also lacks the case where the Claude directory or `skills` is a file (`not-managed`).
2. **`:65-66`:** "leaves everything unchanged" is too broad. The staged re-verify refusal leaves a `.kordrun-install-*` folder; a pointer to the "Interrupted install" paragraph would cover it.
3. **`:89`:** step 4 should verify the installed copy (`plugin:verify -- <claude-dir>/skills/kordrun`), not the artifact again.
4. **`:26` (nit):** "equal sources give the same artifact on Windows and Linux" reads as proven; the AC-12 identity check is still pending.
5. **`:57`:** "live acceptance (terminal and VS Code)" must be reworded if AC-21 stays pending.
6. **Roadmap row 13 (nit):** the status "delivered (docs)" is not one of the declared status values.

## Still to watch
- **Hosted Windows duration:** the step 5 Windows job took 10 min 30 s against a 15-minute timeout. The new install tests take about 32 s locally on Windows before the repair-round tests, plus the build step.
- **After the live sessions:** run `verify` and a repeat install on the copy installed in the temporary home (already added to L14).

Files reviewed:
- c:\Users\mmiha\Programming\kordrun\scripts\plugin-package.mjs
- c:\Users\mmiha\Programming\kordrun\tests\plugin-install.test.mjs
- c:\Users\mmiha\Programming\kordrun\tests\ci-inventory.test.mjs
- c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md
- c:\Users\mmiha\Programming\kordrun\docs\WORKFLOW_PLATFORM_ROADMAP.md
- c:\Users\mmiha\Programming\kordrun\README.md
- c:\Users\mmiha\Programming\kordrun\AGENTS.md
- c:\Users\mmiha\Programming\kordrun\CLAUDE.md
