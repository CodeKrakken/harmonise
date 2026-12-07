CREATE TABLE public.venue_availability (
  venue_id text PRIMARY KEY
    REFERENCES public.venue_profiles (profile_id) ON DELETE CASCADE,
  calendar_enabled boolean NOT NULL DEFAULT false,
  available_dates date[] NOT NULL DEFAULT '{}'
);

CREATE TABLE public.venue_booking_requests (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  event_title text NOT NULL,
  event_date date NOT NULL,
  venue_id text NOT NULL
    REFERENCES public.venue_profiles (profile_id),
  promoter_name text NOT NULL,
  status text NOT NULL
    CHECK (status IN ('pending', 'accepted', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  CONSTRAINT venue_booking_requests_state_valid CHECK (
    (status = 'pending' AND responded_at IS NULL)
    OR (status IN ('accepted', 'rejected') AND responded_at IS NOT NULL)
  ),
  FOREIGN KEY (event_id, event_date)
    REFERENCES public.events (id, event_date)
);

CREATE UNIQUE INDEX venue_booking_requests_one_active_event
  ON public.venue_booking_requests (event_id)
  WHERE status IN ('pending', 'accepted');

CREATE UNIQUE INDEX venue_booking_requests_one_venue_date
  ON public.venue_booking_requests (venue_id, event_date)
  WHERE status = 'accepted';

CREATE VIEW public.accepted_event_venues AS
  SELECT request.event_id, request.venue_id
  FROM public.venue_booking_requests request
  JOIN public.events event ON event.id = request.event_id
  WHERE request.status = 'accepted' AND event.status <> 'draft';

CREATE FUNCTION public.save_venue_availability(
  requested_calendar_enabled boolean,
  requested_dates date[],
  hasura_session json
)
RETURNS SETOF public.venue_availability
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  unique_dates date[];
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user' THEN
    RAISE EXCEPTION 'Only venues can manage availability.';
  END IF;
  PERFORM 1 FROM public.venue_profiles
    WHERE profile_id = actor FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Only venues can manage availability.';
  END IF;
  IF requested_calendar_enabled IS NULL OR requested_dates IS NULL
    OR COALESCE(array_ndims(requested_dates), 1) <> 1
    OR EXISTS (
      SELECT 1 FROM unnest(requested_dates) AS day(value)
      WHERE value IS NULL OR NOT isfinite(value)
        OR value < DATE '0001-01-01' OR value > DATE '9999-12-31'
    )
  THEN
    RAISE EXCEPTION 'Enter valid availability dates.';
  END IF;

  SELECT ARRAY(
    SELECT day.value
    FROM unnest(requested_dates) WITH ORDINALITY AS day(value, position)
    GROUP BY day.value ORDER BY min(day.position)
  ) INTO unique_dates;

  RETURN QUERY INSERT INTO public.venue_availability
    (venue_id, calendar_enabled, available_dates)
    VALUES (actor, requested_calendar_enabled, unique_dates)
    ON CONFLICT (venue_id) DO UPDATE
      SET calendar_enabled = EXCLUDED.calendar_enabled,
        available_dates = EXCLUDED.available_dates
    RETURNING *;
END;
$$;

CREATE FUNCTION public.assert_venue_available(
  requested_venue_id text,
  requested_date date
)
RETURNS void LANGUAGE plpgsql AS $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.venue_booking_requests
    WHERE venue_id = requested_venue_id
      AND event_date = requested_date AND status = 'accepted'
  ) THEN
    RAISE EXCEPTION
      'This venue is already booked on the event date.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.venue_availability
    WHERE venue_id = requested_venue_id AND calendar_enabled
      AND NOT (requested_date = ANY(available_dates))
  ) THEN
    RAISE EXCEPTION
      'This venue is not available on the event date.';
  END IF;
END;
$$;

CREATE FUNCTION public.request_venue(
  request_id uuid,
  requested_event_id uuid,
  requested_venue_id text,
  hasura_session json
)
RETURNS SETOF public.venue_booking_requests
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can request a venue.';
  END IF;

  SELECT * INTO selected_event FROM public.events
    WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found.';
  END IF;
  IF selected_event.promoter_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'This event does not belong to you.';
  END IF;
  IF selected_event.status <> 'open' THEN
    RAISE EXCEPTION 'Only open events can request a venue.';
  END IF;

  PERFORM 1 FROM public.venue_profiles
    WHERE profile_id = requested_venue_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venue not found.';
  END IF;

  PERFORM public.assert_venue_available(
    requested_venue_id, selected_event.event_date
  );
  IF EXISTS (
    SELECT 1 FROM public.venue_booking_requests
    WHERE event_id = selected_event.id
      AND status IN ('pending', 'accepted')
  ) THEN
    RAISE EXCEPTION 'An active venue request already exists.';
  END IF;

  RETURN QUERY INSERT INTO public.venue_booking_requests
    (id, event_id, event_title, event_date, venue_id, promoter_name, status)
    SELECT request_id, selected_event.id, selected_event.title,
      selected_event.event_date, requested_venue_id, account.name, 'pending'
    FROM public.user_accounts account WHERE account.id = actor
    RETURNING *;
END;
$$;

CREATE FUNCTION public.respond_to_venue_request(
  requested_request_id uuid,
  decision text,
  hasura_session json
)
RETURNS SETOF public.venue_booking_requests
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_request public.venue_booking_requests%ROWTYPE;
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.venue_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only venues can respond to booking requests.';
  END IF;

  SELECT * INTO selected_request FROM public.venue_booking_requests
    WHERE id = requested_request_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Venue request not found.';
  END IF;
  IF selected_request.venue_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'This request does not belong to your venue.';
  END IF;

  SELECT * INTO selected_event FROM public.events
    WHERE id = selected_request.event_id FOR UPDATE;
  PERFORM 1 FROM public.venue_profiles
    WHERE profile_id = actor FOR UPDATE;
  SELECT * INTO selected_request FROM public.venue_booking_requests
    WHERE id = requested_request_id FOR UPDATE;

  IF selected_request.venue_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'This request does not belong to your venue.';
  END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'reject') THEN
    RAISE EXCEPTION 'Choose to accept or reject the request.';
  END IF;
  IF selected_request.status <> 'pending' THEN
    RAISE EXCEPTION 'This venue request is no longer pending.';
  END IF;
  IF selected_event.status <> 'open' THEN
    RAISE EXCEPTION 'Only open events can be booked.';
  END IF;
  IF decision = 'accept' THEN
    PERFORM public.assert_venue_available(actor, selected_event.event_date);
  END IF;

  RETURN QUERY UPDATE public.venue_booking_requests
    SET status = CASE WHEN decision = 'accept'
      THEN 'accepted' ELSE 'rejected' END,
      responded_at = now()
    WHERE id = requested_request_id RETURNING *;
END;
$$;
