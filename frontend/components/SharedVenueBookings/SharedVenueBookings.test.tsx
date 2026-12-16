import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { sampleProfiles } from "../../../shared.data";
import type { LiveEvent, LocalAccount } from "../../../shared.types";
import { SharedVenueBookings } from "./SharedVenueBookings";

const promoter: LocalAccount = {
  id: "promoter", username: "Promoter", email: "promoter@example.test",
  accountType: "promoter",
};
const venue: LocalAccount = {
  id: "venue-lantern-room", username: "Venue", email: "venue@example.test",
  accountType: "venue",
};
const event: LiveEvent = {
  id: "11111111-1111-4111-8111-111111111111",
  promoterId: promoter.id,
  title: "Soul night",
  description: "Independent music",
  startsAt: "2027-07-14T18:00:00Z",
  location: "Camden",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [{
    id: "22222222-2222-4222-8222-222222222222",
    title: "Opening act", genre: "Soul", startTime: "19:30",
    durationMinutes: 45, financialTerms: { type: "no_guarantee" },
    status: "available",
  }],
};
const requestId = "33333333-3333-4333-8333-333333333333";
const requestRow = {
  id: requestId,
  event_id: event.id,
  event_title: event.title,
  venue_id: venue.id,
  promoter_name: promoter.username,
  status: "pending",
  status_before_cancellation: null,
  requested_at: "2027-01-01T10:00:00Z",
  responded_at: null,
  event: { promoter_id: promoter.id },
};

function clientFor(
  request: (query: string, variables?: Record<string, unknown>) => Promise<unknown>,
): HasuraClient {
  return {
    request: async <Data,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as Data,
  };
}

