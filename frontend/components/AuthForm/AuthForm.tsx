import { useState } from "react";

import type { AccountType } from "../../../shared.types";

type AuthMode = "login" | "register";

type AuthSubmission = {
  email: string;
  password: string;
} & (
  | { name: string; accountType: AccountType }
  | { name?: never; accountType?: never }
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
  const [name, setName] = useState("");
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

    if (registering && (!name.trim() || !accountType)) {
      setError("Add your name and choose an account type.");
      return;
    }

    if (registering && accountType) {
      onSubmit({
        name: name.trim(),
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
          <label htmlFor="account-name">Name</label>
          <input
            id="account-name"
            autoComplete="name"
            value={name}
            onChange={(event) => setName(event.target.value)}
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
