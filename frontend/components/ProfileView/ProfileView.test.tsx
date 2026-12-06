import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { ProfileView } from "./ProfileView";
import { safeExternalUrl } from "../safeExternalUrl";
import type {
  BandProfile,
  PromoterProfile,
  Review,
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

const review: Review = {
  id: "review-1",
  bookingId: "booking-1",
  eventId: "event-1",
  eventTitle: "North Star Sessions",
  reviewerId: "promoter-1",
  reviewerName: "North Star",
  revieweeId: band.id,
  ratings: {
    reliability: 5,
    communication: 4,
    professionalism: 5,
    paymentReliability: 5,
    organisation: 4,
    fairness: 5,
  },
  feedback: "A great band to work with.",
  createdAt: "2026-04-15T12:00:00.000Z",
};

describe("ProfileView", () => {
  it("can hide profile-stored reputation when a shared source is used", () => {
    render(<ProfileView profile={band} showReputation={false} />);
    expect(screen.queryByText("4.5 from 2 reviews")).not.toBeInTheDocument();
  });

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

  it("shows profile information, contact details and safe media links", () => {
    render(<ProfileView profile={{
      ...band, profileImage: "https://example.test/band.jpg", contactPhone: "020 1234 5678",
      additionalInfo: "Available to tour",
      socialLinks: [{ label: "Social", url: "https://example.test/social" }],
      mediaLinks: [{ label: "Live session", url: "https://example.test/video" }],
    }} />);
    expect(screen.getByRole("img", { name: "The Night Owls profile image" }))
      .toHaveAttribute("src", "https://example.test/band.jpg");
    expect(screen.getByText("020 1234 5678")).toBeInTheDocument();
    expect(screen.getByText("Available to tour")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Social" })).toHaveAttribute("href", "https://example.test/social");
    expect(screen.getByRole("link", { name: "Live session" })).toHaveAttribute("href", "https://example.test/video");
  });

  it("does not render unsafe external URLs as links or images", () => {
    render(<ProfileView profile={{
      ...band, website: "javascript:alert(1)", profileImage: "javascript:alert(1)",
      socialLinks: [{ label: "Unsafe", url: "javascript:alert(1)" }],
    }} />);
    expect(screen.queryByRole("img")).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Website" })).not.toBeInTheDocument();
    expect(screen.queryByRole("link", { name: "Unsafe" })).not.toBeInTheDocument();
    expect(screen.getByText("Unsafe: link unavailable")).toBeInTheDocument();
  });

  it("surfaces unexpected URL parsing failures instead of treating them as invalid links", () => {
    const failure = new Error("URL service unavailable.");
    const parser = vi.spyOn(globalThis, "URL").mockImplementation(function () { throw failure; });
    try {
      expect(() => safeExternalUrl("https://example.test")).toThrow(failure);
      expect(() => render(<ProfileView profile={{
        ...band, website: "", mediaLinks: [{ label: "Live", url: "https://youtube.com/watch?v=abcdefghijk" }],
      }} />)).toThrow(failure);
    } finally {
      parser.mockRestore();
    }
  });

  it.each([
    ["YouTube", "https://www.youtube.com/watch?v=abcdefghijk", "https://www.youtube-nocookie.com/embed/abcdefghijk"],
    ["SoundCloud", "https://soundcloud.com/artist/track", "https://w.soundcloud.com/player/?url=https%3A%2F%2Fsoundcloud.com%2Fartist%2Ftrack"],
    ["Spotify", "https://open.spotify.com/track/0123456789ABCDEFGHIJKL", "https://open.spotify.com/embed/track/0123456789ABCDEFGHIJKL"],
    ["Vimeo", "https://vimeo.com/123456789", "https://player.vimeo.com/video/123456789"],
  ])("loads a %s player only after explicit visitor action", async (provider, url, expected) => {
    const user = userEvent.setup();
    render(<ProfileView profile={{ ...band, mediaLinks: [{ label: "Live", url }] }} />);
    expect(screen.getByRole("link", { name: "Live" })).toHaveAttribute("href", url);
    expect(screen.queryByTitle(`${provider} player for Live`)).not.toBeInTheDocument();
    expect(screen.getByText(/loading a player contacts/i)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: `Load ${provider} player for Live` }));
    expect(screen.getByTitle(`${provider} player for Live`)).toHaveAttribute("src", expected);
  });

  it("keeps unsupported and misleading provider URLs as links without embedding them", () => {
    render(<ProfileView profile={{ ...band, mediaLinks: [
      { label: "Lookalike", url: "https://youtube.com.example.test/watch?v=abcdefghijk" },
      { label: "Invalid video", url: "https://youtube.com/watch?v=invalid" },
      { label: "Other", url: "https://example.test/video" },
      { label: "Malformed", url: "not a URL" },
      { label: "YouTube channel", url: "https://youtube.com/channel/abcdefghijk" },
      { label: "Private port", url: "https://youtube.com:444/watch?v=abcdefghijk" },
    ] }} />);
    expect(screen.getByRole("link", { name: "Lookalike" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Invalid video" })).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Other" })).toBeInTheDocument();
    expect(screen.getByText("Malformed: link unavailable")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "YouTube channel" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /load .* player/i })).not.toBeInTheDocument();
  });

  it.each([
    "https://youtu.be/abcdefghijk",
    "https://youtube.com/shorts/abcdefghijk",
    "https://youtube.com/embed/abcdefghijk",
  ])("recognises supported YouTube link variants", async (url) => {
    const user = userEvent.setup();
    render(<ProfileView profile={{ ...band, mediaLinks: [{ label: "Live", url }] }} />);
    await user.click(screen.getByRole("button", { name: "Load YouTube player for Live" }));
    expect(screen.getByTitle("YouTube player for Live"))
      .toHaveAttribute("src", "https://www.youtube-nocookie.com/embed/abcdefghijk");
  });

  it("shows promoter event size", () => {
    render(<ProfileView profile={promoter} />);

    expect(
      screen.getByText("Typical event size: 50–150"),
    ).toBeInTheDocument();
  });

  it("can hide profile-stored event counts when shared history is shown", () => {
    render(<ProfileView profile={promoter} showEventHistory={false} />);
    expect(screen.queryByText("Events: 0")).not.toBeInTheDocument();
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

  it("shows individual ratings and written feedback", () => {
    render(
      <ProfileView
        profile={band}
        reviews={[review]}
      />,
    );

    const reviews = screen.getByRole("region", {
      name: "Reviews",
    });
    expect(reviews).toHaveTextContent("North Star Sessions");
    expect(reviews).toHaveTextContent("North Star");
    expect(
      screen.getByText("Reliability"),
    ).toBeInTheDocument();
    expect(reviews).toHaveTextContent("5 out of 5");
    expect(reviews).toHaveTextContent(
      "4 out of 5",
    );
    expect(reviews).toHaveTextContent(
      "A great band to work with.",
    );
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
