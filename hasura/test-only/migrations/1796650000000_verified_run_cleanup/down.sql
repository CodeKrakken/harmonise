DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM harmonise_test.runs) THEN
    RAISE EXCEPTION 'Cannot remove run cleanup controls while run history exists.';
  END IF;
END;
$$;

DROP TRIGGER test_provenance_cleanup_events ON public.events;
DROP TRIGGER test_provenance_cleanup_slots ON public.performance_slots;
DROP TRIGGER test_provenance_cleanup_applications ON public.gig_applications;
DROP TRIGGER test_provenance_cleanup_bookings ON public.confirmed_bookings;
DROP TRIGGER test_provenance_cleanup_requests ON public.venue_booking_requests;
DROP TRIGGER test_provenance_cleanup_availability ON public.venue_availability;
DROP TRIGGER capture_harmonise_test_run_baseline ON harmonise_test.runs;
DROP TRIGGER test_provenance_events ON public.events;
DROP TRIGGER test_provenance_slots ON public.performance_slots;
DROP TRIGGER test_provenance_applications ON public.gig_applications;
DROP TRIGGER test_provenance_bookings ON public.confirmed_bookings;
DROP TRIGGER test_provenance_requests ON public.venue_booking_requests;
DROP TRIGGER test_provenance_availability ON public.venue_availability;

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
  RAISE EXCEPTION 'Confirmed bookings cannot be changed.';
END;
$$;

DROP FUNCTION harmonise_test.cleanup_run(uuid);
DROP FUNCTION harmonise_test.cleanup_delete_guard();
DROP FUNCTION harmonise_test.complete_run(uuid);
DROP FUNCTION harmonise_test.reconcile_run(uuid);
DROP FUNCTION harmonise_test.capture_run_baseline();
ALTER TABLE harmonise_test.provenance DROP COLUMN deleted_at;
ALTER TABLE harmonise_test.runs
  DROP COLUMN completed_at,
  DROP COLUMN cleanup_capability,
  DROP COLUMN baseline_captured,
  DROP COLUMN baseline_event_ids,
  DROP COLUMN baseline_availability_venues;
ALTER TABLE harmonise_test.mutation_history
  DROP CONSTRAINT mutation_history_operation_check,
  ADD CONSTRAINT mutation_history_operation_check CHECK (operation IN ('INSERT', 'UPDATE'));
