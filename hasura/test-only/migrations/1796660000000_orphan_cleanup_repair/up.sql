CREATE OR REPLACE FUNCTION harmonise_test.cleanup_run(requested_run uuid)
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

CREATE OR REPLACE FUNCTION harmonise_test.enforce_provenance()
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
          AND deleted_at IS NULL
      ) THEN
        RETURN OLD;
      END IF;
      RAISE EXCEPTION 'Parent event not found.';
    END IF;
    SELECT run_id INTO parent_run FROM harmonise_test.provenance
      WHERE record_type = 'events' AND record_id = parent_event::text
        AND deleted_at IS NULL;
    IF parent_run IS NOT NULL THEN
      IF current_setting('transaction_isolation') <> 'read committed' THEN
        RAISE EXCEPTION 'Protected records require read committed isolation.';
      END IF;
    END IF;
  END IF;
  SELECT run_id INTO record_run FROM harmonise_test.provenance
    WHERE record_type = TG_TABLE_NAME AND record_id = record_key
      AND deleted_at IS NULL;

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
    IF TG_TABLE_NAME = 'venue_availability' AND record_run IS NULL
       AND EXISTS (
         SELECT 1 FROM harmonise_test.provenance
         WHERE record_type = 'venue_availability'
           AND record_id = record_key
           AND deleted_at IS NOT NULL
       ) THEN
      UPDATE harmonise_test.provenance
      SET deleted_at = NULL,
          run_id = binding.run_id,
          created_by_session = binding.session_id,
          event_id = NULL
      WHERE record_type = 'venue_availability'
        AND record_id = record_key
        AND deleted_at IS NOT NULL;
      record_run := binding.run_id;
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
