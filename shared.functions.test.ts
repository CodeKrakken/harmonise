import { describe, expect, it } from "vitest";

import {
  filterAvailableEvents,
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
      title: "Opening act",
      genre: "Soul",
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

  it("matches location, genre and date together", () => {
    const otherDate = {
      ...gig,
      id: "event-other-date",
      startsAt: "2027-03-14T19:00:00.000Z",
    };
    const otherGenre = {
      ...gig,
      id: "event-other-genre",
      slots: gig.slots.map((slot) => ({
        ...slot,
        genre: "Jazz",
      })),
    };

    expect(
      filterAvailableEvents(
        [gig, otherDate, otherGenre],
        {
          location: "camden",
          genre: "sOuL",
          date: "2027-02-14",
        },
      ),
    ).toEqual([gig]);
  });

  it("excludes events without an available matching genre", () => {
    const unavailableGenre = {
      ...gig,
      slots: gig.slots.map((slot) => ({
        ...slot,
        status: "filled" as const,
      })),
    };

    expect(
      filterAvailableEvents([unavailableGenre], {
        genre: "soul",
      }),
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
