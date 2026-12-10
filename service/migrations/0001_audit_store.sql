-- Kordrun central audit store, migration 0001.
-- Template placeholders {{schema}} and {{app_role}} are substituted as double-quoted identifiers by the migrate command.
-- The checksum (sha256-utf8-lf-v1) covers this template, never the substituted text. Requires PostgreSQL 13 or later.
-- The migrator owns every object. The app role gets USAGE on the schema, SELECT everywhere, INSERT on ingestion tables only,
-- and no UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER or CREATE. Triggers keep every data table append-only, for the
-- migrator too; a later migration may change that deliberately.

CREATE SCHEMA IF NOT EXISTS {{schema}};
REVOKE ALL ON SCHEMA {{schema}} FROM PUBLIC;
GRANT USAGE ON SCHEMA {{schema}} TO {{app_role}};

CREATE FUNCTION {{schema}}.append_only() RETURNS trigger LANGUAGE plpgsql AS $fn$
BEGIN
  RAISE EXCEPTION USING ERRCODE = 'P0001', MESSAGE = 'kordrun audit evidence is append-only';
END
$fn$;
REVOKE ALL ON FUNCTION {{schema}}.append_only() FROM PUBLIC;

CREATE TABLE {{schema}}.projects (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  key text NOT NULL CONSTRAINT projects_key_format CHECK (key ~ '^[a-z0-9]+(-[a-z0-9]+)*$' AND length(key) <= 100),
  repository_slug text NULL CONSTRAINT projects_repository_format CHECK (repository_slug IS NULL OR repository_slug ~ '^[A-Za-z0-9_.-]+/[A-Za-z0-9_.-]+$'),
  created_at timestamptz NOT NULL DEFAULT now(),
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_key_unique UNIQUE (key)
);

