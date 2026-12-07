// @vitest-environment node
import { describe, expect, it } from "vitest";
import { loadLiveTestConfig, readLiveTestConfig } from "./liveTestConfig";

const clerkKey = `pk_test_${Buffer.from("mighty-sparrow-6930.clerk.accounts.dev$").toString("base64")}`;
const valid = {
  VITE_CLERK_PUBLISHABLE_KEY: clerkKey,
  VITE_HASURA_GRAPHQL_ENDPOINT: "https://harmonise-test.hasura.app/v1/graphql",
  HASURA_GRAPHQL_ADMIN_SECRET: "admin",
  CLERK_SECRET_KEY: "sk_test_abc",
  HARMONISE_TEST_BAND_EMAIL: "band@example.test",
  HARMONISE_TEST_PROMOTER_EMAIL: "promoter@example.test",
  HARMONISE_TEST_VENUE_EMAIL: "venue@example.test",
};

describe("live test configuration", () => {
  it("accepts only the verified test Hasura project and Clerk Development instance", () => {
    expect(readLiveTestConfig(valid)).toEqual({
      endpoint: "https://harmonise-test.hasura.app/v1/graphql",
      publishableKey: clerkKey,
      adminSecret: "admin",
      clerkSecretKey: "sk_test_abc",
      emails: {
        band: "band@example.test",
        promoter: "promoter@example.test",
        venue: "venue@example.test",
      },
    });
  });

  it.each([
    ["production Hasura", { VITE_HASURA_GRAPHQL_ENDPOINT: "https://dominant-tahr-12.hasura.app/v1/graphql" }],
    ["loopback Hasura", { VITE_HASURA_GRAPHQL_ENDPOINT: "http://127.0.0.1:8080/v1/graphql" }],
    ["missing endpoint", { VITE_HASURA_GRAPHQL_ENDPOINT: undefined }],
    ["live Clerk publishable key", { VITE_CLERK_PUBLISHABLE_KEY: "pk_live_abc" }],
    ["another Clerk instance", {
      VITE_CLERK_PUBLISHABLE_KEY: `pk_test_${Buffer.from("other.clerk.accounts.dev$").toString("base64")}`,
    }],
    ["missing Clerk key", { VITE_CLERK_PUBLISHABLE_KEY: undefined }],
    ["live Clerk secret", { CLERK_SECRET_KEY: "sk_live_abc" }],
    ["missing Clerk secret", { CLERK_SECRET_KEY: undefined }],
    ["missing admin secret", { HASURA_GRAPHQL_ADMIN_SECRET: " " }],
    ["missing email", { HARMONISE_TEST_VENUE_EMAIL: undefined }],
    ["duplicate emails", { HARMONISE_TEST_VENUE_EMAIL: "band@example.test" }],
  ])("refuses %s", (_name, override) => {
    expect(() => readLiveTestConfig({ ...valid, ...override })).toThrow();
  });

  it("refuses without exposing secret values in errors", () => {
    expect.assertions(1);
    try {
      readLiveTestConfig({ ...valid, CLERK_SECRET_KEY: "sk_live_topsecret" });
    } catch (error) {
      expect(String(error)).not.toContain("topsecret");
    }
  });

  it("loads only the test environment file without reading process environment", () => {
    const reads: string[] = [];
    const config = loadLiveTestConfig((path) => {
      reads.push(path);
      return Object.entries(valid).map(([key, value]) => `${key}=${value}`).join("\n");
    });
    expect(config.adminSecret).toBe("admin");
    expect(reads).toHaveLength(1);
    expect(reads[0]).toMatch(/frontend\/\.env\.test\.local$/);
    expect(() => loadLiveTestConfig(() => { throw new Error("ENOENT"); })).toThrow(
      /frontend\/\.env\.test\.local/,
    );
  });
});
