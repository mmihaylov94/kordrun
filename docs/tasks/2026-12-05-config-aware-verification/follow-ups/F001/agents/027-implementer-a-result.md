<!-- Coordinator note: actual final report of D027 (runtime a0f860c0249e6208a), copied from the
task notification. The harness delivered `&&` as HTML entities; they are decoded here. No other change. -->

The Git Bash line now carries the `MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*'` prefix on every command, and through the real Git Bash every probe argument arrives unchanged. Linux and PowerShell output did not change. I added no rejection because no unsupported case came up.

**Changed lines** (`tools/workflow/command-render.mjs`, 11 lines added, 3 removed)
- A new constant: `const GIT_BASH_LITERAL = "MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' ";`
- The POSIX return in `renderCommand` now adds the prefix only when the platform is `windows`:
  ```js
  const prefix = platform === 'windows' ? GIT_BASH_LITERAL : '';
  return 'cd -- ' + quotePosix(directory) + ' && ' + prefix + argv.map(quotePosix).join(' ');
  ```
- A comment above it says why the prefix is there, that it applies to that one command only, and that the command's own child processes inherit it. The `renderCommand` doc comment is updated to match.
- Linux POSIX and both PowerShell forms go through code I didn't touch, so their output is byte-identical. Cwd handling, quoting, control-character rejection and `ERR_KORDRUN_RENDER` are unchanged.
- `verification.mjs` is unchanged: nothing there depends on the rendered line, and `argv_sha256` is computed from argv.

**Scoped results**
- `node --check` passes.
- The probe (`.kordrun/f001/a-r3-probe.mjs`) runs a scratch copy of `argv-probe.mjs` through `C:/Program Files/Git/bin/bash.exe`. The cwd contains a space, `'` and `$`.
  - **Arguments:** all 12 arrive literally, status 0. They are `/probe-leading-slash`, `--opt=/x/y`, `/a:/b`, `//double`, `-I/inc`, `C:/kept`, `key=/v`, `x;/y`, `/`, `plain`, `it's` and `*`.
  - **Exit status:** `process.exit(7)` returns 7.
  - **Missing cwd:** status 1, the command does not run, and no marker file is written.
  - **Calling shell:** after the line runs, `MSYS_NO_PATHCONV` is not set in the shell that ran it.
- Golden strings for comparison:
  - Linux: `cd -- '/work/repo/apps/mobile' && './gradlew' ':x'` (unchanged)
  - Git Bash: `cd -- 'C:/work/repo/apps/mobile' && MSYS_NO_PATHCONV=1 MSYS2_ARG_CONV_EXCL='*' './gradlew' ':x'`

I did not edit or run any test files.