CREATE TABLE {{schema}}.api_credentials (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL CONSTRAINT api_credentials_project_fk REFERENCES {{schema}}.projects (id),
  key_id text NOT NULL CONSTRAINT api_credentials_key_id_format CHECK (key_id ~ '^[0-9a-f]{16}$'),
  secret_sha256 text NOT NULL CONSTRAINT api_credentials_secret_format CHECK (secret_sha256 ~ '^[0-9a-f]{64}$'),
  label text NOT NULL CONSTRAINT api_credentials_label_length CHECK (length(label) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by text NOT NULL DEFAULT current_user,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT api_credentials_key_id_unique UNIQUE (key_id)
);

CREATE TABLE {{schema}}.api_credential_revocations (
  credential_id uuid PRIMARY KEY CONSTRAINT api_credential_revocations_credential_fk REFERENCES {{schema}}.api_credentials (id),
  revoked_at timestamptz NOT NULL DEFAULT now(),
  reason text NOT NULL CONSTRAINT api_credential_revocations_reason_length CHECK (length(reason) BETWEEN 1 AND 400),
  revoked_by text NOT NULL DEFAULT current_user,
  ingested_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE {{schema}}.machines (
  id uuid PRIMARY KEY,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  ingested_at timestamptz NOT NULL DEFAULT now()
);

-- Item rows reference their batch; the batch row is inserted last in the same transaction.
CREATE TABLE {{schema}}.ingestion_batches (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL CONSTRAINT ingestion_batches_project_fk REFERENCES {{schema}}.projects (id),
  credential_id uuid NOT NULL CONSTRAINT ingestion_batches_credential_fk REFERENCES {{schema}}.api_credentials (id),
  machine_id uuid NOT NULL CONSTRAINT ingestion_batches_machine_fk REFERENCES {{schema}}.machines (id),
  task_id uuid NOT NULL,
  idempotency_key text NOT NULL CONSTRAINT ingestion_batches_key_format CHECK (idempotency_key ~ '^[0-9a-f]{64}$'),
  request_sha256 text NOT NULL CONSTRAINT ingestion_batches_request_format CHECK (request_sha256 ~ '^[0-9a-f]{64}$'),
  item_count integer NOT NULL CONSTRAINT ingestion_batches_item_count CHECK (item_count >= 0),
  received_at timestamptz NOT NULL DEFAULT now(),
  result jsonb NOT NULL,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ingestion_batches_idempotency_unique UNIQUE (project_id, idempotency_key)
);

CREATE TABLE {{schema}}.tasks (
  id uuid PRIMARY KEY,
  project_id uuid NOT NULL CONSTRAINT tasks_project_fk REFERENCES {{schema}}.projects (id),
  slug text NOT NULL CONSTRAINT tasks_slug_format CHECK (slug ~ '^[a-z0-9][a-z0-9-]*$' AND length(slug) <= 120),
  workflow text NOT NULL CONSTRAINT tasks_workflow_values CHECK (workflow IN ('feature', 'bug')),
  branch text NULL,
  tasks_root text NOT NULL,
  created_at timestamptz NULL,
  origin_machine_id uuid NULL CONSTRAINT tasks_origin_machine_fk REFERENCES {{schema}}.machines (id),
  task_json jsonb NULL,
  batch_id uuid NULL CONSTRAINT tasks_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now()
);
-- Slugs are not unique: a slug may be reused by tasks started on different dates. The audit ID is the identity.
CREATE INDEX tasks_project_slug_idx ON {{schema}}.tasks (project_id, slug);
ALTER TABLE {{schema}}.ingestion_batches ADD CONSTRAINT ingestion_batches_task_fk FOREIGN KEY (task_id) REFERENCES {{schema}}.tasks (id) DEFERRABLE INITIALLY DEFERRED;

CREATE TABLE {{schema}}.follow_ups (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL CONSTRAINT follow_ups_task_fk REFERENCES {{schema}}.tasks (id),
  key text NOT NULL CONSTRAINT follow_ups_key_format CHECK (key ~ '^F[0-9]{3,6}$'),
  opened_at timestamptz NULL,
  batch_id uuid NULL CONSTRAINT follow_ups_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT follow_ups_task_key_unique UNIQUE (task_id, key)
);

CREATE TABLE {{schema}}.sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL CONSTRAINT sessions_project_fk REFERENCES {{schema}}.projects (id),
  task_id uuid NULL CONSTRAINT sessions_task_fk REFERENCES {{schema}}.tasks (id),
  session_key text NOT NULL CONSTRAINT sessions_key_length CHECK (length(session_key) BETWEEN 1 AND 200),
  machine_id uuid NULL CONSTRAINT sessions_machine_fk REFERENCES {{schema}}.machines (id),
  batch_id uuid NULL CONSTRAINT sessions_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT sessions_project_key_unique UNIQUE (project_id, session_key)
);

CREATE TABLE {{schema}}.workers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL CONSTRAINT workers_task_fk REFERENCES {{schema}}.tasks (id),
  worker_key text NOT NULL,
  role text NOT NULL,
  agent text NULL,
  batch_id uuid NOT NULL CONSTRAINT workers_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT workers_task_key_unique UNIQUE (task_id, worker_key)
);

CREATE TABLE {{schema}}.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL CONSTRAINT documents_task_fk REFERENCES {{schema}}.tasks (id),
  follow_up_id uuid NULL CONSTRAINT documents_follow_up_fk REFERENCES {{schema}}.follow_ups (id),
  path text NOT NULL CONSTRAINT documents_path_length CHECK (length(path) BETWEEN 1 AND 1024),
  kind text NOT NULL,
  batch_id uuid NOT NULL CONSTRAINT documents_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT documents_task_path_unique UNIQUE (task_id, path)
);

CREATE TABLE {{schema}}.document_revisions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  document_id uuid NOT NULL CONSTRAINT document_revisions_document_fk REFERENCES {{schema}}.documents (id),
  revision integer NOT NULL CONSTRAINT document_revisions_revision_positive CHECK (revision >= 1),
  content bytea NOT NULL,
  size integer NOT NULL CONSTRAINT document_revisions_size_matches CHECK (size = octet_length(content) AND size <= 2097152),
  sha256_raw text NOT NULL CONSTRAINT document_revisions_sha256_format CHECK (sha256_raw ~ '^[0-9a-f]{64}$'),
  sha256_utf8_lf text NULL CONSTRAINT document_revisions_sha256_lf_format CHECK (sha256_utf8_lf IS NULL OR sha256_utf8_lf ~ '^[0-9a-f]{64}$'),
  captured_at timestamptz NULL,
  correction_of uuid NULL CONSTRAINT document_revisions_correction_fk REFERENCES {{schema}}.document_revisions (id),
  reason text NULL,
  batch_id uuid NOT NULL CONSTRAINT document_revisions_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT document_revisions_document_revision_unique UNIQUE (document_id, revision)
);
CREATE INDEX document_revisions_lf_idx ON {{schema}}.document_revisions (document_id, sha256_utf8_lf);

