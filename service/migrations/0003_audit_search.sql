-- Kordrun central audit store, migration 0003: the project-scoped search index.
-- Derived, rebuildable search index (not evidence): deliberately not append-only; app role SELECT/INSERT only.
-- Rows carry index_version; queries read only the current version, so a version bump hides old rows until a rebuild.
-- The operator commands (search-index prune, reset, uninstall) delete rows as the migrator. No evidence table is changed.
-- search_chunks.role: 'chunk' (an ordinary chunk), 'parent' (a chunk whose vector reached PostgreSQL's position limit, kept
-- whole for word-level matching) or 'piece' (an exact-position piece of the parent chunk numbered `parent`).
CREATE TEXT SEARCH CONFIGURATION {{schema}}.kordrun_search (COPY = pg_catalog.english);
ALTER TEXT SEARCH CONFIGURATION {{schema}}.kordrun_search ALTER MAPPING FOR word, hword, hword_part WITH pg_catalog.simple;

CREATE TABLE {{schema}}.search_items (
  index_version integer NOT NULL CONSTRAINT search_items_version CHECK (index_version >= 1),
  source text NOT NULL CONSTRAINT search_items_source CHECK (source IN ('document','record')),
  item_id uuid NOT NULL,
  revision_id uuid NULL REFERENCES {{schema}}.document_revisions (id),
  record_id uuid NULL REFERENCES {{schema}}.records (id),
  project_id uuid NOT NULL REFERENCES {{schema}}.projects (id),
  task_id uuid NOT NULL REFERENCES {{schema}}.tasks (id),
  status text NOT NULL CONSTRAINT search_items_status CHECK (status IN ('indexed','skipped')),
  reason text NULL CONSTRAINT search_items_reason CHECK ((status = 'indexed' AND reason IS NULL) OR (status = 'skipped' AND reason IN ('non-utf8','nul-byte'))),
  chunks integer NOT NULL CHECK (chunks >= 0), text_chars integer NOT NULL CHECK (text_chars >= 0),
  indexed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT search_items_ref CHECK ((source = 'document' AND revision_id = item_id AND record_id IS NULL)
                                  OR (source = 'record' AND record_id = item_id AND revision_id IS NULL)),
  PRIMARY KEY (index_version, source, item_id));
CREATE INDEX search_items_project_idx ON {{schema}}.search_items (project_id, index_version, indexed_at);

CREATE TABLE {{schema}}.search_failures (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  index_version integer NOT NULL, source text NOT NULL CHECK (source IN ('document','record')), item_id uuid NOT NULL,
  project_id uuid NOT NULL REFERENCES {{schema}}.projects (id), attempt_id uuid NOT NULL,
  code text NOT NULL CHECK (code IN ('transform-timeout','transform-error','limit-exceeded','timeout','db-error')),
  failed_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT search_failures_attempt_unique UNIQUE (index_version, source, item_id, attempt_id));

CREATE TABLE {{schema}}.search_chunks (
  index_version integer NOT NULL, source text NOT NULL CHECK (source IN ('document','record')), item_id uuid NOT NULL,
  chunk integer NOT NULL CHECK (chunk >= 0),
  revision_id uuid NULL REFERENCES {{schema}}.document_revisions (id), record_id uuid NULL REFERENCES {{schema}}.records (id),
  project_id uuid NOT NULL, task_id uuid NOT NULL,
  start_offset integer NOT NULL CHECK (start_offset >= 0),
  start_boundary boolean NOT NULL, end_boundary boolean NOT NULL,
  body text NOT NULL, norm text NOT NULL, fts tsvector NOT NULL, lit tsvector NOT NULL,
  role text NOT NULL DEFAULT 'chunk' CONSTRAINT search_chunks_role CHECK (role IN ('chunk','parent','piece')),
  parent integer NULL,
  CONSTRAINT search_chunks_parent CHECK ((role = 'piece') = (parent IS NOT NULL)),
  CONSTRAINT search_chunks_ref CHECK ((source = 'document' AND revision_id = item_id AND record_id IS NULL)
                                   OR (source = 'record' AND record_id = item_id AND revision_id IS NULL)),
  PRIMARY KEY (index_version, source, item_id, chunk));
CREATE INDEX search_chunks_fts_idx ON {{schema}}.search_chunks USING gin (fts);
CREATE INDEX search_chunks_lit_idx ON {{schema}}.search_chunks USING gin (lit);
CREATE INDEX search_chunks_scope_idx ON {{schema}}.search_chunks (project_id, index_version, task_id);

REVOKE ALL ON {{schema}}.search_items, {{schema}}.search_failures, {{schema}}.search_chunks FROM PUBLIC;
GRANT SELECT, INSERT ON {{schema}}.search_items, {{schema}}.search_failures, {{schema}}.search_chunks TO {{app_role}};
