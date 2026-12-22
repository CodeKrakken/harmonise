import { isObject } from "../../shared.functions";
import type { HasuraClient } from "./hasuraClient";

type TicketInventory = {
  id: string;
  eventId: string;
  name: string;
  description: string;
  pricePence: number;
  quantity: number;
  reservedQuantity: number;
  remaining: number;
};
type TicketReceipt = {
  id: string;
  eventId: string;
  ticketTypeId: string;
  quantity: number;
  unitPricePence: number;
  totalPence: number;
  createdAt: string;
};
type SharedTicketReservation = TicketReceipt & {
  attendeeName: string | null;
  attendeeEmail: string | null;
};
type TicketingGrant = { eventId: string; profileId: string; active: boolean };

const INVALID = "Hasura returned invalid ticket data.";
const UNCERTAIN = "Hasura returned an invalid ticket response. " +
  "The change may have succeeded; check shared data before retrying.";
const RECEIPT_FIELDS = "id event_id ticket_type_id quantity unit_price_pence total_pence created_at";

function record(value: unknown): Record<string, unknown> {
  if (!isObject(value) || Array.isArray(value)) throw new Error(INVALID);
  return value;
}
function text(value: unknown): string {
  if (typeof value !== "string" || !value.trim()) throw new Error(INVALID);
  return value;
}
function integer(value: unknown, minimum = 0): number {
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  if (typeof parsed !== "number" || !Number.isSafeInteger(parsed) || parsed < minimum) {
    throw new Error(INVALID);
  }
  return parsed;
}
function list(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw new Error(INVALID);
  return value;
}
function receiptFromRow(value: unknown): TicketReceipt {
  const row = record(value);
  const quantity = integer(row.quantity, 1);
  const unitPricePence = integer(row.unit_price_pence);
  const totalPence = integer(row.total_pence);
  const createdAt = text(row.created_at);
  if (!Number.isFinite(Date.parse(createdAt)) || quantity * unitPricePence !== totalPence) {
    throw new Error(INVALID);
  }
  return {
    id: text(row.id), eventId: text(row.event_id), ticketTypeId: text(row.ticket_type_id),
    quantity, unitPricePence, totalPence, createdAt,
  };
}

