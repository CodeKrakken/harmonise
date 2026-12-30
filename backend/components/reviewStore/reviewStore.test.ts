import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createReviewStore } from "./reviewStore";
import { createEventStore } from "../eventStore/eventStore";
import { createVenueBookingStore } from "../venueBookingStore/venueBookingStore";
import type {
  ConfirmedBooking,
  GigApplication,
  LiveEvent,
  LocalAccount,
  ReviewRatings,
} from "../../../shared.types";

const band: LocalAccount = {
  id: "band-1",
  username: "The Night Owls",
  email: "band@example.com",
  accountType: "band",
};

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

const ratings: ReviewRatings = {
  reliability: 5,
  communication: 4,
  professionalism: 5,
  paymentReliability: 4,
  organisation: 5,
  fairness: 4,
};

const event: LiveEvent = {
  id: "event-1",
  promoterId: promoter.id,
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: new Date(
    Date.now() - 86_400_000,
  ).toISOString(),
  location: "Camden, London",
  venueId: venue.id,
  ticketPricePence: 1200,
  capacity: 100,
  status: "completed",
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
    status: "filled",
  }],
};

const booking: ConfirmedBooking = {
  id: "booking-1",
  applicationId: "application-1",
  eventId: event.id,
  eventTitle: event.title,
  slotId: "slot-1",
  slotTitle: "Opening act",
  promoterId: promoter.id,
  bandId: band.id,
  bandName: band.username,
  venueId: venue.id,
  startsAt: event.startsAt,
  financialTerms: {
    type: "fixed_fee",
    amountPence: 5000,
  },
  status: "confirmed",
  confirmedAt: "2026-01-01T12:00:00.000Z",
};

const acceptedApplication: GigApplication = {
  id: booking.applicationId,
  eventId: event.id,
  slotId: booking.slotId,
  bandId: band.id,
  bandName: band.username,
  message: "",
  status: "accepted",
  createdAt: "2025-12-01T12:00:00.000Z",
  invitedAt: "2025-12-02T12:00:00.000Z",
  respondedAt: "2026-01-01T12:00:00.000Z",
  booking,
};

function submission(
  reviewer: LocalAccount,
  revieweeId: string,
  reviewRatings: ReviewRatings = ratings,
  feedback = "A positive and professional experience.",
) {
  return {
    bookingId: booking.id,
    reviewer,
    revieweeId,
    ratings: reviewRatings,
    feedback,
  };
}

