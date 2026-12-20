-- Offline downgrade to schema 3 only. Replace {{schema}} with the quoted
-- audit schema identifier. Run as the schema owner after verifying checksums.
DO $rollback$
DECLARE
  target text;
BEGIN
  SELECT n.nspname INTO STRICT target
    FROM pg_catalog.pg_namespace n
    JOIN pg_catalog.pg_class c ON c.relnamespace = n.oid
    WHERE c.oid = '{{schema}}.schema_migrations'::regclass;
  PERFORM pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('kordrun-migrate:' || target, 0));
  IF (SELECT array_agg(version ORDER BY version) FROM {{schema}}.schema_migrations)
       IS DISTINCT FROM ARRAY[1, 2, 3, 4]
     OR NOT EXISTS (SELECT FROM {{schema}}.schema_migrations WHERE version = 4 AND name = 'claude_usage') THEN
    RAISE EXCEPTION 'Expected Claude usage migration 0004 as the latest migration';
  END IF;
  DROP VIEW {{schema}}.claude_request_usage;
  DELETE FROM {{schema}}.schema_migrations WHERE version = 4;
END
$rollback$;
