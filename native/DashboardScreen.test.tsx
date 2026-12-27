import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

import type { SharedReview } from "../backend/hasura/reviewStore";
import type { TicketInventory } from "../backend/hasura/ticketStore";
import type {
  CompletedEvent,
  ConfirmedBooking,
  GigApplication,
  LiveEvent,
  LocalAccount,
  Reputation,
  VenueAvailability,
  VenueBookingRequest,
} from "../shared.types";
import { DashboardScreen } from "./DashboardScreen";
import type { DashboardBackend } from "./DashboardScreen";
import type { DashboardDestination } from "./routes";

const navigation = vi.hoisted(() => ({ focused: true }));

vi.mock("@react-navigation/native", () => ({
  useIsFocused: () => navigation.focused,
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  RefreshControl: "RefreshControl",
  ScrollView: "ScrollView",
  Text: "Text",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));

const band: LocalAccount = {
  id: "band-1", username: "The Band", email: "band@example.test", accountType: "band",
};
const promoter: LocalAccount = {
  id: "promoter-1", username: "Southside Music", email: "promoter@example.test", accountType: "promoter",
};
const venue: LocalAccount = {
  id: "venue-1", username: "The Hall", email: "venue@example.test", accountType: "venue",
};
const event: LiveEvent = {
  id: "event-1",
  promoterId: promoter.id,
  title: "Shared soul night",
  description: "Live music",
  startsAt: "2099-07-14T18:00:00Z",
  location: "London",
  venueId: venue.id,
  ticketPricePence: 0,
  capacity: 100,
  status: "open",
  slots: [{
    id: "slot-1", title: "Opening act", genre: "Soul", startTime: "19:00",
    durationMinutes: 45, financialTerms: { type: "no_guarantee" }, status: "available",
  }],
};
const completedEvent: LiveEvent = {
  ...event,
  id: "event-2",
  title: "Completed show",
  startsAt: "2020-07-14T18:00:00Z",
  venueId: undefined,
  status: "completed",
};
const foreignEvent: LiveEvent = {
  ...event,
  id: "event-other",
  promoterId: "promoter-other",
  title: "Private other event",
  venueId: "venue-other",
};
const applications: GigApplication[] = [
  {
    id: "application-1", eventId: event.id, slotId: "slot-1", bandId: band.id,
    bandName: band.username, message: "Interested", status: "pending",
    createdAt: "2099-01-01T10:00:00Z",
  },
  {
    id: "invitation-1", eventId: event.id, slotId: "slot-1", bandId: band.id,
    bandName: band.username, message: "Please join us", status: "invited",
    createdAt: "2099-01-02T10:00:00Z", invitedAt: "2099-01-03T10:00:00Z",
  },
  {
    id: "foreign-application", eventId: foreignEvent.id, slotId: "slot-1",
    bandId: "band-other", bandName: "Other band", message: "", status: "pending",
    createdAt: "2099-01-01T10:00:00Z",
  },
];
const bookings: ConfirmedBooking[] = [
  {
    id: "booking-upcoming", applicationId: "application-1", eventId: event.id,
    eventTitle: event.title, slotId: "slot-1", slotTitle: "Opening act",
    promoterId: promoter.id, bandId: band.id, bandName: band.username,
    startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
    status: "confirmed", confirmedAt: "2099-01-04T10:00:00Z",
  },
  {
    id: "booking-past", applicationId: "application-past", eventId: completedEvent.id,
    eventTitle: completedEvent.title, slotId: "slot-1", slotTitle: "Opening act",
    promoterId: promoter.id, bandId: band.id, bandName: band.username,
    startsAt: completedEvent.startsAt, financialTerms: { type: "no_guarantee" },
    status: "confirmed", confirmedAt: "2020-01-04T10:00:00Z",
  },
  {
    id: "foreign-booking", applicationId: "foreign-app", eventId: event.id,
    eventTitle: "Private other booking", slotId: "slot-1", slotTitle: "Private slot",
    promoterId: "promoter-other", bandId: "band-other", bandName: "Other band",
    startsAt: event.startsAt, financialTerms: { type: "no_guarantee" },
    status: "confirmed", confirmedAt: "2099-01-04T10:00:00Z",
  },
];
const venueRequests: VenueBookingRequest[] = [
  {
    id: "request-accepted", eventId: event.id, eventTitle: event.title, venueId: venue.id,
    promoterId: promoter.id, promoterName: promoter.username, status: "accepted",
    requestedAt: "2099-01-01T10:00:00Z", respondedAt: "2099-01-02T10:00:00Z",
  },
  {
    id: "request-pending", eventId: "event-pending", eventTitle: "Pending event", venueId: venue.id,
    promoterId: promoter.id, promoterName: promoter.username, status: "pending",
    requestedAt: "2099-01-03T10:00:00Z",
  },
  {
    id: "foreign-request", eventId: foreignEvent.id, eventTitle: foreignEvent.title,
    venueId: "venue-other", promoterId: "promoter-other", promoterName: "Other promoter",
    status: "pending", requestedAt: "2099-01-03T10:00:00Z",
  },
];
const availability: VenueAvailability = {
  venueId: venue.id, calendarEnabled: true, availableDates: ["2099-07-14"],
};
const eventHistory: CompletedEvent[] = [{
  id: completedEvent.id, name: "Past venue performance", date: completedEvent.startsAt,
}];
const review: SharedReview = {
  id: "review-1", eventId: completedEvent.id, reviewerId: promoter.id, revieweeId: band.id,
  ratings: {
    reliability: 5, communication: 4, professionalism: 5,
    paymentReliability: 5, organisation: 4, fairness: 5,
  },
  feedback: "A great performance.", createdAt: "2020-07-16T10:00:00Z",
};
const inventory: TicketInventory[] = [{
  id: "ticket-type-1", eventId: event.id, name: "General admission", description: "",
  pricePence: 1200, quantity: 50, reservedQuantity: 3, remaining: 47,
}];

function createBackend(): DashboardBackend {
  return {
    marketplace: {
      getEvents: vi.fn<() => Promise<LiveEvent[]>>().mockResolvedValue([event, completedEvent, foreignEvent]),
      getApplications: vi.fn<() => Promise<GigApplication[]>>().mockResolvedValue(applications),
      getBookingHistory: vi.fn<() => Promise<ConfirmedBooking[]>>().mockResolvedValue(bookings),
      getVenueRequests: vi.fn<() => Promise<VenueBookingRequest[]>>().mockResolvedValue(venueRequests),
      getVenueAvailability: vi.fn<() => Promise<VenueAvailability>>().mockResolvedValue(availability),
    },
    dashboard: {
      getEventHistory: vi.fn<() => Promise<CompletedEvent[]>>().mockResolvedValue(eventHistory),
      getReviews: vi.fn<() => Promise<SharedReview[]>>().mockResolvedValue([review]),
      getReputation: vi.fn<() => Promise<Reputation>>().mockResolvedValue({ average: 4.7, reviewCount: 1 }),
      getTicketInventory: vi.fn<() => Promise<TicketInventory[]>>().mockResolvedValue(inventory),
    },
  };
}

let renderer: ReactTestRenderer | undefined;
let backend: DashboardBackend;
const onNavigate = vi.fn<(destination: DashboardDestination) => void>();

beforeAll(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
});

