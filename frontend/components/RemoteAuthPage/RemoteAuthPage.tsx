import { useState } from "react";
import {
  useSignIn,
  useSignUp,
} from "@clerk/react/legacy";

import type { AccountType } from "../../../shared.types";
import { AuthForm } from "../AuthForm/AuthForm";
import type { AuthSubmission } from "../AuthForm/AuthForm";

type RemoteAuthPageProps = {
  mode: "login" | "register";
  onAuthenticated: () => void;
};

function isAccountType(value: unknown): value is AccountType {
  return (
    value === "band" ||
    value === "promoter" ||
    value === "venue"
  );
}

function getErrorMessage(error: unknown): string {
  if (
    typeof error === "object" &&
    error !== null &&
    "errors" in error &&
    Array.isArray(error.errors)
  ) {
    const messages = error.errors.flatMap((item) => {
      if (typeof item !== "object" || item === null) {
        return [];
      }

      if ("longMessage" in item && typeof item.longMessage === "string") {
        return [item.longMessage];
      }
      if ("message" in item && typeof item.message === "string") {
        return [item.message];
      }
      return [];
    });

    if (messages.length > 0) {
      return messages.join(" ");
    }
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Authentication could not be completed.";
}

function RemoteAuthPage({
  mode,
  onAuthenticated,
}: RemoteAuthPageProps) {
  const { isLoaded: signInLoaded, signIn, setActive: activateSignIn } =
    useSignIn();
  const { isLoaded: signUpLoaded, signUp, setActive: activateSignUp } =
    useSignUp();
  const [verificationPending, setVerificationPending] =
    useState(false);
  const [verificationCode, setVerificationCode] =
    useState("");
  const [deviceVerification, setDeviceVerification] =
    useState(false);
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);

  async function completeSignUp(): Promise<void> {
    if (
      !signUpLoaded ||
      !signUp ||
      !activateSignUp ||
      !signUp.createdSessionId ||
      !signUp.createdUserId ||
      !signUp.emailAddress ||
      !isAccountType(signUp.unsafeMetadata.accountType)
    ) {
      throw new Error(
        "Sign-up details are incomplete. Restart registration.",
      );
    }

    const username = typeof signUp.unsafeMetadata.username === "string"
      ? signUp.unsafeMetadata.username
      : signUp.firstName;
    if (!username) {
      throw new Error(
        "Sign-up details are incomplete. Restart registration.",
      );
    }

    await activateSignUp({ session: signUp.createdSessionId });
    onAuthenticated();
  }

  async function submit(
    data: AuthSubmission,
  ): Promise<void> {
    setBusy(true);
    setNotice("");

    try {
      if (mode === "register") {
        if (
          !signUpLoaded ||
          !signUp ||
          !activateSignUp ||
          !("username" in data) ||
          !data.username ||
          !("accountType" in data) ||
          !data.accountType
        ) {
          throw new Error("Clerk is still loading.");
        }

        const result = await signUp.create({
          emailAddress: data.email,
          password: data.password,
          firstName: data.username,
          unsafeMetadata: {
            accountType: data.accountType,
            username: data.username,
          },
        });

        if (
          result.status === "complete" &&
          result.createdSessionId
        ) {
          await completeSignUp();
          setNotice(`Account created for ${data.username}.`);
          return;
        }

        if (result.unverifiedFields.includes("email_address")) {
          await signUp.prepareEmailAddressVerification({
            strategy: "email_code",
          });
          setVerificationPending(true);
          setNotice("Check your email for a verification code.");
          return;
        }

        throw new Error(
          "Clerk requires an unsupported sign-up step.",
        );
      }

      if (!signInLoaded || !signIn || !activateSignIn) {
        throw new Error("Clerk is still loading.");
      }

      const result = await signIn.create({
        identifier: data.email,
        password: data.password,
      });

      if (
        result.status === "complete" &&
        result.createdSessionId
      ) {
        await activateSignIn({ session: result.createdSessionId });
        onAuthenticated();
        setNotice("Signed in. Loading your account.");
        return;
      }

      if (result.status === "needs_client_trust") {
        await signIn.prepareSecondFactor({ strategy: "email_code" });
        setVerificationCode("");
        setDeviceVerification(true);
        setNotice("Check your email for a verification code.");
        return;
      }

      if (result.status === "needs_second_factor") {
        throw new Error(
          "This account requires an additional verification step. Contact support.",
        );
      }

      throw new Error("Clerk could not complete sign-in.");
    } catch (error) {
      setNotice("");
      throw error;
    } finally {
      setBusy(false);
    }
  }

  async function verifyEmail(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setNotice("");

    try {
      if (!signUpLoaded || !signUp || !activateSignUp) {
        throw new Error("Clerk is still loading.");
      }

      const result = await signUp.attemptEmailAddressVerification({
        code: verificationCode.trim(),
      });

      if (result.status !== "complete") {
        throw new Error(
          "Email verification is not complete. Check the code and try again.",
        );
      }

      await completeSignUp();
      setNotice("Account created and email verified.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  function loadedSignIn() {
    if (!signInLoaded || !signIn || !activateSignIn) {
      throw new Error("Clerk is still loading.");
    }
    return { signIn, activateSignIn };
  }

  async function resendDeviceCode(): Promise<void> {
    setBusy(true);
    setNotice("");

    try {
      await loadedSignIn().signIn
        .prepareSecondFactor({ strategy: "email_code" });
      setNotice("We sent a new verification code.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  async function verifyDevice(
    event: React.FormEvent<HTMLFormElement>,
  ): Promise<void> {
    event.preventDefault();
    setBusy(true);
    setNotice("");

    try {
      const { signIn, activateSignIn } = loadedSignIn();
      const result = await signIn.attemptSecondFactor({
        strategy: "email_code",
        code: verificationCode.trim(),
      });

      if (result.status !== "complete" || !result.createdSessionId) {
        throw new Error(
          "Verification is not complete. Check the code and try again.",
        );
      }

      await activateSignIn({ session: result.createdSessionId });
      onAuthenticated();
      setNotice("Signed in. Loading your account.");
    } catch (error) {
      setNotice(getErrorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  const formReady =
    mode === "register" ? signUpLoaded : signInLoaded;

  return (
    <section className="auth-page">
      {deviceVerification ? (
        <form
          aria-label="Device verification form"
          className="auth-form"
          onSubmit={(event) => {
            void verifyDevice(event);
          }}
        >
          <h2>Verify this device</h2>
          <p>Enter the code we sent to your email address.</p>
          <label htmlFor="device-verification-code">
            Verification code
          </label>
          <input
            id="device-verification-code"
            autoComplete="one-time-code"
            value={verificationCode}
            onChange={(event) =>
              setVerificationCode(event.target.value)
            }
            required
          />
          <button type="submit" disabled={busy || !formReady}>
            Verify device
          </button>
          <button
            type="button"
            disabled={busy || !formReady}
            onClick={() => {
              void resendDeviceCode();
            }}
          >
            Resend code
          </button>
        </form>
      ) : verificationPending ? (
        <form
          aria-label="Email verification form"
          className="auth-form"
          onSubmit={(event) => {
            void verifyEmail(event);
          }}
        >
          <h2>Verify your email</h2>
          <p>Enter the code we sent to your email address.</p>
          <label htmlFor="verification-code">
            Verification code
          </label>
          <input
            id="verification-code"
            autoComplete="one-time-code"
            value={verificationCode}
            onChange={(event) =>
              setVerificationCode(event.target.value)
            }
            required
          />
          <button type="submit" disabled={busy || !formReady}>
            Verify email
          </button>
        </form>
      ) : (
        <AuthForm
          mode={mode}
          disabled={busy || !formReady}
          onSubmit={(data) => {
            void submit(data).catch((error: unknown) => {
              setNotice(getErrorMessage(error));
            });
          }}
        />
      )}
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

export { RemoteAuthPage };
