LOCK TABLE public.events IN ACCESS EXCLUSIVE MODE;
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM public.events WHERE status = 'cancelled') THEN
    RAISE EXCEPTION
      'Existing cancelled events require an explicit historical reconciliation before migration.';
  END IF;
END;
$$;

ALTER TABLE public.events
  ADD COLUMN cancelled_at timestamptz,
  ADD COLUMN status_before_cancellation text;
ALTER TABLE public.events ADD CONSTRAINT events_cancellation_valid CHECK (
  (CASE WHEN status = 'cancelled' THEN
    cancelled_at IS NOT NULL AND status_before_cancellation IN ('draft', 'open')
  ELSE cancelled_at IS NULL AND status_before_cancellation IS NULL END) IS TRUE
);

CREATE OR REPLACE VIEW public.accepted_event_venues AS
  SELECT request.event_id, request.venue_id
  FROM public.venue_booking_requests request
  JOIN public.events event ON event.id = request.event_id
  WHERE request.status = 'accepted'
    AND event.status <> 'draft'
    AND (event.status <> 'cancelled' OR event.status_before_cancellation = 'open');

CREATE OR REPLACE VIEW public.ticket_availability AS
  SELECT ticket.id AS ticket_type_id, ticket.event_id,
    COALESCE(type_sales.reserved, 0) AS reserved_quantity,
    CASE WHEN event.status = 'open' AND event.starts_at > now() THEN
      greatest(0, least(ticket.quantity - COALESCE(type_sales.reserved, 0),
        event.capacity - COALESCE(event_sales.reserved, 0)))
      ELSE 0 END AS remaining
  FROM public.ticket_types ticket
  JOIN public.events event ON event.id = ticket.event_id
  LEFT JOIN LATERAL (
    SELECT sum(quantity) AS reserved FROM public.ticket_reservations
    WHERE ticket_type_id = ticket.id
  ) type_sales ON true
  LEFT JOIN LATERAL (
    SELECT sum(quantity) AS reserved FROM public.ticket_reservations
    WHERE event_id = ticket.event_id
  ) event_sales ON true
  WHERE event.status <> 'draft'
    AND (event.status <> 'cancelled' OR event.status_before_cancellation = 'open');

ALTER TABLE public.gig_applications
  ADD COLUMN status_before_cancellation text;
ALTER TABLE public.gig_applications
  DROP CONSTRAINT gig_applications_status_check,
  DROP CONSTRAINT gig_applications_state_valid;
ALTER TABLE public.gig_applications
  ADD CONSTRAINT gig_applications_status_check
    CHECK (status IN ('pending', 'invited', 'accepted', 'declined', 'cancelled')),
  ADD CONSTRAINT gig_applications_state_valid CHECK (
    (CASE WHEN status = 'cancelled' THEN
      status_before_cancellation IN ('pending', 'invited', 'accepted')
    ELSE status_before_cancellation IS NULL END) IS TRUE
    AND CASE CASE WHEN status = 'cancelled'
      THEN status_before_cancellation ELSE status END
      WHEN 'pending' THEN invited_at IS NULL AND responded_at IS NULL
        AND offered_terms IS NULL
      WHEN 'invited' THEN invited_at IS NOT NULL AND responded_at IS NULL
        AND (jsonb_typeof(offered_terms) = 'object') IS TRUE
      WHEN 'accepted' THEN invited_at IS NOT NULL AND responded_at IS NOT NULL
        AND (jsonb_typeof(offered_terms) = 'object') IS TRUE
      WHEN 'declined' THEN responded_at IS NOT NULL AND (
        (invited_at IS NULL AND offered_terms IS NULL)
        OR (invited_at IS NOT NULL
          AND (jsonb_typeof(offered_terms) = 'object') IS TRUE)
      )
      ELSE false
    END
  );

ALTER TABLE public.confirmed_bookings
  ADD COLUMN status text NOT NULL DEFAULT 'confirmed'
    CHECK (status IN ('confirmed', 'cancelled')),
  ADD COLUMN cancelled_venue_id text REFERENCES public.venue_profiles (profile_id),
  ADD CONSTRAINT confirmed_bookings_cancelled_venue_valid
    CHECK (status = 'cancelled' OR cancelled_venue_id IS NULL);

ALTER TABLE public.venue_booking_requests
  ADD COLUMN status_before_cancellation text;
ALTER TABLE public.venue_booking_requests
  DROP CONSTRAINT venue_booking_requests_status_check,
  DROP CONSTRAINT venue_booking_requests_state_valid;
ALTER TABLE public.venue_booking_requests
  ADD CONSTRAINT venue_booking_requests_status_check
    CHECK (status IN ('pending', 'accepted', 'rejected', 'cancelled')),
  ADD CONSTRAINT venue_booking_requests_state_valid CHECK (
    (CASE WHEN status = 'cancelled' THEN
      status_before_cancellation IN ('pending', 'accepted')
    ELSE status_before_cancellation IS NULL END) IS TRUE
    AND CASE CASE WHEN status = 'cancelled'
      THEN status_before_cancellation ELSE status END
      WHEN 'pending' THEN responded_at IS NULL
      WHEN 'accepted' THEN responded_at IS NOT NULL
      WHEN 'rejected' THEN responded_at IS NOT NULL
      ELSE false
    END
  );