CREATE TABLE {{schema}}.records (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL CONSTRAINT records_task_fk REFERENCES {{schema}}.tasks (id),
  follow_up_id uuid NULL CONSTRAINT records_follow_up_fk REFERENCES {{schema}}.follow_ups (id),
  sequence integer NOT NULL CONSTRAINT records_sequence_positive CHECK (sequence >= 1),
  event_type text NOT NULL,
  event jsonb NOT NULL,
  recorded_at timestamptz NOT NULL,
  event_time timestamptz NULL,
  evidence jsonb NULL,
  evidence_revision_id uuid NULL CONSTRAINT records_evidence_revision_fk REFERENCES {{schema}}.document_revisions (id),
  source_revision_id uuid NOT NULL CONSTRAINT records_source_revision_fk REFERENCES {{schema}}.document_revisions (id),
  batch_id uuid NOT NULL CONSTRAINT records_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT records_task_sequence_unique UNIQUE (task_id, sequence)
);

CREATE TABLE {{schema}}.dispatches (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  task_id uuid NOT NULL CONSTRAINT dispatches_task_fk REFERENCES {{schema}}.tasks (id),
  follow_up_id uuid NULL CONSTRAINT dispatches_follow_up_fk REFERENCES {{schema}}.follow_ups (id),
  worker_id uuid NOT NULL CONSTRAINT dispatches_worker_fk REFERENCES {{schema}}.workers (id),
  dispatch_key text NOT NULL,
  mode text NOT NULL,
  role text NOT NULL,
  runtime_id text NULL,
  configured_model text NULL,
  configured_effort text NULL,
  requested_model text NULL,
  requested_effort text NULL,
  observed_model text NULL,
  observed_effort text NULL,
  record_id uuid NOT NULL CONSTRAINT dispatches_record_fk REFERENCES {{schema}}.records (id),
  batch_id uuid NOT NULL CONSTRAINT dispatches_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT dispatches_task_key_unique UNIQUE (task_id, dispatch_key)
);

CREATE TABLE {{schema}}.requests (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  project_id uuid NOT NULL CONSTRAINT requests_project_fk REFERENCES {{schema}}.projects (id),
  task_id uuid NULL CONSTRAINT requests_task_fk REFERENCES {{schema}}.tasks (id),
  session_id uuid NULL CONSTRAINT requests_session_fk REFERENCES {{schema}}.sessions (id),
  dispatch_id uuid NULL CONSTRAINT requests_dispatch_fk REFERENCES {{schema}}.dispatches (id),
  source_key text NOT NULL CONSTRAINT requests_source_key_format CHECK (source_key ~ '^[0-9a-f]{64}$'),
  event_time timestamptz NULL,
  recorded_at timestamptz NULL,
  agent_type text NULL,
  dispatch_key text NULL,
  configured_model text NULL,
  configured_effort text NULL,
  requested_model text NULL,
  requested_effort text NULL,
  observed_model text NULL,
  observed_effort text NULL,
  input_tokens bigint NULL CONSTRAINT requests_input_tokens_nonnegative CHECK (input_tokens >= 0),
  output_tokens bigint NULL CONSTRAINT requests_output_tokens_nonnegative CHECK (output_tokens >= 0),
  cache_read_tokens bigint NULL CONSTRAINT requests_cache_read_tokens_nonnegative CHECK (cache_read_tokens >= 0),
  cache_write_tokens bigint NULL CONSTRAINT requests_cache_write_tokens_nonnegative CHECK (cache_write_tokens >= 0),
  duration_ms bigint NULL CONSTRAINT requests_duration_nonnegative CHECK (duration_ms >= 0),
  raw jsonb NULL,
  batch_id uuid NOT NULL CONSTRAINT requests_batch_fk REFERENCES {{schema}}.ingestion_batches (id) DEFERRABLE INITIALLY DEFERRED,
  ingested_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT requests_project_source_unique UNIQUE (project_id, source_key)
);
CREATE INDEX requests_task_idx ON {{schema}}.requests (task_id);

