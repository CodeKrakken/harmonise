import { act, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import type { LiveEvent, LocalAccount } from "../../../shared.types";
import { SharedTickets } from "./SharedTickets";

const event: LiveEvent = {
  id: "event", promoterId: "promoter", title: "Future show", description: "Live",
  startsAt: "2100-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
  capacity: 100, status: "open", slots: [],
};
const promoter: LocalAccount = { id: "promoter", username: "Promoter", email: "p@example.test", accountType: "promoter" };
const band: LocalAccount = { id: "band", username: "Band", email: "b@example.test", accountType: "band" };
const type = { id: "type", event_id: "event", name: "General", price_pence: 1200, quantity: 50 };
const availability = { ticket_type_id: "type", event_id: "event", reserved_quantity: 2, remaining: 48 };

function clientFor(handler: (query: string, variables?: Record<string, unknown>) => Promise<unknown>): HasuraClient {
  return { request: async <T,>(query: string, variables?: Record<string, unknown>) =>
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

  it("lets a promoter create a ticket type and view private reservations", async () => {
    const user = userEvent.setup();
    let created = false;
    const client = clientFor(async (query, variables) => {
      if (query.includes("create_ticket_type")) {
        created = true;
        const args = variables?.args;
        if (typeof args !== "object" || args === null || !("requested_type_id" in args)) throw new Error("Missing id");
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
    const form = screen.getByRole("form", { name: "Create ticket type" });
    await user.type(within(form).getByLabelText("Ticket name"), "Early bird");
    await user.type(within(form).getByLabelText("Price (£)"), "10");
    await user.type(within(form).getByLabelText("Quantity available"), "20");
    await user.click(within(form).getByRole("button", { name: "Create ticket type" }));
    expect(created).toBe(true);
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
});
