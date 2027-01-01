import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { MemoryRouter } from "react-router-dom";
import { describe, expect, it } from "vitest";

import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import type { LocalAccount } from "../../../shared.types";
import { sampleProfiles } from "../../../shared.data";
import { SharedDashboard } from "./SharedDashboard";

const band: LocalAccount = { id: "band", username: "Band", email: "band@test.example", accountType: "band" };
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@test.example", accountType: "promoter" };
const venue: LocalAccount = { id: "venue", username: "Venue", email: "venue@test.example", accountType: "venue" };
const eventRow = {
  id: "11111111-1111-4111-8111-111111111111", promoter_id: "promoter",
  title: "Shared soul night", description: "Live", starts_at: "2027-07-14T18:00:00Z",
  location: "Camden", ticket_price_pence: 1200, capacity: 100, status: "open",
  cancelled_at: null, status_before_cancellation: null,
  performance_slots: [{
    id: "22222222-2222-4222-8222-222222222222", title: "Opening act", genre: "Soul",
    start_time: "19:30:00", duration_minutes: 45, financial_terms: { type: "no_guarantee" },
    status: "available",
  }], accepted_event_venues: [],
};
const applicationRow = {
  id: "33333333-3333-4333-8333-333333333333", event_id: eventRow.id,
  band_id: band.id, band_name: band.username,
  message: "", status: "pending", created_at: "2027-01-01T10:00:00Z",
  status_before_cancellation: null,
  invited_at: null, responded_at: null, invitation: null, confirmed_bookings: [],
};
const invitationRow = (id = applicationRow.id, eventId = eventRow.id, slotId = eventRow.performance_slots[0].id) => ({
  id, event_id: eventId, slot_id: slotId, offered_terms: { type: "no_guarantee" },
});
const venueRequestRow = {
  id: "44444444-4444-4444-8444-444444444444", event_id: eventRow.id,
  event_title: eventRow.title, venue_id: venue.id, promoter_name: promoter.username,
  status: "pending", requested_at: "2027-01-01T10:00:00Z", responded_at: null,
  status_before_cancellation: null,
  event: { promoter_id: promoter.id },
};

function clientFor(request: (query: string) => Promise<unknown>): HasuraClient {
  return { request: async <Data,>(query: string) => await request(query) as Data };
}

function result(query: string) {
  if (query.includes("BookingEvents")) return { events: [eventRow] };
  if (query.includes("BookingApplications")) return { gig_applications: [applicationRow] };
  if (query.includes("VenueRequests")) return { venue_booking_requests: [venueRequestRow] };
  if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [] };
  if (query.includes("VenueAvailabilities")) return { venue_availability: [] };
  if (query.includes("VenueAvailability")) return { venue_availability_by_pk: null };
  if (query.includes("TicketInventory")) return { ticket_types: [], ticket_availability: [] };
  if (query.includes("ProfileReviews")) return { reviews: [] };
  throw new Error("Unexpected request.");
}

function mount(account: LocalAccount, client: HasuraClient) {
  return render(<MemoryRouter><SharedDashboard account={account} client={client} /></MemoryRouter>);
}

