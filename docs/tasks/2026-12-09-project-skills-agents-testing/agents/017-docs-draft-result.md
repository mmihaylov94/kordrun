I found three documentation issues: the two known corrections, and a small gap in VALIDATION_CASES.md. Everything else matches the code. I edited no files. Patches 1–4 below give the exact old and new text.

I checked the docs against:
- `routing.mjs` and `dispatch-profile.mjs`;
- `task-record.mjs`: `enforceRouting`, `dispatchAgent` and the replay inheritance logic;
- `plugin-runtime.mjs`: the help text and the routing wiring;
- the specialist codes in `config-loader.mjs`;
- the test-writer default in `config-defaults.v1.json` and in `plugin/agents/test-writer.md`.

## Patch 1: `c:\Users\mmiha\Programming\kordrun\plugin\docs\WORKFLOW.md`

**1a.** The old text below is from lines 243-245.

Old:
```
dispatch as `builtin` with the reason. For a project agent, pass `--agent <name>` to dispatch-profile on a
new dispatch (it must be declared for the role, otherwise exit 2 `usage.agent`); on a resume the flag is
optional and must equal the anchor's agent (exit 2 `usage.agent-anchor`). Its output carries `agent` and
`agent_type: <name>`: call Agent
```
New:
```
dispatch as `builtin` with the reason. For a project agent, pass `--agent <name>` to dispatch-profile (it
must be declared for the role in the latest resolution, otherwise exit 2 `usage.agent`); `--agent
kordrun:<role>` names the built-in agent explicitly. Without `--agent` a new worker gets the built-in agent
and an existing worker keeps its anchor's agent (a resume is evaluated against the anchor's recorded
definition; later drift is advisory). A `--agent` that differs from the anchor's agent gives
`replacement-required` with a generated reason naming the old and new agent, and a blocked profile (exit 1)
takes precedence over a replacement. For a project agent the output carries `agent` and
`agent_type: <name>`: call Agent
```
The old text stops partway through a line, at "call Agent". Keep the original line break after "call Agent" when you apply the patch.

**1b.** The "absent" rule. Line 224 ends with "...a different selection"; line 225 starts with "needs a replacement. A follow-up reuses recorded selections the same way."

Old:
```
needs a replacement. A follow-up reuses recorded selections the same way.
```
New:
```
needs a replacement. A replacement that omits `agent` or `skills` inherits the worker's current values (restate
`agent` with the current hash when the inherited project agent's definition has changed); a new dispatch that
omits them means the built-in agent and no skills. A follow-up reuses recorded selections the same way.
```

## Patch 2: `c:\Users\mmiha\Programming\kordrun\plugin\docs\AUDIT.md`

**2a.** Lines 191-195.

Old:
```
Absent means the same for both dispatch fields. On a new or replacement dispatch, an absent `agent` means
the built-in role agent and an absent `skills` means none. On a resume, an absent field is inherited from
the worker's anchor (its latest new or replacement dispatch); a present field must canonically equal the
anchor's, and changing either needs a replacement. Stored events omit
absent keys, so records without the new fields keep their exact stored shape.
```
New:
```
Absent means the same for both dispatch fields. On a new dispatch, an absent `agent` means the built-in role
agent and an absent `skills` means none. On a resume or a replacement, an absent field is inherited from the
worker's current values (those of its anchor, the latest new or replacement dispatch). A resume's present
field must canonically equal the worker's, and changing either needs a replacement. A replacement states new
values: a `builtin` agent returns a specialist worker to the built-in agent, and `skills: []` clears the
skills. A replacement that inherits a project agent whose definition has changed since it was recorded
restates `agent` with the current hash. Stored events omit
absent keys, so records without the new fields keep their exact stored shape.
```

**2b.** Line 203. This clarifies which definition the profile evidence uses.

Old: `definition (the event's agent, or the anchor's on resume) instead of the built-in definition.`

