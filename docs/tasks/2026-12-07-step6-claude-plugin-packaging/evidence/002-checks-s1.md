# Full checks on snapshot S1 (runner: coordinator)

Snapshot S1: evidence/001-content-s1.json, fingerprint 0c2e633d5320ab7ecc5c8333221f97b2c405e64528976fb8e5e80f7693427565.
`fingerprint --compare` after the Windows run: unchanged (no added, removed or changed paths).

| Host | Environment | Command | Result |
| --- | --- | --- | --- |
| Windows 11 (working tree) | Node v26.13.1, Git 2.45.1.windows.1, Git Bash, CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; validate passed; tests 1315, pass 1277, fail 0, cancelled 0, skipped 38; duration 1011.9 s (run concurrently with the WSL run) |
| WSL2 Ubuntu (fresh clone of main d7cb89e plus the seven S1 files copied in; same content) | Linux 6.18.58.1-microsoft-standard-WSL2, Node v22.23.5 (mise), Git 2.55.0, CLAUDE_CONFIG_DIR unset | `npm run check` | exit 0; tests 1296, pass 1259, fail 0, cancelled 0, skipped 37; duration 297.0 s |

Timing (Windows, after the full runs, same content): `node --test tests/plugin-install.test.mjs` 49/49 pass, 31.7 s;
`node --test tests/plugin.test.mjs` 26.6 s. Hosted reference: on the step 5 PR head (run 47767821735) the Windows job
took 10 min 30 s and Linux 1 min 49 s against a 15-minute timeout.

Skips are the existing opt-in Dayflow tests without a checkout and platform-specific cases; the Windows count differs
from Linux because of platform-specific tests. The full logs stayed in the ignored scratch directory (not committed);
these lines are copied from them. This evidence is superseded for the files changed in repair round 1.
