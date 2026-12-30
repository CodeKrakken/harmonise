CREATE FUNCTION public.test_set_event_location(
  requested_event_id uuid, requested_venue_id text, requested_city text,
  requested_postcode text, hasura_session json
) RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = pg_catalog, pg_temp AS $$
BEGIN
  PERFORM harmonise_test.begin_operation(hasura_session);
  RETURN QUERY SELECT * FROM public.set_event_location(
    requested_event_id, requested_venue_id, requested_city, requested_postcode, hasura_session);
  PERFORM set_config('harmonise_test.capability', '', true);
END;
$$;
REVOKE ALL ON FUNCTION public.test_set_event_location(uuid, text, text, text, json)
  FROM PUBLIC, harmonise_test_operator;
GRANT EXECUTE ON FUNCTION public.test_set_event_location(uuid, text, text, text, json)
  TO harmonise_test_runtime;
