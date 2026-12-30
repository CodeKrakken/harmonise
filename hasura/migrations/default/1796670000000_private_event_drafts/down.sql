DO $$
BEGIN
  RAISE EXCEPTION 'Drafts may contain incomplete data. Restore a backup before reversing this migration.';
END;
$$;
