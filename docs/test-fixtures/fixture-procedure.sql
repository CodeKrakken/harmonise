DO $fixtures$
DECLARE
  ledger jsonb;
  phase text;
  run_id text;
  fixture jsonb;
  protected_user jsonb;
  fixture_ids text[];
  fixture_emails text[];
  expected_ids text[];
  actual_ids text[];
  relation record;
  dependency record;
  join_condition text;
  child_filter text;
  found_rows boolean;
  profile_expected boolean;
BEGIN
  SELECT document, mode INTO STRICT ledger, phase FROM pg_temp.fixture_input;
  run_id := ledger ->> 'run_id';
  IF phase NOT IN ('preflight', 'cleanup', 'verify')
     OR phase IS NULL
     OR jsonb_typeof(ledger) IS DISTINCT FROM 'object'
     OR run_id IS NULL OR run_id !~ '^[0-9a-f]{32}$'
     OR jsonb_typeof(ledger -> 'fixtures') IS DISTINCT FROM 'array'
     OR jsonb_typeof(ledger -> 'protected_users') IS DISTINCT FROM 'array'
     OR ledger -> 'baseline_complete' IS DISTINCT FROM 'true'::jsonb
     OR ledger -> 'webhooks_reviewed' IS DISTINCT FROM 'true'::jsonb
     OR ledger -> 'clients_quiesced' IS DISTINCT FROM 'true'::jsonb
     OR nullif(btrim(ledger ->> 'approval_reference'), '') IS NULL
     OR nullif(ledger ->> 'baseline_captured_at', '') IS NULL
  THEN
    RAISE EXCEPTION 'Fixture operation refused: incomplete ledger, approval, baseline or lifecycle checks';
  END IF;
  IF (ledger ->> 'baseline_captured_at')::timestamptz > clock_timestamp()
     OR jsonb_array_length(ledger -> 'fixtures') <> 6
     OR jsonb_array_length(ledger -> 'protected_users') < 3
  THEN
    RAISE EXCEPTION 'Fixture operation refused: invalid baseline or fixture count';
  END IF;

  FOR protected_user IN SELECT value FROM jsonb_array_elements(ledger -> 'protected_users')
  LOOP
    IF jsonb_typeof(protected_user -> 'clerk_id') IS DISTINCT FROM 'string'
       OR (protected_user ->> 'clerk_id') !~ '^user_[A-Za-z0-9]+$'
       OR jsonb_typeof(protected_user -> 'email') IS DISTINCT FROM 'string'
       OR (protected_user ->> 'email') !~ '^[^[:space:]@]+@[^[:space:]@]+$'
    THEN
      RAISE EXCEPTION 'Fixture operation refused: incomplete protected-user baseline';
    END IF;
  END LOOP;

  FOR fixture IN SELECT value FROM jsonb_array_elements(ledger -> 'fixtures')
  LOOP
    IF jsonb_typeof(fixture -> 'clerk_id') IS DISTINCT FROM 'string'
       OR (fixture ->> 'clerk_id') !~ '^user_[A-Za-z0-9]+$'
       OR (fixture ->> 'account_type') IS NULL
       OR (fixture ->> 'account_type') NOT IN ('band', 'promoter', 'venue')
       OR (fixture ->> 'state') IS NULL
       OR (fixture ->> 'state') NOT IN ('fully_provisioned', 'account_only')
       OR (fixture ->> 'email') IS DISTINCT FROM (
         'hm+clerk_test_' || run_id || '_' || left(fixture ->> 'account_type', 1)
         || '_' || CASE fixture ->> 'state'
           WHEN 'fully_provisioned' THEN 'full' ELSE 'account' END || '@example.com'
       )
    THEN
      RAISE EXCEPTION 'Fixture operation refused: invalid fixture identity, type, state or run-specific email';
    END IF;
    IF EXISTS (
      SELECT FROM jsonb_array_elements(ledger -> 'protected_users') AS p(value)
      WHERE p.value ->> 'clerk_id' = fixture ->> 'clerk_id'
         OR lower(p.value ->> 'email') = lower(fixture ->> 'email')
    ) THEN
      RAISE EXCEPTION 'Fixture operation refused: fixture overlaps protected users';
    END IF;
  END LOOP;

  IF (SELECT count(DISTINCT value ->> 'clerk_id')
      FROM jsonb_array_elements(ledger -> 'fixtures')) <> 6
     OR (SELECT count(DISTINCT value ->> 'email')
         FROM jsonb_array_elements(ledger -> 'fixtures')) <> 6
     OR (SELECT count(DISTINCT (value ->> 'account_type', value ->> 'state'))
         FROM jsonb_array_elements(ledger -> 'fixtures')) <> 6
  THEN
    RAISE EXCEPTION 'Fixture operation refused: duplicate IDs, emails or fixture combinations';
  END IF;
  SELECT array_agg(value ->> 'clerk_id' ORDER BY value ->> 'clerk_id'),
         array_agg(value ->> 'email')
    INTO fixture_ids, fixture_emails
    FROM jsonb_array_elements(ledger -> 'fixtures');

  -- Keep schema and trigger definitions stable without blocking ordinary readers.
  LOCK TABLE public.user_accounts, public.profiles, public.band_profiles,
    public.promoter_profiles, public.venue_profiles, public.venue_availability
    IN ROW EXCLUSIVE MODE;

  FOR dependency IN
    SELECT DISTINCT child.oid AS child_oid, child_ns.nspname AS child_schema,
           child.relname AS child_table
    FROM pg_constraint con
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
    WHERE con.contype = 'f' AND parent_ns.nspname = 'public'
      AND parent.relname IN ('user_accounts', 'profiles', 'band_profiles',
                            'promoter_profiles', 'venue_profiles', 'venue_availability')
    ORDER BY child_ns.nspname, child.relname, child.oid
  LOOP
    -- Prevent RLS configuration changes between this check and dependency reads.
    EXECUTE format('LOCK TABLE %I.%I IN ACCESS SHARE MODE',
      dependency.child_schema, dependency.child_table);
    IF EXISTS (
      SELECT FROM pg_class
      WHERE oid = dependency.child_oid AND (relrowsecurity OR relforcerowsecurity)
    ) THEN
      RAISE EXCEPTION 'Fixture operation refused: RLS enabled or forced on incoming-FK child %',
        format('%I.%I', dependency.child_schema, dependency.child_table);
    END IF;
  END LOOP;

  IF (SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname IN ('user_accounts', 'profiles', 'band_profiles',
                         'promoter_profiles', 'venue_profiles', 'venue_availability')
        AND c.relkind = 'r' AND NOT c.relrowsecurity AND NOT c.relforcerowsecurity) <> 6
     OR EXISTS (
       SELECT FROM pg_trigger t JOIN pg_class c ON c.oid = t.tgrelid
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public' AND NOT t.tgisinternal
         AND c.relname IN ('user_accounts', 'profiles', 'band_profiles',
                          'promoter_profiles', 'venue_profiles', 'venue_availability')
     )
     OR EXISTS (
       SELECT FROM pg_rewrite r JOIN pg_class c ON c.oid = r.ev_class
       JOIN pg_namespace n ON n.oid = c.relnamespace
       WHERE n.nspname = 'public'
         AND c.relname IN ('user_accounts', 'profiles', 'band_profiles',
                          'promoter_profiles', 'venue_profiles', 'venue_availability')
     )
  THEN
    RAISE EXCEPTION 'Fixture operation refused: missing tables, RLS, triggers, rules or unsupported table structure';
  END IF;

  -- Lock roots before children; each subsequent query sees newly committed references.
  FOR relation IN
    SELECT * FROM (VALUES
      (1, 'user_accounts', 'id'),
      (2, 'profiles', 'id'),
      (3, 'band_profiles', 'profile_id'),
      (4, 'promoter_profiles', 'profile_id'),
      (5, 'venue_profiles', 'profile_id')
    ) AS r(position, name, key) ORDER BY position
  LOOP
    EXECUTE format(
      'SELECT %I FROM public.%I WHERE %I = ANY($1) ORDER BY %I FOR UPDATE',
      relation.key, relation.name, relation.key, relation.key
    ) USING fixture_ids;
  END LOOP;

  IF EXISTS (
    SELECT FROM public.user_accounts
    WHERE lower(email) = ANY(fixture_emails) AND NOT (id = ANY(fixture_ids))
  ) OR EXISTS (
    SELECT FROM public.profiles
    WHERE lower(contact_email) = ANY(fixture_emails) AND NOT (id = ANY(fixture_ids))
  ) THEN
    RAISE EXCEPTION 'Fixture operation refused: fixture email belongs to a different account or profile';
  END IF;

  -- Inspect every incoming FK, including new dependencies not listed in the runbook.
  FOR dependency IN
    SELECT con.*, child_ns.nspname AS child_schema, child.relname AS child_table,
           parent.relname AS parent_table
    FROM pg_constraint con
    JOIN pg_class parent ON parent.oid = con.confrelid
    JOIN pg_namespace parent_ns ON parent_ns.oid = parent.relnamespace
    JOIN pg_class child ON child.oid = con.conrelid
    JOIN pg_namespace child_ns ON child_ns.oid = child.relnamespace
    WHERE con.contype = 'f' AND parent_ns.nspname = 'public'
      AND parent.relname IN ('user_accounts', 'profiles', 'band_profiles',
                            'promoter_profiles', 'venue_profiles')
  LOOP
    IF NOT dependency.convalidated THEN
      RAISE EXCEPTION 'Fixture operation refused: unvalidated foreign key';
    END IF;
    SELECT string_agg(format('c.%I = p.%I', ca.attname, pa.attname), ' AND ' ORDER BY k.position)
      INTO join_condition
      FROM unnest(dependency.conkey, dependency.confkey) WITH ORDINALITY AS k(child_key, parent_key, position)
      JOIN pg_attribute ca ON ca.attrelid = dependency.conrelid AND ca.attnum = k.child_key
      JOIN pg_attribute pa ON pa.attrelid = dependency.confrelid AND pa.attnum = k.parent_key;
    child_filter := 'true';
    IF dependency.child_schema = 'public' AND dependency.child_table IN
       ('user_accounts', 'profiles', 'band_profiles', 'promoter_profiles', 'venue_profiles')
    THEN
      child_filter := format('NOT (c.%I = ANY($1))',
        CASE WHEN dependency.child_table IN ('user_accounts', 'profiles') THEN 'id' ELSE 'profile_id' END);
    END IF;
    EXECUTE format(
      'SELECT EXISTS (SELECT FROM %I.%I c JOIN public.%I p ON %s WHERE p.%I = ANY($1) AND (%s))',
      dependency.child_schema, dependency.child_table, dependency.parent_table,
      join_condition,
      CASE WHEN dependency.parent_table IN ('user_accounts', 'profiles') THEN 'id' ELSE 'profile_id' END,
      child_filter
    ) INTO found_rows USING fixture_ids;
    IF found_rows THEN
      RAISE EXCEPTION 'Fixture operation refused: foreign-key dependency exists';
    END IF;
  END LOOP;

  IF EXISTS (SELECT FROM public.venue_availability WHERE venue_id = ANY(fixture_ids))
     OR EXISTS (SELECT FROM public.ticket_reservations WHERE lower(attendee_email) = ANY(fixture_emails))
  THEN
    RAISE EXCEPTION 'Fixture operation refused: availability or reservation email dependency exists';
  END IF;

  IF phase = 'cleanup' THEN
    FOR fixture IN SELECT value FROM jsonb_array_elements(ledger -> 'fixtures')
    LOOP
      IF NOT EXISTS (
        SELECT FROM public.user_accounts
        WHERE id = fixture ->> 'clerk_id' AND email = fixture ->> 'email'
          AND account_type = fixture ->> 'account_type'
          AND name = 'Harmonise fixture ' || run_id || ' ' || (fixture ->> 'account_type')
            || ' ' || (fixture ->> 'state')
      ) THEN
        RAISE EXCEPTION 'Fixture operation refused: account does not match ledger';
      END IF;
      profile_expected := fixture ->> 'state' = 'fully_provisioned';
      IF (SELECT count(*) FROM public.profiles WHERE id = fixture ->> 'clerk_id')
           <> (CASE WHEN profile_expected THEN 1 ELSE 0 END)
         OR (profile_expected AND NOT EXISTS (
           SELECT FROM public.profiles WHERE id = fixture ->> 'clerk_id'
             AND account_type = fixture ->> 'account_type'
             AND contact_email = fixture ->> 'email'
         ))
      THEN
        RAISE EXCEPTION 'Fixture operation refused: unexpected profile footprint';
      END IF;
      FOR relation IN SELECT * FROM (VALUES
        ('band_profiles', 'band'), ('promoter_profiles', 'promoter'), ('venue_profiles', 'venue')
      ) AS r(name, account_type)
      LOOP
        EXECUTE format('SELECT array_agg(profile_id ORDER BY profile_id) FROM public.%I WHERE profile_id = $1 AND account_type = $2', relation.name)
          INTO actual_ids USING fixture ->> 'clerk_id', relation.account_type;
        expected_ids := CASE WHEN profile_expected AND relation.account_type = fixture ->> 'account_type'
          THEN ARRAY[fixture ->> 'clerk_id'] ELSE NULL::text[] END;
        IF actual_ids IS DISTINCT FROM expected_ids
           OR EXISTS (
             SELECT FROM public.profiles WHERE id = fixture ->> 'clerk_id'
               AND account_type <> fixture ->> 'account_type'
           )
        THEN
          RAISE EXCEPTION 'Fixture operation refused: unexpected detail footprint';
        END IF;
      END LOOP;
    END LOOP;

    FOR relation IN SELECT * FROM (VALUES
      (1, 'band_profiles', 'profile_id', 'band'),
      (2, 'promoter_profiles', 'profile_id', 'promoter'),
      (3, 'venue_profiles', 'profile_id', 'venue'),
      (4, 'profiles', 'id', NULL),
      (5, 'user_accounts', 'id', NULL)
    ) AS r(position, name, key, account_type) ORDER BY position
    LOOP
      SELECT array_agg(value ->> 'clerk_id' ORDER BY value ->> 'clerk_id') INTO expected_ids
      FROM jsonb_array_elements(ledger -> 'fixtures')
      WHERE relation.name = 'user_accounts'
         OR (value ->> 'state' = 'fully_provisioned'
             AND (relation.account_type IS NULL OR value ->> 'account_type' = relation.account_type));
      EXECUTE format(
        'WITH removed AS (DELETE FROM public.%I WHERE %I = ANY($1) RETURNING %I) SELECT array_agg(%I ORDER BY %I) FROM removed',
        relation.name, relation.key, relation.key, relation.key, relation.key
      ) INTO actual_ids USING fixture_ids;
      IF actual_ids IS DISTINCT FROM expected_ids THEN
        RAISE EXCEPTION 'Fixture operation refused: deleted IDs differ from expected IDs';
      END IF;
    END LOOP;
  END IF;

  FOR relation IN SELECT * FROM (VALUES
    ('user_accounts', 'id'), ('profiles', 'id'), ('band_profiles', 'profile_id'),
    ('promoter_profiles', 'profile_id'), ('venue_profiles', 'profile_id'),
    ('venue_availability', 'venue_id')
  ) AS r(name, key)
  LOOP
    EXECUTE format('SELECT EXISTS (SELECT FROM public.%I WHERE %I = ANY($1))', relation.name, relation.key)
      INTO found_rows USING fixture_ids;
    IF found_rows THEN
      RAISE EXCEPTION 'Fixture operation refused: fixture rows remain or preflight identity already exists';
    END IF;
  END LOOP;
END
$fixtures$;
