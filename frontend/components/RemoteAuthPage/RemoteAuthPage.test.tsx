import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { RemoteAuthPage } from "./RemoteAuthPage";

const clerk = vi.hoisted(() => ({
  activateSignIn: vi.fn(),
  activateSignUp: vi.fn(),
  signInCreate: vi.fn(),
  prepareSecondFactor: vi.fn(),
  attemptSecondFactor: vi.fn(),
  signUpCreate: vi.fn(),
  prepareEmailVerification: vi.fn(),
  attemptEmailVerification: vi.fn(),
  signInLoaded: true,
  signUpLoaded: true,
  signUpData: {
    createdSessionId: "session-id",
    createdUserId: "clerk-user-id",
    emailAddress: "artist@example.com",
    firstName: "Night Owls",
    unsafeMetadata: {
      accountType: "band" as unknown,
      username: "Night Owls" as unknown,
    },
  },
}));

vi.mock("@clerk/react/legacy", () => ({
  useSignIn: () => ({
    isLoaded: clerk.signInLoaded,
    signIn: !clerk.signInLoaded ? undefined : {
      create: clerk.signInCreate,
      prepareSecondFactor: clerk.prepareSecondFactor,
      attemptSecondFactor: clerk.attemptSecondFactor,
    },
    setActive: clerk.activateSignIn,
  }),
  useSignUp: () => ({
    isLoaded: clerk.signUpLoaded,
    signUp: {
      ...clerk.signUpData,
      create: clerk.signUpCreate,
      prepareEmailAddressVerification:
        clerk.prepareEmailVerification,
      attemptEmailAddressVerification:
        clerk.attemptEmailVerification,
    },
    setActive: clerk.activateSignUp,
  }),
}));

const request = vi.fn();

async function fillRegistrationForm(
  accountType: "band" | "promoter" | "venue" = "band",
): Promise<void> {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText("Username"), "Night Owls");
  await user.type(
    screen.getByLabelText("Email"),
    "artist@example.com",
  );
  await user.type(
    screen.getByLabelText("Password"),
    "stagepass123",
  );
  await user.selectOptions(
    screen.getByLabelText("Account type"),
    accountType,
  );
  await user.click(screen.getByRole("button", { name: "Join" }));
}

