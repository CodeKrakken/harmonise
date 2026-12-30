ALTER TABLE harmonise_test.sessions DROP CONSTRAINT sessions_pkey;
ALTER TABLE harmonise_test.sessions ADD PRIMARY KEY (session_id, run_id);

CREATE OR REPLACE FUNCTION harmonise_test.enrol_session(
  requested_run uuid, requested_session text, requested_user text, provider_expiry timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  run_expiry timestamptz;
  first_enrollment timestamptz;
BEGIN
  IF requested_session IS NULL OR requested_session !~ '^sess_[A-Za-z0-9]+$' THEN
    RAISE EXCEPTION 'Session is not eligible for this run.';
  END IF;
  PERFORM pg_advisory_xact_lock(hashtextextended('harmonise_test:' || requested_session, 0));
  SELECT r.expires_at INTO run_expiry
    FROM harmonise_test.runs r
    JOIN harmonise_test.approved_accounts a ON a.run_id = r.id
    WHERE r.id = requested_run AND a.user_id = requested_user AND r.completed_at IS NULL
    FOR UPDATE OF r;
  IF NOT FOUND OR run_expiry <= clock_timestamp()
     OR provider_expiry IS NULL OR provider_expiry <= clock_timestamp()
  THEN
    RAISE EXCEPTION 'Session is not eligible for this run.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM harmonise_test.sessions s JOIN harmonise_test.runs r ON r.id = s.run_id
    WHERE s.session_id = requested_session AND r.completed_at IS NULL AND r.expires_at > clock_timestamp()
  ) OR EXISTS (
    SELECT 1 FROM harmonise_test.sessions s
    WHERE s.session_id = requested_session AND s.user_id <> requested_user
  ) THEN
    RAISE EXCEPTION 'Session is already bound to another run or user.';
  END IF;
  SELECT min(s.enrolled_at) INTO first_enrollment
    FROM harmonise_test.sessions s WHERE s.session_id = requested_session;
  first_enrollment := COALESCE(first_enrollment, clock_timestamp());
  IF first_enrollment + interval '24 hours' <= clock_timestamp() THEN
    RAISE EXCEPTION 'Session reuse window has expired.';
  END IF;
  INSERT INTO harmonise_test.sessions(session_id, run_id, user_id, expires_at, capability)
    VALUES (requested_session, requested_run, requested_user,
      least(provider_expiry, run_expiry, first_enrollment + interval '24 hours'),
      gen_random_uuid()::text || gen_random_uuid()::text);
END;
$$;
