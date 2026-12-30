DO $$
BEGIN
  RAISE EXCEPTION 'Removing the run completion lock would make cleanup unsafe.';
END;
$$;
