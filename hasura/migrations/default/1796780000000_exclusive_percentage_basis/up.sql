ALTER TABLE public.performance_slots
  ADD CONSTRAINT performance_slots_percentage_basis_exclusive
  CHECK ((CASE
    WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
      THEN financial_terms->>'basis' IN ('gross', 'net')
    WHEN financial_terms->>'type' IN ('fixed_fee', 'no_guarantee')
      THEN NOT (financial_terms ? 'basis') OR financial_terms->'basis' = 'null'::jsonb
    ELSE true
  END) IS TRUE);

ALTER TABLE public.gig_invitations
  ADD CONSTRAINT gig_invitations_percentage_basis_exclusive
  CHECK ((CASE
    WHEN offered_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
      THEN offered_terms->>'basis' IN ('gross', 'net')
    WHEN offered_terms->>'type' IN ('fixed_fee', 'no_guarantee')
      THEN NOT (offered_terms ? 'basis') OR offered_terms->'basis' = 'null'::jsonb
    ELSE true
  END) IS TRUE);

ALTER TABLE public.confirmed_bookings
  ADD CONSTRAINT confirmed_bookings_percentage_basis_exclusive
  CHECK ((CASE
    WHEN financial_terms->>'type' IN ('percentage_ticket_revenue', 'guaranteed_minimum_plus_percentage')
      THEN financial_terms->>'basis' IN ('gross', 'net')
    WHEN financial_terms->>'type' IN ('fixed_fee', 'no_guarantee')
      THEN NOT (financial_terms ? 'basis') OR financial_terms->'basis' = 'null'::jsonb
    ELSE true
  END) IS TRUE);