describe("RemoteAuthPage", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  beforeEach(() => {
    request.mockReset();
    vi.stubGlobal("fetch", request);
    clerk.activateSignIn.mockReset();
    clerk.activateSignUp.mockReset();
    clerk.signInCreate.mockReset();
    clerk.prepareSecondFactor.mockReset();
    clerk.attemptSecondFactor.mockReset();
    clerk.signUpCreate.mockReset();
    clerk.prepareEmailVerification.mockReset();
    clerk.attemptEmailVerification.mockReset();
    clerk.signInLoaded = true;
    clerk.signUpLoaded = true;
    Object.assign(clerk.signUpData, {
      createdSessionId: "session-id",
      createdUserId: "clerk-user-id",
      emailAddress: "artist@example.com",
      firstName: "Night Owls",
      unsafeMetadata: {
        accountType: "band",
        username: "Night Owls",
      },
    });
  });

  it("starts email verification for new accounts", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "missing_requirements",
      unverifiedFields: ["email_address"],
    });
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();

    expect(clerk.signUpCreate).toHaveBeenCalledWith({
      emailAddress: "artist@example.com",
      password: "stagepass123",
      firstName: "Night Owls",
      unsafeMetadata: {
        accountType: "band",
        username: "Night Owls",
      },
    });
    expect(clerk.prepareEmailVerification)
      .toHaveBeenCalledWith({ strategy: "email_code" });
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Check your email for a verification code.");
    expect(request).not.toHaveBeenCalled();
    expect(
      screen.getByRole("form", { name: "Email verification form" }),
    ).toBeInTheDocument();
  });

  it.each(["band", "promoter", "venue"] as const)(
    "verifies email for the %s account without provisioning it",
    async (accountType) => {
      clerk.signUpCreate.mockResolvedValue({
        status: "missing_requirements",
        unverifiedFields: ["email_address"],
      });
      clerk.attemptEmailVerification.mockResolvedValue({
        status: "complete",
      });
      clerk.signUpData.unsafeMetadata = {
        accountType,
        username: "Night Owls",
      };
      const onAuthenticated = vi.fn();
      render(
        <RemoteAuthPage
          mode="register"
          onAuthenticated={onAuthenticated}
        />,
      );

      await fillRegistrationForm(accountType);
      await screen.findByRole("form", {
        name: "Email verification form",
      });
      await userEvent.setup().type(
        screen.getByLabelText("Verification code"),
        "123456",
      );
      await userEvent.setup().click(
        screen.getByRole("button", { name: "Verify email" }),
      );

      expect(clerk.attemptEmailVerification)
        .toHaveBeenCalledWith({ code: "123456" });
      expect(clerk.activateSignUp)
        .toHaveBeenCalledWith({ session: "session-id" });
      expect(request).not.toHaveBeenCalled();
      expect(onAuthenticated).toHaveBeenCalledOnce();
      expect(onAuthenticated).toHaveBeenCalledWith();
      expect(await screen.findByRole("status"))
        .toHaveTextContent("Account created and email verified.");
    },
  );

  it("allows a corrected verification code to complete registration", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "missing_requirements",
      unverifiedFields: ["email_address"],
    });
    clerk.attemptEmailVerification
      .mockRejectedValueOnce({
        errors: [{ longMessage: "That verification code is incorrect." }],
      })
      .mockResolvedValueOnce({ status: "complete" });
    const onAuthenticated = vi.fn();
    const user = userEvent.setup();
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();
    await screen.findByRole("form", { name: "Email verification form" });
    await user.type(screen.getByLabelText("Verification code"), "000000");
    await user.click(screen.getByRole("button", { name: "Verify email" }));
    expect(await screen.findByRole("status"))
      .toHaveTextContent("That verification code is incorrect.");
    expect(request).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText("Verification code"));
    await user.type(screen.getByLabelText("Verification code"), "123456");
    await user.click(screen.getByRole("button", { name: "Verify email" }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Account created and email verified.");
    expect(request).not.toHaveBeenCalled();
    expect(onAuthenticated).toHaveBeenCalledOnce();
  });

  it("leaves account provisioning to the app when Clerk completes sign-up without verification", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    const onAuthenticated = vi.fn();
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();

    expect(request).not.toHaveBeenCalled();
    expect(onAuthenticated).toHaveBeenCalledOnce();
    expect(onAuthenticated).toHaveBeenCalledWith();
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Account created for Night Owls.");
  });

  it("reports incomplete Clerk signup details", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    clerk.signUpData.unsafeMetadata = {
      accountType: "artist",
      username: "Night Owls",
    };
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();

    expect(await screen.findByRole("status"))
      .toHaveTextContent(
        "Sign-up details are incomplete. Restart registration.",
      );
  });

  it.each([
    { username: "", firstName: "Night Owls" },
    { username: undefined, firstName: "" },
  ])("rejects signup without a usable username", async ({
    username,
    firstName,
  }) => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    clerk.signUpData.firstName = firstName;
    clerk.signUpData.unsafeMetadata = {
      accountType: "band",
      username,
    };
    const onAuthenticated = vi.fn();
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();

    expect(await screen.findByRole("status"))
      .toHaveTextContent(
        "Sign-up details are incomplete. Restart registration.",
      );
    expect(clerk.activateSignUp).not.toHaveBeenCalled();
    expect(request).not.toHaveBeenCalled();
    expect(onAuthenticated).not.toHaveBeenCalled();
  });

  it("uses the Clerk first name when username metadata is missing", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    clerk.signUpData.unsafeMetadata = {
      accountType: "band",
      username: undefined,
    };
    const onAuthenticated = vi.fn();
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();

    expect(clerk.activateSignUp)
      .toHaveBeenCalledWith({ session: "session-id" });
    expect(onAuthenticated).toHaveBeenCalledOnce();
  });

  it("signs in and delegates account loading to the app", async () => {
    clerk.signInCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    const onAuthenticated = vi.fn();
    render(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={onAuthenticated}
      />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText("Email"),
      "artist@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.click(screen.getByRole("button", { name: "Sign in" }));

    expect(clerk.signInCreate).toHaveBeenCalledWith({
      identifier: "artist@example.com",
      password: "stagepass123",
    });
    expect(clerk.activateSignIn)
      .toHaveBeenCalledWith({ session: "session-id" });
    expect(onAuthenticated).toHaveBeenCalledOnce();
    expect(request).not.toHaveBeenCalled();
  });

  describe("new-device sign-in verification", () => {
    async function startDeviceVerification() {
      clerk.signInCreate.mockResolvedValue({ status: "needs_client_trust" });
      const onAuthenticated = vi.fn();
      const user = userEvent.setup();
      render(<RemoteAuthPage mode="login" onAuthenticated={onAuthenticated} />);
      await user.type(screen.getByLabelText("Email"), "artist@example.com");
      await user.type(screen.getByLabelText("Password"), "stagepass123");
      await user.click(screen.getByRole("button", { name: "Sign in" }));
      await screen.findByRole("form", { name: "Device verification form" });
      return { user, onAuthenticated };
    }

    it("sends an email code, verifies it and activates the session without provisioning", async () => {
      clerk.attemptSecondFactor.mockResolvedValue({
        status: "complete",
        createdSessionId: "trusted-session",
      });
      const { user, onAuthenticated } = await startDeviceVerification();

      expect(clerk.prepareSecondFactor).toHaveBeenCalledWith({ strategy: "email_code" });
      await user.type(screen.getByLabelText("Verification code"), " 424242 ");
      await user.click(screen.getByRole("button", { name: "Verify device" }));

      expect(clerk.attemptSecondFactor)
        .toHaveBeenCalledWith({ strategy: "email_code", code: "424242" });
      expect(clerk.activateSignIn).toHaveBeenCalledWith({ session: "trusted-session" });
      expect(onAuthenticated).toHaveBeenCalledOnce();
      expect(request).not.toHaveBeenCalled();
    });

    it("shows invalid-code errors, keeps the form and does not activate a session", async () => {
      clerk.attemptSecondFactor
        .mockRejectedValueOnce({ errors: [{ longMessage: "That code is incorrect." }] })
        .mockResolvedValueOnce({ status: "needs_client_trust" });
      const { user, onAuthenticated } = await startDeviceVerification();

      await user.type(screen.getByLabelText("Verification code"), "000000");
      await user.click(screen.getByRole("button", { name: "Verify device" }));
      expect(await screen.findByRole("status")).toHaveTextContent("That code is incorrect.");

      await user.click(screen.getByRole("button", { name: "Verify device" }));
      expect(await screen.findByRole("status"))
        .toHaveTextContent("Verification is not complete. Check the code and try again.");
      expect(clerk.activateSignIn).not.toHaveBeenCalled();
      expect(onAuthenticated).not.toHaveBeenCalled();
    });

    it("reports when Clerk is no longer loaded during device verification", async () => {
      const { user } = await startDeviceVerification();
      clerk.signInLoaded = false;
      await user.type(screen.getByLabelText("Verification code"), "1");
      fireEvent.submit(screen.getByRole("form", { name: "Device verification form" }));

      expect(await screen.findByRole("status")).toHaveTextContent("Clerk is still loading.");
    });

    it("resends the code and reports resend failures", async () => {
      const { user } = await startDeviceVerification();

      await user.click(screen.getByRole("button", { name: "Resend code" }));
      expect(await screen.findByRole("status")).toHaveTextContent("We sent a new verification code.");
      expect(clerk.prepareSecondFactor).toHaveBeenCalledTimes(2);

      clerk.prepareSecondFactor.mockRejectedValueOnce(new Error("Too many requests."));
      await user.click(screen.getByRole("button", { name: "Resend code" }));
      expect(await screen.findByRole("status")).toHaveTextContent("Too many requests.");
    });
  });

  it("reports Clerk errors from registration", async () => {
    clerk.signUpCreate.mockRejectedValue(
      new Error("Email address is already in use."),
    );
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Email address is already in use.");
  });

  it("reports when Clerk is still loading during registration", async () => {
    clerk.signUpLoaded = false;
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Username"), "Night Owls");
    await user.type(
      screen.getByLabelText("Email"),
      "artist@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.selectOptions(
      screen.getByLabelText("Account type"),
      "band",
    );
    fireEvent.submit(screen.getByRole("form", {
      name: "Registration form",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Clerk is still loading.");
  });

  it("reports when email verification remains incomplete", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "missing_requirements",
      unverifiedFields: ["email_address"],
    });
    clerk.attemptEmailVerification.mockResolvedValue({
      status: "missing_requirements",
    });
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();
    await screen.findByRole("form", {
      name: "Email verification form",
    });
    fireEvent.change(screen.getByLabelText("Verification code"), {
      target: { value: "000000" },
    });
    await userEvent.setup().click(
      screen.getByRole("button", { name: "Verify email" }),
    );

    expect(await screen.findByRole("status"))
      .toHaveTextContent(
        "Email verification is not complete. Check the code and try again.",
      );
  });

  it("reports incomplete sign-up requirements", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "missing_requirements",
      unverifiedFields: [],
    });
    render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();

    expect(await screen.findByRole("status"))
      .toHaveTextContent(
        "Clerk requires an unsupported sign-up step.",
      );
  });

  it("reports sign-in requirements and Clerk failures", async () => {
    clerk.signInCreate.mockResolvedValue({
      status: "needs_second_factor",
    });
    const { rerender } = render(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(screen.getByLabelText("Email"), "a@example.com");
    await user.type(screen.getByLabelText("Password"), "password123");
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("status"))
      .toHaveTextContent("This account requires an additional verification step.");

    clerk.signInCreate.mockRejectedValue({
      errors: [{ longMessage: "Password is incorrect." }],
    });
    rerender(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={vi.fn()}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Password is incorrect.");

    clerk.signInCreate.mockRejectedValue({
      errors: [
        null,
        {},
        { message: "Use a different password." },
      ],
    });
    await user.click(screen.getByRole("button", { name: "Sign in" }));
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Use a different password.");
  });

  it("uses a generic message for unstructured Clerk errors", async () => {
    clerk.signInCreate.mockRejectedValue("network unavailable");
    render(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText("Email"),
      "artist@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.click(screen.getByRole("button", {
      name: "Sign in",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Authentication could not be completed.");

    clerk.signInCreate.mockRejectedValue({ errors: [null, {}] });
    await user.click(screen.getByRole("button", {
      name: "Sign in",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Authentication could not be completed.");
  });

  it("reports when Clerk is still loading during sign-in", async () => {
    clerk.signInLoaded = false;
    render(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText("Email"),
      "artist@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    fireEvent.submit(screen.getByRole("form", {
      name: "Sign-in form",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Clerk is still loading.");
  });

  it("reports sign-in results without a completed session", async () => {
    clerk.signInCreate.mockResolvedValue({
      status: "missing_requirements",
    });
    render(
      <RemoteAuthPage
        mode="login"
        onAuthenticated={vi.fn()}
      />,
    );
    const user = userEvent.setup();
    await user.type(
      screen.getByLabelText("Email"),
      "artist@example.com",
    );
    await user.type(
      screen.getByLabelText("Password"),
      "stagepass123",
    );
    await user.click(screen.getByRole("button", {
      name: "Sign in",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Clerk could not complete sign-in.");
  });

  it("reports when Clerk is still loading during email verification", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "missing_requirements",
      unverifiedFields: ["email_address"],
    });
    const { rerender } = render(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();
    await screen.findByRole("form", {
      name: "Email verification form",
    });

    clerk.signUpLoaded = false;
    rerender(
      <RemoteAuthPage
        mode="register"
        onAuthenticated={vi.fn()}
      />,
    );
    fireEvent.submit(screen.getByRole("form", {
      name: "Email verification form",
    }));

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Clerk is still loading.");
  });
});
