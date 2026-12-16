-- TEST ENVIRONMENT ONLY. Apply as a trusted owner, never as the Hasura role.
-- The two NOLOGIN roles must already exist and must not be members of each other.
DO $$
BEGIN
  IF to_regrole('harmonise_test_operator') IS NULL
     OR to_regrole('harmonise_test_runtime') IS NULL
     OR pg_has_role('harmonise_test_runtime', 'harmonise_test_operator', 'MEMBER')
     OR pg_has_role('harmonise_test_operator', 'harmonise_test_runtime', 'MEMBER')
     OR pg_has_role('harmonise_test_runtime', current_user, 'MEMBER')
     OR EXISTS (SELECT 1 FROM pg_auth_members
       WHERE member IN (to_regrole('harmonise_test_runtime'), to_regrole('harmonise_test_operator')))
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'harmonise_test_runtime'
       AND (rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls))
     OR EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'harmonise_test_operator'
       AND (rolcanlogin OR rolsuper OR rolcreaterole OR rolcreatedb OR rolbypassrls))
  THEN
    RAISE EXCEPTION 'Separate test operator and runtime roles are required.';
  END IF;
END;
$$;

CREATE SCHEMA harmonise_test;
REVOKE ALL ON SCHEMA harmonise_test FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;
GRANT USAGE ON SCHEMA harmonise_test TO harmonise_test_operator;

CREATE TABLE harmonise_test.runs (
  id uuid PRIMARY KEY,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  approved_by name NOT NULL DEFAULT session_user,
  expires_at timestamptz NOT NULL
);
CREATE TABLE harmonise_test.approved_accounts (
  run_id uuid NOT NULL REFERENCES harmonise_test.runs(id),
  user_id text NOT NULL REFERENCES public.user_accounts(id),
  PRIMARY KEY (run_id, user_id)
);
CREATE TABLE harmonise_test.sessions (
  session_id text PRIMARY KEY,
  run_id uuid NOT NULL,
  user_id text NOT NULL,
  enrolled_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  enrolled_by name NOT NULL DEFAULT session_user,
  expires_at timestamptz NOT NULL,
  capability text NOT NULL UNIQUE,
  UNIQUE (session_id, run_id),
  FOREIGN KEY (run_id, user_id)
    REFERENCES harmonise_test.approved_accounts(run_id, user_id)
);
CREATE TABLE harmonise_test.provenance (
  record_type text NOT NULL CHECK (record_type IN
    ('events', 'performance_slots', 'gig_applications', 'confirmed_bookings',
     'venue_booking_requests', 'venue_availability')),
  record_id text NOT NULL,
  event_id uuid,
  run_id uuid NOT NULL REFERENCES harmonise_test.runs(id),
  created_by_session text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (record_type, record_id),
  FOREIGN KEY (created_by_session, run_id)
    REFERENCES harmonise_test.sessions(session_id, run_id)
);
CREATE TABLE harmonise_test.mutation_history (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  run_id uuid NOT NULL REFERENCES harmonise_test.runs(id),
  session_id text NOT NULL,
  record_type text NOT NULL,
  record_id text NOT NULL,
  operation text NOT NULL CHECK (operation IN ('INSERT', 'UPDATE')),
  recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  FOREIGN KEY (session_id, run_id)
    REFERENCES harmonise_test.sessions(session_id, run_id)
);
REVOKE ALL ON ALL TABLES IN SCHEMA harmonise_test FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA harmonise_test FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;

