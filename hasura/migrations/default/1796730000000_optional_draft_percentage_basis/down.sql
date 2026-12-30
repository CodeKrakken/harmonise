DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM public.events event
    CROSS JOIN LATERAL jsonb_array_elements(
      CASE WHEN jsonb_typeof(event.draft_data->'slots') = 'array'
        THEN event.draft_data->'slots' ELSE '[]'::jsonb END
    ) slot
    WHERE slot->>'basis' = ''
  ) THEN
    RAISE EXCEPTION 'Cannot roll back while drafts have an empty percentage basis.';
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.save_event_draft(requested_event_id uuid, requested_data jsonb, hasura_session json)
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
