GRANT SELECT (
  draft_data, location_venue_id, location_venue_name, city, postcode, currency_code, currency_symbol
) ON public.events TO harmonise_test_runtime;
GRANT SELECT (legacy_booking) ON public.gig_applications TO harmonise_test_runtime;
