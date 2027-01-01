DO $$
BEGIN
  RAISE EXCEPTION 'Slot titles and genres were removed. Restore a backup before reversing this migration.';
END;
$$;
