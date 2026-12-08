import { act, fireEvent, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import type { LiveEvent, LocalAccount } from "../../../shared.types";
import { reservationRecoveryKey, SharedTickets } from "./SharedTickets";

const event: LiveEvent = {
  id: "event", promoterId: "promoter", title: "Future show", description: "Live",
  startsAt: "2100-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
  capacity: 100, status: "open", slots: [],
};
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "p@example.test", accountType: "promoter" };
const band: LocalAccount = { id: "band", username: "Band", email: "b@example.test", accountType: "band" };
const type = { id: "type", event_id: "event", name: "General", description: "Standing room",
  price_pence: 1200, quantity: 50 };
const availability = { ticket_type_id: "type", event_id: "event", reserved_quantity: 2, remaining: 48 };

function clientFor(handler: (query: string, variables?: Record<string, unknown>) => Promise<unknown>): HasuraClient {
  return { reservationRecoveryScope: async () => "test-backend",
    request: async <T,>(query: string, variables?: Record<string, unknown>) =>
    await handler(query, variables) as T };
}
function data(query: string) {
  if (query.includes("TicketInventory")) return { ticket_types: [type], ticket_availability: [availability] };
  if (query.includes("TicketReservations")) return { ticket_reservations: [] };
  if (query.includes("TicketingGrants")) return { ticketing_grants: [] };
  if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [] };
  throw new Error("Unexpected request.");
}
function mount(client: HasuraClient, account?: LocalAccount) {
  return render(<SharedTickets event={event} client={client} account={account} />);
}
async function fillReservation(user: ReturnType<typeof userEvent.setup>) {
  const form = await screen.findByRole("form", { name: "Reserve General" });
  await user.type(within(form).getByLabelText("Name"), "Alice");
  await user.type(within(form).getByLabelText("Email"), "alice@example.test");
  await user.clear(within(form).getByLabelText("Number of tickets"));
  await user.type(within(form).getByLabelText("Number of tickets"), "2");
  return form;
}

