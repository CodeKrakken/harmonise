import {
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";

import { App } from "./App";
import { sampleProfiles } from "../shared.data";
import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import { createVenueBookingStore } from "../backend/components/venueBookingStore/venueBookingStore";
import { createEventStore } from "../backend/components/eventStore/eventStore";
import type { LocalAccount } from "../shared.types";

describe("App routes", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/");
    localStorage.clear();
  });

  it("allows a signed-in owner to complete their profile and persists it", async () => {
    const user = userEvent.setup();
    const account: LocalAccount = { id: "owner", username: "Band", email: "band@example.com", accountType: "band" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    localStorage.setItem("live-music-profiles", JSON.stringify([createBasicProfile(account)]));
    render(<App />);
    await user.click(screen.getByRole("link", { name: "Edit profile" }));
    await user.type(screen.getByLabelText("Location"), "London");
    await user.type(screen.getByLabelText("Description"), "Live music");
    await user.type(screen.getByLabelText("Genre"), "Soul");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("heading", { name: "Band" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("live-music-profiles") ?? "[]")[0])
      .toMatchObject({ id: "owner", location: "London", isBasic: false });
  });

  it("does not allow a signed-out user to open the editor", () => {
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    expect(screen.getByText("Sign in to edit your profile.")).toBeInTheDocument();
    expect(screen.queryByRole("form", { name: "Edit profile" })).not.toBeInTheDocument();
  });

  it("preserves newer history when saving an open profile editor", async () => {
    const user = userEvent.setup();
    const account: LocalAccount = { id: "owner", username: "Band", email: "band@example.com", accountType: "band" };
    const profile = { ...createBasicProfile(account), location: "London", description: "Live", genre: "Soul" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    localStorage.setItem("live-music-profiles", JSON.stringify([profile]));
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    const completedEvents = [{ id: "event", name: "Past", date: "2020-01-01" }];
    localStorage.setItem("live-music-profiles", JSON.stringify([{ ...profile, completedEvents }]));
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(JSON.parse(localStorage.getItem("live-music-profiles") ?? "[]")[0].completedEvents)
      .toEqual(completedEvents);
  });

  it("preserves a promoter's newer event history when saving an open editor", async () => {
    const user = userEvent.setup();
    const account: LocalAccount = { id: "owner", username: "Promoter", email: "promoter@example.com", accountType: "promoter" };
    const profile = { ...createBasicProfile(account), location: "London", description: "Live", genre: "Soul" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    localStorage.setItem("live-music-profiles", JSON.stringify([profile]));
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    const eventHistory = [{ id: "event", name: "Past", date: "2020-01-01" }];
    localStorage.setItem("live-music-profiles", JSON.stringify([{ ...profile, eventHistory }]));
    await user.type(screen.getByLabelText("Typical event sizes"), "100");
    await user.clear(screen.getByLabelText("Location"));
    await user.type(screen.getByLabelText("Location"), "Camden");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("heading", { name: "Promoter" })).toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("live-music-profiles") ?? "[]")[0])
      .toMatchObject({ eventHistory, location: "Camden" });
  });

  it("does not save edits after the local session changes", async () => {
    const user = userEvent.setup();
    const account: LocalAccount = { id: "owner", username: "Band", email: "band@example.com", accountType: "band" };
    const profile = { ...createBasicProfile(account), location: "London", description: "Live", genre: "Soul" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    localStorage.setItem("live-music-profiles", JSON.stringify([profile]));
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    localStorage.removeItem("live-music-current-account");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your session changed.");
    expect(JSON.parse(localStorage.getItem("live-music-profiles") ?? "[]")[0].isBasic).toBe(true);
  });

  it("does not recreate a profile deleted while its editor is open", async () => {
    const user = userEvent.setup();
    const account: LocalAccount = { id: "owner", username: "Band", email: "band@example.com", accountType: "band" };
    const profile = { ...createBasicProfile(account), location: "London", description: "Live", genre: "Soul" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    localStorage.setItem("live-music-profiles", JSON.stringify([profile]));
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    localStorage.setItem("live-music-profiles", "[]");
    await user.click(screen.getByRole("button", { name: "Save profile" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("Your profile changed or is no longer available.");
    expect(JSON.parse(localStorage.getItem("live-music-profiles") ?? "[]")).toEqual([]);
  });

  it("reports a missing profile instead of editing a sample", () => {
    const account: LocalAccount = { id: "owner", username: "Band", email: "band@example.com", accountType: "band" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    window.history.pushState({}, "", "/profile/edit");
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("Your profile could not be found.");
  });

  it("shows all three profile types on the home page", () => {
    render(<App />);

    expect(
      screen.getByRole("link", {
        name: /the night owls/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: /north star sessions/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: /the lantern room/i,
      }),
    ).toBeInTheDocument();
    expect(localStorage.getItem("live-music-profiles"))
      .toBeNull();
  });

  it("labels sample profiles so they are not mistaken for real users", async () => {
    const user = userEvent.setup();
    render(<App />);
    expect(screen.getAllByText("Sample profile")).toHaveLength(3);
    await user.click(screen.getByRole("link", { name: /the night owls/i }));
    expect(screen.getByText("Sample profile — for preview only.")).toBeInTheDocument();
  });

  it("removes stored sample profiles but still shows their placeholders", () => {
    const userProfile = {
      ...sampleProfiles[0],
      id: "user-profile",
      name: "User Profile",
    };
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify([...sampleProfiles, userProfile]),
    );

    render(<App />);

    expect(
      screen.getByRole("link", { name: /User Profile/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /The Night Owls/ }),
    ).toBeInTheDocument();
    expect(
      JSON.parse(
        localStorage.getItem("live-music-profiles") ?? "[]",
      ).map((profile: { id: string }) => profile.id),
    ).toEqual(["user-profile"]);
  });

  it("opens a selected profile", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", {
        name: /the lantern room/i,
      }),
    );

    expect(
      screen.getByRole("heading", {
        name: "The Lantern Room",
      }),
    ).toBeInTheDocument();

    expect(localStorage.getItem("live-music-profiles"))
      .toBeNull();
  });

  it("shows reputation calculated from submitted reviews", () => {
    localStorage.setItem(
      "live-music-reviews",
      JSON.stringify([{
        id: "review-1",
        bookingId: "booking-1",
        eventId: "event-1",
        eventTitle: "North Star Sessions",
        reviewerId: "promoter-1",
        reviewerName: "North Star",
        revieweeId: sampleProfiles[0].id,
        ratings: {
          reliability: 5,
          communication: 5,
          professionalism: 5,
          paymentReliability: 5,
          organisation: 5,
          fairness: 5,
        },
        feedback: "A great band.",
        createdAt: "2026-04-15T12:00:00.000Z",
      }]),
    );
    window.history.pushState(
      {},
      "",
      `/profiles/${sampleProfiles[0].id}`,
    );

    render(<App />);

    expect(
      screen.getByText("5.0 from 1 review"),
    ).toBeInTheDocument();
  });

  it("shows a clear message for unknown profiles", () => {
    window.history.pushState(
      {},
      "",
      "/profiles/not-here",
    );

    render(<App />);

    expect(
      screen.getByRole("heading", {
        name: "Profile not found",
      }),
    ).toBeInTheDocument();
  });

  it("shows the advertised availability of a local venue profile", () => {
    const account: LocalAccount = { id: "venue", username: "Venue", email: "venue@example.com", accountType: "venue" };
    localStorage.setItem("live-music-profiles", JSON.stringify([createBasicProfile(account)]));
    createVenueBookingStore(localStorage).saveAvailability(account, true, ["2027-06-01"]);
    window.history.pushState({}, "", "/profiles/venue");
    render(<App />);
    expect(screen.getByText("2027-06-01")).toBeInTheDocument();
    expect(screen.getByText(/requests still require venue confirmation/i)).toBeInTheDocument();
  });

  it("warns when local attendee details cannot be checked for retention", () => {
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "missing", eventTitle: "Unknown", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("attendee details");
    expect(screen.getByRole("alert")).toHaveTextContent("event");
  });

  it("reports a storage error if expired attendee details cannot be removed", () => {
    createEventStore(localStorage).save({
      id: "event", promoterId: "promoter", title: "Past show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", slots: [],
    });
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "event", eventTitle: "Past show", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("Storage unavailable.");
    });
    try {
      render(<App />);
      expect(screen.getByRole("alert")).toHaveTextContent("Storage unavailable.");
      expect(JSON.parse(localStorage.getItem("live-music-ticket-orders") ?? "[]")[0].attendeeName).toBe("Guest");
    } finally {
      failure.mockRestore();
    }
  });

  it("reports an unexpected non-Error retention failure", () => {
    createEventStore(localStorage).save({
      id: "event", promoterId: "promoter", title: "Past show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", slots: [],
    });
    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "event", eventTitle: "Past show", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    const failure = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => { throw "offline"; });
    try {
      render(<App />);
      expect(screen.getByRole("alert")).toHaveTextContent("Unknown storage error.");
      expect(JSON.parse(localStorage.getItem("live-music-ticket-orders") ?? "[]")[0].attendeeName).toBe("Guest");
    } finally {
      failure.mockRestore();
    }
  });

  it("removes expired attendee details before showing a promoter's reservations", () => {
    const account: LocalAccount = { id: "promoter", username: "Promoter", email: "p@example.com", accountType: "promoter" };
    localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
    localStorage.setItem("live-music-current-account", account.id);
    createEventStore(localStorage).save({
      id: "event", promoterId: account.id, title: "Past show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", slots: [],
    });

    localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
      id: "order", eventId: "event", eventTitle: "Past show", attendeeName: "Guest",
      attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
      createdAt: "2000-01-01T10:00:00Z",
    }]));
    window.history.pushState({}, "", "/events");
    render(<App />);
    expect(screen.getByRole("region", { name: "Ticket reservations" }))
      .toHaveTextContent("Attendee details removed");
    expect(screen.queryByText("guest@example.com")).not.toBeInTheDocument();
    expect(JSON.parse(localStorage.getItem("live-music-ticket-orders") ?? "[]")[0].attendeeName).toBeNull();
  });

  it("refreshes visible reservations when retention cleanup runs on focus", () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date("2027-03-14T18:59:59Z"));
      const account: LocalAccount = { id: "promoter", username: "Promoter", email: "p@example.com", accountType: "promoter" };
      localStorage.setItem("live-music-accounts", JSON.stringify([{ ...account, passwordHash: "hash" }]));
      localStorage.setItem("live-music-current-account", account.id);
      createEventStore(localStorage).save({
        id: "event", promoterId: account.id, title: "Past show", description: "Live",
        startsAt: "2027-02-14T19:00:00Z", location: "London", ticketPricePence: 0,
        capacity: 100, status: "completed", slots: [],
      });
      localStorage.setItem("live-music-ticket-orders", JSON.stringify([{
        id: "order", eventId: "event", eventTitle: "Past show", attendeeName: "Guest",
        attendeeEmail: "guest@example.com", quantity: 1, unitPricePence: 0, totalPence: 0,
        createdAt: "2027-02-01T10:00:00Z",
      }]));
      window.history.pushState({}, "", "/events");
      render(<App />);
      expect(screen.getByRole("region", { name: "Ticket reservations" }))
        .toHaveTextContent("guest@example.com");
      vi.setSystemTime(new Date("2027-03-14T19:00:00Z"));
      fireEvent.focus(window);
      expect(screen.getByRole("region", { name: "Ticket reservations" }))
        .not.toHaveTextContent("guest@example.com");
      expect(screen.getByRole("region", { name: "Ticket reservations" }))
        .toHaveTextContent("Attendee details removed");
    } finally {
      vi.useRealTimers();
    }
  });

  it("reports inconsistent event history instead of showing an unverified venue association", () => {
    const account: LocalAccount = { id: "venue", username: "Venue", email: "v@example.com", accountType: "venue" };
    localStorage.setItem("live-music-profiles", JSON.stringify([createBasicProfile(account)]));
    createEventStore(localStorage).save({
      id: "event", promoterId: "promoter", title: "Completed show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", venueId: "different-venue", slots: [],
    });
    localStorage.setItem("live-music-venue-bookings", JSON.stringify([{
      id: "request", eventId: "event", eventTitle: "Completed show", promoterId: "promoter",
      promoterName: "Promoter", venueId: account.id, status: "accepted",
      requestedAt: "2000-01-01T10:00:00Z", respondedAt: "2000-01-01T11:00:00Z",
    }]));
    window.history.pushState({}, "", "/profiles/venue");
    render(<App />);
    expect(screen.getByRole("alert")).toHaveTextContent("inconsistent");
    expect(screen.queryByText("Completed show")).not.toBeInTheDocument();
  });

  it("reports an unexpected failure when loading completed event history", () => {
    const account: LocalAccount = { id: "venue", username: "Venue", email: "v@example.com", accountType: "venue" };
    localStorage.setItem("live-music-profiles", JSON.stringify([createBasicProfile(account)]));
    window.history.pushState({}, "", "/profiles/venue");
    const original = Storage.prototype.getItem;
    const failure = vi.spyOn(Storage.prototype, "getItem").mockImplementation(function (this: Storage, key) {
      if (key === "live-music-events") throw "offline";
      return original.call(this, key);
    });
    try {
      render(<App />);
      expect(screen.getByText("Could not load completed event history.")).toHaveAttribute("role", "alert");
      expect(screen.queryByText("No completed events yet.")).not.toBeInTheDocument();
    } finally {
      failure.mockRestore();
    }
  });

  it("shows actual completed events on a local promoter profile", () => {
    const account: LocalAccount = { id: "promoter", username: "Promoter", email: "promoter@example.com", accountType: "promoter" };
    localStorage.setItem("live-music-profiles", JSON.stringify([createBasicProfile(account)]));
    createEventStore(localStorage).save({
      id: "event", promoterId: account.id, title: "Completed show", description: "Live",
      startsAt: "2000-01-01T19:00:00Z", location: "London", ticketPricePence: 0,
      capacity: 100, status: "completed", slots: [],
    });
    window.history.pushState({}, "", "/profiles/promoter");
    render(<App />);
    expect(screen.getByRole("region", { name: "Completed event history" }))
      .toHaveTextContent("Completed show");
    expect(screen.queryByText("Events: 0")).not.toBeInTheDocument();
  });

  it("shows the dashboard sign-in prompt when signed out", () => {
    window.history.pushState({}, "", "/dashboard");

    render(<App />);

    expect(
      screen.getByRole("heading", {
        name: "Your backstage starts here",
      }),
    ).toBeInTheDocument();
    expect(
      screen.queryByRole("link", { name: "Dashboard" }),
    ).not.toBeInTheDocument();
  });

  it("provides an accessible link back to profile discovery", async () => {
    const user = userEvent.setup();
    render(<App />);
    await user.click(screen.getByRole("link", { name: /the night owls/i }));
    await user.click(screen.getByRole("link", { name: "Back to profiles" }));
    expect(screen.getByRole("link", { name: /north star sessions/i })).toBeInTheDocument();
  });

  it("returns to the profile previews when the details pane is clicked", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", {
        name: /the night owls/i,
      }),
    );
    expect(
      screen.getByRole("heading", {
        name: "The Night Owls",
      }),
    ).toBeInTheDocument();

    await user.click(screen.getByRole("article"));

    expect(
      screen.getByRole("link", {
        name: /the night owls/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: /north star sessions/i,
      }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", {
        name: /the lantern room/i,
      }),
    ).toBeInTheDocument();
  });

  it("does not return to previews when a profile link is clicked", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", {
        name: /the night owls/i,
      }),
    );

    const contactLink = screen.getByRole("link", {
      name: "Contact",
    });
    contactLink.addEventListener(
      "click",
      (event) => event.preventDefault(),
      { once: true },
    );
    await user.click(contactLink);

    expect(
      screen.getByRole("heading", {
        name: "The Night Owls",
      }),
    ).toBeInTheDocument();
  });

  it("registers a local account", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );
    fireEvent.change(
      screen.getByLabelText("Username"),
      { target: { value: "North Star" } },
    );
    fireEvent.change(
      screen.getByLabelText("Email"),
      { target: { value: "promoter@example.com" } },
    );
    fireEvent.change(
      screen.getByLabelText("Password"),
      { target: { value: "stagepass123" } },
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "promoter",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Join",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "Account created for North Star.",
      );
  });

  it("creates a basic profile when registering an account", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );
    fireEvent.change(
      screen.getByLabelText("Username"),
      { target: { value: "Fresh Band" } },
    );
    fireEvent.change(
      screen.getByLabelText("Email"),
      { target: { value: "fresh@example.com" } },
    );
    fireEvent.change(
      screen.getByLabelText("Password"),
      { target: { value: "stagepass123" } },
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "band",
    );
    await user.click(
      screen.getByRole("button", { name: "Join" }),
    );
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Account created for Fresh Band.");

    await user.click(
      screen.getByRole("link", { name: "Harmonise" }),
    );
    expect(
      screen.getByRole("link", { name: /The Night Owls/ }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: /North Star Sessions/ }),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole("link", { name: /Fresh Band/ }),
    );

    expect(
      screen.getByRole("heading", { name: "Fresh Band" }),
    ).toBeInTheDocument();
    expect(
      screen.getByRole("link", { name: "Contact" }),
    ).toHaveAttribute("href", "mailto:fresh@example.com");
    const storedProfiles = JSON.parse(
      localStorage.getItem("live-music-profiles") ?? "[]",
    ) as Array<{ id: string }>;
    expect(storedProfiles).toHaveLength(1);
    expect(storedProfiles.some((profile) =>
      sampleProfiles.some((sample) => sample.id === profile.id),
    )).toBe(false);
  });

  it("does not display placeholders when three real profiles exist", () => {
    const accounts: LocalAccount[] = [
      {
        id: "user-band",
        username: "User Band",
        email: "band@example.com",
        accountType: "band",
      },
      {
        id: "user-promoter",
        username: "User Promoter",
        email: "promoter@example.com",
        accountType: "promoter",
      },
      {
        id: "user-venue",
        username: "User Venue",
        email: "venue@example.com",
        accountType: "venue",
      },
    ];
    localStorage.setItem(
      "live-music-profiles",
      JSON.stringify(accounts.map(createBasicProfile)),
    );

    render(<App />);

    for (const account of accounts) {
      expect(
        screen.getByRole("link", {
          name: new RegExp(account.username),
        }),
      ).toBeInTheDocument();
    }
    expect(
      screen.queryByRole("link", { name: /The Night Owls/ }),
    ).not.toBeInTheDocument();
  });

  it("reports incorrect login credentials", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Sign in" }),
    );
    await user.type(
      screen.getByLabelText("Email"),
      "band@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "Email or password is incorrect.",
      );
  });

  it("reports duplicate registration", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );

    for (let attempt = 0; attempt < 2; attempt += 1) {
      fireEvent.change(
        screen.getByLabelText("Username"),
        { target: { value: "North Star" } },
      );
      fireEvent.change(
        screen.getByLabelText("Email"),
        { target: { value: "Duplicate@example.com" } },
      );
      fireEvent.change(
        screen.getByLabelText("Password"),
        { target: { value: "stagepass123" } },
      );
      await user.selectOptions(
        screen.getByLabelText("Account type"),
        "promoter",
      );
      await user.click(
        screen.getByRole("button", {
          name: "Join",
        }),
      );

      if (attempt === 0) {
        await screen.findByText(
          "Account created for North Star.",
        );
      }
    }

    expect(
      await screen.findByText(
        "An account already uses that email.",
      ),
    ).toBeInTheDocument();
  }, 15_000);

  it("signs in with a registered account", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );
    fireEvent.change(
      screen.getByLabelText("Username"),
      { target: { value: "Lantern Room" } },
    );
    fireEvent.change(
      screen.getByLabelText("Email"),
      { target: { value: "venue@example.com" } },
    );
    fireEvent.change(
      screen.getByLabelText("Password"),
      { target: { value: "stagepass123" } },
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "venue",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Join",
      }),
    );
    await screen.findByText(
      "Account created for Lantern Room.",
    );

    await user.click(
      screen.getByRole("link", { name: "Sign in" }),
    );
    fireEvent.change(
      screen.getByLabelText("Email"),
      { target: { value: "venue@example.com" } },
    );
    fireEvent.change(
      screen.getByLabelText("Password"),
      { target: { value: "stagepass123" } },
    );
    await user.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Signed in as Lantern Room.");
    expect(
      screen.getByRole("button", { name: "Sign out" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("button", { name: "Sign out" }),
    );

    expect(
      screen.getByRole("link", { name: "Sign in" }),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole("link", { name: "Events" }),
    );

    expect(
      screen.getByText(
        "Sign in with a promoter account to publish events.",
      ),
    ).toBeInTheDocument();
  }, 15_000);

  it("shows a not-found page for unknown routes", () => {
    window.history.pushState({}, "", "/unknown");

    render(<App />);

    expect(
      screen.getByRole("heading", {
        name: "Page not found",
      }),
    ).toBeInTheDocument();
  });
});
