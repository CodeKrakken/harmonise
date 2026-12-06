ALTER FUNCTION public.anonymise_expired_ticket_reservations()
  SECURITY DEFINER
  SET search_path = pg_catalog;

REVOKE ALL ON FUNCTION public.anonymise_expired_ticket_reservations() FROM PUBLIC;
