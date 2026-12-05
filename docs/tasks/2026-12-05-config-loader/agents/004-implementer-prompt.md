# D004 — implementer (new) — loader implementation

Task: docs/tasks/2026-12-05-config-loader (feature; branch feat/2026-12-05-config-loader; repo root
C:/Users/mmiha/Programming/kordrun). Role: kordrun:implementer. Runs in parallel with the test writer (D005).

## Plan (authoritative, read in this order)

1. agents/001-planner-result.md — plan revision 1 (sections still marked "unchanged" in rev 3 apply).
2. agents/003-planner-resume-result.md — plan revision 3; **section 4 is the settled interface** and the
   test writer codes against it. Do not change exported names, option shapes, result shapes, diagnostic
   object fields, codes, `detail` values, labels or the must-contain wording without reporting it.
3. plan.md "Revision 3" coordinator settlement (A-1…A-4, ownership change).
Specifications: docs/WORKFLOW_CONFIG_CONTRACT.md, docs/workflow-config/project-config.v1.schema.json,
docs/workflow-config/VALIDATION_CASES.md (consult as needed; the plan already maps them).

## Ownership (write only these)

- New: tools/workflow/config-json.mjs, tools/workflow/config-schema.mjs, tools/workflow/config-loader.mjs,
  tools/workflow/config-defaults.v1.json.
- package.json: add `tools/workflow/config-defaults.v1.json` to `files`; append
  `tests/config-json.test.mjs tests/config-loader.test.mjs tests/config-contract.test.mjs` to the `test`
  script. No other package.json change; no dependencies; keep `private: true`.
- docs/workflow-config/project-config.v1.schema.json: change **only** the two string values of the root
  `title` and root `$comment`, in place on their existing lines (no other byte changes, LF kept). New
  meaning: schema version 1, read by the configuration loader in tools/workflow/config-loader.mjs
  (documented in docs/CONFIG_LOADER.md); launcher, recorder and other consumers are not migrated. Keep the
  rest of the `$comment` (validator-rule sentence) accurate. Must not contain "not implemented".
- Off-limits: tests/**, plugin/**, templates/**, provenance/**, docs/workflow-config/examples/**, scripts/**,
  .github/**, existing tools/workflow/*.mjs, all other docs, docs/tasks/**.

## Constraints

- Node 22, ESM, no dependencies. Never execute configured commands; only the four allowlisted read-only git
  subcommands via the injectable adapter. Never read process.env/platform/cwd/homedir except the default
  adapter construction (AC-1 static scan). Do not import audit-store/agent-audit/collector/start-task/plugin-runtime.
- Invalid input → `{ok:false, config:null, resolution:null}`; success outputs plain objects, deep-frozen.
- Deterministic output; redaction per rev 3 §5.3; diagnostics format/order per rev 1 §5 + rev 3 §5.

## Verification you may run

Ad-hoc smoke checks only, using scratch scripts under
C:/Users/mmiha/AppData/Local/Temp/claude/s/675494600276/scratchpad (not committed). `node --check` on your
modules and `node tools/workflow/validate.mjs` are fine. Do **not** run `npm test`/`npm run check` or the
test writer's test files: the test writer and coordinator own shared checks.

## Report

Files changed, any interface deviation (with reason), decisions taken on points the plan left open,
smoke checks run (command + result), known gaps. No invented results.
