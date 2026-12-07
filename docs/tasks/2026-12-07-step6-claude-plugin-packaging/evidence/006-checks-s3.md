# Full checks on snapshot S3 (after repair round 2; runner: coordinator)

Snapshot S3: evidence/005-content-s3.json, fingerprint a6529e4cb20681daac92793255cad060c6680e4140789620fc24e2d2c5602cd9.
`fingerprint --compare` after the Windows run: unchanged.

| Host | Environment | Command | Result |
| --- | --- | --- | --- |
| Windows 11 (working tree) | Node v26.13.1, Git Bash, CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; validate passed; tests 1335, pass 1296, fail 0, cancelled 0, skipped 39; 1170.2 s (concurrent with the WSL run) |
| WSL2 Ubuntu (fresh clone of main d7cb89e plus the 13 changed files copied in; same content), non-root | Node v22.23.5 (mise), CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; tests 1316, pass 1279, fail 0, cancelled 0, skipped 37; 306.1 s |

Logs stayed in the ignored scratch directory; these lines are copied from them.
