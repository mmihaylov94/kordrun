-- Optional extension to the v3 schema. Installed in one transaction by the schema owner.
-- Only this function can mutate managed grants on behalf of the running service.
CREATE TABLE IF NOT EXISTS {{schema}}.review_managers (
  project_id uuid PRIMARY KEY REFERENCES {{schema}}.projects(id),
  verifier text NOT NULL CHECK (verifier ~ '^[0-9a-f]{64}$'),
  installed_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS {{schema}}.managed_review_keys (
  credential_id uuid PRIMARY KEY REFERENCES {{schema}}.api_credentials(id),
  client_name text NOT NULL
);
REVOKE ALL ON {{schema}}.review_managers, {{schema}}.managed_review_keys FROM PUBLIC, {{app_role}};

CREATE OR REPLACE FUNCTION {{schema}}.manage_review_v1(
  p_project text, p_proof text, p_action text, p_client text, p_key text, p_hash text
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $body$
DECLARE
  target uuid;
  active_key record;
  created_id uuid;
BEGIN
  -- A manager can act on exactly one existing project. Lock the grant through commit
  -- so concurrent grants, revocations and manager removal have a single order.
  SELECT m.project_id INTO target FROM {{schema}}.review_managers m
    JOIN {{schema}}.projects p ON p.id = m.project_id
    WHERE p.key = p_project AND m.verifier = encode(sha256(convert_to(p_proof, 'UTF8')), 'hex')
    FOR UPDATE OF m;
  IF target IS NULL THEN RETURN '{"error":"manager-denied"}'; END IF;
  IF p_action = 'list' THEN
    RETURN jsonb_build_object('items', COALESCE((
      SELECT jsonb_agg(jsonb_build_object('client', k.client_name, 'key_id', c.key_id,
        'created_at', c.created_at) ORDER BY k.client_name)
      FROM {{schema}}.managed_review_keys k JOIN {{schema}}.api_credentials c ON c.id = k.credential_id
      LEFT JOIN {{schema}}.api_credential_revocations r ON r.credential_id = c.id
      WHERE c.project_id = target AND c.scope = 'audit:read' AND r.credential_id IS NULL
    ), '[]'::jsonb));
  END IF;
  IF p_client IS NULL OR length(p_client) > 60 OR p_client !~ '^[a-z0-9]+(-[a-z0-9]+)*$'
    OR p_key IS NULL OR p_key !~ '^[0-9a-f]{16}$' THEN RETURN '{"error":"invalid-request"}'; END IF;
  SELECT c.id, c.key_id, c.secret_sha256 INTO active_key
    FROM {{schema}}.managed_review_keys k JOIN {{schema}}.api_credentials c ON c.id = k.credential_id
    LEFT JOIN {{schema}}.api_credential_revocations r ON r.credential_id = c.id
    WHERE c.project_id = target AND c.scope = 'audit:read' AND k.client_name = p_client
    AND r.credential_id IS NULL;
  IF p_action = 'revoke' THEN
    IF active_key.key_id IS DISTINCT FROM p_key THEN RETURN '{"error":"grant-mismatch"}'; END IF;
    INSERT INTO {{schema}}.api_credential_revocations (credential_id, reason, revoked_by)
      VALUES (active_key.id, 'owner revoked review access', 'review-manager') ON CONFLICT DO NOTHING;
    RETURN '{"state":"revoked"}';
  END IF;
  IF p_action IS DISTINCT FROM 'grant' OR p_hash IS NULL OR p_hash !~ '^[0-9a-f]{64}$'
    THEN RETURN '{"error":"invalid-request"}'; END IF;
  IF active_key.id IS NOT NULL THEN
    IF active_key.key_id = p_key AND active_key.secret_sha256 = p_hash THEN RETURN '{"state":"existing"}'; END IF;
    RETURN '{"error":"grant-conflict"}';
  END IF;
  INSERT INTO {{schema}}.api_credentials (project_id, key_id, secret_sha256, label, scope, created_by)
    VALUES (target, p_key, p_hash, 'review:' || p_client, 'audit:read', 'review-manager')
    ON CONFLICT (key_id) DO NOTHING RETURNING id INTO created_id;
  IF created_id IS NULL THEN RETURN '{"error":"key-unavailable"}'; END IF;
  INSERT INTO {{schema}}.managed_review_keys (credential_id, client_name) VALUES (created_id, p_client);
  RETURN '{"state":"granted"}';
END
$body$;
REVOKE ALL ON FUNCTION {{schema}}.manage_review_v1(text,text,text,text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION {{schema}}.manage_review_v1(text,text,text,text,text,text) TO {{app_role}};
