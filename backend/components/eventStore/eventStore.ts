import { validateEvent } from "../../../shared.functions";
import type {
  FinancialTerms,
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
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFinancialTerms(
  value: unknown,
): value is FinancialTerms {
  if (!isObject(value)) {
    return false;
  }

  if (value.type === "fixed_fee") {
    return typeof value.amountPence === "number";
  }

  if (value.type === "percentage_ticket_revenue") {
    return typeof value.percentage === "number";
  }

  if (value.type === "door_split") {
    return typeof value.bandPercentage === "number";
  }

  if (
    value.type ===
    "guaranteed_minimum_plus_percentage"
  ) {
    return (
      typeof value.minimumPence === "number" &&
      typeof value.percentage === "number"
    );
  }

  return value.type === "no_guarantee";
}

function isPerformanceSlot(
  value: unknown,
): value is PerformanceSlot {
  if (!isObject(value)) {
    return false;
  }

  return (
    typeof value.id === "string" &&
    typeof value.title === "string" &&
    typeof value.genre === "string" &&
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

  return parsed;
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
      event,
    ];

    storage.setItem(
      STORAGE_KEY,
      JSON.stringify(updated),
    );
  }

  return {
    getAll,
    getById,
    getAvailable,
    save,
  };
}

export { createEventStore };
