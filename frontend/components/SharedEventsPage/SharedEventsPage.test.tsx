import {
  act,
  render,
  screen,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { sampleProfiles } from "../../../shared.data";
import type { LocalAccount } from "../../../shared.types";
import { reservationRecoveryKey } from "../SharedTickets/SharedTickets";
import { SharedEventsPage } from "./SharedEventsPage";

const promoter: LocalAccount = {
  id: "promoter",
  username: "Promoter",
  email: "promoter@example.test",
  accountType: "promoter",
};
const band: LocalAccount = {
  id: "band",
  username: "Band",
  email: "band@example.test",
  accountType: "band",
};

const eventRow = {
  id: "11111111-1111-4111-8111-111111111111",
  promoter_id: "promoter",
  title: "Shared soul night",
  description: "Independent music",
  starts_at: "2027-07-14T23:30:00Z",
  location: "Camden",
  ticket_price_pence: 1200,
  capacity: 100,
  status: "open",
  cancelled_at: null,
  status_before_cancellation: null,
  performance_slots: [{
    id: "22222222-2222-4222-8222-222222222222",
    title: "Opening act",
    genre: "Soul",
    start_time: "19:30:00",
    duration_minutes: 45,
    financial_terms: { type: "fixed_fee", amountPence: 5000 },
    status: "available",
  }],
  accepted_event_venues: [],
};

function clientFor(
  request: (
    query: string,
    variables?: Record<string, unknown>,
  ) => Promise<unknown>,
): HasuraClient {
  return {
    reservationRecoveryScope: async () => "test-backend",
    request: async <Data,>(
      query: string,
      variables?: Record<string, unknown>,
    ) => await request(query, variables) as Data,
  };
}

async function fillEventForm(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByLabelText("Event title"), "New shared gig");
  await user.type(screen.getByLabelText("Description"), "Live music");
  await user.type(screen.getByLabelText("Date and time"), "2027-07-14T19:00");
  await user.type(screen.getByLabelText("Location"), "Camden");
  await user.type(screen.getByLabelText("Ticket price (£)"), "12");
  await user.type(screen.getByLabelText("Capacity"), "100");
  await user.type(screen.getByLabelText("Slot start time"), "19:30");
  await user.type(screen.getByLabelText("Slot duration (minutes)"), "45");
  await user.type(screen.getByLabelText("Fixed fee (£)"), "50");
}

