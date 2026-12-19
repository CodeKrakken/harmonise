ALTER TABLE harmonise_test.provenance DROP CONSTRAINT provenance_record_type_check;
ALTER TABLE harmonise_test.provenance ADD CONSTRAINT provenance_record_type_check
CHECK (record_type IN
  ('events', 'performance_slots', 'gig_applications', 'confirmed_bookings',
   'venue_booking_requests', 'venue_availability', 'ticket_types',
   'ticket_reservations', 'reviews'));

CREATE TRIGGER test_provenance_ticket_types BEFORE INSERT OR UPDATE ON public.ticket_types
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_ticket_reservations BEFORE INSERT OR UPDATE ON public.ticket_reservations
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
CREATE TRIGGER test_provenance_reviews BEFORE INSERT OR UPDATE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();

CREATE FUNCTION harmonise_test.is_cleanup_record(kind text, key text)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT EXISTS (
    SELECT 1 FROM harmonise_test.provenance p
    JOIN harmonise_test.runs r ON r.id = p.run_id
    WHERE p.record_type = kind AND p.record_id = key AND p.deleted_at IS NULL
      AND r.completed_at IS NOT NULL AND r.cleanup_capability IS NOT NULL
      AND current_setting('harmonise_test.cleanup_capability', true) = r.cleanup_capability
  )
$$;
REVOKE ALL ON FUNCTION harmonise_test.is_cleanup_record(text, text)
  FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;

CREATE OR REPLACE FUNCTION public.protect_ticket_data()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND harmonise_test.is_cleanup_record('ticket_types', OLD.id::text) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Ticket types and reservations cannot be changed.';
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_ticket_reservation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND harmonise_test.is_cleanup_record('ticket_reservations', OLD.id::text) THEN
    RETURN OLD;
  END IF;
  IF TG_OP = 'UPDATE' AND OLD.attendee_name IS NOT NULL AND OLD.attendee_email IS NOT NULL
    AND NEW.attendee_name IS NULL AND NEW.attendee_email IS NULL
    AND (NEW.id, NEW.ticket_type_id, NEW.event_id, NEW.quantity, NEW.unit_price_pence, NEW.created_at)
      IS NOT DISTINCT FROM
      (OLD.id, OLD.ticket_type_id, OLD.event_id, OLD.quantity, OLD.unit_price_pence, OLD.created_at)
    AND EXISTS (
      SELECT 1 FROM public.events
      WHERE id = OLD.event_id AND starts_at + interval '28 days' <= now()
    )
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Ticket reservations cannot be changed.';
END;
$$;

CREATE OR REPLACE FUNCTION public.protect_review()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' AND harmonise_test.is_cleanup_record('reviews', OLD.id::text) THEN
    RETURN OLD;
  END IF;
  RAISE EXCEPTION 'Submitted reviews cannot be changed.';
END;
$$;

CREATE TRIGGER test_provenance_cleanup_ticket_types BEFORE DELETE ON public.ticket_types
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_ticket_reservations BEFORE DELETE ON public.ticket_reservations
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
CREATE TRIGGER test_provenance_cleanup_reviews BEFORE DELETE ON public.reviews
  FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();

CREATE FUNCTION public.test_create_ticket_type(
  requested_type_id uuid, requested_event_id uuid, ticket_name text,
  ticket_price integer, ticket_quantity integer, ticket_description text,
  hasura_session json
) RETURNS SETOF public.ticket_types
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.create_ticket_type(
    requested_type_id, requested_event_id, ticket_name, ticket_price,
    ticket_quantity, ticket_description, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_reserve_tickets(
  requested_reservation_id uuid, requested_type_id uuid, requested_quantity integer,
  requested_name text, requested_email text, hasura_session json
) RETURNS SETOF public.ticket_reservation_receipts
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.reserve_tickets(
    requested_reservation_id, requested_type_id, requested_quantity,
    requested_name, requested_email, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_submit_review(
  requested_booking_id uuid, requested_reviewee_id text,
  rating_reliability integer, rating_communication integer,
  rating_professionalism integer, rating_payment_reliability integer,
  rating_organisation integer, rating_fairness integer,
  written_feedback text, hasura_session json
) RETURNS SETOF public.reviews
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.submit_review(
    requested_booking_id, requested_reviewee_id,
    rating_reliability, rating_communication, rating_professionalism,
    rating_payment_reliability, rating_organisation, rating_fairness,
    written_feedback, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_submit_venue_review(
  requested_event_id uuid, requested_reviewee_id text,
  rating_reliability integer, rating_communication integer,
  rating_professionalism integer, rating_payment_reliability integer,
  rating_organisation integer, rating_fairness integer,
  written_feedback text, hasura_session json
) RETURNS SETOF public.reviews
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.submit_venue_review(
    requested_event_id, requested_reviewee_id,
    rating_reliability, rating_communication, rating_professionalism,
    rating_payment_reliability, rating_organisation, rating_fairness,
    written_feedback, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

REVOKE ALL ON FUNCTION
  public.test_create_ticket_type(uuid, uuid, text, integer, integer, text, json),
  public.test_reserve_tickets(uuid, uuid, integer, text, text, json),
  public.test_submit_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json),
  public.test_submit_venue_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json)
FROM PUBLIC, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION
  public.test_create_ticket_type(uuid, uuid, text, integer, integer, text, json),
  public.test_reserve_tickets(uuid, uuid, integer, text, text, json),
  public.test_submit_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json),
  public.test_submit_venue_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json)