CREATE FUNCTION public.protect_event_cancellation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF OLD.status = 'cancelled'
    AND (NEW.status IS DISTINCT FROM OLD.status
      OR NEW.cancelled_at IS DISTINCT FROM OLD.cancelled_at
      OR NEW.status_before_cancellation IS DISTINCT FROM OLD.status_before_cancellation)
  THEN
    RAISE EXCEPTION 'Event cancellation is permanent.';
  END IF;
  IF NEW.status = 'cancelled' AND OLD.status <> 'cancelled'
    AND current_setting('harmonise.cancel_event', true)
      IS DISTINCT FROM OLD.id::text
  THEN
    RAISE EXCEPTION 'Use the event cancellation operation.';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER protect_event_cancellation
BEFORE UPDATE ON public.events
FOR EACH ROW EXECUTE FUNCTION public.protect_event_cancellation();

CREATE OR REPLACE FUNCTION public.protect_confirmed_booking()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  accepted_venue text;
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.status = 'confirmed'
    AND NEW.status = 'cancelled'
    AND current_setting('harmonise.cancel_event', true) = OLD.event_id::text
    AND (to_jsonb(NEW) - ARRAY['status', 'cancelled_venue_id'])
      = (to_jsonb(OLD) - ARRAY['status', 'cancelled_venue_id'])
    AND EXISTS (
      SELECT 1 FROM public.events
      WHERE id = OLD.event_id AND status = 'cancelled'
        AND cancelled_at IS NOT NULL
    )
  THEN
    SELECT venue_id INTO accepted_venue FROM public.venue_booking_requests
      WHERE event_id = OLD.event_id AND status = 'accepted';
    IF NEW.cancelled_venue_id IS NOT DISTINCT FROM accepted_venue THEN
      RETURN NEW;
    END IF;
  END IF;
  RAISE EXCEPTION 'Confirmed bookings cannot be changed.';
END;
$$;

CREATE FUNCTION public.cancel_event(
  requested_event_id uuid,
  hasura_session json
)
RETURNS SETOF public.events
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  accepted_venue text;
  cancellation_time timestamptz := now();
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS NULL OR actor = ''
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can cancel events.';
  END IF;
  SELECT * INTO selected_event FROM public.events
    WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Event not found.';
  END IF;
  IF selected_event.promoter_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'This event does not belong to you.';
  END IF;
  IF selected_event.status NOT IN ('draft', 'open') THEN
    RAISE EXCEPTION 'Only draft or open events can be cancelled.';
  END IF;

  PERFORM profile_id FROM public.venue_profiles
    WHERE profile_id IN (
      SELECT venue_id FROM public.venue_booking_requests
      WHERE event_id = requested_event_id AND status IN ('pending', 'accepted')
    )
    ORDER BY profile_id FOR UPDATE;
  PERFORM id FROM public.performance_slots
    WHERE event_id = requested_event_id ORDER BY id FOR UPDATE;
  PERFORM id FROM public.gig_applications
    WHERE event_id = requested_event_id ORDER BY id FOR UPDATE;
  PERFORM id FROM public.confirmed_bookings
    WHERE event_id = requested_event_id ORDER BY id FOR UPDATE;
  PERFORM id FROM public.venue_booking_requests
    WHERE event_id = requested_event_id ORDER BY id FOR UPDATE;

  SELECT venue_id INTO accepted_venue FROM public.venue_booking_requests
    WHERE event_id = requested_event_id AND status = 'accepted';
  PERFORM set_config('harmonise.cancel_event', requested_event_id::text, true);
  UPDATE public.events SET status_before_cancellation = selected_event.status,
    status = 'cancelled', cancelled_at = cancellation_time
    WHERE id = requested_event_id;
  UPDATE public.confirmed_bookings SET status = 'cancelled',
    cancelled_venue_id = accepted_venue
    WHERE event_id = requested_event_id AND status = 'confirmed';
  UPDATE public.gig_applications SET status_before_cancellation = status,
    status = 'cancelled'
    WHERE event_id = requested_event_id
      AND status IN ('pending', 'invited', 'accepted');
  UPDATE public.venue_booking_requests SET status_before_cancellation = status,
    status = 'cancelled'
    WHERE event_id = requested_event_id AND status IN ('pending', 'accepted');
  PERFORM set_config('harmonise.cancel_event', '', true);
  RETURN QUERY SELECT * FROM public.events WHERE id = requested_event_id;
END;
$$;

REVOKE ALL ON FUNCTION public.cancel_event(uuid, json) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.cancel_event(uuid, json) TO CURRENT_USER;

