ALTER TABLE public.performance_slots DROP COLUMN title, DROP COLUMN genre;

CREATE FUNCTION public.validate_published_event(
  event_title text, event_description text, event_starts_at text, event_location text,
  event_ticket_price_pence integer, event_capacity integer, requested_slots jsonb
) RETURNS void LANGUAGE plpgsql IMMUTABLE AS $$
BEGIN
  IF event_title IS NULL OR event_title !~ '[^[:space:]]' THEN RAISE EXCEPTION 'Add an event title.'; END IF;
  IF event_description IS NULL OR event_description !~ '[^[:space:]]' THEN RAISE EXCEPTION 'Add an event description.'; END IF;
  IF event_starts_at IS NULL OR event_starts_at !~
    '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}(:[0-9]{2}(\.[0-9]+)?)?(Z|[+-][0-9]{2}:[0-9]{2})$'
  THEN RAISE EXCEPTION 'Enter a valid event date and time.'; END IF;
  IF event_location IS NULL OR event_location !~ '[^[:space:]]' THEN RAISE EXCEPTION 'Add an event location.'; END IF;
  IF event_ticket_price_pence IS NULL OR event_ticket_price_pence < 0 THEN RAISE EXCEPTION 'Ticket price cannot be negative.'; END IF;
  IF event_capacity IS NULL OR event_capacity <= 0 THEN RAISE EXCEPTION 'Event capacity must be positive.'; END IF;
  IF jsonb_typeof(requested_slots) IS DISTINCT FROM 'array' THEN RAISE EXCEPTION 'Enter valid performance slots.'; END IF;
END;
$$;
REVOKE ALL ON FUNCTION public.validate_published_event(text, text, text, text, integer, integer, jsonb) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.validate_published_event(text, text, text, text, integer, integer, jsonb) TO CURRENT_USER;

