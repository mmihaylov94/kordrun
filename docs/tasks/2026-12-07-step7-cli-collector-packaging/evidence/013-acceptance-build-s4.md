# Step 7 tarball acceptance: build phase

- commit: `a20d5ff`
- repo_kind: `local path`
- releases: `{"base":{"version":"0.3.0-dev.0.r1a01452ef3fa","base_version":"0.3.0-dev.0","release_hash":"1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7","tarball_sha256":"58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808","plugin_source_hash":"43f5913d36f02f92fc9d717cc40c3b56977060f6f77a290f765ba6a965ec65a3","plugin_version":"0.2.0-dev.0.43f5913d36f0","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz"},"crlf":{"version":"0.3.0-dev.0.r1a01452ef3fa","base_version":"0.3.0-dev.0","release_hash":"1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7","tarball_sha256":"58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808","plugin_source_hash":"43f5913d36f02f92fc9d717cc40c3b56977060f6f77a290f765ba6a965ec65a3","plugin_version":"0.2.0-dev.0.43f5913d36f0","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz"},"t2":{"version":"0.3.0-dev.1.r00dddee53090","base_version":"0.3.0-dev.1","release_hash":"00dddee530903dd68f605b57ecf21eabfd199a2cd7fc0b708cdd7acd1340508b","tarball_sha256":"e2c80ced48f13cd28c9c31a2b0b48685ea4d56b15b4d8dbcb22d5a7fed37d477","plugin_source_hash":"08610f5e9b4679065d7c1353f138b7572c193d1ed04c2fa87c0ef8c035bca1f8","plugin_version":"0.2.0-dev.0.08610f5e9b46","collector_version":"1.1.0+286499e55061","file_count":182,"file":"kordrun-0.3.0-dev.1.r00dddee53090.tgz"},"t3":{"version":"0.3.0-dev.2.r198a31914ee3","base_version":"0.3.0-dev.2","release_hash":"198a31914ee3b67ff84b2f7eba71a9377bc4d36f6c3cfabc5afce6e277dcecad","tarball_sha256":"3f7af45b93c7dc2b0b8c5d54422cf3db3855de4af2cc99a345e40e782057293e","plugin_source_hash":"24813ea61ed33f37776add7f0eab67d9b9ff88735eea6a86c5f762f1928e3a01","plugin_version":"0.2.0-dev.0.24813ea61ed3","collector_version":"1.1.0+fd78c3bd0b6b","file_count":182,"file":"kordrun-0.3.0-dev.2.r198a31914ee3.tgz"},"t4":{"version":"0.3.0-dev.3.r73ae205ba03d","base_version":"0.3.0-dev.3","release_hash":"73ae205ba03d708fd1fa9cb36fa2425278cb62c3a68144d29fa195edb6c92cda","tarball_sha256":"1436b471a79aa8b2748e94b9cd95be3c48d86aac130ddf59f218db2b9a0f9daa","plugin_source_hash":"fc62dc349522a4f0063a1a89975888be242f4b204f483385a0d340bf5469124d","plugin_version":"0.2.0-dev.0.fc62dc349522","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.3.r73ae205ba03d.tgz"}}`

Summary: {"passed":10,"failed":0,"not-run":0,"reference":0}

| Check | AC | Kind | Status | ms | Description |
| --- | --- | --- | --- | --- | --- |
| build-base | AC-01 | tarball | passed | 48499 | npm run release:pack of variant base in a fresh clone |
| build-crlf | AC-02 | tarball | passed | 87591 | npm run release:pack of variant crlf in a fresh clone |
| build-t2 | AC-01 | tarball | passed | 92480 | npm run release:pack of variant t2 in a fresh clone |
| build-t3 | AC-01 | tarball | passed | 81743 | npm run release:pack of variant t3 in a fresh clone |
| build-t4 | AC-01 | tarball | passed | 73492 | npm run release:pack of variant t4 in a fresh clone |
| base-versions | AC-10 | tarball | passed | 0 | T1, T2 and T3 have the increasing base versions 0.3.0-dev.0 (or the commit version), +1 and +2 |
| identity-crlf | AC-02 | tarball | passed | 0 | the default and the CRLF-forced clone give the same release_hash and plugin_source_hash (tarball sha256 equality is recorded only) |
| distinct-collector-versions | AC-10 | tarball | passed | 0 | T1, T2 and T3 collector versions are distinct |
| no-clone-references | AC-04 | tarball | passed | 11837 | no packed file mentions a clone, the checkout or the user home path |
| clones-deleted | AC-04 | fixture | passed | 1 | every clone is deleted after the build |
