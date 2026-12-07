Repair round 3, authorized by the owner (clarifications.md C6), narrowly limited to the final review's SF-1
(agents/030-reviewer-final-result.md). Change nothing else.

Problem: `writeNewEvidence` (tools/workflow/task-record.mjs:883-905), used by `appendConfigResolution` and
`appendTaskOverride`, sets aside an unreferenced `config/NNN-resolution.json` whose bytes differ. Two runtime processes
on the same task can race: A writes evidence N, B sets it aside and writes its own, A's record N then hashes bytes that
are no longer on disk, and the task audit stops verifying.

Required:
- An exclusive per-task lock taken with an atomic create (`wx`, inside the task directory, for example
  `<task>/.kordrun-write.lock`, or another location you justify) around the whole evidence-plus-record write in both
  writers. A second writer that finds the lock refuses with a clear message (naming the task, telling the user another
  Kordrun command is running on it, and how to recover if it is stale) and changes nothing; no waiting loops that can
  hang a hook. Release the lock in `finally`.
- A lock left by a killed process must not block forever: treat it as stale only by a rule you can justify (for
  example the recorded PID is not alive on this host, or an age bound), and report when a stale lock is taken over.
  Never delete or rewrite evidence or records to recover.
- The lock file must not be picked up by the recorder, fingerprint, report or commit flows as task evidence (check the
  `.gitignore`/exclude handling, the recorder's file listing and `fingerprintExclude`), and must never be committed.
- The set-aside behaviour for a genuinely orphaned file (single writer killed) stays as in round 2.
- Tests in tests/override-runtime.test.mjs: two writers on the same task (deterministic, for example by holding the
  lock in a child process or by a preload hook between the evidence and record writes) gives one success and one
  refusal with the audit still verifying; a stale lock is taken over; OV-22 still passes.

Ownership: tools/workflow/task-record.mjs, tools/workflow/plugin-runtime.mjs (messages only, if needed),
tests/override-runtime.test.mjs, and plugin/docs/AUDIT.md / plugin/docs/WORKFLOW.md for one sentence each on the lock.
Scoped tests only (override-runtime, config-runtime, plugin, verification); no commit or push. Report the design, per
change file:line, the scoped commands with counts, and anything not done.
