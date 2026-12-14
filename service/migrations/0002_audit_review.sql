-- Existing project keys retain the original sync permissions. A reviewer can only use the review API.
ALTER TABLE {{schema}}.api_credentials
  ADD COLUMN scope text NOT NULL DEFAULT 'sync'
  CONSTRAINT api_credentials_scope CHECK (scope IN ('sync', 'audit:read'));

CREATE INDEX records_delivery_pr_idx ON {{schema}}.records
  (lower(event->>'pr_url'), task_id, sequence DESC)
  WHERE event_type = 'delivery' AND length(event->>'pr_url') <= 400;
CREATE INDEX records_delivery_head_idx ON {{schema}}.records
  (lower(event->>'head_sha'), task_id)
  WHERE event_type = 'delivery' AND length(event->>'head_sha') <= 64;