beforeEach(() => {
  vi.resetAllMocks();
  navigation.focused = true;
  backend = createBackend();
  backend.marketplace.getEvents.mockResolvedValue([event, completedEvent, foreignEvent]);
  backend.marketplace.getApplications.mockResolvedValue(applications);
  backend.marketplace.getBookingHistory.mockResolvedValue(bookings);
  backend.marketplace.getVenueRequests.mockResolvedValue(venueRequests);
  backend.marketplace.getVenueAvailability.mockResolvedValue(availability);
  backend.dashboard.getEventHistory.mockResolvedValue(eventHistory);
  backend.dashboard.getReviews.mockResolvedValue([review]);
  backend.dashboard.getReputation.mockResolvedValue({ average: 4.7, reviewCount: 1 });
  backend.dashboard.getTicketInventory.mockResolvedValue(inventory);
});

afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
});

async function renderDashboard(
  account: LocalAccount | undefined,
  selectedBackend = backend,
  refreshVersion = 0,
): Promise<void> {
  await act(async () => {
    renderer = create(
      <DashboardScreen
        account={account}
        backend={selectedBackend}
        refreshVersion={refreshVersion}
        onNavigate={onNavigate}
      />,
    );
  });
}

function content(): string {
  return renderer?.root.findAllByType("Text")
    .map((node) => node.children.filter((child): child is string => typeof child === "string").join(""))
    .join(" ") ?? "";
}

