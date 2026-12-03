import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";

import { ProfileView } from "./ProfileView";
import type {
  BandProfile,
  PromoterProfile,
  VenueProfile,
} from "../../../shared.types";

const band: BandProfile = {
  id: "band-1",
  accountType: "band",
  name: "The Night Owls",
  location: "Hackney, London",
  description: "Independent soul band.",
  genre: "Soul",
  profileImage: "",
  contactEmail: "band@example.com",
  reputation: { average: 4.5, reviewCount: 2 },
  completedEvents: [],
  additionalInfo: "",
  website: "https://nightowls.example",
  socialLinks: [],
  mediaLinks: [],
  technicalDetails: "Four vocal microphones.",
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
  typicalEventSizes: "50–150",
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
  reputation: { average: 5, reviewCount: 4 },
  completedEvents: [],
  additionalInfo: "",
  capacity: 120,
  address: "12 Rye Lane, London",
  facilities: ["PA", "Drum kit"],
};

describe("ProfileView", () => {
  it("shows band-specific links and tech details", () => {
    render(<ProfileView profile={band} />);

    expect(
      screen.getByRole("heading", {
        name: "The Night Owls",
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: "Website",
      }),
    ).toHaveAttribute(
      "href",
      "https://nightowls.example",
    );
    expect(
      screen.getByText("Four vocal microphones."),
    ).toBeInTheDocument();
  });

  it("shows promoter event size", () => {
    render(<ProfileView profile={promoter} />);

    expect(
      screen.getByText("Typical event size: 50–150"),
    ).toBeInTheDocument();
  });

  it("identifies profiles without reviews", () => {
    render(
      <ProfileView
        profile={{
          ...promoter,
          reputation: { average: 0, reviewCount: 0 },
        }}
      />,
    );

    expect(
      screen.getByText("Not yet reviewed"),
    ).toBeInTheDocument();
  });

  it("shows venue capacity, address and facilities", () => {
    render(<ProfileView profile={venue} />);

    expect(
      screen.getByText("Capacity: 120"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("12 Rye Lane, London"),
    ).toBeInTheDocument();
    expect(
      screen.getByText("PA, Drum kit"),
    ).toBeInTheDocument();
  });

  it("shows clear placeholders for an automatically created basic profile", () => {
    render(
    <ProfileView
      profile={{
        ...venue,
        isBasic: true,
        location: "",
        description: "",
        genre: "",
        capacity: 0,
        address: "",
        facilities: [],
      }}
    />,
    );

    expect(screen.getByText("Location not provided"))
    .toBeInTheDocument();
    expect(
    screen.getByText("Profile description not added yet."),
    ).toBeInTheDocument();
    expect(screen.getByText("Genre: Not specified"))
    .toBeInTheDocument();
    expect(screen.getByText("Capacity not provided"))
    .toBeInTheDocument();
    expect(screen.getByText("Address not provided"))
    .toBeInTheDocument();
    expect(screen.getByText("Facilities not listed"))
    .toBeInTheDocument();
  });

  it("shows a placeholder for basic promoters without event size details", () => {
    render(
    <ProfileView
      profile={{
        ...promoter,
        isBasic: true,
        location: "",
        description: "",
        genre: "",
        typicalEventSizes: "",
      }}
    />,
    );

    expect(
    screen.getByText("Typical event size: Not specified"),
    ).toBeInTheDocument();
  });
});
