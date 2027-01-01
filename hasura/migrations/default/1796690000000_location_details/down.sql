DROP FUNCTION public.set_event_location(uuid, text, text, text, json);
DROP TRIGGER clear_stale_event_location ON public.events;
DROP FUNCTION public.clear_stale_event_location();
ALTER TABLE public.events
  DROP COLUMN location_venue_id, DROP COLUMN location_venue_name,
  DROP COLUMN city, DROP COLUMN postcode, DROP COLUMN currency_code, DROP COLUMN currency_symbol;
ALTER TABLE public.venue_profiles DROP CONSTRAINT venue_location_trimmed, DROP COLUMN city, DROP COLUMN postcode;
