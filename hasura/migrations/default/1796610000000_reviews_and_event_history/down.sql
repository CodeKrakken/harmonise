DROP FUNCTION public.submit_venue_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json);
DROP FUNCTION public.submit_review(uuid, text, integer, integer, integer, integer, integer, integer, text, json);
DROP TRIGGER protect_review ON public.reviews;
DROP FUNCTION public.protect_review();
DROP VIEW public.completed_event_history;
DROP VIEW public.review_reputation;
DROP TABLE public.reviews;
