# Workflow platform roadmap

Updated: 2026-12-06.
Status: steps 1 and 2 closed for progression. The remaining support limitations have explicit follow-up gates below; they are not reported as fixed or verified. Step 3: contract designed; the loader slice of step 5 is implemented, and plugin task startup and resume now consume it. Step 4 complete: the public `mmihaylov94/kordrun` repository contains the verified extraction and local package; main protection is active. Owner-authorized bootstrap now makes task/bug workflows installable at user level; see [USER_WORKFLOWS.md](USER_WORKFLOWS.md). Next: migrate the remaining consumers to the step 5 configuration loader and finish the generalization. The project config name is `kordrun.config.json`. npm publication is not planned.

This roadmap covers the development workflows, their distribution across projects, and centralized audit logging. It does not change the Dayflow app's release scope. The current foundation is merged through [PR #9](https://github.com/mmihaylov94/dayflow/pull/9): feature and bug workflows, role-specific agents, token capture, coordinator attribution, and the task audit recorder.

## Target

One public dedicated source repository, a versioned Claude plugin plus a locally installable npm-format package, small configuration files in each project, and one local collector per computer/VM feeding a central PostgreSQL service.

PostgreSQL is the target system of record for **all task history and detailed evidence**, not just measurements or searchable references. Each project repository may keep **one optional summary file per task**, covering its follow-ups as well: what changed, verification results, how the workflow performed, remaining limitations, and the stable audit ID/link. No detailed task folders, agent transcripts, telemetry exports or test logs should remain in the repository after migration. Normal project/product documentation and configuration remain in Git.

### Audit storage decision — approved 2026-12-06

- **Relational records:** projects, machines, tasks, follow-ups, sessions, workers, dispatches, requests, checks and delivery events, with explicit relationships. Keep queryable token and timing fields structured; use JSONB for variable event metadata.
- **Complete documents and evidence in PostgreSQL:** original task prompts, clarification questions and actual answers, all plan revisions, decisions, full agent prompts/results, critiques and reviews with dispositions, verification evidence and logs, telemetry records, configuration provenance and final outcomes. Preserve original content and imported hash conventions; append immutable revisions and corrections instead of overwriting history. Large evidence still belongs in PostgreSQL for this design; separate artifact storage is not required initially.
- **Exact retrieval and search first:** stable IDs, relationships, filters and literal/full-text search. Workflow gates and numerical reports use explicit records, never semantic similarity.
- **Local durability:** the service keeps a durable queue/cache outside project repositories so capture, task startup, resume and evidence retrieval can continue during a database outage. Report pending synchronization and keep unacknowledged data until its central integrity is verified.
- **Vector search later:** add optional pgvector-backed document chunks and embeddings only after central storage and retrieval work. Link each chunk to its exact document revision, record the embedding model/version, and treat embeddings as rebuildable derived data. They never replace source documents or determine approvals, CI readiness or audit totals.

This is the approved target, not current runtime behavior. The existing workflows still write repository task folders. Steps 11–13 must migrate the storage contract, runtime, skills, reporting and recovery together before those folders are removed. Extraction and packaging remain ahead of PostgreSQL integration; existing step numbers are preserved.

## Ordered work

Items below retain their original order; progress is noted inline. Preserve the numbering when referencing tasks; record completion evidence and update the next step as work finishes.

