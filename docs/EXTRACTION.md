# Extraction boundary

The source is Dayflow commit `90fa682c78ec104a09caa07f0f73280cbfcd7edc` (PR #15).
The provenance manifest maps every imported file and records its original and extracted hash.
Earlier source influences remain in WORKFLOW_SOURCES.md. No third-party license is invented;
the package metadata remains UNLICENSED. The owner later authorized public source visibility;
npm and hosted package-release publication remain unauthorized.

The imported Node implementation retains Dayflow names, directories, service identity, port,
configuration assumptions and audit formats. Only the definition validator and three test-fixture
copy paths change to support inactive templates. The seven agents, seven skills and settings stay
under templates/dayflow/.claude, so opening Kordrun does not activate Dayflow hooks or Android rules.

The configuration design and examples now belong here. `kordrun.config.json` is the chosen active
filename. A loader for it now exists ([CONFIG_LOADER.md](CONFIG_LOADER.md)), and plugin task startup/resume now consume it; no project file is activated in this repository yet. Imported guides are marked as Dayflow references;
historical task links resolve to the pinned Dayflow revision instead of copying those audits.

Dayflow keeps its working tools, templates and collector until step 10 migration passes.
Shared changes should now originate here; backport a required Dayflow fix explicitly and record it.
Do not silently edit both copies or remove Dayflow's working setup before it has a replacement.

## Local package

`npm run pack:local` produces an npm-format archive with an explicit inclusion list. `private: true`
blocks registry publication. No dependency download, install hook, global installation or background
service change is needed. The package test packs and installs into a disposable directory with
registry access disabled, verifies included source/templates/schema, rejects private audit material
and exercises the installed report command's help path. That smoke check is not end-to-end migration.

Generalization (step 5), plugin wiring (step 6), operational command/service packaging (step 7),
permissions and supported-platform acceptance (steps 8-9) remain separate work.

## Subsequent user-level bootstrap

The extraction above is historical. The owner subsequently authorized a portable personal plugin
before the configuration loader. See [USER_WORKFLOWS.md](USER_WORKFLOWS.md). Imported templates and
provenance hashes remain unchanged; new definitions are separate in plugin/. Shared tools now expose
the small entrypoint/root adapters required by the bootstrap. Full migration remains future work.
