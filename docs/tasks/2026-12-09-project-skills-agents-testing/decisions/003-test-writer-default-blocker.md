# Decision 003: unblocking the shared test-writer default (coordinator)

Input: B's blocker in agents/010-impl-b-result.md. Lowering the shared test-writer effort to medium makes
`npm run validate`, DE-02, VP-* and HR-02..04 fail.

The request is explicit: "Use Sonnet at medium effort as the routine default and preserve project
overrides for harder work." The coordinator decides as follows. The user was not asked: the decision
follows directly from that sentence, and it avoids editing the inactive imported templates.

1. Shared default and plugin definition: test-writer is sonnet/medium (config-defaults.v1.json,
   plugin/agents/test-writer.md).
2. Dayflow keeps `effort: high` as an explicit project override. Its example configuration
   (docs/workflow-config/examples/dayflow.example.json) already states sonnet/high/60 for test-writer.
   That now becomes a deliberate deviation from the shared defaults, and it is the "project override for
   harder work" the request preserves.
3. The inactive templates under templates/dayflow/.claude stay unchanged (AGENTS.md: inactive source
   material; preserve provenance). `npm run validate` checks those templates against the Dayflow
   example's effective profiles, because they are Dayflow's definitions, instead of against the shared
   defaults. validatorProfiles(root) keeps its documented behaviour for any root: config if present,
   otherwise shared defaults. Only the repository's own template validation entry point selects the
   example profiles.
4. DE-02 changes from "all equal" to explicit equalities plus one asserted deviation:
   - example == template definitions == validator table with the example as the configuration;
   - shared defaults == plugin definitions == validator table without a configuration;
   - example and shared differ exactly in test-writer effort (high vs medium).
   No other deviation is allowed.
5. HR-02..04 (historical-resume): the fixture is not edited. The tests assert the actual new behaviour:
   the first resume after the shared-defaults change appends one config-resolution with
   changed_sources ["shared"], and a second resume is unchanged. The one-time cost was accepted in
   plan Q3 and is documented in USER_WORKFLOWS (in-flight configured tasks: one shared resolution, a
   test-writer worker needs a replacement, verification evidence becomes stale). Owner: A2 (its file).
6. B also aligns README.md and AGENTS.md with CLAUDE.md on the recorded live Dayflow pilot (F001), a
   pre-existing inconsistency B reported. One sentence, no new claims.
