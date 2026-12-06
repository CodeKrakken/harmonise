import type {
  LiveEvent,
  TicketOrder,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-ticket-orders";

type TicketOrderStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type TicketReservation = {
  event: LiveEvent;
  attendeeName: string;
  attendeeEmail: string;
  quantity: number;
};

type TicketOrderStore = {
  getAll: () => TicketOrder[];
  getForEvent: (eventId: string) => TicketOrder[];
  getReservedQuantity: (eventId: string) => number;
  reserve: (reservation: TicketReservation) => TicketOrder;
  purgeExpiredAttendeeDetails: (events: LiveEvent[]) => { unmatchedOrders: number; removedOrders: number };
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value))
  );
}

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function isTicketOrder(value: unknown): value is TicketOrder {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    value.id.length > 0 &&
    typeof value.eventId === "string" &&
    typeof value.eventTitle === "string" &&
    ((typeof value.attendeeName === "string" &&
      value.attendeeName.trim().length > 0 &&
      typeof value.attendeeEmail === "string" &&
      isEmail(value.attendeeEmail)) ||
      (value.attendeeName === null && value.attendeeEmail === null)) &&
    typeof value.quantity === "number" &&
    Number.isInteger(value.quantity) &&
    value.quantity > 0 &&
    typeof value.unitPricePence === "number" &&
    Number.isInteger(value.unitPricePence) &&
    value.unitPricePence >= 0 &&
    typeof value.totalPence === "number" &&
    Number.isInteger(value.totalPence) &&
    value.totalPence === value.quantity * value.unitPricePence &&
    isTimestamp(value.createdAt)
  );
}

function readOrders(
  storage: TicketOrderStorage,
): TicketOrder[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored ticket orders are invalid.",
      { cause: error },
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isTicketOrder)
  ) {
    throw new Error("Stored ticket orders are invalid.");
  }

  return parsed;
}

function createTicketOrderStore(
  storage: TicketOrderStorage,
): TicketOrderStore {
  function getAll(): TicketOrder[] {
    return readOrders(storage);
  }

  function getForEvent(eventId: string): TicketOrder[] {
    return getAll().filter(
      (order) => order.eventId === eventId,
    );
  }

  function getReservedQuantity(eventId: string): number {
    return getForEvent(eventId).reduce(
      (total, order) => total + order.quantity,
      0,
    );
  }

  function purgeExpiredAttendeeDetails(events: LiveEvent[]): { unmatchedOrders: number; removedOrders: number } {
    let unmatchedOrders = 0;
    let removedOrders = 0;
    const orders = getAll().map((order): TicketOrder => {
      if (order.attendeeName === null) return order;
      const matches = events.filter((event) => event.id === order.eventId);
      if (matches.length !== 1 || !Number.isFinite(Date.parse(matches[0].startsAt))) {
        unmatchedOrders += 1;
        return order;
      }
      if (Date.parse(matches[0].startsAt) + 28 * 24 * 60 * 60 * 1000 <= Date.now()) {
        removedOrders += 1;
        return { ...order, attendeeName: null, attendeeEmail: null };
      }
      return order;
    });
    if (removedOrders > 0) storage.setItem(STORAGE_KEY, JSON.stringify(orders));
    return { unmatchedOrders, removedOrders };
  }

  function reserve({
    event,
    attendeeName,
    attendeeEmail,
    quantity,
  }: TicketReservation): TicketOrder {
    if (event.status !== "open") {
      throw new Error(
        "Tickets are not available for this event.",
      );
    }

    const startsAt = Date.parse(event.startsAt);
    if (!Number.isFinite(startsAt) || startsAt <= Date.now()) {
      throw new Error(
        "Ticket reservations are closed for this event.",
      );
    }

    if (
      !Number.isInteger(event.capacity) ||
      event.capacity <= 0
    ) {
      throw new Error("Event capacity must be positive.");
    }

    if (
      !Number.isInteger(event.ticketPricePence) ||
      event.ticketPricePence < 0
    ) {
      throw new Error("Ticket price is invalid.");
    }

    if (!Number.isInteger(quantity) || quantity <= 0) {
      throw new Error(
        "Ticket quantity must be a positive whole number.",
      );
    }

    const normalizedName = attendeeName.trim();
    const normalizedEmail = attendeeEmail.trim().toLowerCase();
    if (
      !normalizedName ||
      !isEmail(normalizedEmail)
    ) {
      throw new Error(
        "Enter your name and a valid email address.",
      );
    }

    const orders = getAll();
    const emailQuantity = orders.reduce(
      (total, order) => order.eventId === event.id &&
        order.attendeeEmail?.trim().toLowerCase() === normalizedEmail
        ? total + order.quantity : total,
      0,
    );
    if (quantity > 4 || emailQuantity + quantity > 4) {
      throw new Error("A maximum of four tickets per email per event is allowed.");
    }

    const remaining = event.capacity -
      getReservedQuantity(event.id);
    if (remaining <= 0) {
      throw new Error("This event is sold out.");
    }

    if (quantity > remaining) {
      throw new Error(
        `Only ${remaining} ${
          remaining === 1 ? "ticket remains." : "tickets remain."
        }`,
      );
    }

    const order: TicketOrder = {
      id: crypto.randomUUID(),
      eventId: event.id,
      eventTitle: event.title,
      attendeeName: normalizedName,
      attendeeEmail: normalizedEmail,
      quantity,
      unitPricePence: event.ticketPricePence,
      totalPence: event.ticketPricePence * quantity,
      createdAt: new Date().toISOString(),
    };
    storage.setItem(
      STORAGE_KEY,
      JSON.stringify([...orders, order]),
    );

    return order;
  }

  return {
    getAll,
    getForEvent,
    getReservedQuantity,
    reserve,
    purgeExpiredAttendeeDetails,
  };
}

export { createTicketOrderStore };