describe("SharedVenueBookings", () => {
  it("does not load or display venue data for a band account", () => {
    const request = vi.fn(async () => ({ venue_booking_requests: [] }));
    render(
      <SharedVenueBookings client={clientFor(request)} account={{
        id: "band", username: "Band", email: "band@example.test", accountType: "band",
      }} events={[]} profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(screen.queryByRole("region", { name: "Shared venue bookings" }))
      .not.toBeInTheDocument();
    expect(request).not.toHaveBeenCalled();
  });

  it("requests a venue for an owned event and reloads the shared request", async () => {
    const user = userEvent.setup();
    let id = "";
    const request = vi.fn(async (query: string, variables?: Record<string, unknown>) => {
      if (query.includes("VenueAvailabilities")) return { venue_availability: [] };
      if (query.includes("VenueRequests")) {
        return { venue_booking_requests: id ? [{ ...requestRow, id }] : [] };
      }
      const args = variables?.args as Record<string, string>;
      id = args.request_id;
      return { request_venue: [{ id }] };
    });
    const changed = vi.fn();
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={promoter} events={[event]}
        profiles={sampleProfiles} onEventsChanged={changed}
      />,
    );
    await user.selectOptions(await screen.findByLabelText("Venue for Soul night"), venue.id);
    await user.click(screen.getByRole("button", { name: "Request venue for Soul night" }));
    expect(await screen.findByText("Venue request sent for Soul night.")).toBeInTheDocument();
    expect(await screen.findByText(/Venue request pending/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Request venue for Soul night" }))
      .not.toBeInTheDocument();
    expect(request.mock.calls.find(([query]) => query.includes("mutation request_venue"))?.[1])
      .toMatchObject({ args: { requested_event_id: event.id, requested_venue_id: venue.id } });
    expect(changed).toHaveBeenCalledOnce();
  });

  it("shows only venues available on the event's London date", async () => {
    const unavailableVenue = {
      ...sampleProfiles[2], id: "venue-unavailable", name: "Unavailable Venue",
    };
    const bookedVenue = {
      ...sampleProfiles[2], id: "venue-booked", name: "Booked Venue",
    };
    const openVenue = {
      ...sampleProfiles[2], id: "venue-open", name: "Open Venue",
    };
    const bookedEvent: LiveEvent = {
      ...event,
      id: "99999999-9999-4999-8999-999999999999",
      title: "Already booked",
      venueId: bookedVenue.id,
    };
    const request = vi.fn(async (query: string) => {
      if (query.includes("VenueRequests")) return { venue_booking_requests: [] };
      return { venue_availability: [{
        venue_id: unavailableVenue.id,
        calendar_enabled: true,
        available_dates: ["2027-07-16"],
      }] };
    });
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={promoter}
        events={[event, bookedEvent]}
        profiles={[unavailableVenue, bookedVenue, openVenue]}
        onEventsChanged={vi.fn()}
      />,
    );

    const venueSelect = await screen.findByLabelText("Venue for Soul night");
    expect(within(venueSelect).getByRole("option", { name: "Open Venue" }))
      .toBeInTheDocument();
    expect(within(venueSelect).queryByRole("option", { name: "Unavailable Venue" }))
      .not.toBeInTheDocument();
    expect(within(venueSelect).queryByRole("option", { name: "Booked Venue" }))
      .not.toBeInTheDocument();
  });

  it("shows event details to the venue and accepts only its own pending request", async () => {
    const user = userEvent.setup();
    let accepted = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("VenueAvailability")) {
        return { venue_availability_by_pk: null };
      }
      if (query.includes("VenueRequests")) {
        return { venue_booking_requests: [{
          ...requestRow,
          status: accepted ? "accepted" : "pending",
          responded_at: accepted ? "2027-01-02T10:00:00Z" : null,
        }, { ...requestRow, id: "44444444-4444-4444-8444-444444444444", venue_id: "other" }] };
      }
      accepted = true;
      return { respond_to_venue_request: [{ id: requestId }] };
    });
    const changed = vi.fn();
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={venue} events={[event]}
        profiles={[]} onEventsChanged={changed}
      />,
    );
    const section = await screen.findByRole("region", { name: "Venue booking requests" });
    expect(within(section).getByText("Independent music")).toBeInTheDocument();
    expect(within(section).getAllByRole("button", { name: /Accept venue request/ }))
      .toHaveLength(1);
    await user.click(within(section).getByRole("button", {
      name: "Accept venue request for Soul night",
    }));
    expect(await screen.findByText("Venue booking confirmed.")).toBeInTheDocument();
    expect(await screen.findByText("Accepted")).toBeInTheDocument();
    expect(changed).toHaveBeenCalledOnce();
  });

  it("lets a venue manage its shared availability calendar", async () => {
    const user = userEvent.setup();
    let calendarEnabled = false;
    let dates: string[] = [];
    const request = vi.fn(async (query: string, variables?: Record<string, unknown>) => {
      if (query.includes("VenueRequests")) return { venue_booking_requests: [] };
      if (query.includes("VenueAvailability")) {
        return { venue_availability_by_pk: {
          venue_id: venue.id, calendar_enabled: calendarEnabled, available_dates: dates,
        } };
      }
      const args = variables?.args as {
        requested_calendar_enabled: boolean;
        requested_dates: string;
      };
      if (!/^\{(?:\d{4}-\d{2}-\d{2}(?:,\d{4}-\d{2}-\d{2})*)?\}$/.test(args.requested_dates)) {
        throw new Error("Invalid PostgreSQL date array.");
      }
      calendarEnabled = args.requested_calendar_enabled;
      const dateValues = args.requested_dates.slice(1, -1);
      dates = dateValues ? dateValues.split(",") : [];
      return { save_venue_availability: [{ venue_id: venue.id }] };
    });
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={venue} events={[]}
        profiles={[]} onEventsChanged={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("checkbox", { name: "Use an availability calendar" }));
    await user.type(await screen.findByLabelText("Available date"), "2027-07-15");
    await user.click(screen.getByRole("button", { name: "Add available date" }));
    expect(await screen.findByText("2027-07-15")).toBeInTheDocument();
    await user.type(screen.getByLabelText("Available date"), "2027-07-15");
    const calls = request.mock.calls.length;
    await user.click(screen.getByRole("button", { name: "Add available date" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("This date is already listed.");
    expect(request).toHaveBeenCalledTimes(calls);
    await user.click(screen.getByRole("button", { name: "Remove 2027-07-15 from availability" }));
    expect(screen.queryByText("2027-07-15")).not.toBeInTheDocument();
  });

  it("blocks venue actions when shared state fails and allows retry", async () => {
    const user = userEvent.setup();
    let fail = true;
    const request = vi.fn(async (query: string) => {
      if (fail) throw new Error("Venue backend unavailable.");
      return query.includes("VenueAvailabilities")
        ? { venue_availability: [] }
        : { venue_booking_requests: [] };
    });
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={promoter} events={[event]}
        profiles={sampleProfiles} onEventsChanged={vi.fn()}
      />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Venue backend unavailable.");
    expect(screen.queryByLabelText("Venue for Soul night")).not.toBeInTheDocument();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Retry venue bookings" }));
    expect(await screen.findByLabelText("Venue for Soul night")).toBeInTheDocument();
  });

  it("reports an uncertain decision and refreshes instead of using local data", async () => {
    const user = userEvent.setup();
    const request = vi.fn(async (query: string) => {
      if (query.includes("VenueAvailability")) return { venue_availability_by_pk: null };
      if (query.includes("VenueRequests")) return { venue_booking_requests: [requestRow] };
      throw new Error("Connection lost.");
    });
    localStorage.setItem("live-music-venue-bookings", "invalid");
    render(
      <SharedVenueBookings
        client={clientFor(request)} account={venue} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()}
      />,
    );
    await user.click(await screen.findByRole("button", { name: "Reject venue request for Soul night" }));
    expect(await screen.findByRole("alert"))
      .toHaveTextContent(/Connection lost.*may have succeeded/i);
    expect(request.mock.calls.filter(([query]) => query.includes("VenueRequests"))).toHaveLength(2);
    localStorage.removeItem("live-music-venue-bookings");
  });

  it.each(["resolve", "reject"] as const)(
    "ignores an old account's pending reads that %s",
    async (outcome) => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (value: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("VenueAvailabilities")
      ? Promise.resolve({ venue_availability: [] })
      : new Promise((finish, fail) => {
        resolve = finish;
        reject = fail;
      }));
    const second = clientFor(async (query) => query.includes("VenueAvailability")
      ? { venue_availability_by_pk: null }
      : { venue_booking_requests: [] });
    const page = render(
      <SharedVenueBookings client={first} account={promoter} events={[event]}
        profiles={sampleProfiles} onEventsChanged={vi.fn()} />,
    );
    page.rerender(
      <SharedVenueBookings client={second} account={venue} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText("No venue booking requests yet.")).toBeInTheDocument();
    await act(async () => {
      if (outcome === "resolve") resolve({ venue_booking_requests: [requestRow] });
      else reject(new Error("Stale venue failure."));
    });
    expect(screen.queryByText(/Requested by Promoter/)).not.toBeInTheDocument();
    expect(screen.queryByText("Stale venue failure.")).not.toBeInTheDocument();
  });

  it.each(["resolve", "reject"] as const)(
    "does not apply an old account's mutation %s after an identity change",
    async (outcome) => {
    const user = userEvent.setup();
    let resolve: (value: unknown) => void = () => {};
    let reject: (value: unknown) => void = () => {};
    const request = vi.fn((query: string) => {
      if (query.includes("VenueAvailability")) {
        return Promise.resolve({ venue_availability_by_pk: null });
      }
      if (query.includes("VenueAvailabilities")) {
        return Promise.resolve({ venue_availability: [] });
      }
      if (query.includes("VenueRequests")) {
        return Promise.resolve({ venue_booking_requests: [] });
      }
      return new Promise((finish, fail) => { resolve = finish; reject = fail; });
    });
    const client = clientFor(request);
    const changed = vi.fn();
    const page = render(
      <SharedVenueBookings client={client} account={venue} events={[event]}
        profiles={sampleProfiles} onEventsChanged={changed} />,
    );
    await user.click(await screen.findByRole("checkbox", { name: "Use an availability calendar" }));
    page.rerender(
      <SharedVenueBookings client={client} account={promoter} events={[event]}
        profiles={sampleProfiles} onEventsChanged={changed} />,
    );
    await screen.findByLabelText("Venue for Soul night");
    await act(async () => {
      if (outcome === "resolve") resolve({ save_venue_availability: [{ venue_id: venue.id }] });
      else reject(new Error("Stale write failed."));
    });
    expect(screen.queryByText("Venue availability updated.")).not.toBeInTheDocument();
    expect(screen.queryByText(/Stale write failed/)).not.toBeInTheDocument();
    expect(changed).not.toHaveBeenCalled();
  });

  it("does not allow accepting when event details are unavailable", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailability")
      ? { venue_availability_by_pk: null }
      : { venue_booking_requests: [requestRow] });
    render(
      <SharedVenueBookings client={clientFor(request)} account={venue} events={[]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByRole("alert"))
      .toHaveTextContent("Event details unavailable.");
    expect(screen.getByRole("button", { name: "Accept venue request for Soul night" }))
      .toBeDisabled();
    expect(screen.getByRole("button", { name: "Reject venue request for Soul night" }))
      .toBeEnabled();
  });

  it("lets a venue reject a request", async () => {
    const user = userEvent.setup();
    let rejected = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("VenueAvailability")) return { venue_availability_by_pk: null };
      if (query.includes("VenueRequests")) return { venue_booking_requests: [{
        ...requestRow, status: rejected ? "rejected" : "pending",
        responded_at: rejected ? "2027-01-02T10:00:00Z" : null,
      }] };
      rejected = true;
      return { respond_to_venue_request: [{ id: requestId }] };
    });
    render(
      <SharedVenueBookings client={clientFor(request)} account={venue} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    await user.click(await screen.findByRole("button", { name: "Reject venue request for Soul night" }));
    expect(await screen.findByText("Venue request rejected.")).toBeInTheDocument();
    expect(await screen.findByText("Rejected")).toBeInTheDocument();
  });

  it("shows loading instead of a missing-event error while shared events refresh", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailability")
      ? { venue_availability_by_pk: null }
      : { venue_booking_requests: [requestRow] });
    render(
      <SharedVenueBookings client={clientFor(request)} account={venue} events={[]}
        eventsLoading profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText("Loading event details…")).toBeInTheDocument();
    expect(screen.queryByText(/Event details unavailable/)).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept venue request for Soul night" }))
      .toBeDisabled();
  });

  it("shows a cancelled venue request distinctly from a rejection", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailability")
      ? { venue_availability_by_pk: null }
      : { venue_booking_requests: [{
        ...requestRow, status: "cancelled", status_before_cancellation: "pending",
      }] });
    render(
      <SharedVenueBookings client={clientFor(request)} account={venue} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByText("Rejected")).not.toBeInTheDocument();
  });

  it("shows a confirmed venue by identifier when its profile is unavailable", async () => {
    const request = vi.fn(async () => ({ venue_booking_requests: [{
      ...requestRow, status: "accepted", responded_at: "2027-01-02T10:00:00Z",
    }] }));
    render(
      <SharedVenueBookings client={clientFor(request)} account={promoter} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText(/Venue booking confirmed with venue-lantern-room/))
      .toBeInTheDocument();
    expect(screen.queryByLabelText("Venue for Soul night")).not.toBeInTheDocument();
  });

  it("keeps the confirmed venue name after its date becomes unavailable", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailabilities")
    ? { venue_availability: [] }
    : { venue_booking_requests: [{
      ...requestRow, status: "accepted", responded_at: "2027-01-02T10:00:00Z",
    }] });
    render(
    <SharedVenueBookings client={clientFor(request)} account={promoter}
      events={[{ ...event, venueId: venue.id }]} profiles={[sampleProfiles[2]]}
      onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText(/Venue booking confirmed with The Lantern Room/))
    .toBeInTheDocument();
  });

  it("shows a rejected request while allowing the promoter to request again", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailabilities")
    ? { venue_availability: [] }
    : { venue_booking_requests: [{
      ...requestRow, status: "rejected", responded_at: "2027-01-02T10:00:00Z",
    }] });
    render(
    <SharedVenueBookings client={clientFor(request)} account={promoter}
      events={[event]} profiles={[sampleProfiles[2]]} onEventsChanged={vi.fn()} />,
    );

    expect(await screen.findByText("Previous venue request rejected."))
    .toBeInTheDocument();
    expect(screen.getByLabelText("Venue for Soul night")).toBeInTheDocument();
  });

  it("explains when there are no registered venues", async () => {
    const request = vi.fn(async () => ({ venue_booking_requests: [] }));
    render(
      <SharedVenueBookings client={clientFor(request)} account={promoter} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByText("No registered venues available.")).toBeInTheDocument();
  });

  it("explains when registered venues are unavailable on the event date", async () => {
    const request = vi.fn(async (query: string) => query.includes("VenueAvailabilities")
      ? { venue_availability: [{
        venue_id: venue.id,
        calendar_enabled: true,
        available_dates: ["2027-07-15"],
      }] }
      : { venue_booking_requests: [] });
    render(
      <SharedVenueBookings client={clientFor(request)} account={promoter} events={[event]}
        profiles={[sampleProfiles[2]]} onEventsChanged={vi.fn()} />,
    );

    expect(await screen.findByText("No venues are available for this event date."))
      .toBeInTheDocument();
    expect(screen.queryByLabelText("Venue for Soul night")).not.toBeInTheDocument();
  });

  it("reports non-Error read and write failures", async () => {
    const user = userEvent.setup();
    let readFailed = false;
    const request = vi.fn(async (query: string) => {
      if (query.includes("VenueAvailability")) return { venue_availability_by_pk: null };
      if (query.includes("VenueRequests")) {
        if (!readFailed) {
          readFailed = true;
          throw "read failure";
        }
        return { venue_booking_requests: [requestRow] };
      }
      throw "write failure";
    });
    render(
      <SharedVenueBookings client={clientFor(request)} account={venue} events={[event]}
        profiles={[]} onEventsChanged={vi.fn()} />,
    );
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load venue bookings.");
    await user.click(screen.getByRole("button", { name: "Retry venue bookings" }));
    await user.click(await screen.findByRole("button", { name: "Reject venue request for Soul night" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Venue booking could not be updated.");
  });
});
