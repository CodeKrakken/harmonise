LOCK TABLE public.performance_slots, public.gig_applications, public.confirmed_bookings IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
  IF EXISTS (
    SELECT 1 FROM pg_trigger
    WHERE tgrelid IN ('public.performance_slots'::regclass,
      'public.gig_applications'::regclass, 'public.confirmed_bookings'::regclass)
      AND NOT tgisinternal AND tgenabled <> 'O'
  ) THEN
    RAISE EXCEPTION 'Cannot migrate percentage terms while a user trigger is disabled or configured differently.';
  END IF;
END;
$$;

ALTER TABLE public.performance_slots DISABLE TRIGGER USER;
ALTER TABLE public.gig_applications DISABLE TRIGGER USER;
ALTER TABLE public.confirmed_bookings DISABLE TRIGGER USER;

UPDATE public.performance_slots
SET financial_terms = financial_terms || '{"basis":"gross"}'::jsonb
WHERE financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
  AND NOT financial_terms ? 'basis';

UPDATE public.gig_applications
SET offered_terms = offered_terms || '{"basis":"gross"}'::jsonb
WHERE offered_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
  AND NOT offered_terms ? 'basis';

UPDATE public.confirmed_bookings
SET financial_terms = financial_terms || '{"basis":"gross"}'::jsonb
WHERE financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
  AND NOT financial_terms ? 'basis';

ALTER TABLE public.performance_slots ENABLE TRIGGER USER;
ALTER TABLE public.gig_applications ENABLE TRIGGER USER;
ALTER TABLE public.confirmed_bookings ENABLE TRIGGER USER;

ALTER TABLE public.performance_slots ADD CONSTRAINT performance_slots_percentage_basis_valid
  CHECK ((CASE WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
    THEN NOT financial_terms ? 'basis' OR financial_terms->>'basis' IN ('gross', 'net')
    ELSE true END) IS TRUE);

ALTER TABLE public.gig_applications ADD CONSTRAINT gig_applications_percentage_basis_valid
  CHECK ((CASE WHEN offered_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
    THEN NOT offered_terms ? 'basis' OR offered_terms->>'basis' IN ('gross', 'net')
    ELSE true END) IS TRUE);

ALTER TABLE public.confirmed_bookings ADD CONSTRAINT confirmed_bookings_percentage_basis_valid
  CHECK ((CASE WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
    THEN NOT financial_terms ? 'basis' OR financial_terms->>'basis' IN ('gross', 'net')
    ELSE true END) IS TRUE);
