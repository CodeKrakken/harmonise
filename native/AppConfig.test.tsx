import React, { act } from "react";
import { create, type ReactTestRenderer } from "react-test-renderer";
import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@clerk/expo", () => ({
  ClerkProvider: "ClerkProvider",
  useAuth: vi.fn(),
  useSignIn: vi.fn(),
  useSignUp: vi.fn(),
  useUser: vi.fn(),
}));
vi.mock("@clerk/expo/token-cache", () => ({ tokenCache: {} }));
vi.mock("expo-crypto", () => ({
  CryptoDigestAlgorithm: { SHA256: "SHA-256" },
  digestStringAsync: vi.fn(),
}));
vi.mock("@react-native-async-storage/async-storage", () => ({
  default: { getItem: vi.fn(), setItem: vi.fn() },
}));
vi.mock("@react-navigation/native", () => ({ DarkTheme: { colors: {} }, NavigationContainer: "NavigationContainer" }));
vi.mock("react-native-safe-area-context", () => ({
  SafeAreaProvider: "SafeAreaProvider",
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
vi.mock("@react-navigation/native-stack", () => ({
  createNativeStackNavigator: () => ({ Screen: "Screen", Navigator: "Navigator" }),
}));
vi.mock("react-native", () => ({
  Pressable: "Pressable",
  ActivityIndicator: "ActivityIndicator",
  Button: "Button",
  Image: "Image",
  KeyboardAvoidingView: "KeyboardAvoidingView",
  Platform: { OS: "ios" },
  ScrollView: "ScrollView",
  Text: "Text",
  TextInput: "TextInput",
  View: "View",
  StyleSheet: { create: (styles: object) => styles },
}));
vi.mock("./ProfileScreen", async () => {
  const ReactModule = await import("react");
  return { ProfileContext: ReactModule.createContext(null), ProfileScreen: () => null };
});
vi.mock("./DashboardScreen", () => ({ DashboardScreen: () => null }));
vi.mock("./EventsScreen", () => ({ EventsScreen: () => null }));
vi.mock("./ManageEventsScreen", () => ({ ManageEventsScreen: () => null }));
vi.mock("./ApplyScreen", () => ({ ApplyScreen: () => null }));
vi.mock("./ApplicationsScreen", () => ({ ApplicationsScreen: () => null }));
vi.mock("./BookingsScreen", () => ({ BookingsScreen: () => null }));
vi.mock("./BookingHistoryScreen", () => ({ BookingHistoryScreen: () => null }));
vi.mock("./VenueBookingsScreen", () => ({ VenueBookingsScreen: () => null }));
vi.mock("./TicketingScreen", () => ({ TicketingScreen: () => null }));
vi.mock("./ReviewsScreen", () => ({ ReviewsScreen: () => null }));

let renderer: ReactTestRenderer | undefined;

afterEach(async () => {
  if (renderer) await act(async () => { renderer?.unmount(); });
  renderer = undefined;
  vi.unstubAllEnvs();
});

describe("native Expo configuration", () => {
  it("shows setup guidance for missing environment and rejects invalid session mode", async () => {
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "");
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "");
    vi.resetModules();
    const { default: MissingConfigurationApp } = await import("./App");
    await act(async () => { renderer = create(<MissingConfigurationApp />); });
    expect(JSON.stringify(renderer.toJSON())).toContain("Set EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY");
    await act(async () => { renderer?.unmount(); });
    renderer = undefined;

    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example");
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://example.test/v1/graphql");
    vi.stubEnv("EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "invalid");
    vi.resetModules();
    const { default: InvalidConfigurationApp } = await import("./App");
    await act(async () => { renderer = create(<InvalidConfigurationApp />); });
    expect(JSON.stringify(renderer.toJSON())).toContain("Invalid EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE.");
  });
});