describe("SharedDashboard", () => {
  it("shows calculated shared reputation when the review preview is enabled", async () => {
    const client = clientFor(async (query) => query.includes("ReviewReputation")
      ? { review_reputation: [{ profile_id: band.id, review_count: 2, average: 4.5 }] }
      : result(query));
    render(<MemoryRouter><SharedDashboard account={band} client={client} reviewsEnabled /></MemoryRouter>);
    expect(await screen.findByText("4.5 from 2 reviews")).toBeInTheDocument();
    expect(screen.queryByText(/reputation.*not yet available/i)).not.toBeInTheDocument();
  });

  it("shows the account's received review history on its dashboard", async () => {
    const client = clientFor(async (query) => query.includes("ReviewReputation")
      ? { review_reputation: [{ profile_id: band.id, review_count: 1, average: 4.8 }] }
      : query.includes("ProfileReviews")
        ? { reviews: [{
          id: "review", booking_id: "booking", event_id: eventRow.id,
          reviewer_id: promoter.id, reviewee_id: band.id, reliability: 5,
          communication: 5, professionalism: 4, payment_reliability: 5,
          organisation: 5, fairness: 5, feedback: "Reliable and professional.",
          created_at: "2027-01-02T10:00:00Z",
        }] }
        : result(query));
    render(<MemoryRouter><SharedDashboard account={band} client={client} reviewsEnabled /></MemoryRouter>);

    expect(await screen.findByText("4.8 from 1 review")).toBeInTheDocument();
    expect(await screen.findByText("Reliable and professional.")).toBeInTheDocument();
  });

  it("shows each promoter event's shared reservation totals when ticketing is enabled", async () => {
    const client = clientFor(async (query) => query.includes("TicketInventory") ? {
      ticket_types: [{ id: "type", event_id: eventRow.id, name: "General", description: "",
        price_pence: 1200, quantity: 50 }],
      ticket_availability: [{ ticket_type_id: "type", event_id: eventRow.id, reserved_quantity: 3, remaining: 47 }],
    } : result(query));
    render(<MemoryRouter><SharedDashboard account={promoter} client={client} ticketsEnabled /></MemoryRouter>);
    expect(await screen.findByText("3 tickets reserved · no payments collected")).toBeInTheDocument();
    expect(screen.queryByText(/ticket sales.*not yet available/i)).not.toBeInTheDocument();
  });

  it("reports when a promoter event has no shared ticket types", async () => {
    const client = clientFor(async (query) => query.includes("TicketInventory")
      ? { ticket_types: [], ticket_availability: [] } : result(query));
    render(<MemoryRouter><SharedDashboard account={promoter} client={client} ticketsEnabled /></MemoryRouter>);

    expect(await screen.findByText("No ticket types yet.")).toBeInTheDocument();
    expect(screen.getByText("0 tickets reserved · no payments collected")).toBeInTheDocument();
  });

  it("reports ticket-total failures and retries without losing the dashboard", async () => {
    const user = userEvent.setup();
    let unavailable = true;
    const client = clientFor(async (query) => {
      if (query.includes("TicketInventory")) {
        if (unavailable) throw new Error("Ticket totals unavailable.");
        return {
          ticket_types: [{ id: "type", event_id: eventRow.id, name: "General", description: "",
            price_pence: 1200, quantity: 50 }],
          ticket_availability: [{ ticket_type_id: "type", event_id: eventRow.id, reserved_quantity: 1, remaining: 49 }],
        };
      }
      return result(query);
    });
    render(<MemoryRouter><SharedDashboard account={promoter} client={client} ticketsEnabled /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Ticket totals unavailable.");
    expect(screen.getByText("Shared soul night")).toBeInTheDocument();
    unavailable = false;
    await user.click(screen.getByRole("button", { name: "Retry ticket totals" }));
    expect(await screen.findByText("1 ticket reserved · no payments collected")).toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("lets promoters find bands and venues, and venues find promoters", async () => {
    const client = clientFor(async (query) => result(query));
    const page = render(<MemoryRouter><SharedDashboard account={promoter} client={client} profiles={sampleProfiles} /></MemoryRouter>);
    const bands = await screen.findByRole("region", { name: "Find bands" });
    expect(within(bands).getByRole("link", { name: sampleProfiles[0].name })).toHaveAttribute(
      "href", `/profiles/${sampleProfiles[0].id}`,
    );
    expect(screen.getByRole("region", { name: "Find venues" })).toHaveTextContent(
      sampleProfiles.find((profile) => profile.accountType === "venue")!.name,
    );
    page.rerender(<MemoryRouter><SharedDashboard account={venue} client={client} profiles={sampleProfiles} /></MemoryRouter>);
    expect(await screen.findByRole("region", { name: "Find promoters" })).toHaveTextContent(
      sampleProfiles.find((profile) => profile.accountType === "promoter")!.name,
    );
  });

  it("does not claim profile lists are empty while profile reads fail", async () => {
    render(<MemoryRouter><SharedDashboard account={promoter} client={clientFor(async (query) => result(query))}
      profilesError="Profiles unavailable." /></MemoryRouter>);
    expect(await screen.findByText("Profiles unavailable.")).toBeInTheDocument();
    expect(screen.queryByText("No bands found.")).not.toBeInTheDocument();
  });

  it("shows a band's shared gigs and applications without local fallback", async () => {
    localStorage.setItem("live-music-events", JSON.stringify([{ title: "Local-only gig" }]));
    mount(band, clientFor(async (query) => result(query)));
    expect(await screen.findAllByText("Shared soul night")).not.toHaveLength(0);
    expect(screen.getByText("Application pending")).toBeInTheDocument();
    expect(screen.getByText(/reputation.*not yet available/i)).toBeInTheDocument();
    expect(screen.queryByText("Local-only gig")).not.toBeInTheDocument();
    localStorage.removeItem("live-music-events");
  });

  it("explains invitations whose event or performance slot is no longer available", async () => {
    const invitation = {
      ...applicationRow,
      status: "invited",
      invitation: invitationRow(),
      invited_at: "2027-01-02T10:00:00Z",
    };
    mount(band, clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [
        { ...invitation, id: "missing-event", event_id: "missing-event", invitation: invitationRow("missing-event", "missing-event") },
        { ...invitation, id: "missing-slot", invitation: invitationRow("missing-slot", eventRow.id, "missing-slot") },
      ] } : result(query)));

    const invitations = await screen.findByRole("region", { name: "Invitations" });
    expect(invitations).toHaveTextContent("Event details unavailable");
    expect(invitations).toHaveTextContent("Performance slot unavailable");
  });

  it("shows only a promoter's shared events, applications and venue requests", async () => {
    mount(promoter, clientFor(async (query) => result(query)));
    expect(await screen.findByText("Shared soul night")).toBeInTheDocument();
    expect(screen.getByText("1 band application")).toBeInTheDocument();
    expect(screen.getByText("Venue request pending")).toBeInTheDocument();
    expect(screen.getByText(/ticket sales.*not yet available/i)).toBeInTheDocument();
  });

  it("shows an empty state when a promoter has no shared events", async () => {
    mount(promoter, clientFor(async (query) => query.includes("BookingEvents")
      ? { events: [] }
      : query.includes("BookingApplications")
        ? { gig_applications: [] }
        : query.includes("VenueRequests")
          ? { venue_booking_requests: [] }
          : result(query)));

    expect(await screen.findByText("No shared events yet.")).toBeInTheDocument();
  });

  it.each([
    ["pending", "Application pending"],
    ["invited", "Invitation sent"],
    ["declined", "Application declined"],
  ])("shows %s application status to its promoter", async (status, expected) => {
    const application = {
      ...applicationRow,
      status,
      invitation: status === "pending" ? null : invitationRow(),
      invited_at: status === "pending" ? null : "2027-01-02T10:00:00Z",
      responded_at: status === "declined" ? "2027-01-03T10:00:00Z" : null,
    };
    const client = clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [application] } : result(query));
    mount(promoter, client);

    expect(await screen.findByRole("region", { name: "Your events" }))
      .toHaveTextContent(expected);
  });

  it("explains when a band application references a missing performance slot", async () => {
    const application = { ...applicationRow, status: "invited",
      invited_at: "2027-01-02T10:00:00Z", invitation: invitationRow(applicationRow.id, eventRow.id, "missing-slot") };
    const client = clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [application] } : result(query));
    mount(promoter, client);

    expect(await screen.findByRole("region", { name: "Your events" }))
      .toHaveTextContent("Performance slot unavailable");
  });

  it("shows a cancelled application distinctly from a pending application", async () => {
    const application = {
      ...applicationRow, status: "cancelled", status_before_cancellation: "pending",
    };
    const client = clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [application] } : result(query));
    mount(promoter, client);
    expect(await screen.findByRole("region", { name: "Your events" }))
      .toHaveTextContent("Application cancelled");
  });

  it("shows a venue's pending shared booking requests", async () => {
    mount(venue, clientFor(async (query) => result(query)));
    expect(await screen.findByText("Shared soul night")).toBeInTheDocument();
    expect(screen.getByText("From Promoter")).toBeInTheDocument();
    expect(screen.getByText("Pending")).toBeInTheDocument();
  });

  it("shows a cancelled venue request distinctly from a rejection", async () => {
    const request = {
      ...venueRequestRow, status: "cancelled", status_before_cancellation: "pending",
    };
    mount(venue, clientFor(async (query) => query.includes("VenueRequests")
      ? { venue_booking_requests: [request] } : result(query)));
    expect(await screen.findByText("Cancelled")).toBeInTheDocument();
    expect(screen.queryByText("Rejected")).not.toBeInTheDocument();
  });

  it.each([
    ["accepted", "Venue confirmed", "Accepted"],
    ["rejected", "No active venue request", "Rejected"],
  ])("shows %s venue requests consistently for promoters and venues", async (status, promoterStatus, venueStatus) => {
    const request = { ...venueRequestRow, status, responded_at: "2027-01-02T10:00:00Z" };
    const client = clientFor(async (query) => query.includes("VenueRequests")
      ? { venue_booking_requests: [request] } : result(query));
    const page = mount(promoter, client);
    expect(await screen.findByText(promoterStatus)).toBeInTheDocument();
    page.rerender(<MemoryRouter><SharedDashboard account={venue} client={client} /></MemoryRouter>);
    expect(await screen.findByText(venueStatus)).toBeInTheDocument();
  });

  it("shows loading and empty states without inventing applications or venue requests", async () => {
    const client = clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [] } : query.includes("VenueRequests")
        ? { venue_booking_requests: [] } : result(query));
    const page = render(<MemoryRouter><SharedDashboard account={promoter} client={client} profilesLoading /></MemoryRouter>);
    expect(await screen.findAllByText("Loading profiles…")).toHaveLength(2);
    page.rerender(<MemoryRouter><SharedDashboard account={band} client={client} /></MemoryRouter>);
    expect(await screen.findByText("No applications yet.")).toBeInTheDocument();
    page.rerender(<MemoryRouter><SharedDashboard account={venue} client={client} /></MemoryRouter>);
    expect(await screen.findByText("No venue booking requests yet.")).toBeInTheDocument();
  });

  it("reports failed shared reads and retries without using local data", async () => {
    const user = userEvent.setup();
    let failed = false;
    const client = clientFor(async (query) => {
      if (!failed) { failed = true; throw new Error("Backend unavailable."); }
      return result(query);
    });
    mount(band, client);
    expect(await screen.findByRole("alert")).toHaveTextContent("Backend unavailable.");
    await user.click(screen.getByRole("button", { name: "Retry dashboard" }));
    expect(await screen.findAllByText("Shared soul night")).not.toHaveLength(0);
  });

  it("ignores results from a previous identity", async () => {
    let resolve: (value: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("BookingEvents")
      ? new Promise((finish) => { resolve = finish; })
      : Promise.resolve(result(query)));
    const second = clientFor(async (query) => result(query));
    const page = mount(band, first);
    page.rerender(<MemoryRouter><SharedDashboard account={venue} client={second} /></MemoryRouter>);
    expect(await screen.findByText("From Promoter")).toBeInTheDocument();
    await act(async () => resolve({ events: [eventRow] }));
    expect(screen.queryByText("Application pending")).not.toBeInTheDocument();
  });

  it("reports non-Error dashboard and ticket-total failures without claiming empty data", async () => {
    const failing = clientFor(async () => { throw "offline"; });
    const page = mount(band, failing);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load your dashboard.");
    const ticketFailure = clientFor(async (query) => {
      if (query.includes("TicketInventory")) throw "offline";
      return result(query);
    });
    page.rerender(<MemoryRouter><SharedDashboard account={promoter} client={ticketFailure} ticketsEnabled /></MemoryRouter>);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load ticket totals.");
    expect(screen.queryByText(/tickets reserved/)).not.toBeInTheDocument();
  });

  it("ignores a failed dashboard request from a previous identity", async () => {
    let reject: (reason: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("BookingEvents")
      ? new Promise((_, fail) => { reject = fail; }) : Promise.resolve(result(query)));
    const second = clientFor(async (query) => result(query));
    const page = mount(band, first);
    page.rerender(<MemoryRouter><SharedDashboard account={venue} client={second} /></MemoryRouter>);
    expect(await screen.findByText("From Promoter")).toBeInTheDocument();
    await act(async () => reject(new Error("Old dashboard unavailable.")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["success", "failure"])("ignores an old ticket-total request after %s", async (outcome) => {
    let resolve: (value: unknown) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("TicketInventory")
      ? new Promise((finish, fail) => { resolve = finish; reject = fail; }) : Promise.resolve(result(query)));
    const next = clientFor(async (query) => query.includes("TicketInventory")
      ? { ticket_types: [], ticket_availability: [] } : result(query));
    const page = render(<MemoryRouter><SharedDashboard account={promoter} client={first} ticketsEnabled /></MemoryRouter>);
    expect(await screen.findByText("Loading ticket totals…")).toBeInTheDocument();
    page.rerender(<MemoryRouter><SharedDashboard account={promoter} client={next} ticketsEnabled /></MemoryRouter>);
    expect(await screen.findByText("0 tickets reserved · no payments collected")).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") resolve({ ticket_types: [], ticket_availability: [] });
      else reject(new Error("Old totals unavailable."));
    });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.getByText("0 tickets reserved · no payments collected")).toBeInTheDocument();
  });

  it("separates upcoming bookings from completed past performances", async () => {
    const booking = {
      id: "55555555-5555-4555-8555-555555555555",
      application_id: applicationRow.id, event_id: eventRow.id,
      event_title: "Shared soul night", slot_id: eventRow.performance_slots[0].id,
      slot_title: "Opening act", promoter_id: promoter.id, band_id: band.id,
      band_name: band.username, starts_at: "2099-07-14T18:00:00Z",
      financial_terms: { type: "no_guarantee" }, confirmed_at: "2027-01-03T10:00:00Z",
      status: "confirmed", cancelled_venue_id: null,
      event: { accepted_event_venues: [] },
    };
    const pastEvent = {
      ...eventRow, id: "66666666-6666-4666-8666-666666666666",
      title: "Past night", starts_at: "2020-07-14T18:00:00Z", status: "completed",
    };
    const pastBooking = {
      ...booking, id: "77777777-7777-4777-8777-777777777777",
      event_id: pastEvent.id, event_title: pastEvent.title, starts_at: pastEvent.starts_at,
    };
    mount(band, clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [eventRow, pastEvent] };
      if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [booking, pastBooking] };
      return result(query);
    }));
    const upcoming = await screen.findByRole("region", { name: "Upcoming bookings" });
    const past = screen.getByRole("region", { name: "Past performances" });
    expect(upcoming).toHaveTextContent("Shared soul night");
    expect(upcoming).not.toHaveTextContent("Past night");
    expect(past).toHaveTextContent("Past night");
    expect(past).not.toHaveTextContent("Shared soul night");
  });

  it("does not list a future completed event as a past performance", async () => {
    const future = { ...eventRow, starts_at: "2100-01-01T10:00:00Z", status: "completed" };
    const booking = {
      id: "55555555-5555-4555-8555-555555555555", application_id: applicationRow.id,
      event_id: future.id, event_title: future.title, slot_id: eventRow.performance_slots[0].id,
      slot_title: "Opening act", promoter_id: promoter.id, band_id: band.id,
      band_name: band.username, starts_at: future.starts_at, financial_terms: { type: "no_guarantee" },
      confirmed_at: "2020-01-01T10:00:00Z", status: "confirmed", cancelled_venue_id: null,
      event: { accepted_event_venues: [] },
    };
    mount(band, clientFor(async (query) => query.includes("BookingEvents") ? { events: [future] }
      : query.includes("ConfirmedBookings") ? { confirmed_bookings: [booking] } : result(query)));
    expect(await screen.findByRole("region", { name: "Past performances" }))
      .not.toHaveTextContent(future.title);
  });

  it("shows a venue's upcoming and completed shared events", async () => {
    const upcoming = { ...eventRow, starts_at: "2099-07-14T18:00:00Z", accepted_event_venues: [{ venue_id: venue.id }] };
    const past = { ...eventRow, id: "66666666-6666-4666-8666-666666666666",
      title: "Past night", starts_at: "2020-07-14T18:00:00Z", status: "completed",
      accepted_event_venues: [{ venue_id: venue.id }] };
    const accepted = { ...venueRequestRow, status: "accepted", responded_at: "2027-01-02T10:00:00Z" };
    const pastRequest = { ...accepted, id: "77777777-7777-4777-8777-777777777777",
      event_id: past.id, event_title: past.title };
    mount(venue, clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [upcoming, past] };
      if (query.includes("VenueRequests")) return { venue_booking_requests: [accepted, pastRequest] };
      return result(query);
    }));
    expect(await screen.findByRole("region", { name: "Upcoming venue events" }))
      .toHaveTextContent("Shared soul night");
    expect(screen.getByRole("region", { name: "Venue event history" }))
      .toHaveTextContent("Past night");
  });

  it("reports bookings whose shared event details are missing", async () => {
    mount(band, clientFor(async (query) => {
      if (query.includes("BookingEvents")) return { events: [] };
      if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [{
        id: "55555555-5555-4555-8555-555555555555", application_id: applicationRow.id,
        event_id: eventRow.id, event_title: "Missing show", slot_id: eventRow.performance_slots[0].id,
        slot_title: "Opening act", promoter_id: promoter.id, band_id: band.id,
        band_name: band.username, starts_at: "2099-07-14T18:00:00Z",
        financial_terms: { type: "no_guarantee" }, confirmed_at: "2027-01-03T10:00:00Z",
        status: "confirmed", cancelled_venue_id: null,
        event: { accepted_event_venues: [] },
      }] };
      return result(query);
    }));
    expect(await screen.findByText(/Missing show.*event details unavailable/i)).toBeInTheDocument();
  });

  it("lists available gigs and invitations from shared application data", async () => {
    const invitation = {
      ...applicationRow,
      status: "invited",
      invitation: invitationRow(),
      invited_at: "2027-01-02T10:00:00Z",
    };
    mount(band, clientFor(async (query) => query.includes("BookingApplications")
      ? { gig_applications: [invitation] } : result(query)));

    const gigs = await screen.findByRole("region", { name: "Available gigs" });
    expect(gigs).toHaveTextContent("Shared soul night");
    const invitations = screen.getByRole("region", { name: "Invitations" });
    expect(invitations).toHaveTextContent("Shared soul night");
    expect(invitations).toHaveTextContent("19:30");
    expect(invitations).toHaveTextContent("Invitation received");
  });

  it("shows promoter performance slots, applicant statuses and ticket quantities", async () => {
    const acceptedApplication = {
      ...applicationRow,
      status: "accepted",
      invitation: invitationRow(),
      invited_at: "2027-01-02T10:00:00Z",
      responded_at: "2027-01-03T10:00:00Z",
      confirmed_bookings: [{
        id: "55555555-5555-4555-8555-555555555555",
        application_id: applicationRow.id,
        event_id: eventRow.id,
        event_title: eventRow.title,
        slot_id: eventRow.performance_slots[0].id,
        slot_title: "Opening act",
        promoter_id: promoter.id,
        band_id: band.id,
        band_name: band.username,
        starts_at: eventRow.starts_at,
        financial_terms: { type: "no_guarantee" },
        confirmed_at: "2027-01-03T10:00:00Z",
        status: "confirmed", cancelled_venue_id: null,
      }],
    };
    const client = clientFor(async (query) => query.includes("TicketInventory") ? {
      ticket_types: [{
        id: "type", event_id: eventRow.id, name: "General admission",
        description: "Standing room", price_pence: 1200, quantity: 50,
      }],
      ticket_availability: [{
        ticket_type_id: "type", event_id: eventRow.id,
        reserved_quantity: 3, remaining: 47,
      }],
    } : query.includes("BookingApplications")
      ? { gig_applications: [acceptedApplication] } : result(query));
    render(<MemoryRouter><SharedDashboard account={promoter} client={client} ticketsEnabled /></MemoryRouter>);

    const event = await screen.findByRole("region", { name: "Your events" });
    expect(event).toHaveTextContent("open ·");
    expect(event).toHaveTextContent("19:30");
    expect(event).toHaveTextContent("Band");
    expect(event).toHaveTextContent("Booking confirmed");
    expect(await screen.findByText(/General admission.*3 reserved.*47 remaining of 50/))
      .toBeInTheDocument();
  });

  it("shows a venue's advertised availability", async () => {
    const client = clientFor(async (query) => query.includes("VenueAvailability")
      ? { venue_availability_by_pk: {
        venue_id: venue.id, calendar_enabled: true, available_dates: ["2027-07-14"],
      } } : result(query));
    mount(venue, client);

    const availability = await screen.findByRole("region", { name: "Venue availability" });
    expect(await within(availability).findByText("2027-07-14")).toBeInTheDocument();
  });

  it("refreshes dashboard data after changes made elsewhere", async () => {
    const user = userEvent.setup();
    let updated = false;
    const client = clientFor(async (query) => query.includes("BookingEvents")
      ? { events: [{ ...eventRow, title: updated ? "Updated shared night" : eventRow.title }] }
      : result(query));
    mount(promoter, client);
    expect(await screen.findByText("Shared soul night")).toBeInTheDocument();
    updated = true;

    await user.click(screen.getByRole("button", { name: "Refresh dashboard" }));

    expect(await screen.findByText("Updated shared night")).toBeInTheDocument();
    expect(screen.queryByText("Shared soul night")).not.toBeInTheDocument();
  });

  it("does not render records belonging to another account", async () => {
    const otherEvent = {
      ...eventRow,
      id: "88888888-8888-4888-8888-888888888888",
      promoter_id: "other-promoter",
      title: "Private other event",
    };
    const otherApplication = {
      ...applicationRow,
      id: "99999999-9999-4999-8999-999999999999",
      event_id: otherEvent.id,
      band_id: "other-band",
      band_name: "Other band",
      status: "pending",
    };
    mount(promoter, clientFor(async (query) => query.includes("BookingEvents")
      ? { events: [eventRow, otherEvent] }
      : query.includes("BookingApplications")
        ? { gig_applications: [applicationRow, otherApplication] }
        : result(query)));

    const events = await screen.findByRole("region", { name: "Your events" });
    expect(events).toHaveTextContent("Shared soul night");
    expect(events).not.toHaveTextContent("Private other event");
    expect(events).not.toHaveTextContent("Other band");
  });
});
