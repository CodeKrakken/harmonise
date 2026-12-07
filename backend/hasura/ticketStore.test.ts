import { describe, expect, it, vi } from "vitest";
import type { HasuraClient } from "./hasuraClient";
import { createSharedTicketStore } from "./ticketStore";

const ticketType = { id: "type", event_id: "event", name: "General", description: "Standing room",
  price_pence: 1200, quantity: 50 };
const availability = { ticket_type_id: "type", event_id: "event", reserved_quantity: "2", remaining: "48" };
const receipt = {
  id: "order", event_id: "event", ticket_type_id: "type", quantity: 2,
  unit_price_pence: 1200, total_pence: "2400", created_at: "2020-01-01T10:00:00Z",
};
function clientFor(response: unknown) {
  const request = vi.fn(async (_query: string, _variables?: Record<string, unknown>) => response);
  const client: HasuraClient = {
    request: async <T,>(query: string, variables?: Record<string, unknown>) =>
      await request(query, variables) as T,
  };
  return { client, request };
}

describe("shared ticket store", () => {
  it("reads ticket types and capacity-limited availability for an event", async () => {
    const { client, request } = clientFor({ ticket_types: [ticketType], ticket_availability: [availability] });
    await expect(createSharedTicketStore(client).getInventory("event")).resolves.toEqual([{
      id: "type", eventId: "event", name: "General", description: "Standing room",
      pricePence: 1200, quantity: 50,
      reservedQuantity: 2, remaining: 48,
    }]);
    expect(request.mock.calls[0][1]).toEqual({ eventId: "event" });
  });

  it("rejects mismatched, missing, duplicate and invalid inventory data", async () => {
    for (const data of [
      null, { ticket_types: null, ticket_availability: [] },
      { ticket_types: [ticketType], ticket_availability: [] },
      { ticket_types: [ticketType], ticket_availability: [availability, availability] },
      { ticket_types: [ticketType, ticketType], ticket_availability: [availability] },
      { ticket_types: [{ ...ticketType, event_id: "other" }], ticket_availability: [availability] },
      { ticket_types: [{ ...ticketType, description: undefined }], ticket_availability: [availability] },
      { ticket_types: [{ ...ticketType, description: null }], ticket_availability: [availability] },
      { ticket_types: [ticketType], ticket_availability: [{ ...availability, event_id: "other" }] },
      { ticket_types: [ticketType], ticket_availability: [{ ...availability, remaining: 51 }] },
      { ticket_types: [{ ...ticketType, price_pence: -1 }], ticket_availability: [availability] },
    ]) await expect(createSharedTicketStore(clientFor(data).client).getInventory("event"))
      .rejects.toThrow("invalid ticket data");
  });

  it("reads promoter-only reservations and validates totals", async () => {
    const { client, request } = clientFor({ ticket_reservations: [{
      ...receipt, attendee_name: "Alice", attendee_email: "alice@example.test",
    }] });
    await expect(createSharedTicketStore(client).getReservations("event")).resolves.toEqual([{
      id: "order", eventId: "event", ticketTypeId: "type", attendeeName: "Alice",
      attendeeEmail: "alice@example.test", quantity: 2, unitPricePence: 1200,
      totalPence: 2400, createdAt: "2020-01-01T10:00:00Z",
    }]);
    expect(request.mock.calls[0][1]).toEqual({ eventId: "event" });
    const invalid = clientFor({ ticket_reservations: [{ ...receipt, attendee_name: "Alice",
      attendee_email: "alice@example.test", total_pence: "1" }] });
    await expect(createSharedTicketStore(invalid.client).getReservations("event"))
      .rejects.toThrow("invalid ticket data");
    await expect(createSharedTicketStore(clientFor({ ticket_reservations: null }).client)
      .getReservations("event")).rejects.toThrow("invalid ticket data");
  });

  it("retains reservation totals when attendee details have been anonymised", async () => {
    const client = clientFor({ ticket_reservations: [{ ...receipt, attendee_name: null, attendee_email: null }] }).client;
    await expect(createSharedTicketStore(client).getReservations("event"))
      .resolves.toMatchObject([{ quantity: 2, totalPence: 2400, attendeeName: null, attendeeEmail: null }]);
    const invalid = clientFor({ ticket_reservations: [{ ...receipt, attendee_name: null,
      attendee_email: "alice@example.test" }] }).client;
    await expect(createSharedTicketStore(invalid).getReservations("event")).rejects.toThrow("invalid ticket data");
  });

  it("rejects malformed attendee emails returned in reservation data", async () => {
    const client = clientFor({ ticket_reservations: [{
      ...receipt, attendee_name: "Alice", attendee_email: "not-an-email",
    }] }).client;
    await expect(createSharedTicketStore(client).getReservations("event")).rejects.toThrow("invalid ticket data");
  });

  it("rejects reservations returned for a different event", async () => {
    const client = clientFor({ ticket_reservations: [{
      ...receipt, event_id: "another-event", attendee_name: "Alice", attendee_email: "alice@example.test",
    }] }).client;
    await expect(createSharedTicketStore(client).getReservations("event")).rejects.toThrow("invalid ticket data");
  });

  it("reads event-scoped grants and sets access with a validated response", async () => {
    const read = clientFor({ ticketing_grants: [{ event_id: "event", profile_id: "band", active: true }] });
    await expect(createSharedTicketStore(read.client).getGrants("event"))
      .resolves.toEqual([{ eventId: "event", profileId: "band", active: true }]);
    await expect(createSharedTicketStore(clientFor({ ticketing_grants: [
      { event_id: "other", profile_id: "band", active: true },
    ] }).client).getGrants("event")).rejects.toThrow("invalid ticket data");
    const write = clientFor({ set_ticketing_access: [{ event_id: "event", profile_id: "band", active: true }] });
    await createSharedTicketStore(write.client).setAccess("event", "band", true);
    expect(write.request.mock.calls[0][1]).toEqual({ args: {
      requested_event_id: "event", requested_profile_id: "band", requested_active: true,
    } });
    await expect(createSharedTicketStore(clientFor({ set_ticketing_access: [] }).client)
      .setAccess("event", "band", true)).rejects.toThrow("may have succeeded");
  });

  it("creates a type with a caller-generated identifier and reports uncertain responses", async () => {
    const { client, request } = clientFor({ create_ticket_type: [{ id: "type" }] });
    await createSharedTicketStore(client).createType("type", "event", "General", 1200, 50, "Advance entry");
    expect(request.mock.calls[0][1]).toEqual({ args: {
      requested_type_id: "type", requested_event_id: "event", ticket_name: "General",
      ticket_price: 1200, ticket_quantity: 50, ticket_description: "Advance entry",
    } });
    await expect(createSharedTicketStore(clientFor({ create_ticket_type: [] }).client)
      .createType("type", "event", "General", 1200, 50)).rejects.toThrow("may have succeeded");
  });

  it("reserves using an idempotency identifier and validates the receipt", async () => {
    const { client, request } = clientFor({ reserve_tickets: [{ id: "order" }] });
    await expect(createSharedTicketStore(client).reserve("order", "type", 2, "Alice", "alice@example.test"))
      .resolves.toEqual({ id: "order" });
    expect(request.mock.calls[0][1]).toEqual({ args: {
      requested_reservation_id: "order", requested_type_id: "type", requested_quantity: 2,
      requested_name: "Alice", requested_email: "alice@example.test",
    } });
    for (const result of [[], [{ id: "other" }], [{ id: "" }], null]) {
      await expect(createSharedTicketStore(clientFor({ reserve_tickets: result }).client)
        .reserve("order", "type", 2, "Alice", "alice@example.test"))
        .rejects.toThrow("may have succeeded");
    }
  });
});
