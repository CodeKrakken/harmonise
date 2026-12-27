import { createRequire } from "node:module";
import { afterEach, describe, expect, it, vi } from "vitest";

const require = createRequire(import.meta.url);
const app = require("./app.json");
const eas = require("./eas.json");
const liveKey = `pk_live_${Buffer.from("clerk.example.com$").toString("base64")}`;
const testKey = `pk_test_${Buffer.from("mighty-sparrow-6930.clerk.accounts.dev$").toString("base64")}`;

afterEach(() => vi.unstubAllEnvs());

describe("production Expo configuration", () => {
  function configure() {
    const resolveConfig = require("./app.config.js");
    return resolveConfig({ config: app.expo });
  }

  it("uses the production EAS environment and keeps the configured app identity", () => {
    expect(eas.build.production.environment).toBe("production");
    expect(eas.build.production.android.buildType).toBe("app-bundle");
    expect(eas.build.production.ios.simulator).toBe(false);
    expect(app.expo.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Number.isSafeInteger(app.expo.android.versionCode)).toBe(true);
    expect(app.expo.android.versionCode).toBeGreaterThan(0);
    expect(app.expo.ios.buildNumber).toMatch(/^[1-9]\d*$/);
    vi.stubEnv("EAS_BUILD_PROFILE", "production");
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", liveKey);
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://api.example.com/v1/graphql");
    vi.stubEnv("EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "false");
    expect(configure().android.package).toBe("com.codekrakken.harmonise");
    expect(configure().ios.bundleIdentifier).toBe("com.codekrakken.harmonise");
  });

  it.each([
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_test_example"],
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", ""],
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", "pk_live_example"],
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_live_${Buffer.from("mighty-sparrow-6930.clerk.accounts.dev$").toString("base64")}`],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://harmonise-test.hasura.app/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://api.example.test/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://api.localhost/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "http://api.example.com/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://127.0.0.1/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://[::1]/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://user:password@api.example.com/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://api.example.com/v1/graphql?token=secret"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", ""],
    ["EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "true"],
    ["EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "invalid"],
  ])("rejects unsafe production setting %s", (key, value) => {
    vi.stubEnv("EAS_BUILD_PROFILE", "production");
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", liveKey);
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://api.example.com/v1/graphql");
    vi.stubEnv("EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "false");
    vi.stubEnv(key, value);
    expect(configure).toThrow();
  });

  it("preserves test configuration for preview builds", () => {
    vi.stubEnv("EAS_BUILD_PROFILE", "preview");
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", testKey);
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://harmonise-test.hasura.app/v1/graphql");
    vi.stubEnv("EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "true");
    expect(configure().android.package).toBe("com.codekrakken.harmonise");
  });

  it.each([
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", liveKey],
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", `pk_test_${Buffer.from("other.clerk.accounts.dev$").toString("base64")}`],
    ["EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", `${testKey}A`],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://harmonise.hasura.app/v1/graphql"],
    ["EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://harmonise-test.hasura.app/v1/graphql?other=1"],
    ["EAS_BUILD_PROFILE", "production"],
  ])("rejects controlled builds with unsafe %s", (key, value) => {
    vi.stubEnv("EAS_BUILD_PROFILE", "preview");
    vi.stubEnv("EXPO_PUBLIC_CLERK_PUBLISHABLE_KEY", testKey);
    vi.stubEnv("EXPO_PUBLIC_HASURA_GRAPHQL_ENDPOINT", "https://harmonise-test.hasura.app/v1/graphql");
    vi.stubEnv("EXPO_PUBLIC_HARMONISE_TEST_SESSION_MODE", "true");
    vi.stubEnv(key, value);
    expect(configure).toThrow("Controlled test builds require the approved isolated");
  });
});
