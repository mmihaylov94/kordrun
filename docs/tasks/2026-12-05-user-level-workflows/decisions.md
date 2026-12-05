# Decisions

- Owner authorized user-level availability and the minimum portability needed to run Kordrun on itself.
- Move this bootstrap ahead of the complete config loader and plugin rollout; do not claim those stages complete.
- Bootstrap defaults: origin with its advertised default branch; docs/tasks; feat/ and bug/.
  Refuse new tasks with kordrun.config.json until the loader exists; never silently ignore policy.
- Keep existing .dayflow audit storage/schema names for compatibility. Rename via later migration.
- Install a local personal skills-directory plugin; source stays versioned in Kordrun. No npm publishing.
- Global hooks capture only explicitly bound Kordrun sessions. Existing collector settings/service stay unchanged.
- No credentials, permissions or global memory settings are rewritten. Native CLI launches are not required;
  users start fresh Claude/VS Code conversations. A skill cannot clear its own context.
