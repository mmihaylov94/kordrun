-- Apply once as schema owner after substituting quoted identifiers.
-- Dedicated non-member login only. No table-wide grants or default privileges.
GRANT USAGE ON SCHEMA {{schema}} TO {{dashboard_role}};
GRANT SELECT (id, key, repository_slug) ON {{schema}}.projects TO {{dashboard_role}};
GRANT SELECT (id, project_id, slug, workflow, created_at, task_json) ON {{schema}}.tasks TO {{dashboard_role}};
GRANT SELECT (task_id, received_at) ON {{schema}}.ingestion_batches TO {{dashboard_role}};
GRANT SELECT (task_id, sequence, recorded_at, event_type, event, evidence_revision_id)
  ON {{schema}}.records TO {{dashboard_role}};
GRANT SELECT (id, key) ON {{schema}}.follow_ups TO {{dashboard_role}};
GRANT SELECT (id, task_id, follow_up_id, path, kind) ON {{schema}}.documents TO {{dashboard_role}};
GRANT SELECT (id, document_id, revision, size, sha256_raw, sha256_utf8_lf, ingested_at, content)
  ON {{schema}}.document_revisions TO {{dashboard_role}};
GRANT SELECT (task_id, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms)
  ON {{schema}}.requests TO {{dashboard_role}};
GRANT SELECT (project_id, task_id, scope, role, model, effort,
              input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms)
  ON {{schema}}.claude_request_usage TO {{dashboard_role}};
