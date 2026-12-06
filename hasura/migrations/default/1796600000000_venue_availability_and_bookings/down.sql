DROP VIEW public.accepted_event_venues;
DROP FUNCTION public.respond_to_venue_request(uuid, text, json);
DROP FUNCTION public.request_venue(uuid, uuid, text, json);
DROP FUNCTION public.assert_venue_available(text, date);
DROP FUNCTION public.save_venue_availability(boolean, date[], json);
DROP TABLE public.venue_booking_requests;
DROP TABLE public.venue_availability;
