import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { LiveEvent } from "../../../shared.types";
import { createTicketOrderStore } from "./ticketOrderStore";

const event: LiveEvent = {
  id: "event-1",
  promoterId: "promoter-1",
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 2,
  status: "open",
  slots: [],
};

function reservation(quantity: number) {
  return {
    event,
    attendeeName: "  Alex Guest  ",
    attendeeEmail: "  Alex@Example.com ",
    quantity,
  };
}

describe("TicketOrderStore", () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it("persists a normalized reservation and tracks capacity", () => {
    const store = createTicketOrderStore(localStorage);

    expect(store.getAll()).toEqual([]);
    const order = store.reserve(reservation(2));

    expect(order).toMatchObject({
      eventId: event.id,
      eventTitle: event.title,
      attendeeName: "Alex Guest",
      attendeeEmail: "alex@example.com",
      quantity: 2,
      unitPricePence: 1200,
      totalPence: 2400,
    });

    expect(Date.parse(order.createdAt)).not.toBeNaN();
    expect(store.getForEvent(event.id)).toEqual([order]);
    expect(store.getReservedQuantity(event.id)).toBe(2);
    expect(JSON.parse(
      localStorage.getItem("live-music-ticket-orders") ?? "[]",
    )).toEqual([order]);
  });

  it("removes identifying details at 28 days after event start and preserves totals", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-03-14T18:59:59.999Z"));
      const store = createTicketOrderStore(localStorage);
      const order = { id: "order", eventId: event.id, eventTitle: event.title,
        attendeeName: "Alex", attendeeEmail: "alex@example.com", quantity: 2,
        unitPricePence: 1200, totalPence: 2400, createdAt: "2027-02-01T10:00:00Z" };
      localStorage.setItem("live-music-ticket-orders", JSON.stringify([order]));
      expect(store.purgeExpiredAttendeeDetails([event])).toEqual({ unmatchedOrders: 0, removedOrders: 0 });
      expect(store.getAll()[0].attendeeName).toBe("Alex");
      vi.setSystemTime(new Date("2027-03-14T19:00:00Z"));
      expect(store.purgeExpiredAttendeeDetails([event])).toEqual({ unmatchedOrders: 0, removedOrders: 1 });
      expect(store.getAll()).toEqual([{ ...order, attendeeName: null, attendeeEmail: null }]);
      expect(store.getReservedQuantity(event.id)).toBe(2);
      expect(JSON.parse(localStorage.getItem("live-music-ticket-orders") ?? "[]")[0].attendeeEmail)
        .toBeNull();
      expect(store.purgeExpiredAttendeeDetails([])).toEqual({ unmatchedOrders: 0, removedOrders: 0 });
      expect(store.getAll()).toEqual([{ ...order, attendeeName: null, attendeeEmail: null }]);
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports reservations whose event cannot be found instead of guessing its retention deadline", () => {
    const store = createTicketOrderStore(localStorage);
    const order = { id: "order", eventId: "missing", eventTitle: "Unknown",
      attendeeName: "Alex", attendeeEmail: "alex@example.com", quantity: 1,
      unitPricePence: 100, totalPence: 100, createdAt: "2020-01-01T10:00:00Z" };
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([order]));
    expect(store.purgeExpiredAttendeeDetails([])).toEqual({ unmatchedOrders: 1, removedOrders: 0 });
    expect(store.getAll()).toEqual([order]);
  });

  it("rejects orders that exceed remaining event capacity", () => {
    const store = createTicketOrderStore(localStorage);
    expect(() => store.reserve(reservation(3)))
      .toThrow("Only 2 tickets remain.");

    store.reserve(reservation(1));

    expect(() => store.reserve(reservation(2)))
      .toThrow("Only 1 ticket remains.");

    store.reserve(reservation(1));
    expect(() => store.reserve(reservation(1)))
      .toThrow("This event is sold out.");
    expect(store.getReservedQuantity(event.id)).toBe(2);
  });

  it("rejects non-positive and fractional ticket quantities", () => {
    const store = createTicketOrderStore(localStorage);

    expect(() => store.reserve(reservation(0)))
      .toThrow("Ticket quantity must be a positive whole number.");
    expect(() => store.reserve(reservation(1.5)))
      .toThrow("Ticket quantity must be a positive whole number.");
  });

  it("limits each reservation and each email per event to four tickets", () => {
    const store = createTicketOrderStore(localStorage);
    const largeEvent = { ...event, capacity: 20 };
    const request = { ...reservation(3), event: largeEvent };
    expect(() => store.reserve({ ...request, quantity: 5 })).toThrow("four");
    store.reserve(request);
    expect(() => store.reserve({ ...request, quantity: 2, attendeeEmail: "ALEX@example.com" }))
      .toThrow("four");
    store.reserve({ ...request, quantity: 1 });
    expect(() => store.reserve({ ...request, quantity: 1 })).toThrow("four");
    expect(() => store.reserve({ ...request, quantity: 1, attendeeEmail: "other@example.com" }))
      .not.toThrow();
    expect(() => store.reserve({ ...request, quantity: 1, event: { ...largeEvent, id: "another" } }))
      .not.toThrow();
  });

  it("requires a name and a valid email address", () => {
    const store = createTicketOrderStore(localStorage);

    expect(() => store.reserve({
      ...reservation(1),
      attendeeName: " ",
    })).toThrow("Enter your name and a valid email address.");
    expect(() => store.reserve({
      ...reservation(1),
      attendeeEmail: "not-an-email",
    })).toThrow("Enter your name and a valid email address.");
  });

  it("accepts free events while rejecting closed and past events", () => {
    const store = createTicketOrderStore(localStorage);

    const freeOrder = store.reserve({
      ...reservation(1),
      event: { ...event, ticketPricePence: 0 },
    });
    expect(freeOrder.totalPence).toBe(0);

    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, status: "cancelled" },
    })).toThrow("Tickets are not available for this event.");

    expect(() => store.reserve({
      ...reservation(1),
      event: {
        ...event,
        startsAt: "2026-01-01T19:00:00.000Z",
      },
    })).toThrow("Ticket reservations are closed for this event.");
    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, startsAt: "not-a-date" },
    })).toThrow("Ticket reservations are closed for this event.");
  });

  it("rejects invalid event capacity and ticket price", () => {
    const store = createTicketOrderStore(localStorage);

    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, capacity: 0 },
    })).toThrow("Event capacity must be positive.");
    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, capacity: 1.5 },
    })).toThrow("Event capacity must be positive.");
    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, ticketPricePence: -1 },
    })).toThrow("Ticket price is invalid.");
    expect(() => store.reserve({
      ...reservation(1),
      event: { ...event, ticketPricePence: 12.5 },
    })).toThrow("Ticket price is invalid.");
  });

  it("rejects malformed stored ticket orders", () => {
    const store = createTicketOrderStore(localStorage);
    localStorage.setItem("live-music-ticket-orders", "[{}]");

    expect(() => store.getAll())
      .toThrow("Stored ticket orders are invalid.");

    localStorage.setItem(
      "live-music-ticket-orders",
      JSON.stringify([null]),
    );
    expect(() => store.getAll())
      .toThrow("Stored ticket orders are invalid.");

    localStorage.setItem(
      "live-music-ticket-orders",
      JSON.stringify({}),
    );
    expect(() => store.getAll())
      .toThrow("Stored ticket orders are invalid.");
  });

  it("reports invalid ticket-order JSON explicitly", () => {
    const store = createTicketOrderStore(localStorage);
    localStorage.setItem("live-music-ticket-orders", "{bad");

    expect(() => store.getAll())
      .toThrow("Stored ticket orders are invalid.");
  });
});
