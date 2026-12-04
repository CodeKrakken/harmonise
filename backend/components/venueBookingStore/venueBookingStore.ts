import { createEventStore } from "../eventStore/eventStore";
import type {
  LocalAccount,
  LiveEvent,
  VenueAvailability,
  VenueBookingRequest,
} from "../../../shared.types";

const AVAILABILITY_STORAGE_KEY =
  "live-music-venue-availability";
const REQUEST_STORAGE_KEY = "live-music-venue-bookings";

type VenueBookingStorage = {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
};

type VenueRequestInput = {
  eventId: string;
  promoter: LocalAccount;
  venueId: string;
};

type VenueDecision = {
  requestId: string;
  venue: LocalAccount;
  decision: "accept" | "reject";
};

type VenueBookingStore = {
  getAvailability: (venueId: string) => VenueAvailability;
  isAvailableOn: (event: LiveEvent, venueId: string) => boolean;
  saveAvailability: (
    venue: LocalAccount,
    calendarEnabled: boolean,
    availableDates: string[],
  ) => VenueAvailability;
  getAll: () => VenueBookingRequest[];
  getForEvent: (eventId: string) => VenueBookingRequest[];
  getRequestsForVenue: (venueId: string) => VenueBookingRequest[];
  getRequestsForPromoter: (
    promoterId: string,
  ) => VenueBookingRequest[];
  getConfirmedForEvent: (
    eventId: string,
  ) => VenueBookingRequest | undefined;
  request: (input: VenueRequestInput) => VenueBookingRequest;
  respond: (decision: VenueDecision) => VenueBookingRequest;
};

function isObject(
  value: unknown,
): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isDate(value: unknown): value is string {
  if (
    typeof value !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(value)
  ) {
    return false;
  }

  const parsed = new Date(`${value}T00:00:00.000Z`);
  return (
    Number.isFinite(parsed.getTime()) &&
    parsed.toISOString().slice(0, 10) === value
  );
}

function isTimestamp(value: unknown): value is string {
  return (
    typeof value === "string" &&
    Number.isFinite(Date.parse(value))
  );
}

function isAvailability(
  value: unknown,
): value is VenueAvailability {
  return (
    isObject(value) &&
    typeof value.venueId === "string" &&
    typeof value.calendarEnabled === "boolean" &&
    Array.isArray(value.availableDates) &&
    value.availableDates.every(isDate)
  );
}

function isVenueBookingRequest(
  value: unknown,
): value is VenueBookingRequest {
  if (
    !isObject(value) ||
    typeof value.id !== "string" ||
    typeof value.eventId !== "string" ||
    typeof value.eventTitle !== "string" ||
    typeof value.venueId !== "string" ||
    typeof value.promoterId !== "string" ||
    typeof value.promoterName !== "string" ||
    !isTimestamp(value.requestedAt)
  ) {
    return false;
  }

  if (value.status === "pending") {
    return value.respondedAt === undefined;
  }

  return (
    (
      value.status === "accepted" ||
      value.status === "rejected"
    ) &&
    isTimestamp(value.respondedAt)
  );
}

function readArray<T>(
  storage: VenueBookingStorage,
  key: string,
  isItem: (value: unknown) => value is T,
  errorMessage: string,
): T[] {
  const stored = storage.getItem(key);

  if (stored === null) {
    return [];
  }

  let parsed: unknown;

  try {
    parsed = JSON.parse(stored);
  } catch (error) {
    throw new Error(errorMessage, { cause: error });
  }

  if (
    !Array.isArray(parsed) ||
    !parsed.every(isItem)
  ) {
    throw new Error(errorMessage);
  }

  return parsed;
}

