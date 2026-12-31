import { describe, expect, it } from "vitest";

import {
  filterAvailableEvents,
  isFinancialTerms,
  londonWallTime,
  validateFinancialTerms,
  validateProfile,
} from "./shared.functions";
import type {
  BandProfile,
  LiveEvent,
  PromoterProfile,
  VenueProfile,
} from "./shared.types";

const band: BandProfile = {
  id: "band-1",
  accountType: "band",
  name: "The Night Owls",
  location: "Hackney, London",
  description: "Independent soul band.",
  genre: "Soul",
  profileImage: "",
  contactEmail: "band@example.com",
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "",
  website: "",
  socialLinks: [],
  mediaLinks: [],
  technicalDetails: "",
};

const promoter: PromoterProfile = {
  id: "promoter-1",
  accountType: "promoter",
  name: "North Star Sessions",
  location: "Camden, London",
  description: "Small independent nights.",
  genre: "Alternative",
  profileImage: "",
  contactEmail: "hello@northstar.example",
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "",
  eventHistory: [],
  typicalEventSizes: "",
};

const venue: VenueProfile = {
  id: "venue-1",
  accountType: "venue",
  name: "The Lantern Room",
  location: "Peckham, London",
  description: "A neighbourhood live room.",
  genre: "Eclectic",
  profileImage: "",
  contactEmail: "bookings@lantern.example",
  reputation: { average: 0, reviewCount: 0 },
  completedEvents: [],
  additionalInfo: "",
  capacity: 120,
  address: "12 Rye Lane, London",
  facilities: ["PA"],
};

const gig: LiveEvent = {
  id: "event-1",
  promoterId: "promoter-1",
  title: "North Star Sessions",
  description: "Independent live music.",
  startsAt: "2027-02-14T19:00:00.000Z",
  location: "Camden, London",
  ticketPricePence: 1200,
  capacity: 100,
  status: "open",
  slots: [
    {
      id: "slot-1",
      startTime: "19:30",
      durationMinutes: 45,
      financialTerms: {
        type: "fixed_fee",
        amountPence: 5000,
      },
      status: "available",
    },
  ],
};

describe("validateProfile", () => {
  it("accepts valid band profiles", () => {
    expect(validateProfile(band)).toEqual([]);
  });

  it("requires a contact email", () => {
    expect(
      validateProfile({
        ...band,
        contactEmail: "not-an-email",
      }),
    ).toContain("Enter a valid contact email.");
  });

  it("requires a name, location and genre", () => {
    expect(
      validateProfile({
        ...band,
        name: " ",
        location: "",
        genre: "",
      }),
    ).toEqual([
      "Add a profile name.",
      "Add a location.",
      "Add a genre.",
    ]);
  });

  it("rejects invalid venue capacity", () => {
    expect(
      validateProfile({
        ...venue,
        capacity: 0,
      }),
    ).toContain("Venue capacity must be positive.");
  });

  it("rejects non-finite venue capacity", () => {
    expect(
      validateProfile({
        ...venue,
        capacity: Number.NaN,
      }),
    ).toContain("Venue capacity must be positive.");
  });

  it("requires a venue address", () => {
    expect(
      validateProfile({
        ...venue,
        address: " ",
      }),
    ).toContain("Add a venue street address.");
  });

  it("requires a profile description", () => {
    expect(
      validateProfile({
        ...band,
        description: "",
      }),
    ).toContain("Add a profile description.");
  });

  it("requires promoter event size details", () => {
    expect(validateProfile(promoter)).toContain(
      "Add typical event sizes.",
    );
  });
});

