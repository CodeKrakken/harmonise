import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { createBasicProfile } from "../backend/components/profileStore/profileStore";
import type { LocalAccount, Profile } from "../shared.types";
import type { ApplicationView } from "./routes";
import type { DashboardSection } from "./DashboardScreen";
import type { LocalStoreAccess } from "./storage";
import androidLogo from "./assets/android-adaptive-icon.png";
import { colors, themeStyles } from "./theme";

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
      userId: "user-1" as string | undefined,
      sessionId: "session-1",
      getToken: vi.fn(),
      signOut: vi.fn(),
    },
    userLoaded: true,
    user: {
      id: "user-1",
      firstName: "Artist",
      primaryEmailAddress: { emailAddress: "artist@example.com" },
      emailAddresses: [] as { emailAddress: string }[],
      unsafeMetadata: { username: "Artist", accountType: "band" },
    },
    loadAccount: vi.fn(),
    getOwnProfile: vi.fn(),
    updatedProfile: undefined as Profile | undefined,
    storageProbe: null as React.ComponentType | null,
    dashboardSection: undefined as DashboardSection | undefined,
    applicationCallbacks: undefined as { onMutationError: (message: string) => void; onMarketplaceChanged: () => void } | undefined,
    skipProfileBlur: false,
    currentRoute: undefined as string | undefined,
    goBack: undefined as (() => void) | undefined,
    canGoBack: false,
    navigate: undefined as ((name: string, params?: { eventId?: string; slotId?: string; view?: string }) => void) | undefined,
    popTo: undefined as ((name: string) => void) | undefined,
  };
});

