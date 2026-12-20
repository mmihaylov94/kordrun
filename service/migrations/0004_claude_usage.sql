-- Owner projection only. Never return raw event data, session keys or agent IDs.
-- A task predicate can reach tasks.id through the barrier. Resolve that task's
-- records once, independently of request volume and the activity event page.
CREATE VIEW {{schema}}.claude_request_usage WITH (security_barrier = true) AS
SELECT t.project_id, t.id AS task_id, usage.*
FROM {{schema}}.tasks t
CROSS JOIN LATERAL (
  -- A runtime ID often first appears in the result. Inspect all records, since
  -- the derived dispatches table retains only the first dispatch for a key.
  WITH calls AS (
    SELECT event->>'dispatch_id' AS key,
      min(event->>'worker_id') FILTER (WHERE event_type = 'dispatch') AS worker,
      min(event->>'role') FILTER (WHERE event_type = 'dispatch') AS role,
      array_agg(DISTINCT event->>'runtime_id') FILTER (WHERE event->>'runtime_id' IS NOT NULL) AS ids,
      count(*) FILTER (WHERE event_type = 'dispatch') = 1
        AND bool_and(event_type <> 'dispatch' OR (
          jsonb_typeof(event->'worker_id') = 'string' AND length(event->>'worker_id') > 0
          AND jsonb_typeof(event->'role') = 'string' AND NOT (event ? 'codex_profile')
        ) IS TRUE)
        AND bool_and(event->>'runtime_id' IS NULL OR (
          jsonb_typeof(event->'runtime_id') = 'string'
          AND event->>'runtime_id' COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$'
        )) AS valid
    FROM {{schema}}.records
    WHERE task_id = t.id AND event_type IN ('dispatch', 'result')
      AND jsonb_typeof(event->'dispatch_id') = 'string' AND length(event->>'dispatch_id') > 0
    GROUP BY event->>'dispatch_id'
  ), runtimes AS (
    -- Resumes of the same worker and role agree. A dispatch/result conflict
    -- invalidates BOTH runtime IDs, even if neither appears on any other call.
    SELECT id, CASE WHEN bool_and(valid AND cardinality(ids) = 1)
        AND count(DISTINCT worker) = 1 AND count(DISTINCT role) = 1 THEN min(role) END AS role
    FROM calls CROSS JOIN LATERAL unnest(ids) AS runtime(id)
    GROUP BY id
  ), evidence AS (
    SELECT r.raw, r.agent_type, r.observed_model, r.observed_effort,
      r.input_tokens, r.output_tokens, r.cache_read_tokens, r.cache_write_tokens, r.duration_ms,
      s.id IS NOT NULL AS bound,
      CASE WHEN jsonb_typeof(r.raw->'agent_id') = 'string'
        AND r.raw->>'agent_id' COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$'
        THEN r.raw->>'agent_id' END AS agent,
      coalesce(r.dispatch_key, d.dispatch_key) AS link,
      r.dispatch_id IS NULL OR (d.id IS NOT NULL AND
        (r.dispatch_key IS NULL OR d.dispatch_key = r.dispatch_key)) AS link_ok
    FROM {{schema}}.requests r
    LEFT JOIN {{schema}}.sessions s ON s.id = r.session_id AND s.task_id = t.id AND s.project_id = t.project_id
      AND s.session_key COLLATE "C" ~ '^[A-Za-z0-9][A-Za-z0-9._:-]{0,199}$'
      AND s.session_key NOT LIKE 'codex.%' AND jsonb_typeof(r.raw->'session_id') = 'string'
      AND s.session_key = r.raw->>'session_id'
    LEFT JOIN {{schema}}.dispatches d ON d.id = r.dispatch_id AND d.task_id = t.id
    WHERE r.task_id = t.id AND r.project_id = t.project_id
  ), classified AS (
    SELECT e.*,
      CASE
        WHEN agent IS NOT NULL OR c.key IS NOT NULL OR e.agent_type LIKE 'kordrun:%' THEN 'worker'
        WHEN raw->>'agent_id' IS NOT NULL OR raw->>'parent_agent_id' IS NOT NULL
          OR agent_type IS NOT NULL OR raw->>'agent_type' IS NOT NULL OR link IS NOT NULL OR NOT link_ok
          THEN 'unattributed'
        WHEN raw->>'query_source' = 'compact' THEN 'compaction'
        -- Normal sync uploads only explicitly bound Claude sessions. A missing
        -- or inconsistent session association never proves main-thread work.
        WHEN bound AND raw->>'query_source' COLLATE "C" ~ '^(sdk|repl_main_thread(:[A-Za-z0-9._:-]*)?)$'
          THEN 'coordinator'
        ELSE 'unattributed' END AS scope,
      CASE WHEN link_ok
          AND (raw->>'agent_id' IS NULL OR agent IS NOT NULL)
          AND (link IS NULL OR (c.valid AND coalesce(cardinality(c.ids), 0) <= 1
            AND (agent IS NULL OR agent = c.ids[1])))
          AND (rt.id IS NULL OR rt.role IS NOT NULL)
          AND (e.agent_type IS NULL OR e.agent_type = coalesce(rt.role, c.role, e.agent_type))
          AND (raw->>'agent_type' IS NULL OR raw->>'agent_type' = coalesce(rt.role, c.role, e.agent_type))
        THEN coalesce(rt.role, c.role, e.agent_type) END AS candidate
    FROM evidence e
    LEFT JOIN calls c ON c.key = e.link
    LEFT JOIN runtimes rt ON rt.id = coalesce(e.agent, c.ids[1])
  )
  SELECT scope,
    CASE WHEN scope <> 'worker' THEN scope
      WHEN candidate IN ('kordrun:planner', 'kordrun:plan-critic', 'kordrun:implementer',
        'kordrun:test-writer', 'kordrun:code-reviewer', 'kordrun:docs-updater', 'kordrun:bug-investigator')
        THEN candidate ELSE 'unknown_worker' END AS role,
    CASE WHEN observed_model IN ('opus','sonnet','haiku','fable') OR observed_model COLLATE "C" ~
      '^claude-([0-9]{1,2}([.-][0-9]{1,2})?-)?(opus|sonnet|haiku|fable)([.-][0-9]{1,2}){0,2}(-[0-9]{8})?$'
      THEN observed_model ELSE 'unknown' END AS model,
    CASE WHEN observed_effort IN ('low','medium','high','xhigh','max')
      THEN observed_effort ELSE 'unknown' END AS effort,
    input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms
  FROM classified
) AS usage;

REVOKE ALL ON {{schema}}.claude_request_usage FROM PUBLIC;
GRANT SELECT ON {{schema}}.claude_request_usage TO {{app_role}};
