# Step 7 tarball acceptance: run phase (portable)

- mode: `portable`
- task_base: `DayflowTest-d993ef90`
- port: `44047`
- releases: `{"base":{"version":"0.3.0-dev.0.r1a01452ef3fa","base_version":"0.3.0-dev.0","release_hash":"1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7","tarball_sha256":"58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808","plugin_source_hash":"43f5913d36f02f92fc9d717cc40c3b56977060f6f77a290f765ba6a965ec65a3","plugin_version":"0.2.0-dev.0.43f5913d36f0","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz"},"crlf":{"version":"0.3.0-dev.0.r1a01452ef3fa","base_version":"0.3.0-dev.0","release_hash":"1a01452ef3fa25b82b2ae9caeed75957d02e4282360ece59843f2dfc29b697a7","tarball_sha256":"58aea0e8f7f20628eb317f597735c110eb8938e7fa81fa75d6a1969c345bb808","plugin_source_hash":"43f5913d36f02f92fc9d717cc40c3b56977060f6f77a290f765ba6a965ec65a3","plugin_version":"0.2.0-dev.0.43f5913d36f0","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.0.r1a01452ef3fa.tgz"},"t2":{"version":"0.3.0-dev.1.r00dddee53090","base_version":"0.3.0-dev.1","release_hash":"00dddee530903dd68f605b57ecf21eabfd199a2cd7fc0b708cdd7acd1340508b","tarball_sha256":"e2c80ced48f13cd28c9c31a2b0b48685ea4d56b15b4d8dbcb22d5a7fed37d477","plugin_source_hash":"08610f5e9b4679065d7c1353f138b7572c193d1ed04c2fa87c0ef8c035bca1f8","plugin_version":"0.2.0-dev.0.08610f5e9b46","collector_version":"1.1.0+286499e55061","file_count":182,"file":"kordrun-0.3.0-dev.1.r00dddee53090.tgz"},"t3":{"version":"0.3.0-dev.2.r198a31914ee3","base_version":"0.3.0-dev.2","release_hash":"198a31914ee3b67ff84b2f7eba71a9377bc4d36f6c3cfabc5afce6e277dcecad","tarball_sha256":"3f7af45b93c7dc2b0b8c5d54422cf3db3855de4af2cc99a345e40e782057293e","plugin_source_hash":"24813ea61ed33f37776add7f0eab67d9b9ff88735eea6a86c5f762f1928e3a01","plugin_version":"0.2.0-dev.0.24813ea61ed3","collector_version":"1.1.0+fd78c3bd0b6b","file_count":182,"file":"kordrun-0.3.0-dev.2.r198a31914ee3.tgz"},"t4":{"version":"0.3.0-dev.3.r73ae205ba03d","base_version":"0.3.0-dev.3","release_hash":"73ae205ba03d708fd1fa9cb36fa2425278cb62c3a68144d29fa195edb6c92cda","tarball_sha256":"1436b471a79aa8b2748e94b9cd95be3c48d86aac130ddf59f218db2b9a0f9daa","plugin_source_hash":"fc62dc349522a4f0063a1a89975888be242f4b204f483385a0d340bf5469124d","plugin_version":"0.2.0-dev.0.fc62dc349522","collector_version":"1.1.0+9de50c64cfcd","file_count":182,"file":"kordrun-0.3.0-dev.3.r73ae205ba03d.tgz"}}`
- isolation_before: `{"task_DayflowTokenCollector_xml_sha256":"not-windows","task_Dayflow_TokenCollector_xml_sha256":"not-windows","dayflow_collector_tree_sha256":"absent","live_store_layout_json_sha256":"absent","live_store_projects_tree_sha256":"absent","claude_skills_kordrun_tree_sha256":"absent","claude_settings_json_sha256":"1319ba8b3348de9a33c2231cfd8e6bae16fd5228092a7daa01d8f07d6cc5a3a9"}`
- isolation_after: `{"task_DayflowTokenCollector_xml_sha256":"not-windows","task_Dayflow_TokenCollector_xml_sha256":"not-windows","dayflow_collector_tree_sha256":"absent","live_store_layout_json_sha256":"absent","live_store_projects_tree_sha256":"absent","claude_skills_kordrun_tree_sha256":"absent","claude_settings_json_sha256":"1319ba8b3348de9a33c2231cfd8e6bae16fd5228092a7daa01d8f07d6cc5a3a9"}`
- not_covered: `["AC-20 and AC-24 (hosted CI line and accepted release_hash) are recorded from the pull request by the coordinator, not by this script","the scheduler call order of the upgrade is asserted by the fixture tests"]`

Summary: {"passed":21,"failed":0,"not-run":0,"reference":0}

| Check | AC | Kind | Status | ms | Description |
| --- | --- | --- | --- | --- | --- |
| repo-setup | AC-04 | fixture | passed | 364 | an unrelated git repository with a local bare origin (no relation to the checkout) |
| tarball-identity | AC-01 | tarball | passed | 2250 | the tarball files have the sha256 and the release identity recorded by the build |
| install-t1 | AC-03 | tarball | passed | 7186 | offline npm prefix install of T1 |
| no-checkout-references | AC-04 | tarball | passed | 68 | the installed package has no reference to this checkout, the build clones or the user home |
| version | AC-03 | tarball | passed | 595 | kordrun version names T1, released:true, and the release hash |
| verify | AC-03 | tarball | passed | 2692 | verify --release-hash passes; a wrong hash is release-mismatch |
| check-sha256 | AC-03 | tarball | passed | 2031 | check <tarball> --sha256 passes; a wrong sha256 is tarball-sha256-mismatch |
| content-changed | AC-03 | tarball | passed | 2157 | an edited installed file gives content-changed and the file is restored afterwards |
| foreign-plugin-refused | AC-08 | tarball | passed | 766 | a skills/kordrun that Kordrun did not write is refused and left untouched (separate temporary directories) |
| check-legacy-plugin | AC-05 | tarball | passed | 1761 | check refuses a schema 1 (legacy) plugin before npm install and changes nothing (decision 005, MA3) |
| init-no-collector | AC-19 | tarball | passed | 8188 | init --no-collector (with --tarball) installs the plugin; a repeated init is unchanged |
| service-unsupported | AC-09 | tarball | passed | 1448 | service start/stop/status on Linux are exit 7 |
| status-doctor | AC-09 | tarball | passed | 1288 | status and doctor report the plugin-only installation with exit 0 |
| project | AC-09 | tarball | passed | 1407 | project register and list use the audit data directory without a service |
| check-t4 | AC-05 | tarball | passed | 1763 | check refuses T4 (audit layout 2) once the audit store exists, before npm install, and kordrun version is unchanged |
| report | AC-19 | tarball | passed | 2645 | the installed plugin runtime starts and binds a task and kordrun report runs (no collector: no events) |
| plugin-update-rollback | AC-14 | tarball | passed | 20872 | plugin-only update to T2 and rollback to T1 (no collector component) |
| foreign-state-preserved | AC-08 | tarball | passed | 0 | foreign settings.json and skills/other-plugin are unchanged |
| remove | AC-15 | tarball | passed | 603 | remove deletes the plugin and the home entries and keeps the data directory |
| cleanup | AC-22 | fixture | passed | 42 | every scheduled task and process this run created is removed |
| isolation | AC-08 | real-service | passed | 0 | the live Dayflow collector tasks, its install and store and the owner Claude files are unchanged |
