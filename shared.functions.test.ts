import { describe, expect, it } from "vitest";

import { validateProfile } from "./shared.functions";
import type {
  BandProfile,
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
