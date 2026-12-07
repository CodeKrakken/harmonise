CREATE VIEW public.completed_event_history AS
  SELECT event.promoter_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.events event
  WHERE event.status = 'completed' AND event.starts_at <= now()
  UNION
  SELECT booking.band_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.confirmed_bookings booking
  JOIN public.events event ON event.id = booking.event_id
  WHERE event.status = 'completed' AND event.starts_at <= now()
  UNION
  SELECT request.venue_id AS profile_id, event.id AS event_id,
    event.title, event.starts_at
  FROM public.venue_booking_requests request
  JOIN public.events event ON event.id = request.event_id
  WHERE request.status = 'accepted'
    AND event.status = 'completed' AND event.starts_at <= now();
