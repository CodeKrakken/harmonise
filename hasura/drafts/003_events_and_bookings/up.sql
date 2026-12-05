CREATE TABLE public.events (
  id uuid PRIMARY KEY,
  promoter_id text NOT NULL
    REFERENCES public.promoter_profiles (profile_id),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  starts_at timestamptz NOT NULL CHECK (isfinite(starts_at)),
  event_date date GENERATED ALWAYS AS (
    (starts_at AT TIME ZONE 'Europe/London')::date
  ) STORED,
  location text NOT NULL CHECK (length(trim(location)) > 0),
  ticket_price_pence integer NOT NULL CHECK (ticket_price_pence >= 0),
  capacity integer NOT NULL CHECK (capacity > 0),
  status text NOT NULL
    CHECK (status IN ('draft', 'open', 'cancelled', 'completed')),
  UNIQUE (id, event_date)
);

CREATE TABLE public.performance_slots (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  genre text NOT NULL CHECK (length(trim(genre)) > 0),
  start_time time NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  financial_terms jsonb NOT NULL
    CHECK ((
      CASE financial_terms->>'type'
        WHEN 'no_guarantee' THEN true
        WHEN 'fixed_fee' THEN
          CASE WHEN jsonb_typeof(financial_terms->'amountPence') = 'number'
            THEN (financial_terms->>'amountPence')::numeric >= 0
            ELSE false END
        WHEN 'percentage_ticket_revenue' THEN
          CASE WHEN jsonb_typeof(financial_terms->'percentage') = 'number'
            THEN (financial_terms->>'percentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        WHEN 'door_split' THEN
          CASE WHEN jsonb_typeof(financial_terms->'bandPercentage') = 'number'
            THEN (financial_terms->>'bandPercentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        WHEN 'guaranteed_minimum_plus_percentage' THEN
          CASE WHEN
            jsonb_typeof(financial_terms->'minimumPence') = 'number'
            AND jsonb_typeof(financial_terms->'percentage') = 'number'
            THEN (financial_terms->>'minimumPence')::numeric >= 0
              AND (financial_terms->>'percentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        ELSE false
      END
    ) IS TRUE),
  status text NOT NULL
    CHECK (status IN ('available', 'filled', 'cancelled')),
  UNIQUE (id, event_id)
);

CREATE TABLE public.gig_applications (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events (id),
  slot_id uuid NOT NULL,
  band_id text NOT NULL REFERENCES public.band_profiles (profile_id),
  band_name text NOT NULL,
  message text NOT NULL DEFAULT '',
  status text NOT NULL
    CHECK (status IN ('pending', 'invited', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  invited_at timestamptz,
  responded_at timestamptz,
  offered_terms jsonb,
  CONSTRAINT gig_applications_state_valid CHECK (
    CASE status
      WHEN 'pending' THEN
        invited_at IS NULL AND responded_at IS NULL
          AND offered_terms IS NULL
      WHEN 'invited' THEN
        invited_at IS NOT NULL AND responded_at IS NULL
          AND (jsonb_typeof(offered_terms) = 'object') IS TRUE
      WHEN 'accepted' THEN
        invited_at IS NOT NULL AND responded_at IS NOT NULL
          AND (jsonb_typeof(offered_terms) = 'object') IS TRUE
      WHEN 'declined' THEN
        responded_at IS NOT NULL AND (
          (invited_at IS NULL AND offered_terms IS NULL)
          OR (invited_at IS NOT NULL
            AND (jsonb_typeof(offered_terms) = 'object') IS TRUE)
        )
      ELSE false
    END
  ),
  FOREIGN KEY (slot_id, event_id)
    REFERENCES public.performance_slots (id, event_id),
  UNIQUE (slot_id, band_id)
);

CREATE UNIQUE INDEX gig_applications_one_active_invitation
  ON public.gig_applications (slot_id)
  WHERE status IN ('invited', 'accepted');

CREATE TABLE public.venue_availability (
  venue_id text PRIMARY KEY
    REFERENCES public.venue_profiles (profile_id),
  calendar_enabled boolean NOT NULL DEFAULT false,
  available_dates date[] NOT NULL DEFAULT '{}'
);

CREATE TABLE public.venue_booking_requests (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  event_title text NOT NULL,
  promoter_name text NOT NULL,
  event_date date NOT NULL,
  venue_id text NOT NULL REFERENCES public.venue_profiles (profile_id),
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

CREATE TABLE public.confirmed_bookings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  application_id uuid NOT NULL UNIQUE
    REFERENCES public.gig_applications (id),
  event_id uuid NOT NULL REFERENCES public.events (id),
  event_title text NOT NULL,
  slot_id uuid NOT NULL,
  slot_title text NOT NULL,
  promoter_id text NOT NULL
    REFERENCES public.promoter_profiles (profile_id),
  band_id text NOT NULL REFERENCES public.band_profiles (profile_id),
  band_name text NOT NULL,
  starts_at timestamptz NOT NULL,
  financial_terms jsonb NOT NULL,
  confirmed_at timestamptz NOT NULL DEFAULT now(),
  FOREIGN KEY (slot_id, event_id)
    REFERENCES public.performance_slots (id, event_id)
);

CREATE FUNCTION public.protect_offered_terms()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.financial_terms IS DISTINCT FROM OLD.financial_terms
    AND EXISTS (
      SELECT 1 FROM public.gig_applications
      WHERE slot_id = OLD.id AND status IN ('invited', 'accepted')
    )
  THEN
    RAISE EXCEPTION
      'Financial terms cannot change while an invitation is active.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_offered_terms
BEFORE UPDATE OF financial_terms ON public.performance_slots
FOR EACH ROW EXECUTE FUNCTION public.protect_offered_terms();

CREATE FUNCTION public.protect_confirmed_booking()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Confirmed bookings cannot be changed.';
END;
$$;

CREATE TRIGGER protect_confirmed_booking
BEFORE UPDATE OR DELETE ON public.confirmed_bookings
FOR EACH ROW EXECUTE FUNCTION public.protect_confirmed_booking();

CREATE FUNCTION public.publish_event(
  requested_event_id uuid,
  event_title text,
  event_description text,
  event_starts_at text,
  event_location text,
  event_ticket_price_pence integer,
  event_capacity integer,
  requested_slots jsonb,
  hasura_session json
)
RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  slot jsonb;
  duration numeric;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can publish events.';
  END IF;
  IF event_title IS NULL OR event_title !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Add an event title.';
  END IF;
  IF event_description IS NULL
    OR event_description !~ '[^[:space:]]'
  THEN
    RAISE EXCEPTION 'Add an event description.';
  END IF;
  IF event_starts_at IS NULL OR event_starts_at !~
    '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
  THEN
    RAISE EXCEPTION 'Enter a valid event date and time.';
  END IF;
  IF event_location IS NULL OR event_location !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Add an event location.';
  END IF;
  IF event_ticket_price_pence IS NULL OR event_ticket_price_pence < 0 THEN
    RAISE EXCEPTION 'Ticket price cannot be negative.';
  END IF;
  IF event_capacity IS NULL OR event_capacity <= 0 THEN
    RAISE EXCEPTION 'Event capacity must be positive.';
  END IF;
  IF jsonb_typeof(requested_slots) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Enter valid performance slots.';
  END IF;

  INSERT INTO public.events (
    id, promoter_id, title, description, starts_at, location,
    ticket_price_pence, capacity, status
  ) VALUES (
    requested_event_id, actor,
    regexp_replace(event_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    regexp_replace(event_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    event_starts_at::timestamptz,
    regexp_replace(event_location, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    event_ticket_price_pence, event_capacity, 'open'
  );
  FOR slot IN SELECT value FROM jsonb_array_elements(requested_slots)
  LOOP
    IF jsonb_typeof(slot) IS DISTINCT FROM 'object'
      OR jsonb_typeof(slot->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'title') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'genre') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'startTime') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'durationMinutes') IS DISTINCT FROM 'number'
      OR slot->>'status' IS DISTINCT FROM 'available'
      OR slot->>'title' !~ '[^[:space:]]'
      OR slot->>'genre' !~ '[^[:space:]]'
      OR slot->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    THEN
      RAISE EXCEPTION 'Enter valid performance slots.';
    END IF;
    duration := (slot->>'durationMinutes')::numeric;
    IF duration <= 0 OR duration <> trunc(duration)
      OR duration > 2147483647
    THEN
      RAISE EXCEPTION 'Enter valid performance slots.';
    END IF;
    INSERT INTO public.performance_slots (
      id, event_id, title, genre, start_time, duration_minutes,
      financial_terms, status
    ) VALUES (
      (slot->>'id')::uuid, requested_event_id,
      regexp_replace(slot->>'title', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      regexp_replace(slot->>'genre', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      (slot->>'startTime')::time, duration::integer,
      slot->'financialTerms', 'available'
    );
  END LOOP;

  RETURN QUERY SELECT * FROM public.events WHERE id = requested_event_id;
END;
$$;

CREATE FUNCTION public.complete_event(
  requested_event_id uuid,
  hasura_session json
)
RETURNS SETOF public.events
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
    RAISE EXCEPTION 'Only promoters can complete events.';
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
    RAISE EXCEPTION 'Only open events can be completed.';
  END IF;
  IF selected_event.starts_at > now() THEN
    RAISE EXCEPTION 'An event cannot be completed before it starts.';
  END IF;

  RETURN QUERY UPDATE public.events SET status = 'completed'
    WHERE id = requested_event_id RETURNING *;
END;
$$;

CREATE FUNCTION public.apply_to_slot(
  application_id uuid,
  requested_slot_id uuid,
  application_message text,
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.band_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only bands can apply for gigs.';
  END IF;

  SELECT * INTO selected_slot FROM public.performance_slots
    WHERE id = requested_slot_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'This performance slot is not available.';
  END IF;
  SELECT * INTO selected_event FROM public.events
    WHERE id = selected_slot.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots
    WHERE id = requested_slot_id FOR UPDATE;
  IF NOT FOUND OR selected_slot.event_id <> selected_event.id
    OR selected_event.status <> 'open'
    OR selected_slot.status <> 'available'
    OR EXISTS (
      SELECT 1 FROM public.gig_applications
      WHERE slot_id = requested_slot_id AND status = 'accepted'
    )
  THEN
    RAISE EXCEPTION 'This performance slot is not available.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.gig_applications
    WHERE slot_id = requested_slot_id AND band_id = actor
  ) THEN
    RAISE EXCEPTION 'You have already applied for this slot.';
  END IF;

  RETURN QUERY
    INSERT INTO public.gig_applications
      (id, event_id, slot_id, band_id, band_name, message, status)
    SELECT application_id, selected_event.id, selected_slot.id,
      actor, account.name, trim(application_message), 'pending'
    FROM public.user_accounts account WHERE account.id = actor
    RETURNING *;
END;
$$;

CREATE FUNCTION public.invite_application(
  requested_application_id uuid,
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;
  SELECT * INTO selected_event FROM public.events
    WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots
    WHERE id = selected_application.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id FOR UPDATE;

  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_event.promoter_id
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION
      'This application does not belong to your events.';
  END IF;
  IF selected_application.status <> 'pending' THEN
    RAISE EXCEPTION
      'Only pending applications can receive an invitation.';
  END IF;
  IF selected_event.status <> 'open'
    OR selected_slot.status <> 'available'
  THEN
    RAISE EXCEPTION 'This performance slot is not available.';
  END IF;
  IF EXISTS (
    SELECT 1 FROM public.gig_applications
    WHERE slot_id = selected_slot.id
      AND status IN ('invited', 'accepted')
  ) THEN
    RAISE EXCEPTION
      'An invitation is already pending for this slot.';
  END IF;

  RETURN QUERY UPDATE public.gig_applications
    SET status = 'invited', invited_at = now(),
      offered_terms = selected_slot.financial_terms
    WHERE id = requested_application_id RETURNING *;
END;
$$;

CREATE FUNCTION public.respond_to_invitation(
  requested_application_id uuid,
  decision text,
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;
  SELECT * INTO selected_event FROM public.events
    WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots
    WHERE id = selected_application.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id FOR UPDATE;

  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_application.band_id
    OR NOT EXISTS (
      SELECT 1 FROM public.band_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'This invitation does not belong to your band.';
  END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose to accept or decline the invitation.';
  END IF;
  IF selected_application.status <> 'invited' THEN
    RAISE EXCEPTION 'This invitation is no longer active.';
  END IF;
  IF decision = 'accept' THEN
    IF selected_event.status <> 'open'
      OR selected_slot.status <> 'available'
      OR selected_application.offered_terms IS NULL
      OR selected_application.offered_terms
        IS DISTINCT FROM selected_slot.financial_terms
    THEN
      RAISE EXCEPTION 'This performance slot is not available.';
    END IF;
    INSERT INTO public.confirmed_bookings (
      application_id, event_id, event_title, slot_id, slot_title,
      promoter_id, band_id, band_name, starts_at, financial_terms
    )
    SELECT selected_application.id, selected_event.id,
      selected_event.title, selected_slot.id, selected_slot.title,
      selected_event.promoter_id, actor, account.name,
      selected_event.starts_at, selected_application.offered_terms
    FROM public.user_accounts account WHERE account.id = actor;
    UPDATE public.performance_slots SET status = 'filled'
      WHERE id = selected_slot.id;
  END IF;

  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept'
      THEN 'accepted' ELSE 'declined' END,
      responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;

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
    (id, event_id, event_title, promoter_name, event_date,
      venue_id, status)
    SELECT request_id, selected_event.id, selected_event.title,
      account.name, selected_event.event_date, requested_venue_id, 'pending'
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

CREATE FUNCTION public.decline_applications(
  requested_application_ids uuid[],
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  requested_count bigint;
  eligible_count bigint;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can manage applications.';
  END IF;
  IF requested_application_ids IS NULL
    OR array_position(requested_application_ids, NULL) IS NOT NULL
  THEN
    RAISE EXCEPTION 'One or more applications cannot be declined.';
  END IF;

  SELECT count(DISTINCT item) INTO requested_count
    FROM unnest(requested_application_ids) AS item;
  PERFORM event.id FROM public.events event
    WHERE event.id IN (
      SELECT application.event_id FROM public.gig_applications application
      WHERE application.id = ANY(requested_application_ids)
    )
    ORDER BY event.id FOR UPDATE;
  PERFORM application.id FROM public.gig_applications application
    WHERE application.id = ANY(requested_application_ids)
    ORDER BY application.id FOR UPDATE;
  SELECT count(*) INTO eligible_count
    FROM public.gig_applications application
    JOIN public.events event ON event.id = application.event_id
    WHERE application.id = ANY(requested_application_ids)
      AND application.status = 'pending'
      AND event.promoter_id = actor;
  IF eligible_count <> requested_count THEN
    RAISE EXCEPTION 'One or more applications cannot be declined.';
  END IF;

  RETURN QUERY UPDATE public.gig_applications
    SET status = 'declined', responded_at = now()
    WHERE id = ANY(requested_application_ids) RETURNING *;
END;
$$;
