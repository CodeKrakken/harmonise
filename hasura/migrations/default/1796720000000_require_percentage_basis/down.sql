ALTER TABLE public.performance_slots
  DROP CONSTRAINT performance_slots_percentage_basis_valid,
  ADD CONSTRAINT performance_slots_percentage_basis_valid
    CHECK ((CASE WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
      THEN NOT financial_terms ? 'basis' OR financial_terms->>'basis' IN ('gross', 'net') ELSE true END) IS TRUE);

DO $$
BEGIN
  IF to_regclass('public.gig_invitations') IS NULL THEN
    ALTER TABLE public.gig_applications
      DROP CONSTRAINT gig_applications_percentage_basis_valid,
      ADD CONSTRAINT gig_applications_percentage_basis_valid
        CHECK ((CASE WHEN offered_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
          THEN NOT offered_terms ? 'basis' OR offered_terms->>'basis' IN ('gross', 'net') ELSE true END) IS TRUE);
  END IF;
END;
$$;

ALTER TABLE public.confirmed_bookings
  DROP CONSTRAINT confirmed_bookings_percentage_basis_valid,
  ADD CONSTRAINT confirmed_bookings_percentage_basis_valid
    CHECK ((CASE WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
      THEN NOT financial_terms ? 'basis' OR financial_terms->>'basis' IN ('gross', 'net') ELSE true END) IS TRUE);
