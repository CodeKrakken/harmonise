LOCK TABLE public.events, public.performance_slots, public.gig_applications, public.confirmed_bookings IN ACCESS EXCLUSIVE MODE;

DO $$
DECLARE
  protected_count bigint;
BEGIN
  IF to_regclass('harmonise_test.provenance') IS NOT NULL THEN
    EXECUTE 'SELECT count(*) FROM harmonise_test.provenance p
      JOIN public.gig_applications a ON p.record_type = ''gig_applications'' AND p.record_id = a.id::text
      WHERE NOT EXISTS (SELECT 1 FROM public.confirmed_bookings b WHERE b.application_id = a.id)'
      INTO protected_count;
    IF protected_count > 0 THEN
      RAISE EXCEPTION 'Clean up controlled-test application records before migrating gig applications.';
    END IF;
  END IF;
END;
$$;

DELETE FROM public.gig_applications application
WHERE NOT EXISTS (
  SELECT 1 FROM public.confirmed_bookings booking
  WHERE booking.application_id = application.id
);

ALTER TABLE public.gig_applications
  ALTER COLUMN slot_id DROP NOT NULL,
  ADD COLUMN legacy_booking boolean NOT NULL DEFAULT true;
ALTER TABLE public.gig_applications ALTER COLUMN legacy_booking SET DEFAULT false;
CREATE UNIQUE INDEX gig_applications_one_per_gig
  ON public.gig_applications (event_id, band_id) WHERE NOT legacy_booking;

ALTER TABLE public.gig_applications ADD CONSTRAINT gig_applications_slot_state_valid CHECK (
  (CASE WHEN status = 'cancelled' THEN status_before_cancellation ELSE status END <> 'pending'
    OR slot_id IS NULL OR legacy_booking)
  AND (CASE WHEN status = 'cancelled' THEN status_before_cancellation ELSE status END NOT IN ('invited', 'accepted')
    OR slot_id IS NOT NULL)
);

CREATE FUNCTION public.apply_to_event(
  application_id uuid, requested_event_id uuid, application_message text, hasura_session json
)
RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (SELECT 1 FROM public.band_profiles WHERE profile_id = actor)
  THEN
    RAISE EXCEPTION 'Only bands can apply for gigs.';
  END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.status <> 'open' THEN
    RAISE EXCEPTION 'This gig is not available.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gig_applications WHERE event_id = requested_event_id AND band_id = actor) THEN
    RAISE EXCEPTION 'You have already applied for this gig.';
  END IF;
  RETURN QUERY INSERT INTO public.gig_applications
    (id, event_id, slot_id, band_id, band_name, message, status)
    SELECT application_id, requested_event_id, NULL, actor, account.name,
      trim(COALESCE(application_message, '')), 'pending'
    FROM public.user_accounts account WHERE account.id = actor RETURNING *;
END;
$$;

CREATE FUNCTION public.invite_to_slot(
  requested_application_id uuid, requested_slot_id uuid, requested_terms jsonb, hasura_session json
)
RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
  valid_terms boolean;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots WHERE id = requested_slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_event.promoter_id
    OR NOT EXISTS (SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor)
  THEN
    RAISE EXCEPTION 'This application does not belong to your events.';
  END IF;
  IF selected_application.status <> 'pending' THEN
    RAISE EXCEPTION 'Only pending applications can receive an invitation.';
  END IF;
  IF selected_event.status <> 'open' OR selected_slot.id IS NULL
    OR selected_slot.event_id <> selected_event.id OR selected_slot.status <> 'available'
  THEN
    RAISE EXCEPTION 'This performance slot is not available.';
  END IF;
  IF EXISTS (SELECT 1 FROM public.gig_applications
    WHERE slot_id = selected_slot.id AND status IN ('invited', 'accepted'))
  THEN
    RAISE EXCEPTION 'An invitation is already pending for this slot.';
  END IF;
  valid_terms := CASE requested_terms->>'type'
    WHEN 'fixed_fee' THEN CASE WHEN jsonb_typeof(requested_terms->'amountPence') = 'number'
      THEN (requested_terms->>'amountPence')::numeric >= 0 ELSE false END
    WHEN 'percentage_ticket_revenue' THEN CASE WHEN jsonb_typeof(requested_terms->'percentage') = 'number'
      THEN (requested_terms->>'percentage')::numeric BETWEEN 0 AND 100
        AND requested_terms->>'basis' IN ('gross', 'net') ELSE false END
    WHEN 'guaranteed_minimum_plus_percentage' THEN CASE WHEN
      jsonb_typeof(requested_terms->'minimumPence') = 'number'
      AND jsonb_typeof(requested_terms->'percentage') = 'number'
      THEN (requested_terms->>'minimumPence')::numeric >= 0
        AND (requested_terms->>'percentage')::numeric BETWEEN 0 AND 100
        AND requested_terms->>'basis' IN ('gross', 'net') ELSE false END
    ELSE false END;
  IF valid_terms IS DISTINCT FROM true THEN RAISE EXCEPTION 'Enter valid invitation terms.'; END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET slot_id = selected_slot.id, status = 'invited', invited_at = now(), offered_terms = requested_terms
    WHERE id = requested_application_id RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.apply_to_slot(
  application_id uuid, requested_slot_id uuid, application_message text, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  RAISE EXCEPTION 'Slot applications are no longer supported. Update your application.';
END;
$$;

CREATE OR REPLACE FUNCTION public.invite_application(
  requested_application_id uuid, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
BEGIN
  RAISE EXCEPTION 'Select a slot and deal using the updated invitation flow.';
END;
$$;

CREATE OR REPLACE FUNCTION public.respond_to_invitation(
  requested_application_id uuid, decision text, hasura_session json
) RETURNS SETOF public.gig_applications LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Application not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots WHERE id = selected_application.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_application.band_id
    OR NOT EXISTS (SELECT 1 FROM public.band_profiles WHERE profile_id = actor)
  THEN RAISE EXCEPTION 'This invitation does not belong to your band.'; END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose to accept or decline the invitation.';
  END IF;
  IF selected_event.status = 'cancelled' THEN RAISE EXCEPTION 'This event is no longer open.'; END IF;
  IF selected_application.status <> 'invited' THEN RAISE EXCEPTION 'This invitation is no longer active.'; END IF;
  IF decision = 'accept' THEN
    IF selected_event.status <> 'open' OR selected_slot.status <> 'available'
      OR selected_application.offered_terms IS NULL
    THEN RAISE EXCEPTION 'This performance slot is not available.'; END IF;
    INSERT INTO public.confirmed_bookings
      (application_id, event_id, event_title, slot_id, slot_title, promoter_id, band_id, band_name, starts_at, financial_terms)
      SELECT selected_application.id, selected_event.id, selected_event.title, selected_slot.id, selected_slot.title,
        selected_event.promoter_id, actor, account.name, selected_event.starts_at, selected_application.offered_terms
      FROM public.user_accounts account WHERE account.id = actor;
    UPDATE public.performance_slots SET status = 'filled' WHERE id = selected_slot.id;
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept' THEN 'accepted' ELSE 'declined' END, responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;

REVOKE ALL ON FUNCTION public.apply_to_event(uuid, uuid, text, json) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.invite_to_slot(uuid, uuid, jsonb, json) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.apply_to_event(uuid, uuid, text, json) TO CURRENT_USER;
GRANT EXECUTE ON FUNCTION public.invite_to_slot(uuid, uuid, jsonb, json) TO CURRENT_USER;
