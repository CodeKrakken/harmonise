CREATE OR REPLACE FUNCTION public.publish_event_draft(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can publish events.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.promoter_id IS DISTINCT FROM actor OR selected_event.status <> 'draft' THEN
    RAISE EXCEPTION 'This draft is unavailable or does not belong to you.';
  END IF;
  IF jsonb_typeof(requested_slots) IS DISTINCT FROM 'array' THEN
    RAISE EXCEPTION 'Enter valid performance slots.';
  END IF;
  IF jsonb_array_length(requested_slots) = 0 THEN RAISE EXCEPTION 'Add a performance slot.'; END IF;
  UPDATE public.events SET
    title = trim(event_title), description = trim(event_description),
    starts_at = event_starts_at::timestamptz, location = trim(event_location),
    ticket_price_pence = event_ticket_price_pence, capacity = event_capacity,
    status = 'open', draft_data = NULL
  WHERE id = requested_event_id;
  RETURN QUERY SELECT * FROM public.edit_event(
    requested_event_id, event_title, event_description, event_starts_at, event_location,
    event_ticket_price_pence, event_capacity, requested_slots, hasura_session
  );
END;
$$;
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
  IF jsonb_array_length(requested_slots) = 0 THEN RAISE EXCEPTION 'Add a performance slot.'; END IF;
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

