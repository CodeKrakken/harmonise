import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import type { LocalAccount } from "../shared.types";
import type { DashboardDestination } from "./routes";
import type { LocalStoreAccess } from "./storage";

const mocks = vi.hoisted(() => {
  const signUp = {
    status: "missing_requirements",
    unverifiedFields: ["email_address"],
    password: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(),
    verifications: { sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() },
  };
  const signIn = {
    status: "complete",
    supportedSecondFactors: [{ strategy: "email_code" }],
    password: vi.fn(),
    finalize: vi.fn(),
    reset: vi.fn(),
    mfa: { sendEmailCode: vi.fn(), verifyEmailCode: vi.fn() },
  };
  return {
    signIn,
    signUp,
    auth: {
      isLoaded: true,
      isSignedIn: false,
      userId: "user-1",
      sessionId: "session-1",
      getToken: vi.fn(),
      signOut: vi.fn(),
    },
    loadAccount: vi.fn(),
    storageProbe: null as React.ComponentType | null,
  };
});

vi.mock("@clerk/expo", () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => mocks.auth,
  useSignIn: () => ({ signIn: mocks.signIn }),
  useSignUp: () => ({ signUp: mocks.signUp }),
  useUser: () => ({
    isLoaded: true,
    user: {
      id: "user-1",
      firstName: "Artist",
      primaryEmailAddress: { emailAddress: "artist@example.com" },
      emailAddresses: [],
      unsafeMetadata: { username: "Artist", accountType: "band" },
    },
  }),
}));
vi.mock("@clerk/expo/token-cache", () => ({ tokenCache: {} }));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@react-navigation/native", () => ({
  NavigationContainer: ({ children }: { children: React.ReactNode }) => children,
}));
vi.mock("./ProfileScreen", () => ({
  ProfileContext: React.createContext(null),
  ProfileScreen: () => React.createElement("Text", null, "Own profile screen"),
}));
vi.mock("./DashboardScreen", () => ({
  DashboardScreen: ({ account, onNavigate }: {
    account: LocalAccount | undefined;
    onNavigate: (destination: DashboardDestination) => void;
  }) => React.createElement(React.Fragment, null,
    React.createElement("Text", null, "Native dashboard"),
    React.createElement("Button", { title: "Profiles", onPress: () => onNavigate("Profiles") }),
    React.createElement("Button", { title: "Events", onPress: () => onNavigate("Events") }),
    React.createElement("Button", { title: "Bookings", onPress: () => onNavigate("Bookings") }),
    account && React.createElement("Button", {
      title: "Booking history", onPress: () => onNavigate("BookingHistory"),
    }),
    (account?.accountType === "venue" || account?.accountType === "promoter") &&
      React.createElement("Button", { title: "Venue bookings", onPress: () => onNavigate("VenueBookings") })),
}));
vi.mock("./EventsScreen", () => ({
  EventsScreen: ({ onManageEvents, onApplications, onApply, refreshVersion }: {
    onManageEvents: () => void; onApplications: () => void;
    onApply: (eventId: string, slotId: string) => void; refreshVersion: number;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Events discovery screen"),
      React.createElement("Text", null, `Event version ${refreshVersion}`),
      React.createElement("Button", { title: "Manage your events", onPress: onManageEvents }),
      React.createElement("Button", { title: "Applications and invitations", onPress: onApplications }),
      React.createElement("Button", { title: "Apply for slot", onPress: () => onApply("event-1", "slot-1") })),
}));
vi.mock("./ManageEventsScreen", () => ({
  ManageEventsScreen: ({ onEventChanged, onSaveFailed }: {
    onEventChanged: () => void; onSaveFailed: (message: string) => void;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Promoter management screen"),
      React.createElement("Button", { title: "Simulate event save", onPress: onEventChanged }),
      React.createElement("Button", { title: "Simulate event failure", onPress: () => onSaveFailed("Event save failed.") })),
}));
vi.mock("./ApplicationsScreen", () => ({
  ApplicationsScreen: ({ onMarketplaceChanged, onViewBookings }: {
    onMarketplaceChanged: () => void; onViewBookings: () => void;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Applications screen"),
      React.createElement("Button", { title: "Simulate invitation", onPress: onMarketplaceChanged }),
      React.createElement("Button", { title: "View confirmed bookings", onPress: onViewBookings })),
}));
vi.mock("./BookingsScreen", () => ({
  BookingsScreen: () => React.createElement("Text", null, "Confirmed bookings screen"),
}));
vi.mock("./BookingHistoryScreen", () => ({
  BookingHistoryScreen: () => React.createElement("Text", null, "Booking history screen"),
}));
vi.mock("./VenueBookingsScreen", () => ({
  VenueBookingsScreen: () => React.createElement("Text", null, "Venue bookings screen"),
}));
vi.mock("./ApplyScreen", () => ({
  ApplyScreen: ({ eventId, slotId }: { eventId: string; slotId: string }) =>
    React.createElement("Text", null, `Apply to ${eventId} ${slotId}`),
}));
vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Screen: () => null,
    Navigator: ({ children }: { children: React.ReactNode }) => {
      const screens = React.Children.toArray(children) as React.ReactElement<{
        name: string;
        component?: React.ElementType;
        children?: (props: {
          navigation: { navigate: (next: string, params?: { eventId: string; slotId: string }) => void };
          route: { name: string; params?: { eventId: string; slotId: string } };
        }) => React.ReactNode;
      }>[];
      const [history, setHistory] = React.useState<{ name: string; params?: { eventId: string; slotId: string } }[]>([
        { name: screens[0].props.name },
      ]);
      const current = history[history.length - 1];
      const name = current.name;
      const screen = screens.find((item) => item.props.name === name);
      if (!screen) throw new Error(`Unknown screen: ${name}`);
      const navigation = {
        navigate: (next: string, params?: { eventId: string; slotId: string }) =>
          setHistory((previous) => [...previous, { name: next, params }]),
        replace: (next: string) => setHistory((previous) => [...previous.slice(0, -1), { name: next }]),
        goBack: () => setHistory((previous) => previous.length > 1 ? previous.slice(0, -1) : previous),
      };
      return React.createElement(
        React.Fragment,
        null,
        React.createElement("MockNavigationBack", { onPress: navigation.goBack }),
        screen.props.component
          ? React.createElement(screen.props.component, { key: name, route: { name }, navigation })
          : screen.props.children?.({ navigation, route: current }),
        name === "Dashboard" && mocks.storageProbe ? React.createElement(mocks.storageProbe) : null,
      );
    },
  }),
}));
vi.mock("react-native", () => ({
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock("./account", () => ({ loadAccount: mocks.loadAccount }));

let App: typeof import("./App").default;
let renderer: ReactTestRenderer;

beforeAll(async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example");
  vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://example.com/v1/graphql");
  App = (await import("./App")).default;
});

beforeEach(() => {
  vi.clearAllMocks();
  mocks.auth.isSignedIn = false;
  mocks.storageProbe = null;
  mocks.signUp.status = "missing_requirements";
  mocks.signIn.status = "complete";
  mocks.signIn.supportedSecondFactors = [{ strategy: "email_code" }];
  mocks.signUp.password.mockResolvedValue({ error: null });
  mocks.signUp.finalize.mockResolvedValue({ error: null });
  mocks.signUp.reset.mockResolvedValue({ error: null });
  mocks.signUp.verifications.sendEmailCode.mockResolvedValue({ error: null });
  mocks.signUp.verifications.verifyEmailCode.mockResolvedValue({ error: null });
  mocks.signIn.password.mockResolvedValue({ error: null });
  mocks.signIn.finalize.mockResolvedValue({ error: null });
  mocks.signIn.reset.mockResolvedValue({ error: null });
  mocks.signIn.mfa.sendEmailCode.mockResolvedValue({ error: null });
  mocks.signIn.mfa.verifyEmailCode.mockResolvedValue({ error: null });
  mocks.auth.signOut.mockResolvedValue(undefined);
  mocks.loadAccount.mockResolvedValue({
    id: "user-1", username: "Artist", email: "artist@example.com", accountType: "band",
  });
});

afterEach(async () => {
  if (renderer) await act(async () => { renderer.unmount(); });
});

async function renderApp(): Promise<void> {
  await act(async () => { renderer = create(<App />); });
}

async function press(title: string): Promise<void> {
  await act(async () => { renderer.root.findByProps({ title }).props.onPress(); });
}

async function enter(label: string, value: string): Promise<void> {
  await act(async () => {
    renderer.root.findByProps({ accessibilityLabel: label }).props.onChangeText(value);
  });
}

async function credentials(): Promise<void> {
  await enter("Email", "artist@example.com");
  await enter("Password", "stagepass123");
}

describe("native Clerk authentication", () => {
  it.each(["band", "promoter", "venue"])("registers a %s and sends an email code", async (role) => {
    await renderApp();
    await press("Create an account");
    await enter("Username", "Artist");
    await press(role);
    await credentials();
    await press("Join");

    expect(mocks.signUp.password).toHaveBeenCalledWith({
      emailAddress: "artist@example.com",
      password: "stagepass123",
      firstName: "Artist",
      unsafeMetadata: { username: "Artist", accountType: role },
    });

    expect(mocks.signUp.verifications.sendEmailCode).toHaveBeenCalledOnce();
    expect(mocks.loadAccount).not.toHaveBeenCalled();
  });

  describe("native navigation", () => {
    it("shows sign-in and registration when signed out", async () => {
      await renderApp();
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
      expect(renderer.root.findAllByProps({ title: "Profiles" })).toHaveLength(0);
      await press("Create an account");
      expect(renderer.root.findByProps({ title: "Join" })).toBeDefined();
      await press("Already registered? Sign in");
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
    });

    it("switches to the authenticated dashboard when Clerk signs in", async () => {
      await renderApp();
      mocks.auth.isSignedIn = true;
      await act(async () => { renderer.update(<App />); });
      expect(renderer.root.findByProps({ title: "Profiles" })).toBeDefined();
      expect(renderer.root.findAllByProps({ title: "Create an account" })).toHaveLength(0);
      expect(mocks.loadAccount).toHaveBeenCalledOnce();
    });

    it("navigates to the profile screen and back", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("Profiles");
      expect(JSON.stringify(renderer.toJSON())).toContain("Own profile screen");
      await act(async () => {
        renderer.root.findByType("MockNavigationBack").props.onPress();
      });
      expect(renderer.root.findByProps({ title: "Profiles" })).toBeDefined();
    });

    it.each([
      ["Events", "Events discovery screen"],
      ["Bookings", "Confirmed bookings screen"],
    ])(
      "navigates to %s and back to the dashboard",
      async (destination, expected) => {
        mocks.auth.isSignedIn = true;
        await renderApp();
        await press(destination);
        expect(JSON.stringify(renderer.toJSON())).toContain(expected);
        await act(async () => {
          renderer.root.findByType("MockNavigationBack").props.onPress();
        });
        expect(renderer.root.findByProps({ title: "Profiles" })).toBeDefined();
      },
    );

    it("navigates from event discovery to promoter management and back", async () => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "Promoter", email: "promoter@example.com", accountType: "promoter",
      });
      await renderApp();
      await press("Events");
      await press("Manage your events");
      expect(JSON.stringify(renderer.toJSON())).toContain("Promoter management screen");
      await press("Simulate event save");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Events discovery screen");
      expect(JSON.stringify(renderer.toJSON())).toContain("Event version 1");
    });

    it("surfaces and dismisses a save failure after leaving event management", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("Events");
      await press("Manage your events");
      await press("Simulate event failure");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Event save failed.");
      await press("Dismiss marketplace error");
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Event save failed.");
    });

    it("navigates to application submission and application management", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("Events");
      await press("Apply for slot");
      expect(JSON.stringify(renderer.toJSON())).toContain("Apply to event-1 slot-1");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      await press("Applications and invitations");
      expect(JSON.stringify(renderer.toJSON())).toContain("Applications screen");
      await press("Simulate invitation");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Event version 1");
    });

    it("navigates from an accepted invitation to confirmed bookings", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("Events");
      await press("Applications and invitations");
      await press("View confirmed bookings");
      expect(JSON.stringify(renderer.toJSON())).toContain("Confirmed bookings screen");
    });

    it.each(["venue", "promoter"])("opens venue bookings for %s accounts", async (role) => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "User", email: "user@example.com", accountType: role,
      });
      await renderApp();
      await press("Venue bookings");
      expect(JSON.stringify(renderer.toJSON())).toContain("Venue bookings screen");
    });

    it.each(["band", "promoter", "venue"])("opens booking history for %s accounts", async (role) => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "User", email: "user@example.com", accountType: role,
      });
      await renderApp();
      await press("Booking history");
      expect(JSON.stringify(renderer.toJSON())).toContain("Booking history screen");
    });

    it("does not offer venue bookings to bands", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      expect(renderer.root.findAllByProps({ title: "Venue bookings" })).toHaveLength(0);
    });

    it("discards authenticated navigation history after sign-out", async () => {
      mocks.auth.isSignedIn = true;
      mocks.auth.signOut.mockImplementationOnce(async () => { mocks.auth.isSignedIn = false; });
      await renderApp();
      await press("Events");
      await press("Sign out");
      await act(async () => { renderer.update(<App />); });
      await act(async () => {
        renderer.root.findByType("MockNavigationBack").props.onPress();
      });
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
      expect(renderer.root.findAllByProps({ title: "Profiles" })).toHaveLength(0);
      expect(JSON.stringify(renderer.toJSON())).not.toContain("This screen is not available yet.");
    });

    it("revokes local store access provided to the signed-in navigation on sign-out", async () => {
      const { useLocalStores } = await import("./storageContext");
      let access: LocalStoreAccess | undefined;
      mocks.storageProbe = () => {
        access = useLocalStores();
        return null;
      };
      mocks.auth.isSignedIn = true;
      mocks.auth.signOut.mockImplementationOnce(async () => { mocks.auth.isSignedIn = false; });
      await renderApp();
      if (!access) throw new Error("Local storage context was not provided.");
      await expect(access(({ events }) => events.getAll())).resolves.toEqual([]);

      await press("Sign out");
      await act(async () => { renderer.update(<App />); });
      await expect(access(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
    });
  });

  it("reports an invalid email code, resends it, and finalizes a corrected code", async () => {
    await renderApp();
    await press("Create an account");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    mocks.signUp.verifications.verifyEmailCode.mockResolvedValueOnce({
      error: new Error("Incorrect code."),
    }).mockImplementationOnce(async () => {
      mocks.signUp.status = "complete";
      return { error: null };
    });
    await enter("Verification code", "000000");
    await press("Verify");
    expect(JSON.stringify(renderer.toJSON())).toContain("Incorrect code.");
    expect(mocks.signUp.finalize).not.toHaveBeenCalled();
    await press("Resend code");
    expect(mocks.signUp.verifications.sendEmailCode).toHaveBeenCalledTimes(2);
    await enter("Verification code", "123456");
    await press("Verify");
    expect(mocks.signUp.verifications.verifyEmailCode).toHaveBeenLastCalledWith({ code: "123456" });
    expect(mocks.signUp.finalize).toHaveBeenCalledOnce();
  });

  it("signs in with a password and finalizes the session", async () => {
    await renderApp();
    await credentials();
    await press("Sign in");
    expect(mocks.signIn.password).toHaveBeenCalledWith({
      emailAddress: "artist@example.com", password: "stagepass123",
    });
    expect(mocks.signIn.finalize).toHaveBeenCalledOnce();
  });

  it("verifies a new device, allowing code resend and correction", async () => {
    mocks.signIn.status = "needs_client_trust";
    await renderApp();
    await credentials();
    await press("Sign in");
    expect(mocks.signIn.mfa.sendEmailCode).toHaveBeenCalledOnce();
    mocks.signIn.mfa.verifyEmailCode.mockResolvedValueOnce({
      error: new Error("Incorrect device code."),
    }).mockImplementationOnce(async () => {
      mocks.signIn.status = "complete";
      return { error: null };
    });
    await enter("Verification code", "000000");
    await press("Verify");
    expect(JSON.stringify(renderer.toJSON())).toContain("Incorrect device code.");
    expect(mocks.signIn.finalize).not.toHaveBeenCalled();
    await press("Resend code");
    expect(mocks.signIn.mfa.sendEmailCode).toHaveBeenCalledTimes(2);
    await enter("Verification code", "123456");
    await press("Verify");
    expect(mocks.signIn.mfa.verifyEmailCode).toHaveBeenLastCalledWith({ code: "123456" });
    expect(mocks.signIn.finalize).toHaveBeenCalledOnce();
  });

  it("reports sign-out errors and allows another attempt", async () => {
    mocks.auth.isSignedIn = true;
    mocks.auth.signOut.mockRejectedValueOnce(new Error("Sign-out failed."))
      .mockImplementationOnce(async () => { mocks.auth.isSignedIn = false; });
    await renderApp();
    await press("Sign out");
    expect(JSON.stringify(renderer.toJSON())).toContain("Sign-out failed.");
    await press("Sign out");
    expect(mocks.auth.signOut).toHaveBeenCalledTimes(2);
    await act(async () => { renderer.update(<App />); });
    expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
  });
});
