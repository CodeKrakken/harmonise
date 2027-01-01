DO $migration$
BEGIN
IF to_regclass('public.gig_invitations') IS NULL THEN
EXECUTE $function$
CREATE FUNCTION public.require_door_split_basis()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
  field_name text := TG_ARGV[0];
  new_terms jsonb := to_jsonb(NEW)->field_name;
  old_terms jsonb;
BEGIN
  IF new_terms->>'type' IS DISTINCT FROM 'door_split'
    OR new_terms->>'basis' IN ('gross', 'net')
  THEN RETURN NEW; END IF;

  IF new_terms ? 'basis' THEN
    RAISE EXCEPTION 'Choose gross or net for the door split.';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    old_terms := to_jsonb(OLD)->field_name;
    IF new_terms = old_terms THEN RETURN NEW; END IF;
  END IF;
  IF TG_TABLE_NAME = 'confirmed_bookings' AND TG_OP = 'INSERT' THEN
    IF EXISTS (
      SELECT 1 FROM public.gig_applications a
      WHERE a.id = NEW.application_id AND a.event_id = NEW.event_id
        AND a.band_id = NEW.band_id AND a.slot_id = NEW.slot_id
        AND a.status = 'invited' AND a.offered_terms = new_terms
    ) THEN RETURN NEW; END IF;
  END IF;

  RAISE EXCEPTION 'Choose gross or net for the door split.';
END;
$$;
$function$;
END IF;
END;
$migration$;

CREATE TRIGGER require_door_split_basis
  BEFORE INSERT OR UPDATE OF financial_terms ON public.performance_slots
  FOR EACH ROW EXECUTE FUNCTION public.require_door_split_basis('financial_terms');
DO $$
BEGIN
  IF to_regclass('public.gig_invitations') IS NULL THEN
    CREATE TRIGGER require_door_split_basis
      BEFORE INSERT OR UPDATE OF offered_terms ON public.gig_applications
      FOR EACH ROW EXECUTE FUNCTION public.require_door_split_basis('offered_terms');
  END IF;
END;
$$;
CREATE TRIGGER require_door_split_basis
  BEFORE INSERT OR UPDATE OF financial_terms ON public.confirmed_bookings
  FOR EACH ROW EXECUTE FUNCTION public.require_door_split_basis('financial_terms');