describe("SharedTickets", () => {
  beforeEach(() => {
    sessionStorage.clear();
  });

  it("lets a promoter grant and revoke ticketing access to an accepted venue", async () => {
    const user = userEvent.setup();
    let active = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("TicketingGrants")) return { ticketing_grants: active
        ? [{ event_id: event.id, profile_id: "venue", active: true }] : [] };
      if (query.includes("set_ticketing_access")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_active" in args)) throw new Error("Missing access state");
        active = args.requested_active === true;
        return { set_ticketing_access: [{ event_id: event.id, profile_id: "venue", active }] };
      }
      return data(query);
    });
    render(<SharedTickets event={{ ...event, venueId: "venue" }} client={client} account={promoter} />);
    await user.click(await screen.findByRole("button", { name: "Grant ticketing access to venue" }));
    await user.click(await screen.findByRole("button", { name: "Revoke ticketing access from venue" }));
    expect(await screen.findByRole("button", { name: "Grant ticketing access to venue" })).toBeInTheDocument();
  });

  it("reports uncertain access changes and refreshes the current grant state", async () => {
    const user = userEvent.setup();
    let active = false;
    const client = clientFor(async (query) => {
      if (query.includes("set_ticketing_access")) {
        active = true;
        throw new Error("Access response lost.");
      }
      if (query.includes("TicketingGrants")) return { ticketing_grants: active
        ? [{ event_id: event.id, profile_id: "venue", active: true }] : [] };
      return data(query);
    });
    render(<SharedTickets event={{ ...event, venueId: "venue" }} client={client} account={promoter} />);
    await user.click(await screen.findByRole("button", { name: "Grant ticketing access to venue" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    expect(await screen.findByRole("button", { name: "Revoke ticketing access from venue" }))
      .toBeInTheDocument();
  });

  it("fetches private reservations only for an explicitly granted participant", async () => {
    const queries: string[] = [];
    const client = clientFor(async (query) => {
      queries.push(query);
      if (query.includes("TicketingGrants")) return { ticketing_grants: [
        { event_id: event.id, profile_id: band.id, active: true },
      ] };
      return data(query);
    });
    mount(client, band);
    expect(await screen.findByRole("form", { name: "Create ticket type" })).toBeInTheDocument();
    expect(queries.some((query) => query.includes("TicketReservations"))).toBe(true);
  });

  it("shows confirmed bands and previously granted participants for access management", async () => {
    const client = clientFor(async (query) => {
      if (query.includes("ConfirmedBookings")) return { confirmed_bookings: [{
        id: "booking", application_id: "application", event_id: event.id, event_title: event.title,
        slot_id: "slot", slot_title: "Opening", promoter_id: promoter.id, band_id: band.id,
        band_name: band.username, starts_at: event.startsAt, financial_terms: { type: "no_guarantee" },
        confirmed_at: "2020-01-01T10:00:00Z", status: "confirmed", cancelled_venue_id: null,
        event: { accepted_event_venues: [] },
      }] };
      if (query.includes("TicketingGrants")) return { ticketing_grants: [
        { event_id: event.id, profile_id: "former-band", active: true },
      ] };
      return data(query);
    });
    mount(client, promoter);
    expect(await screen.findByRole("button", { name: "Grant ticketing access to Band" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Revoke ticketing access from former-band" })).toBeInTheDocument();
  });

  it("shows guests availability without fetching private reservations", async () => {
    const calls: string[] = [];
    mount(clientFor(async (query) => { calls.push(query); return data(query); }));
    expect(await screen.findByText(/£12.00.*48 remaining/)).toBeInTheDocument();
    expect(screen.getByText(/no payment/i)).toBeInTheDocument();
    expect(calls.some((query) => query.includes("TicketReservations"))).toBe(false);
    expect(screen.queryByRole("form", { name: "Create ticket type" })).not.toBeInTheDocument();
    expect(screen.getByLabelText("Number of tickets")).toHaveAttribute("max", "4");
    expect(screen.getByText(/four tickets per email per event/i)).toBeInTheDocument();
  });

  it("does not offer reservations for sold-out or closed events", async () => {
    const soldOut = clientFor(async (query) => query.includes("TicketInventory") ? {
      ticket_types: [type], ticket_availability: [{ ...availability, reserved_quantity: 50, remaining: 0 }],
    } : data(query));
    const page = mount(soldOut);
    expect(await screen.findByText("Sold out")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
    page.rerender(<SharedTickets event={{ ...event, status: "completed" }}
      client={clientFor(async (query) => data(query))} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
  });

  it("omits an empty optional ticket description", async () => {
    const client = clientFor(async (query) => query.includes("TicketInventory") ? {
      ticket_types: [{ ...type, description: "" }], ticket_availability: [availability],
    } : data(query));
    mount(client);
    expect(await screen.findByText("General")).toBeInTheDocument();
    expect(screen.queryByText("Standing room")).not.toBeInTheDocument();
  });

  it("does not display an old account's result after a pending ticket-type creation", async () => {
    const user = userEvent.setup();
    let finish: (result: unknown) => void = () => {};
    const client = clientFor((query) => query.includes("create_ticket_type")
      ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(data(query)));
    const page = mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    page.rerender(<SharedTickets event={event} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => finish({ create_ticket_type: [] }));
    expect(screen.queryByText(/may have succeeded/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Create ticket type" })).not.toBeInTheDocument();
  });

  it("ignores a successful ticket-type creation after changing accounts", async () => {
    const user = userEvent.setup();
    let finish: (result: unknown) => void = () => {};
    let typeId: unknown;
    const client = clientFor((query, variables) => {
      if (query.includes("create_ticket_type")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_type_id" in args)) throw new Error("Missing id.");
        typeId = args.requested_type_id;
        return new Promise((resolve) => { finish = resolve; });
      }
      return Promise.resolve(data(query));
    });
    const page = mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    page.rerender(<SharedTickets event={event} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => finish({ create_ticket_type: [{ id: typeId }] }));
    expect(screen.queryByText("Ticket type created.")).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Create ticket type" })).not.toBeInTheDocument();
  });

  it("lets a promoter create a ticket type and view private reservations", async () => {
    const user = userEvent.setup();
    let created = false;
    let createdDescription = "";
    const client = clientFor(async (query, variables) => {
      if (query.includes("create_ticket_type")) {
        created = true;
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_type_id" in args)) throw new Error("Missing id");
        if (!("ticket_description" in args) || typeof args.ticket_description !== "string") {
          throw new Error("Missing ticket description");
        }
        createdDescription = args.ticket_description;
        return { create_ticket_type: [{ id: args.requested_type_id }] };
      }
      if (query.includes("TicketReservations")) return { ticket_reservations: [{
        id: "order", event_id: "event", ticket_type_id: "type", quantity: 2, unit_price_pence: 1200,
        total_pence: 2400, created_at: "2020-01-01T10:00:00Z",
        attendee_name: "Alice", attendee_email: "alice@example.test",
      }] };
      return data(query);
    });

    mount(client, promoter);
    expect(await screen.findByText(/Alice.*alice@example.test/)).toBeInTheDocument();
    expect(await screen.findByText("Standing room")).toBeInTheDocument();
    const form = screen.getByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Ticket description"), "Advance entry");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    expect(created).toBe(true);
    expect(createdDescription).toBe("Advance entry");
  });

  it("submits an empty description when the optional field is omitted", async () => {
    const user = userEvent.setup();
    let description: unknown;
    const client = clientFor(async (query, variables) => {
      if (query.includes("create_ticket_type")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("ticket_description" in args) ||
          !("requested_type_id" in args)) {
          throw new Error("Missing ticket description.");
        }
        description = args.ticket_description;
        return { create_ticket_type: [{ id: args.requested_type_id }] };
      }
      return data(query);
    });
    mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    within(form).getByLabelText("Ticket description").setAttribute("disabled", "");
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "2");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    await screen.findByText("Ticket type created.");
    expect(description).toBe("");
  });

  it("shows retained totals without attendee details after anonymisation", async () => {
    const client = clientFor(async (query) => query.includes("TicketReservations")
      ? { ticket_reservations: [{ id: "order", event_id: "event", ticket_type_id: "type",
        quantity: 2, unit_price_pence: 1200, total_pence: 2400, created_at: "2020-01-01T10:00:00Z",
        attendee_name: null, attendee_email: null }] } : data(query));
    mount(client, promoter);
    expect(await screen.findByText(/attendee details removed.*2 tickets/i)).toBeInTheDocument();
  });

  it("reserves tickets without claiming a payment was made", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_reservation_id" in args)) throw new Error("Missing id");
        return { reserve_tickets: [{ id: args.requested_reservation_id }] };
      }
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText(/reservation recorded.*no payment/i)).toBeInTheDocument();
  });

  it.each([
    ["Name", "requested_name"],
    ["Email", "requested_email"],
  ])("surfaces a backend rejection when reservation %s is absent from form data", async (label, key) => {
    const user = userEvent.setup();
    let submitted: Record<string, unknown> | undefined;
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing mutation arguments.");
        submitted = { ...args };
        throw new Error("Attendee details are required.");
      }
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    within(form).getByLabelText(label).setAttribute("disabled", "");
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("Attendee details are required.");
    expect(submitted?.[key]).toBe("");
    expect(screen.queryByText(/reservation recorded/i)).not.toBeInTheDocument();
  });

  it("surfaces a backend rejection when the ticket type name is absent from form data", async () => {
    const user = userEvent.setup();
    let submitted: Record<string, unknown> | undefined;
    const client = clientFor(async (query, variables) => {
      if (query.includes("create_ticket_type")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing mutation arguments.");
        submitted = { ...args };
        throw new Error("Ticket name is required.");
      }
      return data(query);
    });
    mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    within(form).getByLabelText("Ticket name").setAttribute("disabled", "");
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("Ticket name is required.");
    expect(submitted?.ticket_name).toBe("");
    expect(screen.queryByText("Ticket type created.")).not.toBeInTheDocument();
  });

  it("retries an uncertain ticket type creation with the same identifier and details", async () => {
    const user = userEvent.setup();
    const requests: Record<string, unknown>[] = [];
    const client = clientFor(async (query, variables) => {
      if (query.includes("create_ticket_type")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing args");
        requests.push({ ...args });
        if (requests.length === 1) throw new Error("Network error.");
        return { create_ticket_type: [{ id: requests[0].requested_type_id }] };
      }
      return data(query);
    });
    mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    await user.click(screen.getByRole("button", { name: "Retry ticket type" }));
    expect(await screen.findByText("Ticket type created.")).toBeInTheDocument();
    expect(requests[1]).toEqual(requests[0]);
  });

  it("allows stopping an uncertain ticket-type retry after checking the inventory", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query) => {
      if (query.includes("create_ticket_type")) throw new Error("Response lost.");
      return data(query);
    });
    mount(client, promoter);
    const form = await screen.findByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    await user.click(await screen.findByRole("button", { name: "Stop retrying ticket type" }));
    expect(screen.queryByRole("button", { name: "Retry ticket type" })).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Create ticket type" })).toBeInTheDocument();
  });

  it("retains the same reservation id and details for a retry after an uncertain failure", async () => {
    const user = userEvent.setup();
    const requests: Record<string, unknown>[] = [];
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing args");
        requests.push({ ...args });
        if (requests.length === 1) throw new Error("Network error.");
        return { reserve_tickets: [{ id: requests[0].requested_reservation_id }] };
      }
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    await user.click(screen.getByRole("button", { name: "Retry reservation" }));
    expect(await screen.findByText(/reservation recorded/i)).toBeInTheDocument();
    expect(requests[1]).toEqual(requests[0]);
  });

  it("recovers an uncertain reservation after reopening without storing attendee details", async () => {
    const user = userEvent.setup();
    const requests: Record<string, unknown>[] = [];
    let closed = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing args");
        requests.push({ ...args });
        if (requests.length === 1) throw new Error("Response lost.");
        return { reserve_tickets: [{ id: requests[0].requested_reservation_id }] };
      }
      if (closed && query.includes("TicketInventory")) return {
        ticket_types: [type], ticket_availability: [{ ...availability, reserved_quantity: 50, remaining: 0 }],
      };
      return data(query);
    });
    const page = mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    const stored = Object.values(sessionStorage);
    expect(stored).toEqual([requests[0].requested_reservation_id]);
    expect(JSON.stringify(stored)).not.toMatch(/Alice|alice@example\.test/);
    page.unmount();
    closed = true;
    render(<SharedTickets event={{ ...event, status: "completed" }} client={client} />);
    const recovery = await screen.findByRole("form", { name: "Recover reservation" });
    expect(within(recovery).getByText(String(requests[0].requested_reservation_id))).toBeInTheDocument();
    await user.selectOptions(within(recovery).getByLabelText("Ticket type"), "type");
    await user.type(within(recovery).getByLabelText("Name"), "Alice");
    await user.type(within(recovery).getByLabelText("Email"), "alice@example.test");
    await user.clear(within(recovery).getByLabelText("Number of tickets"));
    await user.type(within(recovery).getByLabelText("Number of tickets"), "2");
    await user.click(within(recovery).getByRole("button", { name: "Retry reservation" }));
    expect(await screen.findByText(/reservation recorded/i)).toBeInTheDocument();
    expect(requests[1]).toEqual(requests[0]);
    expect(sessionStorage.length).toBe(0);
  });

  it("keeps an uncertain reference with its backend when the client changes", async () => {
    const user = userEvent.setup();
    const original = Object.assign(clientFor(async (query) => {
      if (query.includes("reserve_tickets")) throw new Error("Response lost.");
      return data(query);
    }), { reservationRecoveryScope: async () => "backend-one" });
    const other = Object.assign(clientFor(async (query) => data(query)),
      { reservationRecoveryScope: async () => "backend-two" });
    const page = mount(original);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    await screen.findByRole("alert");
    const reference = Object.values(sessionStorage)[0];
    page.rerender(<SharedTickets event={event} client={other} />);
    expect(await screen.findByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Recover reservation" })).not.toBeInTheDocument();
    page.rerender(<SharedTickets event={event} client={original} />);
    expect(await screen.findByRole("form", { name: "Recover reservation" })).toHaveTextContent(String(reference));
  });

  it("blocks automatic recovery of an older unscoped reference until explicitly cleared", async () => {
    const user = userEvent.setup();
    const reference = "11111111-2222-4333-8444-555555555555";
    const legacy = `live-music-reservation-reference:${JSON.stringify([event.id, null, null])}`;
    sessionStorage.setItem(legacy, reference);
    mount(Object.assign(clientFor(async (query) => data(query)),
      { reservationRecoveryScope: async () => "backend-one" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("backend cannot be determined");
    expect(screen.getByText(reference)).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Recover reservation" })).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear recovery reference" }));
    expect(await screen.findByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    expect(sessionStorage.getItem(legacy)).toBeNull();
  });

  it("preserves a scoped reference when an older unscoped reference is cleared", async () => {
    const user = userEvent.setup();
    const scopedReference = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
    sessionStorage.setItem(reservationRecoveryKey(event.id), "11111111-2222-4333-8444-555555555555");
    sessionStorage.setItem(reservationRecoveryKey(event.id, undefined, "test-backend"), scopedReference);
    mount(clientFor(async (query) => data(query)));
    expect(await screen.findByRole("alert")).toHaveTextContent("backend cannot be determined");
    await user.click(screen.getByRole("button", { name: "Clear recovery reference" }));
    expect(await screen.findByRole("form", { name: "Recover reservation" })).toHaveTextContent(scopedReference);
    expect(sessionStorage.getItem(reservationRecoveryKey(event.id, undefined, "test-backend"))).toBe(scopedReference);
  });

  it("ignores an old backend scope that resolves after switching clients", async () => {
    let finish: (scope: string) => void = () => {};
    const first = Object.assign(clientFor(async (query) => data(query)), {
      reservationRecoveryScope: () => new Promise<string>((resolve) => { finish = resolve; }),
    });
    const second = Object.assign(clientFor(async (query) => data(query)), {
      reservationRecoveryScope: async () => "second",
    });
    sessionStorage.setItem(reservationRecoveryKey(event.id, undefined, "first"),
      "11111111-2222-4333-8444-555555555555");
    const page = mount(first);
    expect(await screen.findByText(/Checking reservation recovery/)).toBeInTheDocument();
    page.rerender(<SharedTickets event={event} client={second} />);
    expect(await screen.findByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    await act(async () => finish("first"));
    expect(screen.queryByRole("form", { name: "Recover reservation" })).not.toBeInTheDocument();
    expect(screen.getByRole("form", { name: "Reserve General" })).toBeInTheDocument();
  });

  it("blocks reservations if backend scoping fails and permits a retry", async () => {
    const user = userEvent.setup();
    const scope = vi.fn().mockRejectedValueOnce(new Error("Cannot identify backend."))
      .mockResolvedValue("backend-one");
    mount(Object.assign(clientFor(async (query) => data(query)), { reservationRecoveryScope: scope }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Cannot identify backend.");
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry recovery storage" }));
    expect(await screen.findByRole("form", { name: "Reserve General" })).toBeInTheDocument();
  });

  it("fails closed when the client cannot identify its backend", async () => {
    const client = clientFor(async (query) => data(query));
    delete client.reservationRecoveryScope;
    mount(client);
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not identify the ticketing backend.");
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
  });

  it("ignores an old backend scope failure after switching clients", async () => {
    let rejectScope: (error: Error) => void = () => {};
    const first = Object.assign(clientFor(async (query) => data(query)), {
      reservationRecoveryScope: () => new Promise<string>((_, reject) => { rejectScope = reject; }),
    });
    const page = mount(first);
    await screen.findByText(/Checking reservation recovery/);
    page.rerender(<SharedTickets event={event} client={clientFor(async (query) => data(query))} />);
    expect(await screen.findByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    await act(async () => rejectScope(new Error("Previous backend failed.")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each([new Error("Storage unavailable."), "offline"])("does not submit when its recovery reference cannot be stored (%s)", async (failure) => {
    const user = userEvent.setup();
    const queries: string[] = [];
    const client = clientFor(async (query) => { queries.push(query); return data(query); });
    mount(client);
    const form = await fillReservation(user);
    const storage = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw failure;
    });
    try {
      await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Storage unavailable.");
      expect(queries.some((query) => query.includes("reserve_tickets"))).toBe(false);
    } finally {
      storage.mockRestore();
    }
  });

  it.each([new Error("Storage unavailable."), "offline"])("blocks reservations if recovery storage cannot be read (%s)", async (failure) => {
    const user = userEvent.setup();
    const storage = vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
      throw failure;
    });
    try {
      mount(clientFor(async (query) => data(query)));
      expect(await screen.findByRole("alert")).toHaveTextContent("Could not read the reservation recovery reference");
      expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
      storage.mockRestore();
      await user.click(screen.getByRole("button", { name: "Retry recovery storage" }));
      expect(screen.getByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    } finally {
      storage.mockRestore();
    }
  });

  it("warns about an invalid stored reference and lets the visitor clear it", async () => {
    const user = userEvent.setup();
    sessionStorage.setItem(reservationRecoveryKey(event.id, undefined, "test-backend"), "invalid");
    mount(clientFor(async (query) => data(query)));
    expect(await screen.findByRole("alert")).toHaveTextContent("saved reservation reference is invalid");
    expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
    expect(screen.getByText(/making another may create a duplicate/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Clear recovery reference" }));
    expect(screen.getByRole("form", { name: "Reserve General" })).toBeInTheDocument();
    expect(sessionStorage.length).toBe(0);
  });

  it.each([new Error("Storage unavailable."), "offline"])("reports a confirmed reservation if its reference cannot be cleared (%s)", async (failure) => {
    const user = userEvent.setup();
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_reservation_id" in args)) throw new Error("Missing id");
        return { reserve_tickets: [{ id: args.requested_reservation_id }] };
      }
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    const storage = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => {
      throw failure;
    });
    try {
      await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
      expect(await screen.findByRole("alert")).toHaveTextContent("Reservation recorded.");
      expect(screen.getByRole("alert")).toHaveTextContent("Could not clear the saved recovery reference");
      expect(sessionStorage.length).toBe(1);
      storage.mockRestore();
      await user.click(screen.getByRole("button", { name: "Clear recovery reference" }));
      expect(sessionStorage.length).toBe(0);
    } finally {
      storage.mockRestore();
    }
  });

  it.each([new Error("Storage unavailable."), "offline"])("reports a failed attempt to clear a recovery reference (%s)", async (failure) => {
    const user = userEvent.setup();
    const key = reservationRecoveryKey(event.id, undefined, "test-backend");
    sessionStorage.setItem(key, "invalid");
    mount(clientFor(async (query) => data(query)));
    await screen.findByText(/saved reservation reference is invalid/i);
    const storage = vi.spyOn(Storage.prototype, "removeItem").mockImplementation(() => { throw failure; });
    try {
      await user.click(screen.getByRole("button", { name: "Clear recovery reference" }));
      expect(screen.getByRole("alert")).toHaveTextContent("Could not clear the reservation recovery reference");
      expect(sessionStorage.getItem(key)).toBe("invalid");
      expect(screen.queryByRole("form", { name: "Reserve General" })).not.toBeInTheDocument();
    } finally {
      storage.mockRestore();
    }
  });

  it.each([
    ["Ticket type", "requested_type_id"],
    ["Name", "requested_name"],
    ["Email", "requested_email"],
  ])("reports backend rejection when recovered %s is missing from form data", async (label, key) => {
    const user = userEvent.setup();
    const reference = "11111111-2222-4333-8444-555555555555";
    sessionStorage.setItem(reservationRecoveryKey(event.id, undefined, "test-backend"), reference);
    let submitted: Record<string, unknown> | undefined;
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing mutation arguments.");
        submitted = { ...args };
        throw new Error("Original reservation details are required.");
      }
      return data(query);
    });
    mount(client);
    const form = await screen.findByRole("form", { name: "Recover reservation" });
    await user.selectOptions(within(form).getByLabelText("Ticket type"), "type");
    await user.type(within(form).getByLabelText("Name"), "Alice");
    await user.type(within(form).getByLabelText("Email"), "alice@example.test");
    within(form).getByLabelText(label).setAttribute("disabled", "");
    fireEvent.submit(form);
    expect(await screen.findByRole("alert")).toHaveTextContent("Original reservation details are required.");
    expect(submitted?.[key]).toBe("");
    expect(submitted?.requested_reservation_id).toBe(reference);
    expect(screen.queryByText(/reservation recorded/i)).not.toBeInTheDocument();
  });

  it("retains a recovery reference if the page closes before the response arrives", async () => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    let reference: unknown;
    const client = clientFor((query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_reservation_id" in args)) throw new Error("Missing id");
        reference = args.requested_reservation_id;
        return new Promise((resolve) => { finish = resolve; });
      }
      return Promise.resolve(data(query));
    });
    const page = mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    page.unmount();
    await act(async () => finish({ reserve_tickets: [{ id: reference }] }));
    mount(client);
    expect(await screen.findByRole("form", { name: "Recover reservation" })).toHaveTextContent(String(reference));
    expect(Object.values(sessionStorage)).toEqual([reference]);
  });

  it("allows correcting re-entered details without changing the saved reference", async () => {
    const user = userEvent.setup();
    const requests: Record<string, unknown>[] = [];
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing args");
        requests.push({ ...args });
        if (requests.length < 3) throw new Error("Could not confirm reservation.");
        return { reserve_tickets: [{ id: requests[0].requested_reservation_id }] };
      }
      return data(query);
    });
    const page = mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    await screen.findByRole("alert");
    page.unmount();
    mount(client);
    let recovery = await screen.findByRole("form", { name: "Recover reservation" });
    await user.selectOptions(within(recovery).getByLabelText("Ticket type"), "type");
    await user.type(within(recovery).getByLabelText("Name"), "Alice");
    await user.type(within(recovery).getByLabelText("Email"), "wrong@example.test");
    await user.clear(within(recovery).getByLabelText("Number of tickets"));
    await user.type(within(recovery).getByLabelText("Number of tickets"), "2");
    await user.click(within(recovery).getByRole("button", { name: "Retry reservation" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    await user.click(screen.getByRole("button", { name: "Edit recovery details" }));
    recovery = screen.getByRole("form", { name: "Recover reservation" });
    await user.selectOptions(within(recovery).getByLabelText("Ticket type"), "type");
    await user.type(within(recovery).getByLabelText("Name"), "Alice");
    await user.type(within(recovery).getByLabelText("Email"), "alice@example.test");
    await user.clear(within(recovery).getByLabelText("Number of tickets"));
    await user.type(within(recovery).getByLabelText("Number of tickets"), "2");
    await user.click(within(recovery).getByRole("button", { name: "Retry reservation" }));
    expect(await screen.findByText(/reservation recorded/i)).toBeInTheDocument();
    expect(requests[2]).toEqual(requests[0]);
  });

  it("does not expose a pending reservation reference after changing accounts", async () => {
    const user = userEvent.setup();
    const client = clientFor(async (query) => {
      if (query.includes("reserve_tickets")) throw new Error("Response lost.");
      return data(query);
    });
    const page = mount(client, promoter);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("may have succeeded");
    const reference = Object.values(sessionStorage)[0];
    page.rerender(<SharedTickets event={event} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    expect(screen.queryByText(String(reference))).not.toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Recover reservation" })).not.toBeInTheDocument();
  });

  it("does not display another account's private reservation data", async () => {
    let finish: (value: unknown) => void = () => {};
    const client = clientFor((query) => query.includes("TicketReservations")
      ? new Promise((resolve) => { finish = resolve; }) : Promise.resolve(data(query)));
    const page = mount(client, promoter);
    page.rerender(<SharedTickets event={event} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => finish({ ticket_reservations: [{
      id: "order", event_id: "event", ticket_type_id: "type", quantity: 1, unit_price_pence: 1200,
      total_pence: 1200, created_at: "2020-01-01T10:00:00Z",
      attendee_name: "Alice", attendee_email: "alice@example.test",
    }] }));
    expect(screen.queryByText(/alice@example.test/)).not.toBeInTheDocument();
  });

  it("keeps an uncertain reservation retry after ticket loading fails", async () => {
    const user = userEvent.setup();
    const requests: Record<string, unknown>[] = [];
    let failNextRead = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null) throw new Error("Missing args");
        requests.push({ ...args });
        if (requests.length === 1) {
          failNextRead = true;
          throw new Error("Reservation response lost.");
        }
        return { reserve_tickets: [{ id: requests[0].requested_reservation_id }] };
      }
      if (query.includes("TicketInventory") && failNextRead) {
        failNextRead = false;
        throw new Error("Inventory unavailable.");
      }
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText("Inventory unavailable.")).toBeInTheDocument();
    expect(screen.getByText(/reservation may have succeeded/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Retry ticket loading" }));
    await user.click(await screen.findByRole("button", { name: "Retry reservation" }));
    expect(await screen.findByText(/reservation recorded/i)).toBeInTheDocument();
    expect(requests[1]).toEqual(requests[0]);
  });

  it("reports a non-Error ticket read failure without showing inventory", async () => {
    mount(clientFor(async () => { throw "offline"; }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Could not load tickets.");
    expect(screen.queryByText("No ticket types yet.")).not.toBeInTheDocument();
  });

  it("ignores a failed ticket read after changing accounts", async () => {
    let reject: (reason: unknown) => void = () => {};
    const first = clientFor((query) => query.includes("TicketInventory")
      ? new Promise((_, fail) => { reject = fail; }) : Promise.resolve(data(query)));
    const next = clientFor(async (query) => data(query));
    const page = mount(first, promoter);
    page.rerender(<SharedTickets event={event} client={next} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => reject(new Error("Old inventory unavailable.")));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["success", "failure"])("ignores a stale access change after %s", async (outcome) => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    const client = clientFor((query) => query.includes("set_ticketing_access")
      ? new Promise((resolve, fail) => { finish = resolve; reject = fail; })
      : Promise.resolve(data(query)));
    const show = { ...event, venueId: "venue" };
    const page = render(<SharedTickets event={show} client={client} account={promoter} />);
    await user.click(await screen.findByRole("button", { name: "Grant ticketing access to venue" }));
    page.rerender(<SharedTickets event={show} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") finish({ set_ticketing_access: [{ event_id: event.id, profile_id: "venue", active: true }] });
      else reject(new Error("Old access change failed."));
    });
    expect(screen.queryByText("Ticketing access updated.")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it.each(["success", "failure"])("ignores a stale reservation after %s", async (outcome) => {
    const user = userEvent.setup();
    let finish: (value: unknown) => void = () => {};
    let reject: (reason: unknown) => void = () => {};
    let reservationId: unknown;
    const client = clientFor((query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_reservation_id" in args)) {
          throw new Error("Missing reservation id.");
        }
        reservationId = args.requested_reservation_id;
        return new Promise((resolve, fail) => { finish = resolve; reject = fail; });
      }
      return Promise.resolve(data(query));
    });
    const page = mount(client, promoter);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    page.rerender(<SharedTickets event={event} client={client} account={band} />);
    expect(await screen.findByText(/48 remaining/)).toBeInTheDocument();
    await act(async () => {
      if (outcome === "success") finish({ reserve_tickets: [{ id: reservationId }] });
      else reject(new Error("Old reservation failed."));
    });
    expect(screen.queryByText(/reservation recorded/i)).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Retry reservation" })).not.toBeInTheDocument();
  });

  it("keeps a successful reservation notice visible if the subsequent inventory refresh fails", async () => {
    const user = userEvent.setup();
    let reserved = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("reserve_tickets")) {
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_reservation_id" in args)) {
          throw new Error("Missing reservation id.");
        }
        reserved = true;
        return { reserve_tickets: [{ id: args.requested_reservation_id }] };
      }
      if (reserved && query.includes("TicketInventory")) throw new Error("Inventory unavailable.");
      return data(query);
    });
    mount(client);
    const form = await fillReservation(user);
    await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    expect(await screen.findByText("Inventory unavailable.")).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent(/reservation recorded.*no payment/i);
  });

  it.each([
    ["access", "Could not update ticketing access."],
    ["type", "Could not create ticket type."],
    ["reservation", "Reservation request failed."],
  ] as const)("warns about an uncertain %s operation after a non-Error failure", async (operation, message) => {
    const user = userEvent.setup();
    const mutations = { access: "set_ticketing_access", type: "create_ticket_type", reservation: "reserve_tickets" };
    const client = clientFor(async (query) => {
      if (query.includes(mutations[operation])) throw "offline";
      return data(query);
    });
    render(<SharedTickets event={{ ...event, venueId: "venue" }} client={client} account={promoter} />);
    if (operation === "access") {
      await user.click(await screen.findByRole("button", { name: "Grant ticketing access to venue" }));
    } else if (operation === "type") {
      const form = await screen.findByRole("form", { name: "Create ticket type" });
      await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
      await user.type(within(form).getByLabelText("Price (£)"), "10");
      await user.type(within(form).getByLabelText("Quantity available"), "20");
      await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    } else {
      const form = await fillReservation(user);
      await user.click(within(form).getByRole("button", { name: "Reserve tickets" }));
    }
    expect(await screen.findByRole("alert")).toHaveTextContent(message);
    expect(screen.getByRole("alert")).toHaveTextContent("may have succeeded");
  });
});
