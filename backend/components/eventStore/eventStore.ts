import {
  isFinancialTerms,
  validateEvent,
} from "../../../shared.functions";
import type {
  LocalAccount,
  LiveEvent,
  PerformanceSlot,
} from "../../../shared.types";

const STORAGE_KEY = "live-music-events";

type EventStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type EventStore = {
  getAll: () => LiveEvent[];
  getById: (id: string) => LiveEvent | undefined;
  getAvailable: () => LiveEvent[];
  save: (event: LiveEvent) => void;
  complete: (
    eventId: string,
    promoter: LocalAccount,
  ) => LiveEvent;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isPerformanceSlot(
  value: unknown,
): value is PerformanceSlot {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.startTime === "string" &&
    typeof value.durationMinutes === "number" &&
    isFinancialTerms(value.financialTerms) &&
    (
      value.status === "available" ||
      value.status === "filled" ||
      value.status === "cancelled"
    )
  );
}

function isLiveEvent(value: unknown): value is LiveEvent {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.promoterId === "string" &&
    typeof value.title === "string" &&
    typeof value.description === "string" &&
    typeof value.startsAt === "string" &&
    typeof value.location === "string" &&
    (
      value.venueId === undefined ||
      typeof value.venueId === "string"
    ) &&
    typeof value.ticketPricePence === "number" &&
    typeof value.capacity === "number" &&
    (
      value.status === "draft" ||
      value.status === "open" ||
      value.status === "cancelled" ||
      value.status === "completed"
    ) &&
    Array.isArray(value.slots) &&
    value.slots.every(isPerformanceSlot)
  );
}

function normalizeEvent(event: LiveEvent): LiveEvent {
  return { ...event, slots: event.slots.map((slot) => ({
    id: slot.id, startTime: slot.startTime, durationMinutes: slot.durationMinutes,
    financialTerms: slot.financialTerms, status: slot.status,
  })) };
}

function readEvents(storage: EventStorage): LiveEvent[] {
  const stored = storage.getItem(STORAGE_KEY);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(
      "Stored events are invalid.",
      { cause: error },
    );
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isLiveEvent) ||
    parsed.some(
      (event) => validateEvent(event).length > 0,
    )
  ) {
    throw new Error("Stored events are invalid.");
  }

  return parsed.map(normalizeEvent);
}

function createEventStore(
  storage: EventStorage,
): EventStore {
  function getAll(): LiveEvent[] {
    return readEvents(storage);
  }

  function getById(id: string): LiveEvent | undefined {
    return getAll().find((event) => event.id === id);
  }

  function getAvailable(): LiveEvent[] {
    return getAll().filter(
      (event) =>
        event.status === "open" &&
        event.slots.some(
          (slot) => slot.status === "available",
        ),
    );
  }

  function save(event: LiveEvent): void {
    const errors = validateEvent(event);

    if (errors.length > 0) {
      throw new Error(errors[0]);
    }

    const events = getAll();
    const updated = [
      ...events.filter(
        (existing) => existing.id !== event.id,
      ),
      normalizeEvent(event),
    ];

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify(updated),
    );
  }

  function complete(
    eventId: string,
    promoter: LocalAccount,
  ): LiveEvent {
    if (promoter.accountType !== "promoter") {
      throw new Error(
        "Only promoters can complete events.",
      );
    }

    const event = getById(eventId);

    if (!event) {
      throw new Error("Event not found.");
    }

    if (event.promoterId !== promoter.id) {
      throw new Error("This event does not belong to you.");
    }

    if (event.status !== "open") {
      throw new Error("Only open events can be completed.");
    }

    if (Date.parse(event.startsAt) > Date.now()) {
      throw new Error(
        "An event cannot be completed before it starts.",
      );
    }

    const completedEvent: LiveEvent = {
      ...event,
      status: "completed",
    };
    save(completedEvent);

    return completedEvent;
  }

  return {
    getAll,
    getById,
    getAvailable,
    save,
    complete,
  };
}

export { createEventStore };