1. **Validate the latest workflow on real Claude work.**

   Run one bounded feature and one confirmed bug using the merged workflow. Check agent reuse, parallel work, compact handoffs, machine-recorded audit entries and reuse of valid test results. Measure coordinator tokens, repeated verification, elapsed time and repair rounds. The deletion and swipe-toggle feature runs in [PR #11](https://github.com/mmihaylov94/dayflow/pull/11) demonstrated role reuse and parallel work; their saved metrics remain provisional and do not establish controlled token savings. The plain-status bug run ([task record](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-04-plain-status-pending/diagnosis.md), merged in PR #13) was reviewed: five workers covered nine assignments with four resumes, and verification used focused regression checks followed by one full suite. Its provisional metrics still show substantial coordinator overhead; neither run establishes controlled token savings.

2. **Close the remaining workflow and collector gaps. — Closed 2026-12-05**

   [PR #12](https://github.com/mmihaylov94/dayflow/pull/12) bounded critique, reduced repeated coordinator work, added conditional design acceptance and reconciled delivery open items. [PR #13](https://github.com/mmihaylov94/dayflow/pull/13) fixed the plain-status pending-configuration warning. [PR #14](https://github.com/mmihaylov94/dayflow/pull/14), merged as `53f6178`, removed description/readiness CI reruns while retaining checks on every new head. Android and both Linux/Windows tooling checks are required on `main`; all three passed before merge. Live description and readiness changes left the same successful run IDs unchanged.

   Closure accepts the documented limits for continued development and assigns the remaining work below. It does not certify general platform support or measured token savings. The bug path has live Claude evidence; the next real feature task will validate the bounded planning/critique path. See the [closeout record](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-step2-closeout/closeout.md).

3. **Define the reusable configuration contract.**

   Separate common workflow rules from project-specific settings: project identity, repository, default branch, task-record location, build/test commands, documentation paths, required CI checks, manual acceptance requirements, model profiles and concurrency limits. Define precedence between shared defaults, project settings and explicit task instructions.

   *Design recorded 2026-12-05.* The [configuration contract](WORKFLOW_CONFIG_CONTRACT.md), its schema, inactive examples and validation cases are the design. The step 5 loader slice now implements it ([CONFIG_LOADER.md](CONFIG_LOADER.md)), and the plugin runtime's task startup and resume read a committed project file. No validator, test or CI skill or CI check does, and no active project file exists in this repository or Dayflow. Remaining consumer migration belongs to step 5. Task audit: [2026-12-05-reusable-config-contract](https://github.com/mmihaylov94/dayflow/tree/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/).

4. **Create the dedicated repository. — Completed 2026-12-05**

   Shared tooling, inactive agents/skills, tests and design documentation are extracted into [Kordrun](https://github.com/mmihaylov94/kordrun) with pinned source provenance. The local package installs offline; hosted Linux and Windows checks passed on extraction head `1a98269`. The owner approved public source visibility, and [main protection is active](tasks/2026-12-05-kordrun-extraction/public-repository.md). npm publication remains disabled. Historical Dayflow audits and its working installation stay in Dayflow until migration. Shared improvements now belong here.

5. **Generalize the implementation.**

   Remove Dayflow-specific names, paths, environment variables, service names and assumptions from the shared code. Move Kotlin/Gradle/Android requirements into the Dayflow configuration. Support different build systems through explicit project commands. Keep Claude as the first supported agent runtime; other providers can follow later.

   *Progress (loader slice).* Delivered: strict JSON parsing, schema validation, merge of shared defaults, project file, explicit machine-local inputs and task overrides, cross-field rules, safe resolution metadata and a command-selection helper, with committed tests intended for Linux and Windows CI.

   *Progress (startup and resume slice).* Delivered in the plugin runtime: configured remote, default and protected branches, new-task base, branch prefixes, task root and scratch directory for `start`; validation of the target base/branch configuration in a temporary worktree, with a refusal when its enforced settings differ from the checkout; immutable `config-resolution` records and raw launch arguments in `task.json`; re-resolution on every resume, with historical-task adoption; custom task root in bind, record, report, hook capture and the fingerprint exclusion; the loader, defaults and schema in the installed plugin artifact; and a coordinator summary of enforced settings, guidance and values that are not applied ([CONFIG_LOADER.md](CONFIG_LOADER.md)). Tests: `tests/config-runtime.test.mjs`; hosted CI results belong to the pull request.

   *Progress (verification, delivery and CI-readiness slice).* Delivered in the plugin runtime and the test, commit and ci skills: shell rendering of resolved commands for the agent's own shell tool (Windows PowerShell, PowerShell on Linux, POSIX including Git Bash; the PowerShell form preserves the native exit status per the amended contract section 7); `verify context|select|check` with decisions for rules, manual acceptance and docs, one-runner sequencing, immutable `evidence/NNN-verification.json`, staleness and content-delta reuse; `delivery-context` with the configured remote, branches, prefixes, repository slug and argv, refusing a remote URL that does not name the configured slug; and `ci-readiness` over saved GitHub observations (required set from rulesets and legacy protection, drift warnings, exact-head recheck, PR state, verification and manual gates, earlier tasks' open items). Exit 3 reports preconditions. Tests: `tests/command-render.test.mjs`, `tests/shell-probe.test.mjs`, `tests/verification.test.mjs`, `tests/delivery-context.test.mjs`, `tests/ci-readiness.test.mjs`; hosted Linux and Windows results, including the hosted shell probes, belong to the pull request.

   *Progress (agent profile slice).* Delivered in the plugin runtime, skills and protocol: `dispatch-profile` evaluates each `kordrun:` dispatch against the configured model, effort and `max_turns` and the installed definition. Sendable model aliases and effort are sent as Agent parameters; the installed `maxTurns` (and a full model ID or `inherit`) is used only when it satisfies the configuration, and unsatisfiable roles are blocked. The dispatch record is written before the call (a recorder gate). A changed profile or a legacy anchor triggers an automatic replacement with a recorded reason. The report adds a "Dispatch profiles" comparison of to-send, hook-sent and observed values only when evidence exists. Telemetry is attributed per dispatch only for a runtime ID that no other dispatch uses; shared telemetry (an original call and its resumes, or an automatic continuation observed as a second activation) is shown once and the per-dispatch values are unknown. The recorder refuses a replacement that reuses an earlier runtime ID of its worker (follow-up F001). The new path is covered by fixture tests only; live runtime samples (turn cap, resume) are in the task evidence. Full-budget behaviour of resumed runs and reload of changed definitions are not established; the `model` parameter override for kordrun agents is documented by Claude Code, not live-observed. Tests: `tests/dispatch-profile.test.mjs`, `tests/profile-record.test.mjs`, `tests/profile-report.test.mjs`; hosted results belong to the pull request.

   *Not delivered.* Validator profiles and the legacy start-task CLI; changing installed agent definitions from the configuration (an unsatisfiable configured profile blocks the role); recording user-instruction overrides (including `additional_commands`); YAML-based workflow discovery; machine-local inputs and file format (A-03 deferred); the `.dayflow/agent-audit` store and the `dayflow-*` and `DAYFLOW_*` rename; an active Dayflow `kordrun.config.json` and its resolution-equality checks (E-01 to E-10).

Final outcome preservation is implemented in the portable workflow: numbered task/follow-up reports
and hashed outcome records, with historical gaps left visible. See [the outcome protocol](../plugin/docs/OUTCOMES.md).
This does not complete the remaining step 5 migrations.

6. **Package the Claude workflows.**

   Bundle the agents, skills and lifecycle hooks into a versioned Claude plugin. Install the shared plugin at user scope, with project-specific configuration and guidance in each repository. Repository task audits are transitional until steps 11–13 move them to PostgreSQL; afterward only the optional single task summary remains. The owner brought forward a minimal bootstrap before the config loader; the complete migration/pilot acceptance remains outstanding. Verify invocation from both the VS Code extension and terminal, including new-session entry and interrupted-task recovery. Claude supports distributing these components together; see the [plugin documentation](https://code.claude.com/docs/en/plugins/overview).

7. **Package the command-line tools and collector.**

   Produce a locally installable npm-format package (no public registry publication) with commands for initialization, project registration, diagnostics, reporting, service management, updates and removal. Installation must work without a Dayflow checkout. Add version compatibility checks, reproducible version selection and rollback. Updating the package must also update the running service safely.

8. **Package permission profiles and settings management.**

   Provide reviewed permissions for routine repository work and configured checks, with explicit boundaries for publishing and destructive actions. Preserve existing settings, show changes before applying them, and remove only settings owned by the package. Credentials remain machine-local. Test the actual permission behavior in both Windows and Linux; packaged rules cannot guarantee that Claude will never ask for approval. See the [permissions documentation](https://code.claude.com/docs/en/permissions).

9. **Complete supported background-service installation.**

   Retain Windows support and add a supported Linux Mint installation path. Verify startup, restart, upgrade, uninstall, offline operation and multiple registered projects/worktrees. Make diagnostics distinguish "service running," "events arriving," "project attributed" and "central synchronization working."

10. **Pilot the package in Dayflow and one different project.**

    Migrate Dayflow first, then choose a contrasting project such as DueNote or a portfolio repository. Replace duplicated shared files with package/plugin configuration only after the replacement works. Confirm that existing project instructions and skills still work, hooks do not fire twice, and both feature and bug workflows produce complete audits.

11. **Design the central audit database and ownership rules.**

    Define stable identities and relationships for projects, machines, tasks, sessions, workers, dispatches, requests, checks and delivery events. Store configured/requested/observed model and effort separately, along with token fields, timing and coverage. Record workflow/package versions so comparisons are meaningful. Include the complete task history and detailed evidence defined in the target above, not merely document references. Store documents as immutable revisions with content, type, provenance, checksum and task/follow-up links; retain original evidence alongside normalized records. Full agent prompts/results are included; unrelated conversations and source trees are not collected by default. Design exact retrieval, literal/full-text search and structured reports without vectors. Define project access, export, backup and retention rules. Revise the repository-path-based task identity/storage contract, including tasks.root, follow-up references, evidence links and fingerprint exclusions, without treating historical paths as new canonical IDs. Specify the optional one-file task summary and the outside-repository offline store.

12. **Build the central ingestion service and PostgreSQL storage.**

    Local collectors should send authenticated batches to a small service; they should not hold direct database credentials. Add schema migrations, validation, duplicate handling, late-event handling and project separation. Preserve unknown measurements as unknown, and keep recording time distinct from execution time. Ingest and retrieve complete documents, revisions, logs and other evidence as well as measurements; verify content hashes and maintain task/follow-up relationships. Provide authenticated APIs for startup/resume, append-only recording, evidence retrieval, reporting and export. Migrate workflow tools and skills away from mandatory repository audit paths. Support local-first operation through the durable queue/cache, with explicit synchronization state. Vector indexes and embedding generation are out of scope for this stage.

13. **Add reliable synchronization and migrate existing history.**

    Persist received events locally before upload, retry safely, resume after outages and expose synchronization progress. An unavailable server must not block development. Import existing Windows/VM captures and saved task audits with provenance and deduplication. Reconcile document and event counts, original content hashes, revision links, request counts and token totals before accepting the migration. Preserve original evidence in PostgreSQL and a verified migration backup outside the project repository. Demonstrate interrupted-task resume, follow-ups, offline capture/retrieval, retry without duplication, and recovery after synchronization across machines. Only after completeness, integrity and restore checks pass, remove detailed task folders from the current repository tree and optionally replace each with one summary file. Verify that new tasks and follow-ups create no other repository audit files. Existing Git history stays unchanged; rewriting it requires a separate decision. Events never received by a collector must remain reported as missing.

14. **Build centralized reports and comparisons.**

    Start with useful queries and downloadable reports: tokens by project/task/role/model, coordinator share, cache usage, elapsed time, parallel overlap, repair rounds, repeated checks and capture gaps. Link results to the complete plans, decisions and evidence stored in PostgreSQL, alongside commits and PRs. Provide a readable task timeline and document-revision browser with exact filters and literal/full-text search. Generate the optional single repository summary from these records, without duplicating the detailed audit. Add a small dashboard once these reports answer the questions used to improve the workflow. No dollar or credit reporting; semantic search is deferred to step 17.

15. **Deploy and operate the central service.**

    Choose its hosting location, configure authentication and encrypted connections, and establish backups, restore testing, retention, health monitoring and upgrade procedures. Keep database secrets outside project repositories. Backups and restore tests must cover the complete documents and evidence as well as structured records. Define retention explicitly; do not silently discard source history or evidence when trimming caches or generated reports. Package deployment so rebuilding the service is documented and repeatable.

16. **Roll out to the remaining projects and release the first stable version.**

    Migrate projects individually, verify their commands and permissions, and run representative acceptance tasks. Publish concise installation, configuration, troubleshooting, upgrade and recovery guides. Remove obsolete shared copies only after each migration passes. Confirm that every migrated project stores its full audit centrally, supports offline recovery, and creates at most one optional summary file per task. Finish with supported-platform/version documentation and a repeatable release process.

17. **Add optional semantic search after the central audit is established.**

    Use pgvector in the existing PostgreSQL database for meaning-based retrieval across task documents, combined with exact filters and full-text search. Store document chunks and embeddings linked to immutable source revisions, including the embedding model/version and chunking provenance. Apply the same project access boundaries as ordinary retrieval, and make every result traceable to its source. Evaluate usefulness on real task-history queries before embedding all evidence; support rebuilding embeddings without modifying original records. This is a later enhancement, not a requirement for centralization or the first stable release.

## Step 2 follow-up acceptance

These are tracked conditions for the named stages. Closing step 2 does not close these conditions.

| ID | Remaining item and present limit | Owning stage | Acceptance evidence |
| --- | --- | --- | --- |
| F-01 | Closed 2026-12-05: live bounded feature planning/critique evidence accepted by the owner. | 3, using the configuration-contract task | Review actual planner/critic calls, reuse, critique dispositions, independent review and verification records. Preserve partial telemetry and report coordinator share and repeated checks without claiming controlled savings. Status: the step 3 configuration-contract run supplied the live evidence (see its [task audit](https://github.com/mmihaylov94/dayflow/tree/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/) and [corrected F-01 observations](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-05-reusable-config-contract/evidence/010-review-corrections.md)); the owner accepted F-01 on 2026-12-05; see the [extraction decisions](tasks/2026-12-05-kordrun-extraction/decisions.md). No controlled savings are claimed. |
| F-02 | Startup lock-publication failures and rare simultaneous starts can defer recovery to the next five-minute scheduler trigger; events during downtime may be lost. | 9, background-service acceptance, before rollout at 10 | Exercise transient startup failure, concurrent starts, worker crash and whole-process restart. Demonstrate one healthy owner, retained stored events, bounded recovery and truthful diagnostics; document any remaining event-loss window. Fix failed acceptance cases or narrow the supported behavior explicitly. |
| F-03 | A custom Claude settings location may differ from the file edited by setup. `--settings` exists; actual consumption with `CLAUDE_CONFIG_DIR` is unverified. | 8, settings/permissions acceptance | Verify default and custom settings in the CLI and VS Code with a real request and capture. Check precedence, setup/revert and preservation of foreign settings; identify unsupported combinations without claiming effective capture. |
| F-04 | Windows installation was tested with a non-elevated administrator-group account, not a standard user. | 9, before advertising standard-user support or rollout at 10 | Exercise install, start, sign-in startup, stop, update and uninstall as an actual standard user. Resolve failures or explicitly restrict the support matrix. Keep separate battery/console-visibility limits from the collector guide. |
| F-05 | Collector versions hash raw file bytes. LF/CRLF-only differences can report a different checkout version although program text is unchanged. | 7, package version/update design | Define reproducible artifact/version identity. Verify supported checkout/install line endings do not cause false outdated warnings, real code changes are detected, and missing/corrupt files are not treated as identical. Preserve appropriate integrity checks. |

Existing collector limits and manual coverage remain in [AGENT_AUDIT.md](AGENT_AUDIT.md#limits).
The configuration design in step 3 must keep machine-local installation/settings separate from shared project configuration; it does not implement these collector follow-ups.

## Current implementation references

- [Claude workflows](CLAUDE_WORKFLOW.md)
- [Execution protocol](WORKFLOW_EXECUTION.md)
- [Task audit recording and verification reuse](WORKFLOW_AUDIT_RECORDS.md)
- [Agent execution and token audit](AGENT_AUDIT.md)
- [Latest workflow improvement audit](https://github.com/mmihaylov94/dayflow/blob/90fa682c78ec104a09caa07f0f73280cbfcd7edc/docs/tasks/2026-12-04-workflow-audit-efficiency/verification.md)
- [Workflow project configuration contract](WORKFLOW_CONFIG_CONTRACT.md) and [configuration loader](CONFIG_LOADER.md) (loader implemented; consumed by task startup and resume only)
