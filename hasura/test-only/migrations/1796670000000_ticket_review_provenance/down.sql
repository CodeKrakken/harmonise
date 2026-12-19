DO $$
BEGIN
  RAISE EXCEPTION 'Automatic rollback is unsafe; reconcile ticket and review test provenance first.';
END;
$$;
