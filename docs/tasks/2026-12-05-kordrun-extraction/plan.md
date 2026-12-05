# Extraction plan

1. Copy the shared tools/tests, contract/schema/examples and reusable definitions from the pinned Dayflow revision; store source mappings and hashes.
2. Keep definitions inactive, adapt validation/test source locations, and record the selected name and private local-package direction.
3. Add a private package manifest, an explicit archive inclusion list, an offline installation test and Linux/Windows CI.
4. Review the bounded changes; run tooling checks, validate the archive and create the private repository with a tested initial commit.
5. Run hosted CI and configure main protection. Record actual outcomes and limitations. Keep Dayflow's existing installation until migration acceptance.