describe("SharedEventsPage", () => {
  beforeEach(() => {
    localStorage.clear();
    sessionStorage.clear();
  });

  it("opens shared reviews independently of experimental event writes", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) return { events: [eventRow] };
      if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [] };
      if (query.includes("SubmittedReviews")) return { reviews: [] };
      throw new Error("Unexpected request.");
    });
    const client = clientFor(request);
    const page = render(<SharedEventsPage client={client} currentAccount={promoter}
      writesEnabled reviewsEnabled={false} />);
    await screen.findByText("Shared soul night");
    expect(screen.queryByRole("button", { name: "Manage reviews" })).not.toBeInTheDocument();
    page.rerender(<SharedEventsPage client={client} currentAccount={promoter}
      reviewsEnabled writesEnabled={false} />);
    expect(screen.getByRole("button", { name: "Manage reviews" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Manage reviews" }));
    expect(await screen.findByText("No eligible reviews to submit.")).toBeInTheDocument();
    expect(request.mock.calls.some(([query]) => query.includes("SubmittedReviews"))).toBe(true);
  });

  it("only opens tickets with both flags and includes events without available slots", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) return { events: [{ ...eventRow, starts_at: "2100-01-01T10:00:00Z",
        performance_slots: [] }] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      if (query.includes("TicketReservations")) return { ticket_reservations: [] };
      throw new Error("Unexpected request.");
    });
    const client = clientFor(request);
    const page = render(<SharedEventsPage client={client} writesEnabled ticketsEnabled={false} />);
    await screen.findByText("Shared soul night");
    expect(screen.queryByRole("button", { name: "View tickets" })).not.toBeInTheDocument();
    page.rerender(<SharedEventsPage client={client} ticketsEnabled writesEnabled={false} />);
    expect(screen.queryByRole("button", { name: "View tickets" })).not.toBeInTheDocument();
    page.rerender(<SharedEventsPage client={client} ticketsEnabled writesEnabled />);
    await user.click(screen.getByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("region", { name: "Tickets for Shared soul night" })).toBeInTheDocument();
    expect(screen.getByText("No ticket types yet.")).toBeInTheDocument();
  });

  it("lets a granted band open ticket management for a completed event", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) return { events: [{ ...eventRow,
        starts_at: "2000-01-01T10:00:00Z", status: "completed" }] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      if (query.includes("TicketingGrants")) return { ticketing_grants: [
        { event_id: eventRow.id, profile_id: band.id, active: true },
      ] };
      if (query.includes("TicketReservations")) return { ticket_reservations: [] };
      if (query.includes("BookingApplications")) return { gig_applications: [] };
      throw new Error("Unexpected request.");
    });
    render(<SharedEventsPage client={clientFor(request)} currentAccount={band} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("heading", { name: "Reservations" })).toBeInTheDocument();
  });

  it("lets a guest recover a reservation for a completed event without listing unrelated past events", async () => {
    const user = userEvent.setup();
    const reference = "11111111-2222-4333-8444-555555555555";
    sessionStorage.setItem(reservationRecoveryKey(eventRow.id, undefined, "test-backend"), reference);
    const client = clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [
        { ...eventRow, starts_at: "2000-01-01T10:00:00Z", status: "completed" },
        { ...eventRow, id: "other", title: "Other past event", starts_at: "2000-01-01T10:00:00Z", status: "completed" },
      ] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      throw new Error("Unexpected request.");
    });
    render(<SharedEventsPage client={client} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("form", { name: "Recover reservation" })).toHaveTextContent(reference);
    expect(screen.queryByRole("region", { name: "Tickets for Other past event" })).not.toBeInTheDocument();
  });

  it.each([new Error("Storage unavailable."), "offline"])("reports and retries a failed guest recovery check (%s)", async (failure) => {
    const user = userEvent.setup();
    const reference = "11111111-2222-4333-8444-555555555555";
    sessionStorage.setItem(reservationRecoveryKey(eventRow.id, undefined, "test-backend"), reference);
    const client = clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [
        { ...eventRow, starts_at: "2000-01-01T10:00:00Z", status: "completed" },
      ] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      throw new Error("Unexpected request.");
    });
    const storage = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => { throw failure; });
    try {
      render(<SharedEventsPage client={client} writesEnabled ticketsEnabled />);
      await user.click(await screen.findByRole("button", { name: "View tickets" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not check reservation recovery references");
      storage.mockRestore();
      await user.click(screen.getByRole("button", { name: "Retry recovery check" }));
      expect(await screen.findByRole("form", { name: "Recover reservation" })).toHaveTextContent(reference);
    } finally {
      storage.mockRestore();
    }
  });

  it("does not list a completed event recovered from a different backend", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(reservationRecoveryKey(eventRow.id, undefined, "other-backend"),
      "11111111-2222-4333-8444-555555555555");
    sessionStorage.setItem(reservationRecoveryKey("mine", undefined, "test-backend"),
      "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    const client = clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [
        { ...eventRow, starts_at: "2000-01-01T10:00:00Z", status: "completed" },
        { ...eventRow, id: "mine", title: "My past event", starts_at: "2000-01-01T10:00:00Z", status: "completed" },
      ] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      throw new Error("Unexpected request.");
    });
    render(<SharedEventsPage client={client} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("region", { name: "Tickets for My past event" })).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Tickets for Shared soul night" })).not.toBeInTheDocument();
  });

  it("shows a completed event with an older unscoped reference for manual resolution", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(reservationRecoveryKey(eventRow.id), "11111111-2222-4333-8444-555555555555");
    const client = clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [
        { ...eventRow, starts_at: "2000-01-01T10:00:00Z", status: "completed" },
      ] };
      if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
      throw new Error("Unexpected request.");
    });
    render(<SharedEventsPage client={client} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("backend cannot be determined");
    expect(screen.queryByRole("form", { name: "Recover reservation" })).not.toBeInTheDocument();
  });

  it("reports when a guest recovery scan cannot identify its backend", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [{ ...eventRow, status: "completed" }] };
      throw new Error("Unexpected request.");
    });
    delete client.reservationRecoveryScope;
    render(<SharedEventsPage client={client} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not identify the ticketing backend.");
  });

  it("ignores a failed guest recovery scan from a previous client", async () => {
    const user = userEvent.setup();
    let rejectScope: (error: Error) => void = () => {};
    const request = async (query: string) => {
      if (query.includes("BookingEvents")) return { events: [{ ...eventRow, status: "completed" }] };
      throw new Error("Unexpected request.");
    };
    const first = Object.assign(clientFor(request), {
      reservationRecoveryScope: () => new Promise<string>((_, reject) => { rejectScope = reject; }),
    });
    const second = clientFor(request);
    const page = render(<SharedEventsPage client={first} writesEnabled ticketsEnabled />);
    await user.click(await screen.findByRole("button", { name: "View tickets" }));
    page.rerender(<SharedEventsPage client={second} writesEnabled ticketsEnabled />);
    await act(async () => rejectScope(new Error("Previous backend failed.")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("loads shared gigs and filters them using London dates", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({ events: [eventRow] }));
    render(<SharedEventsPage client={clientFor(request)} />);

    expect(screen.getByRole("status"))
      .toHaveTextContent("Loading shared gigs");
    expect(await screen.findByText("Shared soul night"))
      .toBeInTheDocument();
    expect(request.mock.calls).toHaveLength(1);
    expect(screen.getByText(/15\/07\/2027, 0?0:30:00 BST/))
      .toBeInTheDocument();
    expect(screen.queryByText(/Fixed fee £50.00/)).not.toBeInTheDocument();
    expect(screen.getByText(/read-only event preview/i))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /apply|reserve|publish/i }))
      .not.toBeInTheDocument();

    expect(screen.queryByLabelText("Filter by genre")).not.toBeInTheDocument();
    await user.type(screen.getByLabelText("Filter by location"), "camden");
    await user.type(screen.getByLabelText("Filter by date"), "2027-07-15");
    expect(screen.getByText("Shared soul night")).toBeInTheDocument();
  });

  it("lets a promoter edit an event and its performance slots", async () => {
    const user = userEvent.setup();
    let updated = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return {
          events: [{
            ...eventRow,
            title: updated ? "Updated soul night" : eventRow.title,
            performance_slots: [{
              ...eventRow.performance_slots[0],
              title: updated ? "Headline act" : "Opening act",
            }],
          }],
        };
      }
      if (query.includes("mutation edit_event")) {
        updated = true;
        return { edit_event: [{ id: eventRow.id }] };
      }
      throw new Error("Unexpected request.");
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        currentAccount={promoter}
        eventWritesEnabled
      />,
    );

    await screen.findByRole("article");
    await user.click(screen.getByRole("button", {
      name: "Edit Shared soul night",
    }));
    expect(screen.getByLabelText("Event title")).toHaveValue("Shared soul night");
    expect(screen.queryByLabelText("Slot title")).not.toBeInTheDocument();
    await user.clear(screen.getByLabelText("Event title"));
    await user.type(screen.getByLabelText("Event title"), "Updated soul night");
    await user.click(screen.getByRole("button", { name: "Save event" }));

    expect(await screen.findByText("Event updated.")).toBeInTheDocument();
    expect(await screen.findByText("Updated soul night")).toBeInTheDocument();
    expect(screen.queryByText(/Headline act.*Soul/)).not.toBeInTheDocument();
    expect(request.mock.calls.some(([query]) =>
      query.includes("mutation edit_event"))).toBe(true);
  });

  it("allows a promoter to cancel event creation and editing", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) =>
      query.includes("BookingEvents")
        ? { events: [eventRow] }
        : { gig_applications: [] });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        currentAccount={promoter}
        eventWritesEnabled
      />,
    );

    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Create event" }));
    expect(screen.getByLabelText("Event title")).toBeInTheDocument();
    await user.click(screen.getByRole("button", {
      name: "Cancel event creation",
    }));
    expect(screen.queryByLabelText("Event title")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create event" }))
      .toBeInTheDocument();

    await user.click(screen.getByRole("button", {
      name: "Edit Shared soul night",
    }));
    expect(screen.getByLabelText("Event title"))
      .toHaveValue("Shared soul night");
    await user.click(screen.getByRole("button", {
      name: "Cancel event edit",
    }));
    expect(screen.queryByLabelText("Event title")).not.toBeInTheDocument();
    expect(screen.getByRole("button", {
      name: "Edit Shared soul night",
    })).toBeInTheDocument();
    expect(request.mock.calls.some(([query]) =>
      query.includes("mutation edit_event") ||
      query.includes("mutation publish_event"),
    )).toBe(false);
  });

  it("shows a backend error without using local events, and retries", async () => {
    const user = userEvent.setup();
    localStorage.setItem("live-music-events", JSON.stringify([{
      title: "Local-only event",
    }]));
    const request = vi.fn()
      .mockRejectedValueOnce(new Error("Backend unavailable."))
      .mockResolvedValueOnce({ events: [] });
    render(<SharedEventsPage client={clientFor(request)} />);

    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Backend unavailable.");
    expect(screen.queryByText("Local-only event")).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry" }));
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
  });

  it("shows a booked venue or states that its profile is unavailable", async () => {
    const request = vi.fn(async () => ({
      events: [{
        ...eventRow,
        accepted_event_venues: [{ venue_id: "venue-lantern-room" }],
      }],
    }));
    const client = clientFor(request);
    const page = render(
      <SharedEventsPage client={client} profiles={sampleProfiles} />,
    );
    expect(await screen.findByText("The Lantern Room"))
      .toBeInTheDocument();
    page.rerender(<SharedEventsPage client={client} profiles={[]} />);
    expect(screen.getByText("Venue profile unavailable"))
      .toBeInTheDocument();
  });

  it("reports non-Error failures", async () => {
    const request = vi.fn().mockRejectedValue("failure");
    render(<SharedEventsPage client={clientFor(request)} />);
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not load shared gigs.");
  });

  it("does not display stale results after the client changes", async () => {
    let resolveFirst: (value: unknown) => void = () => {};
    const first = clientFor(() => new Promise((resolve) => {
      resolveFirst = resolve;
    }));
    const second = clientFor(async () => ({ events: [] }));
    const page = render(<SharedEventsPage client={first} />);
    page.rerender(<SharedEventsPage client={second} />);
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
    await act(async () => {
      resolveFirst({ events: [eventRow] });
    });
    expect(screen.queryByText("Shared soul night")).not.toBeInTheDocument();
  });

  it("does not display a stale error after the client changes", async () => {
    let rejectFirst: (reason: Error) => void = () => {};
    const first = clientFor(() => new Promise((_resolve, reject) => {
      rejectFirst = reject;
    }));
    const second = clientFor(async () => ({ events: [] }));
    const page = render(<SharedEventsPage client={first} />);
    page.rerender(<SharedEventsPage client={second} />);
    expect(await screen.findByText("No events published yet."))
      .toBeInTheDocument();
    await act(async () => {
      rejectFirst(new Error("Old request failed."));
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("only offers event publishing to a promoter when event writes are enabled", async () => {
    const client = clientFor(async () => ({ events: [] }));
    const page = render(
      <SharedEventsPage client={client} currentAccount={promoter} />,
    );
    await screen.findByText("No events published yet.");
    expect(screen.queryByRole("button", { name: "Create event" }))
      .not.toBeInTheDocument();
    page.rerender(
      <SharedEventsPage client={client} writesEnabled currentAccount={{
        ...promoter,
        accountType: "band",
      }} />,
    );
    expect(screen.queryByRole("button", { name: "Create event" }))
      .not.toBeInTheDocument();
    page.rerender(
      <SharedEventsPage client={client} writesEnabled currentAccount={promoter} />,
    );
    expect(screen.getByRole("button", { name: "Create event" }))
      .toBeInTheDocument();
    expect(screen.getByText(/applications, invitations and confirmed bookings are stored in Hasura/i))
      .toBeInTheDocument();
  });

  it("enables applications independently of the venue booking preview", async () => {
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) return { events: [eventRow] };
      return { gig_applications: [] };
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        applicationsEnabled
        currentAccount={band}
      />,
    );

    expect(await screen.findByRole("button", {
      name: "Apply for Shared soul night",
    })).toBeInTheDocument();
    expect(request.mock.calls.some(([query]) =>
      query.includes("BookingApplications"),
    )).toBe(true);
    expect(screen.queryByRole("button", {
      name: "Manage venue bookings",
    })).not.toBeInTheDocument();
  });

  it("only opens shared venue bookings for eligible accounts with writes enabled", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query) => query.includes("BookingEvents")
      ? { events: [eventRow] }
      : query.includes("VenueAvailabilities")
        ? { venue_availability: [] }
      : query.includes("VenueAvailability")
        ? { venue_availability_by_pk: null }
        : { venue_booking_requests: [] });
    const page = render(
      <SharedEventsPage client={client} currentAccount={promoter} />,
    );
    await screen.findByText("Shared soul night");
    expect(screen.queryByRole("button", { name: "Manage venue bookings" }))
      .not.toBeInTheDocument();
    page.rerender(
      <SharedEventsPage client={client} currentAccount={promoter} writesEnabled />,
    );
    await user.click(screen.getByRole("button", { name: "Manage venue bookings" }));
    expect(await screen.findByRole("region", { name: "Book a venue" }))
      .toBeInTheDocument();
    page.rerender(
      <SharedEventsPage client={client} currentAccount={band} writesEnabled />,
    );
    expect(screen.queryByRole("region", { name: "Shared venue bookings" }))
      .not.toBeInTheDocument();
    page.rerender(
      <SharedEventsPage client={client} writesEnabled currentAccount={{
        id: "venue", username: "Venue", email: "venue@example.test",
        accountType: "venue",
      }} />,
    );
    expect(await screen.findByRole("button", { name: "Manage venue bookings" }))
      .toBeInTheDocument();
  });

  it("refreshes shared events after a venue request", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string, variables?: Record<string, unknown>) => {
      if (query.includes("BookingEvents")) return { events: [eventRow] };
      if (query.includes("VenueAvailabilities")) return { venue_availability: [] };
      if (query.includes("VenueRequests")) return { venue_booking_requests: [] };
      const args = variables?.args as Record<string, string>;
      return { request_venue: [{ id: args.request_id }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} currentAccount={promoter}
        writesEnabled profiles={sampleProfiles} />,
    );
    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Manage venue bookings" }));
    await user.selectOptions(await screen.findByLabelText("Venue for Shared soul night"), "venue-lantern-room");
    await user.click(screen.getByRole("button", { name: "Request venue for Shared soul night" }));
    expect(await screen.findByText("Venue request sent for Shared soul night.")).toBeInTheDocument();
    expect(request.mock.calls.filter(([query]) => query.includes("BookingEvents"))).toHaveLength(2);
  });

  it("can open venue management while shared events are loading", async () => {
    const user = userEvent.setup();
    let resolve: (value: unknown) => void = () => {};
    const client = clientFor((query) => query.includes("BookingEvents")
      ? new Promise((finish) => { resolve = finish; })
      : query.includes("VenueAvailabilities")
        ? Promise.resolve({ venue_availability: [] })
      : Promise.resolve({ venue_booking_requests: [] }));
    render(
      <SharedEventsPage client={client} currentAccount={promoter}
        writesEnabled profiles={sampleProfiles} />,
    );
    await user.click(screen.getByRole("button", { name: "Manage venue bookings" }));
    expect(await screen.findByRole("region", { name: "Book a venue" })).toBeInTheDocument();
    await act(async () => resolve({ events: [eventRow] }));
    expect(await screen.findByLabelText("Venue for Shared soul night")).toBeInTheDocument();
  });

  it("publishes via Hasura and reloads shared events", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (
      query: string,
      variables?: Record<string, unknown>,
    ) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      const args = variables?.args as Record<string, unknown>;
      return { publish_event: [{ id: args.requested_event_id }] };
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={promoter}
      />,
    );
    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Create event" }));
    await fillEventForm(user);
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(await screen.findByText("Event published.")).toBeInTheDocument();
    expect(request.mock.calls.filter(([query]) =>
      query.includes("BookingEvents"))).toHaveLength(2);
    const mutation = request.mock.calls.find(([query]) =>
      query.includes("mutation publish_event"));
    expect(mutation?.[1]).toMatchObject({
      args: {
        event_title: "New shared gig",
        event_starts_at: "2027-07-14T18:00:00.000Z",
        event_ticket_price_pence: 1200,
      },
    });
    expect(localStorage.getItem("live-music-events")).toBeNull();
  });

  it("keeps the form and explains that a failed write may have succeeded", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [] };
      }
      throw new Error("Connection lost.");
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={promoter}
      />,
    );
    await screen.findByText("No events published yet.");
    await user.click(screen.getByRole("button", { name: "Create event" }));
    await fillEventForm(user);
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(await screen.findByRole("alert"))
      .toHaveTextContent(/Connection lost.*may have succeeded/i);
    expect(screen.getByLabelText("Event title")).toHaveValue("New shared gig");
    expect(request.mock.calls.filter(([query]) =>
      query.includes("BookingEvents"))).toHaveLength(2);
  });

  it("rejects invalid event details before making a write", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async () => ({ events: [] }));
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={promoter}
      />,
    );
    await screen.findByText("No events published yet.");
    await user.click(screen.getByRole("button", { name: "Create event" }));
    await fillEventForm(user);
    await user.clear(screen.getByLabelText("Event title"));
    await user.type(screen.getByLabelText("Event title"), "   ");
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/title/i);
    expect(request).toHaveBeenCalledTimes(1);
  });

  it("disables the form while publishing and reports non-Error failures", async () => {
    const user = userEvent.setup();
    let rejectWrite: (reason: unknown) => void = () => {};
    const request = vi.fn((query: string) => query.includes("BookingEvents")
      ? Promise.resolve({ events: [] })
      : new Promise((_resolve, reject) => {
        rejectWrite = reject;
      }));
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={promoter}
      />,
    );
    await screen.findByText("No events published yet.");
    await user.click(screen.getByRole("button", { name: "Create event" }));
    await fillEventForm(user);
    await user.click(screen.getByRole("button", { name: "Publish event" }));
    expect(screen.getByRole("button", { name: "Publish event" })).toBeDisabled();
    await act(async () => rejectWrite("connection lost"));
    expect(await screen.findByRole("alert"))
      .toHaveTextContent(/Event could not be published.*may have succeeded/i);
    expect(screen.getByRole("button", { name: "Publish event" })).toBeEnabled();
  });

  it("lets a band apply through Hasura and reloads their applications", async () => {
    const user = userEvent.setup();
    let applicationId = "";
    const request = vi.fn(async (
      query: string,
      variables?: Record<string, unknown>,
    ) => {
      if (query.includes("BookingEvents")) {
        return { events: [{ ...eventRow, performance_slots: [] }] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: applicationId ? [{
          id: applicationId,
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: "pending",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: null,
          responded_at: null,
          invitation: null,
          confirmed_bookings: [],
        }] : [] };
      }
      const args = variables?.args as Record<string, string>;
      applicationId = args.application_id;
      return { apply_to_event: [{ id: applicationId }] };
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={band}
      />,
    );
    const button = await screen.findByRole("button", {
      name: "Apply for Shared soul night",
    });
    await user.click(button);
    expect(await screen.findByText("Application sent for Shared soul night."))
      .toBeInTheDocument();
    expect(await screen.findByText(/Application pending/))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply for Shared soul night" }))
      .not.toBeInTheDocument();
    expect(request.mock.calls.find(([query]) =>
      query.includes("mutation apply_to_event"))?.[1]).toMatchObject({
      args: {
        requested_event_id: eventRow.id,
        application_message: "",
      },
    });
  });

  it("blocks applications when their shared state fails to load and allows retry", async () => {
    const user = userEvent.setup();
    let attempts = 0;
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      attempts += 1;
      if (attempts === 1) {
        throw new Error("Applications unavailable.");
      }
      return { gig_applications: [] };
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={band}
      />,
    );
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Applications unavailable.");
    expect(screen.queryByRole("button", { name: "Apply for Shared soul night" }))
      .not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry applications" }));
    expect(await screen.findByRole("button", { name: "Apply for Shared soul night" }))
      .toBeInTheDocument();
  });

  it("reports an uncertain application write without creating local data", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [] };
      }
      throw new Error("Connection lost.");
    });
    render(
      <SharedEventsPage
        client={clientFor(request)}
        writesEnabled
        currentAccount={band}
      />,
    );
    await user.click(await screen.findByRole("button", {
      name: "Apply for Shared soul night",
    }));
    expect(await screen.findByRole("alert"))
      .toHaveTextContent(/Connection lost.*may have succeeded/i);
    expect(localStorage.length).toBe(0);
  });

  it("does not offer applications for filled slots", async () => {
    const request = vi.fn(async (query: string) => query.includes("BookingEvents")
      ? { events: [{
        ...eventRow,
        performance_slots: [
          eventRow.performance_slots[0],
          {
            ...eventRow.performance_slots[0],
            id: "33333333-3333-4333-8333-333333333333",
            title: "Headline act",
            status: "filled",
          },
        ],
      }] }
      : { gig_applications: [] });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    expect(await screen.findByRole("button", { name: "Apply for Shared soul night" }))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Apply for Headline act" }))
      .not.toBeInTheDocument();
  });

  it("reports non-Error failures when loading and sending applications", async () => {
    const user = userEvent.setup();
    let applicationReads = 0;
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        applicationReads += 1;
        if (applicationReads === 1) {
          throw "unavailable";
        }
        return { gig_applications: [] };
      }
      throw "unavailable";
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Could not load applications.");
    await user.click(screen.getByRole("button", { name: "Retry applications" }));
    await user.click(await screen.findByRole("button", { name: "Apply for Shared soul night" }));
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Application could not be sent.");
  });

  it.each(["resolve", "reject"] as const)(
    "ignores stale application reads that %s after the account changes",
    async (outcome) => {
      let finish: (value: unknown) => void = () => {};
      let fail: (reason: unknown) => void = () => {};
      const request = vi.fn((query: string) => query.includes("BookingEvents")
        ? Promise.resolve({ events: [eventRow] })
        : new Promise((resolve, reject) => {
          finish = resolve;
          fail = reject;
        }));
      const client = clientFor(request);
      const page = render(
        <SharedEventsPage client={client} writesEnabled currentAccount={band} />,
      );
      await screen.findByText("Shared soul night");
      page.rerender(
        <SharedEventsPage client={client} writesEnabled currentAccount={promoter} />,
      );
      await act(async () => {
        if (outcome === "resolve") {
          finish({ gig_applications: [] });
        } else {
          fail(new Error("Stale failure."));
        }
      });
      expect(screen.queryByText("Stale failure.")).not.toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Apply for Shared soul night" }))
        .not.toBeInTheDocument();
    },
  );

  it("lets a promoter invite an applicant with individually negotiated net terms", async () => {
    const user = userEvent.setup();
    let invited = false;
    const request = vi.fn(async (query: string, _variables?: Record<string, unknown>) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [{
          id: "33333333-3333-4333-8333-333333333333",
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "We would love to play.",
          status: invited ? "invited" : "pending",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: invited ? "2027-01-02T10:00:00Z" : null,
          responded_at: null,
          invitation: invited ? { id: "33333333-3333-4333-8333-333333333333", event_id: eventRow.id,
            slot_id: eventRow.performance_slots[0].id,
            offered_terms: { type: "percentage_ticket_revenue", percentage: 30, basis: "net" } } : null,
          confirmed_bookings: [],
        }] };
      }
      invited = true;
      return { invite_to_slot: [{
        id: "33333333-3333-4333-8333-333333333333",
      }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Review applications" }));
    expect(await screen.findByText("We would love to play.")).toBeInTheDocument();
    await user.selectOptions(screen.getByLabelText("Slot"), eventRow.performance_slots[0].id);
    await user.selectOptions(screen.getByLabelText("Deal"), "percentage_ticket_revenue");
    await user.type(screen.getByLabelText("Percentage"), "30");
    await user.selectOptions(screen.getByLabelText("Percentage basis"), "net");
    await user.click(screen.getByRole("button", { name: "Invite Band" }));
    expect(await screen.findByText("Invitation sent to Band.")).toBeInTheDocument();
    expect(await screen.findByText(/Application invited/)).toBeInTheDocument();
    expect(request.mock.calls.find(([query]) => query.includes("mutation invite_to_slot"))?.[1]).toMatchObject({
      args: {
        requested_slot_id: eventRow.performance_slots[0].id,
        requested_terms: { type: "percentage_ticket_revenue", percentage: 30, basis: "net" },
      },
    });
  });

  it("lets a band decline an invitation after showing the slot terms", async () => {
    const user = userEvent.setup();
    let declined = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [{
          id: "33333333-3333-4333-8333-333333333333",
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: declined ? "declined" : "invited",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: "2027-01-02T10:00:00Z",
          responded_at: declined ? "2027-01-03T10:00:00Z" : null,
          invitation: { id: "33333333-3333-4333-8333-333333333333", event_id: eventRow.id,
            slot_id: eventRow.performance_slots[0].id, offered_terms: eventRow.performance_slots[0].financial_terms },
          confirmed_bookings: [],
        }] };
      }
      declined = true;
      return { respond_to_invitation: [{
        id: "33333333-3333-4333-8333-333333333333",
      }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    expect((await screen.findAllByText(/Fixed fee £50.00/)).length).toBeGreaterThan(0);
    await user.click(await screen.findByRole("button", { name: "Decline invitation" }));
    expect(await screen.findByText("Invitation declined.")).toBeInTheDocument();
    expect(await screen.findByText(/Application declined/)).toBeInTheDocument();
  });

  it("shows a confirmed booking and its agreed terms after accepting", async () => {
    const user = userEvent.setup();
    let accepted = false;
    const applicationId = "33333333-3333-4333-8333-333333333333";
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [{
          id: applicationId,
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: accepted ? "accepted" : "invited",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: "2027-01-02T10:00:00Z",
          responded_at: accepted ? "2027-01-03T10:00:00Z" : null,
          invitation: { id: applicationId, event_id: eventRow.id,
            slot_id: eventRow.performance_slots[0].id, offered_terms: eventRow.performance_slots[0].financial_terms },
          confirmed_bookings: accepted ? [{
            id: "44444444-4444-4444-8444-444444444444",
            application_id: applicationId,
            event_id: eventRow.id,
            event_title: eventRow.title,
            slot_id: eventRow.performance_slots[0].id,
            promoter_id: promoter.id,
            band_id: band.id,
            band_name: band.username,
            starts_at: eventRow.starts_at,
            financial_terms: eventRow.performance_slots[0].financial_terms,
            confirmed_at: "2027-01-03T10:00:00Z",
            status: "confirmed",
            cancelled_venue_id: null,
            event: { accepted_event_venues: [] },
          }] : [],
        }] };
      }
      accepted = true;
      return { respond_to_invitation: [{ id: applicationId }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    await user.click(await screen.findByRole("button", {
      name: "Accept invitation",
    }));
    expect(await screen.findByText("Invitation accepted.")).toBeInTheDocument();
    expect(await screen.findByText(/Confirmed booking.*Fixed fee £50.00/))
      .toBeInTheDocument();
  });

  it("reports unavailable event details instead of hiding a band invitation", async () => {
    const request = vi.fn(async (query: string) =>
      query.includes("BookingEvents") ? { events: [] } : {
        gig_applications: [{
          id: "33333333-3333-4333-8333-333333333333",
          event_id: eventRow.id,
          slot_id: eventRow.performance_slots[0].id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: "invited",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: "2027-01-02T10:00:00Z",
          responded_at: null,
          invitation: { id: "33333333-3333-4333-8333-333333333333", event_id: eventRow.id,
            slot_id: eventRow.performance_slots[0].id, offered_terms: eventRow.performance_slots[0].financial_terms },
          confirmed_bookings: [],
        }],
      });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    expect(await screen.findByText(/invitation details are unavailable/i))
      .toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /accept invitation/i }))
      .not.toBeInTheDocument();
  });

  it.each([
    [new Error("Connection lost."), "Connection lost."],
    ["unavailable", "Invitation could not be updated."],
  ])("reports an uncertain invitation change", async (failure, message) => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [{
          id: "33333333-3333-4333-8333-333333333333",
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: "invited",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: "2027-01-02T10:00:00Z",
          responded_at: null,
          invitation: { id: "33333333-3333-4333-8333-333333333333", event_id: eventRow.id,
            slot_id: eventRow.performance_slots[0].id, offered_terms: eventRow.performance_slots[0].financial_terms },
          confirmed_bookings: [],
        }] };
      }
      throw failure;
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={band} />,
    );
    await user.click(await screen.findByRole("button", {
      name: "Decline invitation",
    }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("alert")).toHaveTextContent(/may have succeeded/i);
  });

  it("does not show applications for another promoter's events", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => query.includes("BookingEvents")
      ? { events: [{ ...eventRow, promoter_id: "another-promoter" }] }
      : { gig_applications: [{
        id: "33333333-3333-4333-8333-333333333333",
        event_id: eventRow.id,
        band_id: band.id,
        band_name: band.username,
        message: "Private message",
        status: "pending",
        created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
        invited_at: null,
        responded_at: null,
        invitation: null,
        confirmed_bookings: [],
      }] });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Review applications" }));
    await screen.findByRole("region", { name: "Applications to your events" });
    expect(screen.queryByText("Private message")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Invite Band" })).not.toBeInTheDocument();
  });

  it("lets a promoter decline a pending application", async () => {
    const user = userEvent.setup();
    let declined = false;
    const applicationId = "33333333-3333-4333-8333-333333333333";
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [eventRow] };
      }
      if (query.includes("BookingApplications")) {
        return { gig_applications: [{
          id: applicationId,
          event_id: eventRow.id,
          band_id: band.id,
          band_name: band.username,
          message: "",
          status: declined ? "declined" : "pending",
          created_at: "2027-01-01T10:00:00Z", status_before_cancellation: null,
          invited_at: null,
          responded_at: declined ? "2027-01-03T10:00:00Z" : null,
          invitation: null,
          confirmed_bookings: [],
        }] };
      }
      declined = true;
      return { decline_applications: [{ id: applicationId }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await screen.findByText("Shared soul night");
    await user.click(screen.getByRole("button", { name: "Review applications" }));
    await user.click(await screen.findByRole("button", { name: "Decline Band" }));
    expect(await screen.findByText("Application declined for Band.")).toBeInTheDocument();
    expect(await within(screen.getByRole("region", {
      name: "Applications to your events",
    })).findByText(/Application declined/)).toBeInTheDocument();
  });

  it("lets a promoter complete their past event through Hasura", async () => {
    const user = userEvent.setup();
    let completed = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [{
          ...eventRow,
          starts_at: "2020-07-14T18:00:00Z",
          status: completed ? "completed" : "open",
        }] };
      }
      completed = true;
      return { complete_event: [{ id: eventRow.id }] };
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await user.click(await screen.findByRole("button", {
      name: "Mark Shared soul night complete",
    }));
    expect(await screen.findByText("Event marked as completed.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Mark Shared soul night complete" }))
      .not.toBeInTheDocument();
  });

  it("does not offer completion for future events or another promoter's events", async () => {
    const request = vi.fn(async () => ({
      events: [
        eventRow,
        {
          ...eventRow,
          id: "44444444-4444-4444-8444-444444444444",
          promoter_id: "another",
          title: "Another promoter's gig",
          starts_at: "2020-07-14T18:00:00Z",
        },
      ],
    }));
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await screen.findByText("Shared soul night");
    expect(screen.queryByRole("button", { name: /Mark .* complete/ }))
      .not.toBeInTheDocument();
  });

  it.each([
    [new Error("Connection lost."), "Connection lost."],
    ["unavailable", "Event could not be completed."],
  ])("reports an uncertain completion outcome", async (failure, message) => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("BookingEvents")) {
        return { events: [{ ...eventRow, starts_at: "2020-07-14T18:00:00Z" }] };
      }
      throw failure;
    });
    render(
      <SharedEventsPage client={clientFor(request)} writesEnabled currentAccount={promoter} />,
    );
    await user.click(await screen.findByRole("button", {
      name: "Mark Shared soul night complete",
    }));
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("alert")).toHaveTextContent(/may have succeeded/i);
    expect(screen.queryByText("Event marked as completed.")).not.toBeInTheDocument();
  });
});
