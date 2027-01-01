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

function formatFinancialTerms(
  terms: FinancialTerms,
): string {
  if (terms.type === "fixed_fee") {
    return `Fixed fee £${(terms.amountPence / 100).toFixed(2)}`;
  }

  if (terms.type === "percentage_ticket_revenue") {
    return `${terms.percentage}% of ${terms.basis ? `${terms.basis} ` : ""}ticket revenue`;
  }

  if (terms.type === "door_split") {
    return `${terms.bandPercentage}% ${terms.basis ? `${terms.basis} ` : ""}door split`;
  }

  if (terms.type === "guaranteed_minimum_plus_percentage") {
    return (
      `£${(terms.minimumPence / 100).toFixed(2)} ` +
      `guarantee + ${terms.percentage}%${terms.basis ? ` ${terms.basis}` : ""}`
    );
  }

  return "No guarantee";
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

  if (terms.type === "percentage_ticket_revenue") {
    if (terms.basis !== "gross" && terms.basis !== "net") {
      return ["Choose gross or net."];
    }
    if (!isPercentage(terms.percentage)) {
      return ["Percentage must be between 0 and 100."];
    }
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
    if (terms.basis !== "gross" && terms.basis !== "net") {
      return ["Choose gross or net."];
    }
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
    return typeof value.amountPence === "number" &&
      (value.basis === undefined || value.basis === null);
  }

  if (value.type === "percentage_ticket_revenue") {
    return typeof value.percentage === "number" &&
      (value.basis === "gross" || value.basis === "net");
  }

  if (value.type === "door_split") {
    return typeof value.bandPercentage === "number" &&
      (value.basis === undefined || value.basis === "gross" || value.basis === "net");
  }

  if (
    value.type === "guaranteed_minimum_plus_percentage"
  ) {
    return (
      typeof value.minimumPence === "number" &&
      typeof value.percentage === "number" &&
      (value.basis === "gross" || value.basis === "net")
    );
  }

  return value.type === "no_guarantee" &&
    (value.basis === undefined || value.basis === null);
}

const londonFormatter = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Europe/London",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
  era: "short",
});

function londonTimeAsUtc(value: number): number {
  const parts = Object.fromEntries(
    londonFormatter.formatToParts(value)
      .map(({ type, value }) => [type, value]),
  );
  const result = new Date(0);
  const year = Number(parts.year);
  result.setUTCFullYear(
    parts.era === "BC" ? 1 - year : year,
    Number(parts.month) - 1,
    Number(parts.day),
  );
  result.setUTCHours(
    Number(parts.hour),
    Number(parts.minute),
    Number(parts.second),
    0,
  );
  return result.getTime();
}

function londonDate(value: string): string {
  const instant = Date.parse(value);

  if (!Number.isFinite(instant)) {
    throw new Error("Enter a valid event date and time.");
  }

  return new Date(londonTimeAsUtc(instant))
    .toISOString().slice(0, 10);
}

function formatLondonEventTime(value: string): string {
  return new Date(value).toLocaleString("en-GB", {
    timeZone: "Europe/London",
    timeZoneName: "short",
  });
}

function londonWallTime(value: string):
  | { status: "invalid" | "skipped" }
  | { status: "unique"; instant: string }
  | { status: "ambiguous"; instants: string[] } {
  if (
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    return { status: "invalid" };
  }

  const wallTime = Date.parse(`${value}:00.000Z`);

  if (
    !Number.isFinite(wallTime) ||
    new Date(wallTime).toISOString().slice(0, 16) !== value
  ) {
    return { status: "invalid" };
  }

  const day = 86_400_000;
  // Sample both sides of a clock change, then round-trip each candidate.
  const offsets = new Set(
    [wallTime - 2 * day, wallTime, wallTime + 2 * day]
      .map((sample) => londonTimeAsUtc(sample) - sample),
  );
  const instants = [...offsets]
    .map((offset) => wallTime - offset)
    .filter((instant) => londonTimeAsUtc(instant) === wallTime)
    .sort((first, second) => first - second)
    .map((instant) => new Date(instant).toISOString());

  if (instants.length === 0) {
    return { status: "skipped" };
  }

  if (instants.length === 1) {
    return { status: "unique", instant: instants[0] };
  }

  return { status: "ambiguous", instants };
}

function filterAvailableEvents(
  events: LiveEvent[],
  filters: EventFilters,
): LiveEvent[] {
  const location = filters.location?.trim().toLowerCase();
  const date = filters.date?.trim();

  return events.filter((event) =>
    event.status === "open" &&
    event.slots.some((slot) => slot.status === "available") &&
    (!location ||
      event.location.toLowerCase().includes(location)) &&
    (!date || (
      Number.isFinite(Date.parse(event.startsAt)) &&
      londonDate(event.startsAt) === date
    )),
  );
}

export {
  filterAvailableEvents,
  formatFinancialTerms,
  formatLondonEventTime,
  isFinancialTerms,
  isObject,
  londonDate,
  londonWallTime,
  validateEvent,
  validateFinancialTerms,
  validateProfile,
};
