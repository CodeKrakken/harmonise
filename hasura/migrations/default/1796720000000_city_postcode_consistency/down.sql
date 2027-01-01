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

CREATE OR REPLACE FUNCTION public.set_event_location(
  requested_event_id uuid, requested_venue_id text, requested_city text,
  requested_postcode text, hasura_session json
) RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  venue_name text;
  city_value text := trim(coalesce(requested_city, ''));
  postcode_value text := trim(coalesce(requested_postcode, ''));
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can set gig locations.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.promoter_id IS DISTINCT FROM actor
    OR selected_event.status NOT IN ('open', 'draft')
  THEN RAISE EXCEPTION 'This gig is unavailable or does not belong to you.'; END IF;
  IF requested_venue_id IS NOT NULL THEN
    SELECT p.name, trim(v.city), trim(v.postcode)
      INTO venue_name, city_value, postcode_value
      FROM public.venue_profiles v JOIN public.profiles p ON p.id = v.profile_id
      WHERE v.profile_id = requested_venue_id;
    IF NOT FOUND OR city_value = '' OR postcode_value = '' THEN
      RAISE EXCEPTION 'This venue does not have a city and postcode.';
    END IF;
  END IF;
  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;
REVOKE ALL ON FUNCTION public.set_event_location(uuid, text, text, text, json) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.set_event_location(uuid, text, text, text, json) TO CURRENT_USER;
