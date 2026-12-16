ALTER TABLE harmonise_test.runs
  ADD COLUMN completed_at timestamptz,
  ADD COLUMN cleanup_capability text UNIQUE,
  ADD COLUMN baseline_captured boolean NOT NULL DEFAULT false,
  ADD COLUMN baseline_event_ids uuid[] NOT NULL DEFAULT '{}',
  ADD COLUMN baseline_availability_venues text[] NOT NULL DEFAULT '{}';
ALTER TABLE harmonise_test.provenance ADD COLUMN deleted_at timestamptz;
ALTER TABLE harmonise_test.mutation_history
  DROP CONSTRAINT mutation_history_operation_check,
  ADD CONSTRAINT mutation_history_operation_check
    CHECK (operation IN ('INSERT', 'UPDATE', 'DELETE'));

CREATE FUNCTION harmonise_test.capture_run_baseline()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  SELECT COALESCE(array_agg(e.id), '{}'::uuid[])
  INTO NEW.baseline_event_ids
  FROM public.events e;
  SELECT COALESCE(array_agg(a.venue_id), '{}'::text[])
  INTO NEW.baseline_availability_venues
  FROM public.venue_availability a;
  NEW.baseline_captured := true;
  RETURN NEW;
END;
$$;
CREATE TRIGGER capture_harmonise_test_run_baseline
BEFORE INSERT ON harmonise_test.runs
FOR EACH ROW EXECUTE FUNCTION harmonise_test.capture_run_baseline();

