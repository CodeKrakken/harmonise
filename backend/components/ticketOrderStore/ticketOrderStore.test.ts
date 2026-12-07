import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import type { LiveEvent, LocalAccount } from "../../../shared.types";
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
const promoter: LocalAccount = {
  id: "promoter-1", username: "Promoter", email: "promoter@example.test", accountType: "promoter",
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

  it("adds ticket types while retaining the existing general admission and legacy orders", () => {
    const store = createTicketOrderStore(localStorage);
    const show = { ...event, capacity: 5 };
    const legacy = store.reserve({ ...reservation(1), event: show });
    const type = store.createType({ event: show, promoter, name: "  Early bird  ", pricePence: 700, quantity: 2 });
    expect(store.getTypesForEvent(show.id)).toEqual([type]);
    expect(type).toMatchObject({ eventId: show.id, name: "Early bird", pricePence: 700, quantity: 2 });
    const order = store.reserve({ ...reservation(2), event: show, ticketTypeId: type.id });
    expect(order).toMatchObject({ ticketTypeId: type.id, ticketTypeName: "Early bird",
      quantity: 2, unitPricePence: 700, totalPence: 1400 });
    expect(store.getForEvent(show.id)).toEqual([legacy, order]);
    expect(() => store.reserve({ ...reservation(1), event: show, ticketTypeId: type.id,
      attendeeEmail: "other@example.test" }))
      .toThrow("This ticket type is sold out.");
    expect(store.reserve({ ...reservation(1), event: show }).unitPricePence).toBe(1200);
    expect(createTicketOrderStore(localStorage).getTypesForEvent(show.id)).toEqual([type]);
  });

  it("normalizes and stores optional ticket descriptions", () => {
    const type = createTicketOrderStore(localStorage).createType({
      event, promoter, name: "Standing", description: "  Front standing area  ",
      pricePence: 1500, quantity: 10,
    });
    expect(type.description).toBe("Front standing area");
    expect(createTicketOrderStore(localStorage).getTypesForEvent(event.id)).toEqual([type]);
  });

  it("shares capacity and the per-email limit across ticket types", () => {
    const store = createTicketOrderStore(localStorage);
    const show = { ...event, capacity: 5 };
    const type = store.createType({ event: show, promoter, name: "Early", pricePence: 700, quantity: 5 });
    store.reserve({ ...reservation(3), event: show, ticketTypeId: type.id });
    expect(() => store.reserve({ ...reservation(2), event: show })).toThrow("four");
    store.reserve({ ...reservation(2), event: show, attendeeEmail: "other@example.test" });
    expect(() => store.reserve({ ...reservation(1), event: show, ticketTypeId: type.id,
      attendeeEmail: "third@example.test" })).toThrow("sold out");
  });

  it("only lets the event promoter add valid types and rejects wrong-event reservations", () => {
    const store = createTicketOrderStore(localStorage);
    const request = { event, promoter, name: "Early", pricePence: 700, quantity: 1 };
    expect(() => store.createType({ ...request, promoter: { ...promoter, id: "other" } })).toThrow("promoter");
    expect(() => store.createType({ ...request, promoter: { ...promoter, accountType: "band" } })).toThrow("promoter");
    expect(() => store.createType({ ...request, name: " " })).toThrow("ticket name");
    expect(() => store.createType({ ...request, pricePence: -1 })).toThrow("price");
    expect(() => store.createType({ ...request, pricePence: 0.5 })).toThrow("price");
    expect(() => store.createType({ ...request, quantity: 0 })).toThrow("quantity");
    expect(() => store.createType({ ...request, quantity: 1.5 })).toThrow("quantity");
    expect(() => store.createType({ ...request, event: { ...event, status: "completed" } }))
      .toThrow("upcoming open event");
    const type = store.createType(request);
    expect(() => store.reserve({ ...reservation(1), event: { ...event, id: "other" }, ticketTypeId: type.id }))
      .toThrow("Ticket type not found");
  });

  it("reports corrupt ticket type storage rather than treating it as empty", () => {
    const store = createTicketOrderStore(localStorage);
    for (const value of ["{bad", "[{}]", "null"]) {
      localStorage.setItem("live-music-ticket-types", value);
      expect(() => store.getTypesForEvent(event.id)).toThrow("Stored ticket types are invalid.");
      expect(() => store.createType({ event, promoter, name: "Early", pricePence: 700, quantity: 1 }))
        .toThrow("Stored ticket types are invalid.");
      expect(() => store.reserve(reservation(1))).toThrow("Stored ticket types are invalid.");
    }
  });

  it("applies the selected type's quantity before the shared event capacity", () => {
    const store = createTicketOrderStore(localStorage);
    const show = { ...event, capacity: 10 };
    const type = store.createType({ event: show, promoter, name: "Early", pricePence: 0, quantity: 3 });
    store.reserve({ ...reservation(2), event: show, ticketTypeId: type.id });
    expect(() => store.reserve({ ...reservation(2), event: show, ticketTypeId: type.id,
      attendeeEmail: "other@example.test" })).toThrow("Only 1 ticket remains.");
  });

  it("preserves ticket type and totals when attendee details expire", () => {
    const store = createTicketOrderStore(localStorage);
    const type = store.createType({ event, promoter, name: "Early", pricePence: 700, quantity: 2 });
    const order = store.reserve({ ...reservation(1), ticketTypeId: type.id });
    const past = { ...event, startsAt: "2000-01-01T00:00:00Z" };
    expect(store.purgeExpiredAttendeeDetails([past])).toEqual({ unmatchedOrders: 0, removedOrders: 1 });
    expect(store.getAll()).toEqual([{ ...order, attendeeName: null, attendeeEmail: null }]);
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
