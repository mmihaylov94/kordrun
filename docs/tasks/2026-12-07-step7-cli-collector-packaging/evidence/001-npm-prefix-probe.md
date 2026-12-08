# Evidence 001: npm prefix install probe (planner assumption A1, Windows)

Coordinator probe on 2026-12-07, Windows 11, Node v26.13.1, npm 11.20.0, in a throwaway scratch directory
(not the repository, no real npm prefix or cache).

1. A minimal package `{"name":"kordrun","version":"0.3.0-dev.0.abc","private":true,"type":"module",
   "bin":{"kordrun":"bin/kordrun.mjs"},"files":["bin/"]}` with a shebang `bin/kordrun.mjs` was packed with
   `npm pack --ignore-scripts --offline`.
2. `npm install -g --prefix <tmp>/prefix --offline --ignore-scripts --cache <tmp>/cache <tgz>` printed
   "added 1 package". The prefix contained `kordrun`, `kordrun.cmd`, `kordrun.ps1` and `node_modules`.
3. Running `kordrun.cmd` (and the POSIX `kordrun` shim through Git Bash) executed the module from
   `<prefix>/node_modules/kordrun/bin/kordrun.mjs`.
4. The installed `package.json` was byte-identical to the packed one (`diff` empty).

Result: A1 holds on Windows for this npm version. The Linux side is checked later in the acceptance run.
`private: true` did not block a local-file install.
