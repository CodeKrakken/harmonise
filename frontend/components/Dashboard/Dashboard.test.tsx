import { render, screen, within } from "@testing-library/react";
import { MemoryRouter } from "react-router-dom";
import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { createBasicProfile } from "../../../backend/components/profileStore/profileStore";
import { Dashboard } from "./Dashboard";
import type {
  ConfirmedBooking,
  GigApplication,
  LiveEvent,
  LocalAccount,
  Review,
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

const slot = {
  id: "slot-1",
  startTime: "19:30",
  durationMinutes: 45,
  financialTerms: {
    type: "fixed_fee" as const,
    amountPence: 5000,
  },
  status: "available" as const,
};

function makeEvent(
  id: string,
  title: string,
  startsAt: string,
  options: {
    promoterId?: string;
    status?: LiveEvent["status"];
    venueId?: string;
  } = {},
): LiveEvent {
  return {
    id,
    promoterId: options.promoterId ?? promoter.id,
    title,
    description: "Independent live music.",
    startsAt,
    location: "Camden, London",
    ...(options.venueId ? { venueId: options.venueId } : {}),
    ticketPricePence: 1200,
    capacity: 100,
    status: options.status ?? "open",
    slots: [slot],
  };
}

function makeBooking(
  event: LiveEvent,
  id: string,
): ConfirmedBooking {
  return {
    id: `booking-${id}`,
    applicationId: id,
    eventId: event.id,
    eventTitle: event.title,
    slotId: slot.id,
    promoterId: event.promoterId,
    bandId: band.id,
    bandName: band.username,
    ...(event.venueId ? { venueId: event.venueId } : {}),
    startsAt: event.startsAt,
    financialTerms: slot.financialTerms,
    status: "confirmed",
    confirmedAt: "2026-01-01T12:00:00.000Z",
  };
}

function makeApplication(
  event: LiveEvent,
  id: string,
  status: GigApplication["status"],
): GigApplication {
  const base = {
    id,
    eventId: event.id,
    bandId: band.id,
    bandName: band.username,
    message: "",
    createdAt: "2026-01-01T12:00:00.000Z",
  };

  switch (status) {
    case "cancelled":
      return { ...base, status, statusBeforeCancellation: "pending" };
    case "pending":
      return { ...base, status };
    case "invited":
      return {
        ...base,
        status,
        invitation: { id, eventId: event.id, slotId: slot.id, offeredTerms: slot.financialTerms },
        invitedAt: "2026-01-02T12:00:00.000Z",
      };
    case "declined":
      return {
        ...base,
        status,
        respondedAt: "2026-01-03T12:00:00.000Z",
      };
    case "accepted":
      return {
        ...base,
        status,
        invitation: { id, eventId: event.id, slotId: slot.id, offeredTerms: slot.financialTerms },
        invitedAt: "2026-01-02T12:00:00.000Z",
        respondedAt: "2026-01-03T12:00:00.000Z",
        booking: makeBooking(event, id),
      };
  }
}

function makeReview(
  id: string,
  revieweeId: string,
): Review {
  return {
    id,
    bookingId: `booking-${id}`,
    eventId: `event-${id}`,
    eventTitle: "A great night",
    reviewerId: promoter.id,
    reviewerName: promoter.username,
    revieweeId,
    ratings: {
      reliability: 5,
      communication: 5,
      professionalism: 5,
      paymentReliability: 5,
      organisation: 5,
      fairness: 5,
    },
    feedback: "A great collaborator.",
    createdAt: "2026-01-04T12:00:00.000Z",
  };
}

function renderDashboard(account?: LocalAccount) {
  return render(
    <MemoryRouter>
      <Dashboard currentAccount={account} />
    </MemoryRouter>,
  );
}

describe("Dashboard", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("shows a sign-in prompt without an account", () => {
    renderDashboard();

    expect(
      screen.getByRole("heading", {
        name: "Your backstage starts here",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Sign in" }),
    ).toHaveAttribute("href", "/login");
  });

  it("shows booking dates in London", () => {
    const late = makeEvent(
      "event-late",
      "Late Show",
      "2027-07-14T23:30:00.000Z",
    );
    localStorage.setItem("live-music-events", JSON.stringify([late]));
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([makeApplication(late, "app-late", "accepted")]),
    );
    renderDashboard(band);
    const upcoming = screen.getByRole("region", {
      name: "Upcoming bookings",
    });

    expect(within(upcoming).getByText("15/07/2027"))
      .toBeInTheDocument();
  });

  it("does not show cancelled or future-completed bookings as upcoming or past performances", () => {
    const cancelled = makeEvent("cancelled", "Cancelled show", "2100-01-01T19:00:00Z", { status: "cancelled" });
    const premature = makeEvent("premature", "Future completed show", "2100-01-02T19:00:00Z",
      { status: "completed" });
    localStorage.setItem("live-music-events", JSON.stringify([cancelled, premature]));
    localStorage.setItem("live-music-applications", JSON.stringify([
      makeApplication(cancelled, "cancelled", "accepted"),
      makeApplication(premature, "premature", "accepted"),
    ]));
    renderDashboard(band);
    expect(screen.getByRole("region", { name: "Upcoming bookings" })).not.toHaveTextContent("Cancelled show");
    expect(screen.getByRole("region", { name: "Upcoming bookings" })).not.toHaveTextContent("Future completed show");
    expect(screen.getByRole("region", { name: "Past performances" })).not.toHaveTextContent("Future completed show");
  });

  it("does not claim a venue is booked without an accepted venue request", () => {
    const show = makeEvent("show", "Unconfirmed venue", "2100-01-01T19:00:00Z", { venueId: venue.id });
    localStorage.setItem("live-music-events", JSON.stringify([show]));
    renderDashboard(promoter);
    const events = screen.getByRole("region", { name: "Your events" });
    expect(events).not.toHaveTextContent("Venue booked");
    expect(events).not.toHaveTextContent("Venue confirmed");
  });

  it("shows unpaid reservation totals for each promoter event", () => {
    const show = makeEvent("show", "Ticketed show", "2100-01-01T19:00:00Z");
    localStorage.setItem("live-music-events", JSON.stringify([show]));
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: show.id, eventTitle: show.title, attendeeName: "Guest",
      attendeeEmail: "guest@example.test", quantity: 2, unitPricePence: 1200,
      totalPence: 2400, createdAt: "2020-01-01T10:00:00Z",
    }]));
    renderDashboard(promoter);
    expect(screen.getByRole("region", { name: "Your events" }))
      .toHaveTextContent("2 tickets reserved · no payments collected");
  });

  it("uses the singular for one unpaid reservation", () => {
    const show = makeEvent("show", "Ticketed show", "2100-01-01T19:00:00Z");
    localStorage.setItem("live-music-events", JSON.stringify([show]));
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: show.id, eventTitle: show.title, attendeeName: "Guest",
      attendeeEmail: "guest@example.test", quantity: 1, unitPricePence: 1200,
      totalPence: 1200, createdAt: "2020-01-01T10:00:00Z",
    }]));
    renderDashboard(promoter);
    expect(screen.getByRole("region", { name: "Your events" }))
      .toHaveTextContent("1 ticket reserved · no payments collected");
  });

  it("shows venue event dates in London", () => {
    const late = makeEvent(
      "event-late",
      "Late Show",
      "2027-07-14T23:30:00.000Z",
      { venueId: venue.id },
    );
    localStorage.setItem("live-music-events", JSON.stringify([late]));
    localStorage.setItem("live-music-venue-bookings", JSON.stringify([{
      id: "request-late",
      eventId: late.id,
      eventTitle: late.title,
      venueId: venue.id,
      promoterId: promoter.id,
      promoterName: promoter.username,
      status: "accepted",
      requestedAt: "2026-01-01T12:00:00.000Z",
      respondedAt: "2026-01-02T12:00:00.000Z",
    }]));
    renderDashboard(venue);
    const upcoming = screen.getByRole("region", {
      name: "Upcoming venue events",
    });
    expect(within(upcoming).getByText("15/07/2027"))
      .toBeInTheDocument();
  });

  it("shows band applications, available gigs and performances", () => {
    const availableEvent = makeEvent(
      "event-open",
      "Friday Soul Club",
      "2027-01-10T19:00:00.000Z",
    );
    const upcomingEvent = makeEvent(
      "event-upcoming",
      "Midnight Sessions",
      "2027-02-10T19:00:00.000Z",
    );
    const pastEvent = makeEvent(
      "event-past",
      "Last Year's Set",
      "2026-01-10T19:00:00.000Z",
      { status: "completed" },
    );
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([
        availableEvent,
        upcomingEvent,
        pastEvent,
      ]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([
        makeApplication(availableEvent, "application-open", "pending"),
        makeApplication(upcomingEvent, "application-upcoming", "accepted"),
        makeApplication(pastEvent, "application-past", "accepted"),
      ]),
    );

    renderDashboard(band);

    const dashboard = screen.getByRole("region", {
      name: "Band dashboard",
    });
    expect(within(dashboard).getByRole("article", {
      name: "Available gigs: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Applications: 3",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Upcoming bookings: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Past performances: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getAllByText("Midnight Sessions"))
      .toHaveLength(2);
    expect(within(dashboard).getAllByText("Last Year's Set"))
      .toHaveLength(2);
    expect(
      within(dashboard).getByRole("link", {
        name: "Find a gig",
      }),
    ).toHaveAttribute("href", "/events");
  });

  it("shows band empty states and incomplete application history", () => {
    const oldEvent = makeEvent(
      "event-old",
      "Old Open Event",
      "2026-01-10T19:00:00.000Z",
    );
    const foreignAccepted = makeApplication(
      oldEvent,
      "application-foreign",
      "accepted",
    );
    const foreignBandId = "another-band";
    foreignAccepted.bandId = foreignBandId;
    if (foreignAccepted.booking) {
      foreignAccepted.booking.bandId = foreignBandId;
    }

    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([
        makeApplication(oldEvent, "application-invited", "invited"),
        makeApplication(oldEvent, "application-declined", "declined"),
        makeApplication(oldEvent, "application-pending", "pending"),
        foreignAccepted,
      ]),
    );
    localStorage.setItem(
      "live-music-reviews",
      JSON.stringify([makeReview("band-review", band.id)]),
    );

    renderDashboard(band);

    const dashboard = screen.getByRole("region", {
      name: "Band dashboard",
    });
    expect(within(dashboard).getByText(
      "No upcoming bookings yet. Your next show is out there.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText(
      "Your set history will show up here.",
    )).toBeInTheDocument();
    expect(within(dashboard).getAllByText(
      "Event no longer available",
    )).toHaveLength(3);
    expect(within(dashboard).getByText("Invitation received"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Application declined"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Waiting to hear"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("1 review"))
      .toBeInTheDocument();
  });

  it("shows the empty band dashboard states", () => {
    renderDashboard(band);

    const dashboard = screen.getByRole("region", {
      name: "Band dashboard",
    });
    expect(within(dashboard).getByText(
      "No upcoming bookings yet. Your next show is out there.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText(
      "No applications yet. Find a gig and make some noise.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText(
      "Your set history will show up here.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText("0 reviews"))
      .toBeInTheDocument();
  });

  it("shows promoter events, incoming applications and venue requests", () => {
    const ownEvent = makeEvent(
      "event-promoter",
      "North Star Live",
      "2027-03-10T19:00:00.000Z",
    );
    const anotherEvent = makeEvent(
      "event-other",
      "Other Promoter's Show",
      "2027-03-12T19:00:00.000Z",
      { promoterId: "another-promoter" },
    );
    const acceptedVenueEvent = makeEvent(
      "event-accepted-venue",
      "Venue Confirmed Night",
      "2027-03-14T19:00:00.000Z",
      { venueId: venue.id },
    );
    const bookedVenueEvent = makeEvent(
      "event-booked-venue",
      "Booked Venue Night",
      "2027-03-16T19:00:00.000Z",
      { venueId: venue.id },
    );
    const noVenueEvent = makeEvent(
      "event-no-venue",
      "Room To Find",
      "2027-03-18T19:00:00.000Z",
    );
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([
        ownEvent,
        anotherEvent,
        acceptedVenueEvent,
        bookedVenueEvent,
        noVenueEvent,
      ]),
    );
    localStorage.setItem(
      "live-music-applications",
      JSON.stringify([
        makeApplication(ownEvent, "application-own", "pending"),
        makeApplication(anotherEvent, "application-other", "pending"),
      ]),
    );
    localStorage.setItem(
      "live-music-venue-bookings",
      JSON.stringify([
        {
          id: "venue-request",
          eventId: ownEvent.id,
          eventTitle: ownEvent.title,
          venueId: venue.id,
          promoterId: promoter.id,
          promoterName: promoter.username,
          status: "pending",
          requestedAt: "2026-01-01T12:00:00.000Z",
        },
        {
          id: "venue-request-accepted",
          eventId: acceptedVenueEvent.id,
          eventTitle: acceptedVenueEvent.title,
          venueId: venue.id,
          promoterId: promoter.id,
          promoterName: promoter.username,
          status: "accepted",
          requestedAt: "2026-01-01T12:00:00.000Z",
          respondedAt: "2026-01-02T12:00:00.000Z",
        },
      ]),
    );
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([createBasicProfile(venue)]),
    );
    localStorage.setItem(
      "live-music-reviews",
      JSON.stringify([makeReview("promoter-review", promoter.id)]),
    );

    renderDashboard(promoter);

    const dashboard = screen.getByRole("region", {
      name: "Promoter dashboard",
    });
    expect(within(dashboard).getByRole("article", {
      name: "Your events: 4",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Band applications: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Venue requests: 2",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Registered venues: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByText("North Star Live"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Venue confirmed"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Venue listed; booking not confirmed"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("No venue request"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("1 review"))
      .toBeInTheDocument();
    expect(within(dashboard).queryByText("Other Promoter's Show"))
      .not.toBeInTheDocument();
    expect(
      within(dashboard).getByRole("link", {
        name: "Manage events",
      }),
    ).toHaveAttribute("href", "/events");
  });

  it("shows an empty promoter dashboard when there are no events", () => {
    renderDashboard(promoter);

    const dashboard = screen.getByRole("region", {
      name: "Promoter dashboard",
    });
    expect(within(dashboard).getByText(
      "No events on the calendar yet. Start planning a night.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText("0 reviews"))
      .toBeInTheDocument();
  });

  it("shows venue requests, upcoming bookings and event history", () => {
    const requestedEvent = makeEvent(
      "event-requested",
      "Awaiting a room",
      "2027-03-10T19:00:00.000Z",
    );
    const upcomingEvent = makeEvent(
      "event-venue-upcoming",
      "Booked at the Lantern",
      "2027-03-12T19:00:00.000Z",
      { venueId: venue.id },
    );
    const pastEvent = makeEvent(
      "event-venue-past",
      "Past at the Lantern",
      "2026-01-10T19:00:00.000Z",
      { status: "completed", venueId: venue.id },
    );
    localStorage.setItem(
      "live-music-events",
      JSON.stringify([
        requestedEvent,
        upcomingEvent,
        pastEvent,
      ]),
    );
    localStorage.setItem(
      "live-music-venue-bookings",
      JSON.stringify([
        {
          id: "request-pending",
          eventId: requestedEvent.id,
          eventTitle: requestedEvent.title,
          venueId: venue.id,
          promoterId: promoter.id,
          promoterName: promoter.username,
          status: "pending",
          requestedAt: "2026-01-01T12:00:00.000Z",
        },
        ...[upcomingEvent, pastEvent].map((event) => ({
          id: `request-${event.id}`,
          eventId: event.id,
          eventTitle: event.title,
          venueId: venue.id,
          promoterId: promoter.id,
          promoterName: promoter.username,
          status: "accepted",
          requestedAt: "2026-01-01T12:00:00.000Z",
          respondedAt: "2026-01-02T12:00:00.000Z",
        })),
        {
          id: "request-missing-event",
          eventId: "event-no-longer-available",
          eventTitle: "Removed Show",
          venueId: venue.id,
          promoterId: promoter.id,
          promoterName: promoter.username,
          status: "accepted",
          requestedAt: "2026-01-01T12:00:00.000Z",
          respondedAt: "2026-01-02T12:00:00.000Z",
        },
      ]),
    );

    renderDashboard(venue);

    const dashboard = screen.getByRole("region", {
      name: "Venue dashboard",
    });
    expect(within(dashboard).getByRole("article", {
      name: "Pending requests: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Upcoming events: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByRole("article", {
      name: "Event history: 1",
    })).toBeInTheDocument();
    expect(within(dashboard).getByText("Awaiting a room"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Booked at the Lantern"))
      .toBeInTheDocument();
    expect(within(dashboard).getByText("Past at the Lantern"))
      .toBeInTheDocument();
    expect(
      within(dashboard).getByRole("link", {
        name: "Manage venue requests",
      }),
    ).toHaveAttribute("href", "/events");
  });

  it("shows empty venue booking states", () => {
    renderDashboard(venue);

    const dashboard = screen.getByRole("region", {
      name: "Venue dashboard",
    });
    expect(within(dashboard).getByText(
      "No new booking requests. Your calendar is clear.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText(
      "No events booked at your venue yet.",
    )).toBeInTheDocument();
    expect(within(dashboard).getByText(
      "Your completed nights will live here.",
    )).toBeInTheDocument();
  });
});
