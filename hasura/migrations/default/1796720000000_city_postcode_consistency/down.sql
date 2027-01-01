DROP TRIGGER detach_deleted_venue_from_events ON public.venue_profiles;
DROP FUNCTION public.detach_deleted_venue_from_events();
DROP TRIGGER sync_event_venue_name ON public.profiles;
DROP FUNCTION public.sync_event_venue_name();
DROP TRIGGER sync_event_location_from_venue ON public.venue_profiles;
DROP FUNCTION public.sync_event_location_from_venue();
ALTER TABLE public.venue_profiles DROP CONSTRAINT venue_postcode_format;
ALTER TABLE public.events
  DROP CONSTRAINT event_location_currency_consistent,
  DROP CONSTRAINT event_venue_location_consistent,
  DROP CONSTRAINT event_postcode_format,
  DROP CONSTRAINT event_location_trimmed,
  DROP CONSTRAINT event_city_postcode_pair;
