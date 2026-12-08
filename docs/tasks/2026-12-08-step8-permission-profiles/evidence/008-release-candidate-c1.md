# Evidence 008: release candidate C1 (`npm run release:pack`)

- Content fingerprint: 38397d6649a0aefa3a74c0cbc09d275207eb41839b5ecd69d8932025f0efb6b1
  (evidence/007-content-manifest-c1.json): code from S3 plus the D018 docs.
- Command: `npm run release:pack` (Windows, 2026-12-08), exit 0.
- Tarball: `dist/kordrun-0.3.0-dev.0.rf193792a3f47.tgz` (not committed), 189 files.
- release_hash `f193792a3f47390273063485f233ddf731c2ec43197cf85b811c1c25c42282b7`
- tarball_sha256 `fff23667e156b2c075fe8f7541c566733015b73f4f2682e8d5cfc5f050d0b9cc`
- plugin_version `0.2.0-dev.0.0f0a7a661e82`
- collector_version `1.1.0+b6e83bada1da`: unchanged from step 7 (step 7 F001 evidence/004).
- Contents: no `docs/tasks/`, `.kordrun/`, telemetry or secret-named paths (tar listing grep, empty).
  `tools/cli/permission-profile.v1.json` is included through its explicit `files` entry.
- The live runs use this tarball. A later documentation-only change (live rows in the roadmap) changes the release
  hash; the delivery compares the final manifest with this one.
