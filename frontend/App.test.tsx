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
    fireEvent.change(
      screen.getByLabelText("Name"),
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
        screen.getByLabelText("Name"),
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
      screen.getByLabelText("Name"),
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