CREATE FUNCTION harmonise_test.reconcile_run(requested_run uuid)
RETURNS TABLE(issue text, record_type text, record_id text)
LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM harmonise_test.runs WHERE id = requested_run) THEN
    RAISE EXCEPTION 'Test run does not exist.';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM harmonise_test.runs
    WHERE id = requested_run AND baseline_captured
  ) THEN
    RAISE EXCEPTION 'Test run has no verified starting baseline.';
  END IF;

  RETURN QUERY
  WITH run_events AS (
    SELECT p.record_id AS event_id
    FROM harmonise_test.provenance p
    WHERE p.run_id = requested_run
      AND p.record_type = 'events'
      AND p.deleted_at IS NULL
  )
  SELECT 'provenance_or_owner_mismatch', p.record_type, p.record_id
  FROM harmonise_test.provenance p
  LEFT JOIN harmonise_test.sessions s
    ON s.session_id = p.created_by_session AND s.run_id = p.run_id
  LEFT JOIN public.user_accounts creator ON creator.id = s.user_id
  WHERE p.run_id = requested_run
    AND (
      s.session_id IS NULL
      OR creator.account_type IS DISTINCT FROM CASE p.record_type
        WHEN 'events' THEN 'promoter'
        WHEN 'performance_slots' THEN 'promoter'
        WHEN 'gig_applications' THEN 'band'
        WHEN 'confirmed_bookings' THEN 'band'
        WHEN 'venue_booking_requests' THEN 'promoter'
        WHEN 'venue_availability' THEN 'venue'
        ELSE NULL
      END
      OR (p.deleted_at IS NULL AND NOT CASE p.record_type
        WHEN 'events' THEN EXISTS (
          SELECT 1 FROM public.events e
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = e.promoter_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'promoter'
          WHERE e.id::text = p.record_id AND p.event_id = e.id
        )
        WHEN 'performance_slots' THEN EXISTS (
          SELECT 1 FROM public.performance_slots slot
          JOIN harmonise_test.provenance ep
            ON ep.record_type = 'events' AND ep.record_id = slot.event_id::text
              AND ep.run_id = requested_run AND ep.deleted_at IS NULL
          WHERE slot.id::text = p.record_id AND slot.event_id = p.event_id
        )
        WHEN 'gig_applications' THEN EXISTS (
          SELECT 1 FROM public.gig_applications application
          JOIN public.performance_slots slot
            ON slot.id = application.slot_id AND slot.event_id = application.event_id
          JOIN harmonise_test.provenance ep
            ON ep.record_type = 'events' AND ep.record_id = application.event_id::text
              AND ep.run_id = requested_run AND ep.deleted_at IS NULL
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = application.band_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'band'
          WHERE application.id::text = p.record_id AND application.event_id = p.event_id
        )
        WHEN 'confirmed_bookings' THEN EXISTS (
          SELECT 1 FROM public.confirmed_bookings booking
          JOIN public.gig_applications application
            ON application.id = booking.application_id
              AND application.event_id = booking.event_id
              AND application.slot_id = booking.slot_id
              AND application.band_id = booking.band_id
          JOIN harmonise_test.provenance ep
            ON ep.record_type = 'events' AND ep.record_id = booking.event_id::text
              AND ep.run_id = requested_run AND ep.deleted_at IS NULL
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = booking.band_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'band'
          WHERE booking.id::text = p.record_id AND booking.event_id = p.event_id
        )
        WHEN 'venue_booking_requests' THEN EXISTS (
          SELECT 1 FROM public.venue_booking_requests request
          JOIN harmonise_test.provenance ep
            ON ep.record_type = 'events' AND ep.record_id = request.event_id::text
              AND ep.run_id = requested_run AND ep.deleted_at IS NULL
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = request.venue_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'venue'
          WHERE request.id::text = p.record_id AND request.event_id = p.event_id
        )
        WHEN 'venue_availability' THEN EXISTS (
          SELECT 1 FROM public.venue_availability availability
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = availability.venue_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'venue'
          WHERE availability.venue_id = p.record_id AND p.event_id IS NULL
        )
        ELSE false
      END)
      OR (p.deleted_at IS NOT NULL AND CASE p.record_type
        WHEN 'events' THEN EXISTS (SELECT 1 FROM public.events e WHERE e.id::text = p.record_id)
        WHEN 'performance_slots' THEN EXISTS (SELECT 1 FROM public.performance_slots r WHERE r.id::text = p.record_id)
        WHEN 'gig_applications' THEN EXISTS (SELECT 1 FROM public.gig_applications r WHERE r.id::text = p.record_id)
        WHEN 'confirmed_bookings' THEN EXISTS (SELECT 1 FROM public.confirmed_bookings r WHERE r.id::text = p.record_id)
        WHEN 'venue_booking_requests' THEN EXISTS (SELECT 1 FROM public.venue_booking_requests r WHERE r.id::text = p.record_id)
        WHEN 'venue_availability' THEN EXISTS (SELECT 1 FROM public.venue_availability r WHERE r.venue_id = p.record_id)
        ELSE true
      END)
    )
  UNION ALL
  SELECT 'unmarked_or_foreign_child', 'performance_slots', slot.id::text
  FROM public.performance_slots slot
  JOIN run_events e ON e.event_id = slot.event_id::text
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'performance_slots' AND p.record_id = slot.id::text
  WHERE p.run_id IS DISTINCT FROM requested_run OR p.event_id IS DISTINCT FROM slot.event_id
  UNION ALL
  SELECT 'unmarked_or_foreign_child', 'gig_applications', application.id::text
  FROM public.gig_applications application
  JOIN run_events e ON e.event_id = application.event_id::text
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'gig_applications' AND p.record_id = application.id::text
  WHERE p.run_id IS DISTINCT FROM requested_run OR p.event_id IS DISTINCT FROM application.event_id
  UNION ALL
  SELECT 'unmarked_or_foreign_child', 'confirmed_bookings', booking.id::text
  FROM public.confirmed_bookings booking
  JOIN run_events e ON e.event_id = booking.event_id::text
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'confirmed_bookings' AND p.record_id = booking.id::text
  WHERE p.run_id IS DISTINCT FROM requested_run OR p.event_id IS DISTINCT FROM booking.event_id
  UNION ALL
  SELECT 'unmarked_or_foreign_child', 'venue_booking_requests', request.id::text
  FROM public.venue_booking_requests request
  JOIN run_events e ON e.event_id = request.event_id::text
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'venue_booking_requests' AND p.record_id = request.id::text
  WHERE p.run_id IS DISTINCT FROM requested_run OR p.event_id IS DISTINCT FROM request.event_id
  UNION ALL
  SELECT 'unmarked_dependent_record', 'reviews', review.id::text
  FROM public.reviews review
  JOIN run_events e ON e.event_id = review.event_id::text
  UNION ALL
  SELECT 'unmarked_dependent_record', 'ticket_types', ticket.id::text
  FROM public.ticket_types ticket
  JOIN run_events e ON e.event_id = ticket.event_id::text
  UNION ALL
  SELECT 'unmarked_dependent_record', 'ticketing_grants', grant_row.profile_id
  FROM public.ticketing_grants grant_row
  JOIN run_events e ON e.event_id = grant_row.event_id::text
  UNION ALL
  SELECT 'unmarked_dependent_record', 'ticket_reservations', reservation.id::text
  FROM public.ticket_reservations reservation
  JOIN run_events e ON e.event_id = reservation.event_id::text
  UNION ALL
  SELECT 'unmarked_or_foreign_root', 'events', e.id::text
  FROM harmonise_test.runs r
  JOIN public.events e ON NOT e.id = ANY(r.baseline_event_ids)
  JOIN harmonise_test.approved_accounts a
    ON a.run_id = r.id AND a.user_id = e.promoter_id
  JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'promoter'
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'events' AND p.record_id = e.id::text
  WHERE r.id = requested_run AND p.run_id IS NULL
  UNION ALL
  SELECT 'unmarked_or_foreign_root', 'venue_availability', a.venue_id
  FROM harmonise_test.runs r
  JOIN harmonise_test.approved_accounts approved
    ON approved.run_id = r.id
  JOIN public.user_accounts u ON u.id = approved.user_id AND u.account_type = 'venue'
  JOIN public.venue_availability a ON a.venue_id = approved.user_id
    AND NOT a.venue_id = ANY(r.baseline_availability_venues)
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'venue_availability' AND p.record_id = a.venue_id
  WHERE r.id = requested_run AND p.run_id IS NULL;
