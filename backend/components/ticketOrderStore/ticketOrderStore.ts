import type {
  LiveEvent,
  LocalAccount,
  TicketOrder,
  TicketType,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-ticket-orders";
const TYPE_STORAGE_KEY = "live-music-ticket-types";

type TicketOrderStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type TicketReservation = {
  event: LiveEvent;
  attendeeName: string;
  attendeeEmail: string;
  quantity: number;
  ticketTypeId?: string;
};

type NewTicketType = {
  event: LiveEvent;
  promoter: LocalAccount;
  name: string;
  description?: string;
  pricePence: number;
  quantity: number;
};

type TicketOrderStore = {
  getAll: () => TicketOrder[];
  getForEvent: (eventId: string) => TicketOrder[];
  getReservedQuantity: (eventId: string) => number;
  getAllTypes: () => TicketType[];
  getTypesForEvent: (eventId: string) => TicketType[];
  createType: (type: NewTicketType) => TicketType;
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
    ((value.ticketTypeId === undefined && value.ticketTypeName === undefined) ||
      (typeof value.ticketTypeId === "string" && value.ticketTypeId.length > 0 &&
        typeof value.ticketTypeName === "string" && value.ticketTypeName.trim().length > 0)) &&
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

function readTypes(storage: TicketOrderStorage): TicketType[] {
  const stored = storage.getItem(TYPE_STORAGE_KEY);
  if (stored === null) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error("Stored ticket types are invalid.", { cause: error });
  }
  if (!Array.isArray(parsed) || !parsed.every((value: unknown) =>
    isObject(value) && typeof value.id === "string" && value.id.length > 0 &&
    typeof value.eventId === "string" && value.eventId.length > 0 &&
    typeof value.name === "string" && value.name.trim().length > 0 &&
    (value.description === undefined || typeof value.description === "string") &&
    typeof value.pricePence === "number" && Number.isSafeInteger(value.pricePence) &&
    value.pricePence >= 0 && value.pricePence <= 2_147_483_647 &&
    typeof value.quantity === "number" && Number.isSafeInteger(value.quantity) &&
    value.quantity > 0 && value.quantity <= 2_147_483_647
  ) || new Set(parsed.map((value) => value.id)).size !== parsed.length) {
    throw new Error("Stored ticket types are invalid.");
  }
  return parsed;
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

  function getTypesForEvent(eventId: string): TicketType[] {
    return readTypes(storage).filter((type) => type.eventId === eventId);
  }

  function createType({ event, promoter, name, description, pricePence, quantity }: NewTicketType): TicketType {
    if (promoter.accountType !== "promoter" || promoter.id !== event.promoterId) {
      throw new Error("Only the event promoter can create ticket types.");
    }
    if (event.status !== "open" || !Number.isFinite(Date.parse(event.startsAt)) ||
      Date.parse(event.startsAt) <= Date.now()) {
      throw new Error("Ticket types can only be created for an upcoming open event.");
    }
    if (!name.trim() || !Number.isSafeInteger(pricePence) || pricePence < 0 ||
      pricePence > 2_147_483_647 || !Number.isSafeInteger(quantity) ||
      quantity <= 0 || quantity > 2_147_483_647) {
      throw new Error("Enter a ticket name, non-negative price and positive quantity.");
    }
    const types = readTypes(storage);
    const type: TicketType = { id: crypto.randomUUID(), eventId: event.id, name: name.trim(),
      description: description?.trim() ?? "", pricePence, quantity };
    storage.setItem(TYPE_STORAGE_KEY, JSON.stringify([...types, type]));
    return type;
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
    ticketTypeId,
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
    const types = readTypes(storage);
    const type = ticketTypeId === undefined ? undefined :
      types.find((candidate) => candidate.eventId === event.id && candidate.id === ticketTypeId);
    if (ticketTypeId !== undefined && !type) throw new Error("Ticket type not found for this event.");
    const emailQuantity = orders.reduce(
      (total, order) => order.eventId === event.id &&
        order.attendeeEmail?.trim().toLowerCase() === normalizedEmail
        ? total + order.quantity : total,
      0,
    );
    if (quantity > 4 || emailQuantity + quantity > 4) {
      throw new Error("A maximum of four tickets per email per event is allowed.");
    }

    const eventRemaining = event.capacity - orders
      .filter((order) => order.eventId === event.id)
      .reduce((total, order) => total + order.quantity, 0);
    const typeRemaining = type ? type.quantity - orders
      .filter((order) => order.eventId === event.id && order.ticketTypeId === type.id)
      .reduce((total, order) => total + order.quantity, 0) : eventRemaining;
    const remaining = Math.min(eventRemaining, typeRemaining);
    if (remaining <= 0) {
      throw new Error(type && typeRemaining <= 0 ? "This ticket type is sold out." : "This event is sold out.");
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
      ...(type ? { ticketTypeId: type.id, ticketTypeName: type.name } : {}),
      attendeeName: normalizedName,
      attendeeEmail: normalizedEmail,
      quantity,
      unitPricePence: type ? type.pricePence : event.ticketPricePence,
      totalPence: (type ? type.pricePence : event.ticketPricePence) * quantity,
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
    getAllTypes: () => readTypes(storage),
    getTypesForEvent,
    createType,
    reserve,
    purgeExpiredAttendeeDetails,
  };
}

export { createTicketOrderStore };
