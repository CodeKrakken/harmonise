ALTER TABLE public.events
  ADD CONSTRAINT event_city_postcode_pair CHECK (
    (city = '' AND postcode = '') OR (city <> '' AND postcode <> '')
  ),
  ADD CONSTRAINT event_location_trimmed CHECK (
    city = btrim(city) AND postcode = btrim(postcode)
  ),
  ADD CONSTRAINT event_postcode_format CHECK (
    postcode = '' OR postcode ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
  ),
  ADD CONSTRAINT event_venue_location_consistent CHECK (
    (location_venue_id IS NULL AND location_venue_name IS NULL)
    OR (location_venue_id IS NOT NULL AND location_venue_name IS NOT NULL
      AND city <> '' AND postcode <> '')
  ),
  ADD CONSTRAINT event_location_currency_consistent CHECK (
    (city = '' AND currency_code IS NULL AND currency_symbol IS NULL)
    OR (city <> '' AND currency_code = 'GBP' AND currency_symbol = '£')
  );

CREATE OR REPLACE FUNCTION public.set_event_location(
  requested_event_id uuid, requested_venue_id text, requested_city text,
  requested_postcode text, hasura_session json
) RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  venue_name text;
  city_value text := regexp_replace(trim(coalesce(requested_city, '')), '[[:space:]]+', ' ', 'g');
  postcode_value text := upper(regexp_replace(trim(coalesce(requested_postcode, '')), '[[:space:]]+', ' ', 'g'));
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can set gig locations.'; END IF;

  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.promoter_id IS DISTINCT FROM actor
    OR selected_event.status NOT IN ('open', 'draft')
  THEN RAISE EXCEPTION 'This gig is unavailable or does not belong to you.'; END IF;

  IF requested_venue_id IS NOT NULL THEN
    SELECT p.name, trim(v.city), upper(regexp_replace(trim(v.postcode), '[[:space:]]+', ' ', 'g'))
      INTO venue_name, city_value, postcode_value
      FROM public.venue_profiles v JOIN public.profiles p ON p.id = v.profile_id
      WHERE v.profile_id = requested_venue_id;
    IF NOT FOUND OR city_value = '' OR postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}) ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ~* '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2}) ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
 THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();

    THEN RAISE EXCEPTION 'This venue does not have a valid city and postcode.'; END IF;
  ELSE
    IF (city_value = '') <> (postcode_value = '') THEN
      RAISE EXCEPTION 'Enter both a city and postcode, or leave both blank.';
    END IF;
    IF postcode_value <> '' AND postcode_value !~*
      '^(GIR 0AA|[A-Z]{1,2}[0-9][A-Z0-9]? [0-9][A-Z]{2})$'
    THEN
      RAISE EXCEPTION 'Enter a valid full UK postcode.';
    END IF;
  END IF;

  RETURN QUERY UPDATE public.events SET
    location_venue_id = requested_venue_id,
    location_venue_name = venue_name,
    location = CASE WHEN venue_name IS NOT NULL THEN venue_name
      WHEN city_value <> '' THEN city_value
      WHEN selected_event.location_venue_id IS NOT NULL THEN selected_event.city
      ELSE location END,
    city = city_value,
    postcode = postcode_value,
    currency_code = CASE WHEN city_value = '' THEN NULL ELSE 'GBP' END,
    currency_symbol = CASE WHEN city_value = '' THEN NULL ELSE '£' END
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.sync_event_location_from_venue() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.city IS DISTINCT FROM OLD.city OR NEW.postcode IS DISTINCT FROM OLD.postcode THEN
    UPDATE public.events e SET
      location_venue_id = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_id
        ELSE NULL END,
      location_venue_name = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location_venue_name
        ELSE NULL END,
      location = CASE
        WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN e.location
        ELSE e.city END,
      city = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN trim(NEW.city) ELSE e.city END,
      postcode = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> ''
        THEN upper(regexp_replace(trim(NEW.postcode), '[[:space:]]+', ' ', 'g')) ELSE e.postcode END,
      currency_code = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN 'GBP' ELSE e.currency_code END,
      currency_symbol = CASE WHEN trim(NEW.city) <> '' AND trim(NEW.postcode) <> '' THEN '£' ELSE e.currency_symbol END
    WHERE e.location_venue_id = NEW.profile_id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_location_from_venue
  AFTER UPDATE OF city, postcode ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_location_from_venue();

CREATE FUNCTION public.sync_event_venue_name() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.name IS DISTINCT FROM OLD.name THEN
    UPDATE public.events SET location_venue_name = NEW.name, location = NEW.name
    WHERE location_venue_id = NEW.id;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER sync_event_venue_name
  AFTER UPDATE OF name ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.sync_event_venue_name();

CREATE FUNCTION public.detach_deleted_venue_from_events() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  UPDATE public.events SET
    location_venue_id = NULL,
    location_venue_name = NULL,
    location = city
  WHERE location_venue_id = OLD.profile_id;
  RETURN OLD;
END;
$$;
CREATE TRIGGER detach_deleted_venue_from_events
  BEFORE DELETE ON public.venue_profiles
  FOR EACH ROW EXECUTE FUNCTION public.detach_deleted_venue_from_events();
