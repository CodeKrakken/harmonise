DO $$
BEGIN
  RAISE EXCEPTION 'This migration cannot be rolled back automatically. Restore a verified backup instead.';
END;
$$;
