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

  it("discloses that local authentication is not active", async () => {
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
        "Account authentication is not connected yet.",
      );
  });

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
