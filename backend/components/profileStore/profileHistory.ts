import type { CompletedEvent, ConfirmedBooking, LiveEvent, VenueBookingRequest } from "../../../shared.types";

export function getCompletedProfileEvents(
  profileId: string,
  events: LiveEvent[],
  bookings: ConfirmedBooking[],
  requests: VenueBookingRequest[],
): CompletedEvent[] {
  return events.filter((event) => {
    if (event.status !== "completed" || !(Date.parse(event.startsAt) <= Date.now())) return false;
    if (event.promoterId === profileId) return true;
    const bandBookings = bookings.filter((booking) =>
      booking.eventId === event.id && booking.bandId === profileId);
    const venueRequests = requests.filter((request) =>
      request.eventId === event.id && request.venueId === profileId && request.status === "accepted");
    if (bandBookings.some((booking) => booking.promoterId !== event.promoterId ||
      booking.startsAt !== event.startsAt || !event.slots.some((slot) =>
        slot.id === booking.slotId && slot.title === booking.slotTitle)) ||
      venueRequests.some((request) => request.promoterId !== event.promoterId ||
        request.venueId !== event.venueId)) {
      throw new Error("Completed event history is inconsistent with its booking records.");
    }
    return bandBookings.length > 0 || venueRequests.length > 0;
  }).map((event) => ({ id: event.id, name: event.title, date: event.startsAt }));
}
