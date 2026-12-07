CREATE TABLE public.ticket_types (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events (id),
  name text NOT NULL CHECK (name ~ '[^[:space:]]'),
  description text NOT NULL DEFAULT '',
  price_pence integer NOT NULL CHECK (price_pence >= 0),
  quantity integer NOT NULL CHECK (quantity > 0),
  UNIQUE (id, event_id)
);

CREATE TABLE public.ticketing_grants (
  event_id uuid NOT NULL REFERENCES public.events (id),
  profile_id text NOT NULL REFERENCES public.profiles (id),
  active boolean NOT NULL,
  PRIMARY KEY (event_id, profile_id)
);

CREATE TABLE public.ticket_reservations (
  id uuid PRIMARY KEY,
  ticket_type_id uuid NOT NULL,
  event_id uuid NOT NULL,
  attendee_name text,
  attendee_email text,
  quantity integer NOT NULL CHECK (quantity > 0),
  unit_price_pence integer NOT NULL CHECK (unit_price_pence >= 0),
  total_pence bigint GENERATED ALWAYS AS (quantity::bigint * unit_price_pence) STORED,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((attendee_name IS NULL AND attendee_email IS NULL) OR
    (attendee_name IS NOT NULL AND attendee_name ~ '[^[:space:]]' AND
      attendee_email IS NOT NULL AND
      attendee_email ~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$')),
  FOREIGN KEY (ticket_type_id, event_id)
    REFERENCES public.ticket_types (id, event_id)
);

CREATE INDEX ticket_reservations_event_id_idx
  ON public.ticket_reservations (event_id);
CREATE INDEX ticket_reservations_ticket_type_id_idx
  ON public.ticket_reservations (ticket_type_id);
CREATE INDEX ticket_reservations_event_email_idx
  ON public.ticket_reservations (event_id, attendee_email);

CREATE VIEW public.ticket_reservation_receipts AS
  SELECT id FROM public.ticket_reservations;

CREATE VIEW public.ticket_availability AS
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
  WHERE event.status <> 'draft';

CREATE FUNCTION public.protect_ticket_data()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Ticket types and reservations cannot be changed.';
END;
$$;

CREATE TRIGGER protect_ticket_type BEFORE UPDATE OR DELETE ON public.ticket_types
FOR EACH ROW EXECUTE FUNCTION public.protect_ticket_data();

CREATE FUNCTION public.protect_ticket_reservation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'UPDATE' AND OLD.attendee_name IS NOT NULL AND OLD.attendee_email IS NOT NULL
    AND NEW.attendee_name IS NULL AND NEW.attendee_email IS NULL
    AND (NEW.id, NEW.ticket_type_id, NEW.event_id, NEW.quantity, NEW.unit_price_pence, NEW.created_at)
      IS NOT DISTINCT FROM
        (OLD.id, OLD.ticket_type_id, OLD.event_id, OLD.quantity, OLD.unit_price_pence, OLD.created_at)
    AND EXISTS (SELECT 1 FROM public.events
      WHERE id = OLD.event_id AND starts_at + interval '28 days' <= now())
  THEN
    RETURN NEW;
  END IF;
  RAISE EXCEPTION 'Ticket reservations cannot be changed.';
END;
$$;
CREATE TRIGGER protect_ticket_reservation BEFORE UPDATE OR DELETE ON public.ticket_reservations
FOR EACH ROW EXECUTE FUNCTION public.protect_ticket_reservation();

CREATE FUNCTION public.prevent_event_capacity_below_reservations()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  reserved bigint;
BEGIN
  SELECT COALESCE(sum(quantity), 0) INTO reserved
    FROM public.ticket_reservations WHERE event_id = OLD.id;
  IF NEW.capacity < reserved THEN
    RAISE EXCEPTION 'Event capacity cannot be lower than reserved tickets.';
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER prevent_event_capacity_below_reservations
BEFORE UPDATE OF capacity ON public.events
FOR EACH ROW EXECUTE FUNCTION public.prevent_event_capacity_below_reservations();

CREATE FUNCTION public.anonymise_expired_ticket_reservations()
RETURNS integer LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  changed integer;
BEGIN
  UPDATE public.ticket_reservations reservation
    SET attendee_name = NULL, attendee_email = NULL
    FROM public.events event
    WHERE reservation.event_id = event.id
      AND reservation.attendee_name IS NOT NULL
      AND event.starts_at + interval '28 days' <= now();
  GET DIAGNOSTICS changed = ROW_COUNT;
  RETURN changed;
END;
$$;
REVOKE ALL ON FUNCTION public.anonymise_expired_ticket_reservations() FROM PUBLIC;

CREATE FUNCTION public.set_ticketing_access(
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
      WHERE event_id = requested_event_id AND band_id = requested_profile_id)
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

CREATE FUNCTION public.create_ticket_type(
  requested_type_id uuid, requested_event_id uuid, ticket_name text,
  ticket_price integer, ticket_quantity integer, ticket_description text, hasura_session json
)
RETURNS SETOF public.ticket_types LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  existing public.ticket_types%ROWTYPE;
  normal_name text;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS NULL OR actor = ''
  THEN
    RAISE EXCEPTION 'Sign in to create ticket types.';
  END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id FOR UPDATE;
  IF NOT FOUND OR (selected_event.promoter_id IS DISTINCT FROM actor AND NOT EXISTS (
    SELECT 1 FROM public.ticketing_grants
      WHERE event_id = requested_event_id AND profile_id = actor AND active
  )) THEN
    RAISE EXCEPTION 'You do not have ticketing access for this event.';
  END IF;
  IF ticket_name IS NULL OR ticket_name !~ '[^[:space:]]'
    OR ticket_description IS NULL
    OR ticket_price IS NULL OR ticket_price < 0
    OR ticket_quantity IS NULL OR ticket_quantity <= 0
  THEN
    RAISE EXCEPTION 'Enter a ticket name, non-negative price and positive quantity.';
  END IF;
  normal_name := regexp_replace(ticket_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  ticket_description := regexp_replace(ticket_description, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  SELECT * INTO existing FROM public.ticket_types WHERE id = requested_type_id;
  IF FOUND THEN
    IF existing.event_id IS DISTINCT FROM requested_event_id
      OR existing.name IS DISTINCT FROM normal_name
      OR existing.description IS DISTINCT FROM ticket_description
      OR existing.price_pence IS DISTINCT FROM ticket_price
      OR existing.quantity IS DISTINCT FROM ticket_quantity
    THEN
      RAISE EXCEPTION 'This ticket type identifier is already in use.';
    END IF;
    RETURN NEXT existing;
    RETURN;
  END IF;
  IF selected_event.status <> 'open' OR selected_event.starts_at <= now() THEN
    RAISE EXCEPTION 'Tickets are not available for this event.';
  END IF;
  RETURN QUERY INSERT INTO public.ticket_types (id, event_id, name, description, price_pence, quantity)
    VALUES (requested_type_id, requested_event_id, normal_name, ticket_description, ticket_price, ticket_quantity)
    RETURNING *;
END;
$$;

CREATE FUNCTION public.reserve_tickets(
  requested_reservation_id uuid, requested_type_id uuid, requested_quantity integer,
  requested_name text, requested_email text, hasura_session json
)
RETURNS SETOF public.ticket_reservation_receipts LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  selected_type public.ticket_types%ROWTYPE;
  selected_event public.events%ROWTYPE;
  existing public.ticket_reservations%ROWTYPE;
  type_reserved bigint;
  event_reserved bigint;
  email_reserved bigint;
  normal_name text;
  normal_email text;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'anonymous'
    AND (hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
      OR COALESCE(hasura_session->>'x-hasura-user-id', '') = '')
  THEN
    RAISE EXCEPTION 'Invalid session.';
  END IF;
  SELECT * INTO selected_type FROM public.ticket_types WHERE id = requested_type_id;
  IF NOT FOUND THEN RAISE EXCEPTION 'Ticket type not found.'; END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = selected_type.event_id FOR UPDATE;
  IF requested_quantity IS NULL OR requested_quantity <= 0 THEN
    RAISE EXCEPTION 'Ticket quantity must be a positive whole number.';
  END IF;
  normal_name := regexp_replace(requested_name, '^[[:space:]]+|[[:space:]]+$', '', 'g');
  normal_email := lower(regexp_replace(requested_email, '^[[:space:]]+|[[:space:]]+$', '', 'g'));
  IF normal_name IS NULL OR normal_name !~ '[^[:space:]]' OR normal_email IS NULL
    OR normal_email !~ '^[^[:space:]@]+@[^[:space:]@]+\.[^[:space:]@]+$'
  THEN
    RAISE EXCEPTION 'Enter your name and a valid email address.';
  END IF;
  SELECT * INTO existing FROM public.ticket_reservations WHERE id = requested_reservation_id;
  IF FOUND THEN
    IF existing.attendee_name IS NULL THEN
      RAISE EXCEPTION 'Attendee details have been removed; contact the organiser about this reservation.';
    END IF;
    IF existing.ticket_type_id IS DISTINCT FROM requested_type_id
      OR existing.quantity IS DISTINCT FROM requested_quantity
      OR existing.attendee_name IS DISTINCT FROM normal_name
      OR existing.attendee_email IS DISTINCT FROM normal_email
    THEN
      RAISE EXCEPTION 'This reservation identifier is already in use.';
    END IF;
    RETURN QUERY SELECT * FROM public.ticket_reservation_receipts
      WHERE id = requested_reservation_id;
    RETURN;
  END IF;
  IF selected_event.status <> 'open' OR selected_event.starts_at <= now() THEN
    RAISE EXCEPTION 'Ticket reservations are closed for this event.';
  END IF;
  SELECT COALESCE(sum(quantity), 0) INTO email_reserved FROM public.ticket_reservations
    WHERE event_id = selected_event.id AND attendee_email = normal_email;
  IF requested_quantity > 4 OR email_reserved + requested_quantity > 4 THEN
    RAISE EXCEPTION 'A maximum of four tickets per email per event is allowed.';
  END IF;
  SELECT COALESCE(sum(quantity), 0) INTO type_reserved FROM public.ticket_reservations
    WHERE ticket_type_id = selected_type.id;
  SELECT COALESCE(sum(quantity), 0) INTO event_reserved FROM public.ticket_reservations
    WHERE event_id = selected_event.id;
  IF requested_quantity::bigint > selected_type.quantity - type_reserved
    OR requested_quantity::bigint > selected_event.capacity - event_reserved
  THEN
    RAISE EXCEPTION 'Not enough tickets remain.';
  END IF;
  INSERT INTO public.ticket_reservations
    (id, ticket_type_id, event_id, attendee_name, attendee_email, quantity, unit_price_pence)
    VALUES (requested_reservation_id, selected_type.id, selected_event.id, normal_name,
      normal_email, requested_quantity, selected_type.price_pence);
  RETURN QUERY SELECT * FROM public.ticket_reservation_receipts
    WHERE id = requested_reservation_id;
END;
$$;
