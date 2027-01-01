-- Apply in the same transaction as the separate-invitations migration.

ALTER TABLE harmonise_test.provenance DROP CONSTRAINT provenance_record_type_check;
ALTER TABLE harmonise_test.provenance ADD CONSTRAINT provenance_record_type_check
  CHECK (record_type IN ('events', 'performance_slots', 'gig_applications', 'gig_invitations',
    'confirmed_bookings', 'venue_booking_requests', 'venue_availability', 'ticket_types',
    'ticket_reservations', 'reviews'));

CREATE FUNCTION harmonise_test.install_invitation_provenance()
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  INSERT INTO harmonise_test.provenance
    (record_type, record_id, event_id, run_id, created_by_session, created_at)
  SELECT 'gig_invitations', i.id::text, i.event_id, p.run_id, p.created_by_session, p.created_at
  FROM public.gig_invitations i
  JOIN harmonise_test.provenance p ON p.record_type = 'gig_applications'
    AND p.record_id = i.id::text AND p.event_id = i.event_id AND p.deleted_at IS NULL;

  CREATE TRIGGER test_provenance_invitations BEFORE INSERT OR UPDATE ON public.gig_invitations
    FOR EACH ROW EXECUTE FUNCTION harmonise_test.enforce_provenance();
  CREATE TRIGGER test_provenance_cleanup_invitations BEFORE DELETE ON public.gig_invitations
    FOR EACH ROW EXECUTE FUNCTION harmonise_test.cleanup_delete_guard();
  GRANT SELECT (id, event_id, slot_id, offered_terms) ON public.gig_invitations TO harmonise_test_runtime;
END;
$$;
REVOKE ALL ON FUNCTION harmonise_test.install_invitation_provenance()
  FROM PUBLIC, harmonise_test_runtime, harmonise_test_operator;

CREATE OR REPLACE FUNCTION harmonise_test.assert_cancellable(requested_event_id uuid, run_id uuid)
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
      UNION ALL SELECT 'gig_invitations', id FROM public.gig_invitations WHERE event_id = requested_event_id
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
    LEFT JOIN public.gig_invitations i ON i.id = a.id
    WHERE b.event_id = requested_event_id
      AND (a.id IS NULL OR a.event_id IS DISTINCT FROM b.event_id
        OR i.slot_id IS DISTINCT FROM b.slot_id OR i.event_id IS DISTINCT FROM b.event_id
        OR a.band_id IS DISTINCT FROM b.band_id)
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
        WHEN 'gig_invitations' THEN NOT EXISTS (
          SELECT 1 FROM public.gig_invitations i WHERE i.id::text = p.record_id AND i.event_id = requested_event_id)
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

CREATE OR REPLACE FUNCTION harmonise_test.reconcile_run_original(requested_run uuid)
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
        WHEN 'gig_invitations' THEN creator.account_type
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
          JOIN harmonise_test.provenance ep
            ON ep.record_type = 'events' AND ep.record_id = application.event_id::text
              AND ep.run_id = requested_run AND ep.deleted_at IS NULL
          JOIN harmonise_test.approved_accounts a
            ON a.run_id = requested_run AND a.user_id = application.band_id
          JOIN public.user_accounts u ON u.id = a.user_id AND u.account_type = 'band'
          WHERE application.id::text = p.record_id AND application.event_id = p.event_id
        )
        WHEN 'gig_invitations' THEN EXISTS (
          SELECT 1 FROM public.gig_invitations invitation
          JOIN public.gig_applications application ON application.id = invitation.id AND application.event_id = invitation.event_id
          JOIN harmonise_test.provenance ap ON ap.record_type = 'gig_applications' AND ap.record_id = application.id::text
            AND ap.event_id = invitation.event_id AND ap.run_id = requested_run AND ap.deleted_at IS NULL
          JOIN harmonise_test.provenance sp ON sp.record_type = 'performance_slots' AND sp.record_id = invitation.slot_id::text
            AND sp.event_id = invitation.event_id AND sp.run_id = requested_run AND sp.deleted_at IS NULL
          JOIN public.events event ON event.id = invitation.event_id
          JOIN harmonise_test.approved_accounts a ON a.run_id = requested_run AND a.user_id = s.user_id
          WHERE invitation.id::text = p.record_id AND invitation.event_id = p.event_id
            AND ((creator.account_type = 'promoter' AND s.user_id = event.promoter_id)
              OR (creator.account_type = 'band' AND s.user_id = application.band_id))
        )
        WHEN 'confirmed_bookings' THEN EXISTS (
          SELECT 1 FROM public.confirmed_bookings booking
          JOIN public.gig_applications application
            ON application.id = booking.application_id
              AND application.event_id = booking.event_id
              AND application.band_id = booking.band_id
          JOIN public.gig_invitations invitation ON invitation.id = application.id
            AND invitation.event_id = booking.event_id AND invitation.slot_id = booking.slot_id
            AND invitation.offered_terms = booking.financial_terms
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
        WHEN 'gig_invitations' THEN EXISTS (SELECT 1 FROM public.gig_invitations r WHERE r.id::text = p.record_id)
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
  SELECT 'unmarked_or_foreign_child', 'gig_invitations', invitation.id::text
  FROM public.gig_invitations invitation
  JOIN run_events e ON e.event_id = invitation.event_id::text
  LEFT JOIN harmonise_test.provenance p
    ON p.record_type = 'gig_invitations' AND p.record_id = invitation.id::text
  WHERE p.run_id IS DISTINCT FROM requested_run OR p.event_id IS DISTINCT FROM invitation.event_id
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
  DELETE FROM public.gig_invitations row_data
  USING harmonise_test.provenance p
  WHERE p.run_id = requested_run AND p.record_type = 'gig_invitations'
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