async function press(title: string): Promise<void> {
  await act(async () => { renderer?.root.findAllByProps({ title })[0]?.props.onPress(); });
}

describe("native role dashboards", () => {
  it("shows a band's available gigs, scoped applications, invitations and booking history", async () => {
    await renderDashboard(band);

    expect(content()).toContain("The Band's dashboard");
    expect(content()).toContain("Shared soul night");
    expect(content()).toContain("Application pending");
    expect(content()).toContain("Invitation received");
    expect(content()).toContain("Upcoming bookings");
    expect(content()).toContain("Past performances");
    expect(content()).toContain("Completed show");
    expect(content()).not.toContain("Private other booking");
    expect(content()).not.toContain("Other band");
    expect(backend.marketplace.getVenueRequests).not.toHaveBeenCalled();
    expect(backend.marketplace.getVenueAvailability).not.toHaveBeenCalled();
  });

  it("shows promoter-owned events, applications, bookings, venue requests and ticket totals", async () => {
    await renderDashboard(promoter);

    expect(content()).toContain("Your events");
    expect(content()).toContain("Opening act");
    expect(content()).toContain("The Band · Opening act · Application pending");
    expect(content()).toContain("Confirmed bookings");
    expect(content()).toContain("Venue requests");
    expect(content()).toContain("General admission · 3 reserved · 47 remaining of 50");
    expect(content()).toContain("4.7 from 1 review");
    expect(content()).toContain("A great performance.");
    expect(content()).not.toContain("Private other event");
    expect(content()).not.toContain("Private other booking");
    expect(backend.dashboard.getTicketInventory).toHaveBeenCalledTimes(2);
    expect(backend.dashboard.getTicketInventory).toHaveBeenCalledWith(event.id);
    expect(backend.dashboard.getTicketInventory).toHaveBeenCalledWith(completedEvent.id);
    expect(backend.dashboard.getEventHistory).not.toHaveBeenCalled();
  });

  it("shows venue availability, scoped requests, confirmed events and event history", async () => {
    await renderDashboard(venue);

    expect(content()).toContain("2099-07-14");
    expect(content()).toContain("Request accepted");
    expect(content()).toContain("Upcoming confirmed events");
    expect(content()).toContain("Shared soul night");
    expect(content()).toContain("Past venue performance");
    expect(content()).not.toContain("Private other event");
    expect(content()).not.toContain("Other promoter");
    expect(backend.marketplace.getVenueAvailability).toHaveBeenCalledWith(venue.id);
    expect(backend.dashboard.getEventHistory).toHaveBeenCalledWith(venue.id);
    expect(backend.marketplace.getApplications).not.toHaveBeenCalled();
    expect(backend.marketplace.getBookingHistory).not.toHaveBeenCalled();
    expect(backend.dashboard.getTicketInventory).not.toHaveBeenCalled();
  });

  it("waits for an account and focused screen, then refreshes on pull-to-refresh", async () => {
    navigation.focused = false;
    await renderDashboard(undefined);

    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading account" })).toBeDefined();
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();

    await act(async () => {
      renderer?.update(
        <DashboardScreen account={band} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(renderer?.root.findByType("ScrollView").props.refreshControl.props.enabled).toBe(false);
    expect(backend.marketplace.getEvents).not.toHaveBeenCalled();

    navigation.focused = true;
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={band} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(1);

    await act(async () => {
      renderer?.root.findByType("ScrollView").props.refreshControl.props.onRefresh();
    });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(2);
    expect(renderer?.root.findByType("ScrollView").props.refreshControl.props.refreshing).toBe(false);
  });

  it("shows loading and empty states without inventing account data", async () => {
    backend.marketplace.getEvents.mockReturnValue(new Promise(() => {}));
    await renderDashboard(band);
    expect(renderer?.root.findByProps({ accessibilityLabel: "Loading dashboard" })).toBeDefined();
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;

    backend = createBackend();
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    backend.dashboard.getReviews.mockResolvedValue([]);
    await renderDashboard(promoter);
    expect(content()).toContain("No shared events yet.");
    expect(content()).toContain("No confirmed bookings yet.");
    expect(content()).toContain("No venue requests yet.");
    expect(content()).toContain("No reviews yet.");
  });

  it("shows band's empty states when the account has no marketplace activity", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.dashboard.getReviews.mockResolvedValue([]);
    backend.dashboard.getReputation.mockResolvedValue({ average: 0, reviewCount: 0 });
    await renderDashboard(band);

    expect(content()).toContain("No available gigs right now.");
    expect(content()).toContain("No applications yet.");
    expect(content()).toContain("No invitations yet.");
    expect(content()).toContain("No upcoming bookings yet.");
    expect(content()).toContain("No completed performances yet.");
    expect(content()).toContain("Not yet reviewed");
    expect(content()).toContain("No reviews yet.");
  });

  it("uses plural review totals when reputation has multiple reviews", async () => {
    backend.dashboard.getReputation.mockResolvedValue({ average: 4.5, reviewCount: 2 });
    backend.dashboard.getReviews.mockResolvedValue([
      review,
      { ...review, id: "review-2", reviewerId: venue.id, feedback: "Another great performance." },
    ]);
    await renderDashboard(band);

    expect(content()).toContain("4.5 from 2 reviews");
    expect(content()).toContain("Another great performance.");
  });

  it("uses safe fallbacks when application events and slots are no longer available", async () => {
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.getApplications.mockResolvedValue([
      { ...applications[0], eventId: "missing-event", booking: undefined },
      {
        ...applications[0],
        id: "application-with-booking-title",
        eventId: "missing-booking-event",
        booking: { ...bookings[0], eventTitle: "Saved booking event title" },
      },
      {
        ...applications[1],
        eventId: "missing-invitation-event",
        slotId: "missing-invitation-slot",
      },
    ]);
    await renderDashboard(band);

    expect(content()).toContain("Event details unavailable");
    expect(content()).toContain("Saved booking event title");
    expect(content()).toContain("Performance slot unavailable");
  });

  it("shows each promoter application status and singular event totals", async () => {
    const promoterApplications: GigApplication[] = [
      { ...applications[0], id: "accepted", status: "accepted" },
      { ...applications[0], id: "invited", status: "invited" },
      { ...applications[0], id: "declined", status: "declined" },
      { ...applications[0], id: "cancelled", status: "cancelled" },
      { ...applications[0], id: "pending", status: "pending" },
      {
        ...applications[0],
        id: "accepted-with-missing-slot",
        eventId: completedEvent.id,
        slotId: "missing-slot",
        status: "accepted",
      },
    ];
    backend.marketplace.getEvents.mockResolvedValue([event, completedEvent]);
    backend.marketplace.getApplications.mockResolvedValue(promoterApplications);
    backend.marketplace.getBookingHistory.mockResolvedValue([]);
    backend.marketplace.getVenueRequests.mockResolvedValue([
      { ...venueRequests[0], status: "pending" },
      { ...venueRequests[0], id: "rejected-request", eventId: completedEvent.id, status: "rejected" },
    ]);
    backend.dashboard.getReviews.mockResolvedValue([]);
    backend.dashboard.getReputation.mockResolvedValue({ average: 0, reviewCount: 0 });
    backend.dashboard.getTicketInventory.mockResolvedValue([]);
    await renderDashboard(promoter);

    expect(content()).toContain("Booking confirmed");
    expect(content()).toContain("Invitation sent");
    expect(content()).toContain("Application declined");
    expect(content()).toContain("Application cancelled");
    expect(content()).toContain("Application pending");
    expect(content()).toContain("Performance slot unavailable");
    expect(content()).toContain("5 band applications");
    expect(content()).toContain("1 band application");
    expect(content()).toContain("Venue request pending");
    expect(content()).toContain("No active venue request");
    expect(content()).toContain("No ticket types yet.");
    expect(content()).toContain("No confirmed bookings yet.");
    expect(content()).toContain("Not yet reviewed");
  });

  it("shows disabled and empty venue availability plus empty requests and history", async () => {
    let calendarEnabled = false;
    backend.marketplace.getEvents.mockResolvedValue([]);
    backend.marketplace.getVenueRequests.mockResolvedValue([]);
    backend.marketplace.getVenueAvailability.mockImplementation(async () => ({
      venueId: venue.id,
      calendarEnabled,
      availableDates: [],
    }));
    backend.dashboard.getEventHistory.mockResolvedValue([]);
    backend.dashboard.getReviews.mockResolvedValue([]);
    backend.dashboard.getReputation.mockResolvedValue({ average: 0, reviewCount: 0 });
    await renderDashboard(venue);

    expect(content()).toContain("Open to requests on any date");
    expect(content()).toContain("No venue booking requests yet.");
    expect(content()).toContain("No upcoming events yet.");
    expect(content()).toContain("No completed events yet.");
    expect(content()).toContain("Not yet reviewed");

    calendarEnabled = true;
    await press("Refresh dashboard");
    expect(content()).toContain("Availability calendar enabled");
    expect(content()).toContain("No dates available.");
  });

  it("surfaces primary, ticket and reputation errors with refresh actions", async () => {
    backend.marketplace.getEvents.mockRejectedValueOnce(new Error("Dashboard unavailable."));
    await renderDashboard(band);
    expect(content()).toContain("Dashboard unavailable.");
    await press("Retry dashboard");
    expect(content()).toContain("Shared soul night");

    backend.dashboard.getTicketInventory.mockRejectedValue(new Error("Ticket totals unavailable."));
    backend.dashboard.getReviews.mockRejectedValue(new Error("Reputation unavailable."));
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(content()).toContain("Ticket totals unavailable.");
    expect(content()).toContain("Reputation unavailable.");
    expect(content()).toContain("Shared soul night");
    await press("Retry ticket totals");
    expect(backend.dashboard.getTicketInventory).toHaveBeenCalledTimes(4);
  });

  it("uses fallback messages for failures that are not Error instances", async () => {
    backend.marketplace.getEvents.mockImplementationOnce(() => Promise.reject("offline"));
    await renderDashboard(band);
    expect(content()).toContain("Could not load your dashboard.");

    backend.dashboard.getReviews.mockImplementationOnce(() => Promise.reject(null));
    backend.dashboard.getTicketInventory.mockImplementationOnce(() => Promise.reject(undefined));
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(content()).toContain("Could not load reputation.");
    expect(content()).toContain("Could not load ticket totals.");
  });

  it("reloads marketplace, ticketing and reputation summaries on dashboard refresh", async () => {
    let updated = false;
    backend.marketplace.getEvents.mockImplementation(async () => [
      { ...event, title: updated ? "Updated shared night" : event.title },
    ]);
    backend.dashboard.getReputation.mockImplementation(async () => ({
      average: updated ? 5 : 4.7,
      reviewCount: 1,
    }));
    backend.dashboard.getTicketInventory.mockImplementation(async () => [
      { ...inventory[0], reservedQuantity: updated ? 7 : 3, remaining: updated ? 43 : 47 },
    ]);
    await renderDashboard(promoter);
    expect(content()).toContain("Shared soul night");
    expect(content()).toContain("4.7 from 1 review");
    expect(content()).toContain("3 tickets reserved");

    updated = true;
    await press("Refresh dashboard");

    expect(content()).toContain("Updated shared night");
    expect(content()).toContain("5.0 from 1 review");
    expect(content()).toContain("7 tickets reserved");
    expect(backend.dashboard.getReputation).toHaveBeenCalledTimes(2);
    expect(backend.dashboard.getTicketInventory).toHaveBeenCalledTimes(2);
  });

  it("refreshes when existing workflows notify the dashboard of changes", async () => {
    await renderDashboard(promoter, backend, 0);
    backend.marketplace.getEvents.mockResolvedValue([{ ...event, title: "Event after workflow" }]);
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} refreshVersion={1} onNavigate={onNavigate} />,
      );
    });
    expect(backend.marketplace.getEvents).toHaveBeenCalledTimes(2);
    expect(content()).toContain("Event after workflow");
  });

  it("discards previous-account data immediately and ignores its late response", async () => {
    let resolveOld: ((value: LiveEvent[]) => void) | undefined;
    backend.marketplace.getEvents
      .mockReturnValueOnce(new Promise((resolve) => { resolveOld = resolve; }))
      .mockResolvedValueOnce([{ ...event, id: "new-promoter-event", title: "New promoter event" }]);
    await renderDashboard(band);
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(content()).toContain("New promoter event");
    expect(content()).not.toContain("The Band's dashboard");
    await act(async () => { resolveOld?.([{ ...foreignEvent, title: "Band-only old gig" }]); });
    expect(content()).toContain("New promoter event");
    expect(content()).not.toContain("Band-only old gig");
  });

  it("ignores a previous account's late request failure", async () => {
    let rejectOld: ((reason: unknown) => void) | undefined;
    backend.marketplace.getEvents
      .mockReturnValueOnce(new Promise((_resolve, reject) => { rejectOld = reject; }))
      .mockResolvedValueOnce([{ ...event, title: "Current promoter event" }]);
    await renderDashboard(band);
    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />,
      );
    });
    expect(content()).toContain("Current promoter event");

    await act(async () => { rejectOld?.(new Error("Old account request failed.")); });
    expect(content()).toContain("Current promoter event");
    expect(content()).not.toContain("Old account request failed.");
  });

  it("navigates dashboard sections into existing native workflows", async () => {
    await renderDashboard(band);
    await press("Browse gigs");
    await press("Applications and invitations");
    await press("View invitations");
    await press("View bookings");
    await press("View booking history");
    await press("View profile");
    expect(onNavigate.mock.calls.map(([destination]) => destination)).toEqual([
      "Events", "Applications", "Applications", "Bookings", "BookingHistory", "Profiles",
    ]);

    await act(async () => {
      renderer?.update(
        <DashboardScreen account={promoter} backend={backend} onNavigate={onNavigate} />,
      );
    });
    await press("Manage events");
    await press("Applications and invitations");
    await press("View bookings");
    await press("View booking history");
    await press("Manage venue bookings");
    expect(onNavigate).toHaveBeenLastCalledWith("VenueBookings");
    expect(onNavigate).toHaveBeenCalledWith("ManageEvents");
    expect(onNavigate).toHaveBeenCalledWith("Bookings");
    expect(onNavigate).toHaveBeenCalledWith("BookingHistory");

    await act(async () => {
      renderer?.update(
        <DashboardScreen account={venue} backend={backend} onNavigate={onNavigate} />,
      );
    });
    await press("Manage availability and requests");
    await press("View booking history");
    expect(onNavigate).toHaveBeenLastCalledWith("BookingHistory");
    expect(onNavigate).toHaveBeenCalledWith("VenueBookings");
  });
});