END;
$$;

CREATE FUNCTION harmonise_test.complete_run(requested_run uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  UPDATE harmonise_test.runs
  SET completed_at = COALESCE(completed_at, clock_timestamp()),
      expires_at = LEAST(expires_at, clock_timestamp()),
      cleanup_capability = COALESCE(cleanup_capability, gen_random_uuid()::text || gen_random_uuid()::text)
  WHERE id = requested_run;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Test run does not exist.';
  END IF;
  UPDATE harmonise_test.sessions
  SET expires_at = LEAST(expires_at, clock_timestamp())
  WHERE run_id = requested_run;
END;
$$;

CREATE FUNCTION harmonise_test.cleanup_delete_guard()
RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  record_key text;
  parent_event uuid;
  record_run uuid;
  parent_run uuid;
  expected_capability text;
  record_session text;
BEGIN
  IF TG_TABLE_NAME = 'venue_availability' THEN
    record_key := OLD.venue_id;
  ELSE
    record_key := OLD.id::text;
  END IF;

  IF TG_TABLE_NAME = 'events' THEN
    parent_event := OLD.id;
  ELSIF TG_TABLE_NAME <> 'venue_availability' THEN
    parent_event := OLD.event_id;
    PERFORM 1 FROM public.events WHERE id = parent_event FOR UPDATE;
    IF NOT FOUND THEN
      SELECT p.run_id INTO parent_run
      FROM harmonise_test.provenance p
      WHERE p.record_type = 'events' AND p.record_id = parent_event::text;
      IF parent_run IS NULL AND NOT EXISTS (
        SELECT 1 FROM harmonise_test.provenance p
        WHERE p.record_type = TG_TABLE_NAME AND p.record_id = record_key
      ) THEN
        RETURN OLD;
      END IF;
      RAISE EXCEPTION 'Parent event not found.';
    END IF;
    SELECT p.run_id INTO parent_run
    FROM harmonise_test.provenance p
    WHERE p.record_type = 'events' AND p.record_id = parent_event::text;
  END IF;

  SELECT p.run_id, p.created_by_session INTO record_run, record_session
  FROM harmonise_test.provenance p
  WHERE p.record_type = TG_TABLE_NAME AND p.record_id = record_key
    AND p.deleted_at IS NULL;

  IF record_run IS NULL THEN
    IF parent_run IS NOT NULL THEN
      RAISE EXCEPTION 'Unmarked children of test-run events cannot be deleted.';
    END IF;
    RETURN OLD;
  END IF;

  SELECT r.cleanup_capability INTO expected_capability
  FROM harmonise_test.runs r
  WHERE r.id = record_run AND r.completed_at IS NOT NULL;
  IF expected_capability IS NULL
     OR current_setting('harmonise_test.cleanup_capability', true)
       IS DISTINCT FROM expected_capability
     OR parent_run IS NOT NULL AND parent_run IS DISTINCT FROM record_run
  THEN
    RAISE EXCEPTION 'Only verified cleanup of a completed run may delete its records.';
  END IF;

  UPDATE harmonise_test.provenance
  SET deleted_at = clock_timestamp()
  WHERE record_type = TG_TABLE_NAME AND record_id = record_key
    AND run_id = record_run AND deleted_at IS NULL;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Run provenance changed during cleanup.';
  END IF;
  INSERT INTO harmonise_test.mutation_history
    (run_id, session_id, record_type, record_id, operation)
  VALUES (record_run, record_session, TG_TABLE_NAME, record_key, 'DELETE');
  RETURN OLD;
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_confirmed_booking()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  accepted_venue text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'confirmed'
    AND NEW.status = 'cancelled'
    AND current_setting('harmonise.cancel_event', true) = OLD.event_id::text
    AND (to_jsonb(NEW) - ARRAY['status', 'cancelled_venue_id'])
      = (to_jsonb(OLD) - ARRAY['status', 'cancelled_venue_id'])
    AND EXISTS (
      SELECT 1 FROM public.events
      WHERE id = OLD.event_id AND status = 'cancelled'
        AND cancelled_at IS NOT NULL
    )
  THEN
    SELECT venue_id INTO accepted_venue FROM public.venue_booking_requests
      WHERE event_id = OLD.event_id AND status = 'accepted';
    IF NEW.cancelled_venue_id IS NOT DISTINCT FROM accepted_venue THEN
      RETURN NEW;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' AND EXISTS (
    SELECT 1
    FROM harmonise_test.provenance p
    JOIN harmonise_test.runs r ON r.id = p.run_id
    WHERE p.record_type = 'confirmed_bookings'
      AND p.record_id = OLD.id::text
      AND p.deleted_at IS NULL
      AND r.completed_at IS NOT NULL
      AND current_setting('harmonise_test.cleanup_capability', true)
        IS NOT DISTINCT FROM r.cleanup_capability
  ) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Confirmed bookings cannot be changed.';
