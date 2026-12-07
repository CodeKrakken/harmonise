import { ClerkProvider, useAuth, useSignIn, useSignUp, useUser } from "@clerk/expo";
import { tokenCache } from "@clerk/expo/token-cache";
import { useEffect, useRef, useState } from "react";
import {
  ActivityIndicator,
  Button,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";

import { createHasuraClient } from "../backend/hasura/hasuraClient";
import type { AccountType, LocalAccount } from "../shared.types";
import { loadAccount } from "./account";
import { checkResult, register, sendCode, signInWithPassword, verifyCode } from "./authFlow";

const publishableKey = process.env.EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY;
const endpoint = process.env.EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT;

function errorMessage(error: unknown): string {
  if (typeof error === "object" && error !== null && "longMessage" in error &&
      typeof error.longMessage === "string" && error.longMessage) {
    return error.longMessage;
  }
  return error instanceof Error ? error.message : "The request could not be completed.";
}

function AuthScreen() {
  const { signIn } = useSignIn();
  const { signUp } = useSignUp();
  const [mode, setMode] = useState<"signin" | "register" | "email" | "device">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [username, setUsername] = useState("");
  const [type, setType] = useState<AccountType>();
  const [code, setCode] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const working = useRef(false);

  async function run(action: () => Promise<void>): Promise<void> {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setMessage("");
    try {
      await action();
    } catch (error) {
      setMessage(errorMessage(error));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }

  async function submit(): Promise<void> {
    await run(async () => {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
        throw new Error("Enter a valid email address.");
      }
      if (password.length < 8) {
        throw new Error("Password must be at least 8 characters.");
      }
      if (mode === "register") {
        if (!username.trim() || !type) {
          throw new Error("Add a username and choose an account type.");
        }
        const next = await register(signUp, {
          email: email.trim(), password, username: username.trim(), accountType: type,
        });
        if (next === "email") {
          setMode("email");
          setPassword("");
          await sendCode(signUp, signIn, "email");
          setMessage("Check your email for a verification code.");
        }
      } else {
        const next = await signInWithPassword(signIn, email.trim(), password);
        if (next === "device") {
          setMode("device");
          setPassword("");
          await sendCode(signUp, signIn, "device");
          setMessage("Check your email for a device verification code.");
        }
      }
    });
  }

  async function verify(): Promise<void> {
    await run(async () => {
      if (mode !== "email" && mode !== "device") return;
      if (!code.trim()) throw new Error("Enter the verification code.");
      await verifyCode(signUp, signIn, mode, code.trim());
    });
  }

  async function resend(): Promise<void> {
    await run(async () => {
      if (mode !== "email" && mode !== "device") return;
      await sendCode(signUp, signIn, mode);
      setMessage("A new verification code was sent.");
    });
  }

  async function startOver(): Promise<void> {
    await run(async () => {
      if (mode === "email") checkResult(await signUp.reset());
      if (mode === "device") checkResult(await signIn.reset());
      setCode("");
      setPassword("");
      setMode("signin");
    });
  }

  const verifying = mode === "email" || mode === "device";
  return (
    <ScrollView contentContainerStyle={styles.container} keyboardShouldPersistTaps="handled">
      <Text style={styles.title}>
        {mode === "register" ? "Join Harmonise" : mode === "email" ? "Verify your email" :
          mode === "device" ? "Verify this device" : "Sign in"}
      </Text>
      {verifying ? (
        <>
          <Text>Enter the code sent to your email address.</Text>
          <TextInput
            accessibilityLabel="Verification code"
            autoComplete="one-time-code"
            keyboardType="number-pad"
            onChangeText={setCode}
            style={styles.input}
            value={code}
          />
          <Button title="Verify" disabled={busy} onPress={() => void verify()} />
          <Button title="Resend code" disabled={busy} onPress={() => void resend()} />
          <Button title="Start over" disabled={busy} onPress={() => void startOver()} />
        </>
      ) : (
        <>
          {mode === "register" && (
            <>
              <Text>Username</Text>
              <TextInput accessibilityLabel="Username" onChangeText={setUsername} style={styles.input} value={username} />
              <Text>Account type{type ? `: ${type}` : ""}</Text>
              <View style={styles.roles}>
                {(["band", "promoter", "venue"] as const).map((role) => (
                  <Button key={role} title={role} disabled={busy} onPress={() => setType(role)} />
                ))}
              </View>
            </>
          )}
          <Text>Email</Text>
          <TextInput
            accessibilityLabel="Email"
            autoCapitalize="none"
            autoComplete="email"
            keyboardType="email-address"
            onChangeText={setEmail}
            style={styles.input}
            value={email}
          />
          <Text>Password</Text>
          <TextInput
            accessibilityLabel="Password"
            autoCapitalize="none"
            autoComplete={mode === "register" ? "new-password" : "current-password"}
            onChangeText={setPassword}
            secureTextEntry
            style={styles.input}
            value={password}
          />
          <Button title={mode === "register" ? "Join" : "Sign in"} disabled={busy} onPress={() => void submit()} />
          <Button
            title={mode === "register" ? "Already registered? Sign in" : "Create an account"}
            disabled={busy}
            onPress={() => {
              setMessage("");
              setPassword("");
              setMode(mode === "register" ? "signin" : "register");
            }}
          />
        </>
      )}
      {busy && <ActivityIndicator accessibilityLabel="Loading" />}
      {!!message && <Text accessibilityLiveRegion="polite">{message}</Text>}
    </ScrollView>
  );
}

function SignedInAccount({ endpoint, userId }: { endpoint: string; userId: string }) {
  const { getToken, signOut } = useAuth();
  const { isLoaded, user } = useUser();
  const [account, setAccount] = useState<LocalAccount>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [signingOut, setSigningOut] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const getTokenRef = useRef(getToken);
  const sessionActive = useRef(false);
  getTokenRef.current = getToken;
  const email = user?.primaryEmailAddress?.emailAddress ?? user?.emailAddresses[0]?.emailAddress;
  const firstName = user?.firstName ?? null;
  const metadataType = user?.unsafeMetadata?.accountType;
  const metadataUsername = user?.unsafeMetadata?.username;
  const metadataName = user?.unsafeMetadata?.name;

  useEffect(() => {
    if (!isLoaded) return;
    if (!user || user.id !== userId) {
      setLoading(false);
      setError("Could not load the signed-in Clerk user.");
      return;
    }
    let active = true;
    sessionActive.current = true;
    setLoading(true);
    setError("");
    const client = createHasuraClient({
      endpoint,
      getAccessToken: async () => {
        if (!sessionActive.current) throw new Error("Your session changed. Sign in again.");
        const token = await getTokenRef.current({ template: "hasura" });
        if (!sessionActive.current) throw new Error("Your session changed. Sign in again.");
        return token;
      },
    });
    void loadAccount(client, endpoint, {
      id: userId,
      email,
      firstName,
      metadata: { accountType: metadataType, username: metadataUsername, name: metadataName },
    }).then((result) => {
      if (active) setAccount(result);
    }).catch((cause: unknown) => {
      if (active) setError(errorMessage(cause));
    }).finally(() => {
      if (active) setLoading(false);
    });
    return () => {
      active = false;
      sessionActive.current = false;
    };
  }, [endpoint, userId, isLoaded, user?.id, email, firstName, metadataType, metadataUsername, metadataName, attempt]);

  async function logout(): Promise<void> {
    sessionActive.current = false;
    setSigningOut(true);
    setError("");
    try {
      await signOut();
    } catch (cause) {
      sessionActive.current = true;
      setError(errorMessage(cause));
    } finally {
      setSigningOut(false);
    }
  }

  return (
    <View style={styles.container}>
      <Text style={styles.title}>Harmonise</Text>
      {(!isLoaded || loading) && <ActivityIndicator accessibilityLabel="Loading account" />}
      {account && <Text>Signed in as {account.username} ({account.accountType})</Text>}
      {!!error && <Text accessibilityLiveRegion="polite">{error}</Text>}
      {!!error && !account && <Button title="Retry account loading" onPress={() => setAttempt((value) => value + 1)} />}
      <Button title="Sign out" disabled={signingOut} onPress={() => void logout()} />
    </View>
  );
}

function AuthenticatedApp({ endpoint }: { endpoint: string }) {
  const { isLoaded, isSignedIn, userId, sessionId } = useAuth();
  if (!isLoaded) {
    return <View style={styles.container}><ActivityIndicator accessibilityLabel="Loading authentication" /></View>;
  }
  if (isSignedIn && userId) {
    return <SignedInAccount key={`${userId}:${sessionId}`} endpoint={endpoint} userId={userId} />;
  }
  if (isSignedIn) {
    return <View style={styles.container}><Text>Could not identify your signed-in account.</Text></View>;
  }
  return <AuthScreen />;
}

export default function App() {
  if (!publishableKey || !endpoint) {
    return (
      <View style={styles.container}>
        <Text>Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY and EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT in native/.env.local.</Text>
      </View>
    );
  }
  return (
    <ClerkProvider publishableKey={publishableKey} tokenCache={tokenCache}>
      <AuthenticatedApp endpoint={endpoint} />
    </ClerkProvider>
  );
}

const styles = StyleSheet.create({
  container: { flexGrow: 1, padding: 24, paddingTop: 64, gap: 12, justifyContent: "center" },
  title: { fontSize: 24, fontWeight: "bold" },
  input: { borderWidth: 1, borderColor: "#888", borderRadius: 4, padding: 10 },
  roles: { flexDirection: "row", justifyContent: "space-between" },
});
