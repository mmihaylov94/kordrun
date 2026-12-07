# Full checks on snapshot S2 (after repair round 1; runner: coordinator)

Snapshot S2: evidence/003-content-s2.json, fingerprint 8facfe3e7570812bf1ddc61a670bde7ba5e98942781981d1eb4e02b7619381b2
(includes docs pass 2 with live placeholders). `fingerprint --compare` after the Windows run: unchanged.

| Host | Environment | Command | Result |
| --- | --- | --- | --- |
| Windows 11 (working tree) | Node v26.13.1, Git Bash, CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; validate passed; tests 1330, pass 1291, fail 0, cancelled 0, skipped 39; 1082.1 s (concurrent with the WSL run) |
| WSL2 Ubuntu (fresh clone of main d7cb89e plus the 13 changed files copied in; same content), non-root | Node v22.23.5 (mise), CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; tests 1311, pass 1274, fail 0, cancelled 0, skipped 37; 293.6 s. The Linux-only m6 test (`ok 738 - m6 an unreadable file gives the unexpected form ...`) ran and passed |

The win32 skip of m6 is expected (permission bits do not block reads there). Logs stayed in the ignored scratch
directory; these lines are copied from them.
