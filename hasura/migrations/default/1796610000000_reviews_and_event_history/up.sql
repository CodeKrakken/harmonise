CREATE TABLE public.reviews (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  booking_id uuid REFERENCES public.confirmed_bookings (id),
  event_id uuid NOT NULL REFERENCES public.events (id),
  venue_promoter_review boolean NOT NULL DEFAULT false,
  reviewer_id text NOT NULL REFERENCES public.profiles (id),
  reviewee_id text NOT NULL REFERENCES public.profiles (id),
  reliability integer NOT NULL CHECK (reliability BETWEEN 1 AND 5),
  communication integer NOT NULL CHECK (communication BETWEEN 1 AND 5),
  professionalism integer NOT NULL CHECK (professionalism BETWEEN 1 AND 5),
  payment_reliability integer NOT NULL CHECK (payment_reliability BETWEEN 1 AND 5),
  organisation integer NOT NULL CHECK (organisation BETWEEN 1 AND 5),
  fairness integer NOT NULL CHECK (fairness BETWEEN 1 AND 5),
  feedback text NOT NULL CHECK (feedback ~ '[^[:space:]]'),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK (reviewer_id <> reviewee_id),
  CHECK (booking_id IS NOT NULL OR venue_promoter_review),
  UNIQUE (booking_id, reviewer_id, reviewee_id)
);

CREATE UNIQUE INDEX one_venue_promoter_review_per_event
  ON public.reviews (event_id, reviewer_id, reviewee_id)
  WHERE venue_promoter_review;

CREATE VIEW public.review_reputation AS
  SELECT reviewee_id AS profile_id, count(*) AS review_count,
    round(avg(
      (reliability + communication + professionalism +
       payment_reliability + organisation + fairness)::numeric / 6
    ), 1) AS average
  FROM public.reviews
  GROUP BY reviewee_id;

CREATE VIEW public.completed_event_history AS
  SELECT event.promoter_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.events event
  WHERE event.status = 'completed' AND event.starts_at <= now()
  UNION
  SELECT booking.band_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.confirmed_bookings booking
  JOIN public.events event ON event.id = booking.event_id
  WHERE event.status = 'completed' AND event.starts_at <= now()
  UNION
  SELECT request.venue_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.venue_booking_requests request
  JOIN public.events event ON event.id = request.event_id
  WHERE request.status = 'accepted'
    AND event.status = 'completed' AND event.starts_at <= now();

CREATE FUNCTION public.protect_review()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Submitted reviews cannot be changed.';
END;
$$;

CREATE TRIGGER protect_review
BEFORE UPDATE OR DELETE ON public.reviews
FOR EACH ROW EXECUTE FUNCTION public.protect_review();

CREATE FUNCTION public.submit_review(
  requested_booking_id uuid,
  requested_reviewee_id text,
  rating_reliability integer,
  rating_communication integer,
  rating_professionalism integer,
  rating_payment_reliability integer,
  rating_organisation integer,
  rating_fairness integer,
  written_feedback text,
  hasura_session json
)
RETURNS SETOF public.reviews
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  booking public.confirmed_bookings%ROWTYPE;
  booked_venue text;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS NULL OR actor = ''
  THEN
    RAISE EXCEPTION 'Sign in to submit a review.';
  END IF;

  SELECT * INTO booking FROM public.confirmed_bookings
    WHERE id = requested_booking_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'A confirmed booking is required to review.';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.events
    WHERE id = booking.event_id AND status = 'completed'
      AND starts_at <= now()
  ) THEN
    RAISE EXCEPTION 'Reviews require a completed past event.';
  END IF;

  SELECT venue_id INTO booked_venue FROM public.venue_booking_requests
    WHERE event_id = booking.event_id AND status = 'accepted';

  IF NOT (
    (actor = booking.band_id AND requested_reviewee_id = booking.promoter_id)
    OR (actor = booking.promoter_id AND requested_reviewee_id = booking.band_id)
    OR (booked_venue IS NOT NULL AND (
      (actor IN (booking.band_id, booking.promoter_id)
        AND requested_reviewee_id = booked_venue)
      OR (actor = booked_venue
        AND requested_reviewee_id IN (booking.band_id, booking.promoter_id))
    ))
  ) IS TRUE THEN
    RAISE EXCEPTION 'Reviews must be between confirmed event participants.';
  END IF;

  IF NOT (
    rating_reliability BETWEEN 1 AND 5
    AND rating_communication BETWEEN 1 AND 5
    AND rating_professionalism BETWEEN 1 AND 5
    AND rating_payment_reliability BETWEEN 1 AND 5
    AND rating_organisation BETWEEN 1 AND 5
    AND rating_fairness BETWEEN 1 AND 5
  ) IS TRUE THEN
    RAISE EXCEPTION 'Ratings must be whole numbers from 1 to 5.';
  END IF;
  IF written_feedback IS NULL OR written_feedback !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Add written feedback.';
  END IF;

  RETURN QUERY INSERT INTO public.reviews (
    booking_id, event_id, venue_promoter_review, reviewer_id, reviewee_id,
    reliability, communication, professionalism, payment_reliability,
    organisation, fairness, feedback
  ) VALUES (
    booking.id, booking.event_id,
    ((actor = booking.promoter_id AND requested_reviewee_id = booked_venue)
      OR (actor = booked_venue AND requested_reviewee_id = booking.promoter_id)) IS TRUE,
    actor, requested_reviewee_id, rating_reliability,
    rating_communication, rating_professionalism, rating_payment_reliability,
    rating_organisation, rating_fairness,
    regexp_replace(written_feedback, '^[[:space:]]+|[[:space:]]+$', '', 'g')
  ) RETURNING *;
