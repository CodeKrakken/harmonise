import { useState } from "react";

import type { AccountType } from "../../../shared.types";

type AuthMode = "login" | "register";

type AuthSubmission = {
  email: string;
  password: string;
} & (
  | { username: string; accountType: AccountType }
  | { username?: never; accountType?: never }
);

type AuthFormProps = {
  mode: AuthMode;
  disabled?: boolean;
  onSubmit: (data: AuthSubmission) => void;
};

function AuthForm({
  mode,
  disabled = false,
  onSubmit,
}: AuthFormProps) {
  const [username, setUsername] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [accountType, setAccountType] =
    useState<AccountType | "">("");
  const [error, setError] = useState("");
  const registering = mode === "register";

  function handleSubmit(
    event: React.FormEvent<HTMLFormElement>,
  ) {
    event.preventDefault();
    setError("");

    if (
      !email.trim() ||
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)
    ) {
      setError("Enter a valid email address.");
      return;
    }

    if (password.length < 8) {
      setError("Password must be at least 8 characters.");
      return;
    }

    if (registering && (!username.trim() || !accountType)) {
      setError("Add a username and choose an account type.");
      return;
    }

    if (registering && accountType) {
      onSubmit({
        username: username.trim(),
        email: email.trim(),
        password,
        accountType,
      });
      return;
    }

    onSubmit({ email: email.trim(), password });
  }

  return (
    <form
      aria-label={
        registering ? "Registration form" : "Sign-in form"
      }
      className="auth-form"
      onSubmit={handleSubmit}
      noValidate
    >
      <h2>{registering ? "Join" : "Welcome back"}</h2>
      <p>
        {registering
          ? "Create your profile"
          : "Sign in"}
      </p>

      {registering && (
        <>
          <label htmlFor="account-username">Username</label>
          <input
            id="account-username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
          />

          <label htmlFor="account-type">
            Account type
          </label>
          <select
            id="account-type"
            value={accountType}
            onChange={(event) =>
              setAccountType(
                event.target.value as AccountType | "",
              )
            }
          >
            <option value="">Choose</option>
            <option value="band">Band</option>
            <option value="promoter">Promoter</option>
            <option value="venue">Venue</option>
          </select>
        </>
      )}

      <label htmlFor="account-email">Email</label>
      <input
        id="account-email"
        type="email"
        autoComplete="email"
        value={email}
        onChange={(event) => setEmail(event.target.value)}
      />

      <label htmlFor="account-password">Password</label>
      <input
        id="account-password"
        type="password"
        autoComplete={
          registering ? "new-password" : "current-password"
        }
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />

      {error && <p role="alert">{error}</p>}

      <button type="submit" disabled={disabled}>
        {registering ? "Join" : "Sign in"}
      </button>
    </form>
  );
}

export { AuthForm };
export type { AuthSubmission };