CREATE OR REPLACE FUNCTION public.respond_to_invitation(
  requested_application_id uuid,
  decision text,
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_application public.gig_applications%ROWTYPE;
  selected_event public.events%ROWTYPE;
  selected_slot public.performance_slots%ROWTYPE;
BEGIN
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Application not found.';
  END IF;
  SELECT * INTO selected_event FROM public.events
    WHERE id = selected_application.event_id FOR UPDATE;
  SELECT * INTO selected_slot FROM public.performance_slots
    WHERE id = selected_application.slot_id FOR UPDATE;
  SELECT * INTO selected_application FROM public.gig_applications
    WHERE id = requested_application_id FOR UPDATE;
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS DISTINCT FROM selected_application.band_id
    OR NOT EXISTS (
      SELECT 1 FROM public.band_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'This invitation does not belong to your band.';
  END IF;
  IF decision IS NULL OR decision NOT IN ('accept', 'decline') THEN
    RAISE EXCEPTION 'Choose to accept or decline the invitation.';
  END IF;
  IF selected_event.status = 'cancelled' THEN
    RAISE EXCEPTION 'This event is no longer open.';
  END IF;
  IF selected_application.status <> 'invited' THEN
    RAISE EXCEPTION 'This invitation is no longer active.';
  END IF;
  IF decision = 'accept' THEN
    IF selected_event.status <> 'open'
      OR selected_slot.status <> 'available'
      OR selected_application.offered_terms IS NULL
      OR selected_application.offered_terms
        IS DISTINCT FROM selected_slot.financial_terms
    THEN
      RAISE EXCEPTION 'This performance slot is not available.';
    END IF;
    INSERT INTO public.confirmed_bookings (
      application_id, event_id, event_title, slot_id, slot_title,
      promoter_id, band_id, band_name, starts_at, financial_terms
    )
    SELECT selected_application.id, selected_event.id,
      selected_event.title, selected_slot.id, selected_slot.title,
      selected_event.promoter_id, actor, account.name,
      selected_event.starts_at, selected_application.offered_terms
    FROM public.user_accounts account WHERE account.id = actor;
    UPDATE public.performance_slots SET status = 'filled'
      WHERE id = selected_slot.id;
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = CASE WHEN decision = 'accept'
      THEN 'accepted' ELSE 'declined' END,
      responded_at = now()
    WHERE id = requested_application_id RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.decline_applications(
  requested_application_ids uuid[],
  hasura_session json
)
RETURNS SETOF public.gig_applications
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  requested_count bigint;
  eligible_count bigint;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR NOT EXISTS (
      SELECT 1 FROM public.promoter_profiles WHERE profile_id = actor
    )
  THEN
    RAISE EXCEPTION 'Only promoters can manage applications.';
  END IF;
  IF requested_application_ids IS NULL
    OR array_position(requested_application_ids, NULL) IS NOT NULL
  THEN
    RAISE EXCEPTION 'One or more applications cannot be declined.';
  END IF;
  SELECT count(DISTINCT item) INTO requested_count
    FROM unnest(requested_application_ids) AS item;
  PERFORM event.id FROM public.events event
    WHERE event.id IN (
      SELECT application.event_id FROM public.gig_applications application
      WHERE application.id = ANY(requested_application_ids)
    )
    ORDER BY event.id FOR UPDATE;
  PERFORM application.id FROM public.gig_applications application
    WHERE application.id = ANY(requested_application_ids)
    ORDER BY application.id FOR UPDATE;
  SELECT count(*) INTO eligible_count
    FROM public.gig_applications application
    JOIN public.events event ON event.id = application.event_id
    WHERE application.id = ANY(requested_application_ids)
      AND application.status = 'pending'
      AND event.promoter_id = actor
      AND event.status <> 'cancelled';
  IF eligible_count <> requested_count THEN
    RAISE EXCEPTION 'One or more applications cannot be declined.';
  END IF;
  RETURN QUERY UPDATE public.gig_applications
    SET status = 'declined', responded_at = now()
    WHERE id = ANY(requested_application_ids) RETURNING *;
END;
$$;

CREATE OR REPLACE FUNCTION public.set_ticketing_access(
  requested_event_id uuid, requested_profile_id text, requested_active boolean, hasura_session json
)
RETURNS SETOF public.ticketing_grants LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS NULL OR actor = '' THEN
    RAISE EXCEPTION 'Sign in as the event promoter.';
  END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR selected_event.promoter_id IS DISTINCT FROM actor THEN
    RAISE EXCEPTION 'This event does not belong to you.';
  END IF;
  IF requested_active IS NULL OR requested_profile_id IS NULL THEN
    RAISE EXCEPTION 'Choose a participant and access state.';
  END IF;
  IF requested_active AND NOT (
    EXISTS (SELECT 1 FROM public.confirmed_bookings
      WHERE event_id = requested_event_id AND band_id = requested_profile_id AND status = 'confirmed')
    OR EXISTS (SELECT 1 FROM public.venue_booking_requests
      WHERE event_id = requested_event_id AND venue_id = requested_profile_id AND status = 'accepted')
  ) THEN
    RAISE EXCEPTION 'Only confirmed bands and the accepted venue can be granted access.';
  END IF;
  RETURN QUERY INSERT INTO public.ticketing_grants (event_id, profile_id, active)
    VALUES (requested_event_id, requested_profile_id, requested_active)
    ON CONFLICT (event_id, profile_id) DO UPDATE SET active = EXCLUDED.active
    RETURNING *;
END;
$$;
