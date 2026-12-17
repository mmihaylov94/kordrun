// Dependency-free: SQL fragments shared by the review API and search, moved verbatim from review.mjs.

// Never offer config, raw record files, internal prompts or arbitrary attached files. Uses the document alias d.
export const VISIBLE = `(d.kind IN ('decision','review','verification','outcome','plan','clarification','agent-result','prompt')
  OR d.path ~ '(^|/)(decisions|verification|review|delivery|findings|follow-up)[.]md$')`;

/** The task ID of task alias t: task.json's id, else the first config-resolution record's task_id. q: quoted schema. */
export const taskIdentity = q => `COALESCE(CASE WHEN t.task_json->>'id' ~ '^[a-z0-9][a-z0-9-]{0,199}$' THEN t.task_json->>'id' END,
  (SELECT e.event->>'task_id' FROM ${q}.records e WHERE e.task_id = t.id AND e.event_type = 'config-resolution'
    AND e.event->>'task_id' ~ '^[a-z0-9][a-z0-9-]{0,199}$' ORDER BY e.sequence LIMIT 1))`;