TO harmonise_test_runtime;

ALTER FUNCTION harmonise_test.reconcile_run(uuid) RENAME TO reconcile_run_original;
REVOKE ALL ON FUNCTION harmonise_test.reconcile_run_original(uuid)
  FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;

CREATE FUNCTION harmonise_test.reconcile_run(requested_run uuid)
RETURNS TABLE(issue text, record_type text, record_id text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
  SELECT original.issue, original.record_type, original.record_id
  FROM harmonise_test.reconcile_run_original(requested_run) original
  WHERE NOT (
    original.record_type IN ('ticket_types', 'ticket_reservations', 'reviews')
    AND (
      original.issue = 'provenance_or_owner_mismatch'
      OR (original.issue = 'unmarked_dependent_record' AND EXISTS (
        SELECT 1 FROM harmonise_test.provenance p
        WHERE p.run_id = requested_run AND p.record_type = original.record_type
          AND p.record_id = original.record_id AND p.deleted_at IS NULL
      ))
    )
  )
  UNION ALL
  SELECT 'provenance_or_owner_mismatch', p.record_type, p.record_id
  FROM harmonise_test.provenance p
  LEFT JOIN harmonise_test.sessions s
    ON s.session_id = p.created_by_session AND s.run_id = p.run_id
  LEFT JOIN harmonise_test.approved_accounts a
    ON a.run_id = p.run_id AND a.user_id = s.user_id
  WHERE p.run_id = requested_run
    AND p.record_type IN ('ticket_types', 'ticket_reservations', 'reviews')
    AND (
      a.user_id IS NULL
      OR (p.deleted_at IS NULL AND (
        NOT EXISTS (
          SELECT 1 FROM harmonise_test.provenance parent
          WHERE parent.record_type = 'events' AND parent.record_id = p.event_id::text
            AND parent.run_id = requested_run AND parent.deleted_at IS NULL
        )
        OR NOT CASE p.record_type
          WHEN 'ticket_types' THEN EXISTS (
            SELECT 1 FROM public.ticket_types t
            WHERE t.id::text = p.record_id AND t.event_id = p.event_id
          )
          WHEN 'ticket_reservations' THEN EXISTS (
            SELECT 1 FROM public.ticket_reservations t
            JOIN harmonise_test.provenance tp
              ON tp.record_type = 'ticket_types' AND tp.record_id = t.ticket_type_id::text
                AND tp.event_id = t.event_id AND tp.run_id = requested_run AND tp.deleted_at IS NULL
            WHERE t.id::text = p.record_id AND t.event_id = p.event_id
          )
          WHEN 'reviews' THEN EXISTS (
            SELECT 1 FROM public.reviews t
            WHERE t.id::text = p.record_id AND t.event_id = p.event_id
              AND t.reviewer_id = s.user_id
          )
          ELSE false
        END
      ))
      OR (p.deleted_at IS NOT NULL AND CASE p.record_type
        WHEN 'ticket_types' THEN EXISTS (SELECT 1 FROM public.ticket_types t WHERE t.id::text = p.record_id)
        WHEN 'ticket_reservations' THEN EXISTS (SELECT 1 FROM public.ticket_reservations t WHERE t.id::text = p.record_id)
        WHEN 'reviews' THEN EXISTS (SELECT 1 FROM public.reviews t WHERE t.id::text = p.record_id)
        ELSE true
      END)
    )
$$;
REVOKE ALL ON FUNCTION harmonise_test.reconcile_run(uuid) FROM PUBLIC, harmonise_test_runtime;
GRANT EXECUTE ON FUNCTION harmonise_test.reconcile_run(uuid) TO harmonise_test_operator;

CREATE OR REPLACE FUNCTION harmonise_test.cleanup_run(requested_run uuid)
RETURNS void LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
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
  PERFORM set_config('harmonise_test.cleanup_capability', cleanup_key, true);

  INSERT INTO harmonise_test.mutation_history
    (run_id, session_id, record_type, record_id, operation)
  SELECT p.run_id, p.created_by_session, p.record_type, p.record_id, 'DELETE'
  FROM harmonise_test.provenance p
  WHERE p.run_id = requested_run
    AND p.record_type = 'venue_availability'
    AND p.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.venue_availability availability
      WHERE availability.venue_id = p.record_id
    );
  UPDATE harmonise_test.provenance p
  SET deleted_at = clock_timestamp()
  WHERE p.run_id = requested_run
    AND p.record_type = 'venue_availability'
    AND p.deleted_at IS NULL
    AND NOT EXISTS (
      SELECT 1 FROM public.venue_availability availability
      WHERE availability.venue_id = p.record_id
    );

  SELECT count(*) INTO issue_count
  FROM harmonise_test.reconcile_run(requested_run);
  IF issue_count <> 0 THEN
    RAISE EXCEPTION 'Run reconciliation failed; cleanup was aborted.';
  END IF;

  DELETE FROM public.reviews row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'reviews'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.ticket_reservations row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'ticket_reservations'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
  DELETE FROM public.ticket_types row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'ticket_types'
    AND p.deleted_at IS NULL AND p.record_id = row_data.id::text;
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