vi.mock("@clerk/expo", () => ({
  ClerkProvider: ({ children }: { children: React.ReactNode }) => children,
  useAuth: () => mocks.auth,
  useSignIn: () => ({ signIn: mocks.signIn }),
  useSignUp: () => ({ signUp: mocks.signUp }),
  useUser: () => ({ isLoaded: mocks.userLoaded, user: mocks.user }),
}));
vi.mock("@clerk/expo/token-cache", () => ({ tokenCache: {} }));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: vi.fn(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn().mockResolvedValue(null), setItem: vi.fn().mockResolvedValue(undefined) },
}));
vi.mock("@react-navigation/native", () => ({
  DarkTheme: { colors: {} },
  StackActions: { popTo: (name: string) => ({ type: "POP_TO", payload: { name } }) },
  useNavigation: () => ({
    getCurrentRoute: () => mocks.currentRoute ? { name: mocks.currentRoute } : undefined,
    canGoBack: () => mocks.canGoBack,
    goBack: () => {
      if (!mocks.goBack) throw new Error("Navigation is unavailable.");
      mocks.goBack();
    },
    navigate: (name: string) => {
      if (!mocks.navigate) throw new Error("Navigation is unavailable.");
      mocks.navigate(name);
    },
    dispatch: (action: { type: string; payload: { name: string } }) => {
      if (action.type !== "POP_TO" || !mocks.popTo) throw new Error("Navigation is unavailable.");
      mocks.popTo(action.payload.name);
    },
  }),
  NavigationContainer: ({ children, theme }: { children: React.ReactNode; theme: unknown }) =>
    React.createElement("MockNavigationContainer", { theme }, children),
}));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: ({ children }: { children: React.ReactNode }) => children,
  useSafeAreaInsets: () => ({ top: 24, bottom: 20, left: 0, right: 0 }),
}));
const mockProfileContext = React.createContext<{ onProfileChanged?: (profile: Profile) => void } | null>(null);
vi.mock("./ProfileScreen", () => ({
  ProfileContext: mockProfileContext,
  ProfileScreen: () => {
    const context = React.useContext(mockProfileContext);
    const [editing, setEditing] = React.useState(false);
    return React.createElement(React.Fragment, null,
      React.createElement("Text", null, editing ? "Edit profile screen" : "Own profile screen"),
      !editing && React.createElement("Button", { title: "Edit profile", onPress: () => setEditing(true) }),
      React.createElement("Button", { title: "Simulate profile update", onPress: () => {
        if (mocks.updatedProfile) context?.onProfileChanged?.(mocks.updatedProfile);
      } }));
  },
}));
vi.mock("./backend", async (importOriginal) => {
  const original = await importOriginal<typeof import("./backend")>();
  return {
    ...original,
    createNativeBackend: (...args: Parameters<typeof original.createNativeBackend>) => ({
      ...original.createNativeBackend(...args), getOwnProfile: mocks.getOwnProfile,
    }),
  };
});
vi.mock("./DashboardScreen", () => ({
  DashboardScreen: ({ account, backend, onReviews, renderContent, refreshVersion }: {
    account: LocalAccount | undefined;
    onReviews: () => void;
    renderContent: (section: DashboardSection, active: boolean) => React.ReactNode;
    backend: { dashboard: { getReputation: (id: string) => Promise<unknown> } };
    refreshVersion: number;
  }) => {
    const [section, setSection] = React.useState<DashboardSection | undefined>(mocks.dashboardSection);
    const select = (next: DashboardSection) => { mocks.dashboardSection = next; setSection(next); };
    return React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Native dashboard"),
      React.createElement("Text", null, `Dashboard version ${refreshVersion}`),
      React.createElement("View", { testID: "dashboard-content" },
        account?.accountType !== "venue" ? renderContent("gigs", true) : section && renderContent(section, true)),
      account?.accountType === "venue" && React.createElement("Button", { title: "Gigs", onPress: () => select("gigs") }),
      React.createElement("Button", { title: "Reputation", onPress: onReviews }),
      account?.accountType === "venue" && React.createElement("Button", { title: "Applications", onPress: () => select("applications") }),
      account && React.createElement("Button", { title: "Load reputation", onPress: () => backend.dashboard.getReputation(account.id) }));
  },
}));
vi.mock("./EventsScreen", () => ({
  EventsScreen: ({ onManageEvents, onApply, refreshVersion }: {
    onManageEvents: () => void;
    onApply: (eventId: string, slotId: string) => void; refreshVersion: number;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Events discovery screen"),
      React.createElement("Text", null, `Event version ${refreshVersion}`),
      React.createElement("Button", { title: "Manage your events", onPress: onManageEvents }),
      React.createElement("Button", { title: "Apply for slot", onPress: () => onApply("event-1", "slot-1") })),
}));
vi.mock("./BandGigsScreen", () => ({
  BandGigsScreen: ({ refreshVersion, onMarketplaceChanged, onMutationError, onViewBookings }: {
    refreshVersion: number;
    onMarketplaceChanged: () => void; onMutationError: (message: string) => void; onViewBookings: () => void;
  }) => {
    mocks.applicationCallbacks = { onMarketplaceChanged, onMutationError };
    return React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Band gigs feed"),
      React.createElement("Text", null, `Event version ${refreshVersion}`),
      React.createElement("Button", { title: "Simulate invitation", onPress: onMarketplaceChanged }),
      React.createElement("Button", { title: "View confirmed bookings", onPress: onViewBookings }));
  },
}));
vi.mock("./PromoterGigsScreen", () => ({
  PromoterGigsScreen: ({ onMarketplaceChanged, onViewApplications, onViewBookings }: {
    onMarketplaceChanged: () => void; onViewApplications: (eventId: string, view: "all" | "invitations") => void;
    onViewBookings: (eventId: string) => void;
  }) => {
    const [creating, setCreating] = React.useState(false);
    const [expanded, setExpanded] = React.useState(false);
    return React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Promoter gigs feed"),
      React.createElement("Button", { title: "Create promoter gig", onPress: () => setCreating(true) }),
      creating && React.createElement("Text", null, "Inline gig editor"),
      creating && React.createElement("Button", { title: "Simulate promoter publish", onPress: onMarketplaceChanged }),
      React.createElement("Button", { title: "Open promoter gig", onPress: () => setExpanded(true) }),
      expanded && React.createElement("Text", null, "Inline gig management"),
      expanded && React.createElement("Button", { title: "Gig applications", onPress: () => onViewApplications("event-1", "all") }),
      expanded && React.createElement("Button", { title: "Gig invitations", onPress: () => onViewApplications("event-1", "invitations") }),
      expanded && React.createElement("Button", { title: "Gig bookings", onPress: () => onViewBookings("event-1") }),
      expanded && React.createElement("Button", { title: "Simulate event save", onPress: onMarketplaceChanged }));
  },
}));
vi.mock("./ManageEventsScreen", () => ({
  ManageEventsScreen: ({ onEventChanged, onSaveFailed, eventId, startCreating, onViewApplications, onViewBookings }: {
    onEventChanged: () => void; onSaveFailed: (message: string) => void;
    eventId?: string; startCreating?: boolean;
    onViewApplications?: (eventId: string, view: "all" | "invitations") => void;
    onViewBookings?: (eventId: string) => void;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Promoter management screen"),
      React.createElement("Text", null, `Manage gig ${eventId ?? (startCreating ? "new" : "all")}`),
      eventId && React.createElement("Button", { title: "Gig applications", onPress: () => onViewApplications?.(eventId, "all") }),
      eventId && React.createElement("Button", { title: "Gig invitations", onPress: () => onViewApplications?.(eventId, "invitations") }),
      eventId && React.createElement("Button", { title: "Gig bookings", onPress: () => onViewBookings?.(eventId) }),
      React.createElement("Button", { title: "Simulate event save", onPress: onEventChanged }),
      React.createElement("Button", { title: "Simulate event failure", onPress: () => onSaveFailed("Event save failed.") })),
}));
vi.mock("./ApplicationsScreen", () => ({
  ApplicationsScreen: ({ onMarketplaceChanged, onMutationError, onViewBookings, view, eventId }: {
    onMarketplaceChanged: () => void; onMutationError: (message: string) => void;
    onViewBookings: () => void; view?: ApplicationView; eventId?: string;
  }) => {
    mocks.applicationCallbacks = { onMarketplaceChanged, onMutationError };
    return React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Applications screen"),
      React.createElement("Text", null, `Applications view ${view ?? "all"}`),
      React.createElement("Text", null, `Applications gig ${eventId ?? "all"}`),
      React.createElement("Button", { title: "Simulate invitation", onPress: onMarketplaceChanged }),
      React.createElement("Button", { title: "View confirmed bookings", onPress: onViewBookings }));
  },
}));
vi.mock("./BookingsScreen", () => ({
  BookingsScreen: ({ eventId }: { eventId?: string }) => React.createElement(React.Fragment, null,
    React.createElement("Text", null, "Confirmed bookings screen"),
    React.createElement("Text", null, `Bookings gig ${eventId ?? "all"}`)),
}));
vi.mock("./BookingHistoryScreen", () => ({
  BookingHistoryScreen: () => React.createElement("Text", null, "Booking history screen"),
}));
vi.mock("./VenueBookingsScreen", () => ({
  VenueBookingsScreen: ({ onMarketplaceChanged }: { onMarketplaceChanged: () => void }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, "Venue bookings screen"),
      React.createElement("Button", { title: "Simulate venue booking change", onPress: onMarketplaceChanged })),
}));
vi.mock("./TicketingScreen", () => ({
  TicketingScreen: ({ eventId }: { eventId?: string }) =>
    React.createElement("Text", null, `Ticketing screen ${eventId ?? ""}`),
}));
vi.mock("./ReviewsScreen", () => ({
  ReviewsScreen: () => React.createElement("Text", null, "Reviews screen"),
}));
vi.mock("./ApplyScreen", () => ({
  ApplyScreen: ({ eventId, slotId, onMarketplaceChanged, onCancel }: {
    eventId: string; slotId: string; onMarketplaceChanged: () => void; onCancel: () => void;
  }) =>
    React.createElement(React.Fragment, null,
      React.createElement("Text", null, `Apply to ${eventId} ${slotId}`),
      React.createElement("Button", { title: "Complete application", onPress: onMarketplaceChanged }),
      React.createElement("Button", { title: "Cancel", onPress: onCancel })),
}));
vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({
    Screen: () => null,
    Navigator: ({ children, screenOptions }: { children: React.ReactNode; screenOptions: unknown }) => {
      const screens = React.Children.toArray(children) as React.ReactElement<{
        name: string;
        component?: React.ElementType;
        options?: { headerShown?: boolean; title?: string };
        listeners?: { focus?: () => void; blur?: () => void };
        children?: (props: {
          navigation: { navigate: (next: string, params?: { eventId?: string; slotId?: string; view?: string }) => void; goBack: () => void };
          route: { name: string; params?: { eventId?: string; slotId?: string; view?: string } };
        }) => React.ReactNode;
      }>[];
      const [history, setHistory] = React.useState<{ name: string; params?: { eventId?: string; slotId?: string; view?: string } }[]>([
        { name: screens[0].props.name },
      ]);
      const current = history[history.length - 1];
      const name = current.name;
      const screen = screens.find((item) => item.props.name === name);
      if (!screen) throw new Error(`Unknown screen: ${name}`);
      React.useEffect(() => {
        screen.props.listeners?.focus?.();
        return () => {
          if (name !== "Profiles" || !mocks.skipProfileBlur) screen.props.listeners?.blur?.();
        };
      }, [name]);
      const navigation = {
        navigate: (next: string, params?: { eventId?: string; slotId?: string; view?: string }) =>
          setHistory((previous) => [...previous, { name: next, params }]),
        replace: (next: string) => setHistory((previous) => [...previous.slice(0, -1), { name: next }]),
        goBack: () => setHistory((previous) => previous.length > 1 ? previous.slice(0, -1) : previous),
      };
      mocks.navigate = navigation.navigate;
      mocks.currentRoute = name;
      mocks.goBack = navigation.goBack;
      mocks.canGoBack = history.length > 1;
      mocks.popTo = (target: string) => setHistory((previous) => {
        const index = previous.findIndex((entry) => entry.name === target);
        if (index < 0) throw new Error(`Unknown history target: ${target}`);
        return previous.slice(0, index + 1);
      });
      return React.createElement(
        "MockNavigator",
        { screenOptions, currentOptions: screen.props.options },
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
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  Image: "Image",
  Platform: { OS: "android" },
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
  mocks.getOwnProfile.mockReset().mockImplementation(async () => {
    const account = await mocks.loadAccount.mock.results.at(-1)?.value;
    return account ? createBasicProfile(account) : undefined;
  });
  mocks.updatedProfile = undefined;
  mocks.auth.isSignedIn = false;
  mocks.auth.isLoaded = true;
  mocks.auth.userId = "user-1";
  mocks.userLoaded = true;
  mocks.user.id = "user-1";
  mocks.user.unsafeMetadata.accountType = "band";
  mocks.storageProbe = null;
  mocks.dashboardSection = undefined;
  mocks.applicationCallbacks = undefined;
  mocks.skipProfileBlur = false;
  mocks.currentRoute = undefined;
  mocks.goBack = undefined;
  mocks.canGoBack = false;
  mocks.signUp.status = "missing_requirements";
  mocks.signUp.unverifiedFields = ["email_address"];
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
  await act(async () => { await renderer.root.findByProps({ title }).props.onPress(); });
}

async function pressHeader(label: "Profile" | "Dashboard"): Promise<void> {
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: label }).props.onPress(); });
}

