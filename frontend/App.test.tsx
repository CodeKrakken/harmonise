import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import {
  beforeEach,
  describe,
  expect,
  it,
} from "vitest";

import { App } from "./App";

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

  it("registers a local account", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );
    await user.type(
      screen.getByLabelText("Name"),
      "North Star",
    );
    await user.type(
      screen.getByLabelText("Email"),
      "promoter@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "promoter",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Create account",
      }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent(
        "Account created for North Star.",
      );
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
      await user.clear(screen.getByLabelText("Name"));
      await user.clear(screen.getByLabelText("Email"));
      await user.clear(screen.getByLabelText("Password"));
      await user.type(
        screen.getByLabelText("Name"),
        "North Star",
      );
      await user.type(
        screen.getByLabelText("Email"),
        "Duplicate@example.com",
      );
      await user.type(
        screen.getByLabelText("Password"),
        "stagepass123",
      );
      await user.selectOptions(
        screen.getByLabelText("Account type"),
        "promoter",
      );
      await user.click(
        screen.getByRole("button", {
          name: "Create account",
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
  }, 10_000);

  it("signs in with a registered account", async () => {
    const user = userEvent.setup();

    render(<App />);
    await user.click(
      screen.getByRole("link", { name: "Join" }),
    );
    await user.type(
      screen.getByLabelText("Name"),
      "Lantern Room",
    );
    await user.type(
      screen.getByLabelText("Email"),
      "venue@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "venue",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Create account",
      }),
    );
    await screen.findByText(
      "Account created for Lantern Room.",
    );

    await user.click(
      screen.getByRole("link", { name: "Sign in" }),
    );
    await user.clear(screen.getByLabelText("Email"));
    await user.clear(screen.getByLabelText("Password"));
    await user.type(
      screen.getByLabelText("Email"),
      "venue@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(screen.getByRole("status"))
      .toHaveTextContent("Signed in as Lantern Room.");
  }, 10_000);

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
