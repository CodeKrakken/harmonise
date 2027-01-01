DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.confirmed_bookings) THEN
    RAISE EXCEPTION 'Booking slot titles cannot be restored after removal.';
  END IF;
END;
$$;

ALTER TABLE public.confirmed_bookings ADD COLUMN slot_title text NOT NULL;

DO $migration$
BEGIN
IF to_regclass('public.gig_invitations') IS NULL THEN
EXECUTE $function$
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
      SELECT selected_application.id, selected_event.id, selected_event.title, selected_slot.id, 'Performance slot',
        selected_event.promoter_id, actor, account.name, selected_event.starts_at, selected_application.offered_terms
      FROM public.user_accounts account WHERE account.id = actor;
    UPDATE public.performance_slots SET status = 'filled' WHERE id = selected_slot.id;
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept' THEN 'accepted' ELSE 'declined' END, responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;
$function$;
END IF;
END;
$migration$;
