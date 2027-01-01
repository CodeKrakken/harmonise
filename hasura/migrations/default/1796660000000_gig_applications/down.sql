DO $$
BEGIN
  RAISE EXCEPTION 'This migration deletes legacy applications and cannot be reversed. Restore a backup instead.';
END;
$$;
