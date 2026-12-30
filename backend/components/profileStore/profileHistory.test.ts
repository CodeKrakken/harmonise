import { describe, expect, it } from "vitest";
import type { ConfirmedBooking, LiveEvent, VenueBookingRequest } from "../../../shared.types";
import { getCompletedProfileEvents } from "./profileHistory";

const event: LiveEvent = {
  id: "event", promoterId: "promoter", title: "Past show", description: "Live",
  startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
  capacity: 100, status: "completed", venueId: "venue",
  slots: [{ id: "slot", title: "Opening", genre: "Soul", startTime: "19:00",
    durationMinutes: 45, financialTerms: { type: "no_guarantee" }, status: "filled" }],
};
const booking: ConfirmedBooking = {
  id: "booking", applicationId: "application", eventId: event.id, eventTitle: event.title,
  slotId: "slot", slotTitle: "Opening", promoterId: "promoter", bandId: "band",
  bandName: "Band", startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
  confirmedAt: event.startsAt, status: "confirmed",
};
const request: VenueBookingRequest = {
  id: "request", eventId: event.id, eventTitle: event.title, venueId: "venue",
  promoterId: "promoter", promoterName: "Promoter", status: "accepted", requestedAt: event.startsAt,
};

describe("completed local profile history", () => {
  it.each(["promoter", "band", "venue"])("shows confirmed past events for %s", (id) => {
    expect(getCompletedProfileEvents(id, [event], [booking, booking], [request]))
      .toEqual([{ id: event.id, name: event.title, date: event.startsAt }]);
  });
  it("excludes unrelated, pending, open and future events", () => {
    expect(getCompletedProfileEvents("other", [event], [booking], [request])).toEqual([]);
    expect(getCompletedProfileEvents("venue", [event], [booking], [{ ...request, status: "pending" }]))
      .toEqual([]);
    expect(getCompletedProfileEvents("promoter", [
      { ...event, status: "open" }, { ...event, id: "future", startsAt: "2100-01-01T19:00:00Z" },
    ], [], [])).toEqual([]);
  });

  it("uses the slot identity rather than a historical slot title", () => {
    const updated = { ...event, slots: [{ ...event.slots[0], title: "" }] };
    expect(getCompletedProfileEvents("band", [updated], [booking], []))
      .toEqual([{ id: event.id, name: event.title, date: event.startsAt }]);
  });

  it("reports inconsistent booking or venue records instead of attributing the event", () => {
    expect(() => getCompletedProfileEvents("band", [event], [{ ...booking, promoterId: "other" }], []))
      .toThrow("inconsistent");
    expect(() => getCompletedProfileEvents("band", [event], [{ ...booking, slotId: "other" }], []))
      .toThrow("inconsistent");
    expect(() => getCompletedProfileEvents("venue", [{ ...event, venueId: "other" }], [], [request]))
      .toThrow("inconsistent");
    expect(() => getCompletedProfileEvents("venue", [event], [], [{ ...request, promoterId: "other" }]))
      .toThrow("inconsistent");
  });
});