CREATE FUNCTION harmonise_test.create_run(
  requested_run uuid, requested_expiry timestamptz, requested_accounts text[]
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF requested_run IS NULL OR requested_expiry IS NULL
     OR requested_expiry <= clock_timestamp()
     OR requested_expiry > clock_timestamp() + interval '8 hours'
     OR cardinality(requested_accounts) <> 3
     OR (SELECT count(DISTINCT value) FROM unnest(requested_accounts) AS value) <> 3
     OR (SELECT count(*) FROM public.user_accounts
         WHERE id = ANY(requested_accounts)
           AND account_type IN ('band', 'promoter', 'venue')) <> 3
     OR (SELECT count(DISTINCT account_type) FROM public.user_accounts
         WHERE id = ANY(requested_accounts)) <> 3
  THEN
    RAISE EXCEPTION 'A bounded run and one approved account of each type are required.';
  END IF;
  INSERT INTO harmonise_test.runs(id, expires_at) VALUES (requested_run, requested_expiry);
  INSERT INTO harmonise_test.approved_accounts(run_id, user_id)
    SELECT requested_run, value FROM unnest(requested_accounts) AS value;
END;
$$;

CREATE FUNCTION harmonise_test.enrol_session(
  requested_run uuid, requested_session text, requested_user text, provider_expiry timestamptz
) RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  run_expiry timestamptz;
BEGIN
  SELECT r.expires_at INTO run_expiry
    FROM harmonise_test.runs r
    JOIN harmonise_test.approved_accounts a ON a.run_id = r.id
    WHERE r.id = requested_run AND a.user_id = requested_user
    FOR UPDATE OF r;
  IF NOT FOUND OR run_expiry <= clock_timestamp()
     OR provider_expiry IS NULL OR provider_expiry <= clock_timestamp()
     OR requested_session IS NULL OR requested_session !~ '^sess_[A-Za-z0-9]+$'
  THEN
    RAISE EXCEPTION 'Session is not eligible for this run.';
  END IF;
  INSERT INTO harmonise_test.sessions(session_id, run_id, user_id, expires_at, capability)
    VALUES (requested_session, requested_run, requested_user,
      least(provider_expiry, run_expiry, clock_timestamp() + interval '15 minutes'),
      gen_random_uuid()::text || gen_random_uuid()::text);
END;
$$;

CREATE FUNCTION harmonise_test.enrollment_status(requested_run uuid, requested_session text)
RETURNS TABLE(user_id text, enrolled_at timestamptz, expires_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT s.user_id, s.enrolled_at, s.expires_at
  FROM harmonise_test.sessions s
  WHERE s.run_id = requested_run AND s.session_id = requested_session
$$;

CREATE FUNCTION harmonise_test.run_records(requested_run uuid)
RETURNS TABLE(record_type text, record_id text, event_id uuid, created_by_session text, created_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT p.record_type, p.record_id, p.event_id, p.created_by_session, p.created_at
  FROM harmonise_test.provenance p WHERE p.run_id = requested_run
  ORDER BY p.created_at, p.record_type, p.record_id
$$;

CREATE FUNCTION harmonise_test.run_history(requested_run uuid)
RETURNS TABLE(session_id text, record_type text, record_id text, operation text, recorded_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT h.session_id, h.record_type, h.record_id, h.operation, h.recorded_at
  FROM harmonise_test.mutation_history h WHERE h.run_id = requested_run
  ORDER BY h.id
$$;

CREATE FUNCTION harmonise_test.begin_operation(hasura_session json)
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
      AND s.expires_at > clock_timestamp() AND r.expires_at > clock_timestamp();
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test session is not enrolled or has expired.';
  END IF;
  PERFORM set_config('harmonise_test.capability', binding.capability, true);
  RETURN binding.run_id;
END;
$$;

CREATE FUNCTION harmonise_test.enforce_provenance()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  binding harmonise_test.sessions%ROWTYPE;
  record_key text;
  parent_event uuid;
  parent_run uuid;
  record_run uuid;
BEGIN
  SELECT s.* INTO binding
    FROM harmonise_test.sessions s JOIN harmonise_test.runs r ON r.id = s.run_id
    WHERE s.capability = current_setting('harmonise_test.capability', true)
      AND s.expires_at > clock_timestamp() AND r.expires_at > clock_timestamp();

  IF TG_TABLE_NAME = 'venue_availability' THEN
    IF TG_OP = 'UPDATE' AND NEW.venue_id IS DISTINCT FROM OLD.venue_id THEN
      RAISE EXCEPTION 'Changing a record identity is not allowed.';
    END IF;
    record_key := CASE WHEN TG_OP = 'DELETE' THEN OLD.venue_id ELSE NEW.venue_id END;
  ELSE
    IF TG_OP = 'UPDATE' AND NEW.id IS DISTINCT FROM OLD.id THEN
      RAISE EXCEPTION 'Changing a record identity is not allowed.';
    END IF;
    record_key := CASE WHEN TG_OP = 'DELETE' THEN OLD.id::text ELSE NEW.id::text END;
  END IF;
  IF TG_TABLE_NAME = 'events' THEN
    parent_event := record_key::uuid;
  ELSIF TG_TABLE_NAME <> 'venue_availability' THEN
    parent_event := CASE WHEN TG_OP = 'DELETE' THEN OLD.event_id ELSE NEW.event_id END;
    IF TG_OP = 'UPDATE' AND NEW.event_id IS DISTINCT FROM OLD.event_id THEN
      RAISE EXCEPTION 'Changing an event relationship is not allowed.';
    END IF;
    PERFORM 1 FROM public.events WHERE id = parent_event FOR UPDATE;
    IF NOT FOUND THEN
      IF TG_OP = 'DELETE' AND binding.run_id IS NULL AND NOT EXISTS (
        SELECT 1 FROM harmonise_test.provenance
        WHERE record_type = TG_TABLE_NAME AND record_id = record_key
      ) THEN
        RETURN OLD;
      END IF;
      RAISE EXCEPTION 'Parent event not found.';
    END IF;
    SELECT run_id INTO parent_run FROM harmonise_test.provenance
      WHERE record_type = 'events' AND record_id = parent_event::text;
    IF parent_run IS NOT NULL THEN
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Protected records require read committed isolation.';
      END IF;
    END IF;
  END IF;
  SELECT run_id INTO record_run FROM harmonise_test.provenance
    WHERE record_type = TG_TABLE_NAME AND record_id = record_key;

  IF binding.run_id IS NULL THEN
    IF coalesce(current_setting('harmonise_test.capability', true), '') <> '' THEN
      RAISE EXCEPTION 'Test session is invalid or expired.';
    END IF;
    IF record_run IS NOT NULL OR parent_run IS NOT NULL THEN
      RAISE EXCEPTION 'Protected test records require an enrolled session.';
    END IF;
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;

  IF current_setting('transaction_isolation') <> 'read committed' THEN
    RAISE EXCEPTION 'Protected records require read committed isolation.';
  END IF;
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Test records cannot be deleted.';
  END IF;
  IF TG_TABLE_NAME NOT IN ('events', 'venue_availability')
     AND parent_run IS DISTINCT FROM binding.run_id THEN
    RAISE EXCEPTION 'The parent event is not owned by this run.';
  END IF;
  IF TG_OP = 'INSERT' THEN
    IF TG_TABLE_NAME = 'venue_availability' AND record_run IS NULL
       AND EXISTS (SELECT 1 FROM public.venue_availability WHERE venue_id = record_key) THEN
      RAISE EXCEPTION 'Existing availability is not owned by this run.';
    END IF;
    IF record_run IS NOT NULL AND NOT (
      TG_TABLE_NAME = 'venue_availability' AND record_run = binding.run_id
    ) THEN
      RAISE EXCEPTION 'Record provenance already exists.';
    END IF;
    IF TG_TABLE_NAME = 'venue_availability' AND record_run IS NOT NULL THEN
      RETURN NEW;
    END IF;
    IF record_run IS NULL THEN
      INSERT INTO harmonise_test.provenance
        (record_type, record_id, event_id, run_id, created_by_session)
        VALUES (TG_TABLE_NAME, record_key, parent_event, binding.run_id, binding.session_id);
    END IF;
  ELSIF record_run IS DISTINCT FROM binding.run_id THEN
    RAISE EXCEPTION 'Record is not owned by this run.';
  END IF;
  INSERT INTO harmonise_test.mutation_history
    (run_id, session_id, record_type, record_id, operation)
    VALUES (binding.run_id, binding.session_id, TG_TABLE_NAME, record_key, TG_OP);
  RETURN NEW;
END;
$$;

CREATE TRIGGER test_provenance_events BEFORE INSERT OR UPDATE OR DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_slots BEFORE INSERT OR UPDATE OR DELETE ON public.performance_slots
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_applications BEFORE INSERT OR UPDATE OR DELETE ON public.gig_applications
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_bookings BEFORE INSERT OR UPDATE OR DELETE ON public.confirmed_bookings
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_requests BEFORE INSERT OR UPDATE OR DELETE ON public.venue_booking_requests
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_availability BEFORE INSERT OR UPDATE OR DELETE ON public.venue_availability
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();

CREATE FUNCTION harmonise_test.assert_cancellable(requested_event_id uuid, run_id uuid)
RETURNS void
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM 1 FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR NOT EXISTS (
    SELECT 1 FROM harmonise_test.provenance p
    WHERE p.record_type = 'events' AND p.record_id = requested_event_id::text
      AND p.event_id = requested_event_id AND p.run_id = assert_cancellable.run_id
  ) OR EXISTS (
    SELECT 1 FROM (
      SELECT 'performance_slots' AS kind, id FROM public.performance_slots WHERE event_id = requested_event_id
      UNION ALL SELECT 'gig_applications', id FROM public.gig_applications WHERE event_id = requested_event_id
      UNION ALL SELECT 'confirmed_bookings', id FROM public.confirmed_bookings WHERE event_id = requested_event_id
      UNION ALL SELECT 'venue_booking_requests', id FROM public.venue_booking_requests WHERE event_id = requested_event_id
    ) related
    LEFT JOIN harmonise_test.provenance p ON p.record_type = related.kind
      AND p.record_id = related.id::text
    WHERE p.run_id IS DISTINCT FROM assert_cancellable.run_id
      OR p.event_id IS DISTINCT FROM requested_event_id
  ) OR EXISTS (
    SELECT 1 FROM public.confirmed_bookings b
    LEFT JOIN public.gig_applications a ON a.id = b.application_id
    WHERE b.event_id = requested_event_id
      AND (a.id IS NULL OR a.event_id IS DISTINCT FROM b.event_id
        OR a.slot_id IS DISTINCT FROM b.slot_id OR a.band_id IS DISTINCT FROM b.band_id)
  ) OR EXISTS (
    SELECT 1 FROM harmonise_test.provenance p
    WHERE p.event_id = requested_event_id AND (
      p.run_id IS DISTINCT FROM assert_cancellable.run_id
      OR CASE p.record_type
        WHEN 'events' THEN NOT EXISTS (
          SELECT 1 FROM public.events e WHERE e.id::text = p.record_id AND e.id = requested_event_id)
        WHEN 'performance_slots' THEN NOT EXISTS (
          SELECT 1 FROM public.performance_slots s WHERE s.id::text = p.record_id AND s.event_id = requested_event_id)
        WHEN 'gig_applications' THEN NOT EXISTS (
          SELECT 1 FROM public.gig_applications a WHERE a.id::text = p.record_id AND a.event_id = requested_event_id)
        WHEN 'confirmed_bookings' THEN NOT EXISTS (
          SELECT 1 FROM public.confirmed_bookings b WHERE b.id::text = p.record_id AND b.event_id = requested_event_id)
        WHEN 'venue_booking_requests' THEN NOT EXISTS (
          SELECT 1 FROM public.venue_booking_requests v WHERE v.id::text = p.record_id AND v.event_id = requested_event_id)
        ELSE true
      END
    )
  ) THEN
    RAISE EXCEPTION 'Cancellation refused: related records lack exact run provenance.';
  END IF;
END;
$$;

REVOKE ALL ON ALL FUNCTIONS IN SCHEMA harmonise_test FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.create_run(uuid, timestamptz, text[]) TO harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.enrol_session(uuid, text, text, timestamptz) TO harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.enrollment_status(uuid, text) TO harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.run_records(uuid) TO harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.run_history(uuid) TO harmonise_test_operator;

CREATE FUNCTION public.test_publish_event(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.publish_event(requested_event_id, event_title,
    event_description, event_starts_at, event_location, event_ticket_price_pence,
    event_capacity, requested_slots, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_edit_event(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  authorized_run uuid;
BEGIN
  authorized_run := harmonise_test.begin_operation(hasura_session);
  PERFORM harmonise_test.assert_cancellable(requested_event_id, authorized_run);
  RETURN QUERY SELECT * FROM public.edit_event(requested_event_id, event_title,
    event_description, event_starts_at, event_location, event_ticket_price_pence,
    event_capacity, requested_slots, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_complete_event(requested_event_id uuid, hasura_session json)
RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  authorized_run uuid;
BEGIN
  authorized_run := harmonise_test.begin_operation(hasura_session);
  PERFORM harmonise_test.assert_cancellable(requested_event_id, authorized_run);
  RETURN QUERY SELECT * FROM public.complete_event(requested_event_id, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_cancel_event(requested_event_id uuid, hasura_session json)
RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  authorized_run uuid;
BEGIN
  authorized_run := harmonise_test.begin_operation(hasura_session);
  PERFORM harmonise_test.assert_cancellable(requested_event_id, authorized_run);
  RETURN QUERY SELECT * FROM public.cancel_event(requested_event_id, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_apply_to_slot(
  application_id uuid, requested_slot_id uuid, application_message text, hasura_session json
) RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.apply_to_slot(application_id, requested_slot_id, application_message, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_invite_application(requested_application_id uuid, hasura_session json)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.invite_application(requested_application_id, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_respond_to_invitation(
  requested_application_id uuid, decision text, hasura_session json
) RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.respond_to_invitation(requested_application_id, decision, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_decline_applications(requested_application_ids uuid[], hasura_session json)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.decline_applications(requested_application_ids, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_save_venue_availability(
  requested_calendar_enabled boolean, requested_dates date[], hasura_session json
) RETURNS SETOF public.venue_availability
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.save_venue_availability(requested_calendar_enabled, requested_dates, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_request_venue(
  request_id uuid, requested_event_id uuid, requested_venue_id text, hasura_session json
) RETURNS SETOF public.venue_booking_requests
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.request_venue(request_id, requested_event_id, requested_venue_id, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_respond_to_venue_request(
  requested_request_id uuid, decision text, hasura_session json
) RETURNS SETOF public.venue_booking_requests
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.respond_to_venue_request(requested_request_id, decision, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

REVOKE ALL ON FUNCTION
  public.test_publish_event(uuid, text, text, text, text, integer, integer, jsonb, json),
  public.test_edit_event(uuid, text, text, text, text, integer, integer, jsonb, json),
  public.test_complete_event(uuid, json),
  public.test_cancel_event(uuid, json),
  public.test_apply_to_slot(uuid, uuid, text, json),
  public.test_invite_application(uuid, json),
  public.test_respond_to_invitation(uuid, text, json),
  public.test_decline_applications(uuid[], json),
  public.test_save_venue_availability(boolean, date[], json),
  public.test_request_venue(uuid, uuid, text, json),
  public.test_respond_to_venue_request(uuid, text, json)
FROM PUBLIC, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION
  public.test_publish_event(uuid, text, text, text, text, integer, integer, jsonb, json),
  public.test_edit_event(uuid, text, text, text, text, integer, integer, jsonb, json),
  public.test_complete_event(uuid, json),
  public.test_cancel_event(uuid, json),
  public.test_apply_to_slot(uuid, uuid, text, json),
  public.test_invite_application(uuid, json),
  public.test_respond_to_invitation(uuid, text, json),
  public.test_decline_applications(uuid[], json),
  public.test_save_venue_availability(boolean, date[], json),
  public.test_request_venue(uuid, uuid, text, json),
  public.test_respond_to_venue_request(uuid, text, json)
TO harmonise_test_runtime;
