# Evidence 020: `npm run check` on 9cc9bf8 (S4 plus the post-acceptance documentation)

The documentation update after acceptance (D040, D042) changes files that many tests read, so `npm run check` ran again
in fresh clones of 9cc9bf8, at the same time on one machine. Logs (local only): the coordinator's scratch files
`check-win-s5.txt` and `check-wsl-s5.txt`.

| Platform | Node | Result | Tests | Duration |
| --- | --- | --- | --- | --- |
| WSL2 Ubuntu | 22.23.5 | exit 0 | 1510: 1470 passed, 0 failed, 40 skipped | 430 s |
| Windows 11 | v26.13.1 | exit 0 | 1529: 1484 passed, 0 failed, 45 skipped | 1461 s |

`npm run release:pack` in both clones produced `kordrun-0.3.0-dev.0.rd010a52c5dc2.tgz` with the same sha256,
`7527ff8964b162ce5065da2aaee5628f24535975b1f654f61b7e8687e51cacc6` (release_hash `d010a52c…`). Evidence 019 compares this
release with the accepted one.

The audit closure commit that follows changes only `docs/tasks/**`, which is not packaged, so this release identity
applies to it too. A search of the tests found task audit paths only in temporary fixtures, not reads of this audit,
but the local checks above did not run on that commit; the hosted Linux and Windows checks on the pull request head do.
