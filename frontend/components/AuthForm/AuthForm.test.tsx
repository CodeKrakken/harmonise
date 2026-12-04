import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";

import { AuthForm } from "./AuthForm";

describe("AuthForm", () => {
  it("registers an account with its selected type", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <AuthForm
        mode="register"
        onSubmit={onSubmit}
      />,
    );

    await user.type(
      screen.getByLabelText("Username"),
      "The Night Owls",
    );
    await user.type(
      screen.getByLabelText("Email"),
      "band@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "band",
    );
    await user.click(
      screen.getByRole("button", {
        name: "Join",
      }),
    );

    expect(onSubmit).toHaveBeenCalledWith({
      username: "The Night Owls",
      email: "band@example.com",
      password: "stagepass123",
      accountType: "band",
    });
  });

  it("requires registration details", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <AuthForm
        mode="register"
        onSubmit={onSubmit}
      />,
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
      screen.getByRole("button", {
        name: "Join",
      }),
    );

    expect(onSubmit).not.toHaveBeenCalled();
    expect(screen.getByRole("alert"))
      .toHaveTextContent(
        "Add a username and choose an account type.",
      );
  });

  it("reports invalid login details", async () => {
    const user = userEvent.setup();

    render(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
      />,
    );

    await user.type(
      screen.getByLabelText("Email"),
      "not-an-email",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "short",
    );
    await user.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(screen.getByRole("alert"))
      .toHaveTextContent("Enter a valid email address.");
  });

  it("requires a password of at least eight characters", async () => {
    const user = userEvent.setup();

    render(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
      />,
    );

    await user.type(
      screen.getByLabelText("Email"),
      "band@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "short",
    );
    await user.click(
      screen.getByRole("button", { name: "Sign in" }),
    );

    expect(screen.getByRole("alert"))
      .toHaveTextContent(
        "Password must be at least 8 characters.",
      );
  });

  it("requires an account type when registering", async () => {
    const user = userEvent.setup();

    render(
      <AuthForm
        mode="register"
        onSubmit={vi.fn()}
      />,
    );

    await user.type(
      screen.getByLabelText("Username"),
      "The Night Owls",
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
      screen.getByRole("button", {
        name: "Join",
      }),
    );

    expect(screen.getByRole("alert"))
      .toHaveTextContent(
        "Add a username and choose an account type.",
      );
  });

  it("submits valid login details", async () => {
    const user = userEvent.setup();
    const onSubmit = vi.fn();

    render(
      <AuthForm
        mode="login"
        onSubmit={onSubmit}
      />,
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

    expect(onSubmit).toHaveBeenCalledWith({
      email: "band@example.com",
      password: "stagepass123",
    });
  });

  it("shows login fields without registration fields", () => {
    render(
      <AuthForm
        mode="login"
        onSubmit={vi.fn()}
      />,
    );

    expect(screen.getByLabelText("Email"))
      .toBeInTheDocument();
    expect(screen.getByLabelText("Password"))
      .toBeInTheDocument();
    expect(
      screen.queryByLabelText("Account type"),
    ).not.toBeInTheDocument();
  });

  it("disables submission while authentication is pending", () => {
    render(
      <AuthForm
        mode="login"
        disabled
        onSubmit={vi.fn()}
      />,
    );

    expect(
      screen.getByRole("button", { name: "Sign in" }),
    ).toBeDisabled();
  });
});
