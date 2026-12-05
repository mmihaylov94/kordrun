# Local verification — stable snapshot 3 (after repair round 2)

Runner: coordinator (sole runner; no writer active). Snapshot fingerprint
`ff3a1ca359b7c6c7820a9348858cb9b458b9232114506950c87e66c32badd3ad` (manifest [007-content.json](007-content.json)).
Delta from snapshot 2 (compare with 004-content.json): docs/CONFIG_LOADER.md (coordinator N-4 wording),
tests/config-loader.test.mjs (N-1, N-2), tools/workflow/config-loader.mjs (N-3, N-4 comment). Code changed, so
the full check was run once more rather than reusing snapshot-2 evidence. After the run: unchanged.

- Command: `npm run check`, cwd repo root; environment as before (Windows 11, Node v26.13.1, npm 11.20.0,
  git 2.45.1.windows.1).
- Time (UTC): 2026-12-05T12:59:14Z – 2026-12-05T13:01:56Z. Exit status 0.
- npm test: tests 632, pass 628, fail 0, cancelled 0, skipped 4, todo 0 (duration_ms 159194).
- Skips unchanged: P-10 file symlink and F-4 symlink loop (EPERM), two pre-existing manifest skips.
  The new N-2 Windows-only test ran and passed on this host.
- Plugin artifact digest `91de30a5f6cc2cc0be9e446d6427bf7bb2c7b43a96ac2a0b43a6538c4bed268a` — unchanged.
- Raw log: [008-full-check.log](008-full-check.log). Not established locally: Linux, Node 22.