New: `definition (the dispatch's effective agent, inherited on a replacement; the anchor's recorded definition on a resume) instead of the built-in definition.`

**2c.** Lines 213-214. The code checks the effective values, which include inherited ones.

Old: `- A new or replacement dispatch carrying a `project` agent or a non-empty `skills` that is recorded without`

New: `- A new or replacement dispatch whose effective agent is a `project` agent or whose effective skills are non-empty, recorded without`

Keep the next line ("the plugin runtime's repository checks is refused ...") as it is.

## Patch 3: `c:\Users\mmiha\Programming\kordrun\docs\USER_WORKFLOWS.md`

**3a.** The skills paragraph, lines 610-611.

Old:
```
it (recorded as worker-reported, not as proof). On resume and in follow-ups the recorded selection is
reused.
```
New:
```
it (recorded as worker-reported, not as proof). On resume and in follow-ups the recorded selection is
reused; a replacement that omits `agent` or `skills` inherits the worker's current ones, and a new worker
that omits them gets the built-in agent and no skills.
```

**3b.** The specialists paragraph, lines 634-636. Insert the new sentences after "Unconfigured projects always use the built-in agents."

Old: `Unconfigured projects always use the built-in agents. A specialist fills an existing`

New:
```
Unconfigured projects always use the built-in agents. To move an existing worker to another agent, or back
to the built-in, run dispatch-profile with `--agent <name>` or `--agent kordrun:<role>`; it returns
`replacement-required` with a generated reason. A specialist fills an existing
```

## Patch 4: `c:\Users\mmiha\Programming\kordrun\docs\workflow-config\VALIDATION_CASES.md`

Line 444, in the row "Specialist routing and dispatch-profile". The `--agent` cases now include replacement.

Old: `` `--agent` on new and resume ``

New: `` `--agent` on new, resume and replacement (`kordrun:<role>` explicit built-in; blocked takes precedence over replacement) ``

## Checked and correct

- **Contract section 17 and section 8.** They match the loader codes (`specialists.duplicate-agent`, `specialists.kordrun-prefix`, `specialists.independence`, `specialists.too-many-tags`) and the `task.forbidden-field` rule for `/agents/specialists`.
- **The `routing` command.** Its options and exit codes (0, 2, 3) match the code. `usage`, `usage.tags`, `usage.role`, `config-changed-unresolved` and `task-invalid` all exist in the code.
- **dispatch-profile.** It exits 0, 1, 2 or 3, and `usage.agent` is still used for an undeclared agent.
- **The `agent` key.** It is present only for project agents, as decision 004 item 2 says.
- **AGENTS.md and CLAUDE.md.** Both carry the same sentence: "Project skill selection ... fixture-tested only, no live acceptance".
- **Older runtimes.** The failure mode is stated in USER_WORKFLOWS (lines 653-655 and 782-786), WORKFLOW.md (lines 248-249) and AUDIT.md (line 89). The minimum runtime ("`runtime help` lists `routing`") is also stated.
- **The user guide.** It explains:
  - how to declare specialists;
  - how skills are selected;
  - that discovery is root-only;
  - that "path and purpose only" is not enforced;
  - the Sonnet/medium test-writer default, with the Dayflow `high` override;
  - the one-time cost for in-flight tasks.
- **Live acceptance.** No document claims it.

## Uncertainty and blockers

- The CLI help text at `plugin-runtime.mjs:1002-1004` says only "a resumed worker keeps its recorded agent". It is not wrong, but it does not mention `--agent kordrun:<role>` or replacement. It is code, not docs, and the tree is frozen, so I propose no patch.
- I did not re-derive the claim in USER_WORKFLOWS lines 647-651 that the next `resume` appends one `config-resolution` naming the `shared` source. I confirmed the default change to Sonnet/medium but did not trace the resolution-record behavior. The coordinator should confirm it against `tests/test-writer-routing.test.mjs`.