function createSharedTicketStore(client: HasuraClient, options: { testOnly?: boolean } = {}) {
  async function getGrants(eventId: string): Promise<TicketingGrant[]> {
    const response = record(await client.request<unknown>(`
      query TicketingGrants($eventId: uuid!) {
        ticketing_grants(where: {event_id: {_eq: $eventId}}) { event_id profile_id active }
      }
    `, { eventId }));
    const seen = new Set<string>();
    return list(response.ticketing_grants).map((value) => {
      const row = record(value);
      const profileId = text(row.profile_id);
      if (row.event_id !== eventId || typeof row.active !== "boolean" || seen.has(profileId)) {
        throw new Error(INVALID);
      }
      seen.add(profileId);
      return { eventId, profileId, active: row.active };
    });
  }

  async function setAccess(eventId: string, profileId: string, active: boolean): Promise<void> {
    if (options.testOnly) {
      throw new Error("Ticketing access changes are not supported in controlled test mode.");
    }
    const response = await client.request<unknown>(`
      mutation set_ticketing_access($args: set_ticketing_access_args!) {
        set_ticketing_access(args: $args) { event_id profile_id active }
      }
    `, { args: { requested_event_id: eventId, requested_profile_id: profileId, requested_active: active } });
    if (!isObject(response) || !Array.isArray(response.set_ticketing_access) ||
      response.set_ticketing_access.length !== 1 || !isObject(response.set_ticketing_access[0]) ||
      response.set_ticketing_access[0].event_id !== eventId ||
      response.set_ticketing_access[0].profile_id !== profileId ||
      response.set_ticketing_access[0].active !== active) throw new Error(UNCERTAIN);
  }

  async function getInventory(eventId: string): Promise<TicketInventory[]> {
    const response = record(await client.request<unknown>(`
      query TicketInventory($eventId: uuid!) {
        ticket_types(where: {event_id: {_eq: $eventId}}, order_by: {name: asc}) {
          id event_id name description price_pence quantity
        }
        ticket_availability(where: {event_id: {_eq: $eventId}}) {
          ticket_type_id event_id reserved_quantity remaining
        }
      }
    `, { eventId }));
    const types = list(response.ticket_types);
    const availability = list(response.ticket_availability).map(record);
    if (types.length !== availability.length) throw new Error(INVALID);
    const seen = new Set<string>();
    return types.map((value) => {
      const row = record(value);
      const id = text(row.id);
      if (typeof row.description !== "string") throw new Error(INVALID);
      const matches = availability.filter((item) => item.ticket_type_id === id);
      if (row.event_id !== eventId || seen.has(id) || matches.length !== 1 ||
        matches[0].event_id !== eventId) throw new Error(INVALID);
      seen.add(id);
      const quantity = integer(row.quantity, 1);
      const reservedQuantity = integer(matches[0].reserved_quantity);
      const remaining = integer(matches[0].remaining);
      if (reservedQuantity + remaining > quantity) throw new Error(INVALID);
      return {
        id, eventId, name: text(row.name),
        description: row.description,
        pricePence: integer(row.price_pence),
        quantity, reservedQuantity, remaining,
      };
    });
  }

  async function getReservations(eventId: string): Promise<SharedTicketReservation[]> {
    const response = record(await client.request<unknown>(`
      query TicketReservations($eventId: uuid!) {
        ticket_reservations(where: {event_id: {_eq: $eventId}}, order_by: {created_at: desc}) {
          ${RECEIPT_FIELDS} attendee_name attendee_email
        }
      }
    `, { eventId }));
    return list(response.ticket_reservations).map((value) => {
      const row = record(value);
      const receipt = receiptFromRow(row);
      if (receipt.eventId !== eventId) {
        throw new Error(INVALID);
      }
      if (row.attendee_name === null && row.attendee_email === null) {
        return { ...receipt, attendeeName: null, attendeeEmail: null };
      }
      const attendeeEmail = text(row.attendee_email);
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(attendeeEmail)) throw new Error(INVALID);
      return { ...receipt, attendeeName: text(row.attendee_name), attendeeEmail };
    });
  }

  async function createType(
    id: string, eventId: string, name: string, pricePence: number, quantity: number, description = "",
  ): Promise<void> {
    const operation = options.testOnly ? "test_create_ticket_type" : "create_ticket_type";
    const response = await client.request<unknown>(`
      mutation create_ticket_type($args: ${operation}_args!) {
        ${options.testOnly ? "create_ticket_type: " : ""}${operation}(args: $args) { id }
      }
    `, { args: { requested_type_id: id, requested_event_id: eventId,
      ticket_name: name, ticket_price: pricePence, ticket_quantity: quantity,
      ticket_description: description.trim() } });
    if (!isObject(response) || !Array.isArray(response.create_ticket_type) ||
      response.create_ticket_type.length !== 1 || !isObject(response.create_ticket_type[0]) ||
      typeof response.create_ticket_type[0].id !== "string" ||
      response.create_ticket_type[0].id.toLowerCase() !== id.toLowerCase()) {
      throw new Error(UNCERTAIN);
    }
  }

  async function reserve(
    id: string, ticketTypeId: string, quantity: number, name: string, email: string,
  ): Promise<{ id: string }> {
    const operation = options.testOnly ? "test_reserve_tickets" : "reserve_tickets";
    const response = await client.request<unknown>(`
      mutation reserve_tickets($args: ${operation}_args!) {
        ${options.testOnly ? "reserve_tickets: " : ""}${operation}(args: $args) { id }
      }
    `, { args: { requested_reservation_id: id, requested_type_id: ticketTypeId,
      requested_quantity: quantity, requested_name: name, requested_email: email } });
    if (!isObject(response) || !Array.isArray(response.reserve_tickets) ||
      response.reserve_tickets.length !== 1 || !isObject(response.reserve_tickets[0]) ||
      typeof response.reserve_tickets[0].id !== "string" ||
      response.reserve_tickets[0].id.toLowerCase() !== id.toLowerCase()) {
      throw new Error(UNCERTAIN);
    }
    return { id: response.reserve_tickets[0].id };
  }

  return { getInventory, getReservations, getGrants, setAccess, createType, reserve };
}

export { createSharedTicketStore };
export type { SharedTicketReservation, TicketInventory, TicketingGrant };
