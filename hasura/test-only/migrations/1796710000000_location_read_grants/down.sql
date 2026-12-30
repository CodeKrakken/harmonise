REVOKE SELECT (
  draft_data, location_venue_id, location_venue_name, city, postcode, currency_code, currency_symbol
) ON public.events FROM harmonise_test_runtime;
REVOKE SELECT (legacy_booking) ON public.gig_applications FROM harmonise_test_runtime;