async function openAccountMenu(): Promise<void> {
  await act(async () => { renderer.root.findByProps({ accessibilityLabel: "Account menu" }).props.onPress(); });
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
  it("keeps Android system bars hidden across authentication and main navigation", async () => {
    await renderApp();
    expect(renderer.root.findByType("MockNavigator").props.screenOptions).toMatchObject({
      statusBarHidden: true,
      navigationBarHidden: true,
    });

    mocks.auth.isSignedIn = true;
    await act(async () => { renderer.update(<App />); });
    expect(renderer.root.findByType("MockNavigator").props.screenOptions).toMatchObject({
      statusBarHidden: true,
      navigationBarHidden: true,
    });
    expect(renderer.root.findByType("MockNavigator").props.screenOptions).toMatchObject({
      statusBarHidden: true,
      navigationBarHidden: true,
    });
  });

  it("shows the logo on sign-in, registration, and both verification screens", async () => {
    let initialLayout: object | undefined;
    let initialLogoStyle: object | undefined;
    const expectLogo = (heading?: string) => {
      const logo = renderer.root.findByProps({ accessibilityLabel: "Harmonise logo" });
      expect(logo.props.resizeMode).toBe("contain");
      expect(logo.props.source).toBe(androidLogo);
      expect(logo.props.style).toMatchObject({ width: "100%", height: "100%" });
      const scrollView = renderer.root.findByType("ScrollView");
      expect(scrollView.props.style.backgroundColor).toBe(colors.background);
      const layout = Object.assign({}, ...scrollView.props.contentContainerStyle);
      expect(layout).toMatchObject({ paddingTop: 64, justifyContent: "flex-start" });
      expect(renderer.root.findByType("MockNavigator").props.screenOptions.headerShown).toBe(false);
      const signInText = renderer.root.findAllByType("Text")
        .flatMap((text) => text.children.filter((child) => typeof child === "string" && child.includes("Sign in")));
      expect(signInText).toEqual(heading ? [] : ["Sign in"]);
      const children = scrollView.children;
      const container = children[0];
      if (typeof container === "string") throw new Error("Missing logo container.");
      expect(container.findByProps({ accessibilityLabel: "Harmonise logo" })).toBe(logo);
      expect(container.props.style).toMatchObject({ alignSelf: "center", aspectRatio: 1, maxWidth: "100%" });
      expect(container.props.style.width).toBeGreaterThanOrEqual(160);
      if (initialLayout) {
        expect(layout).toEqual(initialLayout);
        expect(container.props.style).toEqual(initialLogoStyle);
      } else {
        initialLayout = layout;
        initialLogoStyle = container.props.style;
      }
      if (heading) {
        const title = children[1];
        if (typeof title === "string") throw new Error("Missing authentication heading.");
        expect(title.children).toContain(heading);
        if (heading === "Join Harmonise") expect(title.props.style).toContainEqual({ textAlign: "center" });
      }
    };

    await renderApp();
    expectLogo();
    await press("Join");
    expectLogo("Join Harmonise");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    expectLogo("Verify your email");
    await press("Start over");
    expectLogo();
    mocks.signIn.status = "needs_client_trust";
    await credentials();
    await press("Sign in");
    expectLogo("Verify this device");
  });

  it("validates credentials and registration details before calling Clerk", async () => {
    await renderApp();
    await enter("Email", "not-an-email");
    await enter("Password", "short");
    await press("Sign in");
    expect(JSON.stringify(renderer.toJSON())).toContain("Enter a valid email address.");
    expect(renderer.root.findByProps({ accessibilityLiveRegion: "polite" }).props.style).toEqual(themeStyles.error);
    expect(renderer.root.findByProps({ accessibilityLabel: "Email" }).props.placeholderTextColor).toBe(colors.secondaryText);
    expect(renderer.root.findByType("MockNavigationContainer").props.theme.colors).toMatchObject({
      background: colors.background, card: colors.secondaryBackground, text: colors.text,
    });
    expect(mocks.signIn.password).not.toHaveBeenCalled();

    await enter("Email", "artist@example.com");
    await press("Sign in");
    expect(JSON.stringify(renderer.toJSON())).toContain("Password must be at least 8 characters.");
    expect(mocks.signIn.password).not.toHaveBeenCalled();

    await press("Join");
    await credentials();
    await press("Join");
    expect(JSON.stringify(renderer.toJSON())).toContain("Add a username and choose an account type.");
    expect(mocks.signUp.password).not.toHaveBeenCalled();
  });

  it.each(["band", "promoter", "venue"])("registers a %s and sends an email code", async (role) => {
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Account type");
    await press(role);
    expect(renderer.root.findByProps({ title: role }).props.accessibilityState.selected).toBe(true);
    expect(JSON.stringify(renderer.toJSON())).not.toContain("Account type");
    await credentials();
    await press("Join");

    expect(mocks.signUp.password).toHaveBeenCalledWith({
      emailAddress: "artist@example.com",
      password: "stagepass123",
      firstName: "Artist",
      unsafeMetadata: { username: "Artist", accountType: role },
    });

    expect(mocks.signUp.verifications.sendEmailCode).toHaveBeenCalledOnce();
    expect(renderer.root.findByProps({ accessibilityLiveRegion: "polite" }).props.style).toEqual(themeStyles.success);
    expect(mocks.loadAccount).not.toHaveBeenCalled();
  });

  it("completes registrations that do not require email verification", async () => {
    mocks.signUp.status = "complete";
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");

    expect(mocks.signUp.finalize).toHaveBeenCalledOnce();
    expect(mocks.signUp.verifications.sendEmailCode).not.toHaveBeenCalled();
  });

  it("rejects unsupported follow-up steps returned by Clerk", async () => {
    mocks.signUp.status = "complete";
    mocks.signUp.finalize.mockImplementationOnce(async (options: {
      navigate: (input: { session: { currentTask?: string | null } }) => void;
    }) => {
      options.navigate({ session: { currentTask: "unsupported-task" } });
      return { error: null };
    });
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    expect(JSON.stringify(renderer.toJSON())).toContain("additional session step that is not supported");
  });

  it("reports unsupported Clerk registration and sign-in steps", async () => {
    mocks.signUp.unverifiedFields = [];
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    expect(JSON.stringify(renderer.toJSON())).toContain("Clerk requires an unsupported sign-up step.");

    await act(async () => { renderer.unmount(); });
    mocks.signIn.status = "needs_client_trust";
    mocks.signIn.supportedSecondFactors = [];
    await renderApp();
    await credentials();
    await press("Sign in");
    expect(JSON.stringify(renderer.toJSON())).toContain("Email verification is not available for this device.");

    await act(async () => { renderer.unmount(); });
    mocks.signIn.status = "needs_second_factor";
    await renderApp();
    await credentials();
    await press("Sign in");
    expect(JSON.stringify(renderer.toJSON())).toContain("additional verification step. Contact support.");

    await act(async () => { renderer.unmount(); });
    mocks.signIn.status = "incomplete";
    await renderApp();
    await credentials();
    await press("Sign in");
    expect(JSON.stringify(renderer.toJSON())).toContain("Clerk could not complete sign-in.");
  });

  it("reports incomplete email and device verification even when Clerk returns no error", async () => {
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    await press("Verify");
    expect(JSON.stringify(renderer.toJSON())).toContain("Enter the verification code.");
    await enter("Verification code", "123456");
    await press("Verify");
    expect(JSON.stringify(renderer.toJSON())).toContain("Email verification is not complete.");

    await act(async () => { renderer.unmount(); });
    mocks.signIn.status = "needs_client_trust";
    await renderApp();
    await credentials();
    await press("Sign in");
    await enter("Verification code", "123456");
    await press("Verify");
    expect(JSON.stringify(renderer.toJSON())).toContain("Device verification is not complete.");
  });

  it("resets email and device verification back to sign-in", async () => {
    await renderApp();
    await press("Join");
    await enter("Username", "Artist");
    await press("band");
    await credentials();
    await press("Join");
    await enter("Verification code", "123456");
    await press("Start over");
    expect(mocks.signUp.reset).toHaveBeenCalledOnce();
    expect(JSON.stringify(renderer.toJSON())).toContain("Sign in");

    await act(async () => { renderer.unmount(); });
    mocks.signIn.status = "needs_client_trust";
    await renderApp();
    await credentials();
    await press("Sign in");
    await press("Start over");
    expect(mocks.signIn.reset).toHaveBeenCalledOnce();
    expect(JSON.stringify(renderer.toJSON())).toContain("Sign in");
  });

  it("surfaces detailed account-loading errors and retries", async () => {
    mocks.auth.isSignedIn = true;
    mocks.loadAccount.mockRejectedValueOnce({ longMessage: "Clerk account details unavailable." });
    await renderApp();
    expect(JSON.stringify(renderer.toJSON())).toContain("Clerk account details unavailable.");
    await press("Retry account loading");
    expect(mocks.loadAccount).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(renderer.toJSON())).toContain('"Artist"');

    await act(async () => { renderer.unmount(); });
    mocks.loadAccount.mockRejectedValueOnce("unstructured failure");
    await renderApp();
    expect(JSON.stringify(renderer.toJSON())).toContain("The request could not be completed.");
  });

  it("handles mismatched users, missing session IDs and Clerk loading", async () => {
    mocks.auth.isSignedIn = true;
    mocks.user.id = "different-user";
    await renderApp();
    expect(JSON.stringify(renderer.toJSON())).toContain("Could not load the signed-in Clerk user.");
    expect(mocks.loadAccount).not.toHaveBeenCalled();

    await act(async () => { renderer.unmount(); });
    mocks.auth.isLoaded = false;
    await renderApp();
    expect(renderer.root.findByProps({ accessibilityLabel: "Loading authentication" })).toBeDefined();

    await act(async () => { renderer.unmount(); });
    mocks.auth.isLoaded = true;
    mocks.auth.userId = undefined;
    await renderApp();
    expect(JSON.stringify(renderer.toJSON())).toContain("Could not identify your signed-in account.");
  });

  it("loads dashboard reputation with the active Clerk token", async () => {
    const originalFetch = globalThis.fetch;
    const fetcher = vi.fn<typeof fetch>().mockResolvedValue(
      new Response(JSON.stringify({ data: { review_reputation: [] } }), { status: 200 }),
    );
    globalThis.fetch = fetcher;
    mocks.auth.getToken.mockResolvedValue("native-token");
    mocks.auth.isSignedIn = true;

    try {
      await renderApp();
      await press("Load reputation");
      expect(mocks.auth.getToken).toHaveBeenCalledWith({ template: "hasura" });
      expect(fetcher).toHaveBeenCalledOnce();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });

  describe("native navigation", () => {
    it("shows sign-in and registration when signed out", async () => {
      await renderApp();
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
      expect(renderer.root.findAllByProps({ title: "Gigs" })).toHaveLength(0);
      await press("Join");
      expect(renderer.root.findByProps({ title: "Join" })).toBeDefined();
      await press("Already registered? Log in");
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
    });

    it("switches to the authenticated dashboard when Clerk signs in", async () => {
      await renderApp();
      mocks.auth.isSignedIn = true;
      await act(async () => { renderer.update(<App />); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
      expect(renderer.root.findAllByProps({ title: "Join" })).toHaveLength(0);
      expect(mocks.loadAccount).toHaveBeenCalledOnce();
    });

    it("fills the profile button with the saved image and updates it after a profile change", async () => {
      const profile = createBasicProfile({
        id: "user-1", username: "Artist", email: "artist@example.com", accountType: "band",
      });
      mocks.getOwnProfile.mockResolvedValue({ ...profile, profileImage: "https://example.test/first.png" });
      mocks.auth.isSignedIn = true;
      await renderApp();
      const button = renderer.root.findByProps({ accessibilityLabel: "Profile" });
      const image = button.findByProps({ testID: "header-profile-image" });
      expect(image.props.source).toEqual({ uri: "https://example.test/first.png" });
      expect(image.props.style).toEqual({ width: "100%", height: "100%" });
      expect(image.props.resizeMode).toBe("cover");
      expect(button.findAllByType("Text")).toHaveLength(0);
      await pressHeader("Profile");
      mocks.updatedProfile = { ...profile, profileImage: "https://example.test/new.png" };
      await press("Simulate profile update");
      await pressHeader("Dashboard");
      expect(renderer.root.findByProps({ testID: "header-profile-image" }).props.source)
        .toEqual({ uri: "https://example.test/new.png" });
    });

    it("falls back to a profile icon when the image is missing, invalid or fails to load", async () => {
      const profile = createBasicProfile({
        id: "user-1", username: "Artist", email: "artist@example.com", accountType: "band",
      });
      mocks.auth.isSignedIn = true;
      await renderApp();
      expect(renderer.root.findByProps({ testID: "profile-placeholder" })).toBeDefined();
      await pressHeader("Profile");
      mocks.updatedProfile = { ...profile, profileImage: "file:///untrusted.png" };
      await press("Simulate profile update");
      await pressHeader("Dashboard");
      expect(renderer.root.findByProps({ testID: "profile-placeholder" })).toBeDefined();
      expect(renderer.root.findByProps({ accessibilityLabel: "Profile" }).props.accessibilityHint)
        .toContain("Profile image unavailable");
      await pressHeader("Profile");
      mocks.updatedProfile = { ...profile, profileImage: "https://example.test/image.png" };
      await press("Simulate profile update");
      await pressHeader("Dashboard");
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        await act(async () => { renderer.root.findByProps({ testID: "header-profile-image" }).props.onError(); });
        expect(renderer.root.findByProps({ testID: "profile-placeholder" })).toBeDefined();
        expect(renderer.root.findByProps({ accessibilityLabel: "Profile" }).props.accessibilityHint)
          .toContain("Profile image unavailable");
        expect(warning).toHaveBeenCalled();
      } finally {
        warning.mockRestore();
      }
    });

    it("keeps a newer profile image when the initial request finishes late", async () => {
      const profile = createBasicProfile({
        id: "user-1", username: "Artist", email: "artist@example.com", accountType: "band",
      });
      let resolve: ((profile: Profile) => void) | undefined;
      mocks.getOwnProfile.mockReturnValue(new Promise((done) => { resolve = done; }));
      mocks.auth.isSignedIn = true;
      await renderApp();
      await pressHeader("Profile");
      mocks.updatedProfile = { ...profile, profileImage: "https://example.test/new.png" };
      await press("Simulate profile update");
      await pressHeader("Dashboard");
      await act(async () => { resolve?.({ ...profile, profileImage: "https://example.test/old.png" }); });
      expect(renderer.root.findByProps({ testID: "header-profile-image" }).props.source)
        .toEqual({ uri: "https://example.test/new.png" });
    });

    it("reports a profile image lookup failure and keeps the profile button usable", async () => {
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        mocks.getOwnProfile.mockRejectedValue(new Error("Profile unavailable"));
        mocks.auth.isSignedIn = true;
        await renderApp();
        expect(renderer.root.findByProps({ testID: "profile-placeholder" })).toBeDefined();
        expect(renderer.root.findByProps({ accessibilityLabel: "Profile" }).props.accessibilityHint)
          .toContain("Profile image unavailable");
        expect(warning).toHaveBeenCalled();
        await pressHeader("Profile");
        expect(JSON.stringify(renderer.toJSON())).toContain("Own profile screen");
      } finally {
        warning.mockRestore();
      }
    });

    it("does not display images from a different account", async () => {
      const otherProfile = createBasicProfile({
        id: "other-user", username: "Other", email: "other@example.test", accountType: "band",
      });
      otherProfile.profileImage = "https://example.test/other.png";
      const warning = vi.spyOn(console, "warn").mockImplementation(() => {});
      try {
        mocks.getOwnProfile.mockResolvedValue(otherProfile);
        mocks.auth.isSignedIn = true;
        await renderApp();
        expect(renderer.root.findAllByProps({ testID: "header-profile-image" })).toHaveLength(0);
        expect(warning).toHaveBeenCalled();
        await pressHeader("Profile");
        mocks.updatedProfile = otherProfile;
        await press("Simulate profile update");
        await pressHeader("Dashboard");
        expect(renderer.root.findAllByProps({ testID: "header-profile-image" })).toHaveLength(0);
      } finally {
        warning.mockRestore();
      }
    });

    it("navigates to the profile screen and back", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await pressHeader("Profile");
      expect(JSON.stringify(renderer.toJSON())).toContain("Own profile screen");
      expect(renderer.root.findByType("MockNavigator").props.currentOptions).toMatchObject({ headerShown: false });
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Profile" })).toHaveLength(0);
      const dashboardButton = renderer.root.findByProps({ accessibilityLabel: "Dashboard" });
      expect(dashboardButton.props.style).toMatchObject({ width: 48, height: 48 });
      expect(dashboardButton.findByProps({ testID: "dashboard-icon" })).toBeDefined();
      await press("Edit profile");
      expect(JSON.stringify(renderer.toJSON())).toContain("Edit profile screen");
      expect(renderer.root.findByType("MockNavigator").props.currentOptions).toMatchObject({ headerShown: false });
      await pressHeader("Dashboard");
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
      expect(renderer.root.findByProps({ accessibilityLabel: "Profile" })).toBeDefined();
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
    });

    it("restores Profile on dashboard focus even if the native stack omits profile blur", async () => {
      mocks.auth.isSignedIn = true;
      mocks.skipProfileBlur = true;
      await renderApp();
      await pressHeader("Profile");
      expect(renderer.root.findByProps({ accessibilityLabel: "Dashboard" })).toBeDefined();
      await pressHeader("Dashboard");
      expect(renderer.root.findByProps({ accessibilityLabel: "Profile" })).toBeDefined();
      expect(renderer.root.findAllByProps({ accessibilityLabel: "Dashboard" })).toHaveLength(0);
      await pressHeader("Profile");
      expect(JSON.stringify(renderer.toJSON())).toContain("Own profile screen");
      expect(renderer.root.findByProps({ accessibilityLabel: "Dashboard" })).toBeDefined();
    });

    it("returns from Profile to the dashboard even when opened from an application", async () => {
      mocks.auth.isSignedIn = true;
      mocks.skipProfileBlur = true;
      await renderApp();
      await act(async () => { mocks.navigate?.("Events"); });
      await press("Apply for slot");
      expect(renderer.root.findByType("MockNavigator").props.currentOptions).toMatchObject({ headerShown: false });
      await pressHeader("Profile");
      await pressHeader("Dashboard");
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
      expect(renderer.root.findByProps({ accessibilityLabel: "Profile" })).toBeDefined();
    });

    it("centres the account name and puts Profile opposite the account menu", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      expect(renderer.root.findAllByProps({ title: "Sign out" })).toHaveLength(0);
      expect(JSON.stringify(renderer.toJSON())).toContain("Artist");
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Signed in as");
      expect(renderer.root.findByProps({ accessibilityLabel: "Account header" }).props.style)
        .toContainEqual({ paddingTop: 32 });
      const icon = renderer.root.findByProps({ accessibilityLabel: "Account menu" });
      const profile = renderer.root.findByProps({ accessibilityLabel: "Profile" });
      const row = icon.parent?.parent;
      expect(row?.children).toHaveLength(3);
      expect(profile.parent?.parent).toBe(row);
      expect(row?.children[0]).toBe(icon.parent);
      expect(row?.children[2]).toBe(profile.parent);
      expect((row?.children[1] as ReactTestRenderer["root"]).props.style).toMatchObject({ flex: 1, alignItems: "center" });
      expect(profile.props.style).toMatchObject({ width: icon.props.style.width, height: themeStyles.dashboardButton.height });
      expect(icon.props.style.height).toBe(themeStyles.dashboardButton.height);
      expect(icon.parent?.props.style.width).toBe(profile.parent?.props.style.width);
      expect(profile.parent?.props.style.width).toBe(icon.props.style.width);
      await openAccountMenu();
      expect(renderer.root.findByProps({ accessibilityLabel: "Account menu" }).props.accessibilityState.expanded).toBe(true);
      expect(renderer.root.findByProps({ title: "Sign out" })).toBeDefined();
      expect(renderer.root.findByProps({ title: "Sign out" }).props.style).toEqual(themeStyles.dashboardButton);
      const menu = renderer.root.findByProps({ title: "Sign out" }).parent;
      expect(menu?.findAllByType("Text").some((text) => text.children.join("") === "Artist")).toBe(false);
      expect(renderer.root.findAllByProps({ title: "View profile" })).toHaveLength(0);
      await act(async () => { renderer.root.findByProps({ accessibilityLabel: "Close account menu" }).props.onPress(); });
      expect(renderer.root.findAllByProps({ title: "Sign out" })).toHaveLength(0);
      await pressHeader("Profile");
      expect(JSON.stringify(renderer.toJSON())).toContain("Own profile screen");
      expect(renderer.root.findByProps({ accessibilityLabel: "Account menu" }).props.accessibilityState.expanded).toBe(false);
    });

    it("displays the band gig feed immediately in the dashboard", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      expect(JSON.stringify(renderer.root.findByProps({ testID: "dashboard-content" }).findAllByType("Text").map((node) => node.children)))
        .toContain("Band gigs feed");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(renderer.root.findAllByProps({ title: "Gigs" })).toHaveLength(0);
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
    });

    it("does not show an Events title on the standalone route", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await act(async () => { mocks.navigate?.("Events"); });
      expect(renderer.root.findByType("MockNavigator").props.currentOptions).toMatchObject({ title: "" });
      expect(JSON.stringify(renderer.toJSON())).toContain("Events discovery screen");
    });

    it("opens reviews from the dashboard", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("Reputation");
      expect(JSON.stringify(renderer.toJSON())).toContain("Reviews screen");
    });

    it.each(["all", "invitations"])("opens gig-scoped %s from promoter management", async (view) => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "Promoter", email: "promoter@example.com", accountType: "promoter",
      });
      await renderApp();
      expect(JSON.stringify(renderer.toJSON())).toContain("Promoter gigs feed");
      await press("Open promoter gig");
      expect(JSON.stringify(renderer.toJSON())).toContain("Inline gig management");
      await press(view === "all" ? "Gig applications" : "Gig invitations");
      expect(JSON.stringify(renderer.toJSON())).toContain(`Applications view ${view}`);
      expect(JSON.stringify(renderer.toJSON())).toContain("Applications gig event-1");
      await press("View confirmed bookings");
      expect(JSON.stringify(renderer.toJSON())).toContain("Bookings gig event-1");
    });

    it("opens gig management, bookings and creation from the promoter feed", async () => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "Promoter", email: "promoter@example.com", accountType: "promoter",
      });
      await renderApp();
      const main = renderer.root.findByProps({ testID: "dashboard-content" });
      expect(JSON.stringify(main.findAllByType("Text").map((node) => node.children))).toContain("Promoter gigs feed");
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Events discovery screen");
      await press("Open promoter gig");
      await press("Gig bookings");
      expect(JSON.stringify(renderer.toJSON())).toContain("Bookings gig event-1");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      await press("Open promoter gig");
      await press("Simulate event save");
      expect(JSON.stringify(renderer.toJSON())).toContain("Promoter gigs feed");
      expect(JSON.stringify(renderer.toJSON())).toContain("Dashboard version 1");
      await press("Create promoter gig");
      expect(JSON.stringify(renderer.toJSON())).toContain("Inline gig editor");
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Promoter management screen");
      await press("Simulate promoter publish");
      expect(JSON.stringify(renderer.toJSON())).toContain("Dashboard version 2");
    });

    it("surfaces and dismisses a save failure after leaving event management", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await act(async () => { mocks.navigate?.("ManageEvents"); });
      await press("Simulate event failure");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Event save failed.");
      await press("Dismiss marketplace error");
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Event save failed.");
    });

    it("navigates to application submission and application management", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await act(async () => { mocks.navigate?.("Events"); });
      await press("Apply for slot");
      expect(JSON.stringify(renderer.toJSON())).toContain("Apply to event-1 slot-1");
      await press("Complete application");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      expect(JSON.stringify(renderer.toJSON())).toContain("Band gigs feed");
      await press("Simulate invitation");
      expect(JSON.stringify(renderer.toJSON())).toContain("Event version 2");
    });

    it("navigates from an accepted invitation to confirmed bookings", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      await press("View confirmed bookings");
      expect(JSON.stringify(renderer.toJSON())).toContain("Confirmed bookings screen");
    });

    it("opens venue bookings from venue applications", async () => {
      mocks.auth.isSignedIn = true;
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "User", email: "user@example.com", accountType: "venue",
      });
      await renderApp();
      await press("Applications");
      expect(JSON.stringify(renderer.root.findByProps({ testID: "dashboard-content" }).findAllByType("Text").map((node) => node.children)))
        .toContain("Venue bookings screen");
      await press("Simulate venue booking change");
      await act(async () => { renderer.root.findByType("MockNavigationBack").props.onPress(); });
      await press("Gigs");
      expect(JSON.stringify(renderer.toJSON())).toContain("Event version 1");
    });

    it("does not report an embedded mutation from a previous account role", async () => {
      mocks.auth.isSignedIn = true;
      await renderApp();
      const callbacks = mocks.applicationCallbacks;
      expect(callbacks).toBeDefined();
      mocks.loadAccount.mockResolvedValue({
        id: "user-1", username: "Venue", email: "venue@example.com", accountType: "venue",
      });
      mocks.user.unsafeMetadata.accountType = "venue";
      await act(async () => { renderer.update(<App />); });
      await act(async () => {
        callbacks?.onMutationError("Old role failure");
        callbacks?.onMarketplaceChanged();
      });
      expect(JSON.stringify(renderer.toJSON())).not.toContain("Old role failure");
      await press("Gigs");
      expect(JSON.stringify(renderer.toJSON())).toContain("Event version 0");
    });

    it("discards authenticated navigation history after sign-out", async () => {
      mocks.auth.isSignedIn = true;
      mocks.auth.signOut.mockImplementationOnce(async () => { mocks.auth.isSignedIn = false; });
      await renderApp();
      await openAccountMenu();
      await press("Sign out");
      await act(async () => { renderer.update(<App />); });
      await act(async () => {
        renderer.root.findByType("MockNavigationBack").props.onPress();
      });
      expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
      expect(renderer.root.findAllByProps({ title: "Gigs" })).toHaveLength(0);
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

      await openAccountMenu();
      await press("Sign out");
      await act(async () => { renderer.update(<App />); });
      await expect(access(({ events }) => events.getAll())).rejects.toThrow("Your session changed.");
    });
  });

  it("reports an invalid email code, resends it, and finalizes a corrected code", async () => {
    await renderApp();
    await press("Join");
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
    await openAccountMenu();
    await press("Sign out");
    expect(JSON.stringify(renderer.toJSON())).toContain("Sign-out failed.");
    await press("Sign out");
    expect(mocks.auth.signOut).toHaveBeenCalledTimes(2);
    await act(async () => { renderer.update(<App />); });
    expect(renderer.root.findByProps({ title: "Sign in" })).toBeDefined();
  });
});
