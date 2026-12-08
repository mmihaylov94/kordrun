# Evidence 013: final content after the live candidate

- Final content fingerprint: e42ff48b1474c800633a36ac526754572ee78a91e20819697b64a5459f0b2443
  (evidence/012-content-manifest-final.json, refreshed after D024 set checklist row 12). The checks below ran at
  3c7b086f…, which differs only in that one roadmap table cell; `npm run validate` was repeated at e42ff48b… (exit 0)
  and the step 8 table still has six cells on every line.
- `node tools/workflow/fingerprint.mjs --compare evidence/007-content-manifest-c1.json`: changed only
  `docs/USER_WORKFLOWS.md` and `docs/WORKFLOW_PLATFORM_ROADMAP.md` (D019-D023: live checklist rows, table cells, D021
  documentation review fixes); nothing added or removed. Code, tests, profile and package.json are identical to the
  live-tested candidate C1.
- Checks on the final content, 2026-12-08 (+02:00), Windows 11:
  - `npm run validate`: exit 0 ("Workflow definitions and required files are valid").
  - `node --test tests/package.test.mjs tests/plugin-install.test.mjs tests/release.test.mjs` with `npm_execpath` set
    to the local npm CLI (what `npm test` sets; the package test spawns npm through it): exit 0, tests 101, pass 94,
    fail 0, skipped 7. `tests/plugin-install.test.mjs` is the only test that reads the two changed documents.
    A first run without `npm_execpath` failed at the test's own "Run package tests through npm test" guard; not a
    content failure.
  - The full suite on the identical code is evidence/011 (C1: exit 1, two step 7 timing failures that pass in isolation).
- Final private tarball (`npm run release:pack` at e42ff48b…; `dist/` is not committed, nothing published):
  - file `kordrun-0.3.0-dev.0.r0135751b41c7.tgz`, 189 files
  - release_hash 0135751b41c7ec00f0f7bb615a064763a7af427dffdecc2a65860952bcfd102d
  - tarball_sha256 768dd3578a861d384a1bbeeb2deee063875e3c9cccdeaedd2d19d353ca3710af
  - plugin 0.2.0-dev.0.c23ff2dabb6a; collector 1.1.0+b6e83bada1da (unchanged)
- Extracted comparison with the live candidate tarball `rf193792a3f47`, made with the intermediate tarball
  `rd304a700c0a7` (at 3c7b086f…; the final one differs from it only in the roadmap row 12 cell and version stamps): only `docs/USER_WORKFLOWS.md`,
  `docs/WORKFLOW_PLATFORM_ROADMAP.md` and the version stamps differ (`package.json`, `claude-plugin/package.json`,
  `claude-plugin/.claude-plugin/plugin.json`, `claude-plugin/kordrun-install.json`, `kordrun-release.json`). The plugin
  version follows the release version stamped into the plugin's `package.json`; every plugin skill, tool and CLI file
  is byte-identical. The live results in evidence/009 therefore apply to the final code.
