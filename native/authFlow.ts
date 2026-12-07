import type { useSignIn, useSignUp } from "@clerk/expo";
import type { AccountType } from "../shared.types";

type SignUp = ReturnType<typeof useSignUp>["signUp"];
type SignIn = ReturnType<typeof useSignIn>["signIn"];

function checkResult(result: { error: Error | null }): void {
  if (result.error) {
    throw result.error;
  }
}

async function finalize(resource: Pick<SignIn, "finalize">): Promise<void> {
  checkResult(await resource.finalize({
    navigate: ({ session }) => {
      if (session.currentTask) {
        throw new Error(
          "This account requires an additional session step that is not supported in the native app.",
        );
      }
    },
  }));
}

async function register(
  signUp: SignUp,
  details: { email: string; password: string; username: string; accountType: AccountType },
): Promise<"complete" | "email"> {
  checkResult(await signUp.password({
    emailAddress: details.email,
    password: details.password,
    firstName: details.username,
    unsafeMetadata: {
      username: details.username,
      accountType: details.accountType,
    },
  }));
  if (signUp.status === "complete") {
    await finalize(signUp);
    return "complete";
  }
  if (signUp.unverifiedFields.includes("email_address")) {
    return "email";
  }
  throw new Error("Clerk requires an unsupported sign-up step.");
}

async function signInWithPassword(
  signIn: SignIn,
  email: string,
  password: string,
): Promise<"complete" | "device"> {
  checkResult(await signIn.password({ emailAddress: email, password }));
  if (signIn.status === "complete") {
    await finalize(signIn);
    return "complete";
  }
  if (signIn.status === "needs_client_trust") {
    if (!signIn.supportedSecondFactors.some((factor) => factor.strategy === "email_code")) {
      throw new Error("Email verification is not available for this device. Contact support.");
    }
    return "device";
  }
  if (signIn.status === "needs_second_factor") {
    throw new Error("This account requires an additional verification step. Contact support.");
  }
  throw new Error("Clerk could not complete sign-in.");
}

async function sendCode(signUp: SignUp, signIn: SignIn, kind: "email" | "device"): Promise<void> {
  checkResult(await (kind === "email"
    ? signUp.verifications.sendEmailCode()
    : signIn.mfa.sendEmailCode()));
}

async function verifyCode(
  signUp: SignUp,
  signIn: SignIn,
  kind: "email" | "device",
  code: string,
): Promise<void> {
  if (kind === "email") {
    checkResult(await signUp.verifications.verifyEmailCode({ code }));
    if (signUp.status !== "complete") {
      throw new Error("Email verification is not complete. Check the code and try again.");
    }
    await finalize(signUp);
  } else {
    checkResult(await signIn.mfa.verifyEmailCode({ code }));
    if (signIn.status !== "complete") {
      throw new Error("Device verification is not complete. Check the code and try again.");
    }
    await finalize(signIn);
  }
}

export { checkResult, register, sendCode, signInWithPassword, verifyCode };
