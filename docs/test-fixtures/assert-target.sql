DO $target$
BEGIN
  IF current_user <> 'neondb_owner'
     OR session_user <> 'neondb_owner'
     OR current_database() <> 'neondb'
     OR current_setting('neon.project_id', true) IS DISTINCT FROM 'snowy-frog-04228173'
     OR current_setting('neon.branch_id', true) IS DISTINCT FROM 'br-shy-flower-bjkkupp1'
  THEN
    RAISE EXCEPTION 'Fixture operation refused: wrong or unverifiable test target or owner role';
  END IF;
END
$target$;
