CREATE TABLE public.user_accounts (
  id text PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  account_type text NOT NULL
    CHECK (account_type IN ('band', 'promoter', 'venue')),
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (id, account_type)
);

CREATE TABLE public.profiles (
  id text PRIMARY KEY
    REFERENCES public.user_accounts (id)
    ON DELETE CASCADE,
  account_type text NOT NULL
    CHECK (account_type IN ('band', 'promoter', 'venue')),
  name text NOT NULL,
  location text NOT NULL DEFAULT '',
  description text NOT NULL DEFAULT '',
  genre text NOT NULL DEFAULT '',
  profile_image text NOT NULL DEFAULT '',
  contact_email text NOT NULL,
  contact_phone text,
  reputation_average numeric(3, 2) NOT NULL DEFAULT 0
    CHECK (reputation_average BETWEEN 0 AND 5),
  review_count integer NOT NULL DEFAULT 0
    CHECK (review_count >= 0),
  completed_events jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(completed_events) = 'array'),
  additional_info text NOT NULL DEFAULT '',
  is_basic boolean NOT NULL DEFAULT true,
  UNIQUE (id, account_type),
  FOREIGN KEY (id, account_type)
    REFERENCES public.user_accounts (id, account_type)
    ON DELETE CASCADE
);

CREATE TABLE public.band_profiles (
  profile_id text PRIMARY KEY
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  account_type text NOT NULL DEFAULT 'band'
    CHECK (account_type = 'band'),
  website text NOT NULL DEFAULT '',
  social_links jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(social_links) = 'array'),
  media_links jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(media_links) = 'array'),
  technical_details text NOT NULL DEFAULT '',
  FOREIGN KEY (profile_id, account_type)
    REFERENCES public.profiles (id, account_type)
    ON DELETE CASCADE
);

CREATE TABLE public.promoter_profiles (
  profile_id text PRIMARY KEY
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  account_type text NOT NULL DEFAULT 'promoter'
    CHECK (account_type = 'promoter'),
  event_history jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(event_history) = 'array'),
  typical_event_sizes text NOT NULL DEFAULT '',
  FOREIGN KEY (profile_id, account_type)
    REFERENCES public.profiles (id, account_type)
    ON DELETE CASCADE
);

CREATE TABLE public.venue_profiles (
  profile_id text PRIMARY KEY
    REFERENCES public.profiles (id)
    ON DELETE CASCADE,
  account_type text NOT NULL DEFAULT 'venue'
    CHECK (account_type = 'venue'),
  capacity integer NOT NULL DEFAULT 0
    CHECK (capacity >= 0),
  address text NOT NULL DEFAULT '',
  facilities jsonb NOT NULL DEFAULT '[]'::jsonb
    CHECK (jsonb_typeof(facilities) = 'array'),
  FOREIGN KEY (profile_id, account_type)
    REFERENCES public.profiles (id, account_type)
    ON DELETE CASCADE
);