END;
$$;

CREATE FUNCTION public.submit_venue_review(
  requested_event_id uuid,
  requested_reviewee_id text,
  rating_reliability integer,
  rating_communication integer,
  rating_professionalism integer,
  rating_payment_reliability integer,
  rating_organisation integer,
  rating_fairness integer,
  written_feedback text,
  hasura_session json
)
RETURNS SETOF public.reviews
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
  actor text := hasura_session->>'x-hasura-user-id';
  selected_event public.events%ROWTYPE;
  booked_venue text;
BEGIN
  IF hasura_session->>'x-hasura-role' IS DISTINCT FROM 'user'
    OR actor IS NULL OR actor = '' THEN
    RAISE EXCEPTION 'Sign in to submit a review.';
  END IF;
  SELECT * INTO selected_event FROM public.events WHERE id = requested_event_id;
  IF NOT FOUND OR selected_event.status <> 'completed'
    OR selected_event.starts_at > now() THEN
    RAISE EXCEPTION 'Reviews require a completed past event.';
  END IF;
  SELECT venue_id INTO booked_venue FROM public.venue_booking_requests
    WHERE event_id = selected_event.id AND status = 'accepted';
  IF NOT (booked_venue IS NOT NULL AND (
    (actor = selected_event.promoter_id AND requested_reviewee_id = booked_venue)
    OR (actor = booked_venue AND requested_reviewee_id = selected_event.promoter_id)
  )) IS TRUE THEN
    RAISE EXCEPTION 'Reviews require an accepted venue and its event promoter.';
  END IF;
  IF NOT (
    rating_reliability BETWEEN 1 AND 5
    AND rating_communication BETWEEN 1 AND 5
    AND rating_professionalism BETWEEN 1 AND 5
    AND rating_payment_reliability BETWEEN 1 AND 5
    AND rating_organisation BETWEEN 1 AND 5
    AND rating_fairness BETWEEN 1 AND 5
  ) IS TRUE THEN
    RAISE EXCEPTION 'Ratings must be whole numbers from 1 to 5.';
  END IF;
  IF written_feedback IS NULL OR written_feedback !~ '[^[:space:]]' THEN
    RAISE EXCEPTION 'Add written feedback.';
  END IF;
  RETURN QUERY INSERT INTO public.reviews (
    event_id, venue_promoter_review, reviewer_id, reviewee_id, reliability,
    communication, professionalism, payment_reliability, organisation,
    fairness, feedback
  ) VALUES (
    selected_event.id, true, actor, requested_reviewee_id, rating_reliability,
    rating_communication, rating_professionalism, rating_payment_reliability,
    rating_organisation, rating_fairness,
    regexp_replace(written_feedback, '^[[:space:]]+|[[:space:]]+$', '', 'g')
  ) RETURNING *;
END;
$$;