function dateOf(event: LiveEvent): string {
  const date = new Date(event.startsAt);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function createVenueBookingStore(
  storage: VenueBookingStorage,
): VenueBookingStore {
  const eventStore = createEventStore(storage);

  function getAllAvailability(): VenueAvailability[] {
    return readArray(
      storage,
      AVAILABILITY_STORAGE_KEY,
      isAvailability,
      "Stored venue availability is invalid.",
    );
  }

  function getAll(): VenueBookingRequest[] {
    return readArray(
      storage,
      REQUEST_STORAGE_KEY,
      isVenueBookingRequest,
      "Stored venue booking requests are invalid.",
    );
  }

  function saveRequests(
    requests: VenueBookingRequest[],
  ): void {
    storage.setItem(
      REQUEST_STORAGE_KEY,
      JSON.stringify(requests),
    );
  }

  function getAvailability(venueId: string): VenueAvailability {
    return getAllAvailability().find(
      (item) => item.venueId === venueId,
    ) ?? {
      venueId,
      calendarEnabled: false,
      availableDates: [],
    };
  }

  function isBookedOn(
    event: LiveEvent,
    venueId: string,
    requests = getAll(),
  ): boolean {
    return requests.some((request) => {
      if (
        request.venueId !== venueId ||
        request.status !== "accepted"
      ) {
        return false;
      }

      const bookedEvent = eventStore.getById(request.eventId);
      return (
        bookedEvent !== undefined &&
        dateOf(bookedEvent) === dateOf(event)
      );
    });
  }

  function isAvailableOn(
    event: LiveEvent,
    venueId: string,
  ): boolean {
    const availability = getAvailability(venueId);
    return (
      !isBookedOn(event, venueId) &&
      (
        !availability.calendarEnabled ||
        availability.availableDates.includes(dateOf(event))
      )
    );
  }

  function saveAvailability(
    venue: LocalAccount,
    calendarEnabled: boolean,
    availableDates: string[],
  ): VenueAvailability {
    if (venue.accountType !== "venue") {
      throw new Error(
        "Only venues can manage availability.",
      );
    }

    if (
      typeof calendarEnabled !== "boolean" ||
      !availableDates.every(isDate)
    ) {
      throw new Error("Enter valid availability dates.");
    }

    const availability: VenueAvailability = {
      venueId: venue.id,
      calendarEnabled,
      availableDates: [...new Set(availableDates)],
    };
    const updated = [
      ...getAllAvailability().filter(
        (item) => item.venueId !== venue.id,
      ),
      availability,
    ];
    storage.setItem(
      AVAILABILITY_STORAGE_KEY,
      JSON.stringify(updated),
    );

    return availability;
  }

  function getForEvent(
    eventId: string,
  ): VenueBookingRequest[] {
    return getAll().filter(
      (request) => request.eventId === eventId,
    );
  }

  function getRequestsForVenue(
    venueId: string,
  ): VenueBookingRequest[] {
    return getAll().filter(
      (request) => request.venueId === venueId,
    );
  }

  function getRequestsForPromoter(
    promoterId: string,
  ): VenueBookingRequest[] {
    return getAll().filter(
      (request) => request.promoterId === promoterId,
    );
  }

  function getConfirmedForEvent(
    eventId: string,
  ): VenueBookingRequest | undefined {
    return getAll().find(
      (request) =>
        request.eventId === eventId &&
        request.status === "accepted",
    );
  }

  function request({
    eventId,
    promoter,
    venueId,
  }: VenueRequestInput): VenueBookingRequest {
    if (promoter.accountType !== "promoter") {
      throw new Error("Only promoters can request a venue.");
    }

    const event = eventStore.getById(eventId);
    if (!event) {
      throw new Error("Event not found.");
    }

    if (event.promoterId !== promoter.id) {
      throw new Error("This event does not belong to you.");
    }

    if (event.status !== "open") {
      throw new Error("Only open events can request a venue.");
    }

    if (event.venueId) {
      throw new Error("This event already has a venue.");
    }

    const requests = getAll();
    if (isBookedOn(event, venueId, requests)) {
      throw new Error(
        "This venue is already booked on the event date.",
      );
    }

    if (!isAvailableOn(event, venueId)) {
      throw new Error(
        "This venue is not available on the event date.",
      );
    }

    if (
      requests.some(
        (item) =>
          item.eventId === event.id &&
          (
            item.status === "pending" ||
            item.status === "accepted"
          ),
      )
    ) {
      throw new Error(
        "An active venue request already exists.",
      );
    }

    const request: VenueBookingRequest = {
      id: globalThis.crypto.randomUUID(),
      eventId: event.id,
      eventTitle: event.title,
      venueId,
      promoterId: promoter.id,
      promoterName: promoter.username,
      status: "pending",
      requestedAt: new Date().toISOString(),
    };
    saveRequests([...requests, request]);

    return request;
  }

  function respond({
    requestId,
    venue,
    decision,
  }: VenueDecision): VenueBookingRequest {
    if (venue.accountType !== "venue") {
      throw new Error(
        "Only venues can respond to booking requests.",
      );
    }

    const requests = getAll();
    const index = requests.findIndex(
      (item) => item.id === requestId,
    );
    if (index < 0) {
      throw new Error("Venue request not found.");
    }

    const request = requests[index];
    if (request.venueId !== venue.id) {
      throw new Error(
        "This request does not belong to your venue.",
      );
    }

    if (request.status !== "pending") {
      throw new Error(
        "This venue request is no longer pending.",
      );
    }

    const event = eventStore.getById(request.eventId);
    if (!event) {
      throw new Error("Event not found.");
    }

    if (event.status !== "open") {
      throw new Error("Only open events can be booked.");
    }

    if (event.venueId && event.venueId !== venue.id) {
      throw new Error("This event already has a venue.");
    }

    if (decision === "reject") {
      const rejected: VenueBookingRequest = {
        ...request,
        status: "rejected",
        respondedAt: new Date().toISOString(),
      };
      saveRequests(requests.map((item, itemIndex) =>
        itemIndex === index ? rejected : item,
      ));

      return rejected;
    }

    if (isBookedOn(event, venue.id, requests)) {
      throw new Error(
        "This venue is already booked on the event date.",
      );
    }

    if (!isAvailableOn(event, venue.id)) {
      throw new Error(
        "This venue is not available on the event date.",
      );
    }

    if (!event.venueId) {
      eventStore.save({ ...event, venueId: venue.id });
    }

    const accepted: VenueBookingRequest = {
      ...request,
      status: "accepted",
      respondedAt: new Date().toISOString(),
    };
    saveRequests(requests.map((item, itemIndex) =>
      itemIndex === index ? accepted : item,
    ));

    return accepted;
  }

  return {
    getAvailability,
    isAvailableOn,
    saveAvailability,
    getAll,
    getForEvent,
    getRequestsForVenue,
    getRequestsForPromoter,
    getConfirmedForEvent,
    request,
    respond,
  };
}

export { createVenueBookingStore };
