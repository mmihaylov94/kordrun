# Live progress view of this task (new code, read-only)

Command: `node tools/workflow/plugin-runtime.mjs progress docs/tasks/2026-12-08-verification-reuse-stall-detection` (worktree code at snapshot S3, no `--record`, no lock), run by the coordinator while the reviewer gate dispatch D031 was open. Exit 0. The installed plugin runtime predates this change, so the worktree runtime was used. Output as printed:

```json
{
  "kind": "kordrun-progress",
  "schema_version": 1,
  "ok": true,
  "evaluated_at": "2026-12-08T22:45:19.529Z",
  "state": "active",
  "previous_recorded_state": null,
  "reason_code": "in-declared-wait",
  "reason": "Inside a declared agent wait (1 of 60 expected minutes).",
  "recovery_action": null,
  "phase": null,
  "open_wait": {
    "kind": "agent",
    "ref": "D031",
    "started_at": "2026-12-08T22:44:32.841Z",
    "implicit": true,
    "elapsed_ms": 46688,
    "expected_minutes": 60
  },
  "last_progress": {
    "sequence": null,
    "at": "2026-12-08T22:45:18.814Z",
    "source": "collector",
    "timestamp_source": "event"
  },
  "collector": "available",
  "thresholds": {
    "quiet_minutes": 10,
    "long_running_minutes": 15,
    "agent_long_running_minutes": 60,
    "stall_multiple": 3,
    "probable_stall_minutes": 45,
    "usage_limit_grace_minutes": 15,
    "ci_long_running_minutes": 30
  },
  "thresholds_source": {
    "quiet_minutes": "default",
    "long_running_minutes": "default",
    "agent_long_running_minutes": "default",
    "stall_multiple": "default",
    "probable_stall_minutes": "default",
    "usage_limit_grace_minutes": "default",
    "ci_long_running_minutes": "default"
  },
  "measures": {
    "elapsed_ms": 11332469,
    "wait_ms": 0,
    "declared_work_ms": 10896952,
    "observed_activity_ms": 435517,
    "unobserved_ms": 0
  },
  "recorded": [],
  "would_record": 1,
  "warnings": [],
  "notes": [
    "Kordrun does not stop processes. Collector absence is never evidence of a stall; hook times are receipt times."
  ]
}
```

Reading: `active` / `in-declared-wait` for the open agent wait D031 (implicit from a dispatch without a result). This task recorded no `progress` records, so `wait_ms` is 0: no user, CI or usage-limit waits were declared, and the time spent waiting for the user is counted in elapsed time but not separated. `declared_work_ms` is the union of work waits (here the implicit agent waits from dispatches without or before their result); `observed_activity_ms` is the time between consecutive observations (records and collector events) that are at most the quiet threshold apart, outside those waits (`progressMeasures` in tools/workflow/progress.mjs). These are the measures the evidence supports; they are not an independent time study.
