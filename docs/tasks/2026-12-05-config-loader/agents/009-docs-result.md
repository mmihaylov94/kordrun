# D009 docs updater (DRAFT) result (verbatim report)

---

# D009 docs updater (DRAFT, no files edited): proposed patch

Describes only delivered behaviour. Everything below was checked against `tools/workflow/config-loader.mjs`, `config-json.mjs`, `config-schema.mjs`, `config-defaults.v1.json`, `package.json`, the test names in `tests/config-*.test.mjs`, and the D004 and D007 implementer results. I did not run any tests.

Only these files are touched: README.md, AGENTS.md, CLAUDE.md, docs/CONFIG_LOADER.md (new), docs/WORKFLOW_CONFIG_CONTRACT.md, docs/workflow-config/VALIDATION_CASES.md, docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/USER_WORKFLOWS.md, docs/EXTRACTION.md. I did not touch the schema, plugin/**, templates/**, provenance/**, examples, docs/tasks/**, code or tests.

## Findings the coordinator should know (contradictions and uncertainty)

1. **Example (i) in contract section 11 stays internally inconsistent.** It uses `task:<prompt path>:/concurrency/max_active_agents = 3 exceeds ...`, which breaks the section 8 form. The loader emits `<source>:/concurrency/max_active_agents: 3 exceeds kordrun.config.json:/concurrency/max_active_agents = 2 (project); expected ≤ 2; fix lower the task value`. I only record this in "Implementation decisions" and leave the normative example text unchanged, as the assignment says. Tell me if you want the example edited in place.
2. **Stale plugin text (F-19)** is recorded as a known limitation and not fixed:
   - `tools/workflow/plugin-runtime.mjs:2` ("No configuration loader yet.")
   - `plugin-runtime.mjs:72` ("implement the configuration loader before starting a configured task")
   - `plugin/docs/WORKFLOW.md:4-5` ("finish the configuration loader")
   The bootstrap behaviour itself (refusing an active `kordrun.config.json`) is still correct.
3. **Plan versus code, minor.**
   - The plan said `symbolic-ref` is called "only when a task is given". The code calls it only when a valid task record was read and the remote, default-branch and protected-branch operands are valid. I documented the code.
   - Task-file `resolution.sources[].label` is the bare repository path (decision C-06). Diagnostics use the `task:<path>` prefix. Documented as such.
4. **macOS.** Host case-insensitivity is inferred from `path.sep` (`config-loader.mjs:37`). macOS is not supported: `platform.unsupported` is returned for any platform other than windows or linux, and macOS filesystem semantics were not considered.
5. **Not verified.** I did not read the test bodies for the group mapping in VALIDATION_CASES section 18, only test and row names. The mapping names test-name prefixes and files, not individual assertions. S-01 to S-06, P-01 to P-06, K-04 and G-01/G-02 are table-driven rows in `tests/config-loader.test.mjs`. K-01 sits near line 1950 of that file.
6. **Not contradicted.** The plan, the contract and the code agree on the schema keyword subset, the 8 thrown error codes, and the diagnostic order.

---

## Patch

The patch (sections 1–9: README.md, AGENTS.md, CLAUDE.md, docs/USER_WORKFLOWS.md,
docs/WORKFLOW_PLATFORM_ROADMAP.md, docs/EXTRACTION.md, docs/WORKFLOW_CONFIG_CONTRACT.md (status, table,
line 19, line 205, §13 intro/item 1/progress note, new §15 Implementation decisions),
docs/workflow-config/VALIDATION_CASES.md (banner, status line, new §18 coverage and deferrals) and the full
new docs/CONFIG_LOADER.md) was delivered verbatim in the agent's report. Coordinator note on storage: rather
than duplicate the ~400-line patch text here, the applied result is the authoritative record — the APPLY
resume (see later dispatch) is instructed to apply this exact patch with only the coordinator/review
corrections listed in its brief, and the final diff of those files is in the commit. Any difference
between this draft and the applied text is listed in the APPLY result.

End of patch (agent's closing note, verbatim): "Verify before applying: the README/AGENTS/CLAUDE old strings,
the contract line 5 clause edit, and the roadmap line 4 fragments are exact substrings of the current files
(I copied them from the reads above)."
