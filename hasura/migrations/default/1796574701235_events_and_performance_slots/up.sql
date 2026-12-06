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

CREATE FUNCTION public.edit_event(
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
  selected_event public.events%ROWTYPE;
  slot jsonb;
  slot_id uuid;
  slot_ids uuid[] := ARRAY[]::uuid[];
  duration numeric;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can edit events.';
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
    RAISE EXCEPTION 'Only open events can be edited.';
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

  FOR slot IN SELECT value FROM jsonb_array_elements(requested_slots)
  LOOP
    IF jsonb_typeof(slot) IS DISTINCT FROM 'object'
      OR jsonb_typeof(slot->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'title') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'genre') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'startTime') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'durationMinutes') IS DISTINCT FROM 'number'
      OR jsonb_typeof(slot->'status') IS DISTINCT FROM 'string'
      OR slot->>'status' NOT IN ('available', 'filled', 'cancelled')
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
    slot_id := (slot->>'id')::uuid;
    IF slot_id = ANY(slot_ids) THEN
      RAISE EXCEPTION 'Performance slot ids must be unique.';
    END IF;
    slot_ids := array_append(slot_ids, slot_id);

    IF EXISTS (
      SELECT 1 FROM public.performance_slots
      WHERE id = slot_id AND event_id <> requested_event_id
    ) THEN
      RAISE EXCEPTION 'Performance slot does not belong to this event.';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.performance_slots
      WHERE id = slot_id AND event_id = requested_event_id
    ) THEN
      UPDATE public.performance_slots
      SET title = regexp_replace(slot->>'title', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
        genre = regexp_replace(slot->>'genre', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
        start_time = (slot->>'startTime')::time,
        duration_minutes = duration::integer,
        financial_terms = slot->'financialTerms'
      WHERE id = slot_id AND event_id = requested_event_id;
    ELSE
      IF slot->>'status' IS DISTINCT FROM 'available' THEN
        RAISE EXCEPTION 'New performance slots must be available.';
      END IF;
      INSERT INTO public.performance_slots (
        id, event_id, title, genre, start_time, duration_minutes,
        financial_terms, status
      ) VALUES (
        slot_id, requested_event_id,
        regexp_replace(slot->>'title', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
        regexp_replace(slot->>'genre', '^[[:space:]]+|[[:space:]]+$', '', 'g'),
        (slot->>'startTime')::time, duration::integer,
        slot->'financialTerms', 'available'
      );
    END IF;
  END LOOP;

  IF EXISTS (
    SELECT 1 FROM public.performance_slots
    WHERE event_id = requested_event_id
      AND status <> 'available'
      AND NOT (id = ANY(slot_ids))
  ) THEN
    RAISE EXCEPTION 'Filled or cancelled slots cannot be removed.';
  END IF;
  DELETE FROM public.performance_slots
  WHERE event_id = requested_event_id AND NOT (id = ANY(slot_ids));

  UPDATE public.events
  SET title = regexp_replace(event_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    description = regexp_replace(event_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    starts_at = event_starts_at::timestamptz,
    location = regexp_replace(event_location, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    ticket_price_pence = event_ticket_price_pence,
    capacity = event_capacity
  WHERE id = requested_event_id;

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