-- Append-only triggers on every data table (schema_migrations is written only by the migrate command).
CREATE TRIGGER projects_append_only BEFORE UPDATE OR DELETE ON {{schema}}.projects FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER projects_no_truncate BEFORE TRUNCATE ON {{schema}}.projects FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER api_credentials_append_only BEFORE UPDATE OR DELETE ON {{schema}}.api_credentials FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER api_credentials_no_truncate BEFORE TRUNCATE ON {{schema}}.api_credentials FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER api_credential_revocations_append_only BEFORE UPDATE OR DELETE ON {{schema}}.api_credential_revocations FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER api_credential_revocations_no_truncate BEFORE TRUNCATE ON {{schema}}.api_credential_revocations FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER machines_append_only BEFORE UPDATE OR DELETE ON {{schema}}.machines FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER machines_no_truncate BEFORE TRUNCATE ON {{schema}}.machines FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER ingestion_batches_append_only BEFORE UPDATE OR DELETE ON {{schema}}.ingestion_batches FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER ingestion_batches_no_truncate BEFORE TRUNCATE ON {{schema}}.ingestion_batches FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER tasks_append_only BEFORE UPDATE OR DELETE ON {{schema}}.tasks FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER tasks_no_truncate BEFORE TRUNCATE ON {{schema}}.tasks FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER follow_ups_append_only BEFORE UPDATE OR DELETE ON {{schema}}.follow_ups FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER follow_ups_no_truncate BEFORE TRUNCATE ON {{schema}}.follow_ups FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER sessions_append_only BEFORE UPDATE OR DELETE ON {{schema}}.sessions FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER sessions_no_truncate BEFORE TRUNCATE ON {{schema}}.sessions FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER workers_append_only BEFORE UPDATE OR DELETE ON {{schema}}.workers FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER workers_no_truncate BEFORE TRUNCATE ON {{schema}}.workers FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER documents_append_only BEFORE UPDATE OR DELETE ON {{schema}}.documents FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER documents_no_truncate BEFORE TRUNCATE ON {{schema}}.documents FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER document_revisions_append_only BEFORE UPDATE OR DELETE ON {{schema}}.document_revisions FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER document_revisions_no_truncate BEFORE TRUNCATE ON {{schema}}.document_revisions FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER records_append_only BEFORE UPDATE OR DELETE ON {{schema}}.records FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER records_no_truncate BEFORE TRUNCATE ON {{schema}}.records FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER dispatches_append_only BEFORE UPDATE OR DELETE ON {{schema}}.dispatches FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER dispatches_no_truncate BEFORE TRUNCATE ON {{schema}}.dispatches FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER requests_append_only BEFORE UPDATE OR DELETE ON {{schema}}.requests FOR EACH ROW EXECUTE FUNCTION {{schema}}.append_only();
CREATE TRIGGER requests_no_truncate BEFORE TRUNCATE ON {{schema}}.requests FOR EACH STATEMENT EXECUTE FUNCTION {{schema}}.append_only();

-- Grants: credential and project tables are read-only for the app role, so a compromised service cannot mint credentials.
REVOKE ALL ON ALL TABLES IN SCHEMA {{schema}} FROM PUBLIC;
GRANT SELECT ON {{schema}}.schema_migrations, {{schema}}.projects, {{schema}}.api_credentials, {{schema}}.api_credential_revocations TO {{app_role}};
GRANT SELECT, INSERT ON {{schema}}.machines, {{schema}}.ingestion_batches, {{schema}}.tasks, {{schema}}.follow_ups, {{schema}}.sessions,
  {{schema}}.workers, {{schema}}.documents, {{schema}}.document_revisions, {{schema}}.records, {{schema}}.dispatches, {{schema}}.requests
  TO {{app_role}};
