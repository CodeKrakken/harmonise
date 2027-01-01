DROP TRIGGER require_door_split_basis ON public.confirmed_bookings;
DROP TRIGGER require_door_split_basis ON public.performance_slots;
DO $$
BEGIN
  IF to_regclass('public.gig_invitations') IS NULL THEN
    DROP TRIGGER require_door_split_basis ON public.gig_applications;
    DROP FUNCTION public.require_door_split_basis();
  END IF;
END;
$$;
