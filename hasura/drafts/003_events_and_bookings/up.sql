CREATE TABLE public.events (
  id uuid PRIMARY KEY,
  promoter_id text NOT NULL
    REFERENCES public.promoter_profiles (profile_id),
  title text NOT NULL CHECK (length(trim(title)) > 0),
  description text NOT NULL CHECK (length(trim(description)) > 0),
  starts_at timestamptz NOT NULL,
  event_date date GENERATED ALWAYS AS (
    (starts_at AT TIME ZONE 'Europe/London')::date
  ) STORED,
  location text NOT NULL CHECK (length(trim(location)) > 0),
  ticket_price_pence integer NOT NULL CHECK (ticket_price_pence >= 0),
  capacity integer NOT NULL CHECK (capacity > 0),
  status text NOT NULL
    CHECK (status IN ('draft', 'open', 'cancelled', 'completed')),
  UNIQUE (id, event_date)
);

CREATE TABLE public.performance_slots (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events (id) ON DELETE CASCADE,
  title text NOT NULL CHECK (length(trim(title)) > 0),
  genre text NOT NULL CHECK (length(trim(genre)) > 0),
  start_time time NOT NULL,
  duration_minutes integer NOT NULL CHECK (duration_minutes > 0),
  financial_terms jsonb NOT NULL
    CHECK ((
      CASE financial_terms->>'type'
        WHEN 'no_guarantee' THEN true
        WHEN 'fixed_fee' THEN
          CASE WHEN jsonb_typeof(financial_terms->'amountPence') = 'number'
            THEN (financial_terms->>'amountPence')::numeric >= 0
            ELSE false END
        WHEN 'percentage_ticket_revenue' THEN
          CASE WHEN jsonb_typeof(financial_terms->'percentage') = 'number'
            THEN (financial_terms->>'percentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        WHEN 'door_split' THEN
          CASE WHEN jsonb_typeof(financial_terms->'bandPercentage') = 'number'
            THEN (financial_terms->>'bandPercentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        WHEN 'guaranteed_minimum_plus_percentage' THEN
          CASE WHEN
            jsonb_typeof(financial_terms->'minimumPence') = 'number'
            AND jsonb_typeof(financial_terms->'percentage') = 'number'
            THEN (financial_terms->>'minimumPence')::numeric >= 0
              AND (financial_terms->>'percentage')::numeric BETWEEN 0 AND 100
            ELSE false END
        ELSE false
      END
    ) IS TRUE),
  status text NOT NULL
    CHECK (status IN ('available', 'filled', 'cancelled')),
  UNIQUE (id, event_id)
);

CREATE TABLE public.gig_applications (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL REFERENCES public.events (id),
  slot_id uuid NOT NULL,
  band_id text NOT NULL REFERENCES public.band_profiles (profile_id),
  message text NOT NULL DEFAULT '',
  status text NOT NULL
    CHECK (status IN ('pending', 'invited', 'accepted', 'declined')),
  created_at timestamptz NOT NULL DEFAULT now(),
  invited_at timestamptz,
  responded_at timestamptz,
  FOREIGN KEY (slot_id, event_id)
    REFERENCES public.performance_slots (id, event_id),
  UNIQUE (slot_id, band_id)
);

CREATE UNIQUE INDEX gig_applications_one_active_invitation
  ON public.gig_applications (slot_id)
  WHERE status IN ('invited', 'accepted');

CREATE TABLE public.venue_availability (
  venue_id text PRIMARY KEY
    REFERENCES public.venue_profiles (profile_id),
  calendar_enabled boolean NOT NULL DEFAULT false,
  available_dates date[] NOT NULL DEFAULT '{}'
);

CREATE TABLE public.venue_booking_requests (
  id uuid PRIMARY KEY,
  event_id uuid NOT NULL,
  event_date date NOT NULL,
  venue_id text NOT NULL REFERENCES public.venue_profiles (profile_id),
  status text NOT NULL
    CHECK (status IN ('pending', 'accepted', 'rejected')),
  requested_at timestamptz NOT NULL DEFAULT now(),
  responded_at timestamptz,
  FOREIGN KEY (event_id, event_date)
    REFERENCES public.events (id, event_date)
);

CREATE UNIQUE INDEX venue_booking_requests_one_active_event
  ON public.venue_booking_requests (event_id)
  WHERE status IN ('pending', 'accepted');

CREATE UNIQUE INDEX venue_booking_requests_one_venue_date
  ON public.venue_booking_requests (venue_id, event_date)
  WHERE status = 'accepted';
