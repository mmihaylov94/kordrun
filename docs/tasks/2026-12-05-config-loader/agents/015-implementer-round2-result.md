# D015 implementer (repair round 2) result (verbatim report)

---

## D015 implementer repair round 2: N-3 and N-4

Both nits are fixed in `C:/Users/mmiha/Programming/kordrun/tools/workflow/config-loader.mjs`, the only file I changed. `node --check` passes and the scratch smokes behave as intended; as instructed, I did not run the test suites.

**N-3 (git lookup and child env now use the same PATH)**
- **New helper `windowsEnvKeys(env)` (`:144-153`).** Windows treats environment names case-insensitively. The helper sorts the keys and keeps the lexicographically first key in each case-insensitive group, which is how Node's Windows spawn chooses.
- **`gitExecutable` (`:160`)** now reads `PATH` and `PATHEXT` through that helper. Before, it took the first match in `Object.keys` order.
- **`createGitAdapter` (`:180-188`)** builds the child env from the same chosen keys on Windows hosts (`:183`), so duplicate case variants such as `Path` / `PATH` collapse to one. Lookup and child therefore see the same single PATH. Non-Windows hosts are unchanged.
- **One small addition beyond the ask:** any case variant of `GIT_OPTIONAL_LOCKS` or `GIT_TERMINAL_PROMPT` in the caller's env is dropped before the forced `'0'` values are set. Otherwise a lowercase variant could sit next to the forced uppercase key.
- No interface, code or wording change. The AC-1 constraints still hold: `process.env` appears only at `:393` (`createGitAdapter({ env: process.env })`), `spawnSync` only inside `createGitAdapter` (`:193`), and there is no `process.platform`, `process.cwd` or `homedir`.

**N-4 (comment wording)**
- The `gitExecutable` comment (`:155-159`) now says git is "never taken from the child's cwd or relative PATH entries". The "never from the repository root" claim is gone.
- `docs/CONFIG_LOADER.md:61` carries the same over-strong wording, and that file is not mine to edit.

**Checks run**
- `node --check tools/workflow/config-loader.mjs`: OK.
- New `smoke5.mjs` (real git, Windows host, env with both `Path` and `PATH`):

  | Env | Result |
  |---|---|
  | `PATH` = git dir, `Path` = bogus | ok (PATH sorts first and is used) |
  | `PATH` = bogus, `Path` = git dir | `ERR_KORDRUN_GIT_UNAVAILABLE` (lookup follows PATH, as the child would) |
  | only `Path` | ok |
  | lowercase `git_optional_locks` present | ok |

- Re-ran earlier smokes:
  - `smoke1`: both examples load on windows and linux, with no root leak.
  - `smoke4` F-3, F-8 and F-9 cases: unchanged.

Scratch scripts are in `C:/Users/mmiha/AppData/Local/Temp/claude/s/675494600276/scratchpad`.