describe("createReviewStore", () => {
  beforeEach(() => {
    localStorage.clear();
    const eventStore = createEventStore(localStorage);
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{
        ...event,
        venueId: undefined,
        status: "open",
      }]),
    );
    const venueStore = createVenueBookingStore(localStorage);
    const venueRequest = venueStore.request({
      eventId: event.id,
      promoter,
      venueId: venue.id,
    });

    venueStore.respond({
      requestId: venueRequest.id,
      venue,
      decision: "accept",
    });
    eventStore.save(event);
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([acceptedApplication]),
    );
  });

  it("allows reviews when the booked slot no longer has a title", () => {
    createEventStore(localStorage).save({
      ...event,
      slots: [{ ...event.slots[0], title: "" }],
    });
    expect(createReviewStore(localStorage).submit(submission(band, promoter.id)))
      .toMatchObject({ bookingId: booking.id, reviewerId: band.id, revieweeId: promoter.id });
  });

  it("allows one reciprocal promoter–venue review per completed event without a band booking", () => {
    localStorage.setItem("live-music-applications", "[]");
    const store = createReviewStore(localStorage);
    const review = { eventId: event.id, reviewer: promoter, revieweeId: venue.id, ratings, feedback: "Good" };
    expect(store.submit(review)).toMatchObject({ eventId: event.id, reviewerId: promoter.id, revieweeId: venue.id });
    expect(() => store.submit(review)).toThrow("already reviewed");
    expect(store.submit({ ...review, reviewer: venue, revieweeId: promoter.id }))
      .toMatchObject({ reviewerId: venue.id, revieweeId: promoter.id });
    expect(() => store.submit({ ...review, reviewer: band })).toThrow();
  });

  it("rejects a malformed submission without either a booking or an event", () => {
    const store = createReviewStore(localStorage);
    // Exercise the runtime boundary for untyped callers.
    // @ts-expect-error The submission deliberately omits both required identifiers.
    expect(() => store.submit({ reviewer: promoter, revieweeId: venue.id, ratings, feedback: "Good" }))
      .toThrow("An event is required to review.");
    expect(store.getAll()).toEqual([]);
  });

  it("requires an accepted venue and a completed past event for venue-only reviews", () => {
    localStorage.setItem("live-music-applications", "[]");
    const store = createReviewStore(localStorage);
    const review = { eventId: event.id, reviewer: promoter, revieweeId: venue.id, ratings, feedback: "Good" };
    localStorage.setItem("live-music-events", JSON.stringify([{ ...event, status: "open" }]));
    expect(() => store.submit(review)).toThrow("completed");
    localStorage.setItem("live-music-events", JSON.stringify([{
      ...event, startsAt: new Date(Date.now() + 86_400_000).toISOString(),
    }]));
    expect(() => store.submit(review)).toThrow("past");
    localStorage.setItem("live-music-events", JSON.stringify([event]));
    localStorage.setItem("live-music-venue-bookings", "[]");
    expect(() => store.submit(review)).toThrow();
  });

  it("does not allow another promoter–venue review via a booking after an event review", () => {
    const store = createReviewStore(localStorage);
    store.submit({ eventId: event.id, reviewer: promoter, revieweeId: venue.id, ratings, feedback: "Good" });
    expect(() => store.submit(submission(promoter, venue.id))).toThrow("already reviewed");
  });

  it("recognises an existing booking-based promoter–venue review as the event review", () => {
    const store = createReviewStore(localStorage);
    store.submit(submission(promoter, venue.id));
    expect(() => store.submit({
      eventId: event.id, reviewer: promoter, revieweeId: venue.id, ratings, feedback: "Good",
    })).toThrow("already reviewed");
  });

  it.each([
    [band, promoter.id],
    [band, venue.id],
    [promoter, band.id],
    [promoter, venue.id],
    [venue, band.id],
    [venue, promoter.id],
  ] as const)(
    "allows %s to review an event participant",
    (reviewer, revieweeId) => {
      const store = createReviewStore(localStorage);

      const review = store.submit(
        submission(reviewer, revieweeId),
      );

      expect(review).toMatchObject({
        bookingId: booking.id,
        eventId: event.id,
        reviewerId: reviewer.id,
        revieweeId,
        ratings,
        feedback: "A positive and professional experience.",
      });
      expect(store.getForProfile(revieweeId))
        .toEqual([review]);
    },
  );

  it("requires a completed past event and a matching booking", () => {
    const store = createReviewStore(localStorage);

    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{ ...event, status: "open" }]),
    );
    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow("Reviews require a completed event.");

    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{
        ...event,
        startsAt: new Date(
          Date.now() + 86_400_000,
        ).toISOString(),
      }]),
    );
    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow("Reviews require a completed past event.");

    localStorage.setItem(
      "live-music-events",
      JSON.stringify([{ ...event, venueId: undefined }]),
    );
    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow("This booking does not match the event.");
  });

  it("rejects a confirmed booking whose event details have changed", () => {
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        ...acceptedApplication,
        booking: {
          ...booking,
          eventTitle: "A different event",
        },
      }]),
    );
    const store = createReviewStore(localStorage);

    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow("This booking does not match the event.");
  });

  it("requires a stored confirmed booking", () => {
    localStorage.removeItem("live-music-applications");
    const store = createReviewStore(localStorage);

    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow("A confirmed booking is required to review.");
  });

  it("requires the event associated with a confirmed booking", () => {
    localStorage.removeItem("live-music-events");
    const store = createReviewStore(localStorage);

    expect(() => store.submit(
      submission(band, promoter.id),
    )).toThrow(
      "A confirmed booking event is required to review.",
    );
  });

  it("allows band and promoter reviews when no venue was booked", () => {
    localStorage.removeItem("live-music-venue-bookings");
    const venueFreeEvent = {
      ...event,
      venueId: undefined,
    };
    const venueFreeBooking = {
      ...booking,
      venueId: undefined,
    };
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([venueFreeEvent]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        ...acceptedApplication,
        booking: venueFreeBooking,
      }]),
    );
    const store = createReviewStore(localStorage);

    expect(store.submit(
      submission(band, promoter.id),
    ).revieweeId).toBe(promoter.id);
    expect(store.submit(
      submission(promoter, band.id),
    ).revieweeId).toBe(band.id);
    expect(() => store.submit(
      submission(venue, band.id),
    )).toThrow(
      "Only confirmed event participants can review.",
    );
  });

  it("does not treat a directly assigned venue as a confirmed participant", () => {
    localStorage.removeItem("live-music-venue-bookings");
    const store = createReviewStore(localStorage);

    expect(store.submit(
      submission(band, promoter.id),
    ).revieweeId).toBe(promoter.id);
    expect(() => store.submit(
      submission(band, venue.id),
    )).toThrow(
      "Reviews must be between event participants.",
    );
  });

  it("recognizes a venue booked after the band booking was confirmed", () => {
    const bookingBeforeVenueConfirmation = {
      ...booking,
      venueId: undefined,
    };
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([{
        ...acceptedApplication,
        booking: bookingBeforeVenueConfirmation,
      }]),
    );
    const store = createReviewStore(localStorage);

    expect(store.submit(
      submission(venue, band.id),
    ).revieweeId).toBe(band.id);
  });

  it("rejects unrelated reviewers and reviewees", () => {
    const store = createReviewStore(localStorage);
    const unrelatedBand: LocalAccount = {
      ...band,
      id: "unrelated-band",
    };

    expect(() => store.submit(
      submission(unrelatedBand, promoter.id),
    )).toThrow("Only confirmed event participants can review.");

    expect(() => store.submit(
      submission(band, "unrelated-profile"),
    )).toThrow("Reviews must be between event participants.");
  });

  it("prevents duplicate reviews for the same booking and participant", () => {
    const store = createReviewStore(localStorage);
    const reviewSubmission = submission(band, promoter.id);

    store.submit(reviewSubmission);

    expect(() => store.submit(reviewSubmission))
      .toThrow("You have already reviewed this participant.");
  });

  it("validates category ratings and written feedback", () => {
    const store = createReviewStore(localStorage);

    expect(() => store.submit(
      submission(
        band,
        promoter.id,
        { ...ratings, reliability: 6 },
      ),
    )).toThrow("Ratings must be whole numbers from 1 to 5.");

    expect(() => store.submit(
      submission(band, promoter.id, ratings, " "),
    )).toThrow("Add written feedback.");
  });

  it("calculates reputation from submitted ratings", () => {
    const store = createReviewStore(localStorage);

    store.submit(submission(
      band,
      promoter.id,
      {
        reliability: 5,
        communication: 5,
        professionalism: 5,
        paymentReliability: 5,
        organisation: 5,
        fairness: 5,
      },
      "Great organiser.",
    ));
    store.submit(submission(
      venue,
      promoter.id,
      {
        reliability: 3,
        communication: 3,
        professionalism: 3,
        paymentReliability: 3,
        organisation: 3,
        fairness: 3,
      },
      "Could communicate sooner.",
    ));

    expect(store.getReputationFor(promoter.id))
      .toEqual({ average: 4, reviewCount: 2 });
    expect(store.getReputationFor(band.id))
      .toEqual({ average: 0, reviewCount: 0 });
  });

  it("rejects malformed stored reviews", () => {
    localStorage.setItem("live-music-reviews", "{bad");
    const store = createReviewStore(localStorage);

    expect(() => store.getAll())
      .toThrow("Stored reviews are invalid.");

    localStorage.setItem(
      "live-music-reviews",
      JSON.stringify([{}]),
    );
    expect(() => store.getAll())
      .toThrow("Stored reviews are invalid.");
  });
});
