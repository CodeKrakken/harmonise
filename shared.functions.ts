import type {
  EventFilters,
  FinancialTerms,
  LiveEvent,
  Profile,
} from "./shared.types";

function isEmail(value: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value);
}

function validateCommonProfile(
  profile: Profile,
): string[] {
  const errors: string[] = [];

  if (!profile.name.trim()) {
    errors.push("Add a profile name.");
  }

  if (!profile.isBasic) {
    if (!profile.location.trim()) {
      errors.push("Add a location.");
    }

    if (!profile.description.trim()) {
      errors.push("Add a profile description.");
    }

    if (!profile.genre.trim()) {
      errors.push("Add a genre.");
    }
  }

  if (!isEmail(profile.contactEmail)) {
    errors.push("Enter a valid contact email.");
  }

  return errors;
}

function validateProfileDetails(
  profile: Profile,
): string[] {
  if (profile.isBasic) {
    return [];
  }

  if (
    profile.accountType === "venue" &&
    (!Number.isFinite(profile.capacity) ||
      profile.capacity <= 0)
  ) {
    return ["Venue capacity must be positive."];
  }

  if (
    profile.accountType === "venue" &&
    !profile.address.trim()
  ) {
    return ["Add a venue street address."];
  }

  if (
    profile.accountType === "promoter" &&
    !profile.typicalEventSizes.trim()
  ) {
    return ["Add typical event sizes."];
  }

  return [];
}

function validateProfile(profile: Profile): string[] {
  return [
    ...validateCommonProfile(profile),
    ...validateProfileDetails(profile),
  ];
}

function isPercentage(value: number): boolean {
  return Number.isFinite(value) &&
    value >= 0 &&
    value <= 100;
}

function validateFinancialTerms(
  terms: LiveEvent["slots"][number]["financialTerms"],
): string[] {
  if (
    terms.type === "fixed_fee" &&
    (!Number.isFinite(terms.amountPence) ||
      terms.amountPence < 0)
  ) {
    return ["Fixed fee cannot be negative."];
  }

  if (
    terms.type === "percentage_ticket_revenue" &&
    !isPercentage(terms.percentage)
  ) {
    return ["Percentage must be between 0 and 100."];
  }

  if (
    terms.type === "door_split" &&
    !isPercentage(terms.bandPercentage)
  ) {
    return ["Percentage must be between 0 and 100."];
  }

  if (
    terms.type === "guaranteed_minimum_plus_percentage"
  ) {
    if (
      !Number.isFinite(terms.minimumPence) ||
      terms.minimumPence < 0
    ) {
      return ["Guaranteed minimum cannot be negative."];
    }

    if (!isPercentage(terms.percentage)) {
      return ["Percentage must be between 0 and 100."];
    }
  }

  return [];
}

function validateEvent(event: LiveEvent): string[] {
  const errors: string[] = [];

  if (!event.promoterId.trim()) {
    errors.push("An event promoter is required.");
  }

  if (!event.title.trim()) {
    errors.push("Add an event title.");
  }

  if (!event.description.trim()) {
    errors.push("Add an event description.");
  }

  if (!Number.isFinite(Date.parse(event.startsAt))) {
    errors.push("Enter a valid event date and time.");
  }

  if (!event.location.trim()) {
    errors.push("Add an event location.");
  }

  if (
    !Number.isFinite(event.ticketPricePence) ||
    event.ticketPricePence < 0
  ) {
    errors.push("Ticket price cannot be negative.");
  }

  if (
    !Number.isInteger(event.capacity) ||
    event.capacity <= 0
  ) {
    errors.push("Event capacity must be positive.");
  }

  event.slots.forEach((slot) => {
    if (!slot.title.trim()) {
      errors.push("Add a performance slot title.");
    }

    if (!slot.genre.trim()) {
      errors.push("Add a performance genre.");
    }

    if (!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(slot.startTime)) {
      errors.push("Enter a valid slot start time.");
    }

    if (
      !Number.isInteger(slot.durationMinutes) ||
      slot.durationMinutes <= 0
    ) {
      errors.push("Slot duration must be positive.");
    }

    errors.push(
      ...validateFinancialTerms(slot.financialTerms),
    );
  });

  return errors;
}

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
    value.type === "guaranteed_minimum_plus_percentage"
  ) {
    return (
      typeof value.minimumPence === "number" &&
      typeof value.percentage === "number"
    );
  }

  return value.type === "no_guarantee";
}

function localDate(value: string): string {
  const date = new Date(value);

  if (!Number.isFinite(date.getTime())) {
    return "";
  }

  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

function filterAvailableEvents(
  events: LiveEvent[],
  filters: EventFilters,
): LiveEvent[] {
  const location = filters.location?.trim().toLowerCase();
  const genre = filters.genre?.trim().toLowerCase();
  const date = filters.date?.trim();

  return events.filter((event) =>
    event.status === "open" &&
    event.slots.some((slot) => slot.status === "available") &&
    (!location ||
      event.location.toLowerCase().includes(location)) &&
    (!genre ||
      event.slots.some(
        (slot) =>
          slot.status === "available" &&
          slot.genre.toLowerCase().includes(genre),
      )) &&
    (!date || localDate(event.startsAt) === date),
  );
}

export {
  filterAvailableEvents,
  isFinancialTerms,
  isObject,
  validateEvent,
  validateFinancialTerms,
  validateProfile,
};
