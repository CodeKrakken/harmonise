CREATE OR REPLACE FUNCTION harmonise_test.begin_operation(hasura_session json)
RETURNS uuid
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  binding harmonise_test.sessions%ROWTYPE;
BEGIN
  IF current_setting('transaction_isolation') <> 'read committed'
     OR hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
  THEN
    RAISE EXCEPTION 'An authenticated read-committed test session is required.';
  END IF;
  SELECT s.* INTO binding
    FROM harmonise_test.sessions s JOIN harmonise_test.runs r ON r.id = s.run_id
    WHERE s.session_id = hasura_session->>'x-hasura-session-id'
      AND s.user_id = hasura_session->>'x-hasura-user-id'
      AND s.expires_at > clock_timestamp() AND r.expires_at > clock_timestamp()
    FOR SHARE OF r;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test session is not enrolled or has expired.';
  END IF;
  PERFORM set_config('harmonise_test.capability', binding.capability, true);
  RETURN binding.run_id;
END;
$$;
