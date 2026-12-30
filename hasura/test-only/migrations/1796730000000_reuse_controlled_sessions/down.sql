DO $$
BEGIN
  RAISE EXCEPTION 'Session reuse cannot be rolled back automatically. Restore a verified backup instead.';
END;
$$;