describe("filterAvailableEvents", () => {
  it("filters by the London date around midnight", () => {
    const late = {
      ...gig,
      startsAt: "2027-07-14T23:30:00.000Z",
    };
    expect(filterAvailableEvents([late], { date: "2027-07-15" }))
      .toEqual([late]);
    expect(filterAvailableEvents([late], { date: "2027-07-14" }))
      .toEqual([]);
  });

  it("returns all open events with available slots", () => {
    const closed = {
      ...gig,
      id: "event-closed",
      status: "completed" as const,
    };
    const filled = {
      ...gig,
      id: "event-filled",
      slots: gig.slots.map((slot) => ({
        ...slot,
        status: "filled" as const,
      })),
    };

    expect(
      filterAvailableEvents([gig, closed, filled], {}),
    ).toEqual([gig]);
  });

  it("matches location and date together", () => {
    const otherDate = {
      ...gig,
      id: "event-other-date",
      startsAt: "2027-03-14T19:00:00.000Z",
    };
    expect(
      filterAvailableEvents(
        [gig, otherDate],
        {
          location: "camden",
          date: "2027-02-14",
        },
      ),
    ).toEqual([gig]);
  });

  describe("London event times", () => {
    it.each([
      ["2027-01-14T19:00", "2027-01-14T19:00:00.000Z"],
      ["2027-07-14T19:00", "2027-07-14T18:00:00.000Z"],
      ["2027-03-28T02:00", "2027-03-28T01:00:00.000Z"],
      ["2027-10-31T02:00", "2027-10-31T02:00:00.000Z"],
      ["1941-07-14T19:00", "1941-07-14T17:00:00.000Z"],
      ["1800-01-01T12:00", "1800-01-01T12:01:15.000Z"],
      ["0001-01-01T00:00", "0001-01-01T00:01:15.000Z"],
    ])("converts %s to its London instant", (input, instant) => {
      expect(londonWallTime(input)).toEqual({
        status: "unique",
        instant,
      });
    });

    it("distinguishes both occurrences when clocks go back", () => {
      expect(londonWallTime("2027-10-31T01:30")).toEqual({
        status: "ambiguous",
        instants: [
          "2027-10-31T00:30:00.000Z",
          "2027-10-31T01:30:00.000Z",
        ],
      });
    });

    it("identifies times skipped when clocks go forward", () => {
      expect(londonWallTime("2027-03-28T01:30")).toEqual({
        status: "skipped",
      });
    });

    it.each([
      "",
      "2027-02-30T19:00",
      "2027-13-01T19:00",
      "2027-07-14T24:00",
      "2027-07-14T19:00Z",
      "0000-01-01T00:00",
    ])("rejects invalid wall time %s", (input) => {
      expect(londonWallTime(input)).toEqual({ status: "invalid" });
    });
  });

  it("excludes events without an available slot", () => {
    const unavailableGenre = {
      ...gig,
      slots: gig.slots.map((slot) => ({
        ...slot,
        status: "filled" as const,
      })),
    };

    expect(
      filterAvailableEvents([unavailableGenre], {}),
    ).toEqual([]);
  });

  it("does not match events with an invalid date", () => {
    expect(
      filterAvailableEvents(
        [{ ...gig, startsAt: "not-a-date" }],
        { date: "2027-02-14" },
      ),
    ).toEqual([]);
  });
});


describe("financial percentage basis", () => {
  it.each(["gross", "net"] as const)("accepts %s for percentage terms", (basis) => {
    expect(isFinancialTerms({ type: "percentage_ticket_revenue", percentage: 25, basis })).toBe(true);
    expect(isFinancialTerms({ type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 10, basis })).toBe(true);
    expect(validateFinancialTerms({ type: "percentage_ticket_revenue", percentage: 25, basis })).toEqual([]);
    expect(validateFinancialTerms({ type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 10, basis })).toEqual([]);
  });

  it("rejects missing or invalid percentage basis", () => {
    expect(isFinancialTerms({ type: "percentage_ticket_revenue", percentage: 25 })).toBe(false);
    expect(isFinancialTerms({ type: "guaranteed_minimum_plus_percentage", minimumPence: 5000, percentage: 10, basis: "other" })).toBe(false);
    expect(validateFinancialTerms({ type: "percentage_ticket_revenue", percentage: 25, basis: undefined } as never))
      .toContain("Choose gross or net.");
  });

  it("allows absent or null basis only for fixed and no-guarantee terms", () => {
    expect(isFinancialTerms({ type: "fixed_fee", amountPence: 5000 })).toBe(true);
    expect(isFinancialTerms({ type: "fixed_fee", amountPence: 5000, basis: null })).toBe(true);
    expect(isFinancialTerms({ type: "fixed_fee", amountPence: 5000, basis: "gross" })).toBe(false);
    expect(isFinancialTerms({ type: "no_guarantee" })).toBe(true);
    expect(isFinancialTerms({ type: "no_guarantee", basis: null })).toBe(true);
    expect(isFinancialTerms({ type: "no_guarantee", basis: "net" })).toBe(false);
  });
});
