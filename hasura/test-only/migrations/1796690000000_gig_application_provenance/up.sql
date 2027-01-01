CREATE FUNCTION public.test_apply_to_event(
  application_id uuid, requested_event_id uuid, application_message text, hasura_session json
) RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.apply_to_event(application_id, requested_event_id, application_message, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_invite_to_slot(
  requested_application_id uuid, requested_slot_id uuid, requested_terms jsonb, hasura_session json
) RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.invite_to_slot(requested_application_id, requested_slot_id, requested_terms, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_save_event_draft(requested_event_id uuid, requested_data jsonb, hasura_session json)
RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.save_event_draft(requested_event_id, requested_data, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

CREATE FUNCTION public.test_publish_event_draft(
  requested_event_id uuid, event_title text, event_description text, event_starts_at text,
  event_location text, event_ticket_price_pence integer, event_capacity integer,
  requested_slots jsonb, hasura_session json
) RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.publish_event_draft(
    requested_event_id, event_title, event_description, event_starts_at, event_location,
    event_ticket_price_pence, event_capacity, requested_slots, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;

REVOKE ALL ON FUNCTION public.test_apply_to_event(uuid, uuid, text, json),
  public.test_invite_to_slot(uuid, uuid, jsonb, json),
  public.test_save_event_draft(uuid, jsonb, json),
  public.test_publish_event_draft(uuid, text, text, text, text, integer, integer, jsonb, json)
  FROM PUBLIC, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION public.test_apply_to_event(uuid, uuid, text, json),
  public.test_invite_to_slot(uuid, uuid, jsonb, json),
  public.test_save_event_draft(uuid, jsonb, json),
  public.test_publish_event_draft(uuid, text, text, text, text, integer, integer, jsonb, json)
  TO harmonise_test_runtime;
