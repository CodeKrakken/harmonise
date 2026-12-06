import { fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type { HasuraClient } from "../../../backend/hasura/hasuraClient";
import { RemoteAuthPage } from "./RemoteAuthPage";

const clerk = vi.hoisted(() => ({
  activateSignIn: vi.fn(),
  activateSignUp: vi.fn(),
  signInCreate: vi.fn(),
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
    signIn: { create: clerk.signInCreate },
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

function createClient(): {
  client: HasuraClient;
  request: ReturnType<typeof vi.fn>;
} {
  const request = vi.fn(async (
    query: string,
    _variables?: Record<string, unknown>,
  ): Promise<unknown> => {
    const result: Record<string, unknown> = {};
    for (const match of query.matchAll(/(insert_[a-z_]+_one)\s*\(/g)) {
      const operation = match[1];
      result[operation] = operation === "insert_user_accounts_one" ||
        operation === "insert_profiles_one"
        ? { id: "clerk-user-id" }
        : { profile_id: "clerk-user-id" };
    }

    return result;
  });
  const client: HasuraClient = {
    request: async <Data,>(
      query: string,
      variables?: Record<string, unknown>,
    ): Promise<Data> =>
      await request(query, variables) as Data,
  };

  return { client, request };
}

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
  beforeEach(() => {
    clerk.activateSignIn.mockReset();
    clerk.activateSignUp.mockReset();
    clerk.signInCreate.mockReset();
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
    const { client, request } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    "verifies email and provisions the %s account and profile",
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
      const { client, request } = createClient();
      render(
        <RemoteAuthPage
          mode="register"
          client={client}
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
      expect(request).toHaveBeenCalledOnce();
      expect(request.mock.calls[0][0])
        .toContain(`insert_${accountType}_profiles_one`);
      expect(request.mock.calls[0][1]).toMatchObject({
        account: { account_type: accountType },
        profile: { account_type: accountType },
      });
      expect(onAuthenticated).toHaveBeenCalledWith({
        id: "clerk-user-id",
        email: "artist@example.com",
        username: "Night Owls",
        accountType,
      });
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
    const { client, request } = createClient();
    const user = userEvent.setup();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    expect(request).toHaveBeenCalledOnce();
    expect(onAuthenticated).toHaveBeenCalledOnce();
  });

  it("provisions accounts when Clerk completes sign-up without verification", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    const onAuthenticated = vi.fn();
    const { client, request } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();

    expect(request).toHaveBeenCalledOnce();
    expect(onAuthenticated).toHaveBeenCalledOnce();
    expect(await screen.findByRole("status"))
      .toHaveTextContent("Account created for Night Owls.");
  });

  it.each(["promoter", "venue"] as const)(
    "provisions a completed %s signup",
    async (accountType) => {
      clerk.signUpCreate.mockResolvedValue({
        status: "complete",
        createdSessionId: "session-id",
      });
      clerk.signUpData.unsafeMetadata = {
        accountType,
        username: "Night Owls",
      };
      const onAuthenticated = vi.fn();
      const { client } = createClient();
      render(
        <RemoteAuthPage
          mode="register"
          client={client}
          onAuthenticated={onAuthenticated}
        />,
      );

      await fillRegistrationForm(accountType);

      expect(onAuthenticated).toHaveBeenCalledWith(
        expect.objectContaining({ accountType }),
      );
    },
  );

  it("reports incomplete Clerk signup details", async () => {
    clerk.signUpCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    clerk.signUpData.unsafeMetadata = {
      accountType: "artist",
      username: "Night Owls",
    };
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    const { client, request } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
        onAuthenticated={onAuthenticated}
      />,
    );

    await fillRegistrationForm();

    expect(onAuthenticated).toHaveBeenCalledWith(
      expect.objectContaining({ username: "Night Owls" }),
    );
  });

  it("signs in and delegates account loading to the app", async () => {
    clerk.signInCreate.mockResolvedValue({
      status: "complete",
      createdSessionId: "session-id",
    });
    const onAuthenticated = vi.fn();
    const { client, request } = createClient();
    render(
      <RemoteAuthPage
        mode="login"
        client={client}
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

  it("reports Clerk errors from registration", async () => {
    clerk.signUpCreate.mockRejectedValue(
      new Error("Email address is already in use."),
    );
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
        onAuthenticated={vi.fn()}
      />,
    );

    await fillRegistrationForm();

    expect(await screen.findByRole("status"))
      .toHaveTextContent("Email address is already in use.");
  });

  it("reports when Clerk is still loading during registration", async () => {
    clerk.signUpLoaded = false;
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
    const { client } = createClient();
    const { rerender } = render(
      <RemoteAuthPage
        mode="login"
        client={client}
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
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="login"
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="login"
        client={client}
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
    const { client } = createClient();
    render(
      <RemoteAuthPage
        mode="login"
        client={client}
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
    const { client } = createClient();
    const { rerender } = render(
      <RemoteAuthPage
        mode="register"
        client={client}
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
        client={client}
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