END;
$$;

DROP TRIGGER test_provenance_events ON public.events;
DROP TRIGGER test_provenance_slots ON public.performance_slots;
DROP TRIGGER test_provenance_applications ON public.gig_applications;
DROP TRIGGER test_provenance_bookings ON public.confirmed_bookings;
DROP TRIGGER test_provenance_requests ON public.venue_booking_requests;
DROP TRIGGER test_provenance_availability ON public.venue_availability;

CREATE TRIGGER test_provenance_events BEFORE INSERT OR UPDATE ON public.events
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_slots BEFORE INSERT OR UPDATE ON public.performance_slots
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_applications BEFORE INSERT OR UPDATE ON public.gig_applications
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_bookings BEFORE INSERT OR UPDATE ON public.confirmed_bookings
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_requests BEFORE INSERT OR UPDATE ON public.venue_booking_requests
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_availability BEFORE INSERT OR UPDATE ON public.venue_availability
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();

CREATE TRIGGER test_provenance_cleanup_events BEFORE DELETE ON public.events
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_slots BEFORE DELETE ON public.performance_slots
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_applications BEFORE DELETE ON public.gig_applications
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_bookings BEFORE DELETE ON public.confirmed_bookings
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_requests BEFORE DELETE ON public.venue_booking_requests
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_availability BEFORE DELETE ON public.venue_availability
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();

CREATE FUNCTION harmonise_test.cleanup_run(requested_run uuid)
RETURNS void
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
DECLARE
  cleanup_key text;
  issue_count bigint;
BEGIN
  SELECT r.cleanup_capability INTO cleanup_key
  FROM harmonise_test.runs r
  WHERE r.id = requested_run AND r.completed_at IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND OR cleanup_key IS NULL THEN
    RAISE EXCEPTION 'Only a completed test run can be cleaned.';
  END IF;

  PERFORM e.id
  FROM public.events e
  JOIN harmonise_test.provenance p
    ON p.record_type = 'events' AND p.record_id = e.id::text
      AND p.run_id = requested_run AND p.deleted_at IS NULL
  ORDER BY e.id
  FOR UPDATE OF e;

  SELECT count(*) INTO issue_count
  FROM harmonise_test.reconcile_run(requested_run);
  IF issue_count <> 0 THEN
    RAISE EXCEPTION 'Run reconciliation failed; cleanup was aborted.';
  END IF;

  PERFORM set_config('harmonise_test.cleanup_capability', cleanup_key, true);
  DELETE FROM public.confirmed_bookings row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'confirmed_bookings'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.gig_applications row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'gig_applications'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.venue_booking_requests row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'venue_booking_requests'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.performance_slots row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'performance_slots'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.events row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'events'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.venue_availability row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'venue_availability'
    AND p.deleted_at IS NULL AND p.record_id = row_data.venue_id;

  SELECT count(*) INTO issue_count
  FROM harmonise_test.reconcile_run(requested_run);
  IF issue_count <> 0 THEN
    RAISE EXCEPTION 'Post-cleanup reconciliation failed; cleanup was rolled back.';
  END IF;
  PERFORM set_config('harmonise_test.cleanup_capability', '', true);
END;
$$;

REVOKE ALL ON FUNCTION harmonise_test.reconcile_run(uuid),
  harmonise_test.complete_run(uuid), harmonise_test.cleanup_run(uuid),
  harmonise_test.cleanup_delete_guard(), harmonise_test.capture_run_baseline()
  FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION harmonise_test.reconcile_run(uuid),
  harmonise_test.complete_run(uuid), harmonise_test.cleanup_run(uuid)
TO harmonise_test_operator;
