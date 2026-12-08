DO $$
BEGIN
  RAISE EXCEPTION
    'Event cancellation migration cannot be rolled back without discarding history.';
END;
$$;
