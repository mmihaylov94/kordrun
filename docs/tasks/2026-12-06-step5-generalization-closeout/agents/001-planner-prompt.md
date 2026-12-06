Planner brief: DRAFT (task 2026-12-06-step5-generalization-closeout, feature workflow)

Task directory: docs/tasks/2026-12-06-step5-generalization-closeout/ in the Kordrun checkout
(c:/Users/mmiha/Programming/kordrun, branch feat/2026-12-06-step5-generalization-closeout from
origin/main 1a044c8, which includes PR #9). The exact user request is prompts/001.md in that task
directory: read it in full; it is authoritative. It asks for a SINGLE closeout of every remaining
roadmap step 5 item, split into parallel workstreams with clear ownership, plus a linked Dayflow PR.

This Kordrun repository has no kordrun.config.json, so this task is an unconfigured bootstrap task.

Read (only what is relevant): AGENTS.md; README.md; docs/WORKFLOW_PLATFORM_ROADMAP.md (step 5,
"Not delivered"); docs/WORKFLOW_CONFIG_CONTRACT.md (all sections, esp. 2, 4, 5, 6, 9, 10, 12, 13, 15);
docs/CONFIG_LOADER.md ("Machine-local input model", "Not delivered"); docs/workflow-config/
VALIDATION_CASES.md (sections 7, 8, 13, 15 E-xx, 17 AT-xx, 18 coverage); docs/workflow-config/examples/
dayflow.example.json; docs/USER_WORKFLOWS.md; docs/AGENT_AUDIT.md; docs/CI.md; plugin/docs/
{WORKFLOW,AUDIT,FOLLOW_UP,OUTCOMES}.md; plugin/skills/*/SKILL.md; tools/workflow/*.mjs (start-task.mjs,
validate.mjs, project-context.mjs, plugin-runtime.mjs, config-loader.mjs, agent-audit.mjs,
audit-store.mjs, collector.mjs, collector-windows.mjs, claude-settings.mjs, ci-readiness.mjs,
verification.mjs, delivery.mjs, dispatch-profile.mjs, task-record.mjs); tests/ and
tools/workflow/*.test.mjs; package.json and the pack/relocated-artifact tests. The previous slice's
plan for style and precedent: docs/tasks/2026-12-06-configuration-aware-agent-profiles/plan.md and
decisions.md.

Facts the coordinator has established (verify against code where it matters):
- plugin-runtime.mjs hasLegacyHooks()/requireUnmigratedHooksAbsent() refuses task entry and binding
  in any project whose committed .claude/settings.json(.local) hooks mention agent-audit.mjs, and
  suppresses Kordrun hook capture there. Dayflow (c:/Users/mmiha/Programming/Dayflow, origin/main
  2885467) still has those legacy hooks and its own copy of tools/workflow/{start-task,validate,
  agent-audit,collector,...}.mjs. So a Dayflow startup/resume through the Kordrun candidate is refused
  today unless something changes. Treat this as a likely material decision for the user.
- The current runtime and collector store is `.dayflow/agent-audit` (project) and
  %LOCALAPPDATA%\Dayflow\agent-audit / $XDG_DATA_HOME/dayflow/agent-audit (user); env vars
  DAYFLOW_AUDIT_HOME, DAYFLOW_COLLECTOR_HOME; scheduled task / service names and port 4320 in
  collector*.mjs. The real Dayflow collector on this machine is live and must not be replaced,
  restarted or duplicated (CLAUDE.md: do not replace the working Dayflow collector).
- A separate read-only agent is surveying the CURRENT Dayflow origin/main against the Dayflow example
  config (E-01..E-10, commands, cwd, CI names, docs, agent frontmatter, gradle wrapper paths, legacy
  hooks). Its findings will be passed to you at finalization; mark Dayflow-dependent details provisional.
- The Dayflow work will happen in a separate worktree c:/Users/mmiha/Programming/dayflow-kordrun-config
  on branch feat/2026-12-06-kordrun-config (from origin/main 2885467). The main Dayflow checkout is on
  someone's in-progress branch and must not be touched.
- Concurrency limits: at most 3 active agents and 2 implementers; writers must have disjoint file
  ownership; one check runner per stable snapshot. Hosted CI for Kordrun is Linux + Windows tooling
  checks; Dayflow requires Android checks + Workflow tooling checks (Linux/Windows).

Deliver a DRAFT plan as your result (do not write files) containing:
1. A step 5 closeout checklist: every open step 5 item (roadmap "Not delivered", contract section 13
   items 2/3/5, CONFIG_LOADER "Not delivered", VALIDATION_CASES deferred rows incl. V-07, A-03,
   A-04, AT-03, AT-06, AT-09, AT-15, E-01..E-10, CI inventory gap) mapped to an implementation and a
   concrete acceptance check (test name/file or live check), and whether it is fixture or live.
2. Goal and explicit exclusions (packaging step 6/7, permissions step 8, service install/upgrade step 9,
   second-project pilot step 10, PostgreSQL/vector steps 11-17, npm publication).
3. Design per workstream, with interfaces settled enough for parallel work:
   (a) legacy start-task CLI and validate.mjs profiles on the shared loader/runtime (what reuse; what
       stays legacy-compatible; custom tasks.root; unconfigured behaviour; invalid refusal);
   (b) user-instruction override persistence: record format (evidence ref to the original instruction
       file, provenance, supersession history), how the runtime accepts them (a new runtime command or
       record event? never coordinator-written config-resolution), application at start and resume via
       loader task.overrides, enforcement of caps/model/effort/extra_verification/local-commit, fixed
       identity, how verify/delivery-context/ci-readiness/dispatch-profile consume the overrides, and
       how local-commit delivery is shown never to push or open a PR;
   (c) CI workflow inventory from .github/workflows at the intended commit (git show <sha>:path, no
       YAML dependency? minimal safe parser scope), explicit audited applicability decisions for
       undeterminable triggers/dynamic matrices, missing/ambiguous evidence keeps readiness unverified;
       integration with ci-readiness;
   (d) machine-local resolution: the minimal file (location per OS, format, keys), precedence flag >
       env > file > default, KORDRUN_* canonical vars with DAYFLOW_* fallback (and conflict rule when
       both set), wiring into agent-audit/audit-store/collector/runtime and the Claude executable
       consumer, redaction in evidence and diagnostics;
   (e) Kordrun rename: canonical paths (.kordrun store? user data dir?), commands, env vars, service
       identifiers; legacy compatibility (DAYFLOW_* read, old entry points, existing .dayflow store and
       %LOCALAPPDATA%\Dayflow data still read) WITHOUT splitting capture across stores or starting a
       second collector; upgrade preserving historical audits; installer/live-service upgrade deferred;
   (f) PR #9 profile behaviour preserved (regression tests);
   (g) Dayflow activation: config content, branch, what must be true before it lands, how the legacy
       hook refusal is handled (list options with trade-offs), isolated test with the exact candidate
       artifact (pack:local or plugin dir relocated to a temp dir), real Gradle wrapper paths, one
       configured workflow startup->resume->verify->delivery-context->report, preserving Dayflow
       history; PR dependency and merge order.
4. Workstream split with owners and DISJOINT file ownership (max 2 implementers + 1 test writer at a
   time), sequencing/join points, and which shared files (e.g. plugin-runtime.mjs) need one owner.
5. Verification plan: scoped checks per workstream, the full stable check (npm run check, pack:local,
   relocated artifact), Linux coverage (hosted CI; note whether local WSL/Linux is available is unknown),
   Windows, Dayflow live checks (Gradle wrapper via PowerShell and Git Bash), fixture vs live labels.
6. A compact list of MATERIAL questions for the user (one batch), each with options and your
   recommendation. Only ask what changes the design; propose defaults for everything else.
7. Risks and contract conflicts that must be raised with the user before an item is called closed.
Keep it concise and concrete; cite file:line where it matters.
