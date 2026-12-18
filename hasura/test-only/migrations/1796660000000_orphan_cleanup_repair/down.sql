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
  ORDER BY e.id FOR UPDATE OF e;
  SELECT count(*) INTO issue_count FROM harmonise_test.reconcile_run(requested_run);
  IF issue_count <> 0 THEN RAISE EXCEPTION 'Run reconciliation failed; cleanup was aborted.'; END IF;
  PERFORM set_config('harmonise_test.cleanup_capability', cleanup_key, true);
  DELETE FROM public.confirmed_bookings row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='confirmed_bookings' AND p.deleted_at IS NULL AND p.record_id=row_data.id::text;
  DELETE FROM public.gig_applications row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='gig_applications' AND p.deleted_at IS NULL AND p.record_id=row_data.id::text;
  DELETE FROM public.venue_booking_requests row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='venue_booking_requests' AND p.deleted_at IS NULL AND p.record_id=row_data.id::text;
  DELETE FROM public.performance_slots row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='performance_slots' AND p.deleted_at IS NULL AND p.record_id=row_data.id::text;
  DELETE FROM public.events row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='events' AND p.deleted_at IS NULL AND p.record_id=row_data.id::text;
  DELETE FROM public.venue_availability row_data USING harmonise_test.provenance p
    WHERE p.run_id=requested_run AND p.record_type='venue_availability' AND p.deleted_at IS NULL AND p.record_id=row_data.venue_id;
  SELECT count(*) INTO issue_count FROM harmonise_test.reconcile_run(requested_run);
  IF issue_count <> 0 THEN RAISE EXCEPTION 'Post-cleanup reconciliation failed; cleanup was rolled back.'; END IF;
  PERFORM set_config('harmonise_test.cleanup_capability', '', true);
END;
$$;
