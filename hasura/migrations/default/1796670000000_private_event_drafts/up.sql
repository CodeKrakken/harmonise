ALTER TABLE public.events
  ALTER COLUMN title DROP NOT NULL,
  ALTER COLUMN description DROP NOT NULL,
  ALTER COLUMN starts_at DROP NOT NULL,
  ALTER COLUMN location DROP NOT NULL,
  ALTER COLUMN ticket_price_pence DROP NOT NULL,
  ALTER COLUMN capacity DROP NOT NULL,
  DROP CONSTRAINT events_title_check,
  DROP CONSTRAINT events_description_check,
  DROP CONSTRAINT events_starts_at_check,
  DROP CONSTRAINT events_location_check,
  DROP CONSTRAINT events_ticket_price_pence_check,
  DROP CONSTRAINT events_capacity_check,
  ADD COLUMN draft_data jsonb;

ALTER TABLE public.events ADD CONSTRAINT events_complete_unless_draft CHECK (
  (CASE WHEN status = 'draft' OR (status = 'cancelled' AND status_before_cancellation = 'draft')
    THEN true ELSE
      title IS NOT NULL AND length(trim(title)) > 0
      AND description IS NOT NULL AND length(trim(description)) > 0
      AND starts_at IS NOT NULL AND isfinite(starts_at)
      AND location IS NOT NULL AND length(trim(location)) > 0
      AND ticket_price_pence IS NOT NULL AND ticket_price_pence >= 0
      AND capacity IS NOT NULL AND capacity > 0
  END) IS TRUE
);
ALTER TABLE public.events ADD CONSTRAINT events_draft_data_valid CHECK (
  draft_data IS NULL OR (
    jsonb_typeof(draft_data) = 'object'
    AND (status = 'draft' OR (status = 'cancelled' AND status_before_cancellation = 'draft'))
  )
);

CREATE FUNCTION public.save_event_draft(requested_event_id uuid, requested_data jsonb, hasura_session json)
RETURNS SETOF public.events LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  field text;
  item jsonb;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'Only promoters can save gig drafts.'; END IF;
  IF jsonb_typeof(requested_data) IS DISTINCT FROM 'object' THEN
    RAISE EXCEPTION 'Enter valid draft data.';
  END IF;
  IF EXISTS (SELECT 1 FROM jsonb_object_keys(requested_data) key
    WHERE key NOT IN ('title', 'description', 'startsAt', 'dateParts', 'yearCentury', 'location', 'price', 'capacity', 'occurrence', 'slots'))
  THEN RAISE EXCEPTION 'Enter valid draft data.'; END IF;
  FOREACH field IN ARRAY ARRAY['title', 'description', 'startsAt', 'yearCentury', 'location', 'price', 'capacity', 'occurrence']
  LOOP
    IF requested_data ? field AND jsonb_typeof(requested_data->field) IS DISTINCT FROM 'string' THEN
      RAISE EXCEPTION 'Enter valid draft data.';
    END IF;
  END LOOP;
  IF requested_data ? 'dateParts' THEN
    IF jsonb_typeof(requested_data->'dateParts') IS DISTINCT FROM 'object' THEN
      RAISE EXCEPTION 'Enter valid draft data.';
    END IF;
    IF EXISTS (SELECT 1 FROM jsonb_object_keys(requested_data->'dateParts') key
      WHERE key NOT IN ('day', 'month', 'year', 'hour', 'minute'))
    THEN RAISE EXCEPTION 'Enter valid draft data.'; END IF;
    FOREACH field IN ARRAY ARRAY['day', 'month', 'year', 'hour', 'minute']
    LOOP
      IF requested_data->'dateParts' ? field
        AND jsonb_typeof(requested_data->'dateParts'->field) IS DISTINCT FROM 'string' THEN
        RAISE EXCEPTION 'Enter valid draft data.';
      END IF;
    END LOOP;
  END IF;
  IF requested_data ? 'slots' THEN
    IF jsonb_typeof(requested_data->'slots') IS DISTINCT FROM 'array' THEN
      RAISE EXCEPTION 'Enter valid draft data.';
    END IF;
    FOR item IN SELECT value FROM jsonb_array_elements(requested_data->'slots')
    LOOP
      IF jsonb_typeof(item) IS DISTINCT FROM 'object'
        OR jsonb_typeof(item->'id') IS DISTINCT FROM 'string' OR length(trim(item->>'id')) = 0
        OR item->>'status' NOT IN ('available', 'filled', 'cancelled')
        OR item->>'arrangement' NOT IN ('fixed_fee', 'percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage', 'door_split', 'no_guarantee')
        OR item->>'basis' NOT IN ('gross', 'net')
        OR item->>'status' IS NULL OR item->>'arrangement' IS NULL OR item->>'basis' IS NULL
      THEN RAISE EXCEPTION 'Enter valid draft data.'; END IF;
      IF EXISTS (SELECT 1 FROM jsonb_object_keys(item) key
        WHERE key NOT IN ('id', 'status', 'arrangement', 'basis', 'startTime', 'duration', 'fee', 'minimum', 'percentage'))
      THEN RAISE EXCEPTION 'Enter valid draft data.'; END IF;
      FOREACH field IN ARRAY ARRAY['startTime', 'duration', 'fee', 'minimum', 'percentage']
      LOOP
        IF jsonb_typeof(item->field) IS DISTINCT FROM 'string' THEN RAISE EXCEPTION 'Enter valid draft data.'; END IF;
      END LOOP;
    END LOOP;
  END IF;
  RETURN QUERY INSERT INTO public.events (id, promoter_id, status, draft_data)
    VALUES (requested_event_id, actor, 'draft', requested_data)
    ON CONFLICT (id) DO UPDATE SET draft_data = EXCLUDED.draft_data
      WHERE events.promoter_id = actor AND events.status = 'draft'
    RETURNING *;
  IF NOT FOUND THEN RAISE EXCEPTION 'This draft is unavailable or does not belong to you.'; END IF;
END;
$$;

CREATE FUNCTION public.publish_event_draft(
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

REVOKE ALL ON FUNCTION public.save_event_draft(uuid, jsonb, json),
  public.publish_event_draft(uuid, text, text, text, text, integer, integer, jsonb, json) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.save_event_draft(uuid, jsonb, json),
  public.publish_event_draft(uuid, text, text, text, text, integer, integer, jsonb, json) TO CURRENT_USER;
