ALTER TABLE public.venue_profiles
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN postcode text NOT NULL DEFAULT '',
  ADD CONSTRAINT venue_location_trimmed CHECK (city = btrim(city) AND postcode = btrim(postcode));

ALTER TABLE public.events
  ADD COLUMN location_venue_id text REFERENCES public.venue_profiles(profile_id),
  ADD COLUMN location_venue_name text,
  ADD COLUMN city text NOT NULL DEFAULT '',
  ADD COLUMN postcode text NOT NULL DEFAULT '',
  ADD COLUMN currency_code text,
  ADD COLUMN currency_symbol text;

CREATE FUNCTION public.clear_stale_event_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.location IS DISTINCT FROM OLD.location
    AND NEW.location_venue_id IS NOT DISTINCT FROM OLD.location_venue_id
    AND NEW.location_venue_name IS NOT DISTINCT FROM OLD.location_venue_name
    AND NEW.city IS NOT DISTINCT FROM OLD.city
    AND NEW.postcode IS NOT DISTINCT FROM OLD.postcode
  THEN
    NEW.location_venue_id := NULL;
    NEW.location_venue_name := NULL;
    NEW.city := '';
    NEW.postcode := '';
    NEW.currency_code := NULL;
    NEW.currency_symbol := NULL;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER clear_stale_event_location
  BEFORE UPDATE OF location ON public.events
  FOR EACH ROW EXECUTE FUNCTION public.clear_stale_event_location();

CREATE FUNCTION public.set_event_location(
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
