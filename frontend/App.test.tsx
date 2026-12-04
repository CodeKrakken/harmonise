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
} from "vitest";

import { App } from "./App";
import { sampleProfiles } from "../shared.data";
import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { LocalAccount } from "../shared.types";

describe("App routes", () => {
  beforeEach(() => {
    window.history.pushState({}, "", "/");
    localStorage.clear();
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

    expect(screen.getByRole("status"))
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
