-- Refuse to erase run history; preserve all test records and approvals.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM harmonise_test.runs)
     OR EXISTS (SELECT 1 FROM harmonise_test.provenance)
     OR EXISTS (SELECT 1 FROM harmonise_test.mutation_history) THEN
    RAISE EXCEPTION 'Cannot remove test provenance while run history exists.';
  END IF;
END;
$$;

DROP TRIGGER test_provenance_events ON public.events;
DROP TRIGGER test_provenance_slots ON public.performance_slots;
DROP TRIGGER test_provenance_applications ON public.gig_applications;
DROP TRIGGER test_provenance_bookings ON public.confirmed_bookings;
DROP TRIGGER test_provenance_requests ON public.venue_booking_requests;
DROP TRIGGER test_provenance_availability ON public.venue_availability;
DROP FUNCTION public.test_publish_event(uuid, text, text, text, text, integer, integer, jsonb, json);
DROP FUNCTION public.test_edit_event(uuid, text, text, text, text, integer, integer, jsonb, json);
DROP FUNCTION public.test_complete_event(uuid, json);
DROP FUNCTION public.test_cancel_event(uuid, json);
DROP FUNCTION public.test_apply_to_slot(uuid, uuid, text, json);
DROP FUNCTION public.test_invite_application(uuid, json);
DROP FUNCTION public.test_respond_to_invitation(uuid, text, json);
DROP FUNCTION public.test_decline_applications(uuid[], json);
DROP FUNCTION public.test_save_venue_availability(boolean, date[], json);
DROP FUNCTION public.test_request_venue(uuid, uuid, text, json);
DROP FUNCTION public.test_respond_to_venue_request(uuid, text, json);
DROP SCHEMA harmonise_test CASCADE;
