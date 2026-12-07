import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createEventStore } from "../eventStore/eventStore";
import { createVenueBookingStore } from "./venueBookingStore";
import type {
  LiveEvent,
  LocalAccount,
} from "../../../shared.types";

const promoter: LocalAccount = {
  id: "promoter-1",
  username: "North Star",
  email: "promoter@example.com",
  accountType: "promoter",
};

const venue: LocalAccount = {
  id: "venue-1",
  username: "The Lantern Room",
  email: "venue@example.com",
  accountType: "venue",
};

const anotherVenue: LocalAccount = {
  ...venue,
  id: "venue-2",
  username: "Another Venue",
  email: "another@example.com",
};

const event: LiveEvent = {
  id: "event-1",
  promoterId: promoter.id,
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [{
    id: "slot-1",
    title: "Opening act",
    genre: "Soul",
    startTime: "19:30",
    durationMinutes: 45,
    financialTerms: {
      type: "fixed_fee",
      amountPence: 5000,
    },
    status: "available",
  }],
};

describe("createVenueBookingStore", () => {
  beforeEach(() => {
    localStorage.clear();
    createEventStore(localStorage).save(event);
  });

  it("defaults venues to accepting requests for any date", () => {
    const store = createVenueBookingStore(localStorage);

    expect(store.getAvailability(venue.id)).toEqual({
      venueId: venue.id,
      calendarEnabled: false,
      availableDates: [],
    });
  });

  it("lets a venue publish and update calendar dates", () => {
    const store = createVenueBookingStore(localStorage);

    expect(store.saveAvailability(
      venue,
      true,
      ["2027-02-14", "2027-03-14"],
    )).toEqual({
      venueId: venue.id,
      calendarEnabled: true,
      availableDates: ["2027-02-14", "2027-03-14"],
    });
    expect(store.getAvailability(venue.id).calendarEnabled)
      .toBe(true);

    expect(() => store.saveAvailability(
      promoter,
      true,
      ["2027-02-14"],
    )).toThrow("Only venues can manage availability.");
    expect(() => store.saveAvailability(
      venue,
      true,
      ["not-a-date"],
    )).toThrow("Enter valid availability dates.");
  });

  it("removes duplicate dates from a venue calendar", () => {
    const store = createVenueBookingStore(localStorage);

    expect(store.saveAvailability(
      venue,
      true,
      ["2027-02-14", "2027-02-14"],
    ).availableDates).toEqual(["2027-02-14"]);
  });

  it("allows requests for any date when no calendar is enabled", () => {
    const store = createVenueBookingStore(localStorage);

    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    expect(request).toMatchObject({
      eventId: event.id,
      venueId: venue.id,
      promoterId: promoter.id,
      status: "pending",
    });
    expect(store.getRequestsForVenue(venue.id))
      .toEqual([request]);
    expect(store.getRequestsForPromoter(promoter.id))
      .toEqual([request]);
  });

  it("restricts calendar requests to published dates", () => {
    const store = createVenueBookingStore(localStorage);
    store.saveAvailability(
      venue,
      true,
      ["2027-03-14"],
    );

    expect(() => store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    })).toThrow("This venue is not available on the event date.");
  });

  it("uses London dates for availability and double-booking", () => {
    const events = createEventStore(localStorage);
    const late = {
      ...event,
      startsAt: "2027-07-14T23:30:00.000Z",
    };
    const sameLondonDate = {
      ...event,
      id: "event-2",
      startsAt: "2027-07-15T18:00:00.000Z",
    };
    events.save(late);
    events.save(sameLondonDate);
    const store = createVenueBookingStore(localStorage);
    store.saveAvailability(venue, true, ["2027-07-15"]);
    const request = store.request({
      eventId: late.id,
      promoter,
      venueId: venue.id,
    });
    store.respond({ requestId: request.id, venue, decision: "accept" });
    expect(store.isAvailableOn(sameLondonDate, venue.id)).toBe(false);
    expect(() => store.request({
      eventId: sameLondonDate.id,
      promoter,
      venueId: venue.id,
    })).toThrow("This venue is already booked on the event date.");
  });

  it("rejects an invalid event time when checking availability", () => {
    const store = createVenueBookingStore(localStorage);
    store.saveAvailability(venue, true, ["2027-07-15"]);
    expect(() => store.isAvailableOn({
      ...event,
      startsAt: "invalid",
    }, venue.id)).toThrow("Enter a valid event date and time.");
  });

  it("validates request roles, event ownership and active requests", () => {
    const store = createVenueBookingStore(localStorage);

    expect(() => store.request({
      eventId: event.id,
      promoter: venue,
      venueId: venue.id,
    })).toThrow("Only promoters can request a venue.");

    expect(() => store.request({
      eventId: "missing-event",
      promoter,
      venueId: venue.id,
    })).toThrow("Event not found.");

    expect(() => store.request({
      eventId: event.id,
      promoter: { ...promoter, id: "another-promoter" },
      venueId: venue.id,
    })).toThrow("This event does not belong to you.");

    store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    expect(() => store.request({
      eventId: event.id,
      promoter,
      venueId: anotherVenue.id,
    })).toThrow("An active venue request already exists.");
  });

  it("lets the venue accept a request and assigns the event", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    expect(store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toMatchObject({
      status: "accepted",
      respondedAt: expect.any(String),
    });
    expect(createEventStore(localStorage).getById(event.id))
      .toMatchObject({ venueId: venue.id });
  });

  it("lets the venue reject a request without assigning the event", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    const secondEvent = {
      ...event,
      id: "event-2",
    };
    createEventStore(localStorage).save(secondEvent);
    store.request({
      eventId: secondEvent.id,
      promoter,
      venueId: venue.id,
    });

    expect(store.respond({
      requestId: request.id,
      venue,
      decision: "reject",
    })).toMatchObject({ status: "rejected" });
    expect(createEventStore(localStorage).getById(event.id))
      .not.toHaveProperty("venueId");
    expect(store.request({
      eventId: event.id,
      promoter,
      venueId: anotherVenue.id,
    })).toMatchObject({ status: "pending" });
  });

  it("prevents a venue accepting two events on the same date", () => {
    const store = createVenueBookingStore(localStorage);
    const secondEvent: LiveEvent = {
      ...event,
      id: "event-2",
      title: "Second event",
    };
    createEventStore(localStorage).save(secondEvent);

    const firstRequest = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    const secondRequest = store.request({
      eventId: secondEvent.id,
      promoter,
      venueId: venue.id,
    });
    store.respond({
      requestId: firstRequest.id,
      venue,
      decision: "accept",
    });

    const thirdEvent: LiveEvent = {
      ...event,
      id: "event-3",
    };
    createEventStore(localStorage).save(thirdEvent);
    expect(store.isAvailableOn(thirdEvent, venue.id))
      .toBe(false);
    expect(() => store.request({
      eventId: thirdEvent.id,
      promoter,
      venueId: venue.id,
    })).toThrow(
      "This venue is already booked on the event date.",
    );

    expect(() => store.respond({
      requestId: secondRequest.id,
      venue,
      decision: "accept",
    })).toThrow("This venue is already booked on the event date.");
  });

  it("protects venue requests from other accounts and invalid decisions", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    expect(() => store.respond({
      requestId: request.id,
      venue: anotherVenue,
      decision: "accept",
    })).toThrow("This request does not belong to your venue.");

    const accepted = store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    });
    expect(() => store.respond({
      requestId: accepted.id,
      venue,
      decision: "reject",
    })).toThrow("This venue request is no longer pending.");
  });

  it("returns venue requests by event, venue and promoter", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    expect(store.getForEvent(event.id)).toEqual([request]);
    expect(store.getForEvent("other-event")).toEqual([]);
    expect(store.getRequestsForVenue(venue.id))
      .toEqual([request]);
    expect(store.getRequestsForVenue(anotherVenue.id))
      .toEqual([]);
    expect(store.getRequestsForPromoter(promoter.id))
      .toEqual([request]);
    expect(store.getRequestsForPromoter("other-promoter"))
      .toEqual([]);
    expect(store.getConfirmedForEvent(event.id))
      .toBeUndefined();

    const accepted = store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    });
    expect(store.getConfirmedForEvent(event.id))
      .toEqual(accepted);
  });

  it("surfaces malformed availability and request storage", () => {
    const store = createVenueBookingStore(localStorage);

    localStorage.setItem(
      "live-music-venue-availability",
      "{",
    );
    expect(() => store.getAvailability(venue.id))
      .toThrow("Stored venue availability is invalid.");
    localStorage.setItem(
      "live-music-venue-availability",
      JSON.stringify([{}]),
    );
    expect(() => store.getAvailability(venue.id))
      .toThrow("Stored venue availability is invalid.");

    localStorage.setItem(
      "live-music-venue-bookings",
      "{",
    );
    expect(() => store.getAll())
      .toThrow("Stored venue booking requests are invalid.");
    localStorage.setItem(
      "live-music-venue-bookings",
      JSON.stringify([{}]),
    );
    expect(() => store.getAll())
      .toThrow("Stored venue booking requests are invalid.");
  });

  it("rejects requests for closed or already-booked events", () => {
    const store = createVenueBookingStore(localStorage);
    const eventStore = createEventStore(localStorage);

    eventStore.save({ ...event, status: "completed" });
    expect(() => store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    })).toThrow("Only open events can request a venue.");

    eventStore.save({ ...event, venueId: venue.id });
    expect(() => store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    })).toThrow("This event already has a venue.");
  });

  it("rejects responses when a venue account or request is invalid", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    expect(() => store.respond({
      requestId: request.id,
      venue: promoter,
      decision: "accept",
    })).toThrow("Only venues can respond to booking requests.");
    expect(() => store.respond({
      requestId: "missing-request",
      venue,
      decision: "accept",
    })).toThrow("Venue request not found.");

    localStorage.setItem("live-music-events", "[]");
    expect(() => store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toThrow("Event not found.");
  });

  it("rejects accepting requests for closed or differently booked events", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    const eventStore = createEventStore(localStorage);

    eventStore.save({ ...event, status: "completed" });
    expect(() => store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toThrow("Only open events can be booked.");

    eventStore.save({
      ...event,
      venueId: anotherVenue.id,
    });
    expect(() => store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toThrow("This event already has a venue.");
  });

  it("checks calendar availability again before acceptance", () => {
    const store = createVenueBookingStore(localStorage);
    store.saveAvailability(
      venue,
      true,
      ["2027-02-14"],
    );
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    store.saveAvailability(venue, true, []);

    expect(() => store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toThrow("This venue is not available on the event date.");
  });

  it("accepts a pending request when the event already names this venue", () => {
    const store = createVenueBookingStore(localStorage);
    const request = store.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });
    createEventStore(localStorage).save({
      ...event,
      venueId: venue.id,
    });

    expect(store.respond({
      requestId: request.id,
      venue,
      decision: "accept",
    })).toMatchObject({ status: "accepted" });
  });
});