CREATE OR REPLACE FUNCTION public.publish_event(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  slot jsonb;
  duration numeric;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can publish events.'; END IF;
  PERFORM public.validate_published_event(event_title, event_description, event_starts_at, event_location,
    event_ticket_price_pence, event_capacity, requested_slots);
  INSERT INTO public.events (id, promoter_id, title, description, starts_at, location, ticket_price_pence, capacity, status)
    VALUES (requested_event_id, actor, regexp_replace(event_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
      regexp_replace(event_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'), event_starts_at::timestamptz,
      regexp_replace(event_location, '^[[:space:]]+|[[:space:]]+$', '', 'g'), event_ticket_price_pence, event_capacity, 'open');
  FOR slot IN SELECT value FROM jsonb_array_elements(requested_slots)
  LOOP
    IF jsonb_typeof(slot) IS DISTINCT FROM 'object'
      OR jsonb_typeof(slot->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'startTime') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'durationMinutes') IS DISTINCT FROM 'number'
      OR slot->>'status' IS DISTINCT FROM 'available'
      OR slot->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    THEN RAISE EXCEPTION 'Enter valid performance slots.'; END IF;
    duration := (slot->>'durationMinutes')::numeric;
    IF duration <= 0 OR duration <> trunc(duration) OR duration > 2147483647
    THEN RAISE EXCEPTION 'Enter valid performance slots.'; END IF;
    INSERT INTO public.performance_slots (id, event_id, start_time, duration_minutes, financial_terms, status)
      VALUES ((slot->>'id')::uuid, requested_event_id, (slot->>'startTime')::time,
        duration::integer, slot->'financialTerms', 'available');
  END LOOP;
  RETURN QUERY SELECT * FROM public.events WHERE id = requested_event_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.edit_event(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  slot jsonb;
  slot_id uuid;
  slot_ids uuid[] := ARRAY[]::uuid[];
  duration numeric;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can edit events.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'Event not found.'; END IF;
  IF selected_event.promoter_id IS DISTINCT FROM actor THEN RAISE EXCEPTION 'This event does not belong to you.'; END IF;
  IF selected_event.status <> 'open' THEN RAISE EXCEPTION 'Only open events can be edited.'; END IF;
  PERFORM public.validate_published_event(event_title, event_description, event_starts_at, event_location,
    event_ticket_price_pence, event_capacity, requested_slots);
  FOR slot IN SELECT value FROM jsonb_array_elements(requested_slots)
  LOOP
    IF jsonb_typeof(slot) IS DISTINCT FROM 'object'
      OR jsonb_typeof(slot->'id') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'startTime') IS DISTINCT FROM 'string'
      OR jsonb_typeof(slot->'durationMinutes') IS DISTINCT FROM 'number'
      OR jsonb_typeof(slot->'status') IS DISTINCT FROM 'string'
      OR slot->>'status' NOT IN ('available', 'filled', 'cancelled')
      OR slot->>'startTime' !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
    THEN RAISE EXCEPTION 'Enter valid performance slots.'; END IF;
    duration := (slot->>'durationMinutes')::numeric;
    IF duration <= 0 OR duration <> trunc(duration) OR duration > 2147483647
    THEN RAISE EXCEPTION 'Enter valid performance slots.'; END IF;
    slot_id := (slot->>'id')::uuid;
    IF slot_id = ANY(slot_ids) THEN RAISE EXCEPTION 'Performance slot ids must be unique.'; END IF;
    slot_ids := array_append(slot_ids, slot_id);
    IF EXISTS (SELECT 1 FROM public.performance_slots WHERE id = slot_id AND event_id <> requested_event_id)
    THEN RAISE EXCEPTION 'Performance slot does not belong to this event.'; END IF;
    IF EXISTS (SELECT 1 FROM public.performance_slots WHERE id = slot_id AND event_id = requested_event_id) THEN
      UPDATE public.performance_slots SET start_time = (slot->>'startTime')::time,
        duration_minutes = duration::integer, financial_terms = slot->'financialTerms'
      WHERE id = slot_id AND event_id = requested_event_id;
    ELSE
      IF slot->>'status' IS DISTINCT FROM 'available' THEN RAISE EXCEPTION 'New performance slots must be available.'; END IF;
      INSERT INTO public.performance_slots (id, event_id, start_time, duration_minutes, financial_terms, status)
        VALUES (slot_id, requested_event_id, (slot->>'startTime')::time, duration::integer, slot->'financialTerms', 'available');
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM public.performance_slots WHERE event_id = requested_event_id
    AND status <> 'available' AND NOT (id = ANY(slot_ids)))
  THEN RAISE EXCEPTION 'Filled or cancelled slots cannot be removed.'; END IF;
  DELETE FROM public.performance_slots WHERE event_id = requested_event_id AND NOT (id = ANY(slot_ids));
  UPDATE public.events SET title = regexp_replace(event_title, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    description = regexp_replace(event_description, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    starts_at = event_starts_at::timestamptz, location = regexp_replace(event_location, '^[[:space:]]+|[[:space:]]+$', '', 'g'),
    ticket_price_pence = event_ticket_price_pence, capacity = event_capacity
    WHERE id = requested_event_id;
  RETURN QUERY SELECT * FROM public.events WHERE id = requested_event_id;
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_invitation(
  requested_application_id uuid, decision text, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots WHERE id = selected_application.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_application.band_id
    OR NOT EXISTS (SELECT 1 FROM public.band_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'This invitation does not belong to your band.'; END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose to accept or decline the invitation.';
  END IF;
  IF selected_event.status = 'cancelled' THEN RAISE EXCEPTION 'This event is no longer open.'; END IF;
  IF selected_application.status <> 'invited' THEN RAISE EXCEPTION 'This invitation is no longer active.'; END IF;
  IF decision = 'accept' THEN
    IF selected_event.status <> 'open' OR selected_slot.status <> 'available'
      OR selected_application.offered_terms IS NULL
    THEN RAISE EXCEPTION 'This performance slot is not available.'; END IF;
    INSERT INTO public.confirmed_bookings
      (application_id, event_id, event_title, slot_id, slot_title, promoter_id, band_id, band_name, starts_at, financial_terms)
      SELECT selected_application.id, selected_event.id, selected_event.title, selected_slot.id, 'Performance slot',
        selected_event.promoter_id, actor, account.name, selected_event.starts_at, selected_application.offered_terms
      FROM public.user_accounts account WHERE account.id = actor;
    UPDATE public.performance_slots SET status = 'filled' WHERE id = selected_slot.id;
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept' THEN 'accepted' ELSE 'declined' END, responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;
